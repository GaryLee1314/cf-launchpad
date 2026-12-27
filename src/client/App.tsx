/**
 * CF Launchpad（纯云端无状态版）主应用组件
 * 采用聚焦式三步向导流：1. 连接 Cloudflare（前置） -> 2. 选择并识别 GitHub 仓库 -> 3. 确认配置与资源绑定一键部署
 */
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  Github,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Plus,
  Rocket,
  Search,
  Settings2,
  ShieldCheck,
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
import {
  buildGithubPrefilledTokenUrl,
  detectGithubProjectApi,
  fetchGithubReposApi,
  streamCloudDeployApi,
  verifyGithubTokenApi,
} from './lib/api.ts';
import {
  loadCfProfiles,
  loadDeployedProjects,
  loadGithubProfile,
  loadRecentRepos,
  pushRecentRepo,
  saveGithubProfileLocal,
  upsertDeployedProjectLocal,
} from './lib/localStore.ts';

type WizardStep = 1 | 2 | 3;

/** 解析用户批量粘贴的 .env 文本 */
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
    id: 'cf_git',
    title: '绑定 Cloudflare 原生 Git',
    badge: '零仓库侵入',
    desc: '仅关联 GitHub 与 Pages 自动构建；同步自动建好 KV / D1（含建表）/ R2 与环境变量，不往仓库写文件',
  },
  {
    id: 'github_actions',
    title: '自动注入 GitHub Actions',
    badge: '全能推荐',
    desc: '适合 Workers / Cron 或复杂项目：自动回填 wrangler.jsonc、生成工作流并加密写入 Secrets',
  },
  {
    id: 'direct_static',
    title: '纯静态 / 产物在线直传',
    badge: '极速上线',
    desc: '无需构建命令，直接从 GitHub 拉取静态文件与绑定配置，几秒内直接上线',
  },
];

export function App() {
  const [cfProfiles, setCfProfiles] = useState<CfProfileLocal[]>(() => loadCfProfiles());
  const [githubProfile, setGithubProfile] = useState<GithubProfileLocal | null>(() =>
    loadGithubProfile()
  );
  const [projects, setProjects] = useState<DeployedProjectRecord[]>(() =>
    loadDeployedProjects()
  );
  const [recentRepos, setRecentRepos] = useState<string[]>(() => loadRecentRepos());

  // 视图控制：未连接 CF 账号时强制从第 1 步开始；已连接过则直接进入第 2 步选仓库
  const [showProjectsView, setShowProjectsView] = useState(false);
  const [step, setStep] = useState<WizardStep>(() => (loadCfProfiles().length > 0 ? 2 : 1));
  const [selectedCfProfileId, setSelectedCfProfileId] = useState<string>(
    () => loadCfProfiles()[0]?.id || ''
  );

  // Step 2：GitHub 仓库选择与内联快捷绑定
  const [githubRepoInput, setGithubRepoInput] = useState('');
  const [githubBranch, setGithubBranch] = useState('');
  const [githubBranches, setGithubBranches] = useState<string[]>([]);
  const [githubRepos, setGithubRepos] = useState<GithubRepoSummary[]>([]);
  const [repoSearchKeyword, setRepoSearchKeyword] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [showInlineGhBind, setShowInlineGhBind] = useState(false);
  const [inlineGhToken, setInlineGhToken] = useState('');
  const [showInlineGhToken, setShowInlineGhToken] = useState(false);
  const [bindingInlineGh, setBindingInlineGh] = useState(false);
  const [inlineGhError, setInlineGhError] = useState('');

  // Step 3：探测结果与可调参数
  const [detecting, setDetecting] = useState(false);
  const [detectingRepoName, setDetectingRepoName] = useState('');
  const [detectError, setDetectError] = useState('');
  const [manifest, setManifest] = useState<ProjectManifest | null>(null);

  const [deployMode, setDeployMode] = useState<GithubDeployMode>('cf_git');
  const [projectName, setProjectName] = useState('');
  const [target, setTarget] = useState<'pages' | 'workers'>('pages');
  const [framework, setFramework] = useState('');
  const [installCommand, setInstallCommand] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [workerEntry, setWorkerEntry] = useState('');
  const [assetsBinding, setAssetsBinding] = useState<string | undefined>(undefined);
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

  // 高级配置折叠
  const [showExtraConfig, setShowExtraConfig] = useState(false);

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
      setStep(1);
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

  const filteredGithubRepos = useMemo(() => {
    const q = repoSearchKeyword.trim().toLowerCase();
    const list = q
      ? githubRepos.filter(
          (r) =>
            r.fullName.toLowerCase().includes(q) ||
            (r.description && r.description.toLowerCase().includes(q))
        )
      : githubRepos;
    return list.slice(0, 8);
  }, [githubRepos, repoSearchKeyword]);

  const applyManifest = (m: ProjectManifest) => {
    setManifest(m);
    // 如果是 Workers 项目推荐 github_actions；Pages 项目默认优先用绑定原生 Git 或直传
    setDeployMode(
      m.target === 'workers'
        ? 'github_actions'
        : m.recommendedMode === 'direct_static'
          ? 'direct_static'
          : 'cf_git'
    );
    setProjectName(m.suggestedProjectName);
    setTarget(m.target);
    setFramework(m.framework);
    setInstallCommand(m.installCommand);
    setBuildCommand(m.buildCommand);
    setOutputDir(m.outputDir);
    setWorkerEntry(m.workerEntry || '');
    setAssetsBinding(m.assetsBinding);
    setEnableSpaFallback(m.enableSpaFallback);
    setEnableStaticRoutes(m.enableStaticRoutes);
    setWriteWranglerFile(m.target === 'workers');
    setCompatibilityDate(m.compatibilityDate);
    setNodejsCompat(m.nodejsCompat);
    setEnvVars(m.envVars);
    setKvBindings(m.kvBindings);
    setD1Bindings(m.d1Bindings);
    setR2Bindings(m.r2Bindings);
    // 如果识别出了后端资源绑定或必填环境变量，自动展开高级区提醒用户确认
    setShowExtraConfig(
      m.envVars.length > 0 ||
        m.kvBindings.length > 0 ||
        m.d1Bindings.length > 0 ||
        m.r2Bindings.length > 0
    );
  };

  /** 识别仓库并跳转到第 3 步 */
  const handleDetectAndNext = async (overrideRepo?: string, overrideBranch?: string) => {
    const repoStr = (overrideRepo ?? githubRepoInput).trim();
    if (!repoStr) {
      setDetectError('请输入 GitHub 仓库地址或 owner/repo');
      return;
    }
    setDetecting(true);
    setDetectingRepoName(repoStr);
    setDetectError('');
    try {
      const res = await detectGithubProjectApi({
        repo: repoStr,
        branch: overrideBranch ?? (githubBranch.trim() || undefined),
        githubToken: githubProfile?.token,
      });
      setGithubRepoInput(res.manifest.githubRepo);
      setGithubBranches(res.branches);
      setGithubBranch(res.manifest.githubBranch);
      setRecentRepos(pushRecentRepo(res.manifest.githubRepo));
      applyManifest(res.manifest);
      setStep(3);
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : '仓库识别失败');
    } finally {
      setDetecting(false);
      setDetectingRepoName('');
    }
  };

  /** Step 2 内联快捷绑定 GitHub */
  const handleInlineBindGithub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineGhToken.trim()) return;
    setBindingInlineGh(true);
    setInlineGhError('');
    try {
      const res = await verifyGithubTokenApi(inlineGhToken.trim());
      saveGithubProfileLocal({
        username: res.user.username,
        name: res.user.name,
        avatarUrl: res.user.avatarUrl,
        token: inlineGhToken.trim(),
        updatedAt: new Date().toISOString(),
      });
      setInlineGhToken('');
      setShowInlineGhBind(false);
      syncLocalState();
    } catch (err) {
      setInlineGhError(err instanceof Error ? err.message : 'GitHub Token 校验失败');
    } finally {
      setBindingInlineGh(false);
    }
  };

  /** 批量粘贴导入 .env */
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
  };

  /** 执行部署并流式展示日志 */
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
      setStep(1);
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
      assetsBinding,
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
      setShowProjectsView(false);
      setStep(1);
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

  const selectedEnvCount = envVars.filter((v) => v.selected && v.key.trim()).length;
  const totalResourcesCount = kvBindings.length + d1Bindings.length + r2Bindings.length;

  return (
    <div className="min-h-screen bg-aurora-canvas text-slate-100">
      {/* 极简顶栏 */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#06080f]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          <button
            type="button"
            onClick={() => {
              setShowProjectsView(false);
              setStep(cfProfiles.length > 0 ? 2 : 1);
            }}
            className="flex items-center gap-3 text-left"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 shadow-lg shadow-cyan-500/25">
              <Rocket className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-white">CF Launchpad</span>
                <span className="hidden items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 sm:inline-flex">
                  <ShieldCheck className="h-3 w-3" />
                  纯云端无状态
                </span>
              </div>
              <p className="text-xs text-slate-400">GitHub → Cloudflare 一键零配置上线</p>
            </div>
          </button>

          <div className="flex items-center gap-2.5">
            {currentCfProfile && (
              <button
                type="button"
                onClick={() => {
                  setShowProjectsView(false);
                  setStep(1);
                }}
                className="hidden items-center gap-1.5 rounded-xl border border-white/[0.08] bg-slate-900/80 px-3 py-2 text-xs text-slate-300 transition hover:border-cyan-500/40 sm:inline-flex"
                title="切换或管理 Cloudflare / GitHub 账号"
              >
                <Cloud className="h-3.5 w-3.5 text-orange-400" />
                <span>{currentCfProfile.alias}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowProjectsView((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                showProjectsView
                  ? 'border-cyan-400 bg-cyan-500 text-slate-950'
                  : 'border-white/[0.08] bg-slate-900/80 text-slate-200 hover:border-slate-700'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              项目台账
              {projects.length > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                    showProjectsView
                      ? 'bg-slate-950/20 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {projects.length}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* 居中单轴主舞台 */}
      <main className="mx-auto max-w-4xl px-5 py-8 sm:py-10">
        {showProjectsView ? (
          <ProjectsView
            projects={projects}
            cfProfiles={cfProfiles}
            onRedeploy={(r) => void handleRedeployFromRecord(r)}
            onSyncState={syncLocalState}
            onBackWizard={() => setShowProjectsView(false)}
          />
        ) : (
          <div className="space-y-8">
            {/* 三步进度条 */}
            <nav className="grid grid-cols-3 gap-3">
              {[
                {
                  num: 1 as const,
                  title: '连接 Cloudflare',
                  sub: currentCfProfile ? currentCfProfile.alias : '先授权账号',
                  done: cfProfiles.length > 0 && step > 1,
                  enabled: true,
                },
                {
                  num: 2 as const,
                  title: '选择 GitHub 仓库',
                  sub: manifest ? manifest.githubRepo : '选库并自动识别',
                  done: Boolean(manifest) && step > 2,
                  enabled: cfProfiles.length > 0,
                },
                {
                  num: 3 as const,
                  title: '确认并部署上线',
                  sub: manifest ? previewTargetUrl.replace('https://', '') : '绑定资源与域名',
                  done: false,
                  enabled: cfProfiles.length > 0 && Boolean(manifest),
                },
              ].map((item) => {
                const isActive = step === item.num;
                return (
                  <button
                    key={item.num}
                    type="button"
                    disabled={!item.enabled}
                    onClick={() => item.enabled && setStep(item.num)}
                    className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                      isActive
                        ? 'border-cyan-400/70 bg-cyan-500/10 shadow-lg shadow-cyan-500/10'
                        : item.done
                          ? 'border-emerald-500/30 bg-emerald-500/[0.06] hover:border-emerald-500/50'
                          : 'border-white/[0.06] bg-slate-900/50 opacity-55'
                    } disabled:cursor-not-allowed`}
                  >
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        isActive
                          ? 'bg-cyan-400 text-slate-950'
                          : item.done
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.done ? <Check className="h-4 w-4" /> : item.num}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-white">{item.title}</div>
                      <div className="truncate text-xs text-slate-400">{item.sub}</div>
                    </div>
                  </button>
                );
              })}
            </nav>

            {/* 第 1 步：连接 Cloudflare（前置步骤） */}
            {step === 1 && (
              <ProfilesView
                cfProfiles={cfProfiles}
                selectedCfProfileId={selectedCfProfileId}
                githubProfile={githubProfile}
                onSelectCfProfile={(id) => setSelectedCfProfileId(id)}
                onSyncState={syncLocalState}
                onContinueNext={() => setStep(2)}
              />
            )}

            {/* 第 2 步：选择并识别 GitHub 仓库 */}
            {step === 2 && (
              <section className="space-y-6 rounded-2xl border border-white/[0.08] bg-slate-900/70 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-bold text-white">选择要部署的 GitHub 仓库</h2>
                    <p className="mt-1 text-sm text-slate-400">
                      输入任意仓库链接或直接从你的仓库列表中挑选，系统会自动识别框架与后端绑定需求。
                    </p>
                  </div>
                  {githubProfile ? (
                    <span className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300">
                      <Github className="h-3.5 w-3.5" />
                      @{githubProfile.username}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowInlineGhBind((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
                      绑定 GitHub 列出我的仓库
                    </button>
                  )}
                </div>

                {/* 内联快捷绑定 GitHub（不用跳页面） */}
                {showInlineGhBind && !githubProfile && (
                  <form
                    onSubmit={(e) => void handleInlineBindGithub(e)}
                    className="space-y-3 rounded-xl border border-cyan-500/30 bg-slate-950/70 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                      <span>绑定后即可直接列出并部署你的私有/公有仓库</span>
                      <a
                        href={buildGithubPrefilledTokenUrl()}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                      >
                        一键生成 GitHub Token (repo + workflow)
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type={showInlineGhToken ? 'text' : 'password'}
                          value={inlineGhToken}
                          onChange={(e) => setInlineGhToken(e.target.value)}
                          placeholder="粘贴 GitHub PAT (ghp_...)"
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2.5 pl-3.5 pr-10 font-mono text-sm text-white placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowInlineGhToken((v) => !v)}
                          className="absolute inset-y-0 right-3 flex items-center text-slate-400"
                        >
                          {showInlineGhToken ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                      <button
                        type="submit"
                        disabled={bindingInlineGh || !inlineGhToken.trim()}
                        className="rounded-xl bg-slate-100 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-white disabled:opacity-40"
                      >
                        {bindingInlineGh ? '校验中...' : '确认绑定'}
                      </button>
                    </div>
                    {inlineGhError && <div className="text-xs text-rose-300">{inlineGhError}</div>}
                  </form>
                )}

                {/* 直接输入仓库地址 */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <input
                    type="text"
                    value={githubRepoInput}
                    onChange={(e) => setGithubRepoInput(e.target.value)}
                    placeholder="输入 GitHub 地址或 owner/repo，如 GaryLee1314/cf-launchpad"
                    className="sm:col-span-7 rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 font-mono text-sm text-white placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={githubBranch}
                    onChange={(e) => setGithubBranch(e.target.value)}
                    placeholder="分支（留空用默认）"
                    className="sm:col-span-2 rounded-xl border border-slate-700 bg-slate-950/80 px-3.5 py-3 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={detecting || !githubRepoInput.trim()}
                    onClick={() => void handleDetectAndNext()}
                    className="sm:col-span-3 inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
                  >
                    {detecting && detectingRepoName === githubRepoInput.trim() ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    识别并继续
                  </button>
                </div>

                {detectError && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                    {detectError}
                  </div>
                )}

                {/* 最近识别仓库快捷胶囊 */}
                {recentRepos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">最近使用：</span>
                    {recentRepos.map((repoName) => (
                      <button
                        key={repoName}
                        type="button"
                        onClick={() => void handleDetectAndNext(repoName, '')}
                        className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 font-mono text-xs text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300"
                      >
                        {repoName}
                      </button>
                    ))}
                  </div>
                )}

                {/* 若已绑定 GitHub：直接平铺可搜索仓库卡片 */}
                {githubProfile && (
                  <div className="space-y-3 border-t border-slate-800/80 pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        或直接点击你的仓库导入（共 {githubRepos.length} 个）
                      </span>
                      <div className="relative w-full max-w-xs">
                        <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                        <input
                          type="text"
                          value={repoSearchKeyword}
                          onChange={(e) => setRepoSearchKeyword(e.target.value)}
                          placeholder="搜索仓库名..."
                          className="w-full rounded-xl border border-slate-800 bg-slate-950/80 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    {loadingRepos ? (
                      <div className="flex items-center justify-center py-10 text-sm text-slate-400">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
                        正在加载你的 GitHub 仓库列表...
                      </div>
                    ) : filteredGithubRepos.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
                        没有找到匹配的仓库
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {filteredGithubRepos.map((repo) => {
                          const isBusy = detecting && detectingRepoName === repo.fullName;
                          return (
                            <button
                              key={repo.fullName}
                              type="button"
                              disabled={detecting}
                              onClick={() =>
                                void handleDetectAndNext(repo.fullName, repo.defaultBranch)
                              }
                              className="group flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-left transition hover:border-cyan-500/50 hover:bg-slate-800/60 disabled:opacity-60"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="truncate font-mono text-sm font-semibold text-white group-hover:text-cyan-300">
                                    {repo.name}
                                  </span>
                                  {repo.private && (
                                    <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                  )}
                                </div>
                                <div className="mt-1 truncate text-xs text-slate-400">
                                  {repo.description || repo.fullName}
                                </div>
                                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
                                  <GitBranch className="h-3 w-3" />
                                  <span>{repo.defaultBranch}</span>
                                </div>
                              </div>
                              <div className="shrink-0 pt-1 text-slate-500 group-hover:text-cyan-300">
                                {isBusy ? (
                                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                                ) : (
                                  <ArrowRight className="h-4 w-4" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-slate-800/80 pt-4">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    返回管理账号
                  </button>
                  {manifest && (
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:text-cyan-300"
                    >
                      回到刚才识别的配置
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* 第 3 步：确认配置与一键部署 */}
            {step === 3 && manifest && (
              <section className="space-y-6 rounded-2xl border border-white/[0.08] bg-slate-900/70 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
                {/* 顶部部署概览横幅 */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-white">
                        {manifest.githubRepo}
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                        {githubBranch}
                      </span>
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                        {framework}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span>目标账号：</span>
                      {cfProfiles.length > 1 ? (
                        <select
                          value={selectedCfProfileId}
                          onChange={(e) => setSelectedCfProfileId(e.target.value)}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs font-semibold text-slate-100 focus:border-cyan-500 focus:outline-none"
                        >
                          {cfProfiles.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.alias}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <strong className="text-slate-200">{currentCfProfile?.alias}</strong>
                      )}
                      <span>· 预计入口：</span>
                      <span className="font-mono text-cyan-300">{previewTargetUrl}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    更换仓库
                  </button>
                </div>

                {manifest.notes.length > 0 && (
                  <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3 text-xs text-slate-300">
                    {manifest.notes.map((n, i) => (
                      <div key={i}>• {n}</div>
                    ))}
                  </div>
                )}

                {/* 部署方式 3 选 1（选择非 Actions 模式时自动联动切换为 CF Pages） */}
                <div>
                  <label className="mb-2.5 block text-sm font-semibold text-white">
                    选择连接与部署方式
                  </label>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {MODE_OPTIONS.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          setDeployMode(mode.id);
                          if (mode.id !== 'github_actions' && target === 'workers') {
                            setTarget('pages');
                          }
                        }}
                        className={`rounded-xl border p-4 text-left transition ${
                          deployMode === mode.id
                            ? 'border-cyan-400 bg-cyan-500/10 shadow-md shadow-cyan-500/10'
                            : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white">{mode.title}</span>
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
                        <p className="mt-2 text-xs leading-relaxed text-slate-400">{mode.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {deployMode === 'github_actions' && !githubProfile && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                    <span>
                      「自动注入 GitHub Actions」需要绑定 GitHub Token 才能向仓库写入工作流和 Secrets。
                    </span>
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="rounded-lg bg-amber-400 px-3 py-1 font-semibold text-slate-950"
                    >
                      去第 1 步绑定
                    </button>
                  </div>
                )}

                {/* 核心参数（大号舒适控件） */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      部署目标平台
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setTarget('pages')}
                        className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                          target === 'pages'
                            ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        CF Pages
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTarget('workers');
                          if (deployMode !== 'github_actions') {
                            setDeployMode('github_actions');
                          }
                        }}
                        title="选择 CF Workers 将自动切换为 GitHub Actions 部署模式"
                        className={`rounded-xl border py-2.5 text-xs font-semibold transition ${
                          target === 'workers'
                            ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        CF Workers
                      </button>
                    </div>
                    {deployMode !== 'github_actions' && (
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        当前方式仅支持 CF Pages（点 CF Workers 会自动切换为 GitHub Actions）
                      </p>
                    )}
                    {target === 'workers' && currentCfProfile?.capabilities && !currentCfProfile.capabilities.workers && (
                      <p className="mt-1.5 text-[11px] text-amber-300">
                        ⚠️ 当前 Token 缺 Workers 权限，建议回第 1 步重新用「一键生成 Token」创建。
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      项目名称（决定默认域名）
                    </label>
                    <input
                      type="text"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      切换部署分支
                    </label>
                    <select
                      value={githubBranch}
                      onChange={(e) => setGithubBranch(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
                    >
                      {(githubBranches.length > 0 ? githubBranches : [githubBranch || 'main']).map(
                        (b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                </div>

                {/* 自定义域名（选配） */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                      <Globe className="h-4 w-4 text-cyan-400" />
                      <span>自定义域名（可选，留空直接用默认域名）</span>
                    </div>
                    {currentCfProfile && currentCfProfile.zones.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setUseManualDomain((v) => !v)}
                        className="text-xs text-cyan-400 hover:underline"
                      >
                        {useManualDomain ? '切换为根域名下拉拼接' : '手动输入完整域名'}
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
                        className="w-64 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 font-mono text-sm text-white focus:border-cyan-500 focus:outline-none"
                      />
                      <span className="text-slate-500">.</span>
                      <select
                        value={selectedZoneId}
                        onChange={(e) => setSelectedZoneId(e.target.value)}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white focus:border-cyan-500 focus:outline-none"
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
                      className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 font-mono text-sm text-white focus:border-cyan-500 focus:outline-none"
                    />
                  )}
                </div>

                {/* 折叠区：构建参数、后端绑定（KV/D1/R2）、环境变量（批量 .env） */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/40">
                  <button
                    type="button"
                    onClick={() => setShowExtraConfig((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-3.5 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-200">
                      {showExtraConfig ? (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-slate-400" />
                      )}
                      <Settings2 className="h-4 w-4 text-cyan-400" />
                      <span>构建参数、KV / D1 / R2 后端绑定与环境变量</span>
                    </div>
                    <span className="text-xs text-slate-400">
                      资源 {totalResourcesCount} · 变量 {selectedEnvCount}
                    </span>
                  </button>

                  {showExtraConfig && (
                    <div className="space-y-6 border-t border-slate-800/80 p-5">
                      {/* 构建与目录参数 */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <label className="mb-1.5 block text-xs text-slate-400">构建命令</label>
                          <input
                            type="text"
                            value={buildCommand}
                            onChange={(e) => setBuildCommand(e.target.value)}
                            placeholder="例如 npm run build"
                            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs text-slate-400">
                            {target === 'pages' ? '输出目录' : '静态资源目录'}
                          </label>
                          <input
                            type="text"
                            value={outputDir}
                            onChange={(e) => setOutputDir(e.target.value)}
                            placeholder="例如 dist 或 ."
                            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs text-slate-400">
                            {target === 'workers' ? 'Worker 入口' : '安装命令'}
                          </label>
                          {target === 'workers' ? (
                            <input
                              type="text"
                              value={workerEntry}
                              onChange={(e) => setWorkerEntry(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                            />
                          ) : (
                            <input
                              type="text"
                              value={installCommand}
                              onChange={(e) => setInstallCommand(e.target.value)}
                              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                            />
                          )}
                        </div>
                      </div>

                      {/* KV / D1 / R2 资源绑定 */}
                      <div className="space-y-3 border-t border-slate-800/70 pt-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-2 font-semibold text-slate-200">
                            <Database className="h-4 w-4 text-cyan-400" />
                            Cloudflare 后端资源绑定（部署时自动创建并注入绑定）
                          </span>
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
                        </div>

                        {kvBindings.map((kv, i) => (
                          <div key={`kv-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded bg-cyan-500/15 px-1.5 py-1 text-center font-semibold text-cyan-300">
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
                              placeholder="命名空间名称"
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
                            <span className="w-10 rounded bg-purple-500/15 px-1.5 py-1 text-center font-semibold text-purple-300">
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
                                自动建表 {d1.schemaFile}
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
                            <span className="w-10 rounded bg-amber-500/15 px-1.5 py-1 text-center font-semibold text-amber-300">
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

                      {/* 环境变量与批量 .env 粘贴 */}
                      <div className="space-y-3 border-t border-slate-800/70 pt-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-200">
                            环境变量与 Secrets（已选 {selectedEnvCount} 项）
                          </span>
                          <div className="flex gap-2">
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
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
                            >
                              <Plus className="h-3 w-3" /> 新增
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowPasteEnv((v) => !v)}
                              className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-cyan-300 hover:bg-cyan-500/20"
                            >
                              <ClipboardPaste className="h-3 w-3" /> 批量粘贴 .env
                            </button>
                          </div>
                        </div>

                        {showPasteEnv && (
                          <div className="space-y-2 rounded-xl border border-cyan-500/30 bg-slate-900 p-3">
                            <textarea
                              rows={4}
                              value={pasteEnvText}
                              onChange={(e) => setPasteEnvText(e.target.value)}
                              placeholder={'直接粘贴整段 .env 内容，例如：\nAPI_KEY=sk-xxxx\nADMIN_PASSWORD=123456'}
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-white placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setShowPasteEnv(false)}
                                className="rounded-lg border border-slate-700 px-3 py-1 text-slate-300"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={handleApplyPastedEnv}
                                className="rounded-lg bg-cyan-500 px-3 py-1 font-semibold text-slate-950"
                              >
                                解析导入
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
                                  prev.map((v, i) => (i === idx ? { ...v, key: e.target.value } : v))
                                )
                              }
                              placeholder="KEY"
                              className="w-44 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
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
                              className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-white"
                            />
                            <label className="inline-flex items-center gap-1 text-slate-400">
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

                      {/* 兼容性开关 */}
                      <div className="grid grid-cols-1 gap-3 border-t border-slate-800/70 pt-4 text-xs sm:grid-cols-2">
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
                        <label className="flex items-center gap-2 text-slate-300">
                          <input
                            type="checkbox"
                            checked={enableStaticRoutes}
                            onChange={(e) => setEnableStaticRoutes(e.target.checked)}
                            className="accent-cyan-500"
                          />
                          生成 _routes.json（静态直出）
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400">compatibility_date：</span>
                          <input
                            type="text"
                            value={compatibilityDate}
                            onChange={(e) => setCompatibilityDate(e.target.value)}
                            className="w-32 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-white"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 底部提交栏 */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-5">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium text-slate-300 hover:bg-slate-800"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    上一步
                  </button>
                  <button
                    type="button"
                    disabled={deploying || !projectName.trim()}
                    onClick={() => void handleSubmitDeploy()}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 px-8 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/25 transition hover:brightness-110 disabled:opacity-40"
                  >
                    {deploying ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Rocket className="h-4 w-4" />
                    )}
                    立即部署上线
                  </button>
                </div>
              </section>
            )}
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
