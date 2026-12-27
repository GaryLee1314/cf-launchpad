/**
 * CF Launchpad（纯云端无状态版）主应用组件
 * 采用左右双栏发射台架构：左侧负责仓库接入与参数微调，右侧实时预览部署拓扑与一键发射。
 */
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Database,
  Github,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  Rocket,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  CfProfileLocal,
  CloudDeployRequest,
  D1BindingConfig,
  DeployLogEvent,
  DeployedProjectRecord,
  EnvVarEntry,
  GithubDeployMode,
  GithubProfileLocal,
  GithubRepoSummary,
  KvBindingConfig,
  ProjectManifest,
  R2BindingConfig,
} from '../shared/types.ts';
import { DeployLogsModal } from './components/DeployLogsModal.tsx';
import { ProfilesView } from './components/ProfilesView.tsx';
import { ProjectsView } from './components/ProjectsView.tsx';
import { RepoPicker } from './components/RepoPicker.tsx';
import {
  detectGithubProjectApi,
  fetchGithubReposApi,
  streamCloudDeployApi,
} from './lib/api.ts';
import {
  loadCfProfiles,
  loadDeployedProjects,
  loadGithubProfile,
  loadRecentRepos,
  pushRecentRepo,
  upsertDeployedProjectLocal,
} from './lib/localStore.ts';

type NavTab = 'launch' | 'projects' | 'profiles';

/** 前端解析用户批量粘贴的 .env 文本 */
function parsePastedDotEnv(raw: string): EnvVarEntry[] {
  const results: EnvVarEntry[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim().replace(/^export\s+/, '');
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const upper = key.toUpperCase();
    const isSecret =
      upper.includes('SECRET') ||
      upper.includes('TOKEN') ||
      upper.includes('KEY') ||
      upper.includes('PASS') ||
      upper.includes('PRIVATE');
    results.push({
      key,
      value,
      isSecret,
      selected: true,
      source: 'manual',
    });
  }
  return results;
}

const MODE_OPTIONS: Array<{
  id: GithubDeployMode;
  title: string;
  badge: string;
  desc: string;
}> = [
  {
    id: 'github_actions',
    title: '自动注入 GitHub Actions',
    badge: '全能推荐',
    desc: '云端回填 KV/D1/R2、提交配置与工作流并加密写入 Secrets，push 即自动部署',
  },
  {
    id: 'direct_static',
    title: '纯静态 / 产物在线直传',
    badge: '极速上线',
    desc: '无需构建命令，从 GitHub 内存拉取静态文件秒传到 Cloudflare Pages',
  },
  {
    id: 'cf_git',
    title: '绑定 Cloudflare 原生 Git',
    badge: 'Pages 联动',
    desc: '关联仓库与分支至 Cloudflare Pages（需 CF 账号曾授权过 GitHub App）',
  },
];

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('launch');
  const [cfProfiles, setCfProfiles] = useState<CfProfileLocal[]>(() => loadCfProfiles());
  const [githubProfile, setGithubProfile] = useState<GithubProfileLocal | null>(() =>
    loadGithubProfile()
  );
  const [projects, setProjects] = useState<DeployedProjectRecord[]>(() =>
    loadDeployedProjects()
  );
  const [recentRepos, setRecentRepos] = useState<string[]>(() => loadRecentRepos());

  // GitHub 仓库来源状态
  const [githubRepoInput, setGithubRepoInput] = useState('');
  const [githubBranch, setGithubBranch] = useState('');
  const [githubBranches, setGithubBranches] = useState<string[]>([]);
  const [githubRepos, setGithubRepos] = useState<GithubRepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [deployMode, setDeployMode] = useState<GithubDeployMode>('github_actions');

  // 探测结果与表单状态
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState('');
  const [manifest, setManifest] = useState<ProjectManifest | null>(null);

  const [selectedCfProfileId, setSelectedCfProfileId] = useState<string>(
    () => loadCfProfiles()[0]?.id || ''
  );
  const [projectName, setProjectName] = useState('');
  const [target, setTarget] = useState<'pages' | 'workers'>('pages');
  const [framework, setFramework] = useState('');
  const [installCommand, setInstallCommand] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [workerEntry, setWorkerEntry] = useState('');
  const [enableSpaFallback, setEnableSpaFallback] = useState(false);
  const [enableStaticRoutes, setEnableStaticRoutes] = useState(false);
  const [writeWranglerFile, setWriteWranglerFile] = useState(false);
  const [compatibilityDate, setCompatibilityDate] = useState('2025-11-04');
  const [nodejsCompat, setNodejsCompat] = useState(false);

  const [envVars, setEnvVars] = useState<EnvVarEntry[]>([]);
  const [showPasteEnv, setShowPasteEnv] = useState(false);
  const [pasteEnvText, setPasteEnvText] = useState('');
  const [kvBindings, setKvBindings] = useState<KvBindingConfig[]>([]);
  const [d1Bindings, setD1Bindings] = useState<D1BindingConfig[]>([]);
  const [r2Bindings, setR2Bindings] = useState<R2BindingConfig[]>([]);

  // 域名配置
  const [domainPrefix, setDomainPrefix] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [customFullDomain, setCustomFullDomain] = useState('');
  const [useManualDomain, setUseManualDomain] = useState(false);
  const [waitForSsl, setWaitForSsl] = useState(true);

  // 折叠区
  const [showEnvPanel, setShowEnvPanel] = useState(false);
  const [showResourcePanel, setShowResourcePanel] = useState(false);
  const [showAdvancedPanel, setShowAdvancedPanel] = useState(false);

  // 实时日志弹窗
  const [logsModalOpen, setLogsModalOpen] = useState(false);
  const [logsModalRepo, setLogsModalRepo] = useState('');
  const [logsModalProjectName, setLogsModalProjectName] = useState('');
  const [deployLogs, setDeployLogs] = useState<DeployLogEvent[]>([]);
  const [deploying, setDeploying] = useState(false);

  const syncLocalState = useCallback(() => {
    const cfs = loadCfProfiles();
    setCfProfiles(cfs);
    setGithubProfile(loadGithubProfile());
    setProjects(loadDeployedProjects());
    setRecentRepos(loadRecentRepos());
    if (cfs.length > 0 && !cfs.some((c) => c.id === selectedCfProfileId)) {
      setSelectedCfProfileId(cfs[0].id);
    } else if (cfs.length === 0) {
      setSelectedCfProfileId('');
    }
  }, [selectedCfProfileId]);

  useEffect(() => {
    if (!githubProfile?.token) {
      setGithubRepos([]);
      return;
    }
    setLoadingRepos(true);
    void fetchGithubReposApi(githubProfile.token)
      .then((res) => setGithubRepos(res.repos))
      .catch(() => {})
      .finally(() => setLoadingRepos(false));
  }, [githubProfile?.token]);

  const currentCfProfile = useMemo(
    () => cfProfiles.find((p) => p.id === selectedCfProfileId) || cfProfiles[0] || null,
    [cfProfiles, selectedCfProfileId]
  );

  useEffect(() => {
    if (!currentCfProfile) {
      setSelectedZoneId('');
      return;
    }
    const defaultZoneObj =
      currentCfProfile.zones.find((z) => z.name === currentCfProfile.defaultZone) ||
      currentCfProfile.zones[0];
    setSelectedZoneId(defaultZoneObj?.id || '');
  }, [currentCfProfile]);

  const selectedZone = useMemo(
    () => currentCfProfile?.zones.find((z) => z.id === selectedZoneId) || null,
    [currentCfProfile, selectedZoneId]
  );

  const resolvedCustomDomain = useMemo(() => {
    if (useManualDomain) return customFullDomain.trim().toLowerCase();
    if (!selectedZone || !domainPrefix.trim()) return '';
    const cleanPrefix = domainPrefix.trim().toLowerCase().replace(/\.+$/, '');
    return cleanPrefix === '@' ? selectedZone.name : `${cleanPrefix}.${selectedZone.name}`;
  }, [useManualDomain, customFullDomain, selectedZone, domainPrefix]);

  const previewTargetUrl = useMemo(() => {
    if (resolvedCustomDomain) return `https://${resolvedCustomDomain}`;
    const name = projectName.trim() || 'your-project';
    return target === 'pages' ? `https://${name}.pages.dev` : `https://${name}.workers.dev`;
  }, [resolvedCustomDomain, projectName, target]);

  const applyManifest = (m: ProjectManifest) => {
    setManifest(m);
    setDeployMode(m.recommendedMode);
    setProjectName(m.suggestedProjectName);
    setTarget(m.target);
    setFramework(m.framework);
    setInstallCommand(m.installCommand);
    setBuildCommand(m.buildCommand);
    setOutputDir(m.outputDir);
    setWorkerEntry(m.workerEntry || '');
    setEnableSpaFallback(m.enableSpaFallback);
    setEnableStaticRoutes(m.enableStaticRoutes);
    setWriteWranglerFile(m.target === 'workers');
    setCompatibilityDate(m.compatibilityDate);
    setNodejsCompat(m.nodejsCompat);
    setEnvVars(m.envVars);
    setKvBindings(m.kvBindings);
    setD1Bindings(m.d1Bindings);
    setR2Bindings(m.r2Bindings);
    setShowEnvPanel(m.envVars.length > 0);
    setShowResourcePanel(
      m.kvBindings.length > 0 || m.d1Bindings.length > 0 || m.r2Bindings.length > 0
    );
  };

  /** 智能识别 GitHub 仓库 */
  const handleDetect = async (overrideRepo?: string, overrideBranch?: string) => {
    setDetecting(true);
    setDetectError('');
    try {
      const repoStr = (overrideRepo ?? githubRepoInput).trim();
      if (!repoStr) throw new Error('请先输入 GitHub 仓库地址或从列表中选择');
      const res = await detectGithubProjectApi({
        repo: repoStr,
        branch: overrideBranch ?? (githubBranch.trim() || undefined),
        githubToken: githubProfile?.token,
      });
      setGithubBranches(res.branches);
      setGithubBranch(res.manifest.githubBranch);
      setRecentRepos(pushRecentRepo(res.manifest.githubRepo));
      applyManifest(res.manifest);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : '仓库识别失败');
    } finally {
      setDetecting(false);
    }
  };

  /** 批量粘贴导入 .env 变量 */
  const handleApplyPastedEnv = () => {
    const parsed = parsePastedDotEnv(pasteEnvText);
    if (parsed.length === 0) return;
    setEnvVars((prev) => {
      const map = new Map<string, EnvVarEntry>();
      for (const item of prev) {
        if (item.key.trim()) map.set(item.key.trim(), item);
      }
      for (const item of parsed) {
        map.set(item.key, item);
      }
      return Array.from(map.values());
    });
    setPasteEnvText('');
    setShowPasteEnv(false);
    setShowEnvPanel(true);
  };

  /** 发起无状态云端部署并流式展示日志 */
  const runDeploy = async (
    payload: CloudDeployRequest,
    meta: { cfProfileId: string; cfProfileAlias: string }
  ) => {
    setDeploying(true);
    setDeployLogs([]);
    setLogsModalProjectName(payload.projectName);
    setLogsModalRepo(payload.githubRepo);
    setLogsModalOpen(true);

    let lastDoneEvent: DeployLogEvent | null = null;
    try {
      await streamCloudDeployApi(payload, (ev) => {
        setDeployLogs((prev) => (prev.some((x) => x.seq === ev.seq) ? prev : [...prev, ev]));
        if (ev.done) lastDoneEvent = ev;
      });

      if (lastDoneEvent && (lastDoneEvent as DeployLogEvent).result?.success) {
        const res = (lastDoneEvent as DeployLogEvent).result!;
        const {
          cfToken: _t1,
          githubToken: _t2,
          envVars: _vars,
          ...configSnapshot
        } = payload;
        upsertDeployedProjectLocal({
          id: `prj_${crypto.randomUUID().slice(0, 8)}`,
          projectName: payload.projectName,
          cfProfileId: meta.cfProfileId,
          cfProfileAlias: meta.cfProfileAlias,
          githubRepo: payload.githubRepo,
          githubBranch: payload.githubBranch,
          deployMode: payload.deployMode,
          target: payload.target,
          framework: payload.framework,
          primaryUrl: res.primaryUrl || '',
          customDomain: payload.customDomain,
          actionsUrl: res.actionsUrl,
          lastStatus: 'success',
          lastDeployedAt: new Date().toISOString(),
          configSnapshot,
        });
        syncLocalState();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '部署请求异常中断';
      setDeployLogs((prev) => [
        ...prev,
        {
          seq: prev.length + 1,
          time: new Date().toISOString().slice(11, 19),
          level: 'error',
          message: msg,
          done: true,
          result: { success: false, error: msg },
        },
      ]);
    } finally {
      setDeploying(false);
    }
  };

  const handleSubmitDeploy = async () => {
    if (!currentCfProfile) {
      setActiveTab('profiles');
      return;
    }
    const payload: CloudDeployRequest = {
      cfToken: currentCfProfile.token,
      cfAccountId: currentCfProfile.accountId,
      githubToken: githubProfile?.token,
      githubRepo: manifest?.githubRepo || githubRepoInput.trim(),
      githubBranch: githubBranch.trim() || 'main',
      deployMode,
      projectName: projectName.trim(),
      framework,
      target,
      installCommand: installCommand.trim(),
      buildCommand: buildCommand.trim(),
      outputDir: outputDir.trim() || '.',
      workerEntry: workerEntry.trim() || undefined,
      enableSpaFallback,
      enableStaticRoutes,
      writeWranglerFile,
      compatibilityDate,
      nodejsCompat,
      envVars: envVars
        .filter((v) => v.selected && v.key.trim())
        .map((v) => ({ key: v.key.trim(), value: v.value, isSecret: v.isSecret })),
      kvBindings,
      d1Bindings,
      r2Bindings,
      customDomain: resolvedCustomDomain || undefined,
      zoneId: !useManualDomain && selectedZone ? selectedZone.id : undefined,
      waitForSsl,
    };
    await runDeploy(payload, {
      cfProfileId: currentCfProfile.id,
      cfProfileAlias: currentCfProfile.alias,
    });
  };

  const handleRedeployFromRecord = async (record: DeployedProjectRecord) => {
    const cf = cfProfiles.find((p) => p.id === record.cfProfileId) || cfProfiles[0];
    if (!cf) {
      setActiveTab('profiles');
      return;
    }
    await runDeploy(
      {
        ...record.configSnapshot,
        cfToken: cf.token,
        cfAccountId: cf.accountId,
        githubToken: githubProfile?.token,
        envVars: [],
      },
      { cfProfileId: cf.id, cfProfileAlias: cf.alias }
    );
  };

  const hasAnyData = cfProfiles.length > 0 || Boolean(githubProfile) || projects.length > 0;
  const selectedEnvCount = envVars.filter((v) => v.selected && v.key.trim()).length;
  const totalResourcesCount = kvBindings.length + d1Bindings.length + r2Bindings.length;

  return (
    <div className="min-h-screen bg-aurora-canvas text-slate-100">
      {/* 顶部导航栏 */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#06080f]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 shadow-lg shadow-cyan-500/25">
              <Rocket className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">CF Launchpad</h1>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  纯云端无状态
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                GitHub 仓库一键部署至 Cloudflare Pages / Workers · 凭证仅存浏览器本地
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-slate-900/80 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('launch')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                activeTab === 'launch'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              云端发射台
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('projects')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                activeTab === 'projects'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              项目台账
              {projects.length > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    activeTab === 'projects'
                      ? 'bg-slate-950/20 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {projects.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profiles')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                activeTab === 'profiles'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              账号与凭证
              {cfProfiles.length === 0 && <span className="h-2 w-2 rounded-full bg-amber-400" />}
            </button>
          </nav>

          {/* 右侧全局状态指示胶囊 */}
          <button
            type="button"
            onClick={() => setActiveTab('profiles')}
            className="hidden items-center gap-3 rounded-xl border border-white/[0.08] bg-slate-900/70 px-3.5 py-1.5 text-xs transition hover:border-cyan-500/40 xl:flex"
          >
            <span className="flex items-center gap-1.5">
              <Cloud
                className={`h-3.5 w-3.5 ${currentCfProfile ? 'text-orange-400' : 'text-slate-500'}`}
              />
              <span className="text-slate-300">
                {currentCfProfile ? currentCfProfile.alias : 'CF 未绑定'}
              </span>
            </span>
            <span className="h-3 w-px bg-slate-800" />
            <span className="flex items-center gap-1.5">
              <Github className="h-3.5 w-3.5 text-slate-300" />
              <span className="text-slate-300">
                {githubProfile ? `@${githubProfile.username}` : 'GH 匿名'}
              </span>
            </span>
          </button>
        </div>
      </header>

      {/* 主内容区域 */}
      <main className="mx-auto max-w-7xl px-5 py-8">
        {activeTab === 'profiles' ? (
          <ProfilesView
            cfProfiles={cfProfiles}
            githubProfile={githubProfile}
            hasAnyData={hasAnyData}
            onSyncState={syncLocalState}
            onGoLaunch={() => setActiveTab('launch')}
          />
        ) : activeTab === 'projects' ? (
          <ProjectsView
            projects={projects}
            onRedeploy={(r) => void handleRedeployFromRecord(r)}
            onSyncState={syncLocalState}
            onGoLaunch={() => setActiveTab('launch')}
          />
        ) : (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* 左侧主工作流（8 列） */}
            <div className="space-y-6 lg:col-span-8">
              {/* 卡片 1：选择云端 GitHub 仓库与部署模式 */}
              <section className="rounded-2xl border border-white/[0.08] bg-slate-900/65 p-6 shadow-xl backdrop-blur-xl">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-white">1. 选择 GitHub 仓库</h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      搜索你的仓库或粘贴任意 GitHub 链接，自动识别框架、构建配置与 Cloudflare 绑定
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  {/* 如果绑定了 GitHub 账号，提供可搜索仓库选择器 */}
                  {githubProfile && (
                    <RepoPicker
                      repos={githubRepos}
                      loading={loadingRepos}
                      selectedFullName={githubRepoInput}
                      onPickRepo={(selected) => {
                        setGithubRepoInput(selected.fullName);
                        setGithubBranch(selected.defaultBranch);
                        void handleDetect(selected.fullName, selected.defaultBranch);
                      }}
                    />
                  )}

                  {/* 地址输入 + 分支 + 智能识别按钮 */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <input
                      type="text"
                      value={githubRepoInput}
                      onChange={(e) => setGithubRepoInput(e.target.value)}
                      placeholder="输入 GitHub URL 或 owner/repo，例如 GaryLee1314/cf-launchpad"
                      className="sm:col-span-7 rounded-xl border border-slate-700/80 bg-slate-950/80 px-4 py-2.5 font-mono text-sm text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                    />
                    {githubBranches.length > 0 ? (
                      <select
                        value={githubBranch}
                        onChange={(e) => setGithubBranch(e.target.value)}
                        className="sm:col-span-3 rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
                      >
                        {githubBranches.map((b) => (
                          <option key={b} value={b}>
                            分支: {b}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={githubBranch}
                        onChange={(e) => setGithubBranch(e.target.value)}
                        placeholder="分支（留空用默认）"
                        className="sm:col-span-3 rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                      />
                    )}
                    <button
                      type="button"
                      disabled={detecting || !githubRepoInput.trim()}
                      onClick={() => void handleDetect()}
                      className="sm:col-span-2 inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
                    >
                      {detecting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                      识别
                    </button>
                  </div>

                  {/* 最近探测快捷胶囊 */}
                  {recentRepos.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-500">最近使用：</span>
                      {recentRepos.map((repoName) => (
                        <button
                          key={repoName}
                          type="button"
                          onClick={() => {
                            setGithubRepoInput(repoName);
                            void handleDetect(repoName, '');
                          }}
                          className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 font-mono text-[11px] text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300"
                        >
                          {repoName}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* 纯云端三种部署策略 */}
                  <div className="grid grid-cols-1 gap-2.5 pt-1 md:grid-cols-3">
                    {MODE_OPTIONS.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setDeployMode(mode.id)}
                        className={`rounded-xl border p-3.5 text-left transition ${
                          deployMode === mode.id
                            ? 'border-cyan-500/70 bg-cyan-500/10 shadow-sm shadow-cyan-500/10'
                            : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-100">{mode.title}</span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              deployMode === mode.id
                                ? 'bg-cyan-500/20 text-cyan-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {mode.badge}
                          </span>
                        </div>
                        <div className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                          {mode.desc}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {detectError && (
                  <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                    {detectError}
                  </div>
                )}
              </section>

              {/* 卡片 2：未探测时展示极简引导；探测后展示完整配置确认 */}
              {!manifest ? (
                <section className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/35 p-7 backdrop-blur-xl">
                  <div className="mb-4 text-sm font-semibold text-slate-200">
                    零配置云端部署流程预览
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    {[
                      {
                        step: '01',
                        title: '智能指纹探测',
                        detail: '自动识别 Vite / Astro / Next / Hono / 静态网页与构建脚本，无需手写 wrangler 配置。',
                      },
                      {
                        step: '02',
                        title: '自动编排资源',
                        detail: '一键创建 KV / D1 / R2 并自动回填 ID，支持整段粘贴 .env 批量导入环境变量。',
                      },
                      {
                        step: '03',
                        title: 'CI/CD 或直传上线',
                        detail: '自动注入加密 GitHub Actions 或直接内存上传静态资源，顺便配好自定义域名与 SSL。',
                      },
                    ].map((item) => (
                      <div
                        key={item.step}
                        className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-4"
                      >
                        <div className="font-mono text-xs font-bold text-cyan-400">{item.step}</div>
                        <div className="mt-1.5 text-sm font-semibold text-slate-100">
                          {item.title}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">{item.detail}</p>
                      </div>
                    ))}
                  </div>
                </section>
              ) : (
                <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-slate-900/65 p-6 shadow-xl backdrop-blur-xl">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-base font-semibold text-white">2. 部署配置确认</h2>
                      <span className="rounded-md bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                        {framework}
                      </span>
                      {manifest.hasWranglerConfig && (
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                          已读取 {manifest.wranglerFileName}
                        </span>
                      )}
                    </div>
                  </div>

                  {manifest.notes.length > 0 && (
                    <div className="space-y-1 rounded-xl border border-cyan-500/20 bg-cyan-500/5 px-4 py-3 text-xs text-cyan-200/90">
                      {manifest.notes.map((n, i) => (
                        <div key={i}>• {n}</div>
                      ))}
                    </div>
                  )}

                  {deployMode === 'github_actions' && !githubProfile && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                      <span>
                        使用「自动注入 GitHub Actions」需要先在账号页绑定 GitHub Token（含 repo 与 workflow 权限）。
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('profiles')}
                        className="rounded-lg bg-amber-400 px-3 py-1 font-semibold text-slate-950"
                      >
                        去绑定
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        目标 Cloudflare 账号
                      </label>
                      <select
                        value={selectedCfProfileId}
                        onChange={(e) => setSelectedCfProfileId(e.target.value)}
                        className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
                      >
                        {cfProfiles.length === 0 ? (
                          <option value="">请先添加 Cloudflare 账号</option>
                        ) : (
                          cfProfiles.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.alias} ({p.accountName})
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        部署目标类型
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        {(['pages', 'workers'] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setTarget(t)}
                            className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                              target === t
                                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {t === 'pages' ? 'CF Pages' : 'CF Workers'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        项目名称（决定默认域名）
                      </label>
                      <input
                        type="text"
                        value={projectName}
                        onChange={(e) => setProjectName(e.target.value)}
                        className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        构建命令（纯静态可留空）
                      </label>
                      <input
                        type="text"
                        value={buildCommand}
                        onChange={(e) => setBuildCommand(e.target.value)}
                        placeholder="例如 npm run build"
                        className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        {target === 'pages' ? '静态输出目录' : '静态资源目录（可选）'}
                      </label>
                      <input
                        type="text"
                        value={outputDir}
                        onChange={(e) => setOutputDir(e.target.value)}
                        placeholder="例如 dist 或 ."
                        className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        {target === 'workers' ? 'Worker 入口文件' : '依赖安装命令'}
                      </label>
                      {target === 'workers' ? (
                        <input
                          type="text"
                          value={workerEntry}
                          onChange={(e) => setWorkerEntry(e.target.value)}
                          placeholder="例如 src/index.ts"
                          className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                        />
                      ) : (
                        <input
                          type="text"
                          value={installCommand}
                          onChange={(e) => setInstallCommand(e.target.value)}
                          placeholder="例如 npm install"
                          className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                        />
                      )}
                    </div>
                  </div>

                  {/* 自定义域名快捷绑定 */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                        <Globe className="h-4 w-4 text-cyan-400" />
                        <span>自定义域名绑定（可选）</span>
                      </div>
                      {currentCfProfile && currentCfProfile.zones.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setUseManualDomain((v) => !v)}
                          className="text-[11px] text-cyan-400 hover:underline"
                        >
                          {useManualDomain ? '切换为根域名下拉拼接' : '改为手动输入完整域名'}
                        </button>
                      )}
                    </div>

                    {!useManualDomain && currentCfProfile && currentCfProfile.zones.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          type="text"
                          value={domainPrefix}
                          onChange={(e) => setDomainPrefix(e.target.value)}
                          placeholder="子域前缀（如 app，填 @ 表示根域）"
                          className="w-64 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                        />
                        <span className="text-slate-500">.</span>
                        <select
                          value={selectedZoneId}
                          onChange={(e) => setSelectedZoneId(e.target.value)}
                          className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                        >
                          {currentCfProfile.zones.map((z) => (
                            <option key={z.id} value={z.id}>
                              {z.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={customFullDomain}
                        onChange={(e) => setCustomFullDomain(e.target.value)}
                        placeholder="输入完整域名，如 app.example.com（留空则使用默认域名）"
                        className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                      />
                    )}
                  </div>

                  {/* 折叠区 1：环境变量 / Secrets（支持批量粘贴 .env） */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/40">
                    <button
                      type="button"
                      onClick={() => setShowEnvPanel((v) => !v)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-200"
                    >
                      <span className="flex items-center gap-2">
                        {showEnvPanel ? (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-400" />
                        )}
                        环境变量与 Secrets（已识别 {envVars.length} 项 · 已选 {selectedEnvCount} 项）
                      </span>
                      <span className="text-[11px] text-slate-500">支持整段粘贴 .env 导入</span>
                    </button>
                    {showEnvPanel && (
                      <div className="space-y-3 border-t border-slate-800/80 p-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setEnvVars((prev) => [
                                ...prev,
                                {
                                  key: '',
                                  value: '',
                                  isSecret: false,
                                  selected: true,
                                  source: 'manual',
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            新增单条
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowPasteEnv((v) => !v)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-300 hover:bg-cyan-500/20"
                          >
                            <ClipboardPaste className="h-3.5 w-3.5" />
                            批量粘贴 .env
                          </button>
                        </div>

                        {showPasteEnv && (
                          <div className="space-y-2 rounded-xl border border-cyan-500/30 bg-slate-900/80 p-3">
                            <textarea
                              rows={4}
                              value={pasteEnvText}
                              onChange={(e) => setPasteEnvText(e.target.value)}
                              placeholder={'直接粘贴整段 .env 内容，例如：\nAPI_KEY=sk-xxxx\nADMIN_PASSWORD=123456'}
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setShowPasteEnv(false)}
                                className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={handleApplyPastedEnv}
                                className="rounded-lg bg-cyan-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                              >
                                解析并导入
                              </button>
                            </div>
                          </div>
                        )}

                        {envVars.map((item, idx) => (
                          <div key={idx} className="flex flex-wrap items-center gap-2">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) =>
                                setEnvVars((prev) =>
                                  prev.map((v, i) =>
                                    i === idx ? { ...v, selected: e.target.checked } : v
                                  )
                                )
                              }
                              className="accent-cyan-500"
                            />
                            <input
                              type="text"
                              value={item.key}
                              onChange={(e) =>
                                setEnvVars((prev) =>
                                  prev.map((v, i) =>
                                    i === idx ? { ...v, key: e.target.value } : v
                                  )
                                )
                              }
                              placeholder="KEY"
                              className="w-44 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                            />
                            <input
                              type={item.isSecret ? 'password' : 'text'}
                              value={item.value}
                              onChange={(e) =>
                                setEnvVars((prev) =>
                                  prev.map((v, i) =>
                                    i === idx ? { ...v, value: e.target.value } : v
                                  )
                                )
                              }
                              placeholder="VALUE"
                              className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                            />
                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <input
                                type="checkbox"
                                checked={item.isSecret}
                                onChange={(e) =>
                                  setEnvVars((prev) =>
                                    prev.map((v, i) =>
                                      i === idx ? { ...v, isSecret: e.target.checked } : v
                                    )
                                  )
                                }
                                className="accent-cyan-500"
                              />
                              Secret
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setEnvVars((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 折叠区 2：KV / D1 / R2 资源绑定 */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/40">
                    <button
                      type="button"
                      onClick={() => setShowResourcePanel((v) => !v)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-200"
                    >
                      <span className="flex items-center gap-2">
                        {showResourcePanel ? (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-400" />
                        )}
                        <Database className="h-3.5 w-3.5 text-cyan-400" />
                        Cloudflare 资源自动创建与绑定（KV: {kvBindings.length} · D1:{' '}
                        {d1Bindings.length} · R2: {r2Bindings.length}）
                      </span>
                      <span className="text-[11px] text-slate-500">自动创建并回填 ID</span>
                    </button>
                    {showResourcePanel && (
                      <div className="space-y-3 border-t border-slate-800/80 p-4 text-xs">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setKvBindings((p) => [
                                ...p,
                                {
                                  binding: p.length === 0 ? 'KV' : `KV_${p.length + 1}`,
                                  namespaceTitle: `${projectName || 'app'}-kv`,
                                  autoCreate: true,
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
                          >
                            <Plus className="h-3 w-3" /> 添加 KV
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setD1Bindings((p) => [
                                ...p,
                                {
                                  binding: p.length === 0 ? 'DB' : `DB_${p.length + 1}`,
                                  databaseName: `${projectName || 'app'}-db`,
                                  autoCreate: true,
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
                          >
                            <Plus className="h-3 w-3" /> 添加 D1
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setR2Bindings((p) => [
                                ...p,
                                {
                                  binding: p.length === 0 ? 'BUCKET' : `BUCKET_${p.length + 1}`,
                                  bucketName: `${projectName || 'app'}-bucket`,
                                  autoCreate: true,
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
                          >
                            <Plus className="h-3 w-3" /> 添加 R2
                          </button>
                        </div>

                        {kvBindings.map((kv, i) => (
                          <div key={`kv-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded bg-cyan-500/15 px-1.5 py-0.5 text-center font-semibold text-cyan-300">
                              KV
                            </span>
                            <input
                              type="text"
                              value={kv.binding}
                              onChange={(e) =>
                                setKvBindings((prev) =>
                                  prev.map((x, idx) =>
                                    idx === i ? { ...x, binding: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="变量名 (KV)"
                              className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <input
                              type="text"
                              value={kv.namespaceTitle}
                              onChange={(e) =>
                                setKvBindings((prev) =>
                                  prev.map((x, idx) =>
                                    idx === i ? { ...x, namespaceTitle: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="KV 命名空间名称"
                              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setKvBindings((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="p-1 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}

                        {d1Bindings.map((d1, i) => (
                          <div key={`d1-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded bg-purple-500/15 px-1.5 py-0.5 text-center font-semibold text-purple-300">
                              D1
                            </span>
                            <input
                              type="text"
                              value={d1.binding}
                              onChange={(e) =>
                                setD1Bindings((prev) =>
                                  prev.map((x, idx) =>
                                    idx === i ? { ...x, binding: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="变量名 (DB)"
                              className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <input
                              type="text"
                              value={d1.databaseName}
                              onChange={(e) =>
                                setD1Bindings((prev) =>
                                  prev.map((x, idx) =>
                                    idx === i ? { ...x, databaseName: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="数据库名称"
                              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            {d1.schemaFile && (
                              <span className="text-[11px] text-emerald-300">
                                自动执行 {d1.schemaFile}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setD1Bindings((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="p-1 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}

                        {r2Bindings.map((r2, i) => (
                          <div key={`r2-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded bg-amber-500/15 px-1.5 py-0.5 text-center font-semibold text-amber-300">
                              R2
                            </span>
                            <input
                              type="text"
                              value={r2.binding}
                              onChange={(e) =>
                                setR2Bindings((prev) =>
                                  prev.map((x, idx) =>
                                    idx === i ? { ...x, binding: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="变量名 (BUCKET)"
                              className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <input
                              type="text"
                              value={r2.bucketName}
                              onChange={(e) =>
                                setR2Bindings((prev) =>
                                  prev.map((x, idx) =>
                                    idx === i ? { ...x, bucketName: e.target.value } : x
                                  )
                                )
                              }
                              placeholder="存储桶名称"
                              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setR2Bindings((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="p-1 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 折叠区 3：高级兼容性选项 */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/40">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedPanel((v) => !v)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-200"
                    >
                      <span className="flex items-center gap-2">
                        {showAdvancedPanel ? (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-slate-400" />
                        )}
                        <Settings2 className="h-3.5 w-3.5 text-slate-400" />
                        高级运行选项（兼容性日期：{compatibilityDate}）
                      </span>
                    </button>
                    {showAdvancedPanel && (
                      <div className="grid grid-cols-1 gap-3 border-t border-slate-800/80 p-4 text-xs sm:grid-cols-2">
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={writeWranglerFile}
                            onChange={(e) => setWriteWranglerFile(e.target.checked)}
                            className="accent-cyan-500"
                          />
                          提交标准 wrangler.jsonc 到仓库
                        </label>
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={enableSpaFallback}
                            onChange={(e) => setEnableSpaFallback(e.target.checked)}
                            className="accent-cyan-500"
                          />
                          开启 SPA 单页路由回退
                        </label>
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={enableStaticRoutes}
                            onChange={(e) => setEnableStaticRoutes(e.target.checked)}
                            className="accent-cyan-500"
                          />
                          生成 _routes.json（静态资源直出）
                        </label>
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={nodejsCompat}
                            onChange={(e) => setNodejsCompat(e.target.checked)}
                            className="accent-cyan-500"
                          />
                          开启 nodejs_compat 兼容标志
                        </label>
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={waitForSsl}
                            onChange={(e) => setWaitForSsl(e.target.checked)}
                            className="accent-cyan-500"
                          />
                          绑定自定义域名后等待 SSL 激活
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400">compatibility_date：</span>
                          <input
                            type="text"
                            value={compatibilityDate}
                            onChange={(e) => setCompatibilityDate(e.target.value)}
                            className="w-32 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}
            </div>

            {/* 右侧：固定实时部署概览与发射面板（4 列） */}
            <aside className="lg:sticky lg:top-24 lg:col-span-4">
              <div className="space-y-5 rounded-2xl border border-white/[0.08] bg-slate-900/75 p-6 shadow-2xl backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
                  <h3 className="text-sm font-semibold text-white">部署拓扑实时预览</h3>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                    {target === 'pages' ? 'Cloudflare Pages' : 'Cloudflare Workers'}
                  </span>
                </div>

                {/* 环境就绪检查 */}
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                    <span className="flex items-center gap-2 text-slate-400">
                      <Cloud className="h-4 w-4 text-orange-400" />
                      Cloudflare 账号
                    </span>
                    {currentCfProfile ? (
                      <span className="flex items-center gap-1 font-medium text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {currentCfProfile.alias}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveTab('profiles')}
                        className="font-semibold text-amber-300 underline"
                      >
                        去添加 →
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                    <span className="flex items-center gap-2 text-slate-400">
                      <Github className="h-4 w-4 text-slate-300" />
                      GitHub 仓库
                    </span>
                    <span className="max-w-[170px] truncate font-mono text-slate-200">
                      {manifest ? manifest.githubRepo : githubRepoInput.trim() || '待选择'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                    <span className="text-slate-400">部署方式</span>
                    <span className="font-medium text-cyan-300">
                      {MODE_OPTIONS.find((m) => m.id === deployMode)?.title}
                    </span>
                  </div>
                </div>

                {/* 预计访问域名 */}
                <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-4">
                  <div className="text-[11px] font-medium text-cyan-300/80">
                    预计上线访问入口
                  </div>
                  <div className="mt-1.5 break-all font-mono text-xs font-semibold text-white">
                    {previewTargetUrl}
                  </div>
                  {manifest && (
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded bg-slate-900/90 px-2 py-0.5 text-slate-300">
                        变量 {selectedEnvCount} 项
                      </span>
                      <span className="rounded bg-slate-900/90 px-2 py-0.5 text-slate-300">
                        绑定资源 {totalResourcesCount} 个
                      </span>
                    </div>
                  )}
                </div>

                {/* 主发射按钮 */}
                {!currentCfProfile ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('profiles')}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/10 transition hover:bg-amber-300"
                  >
                    先绑定 Cloudflare 账号
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={deploying || !manifest || !projectName.trim()}
                    onClick={() => void handleSubmitDeploy()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 px-5 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {deploying ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Rocket className="h-4 w-4" />
                    )}
                    {manifest ? '立即云端发射部署' : '请先识别 GitHub 仓库'}
                  </button>
                )}

                <p className="text-center text-[11px] leading-relaxed text-slate-500">
                  所有 Token 仅随本次请求在边缘内存中转，不保存于服务端
                </p>
              </div>
            </aside>
          </div>
        )}
      </main>

      {/* 实时日志流弹窗 */}
      <DeployLogsModal
        open={logsModalOpen}
        projectName={logsModalProjectName || projectName || '项目'}
        githubRepo={logsModalRepo}
        githubToken={githubProfile?.token}
        logs={deployLogs}
        onClose={() => setLogsModalOpen(false)}
      />
    </div>
  );
}
