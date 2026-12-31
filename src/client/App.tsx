/**
 * CF Launchpad（深茄紫精装专著风 — 与 lishenghua.com 主站视觉对齐）
 * 三步聚焦向导：1. 连接 Cloudflare -> 2. 选择并识别 GitHub 仓库 -> 3. 确认配置与资源绑定一键部署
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
  Languages,
  Layers,
  Loader2,
  Lock,
  Plus,
  Rocket,
  Search,
  Settings2,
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
  localizeDetectNote,
  localizeFrameworkName,
  useI18n,
} from './i18n/index.tsx';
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

export function App() {
  const { locale, toggleLocale, t } = useI18n();
  const [cfProfiles, setCfProfiles] = useState<CfProfileLocal[]>(() => loadCfProfiles());
  const [githubProfile, setGithubProfile] = useState<GithubProfileLocal | null>(() =>
    loadGithubProfile()
  );
  const [projects, setProjects] = useState<DeployedProjectRecord[]>(() =>
    loadDeployedProjects()
  );
  const [recentRepos, setRecentRepos] = useState<string[]>(() => loadRecentRepos());

  const [showProjectsView, setShowProjectsView] = useState(false);
  const [step, setStep] = useState<WizardStep>(() => (loadCfProfiles().length > 0 ? 2 : 1));
  const [selectedCfProfileId, setSelectedCfProfileId] = useState<string>(
    () => loadCfProfiles()[0]?.id || ''
  );

  // Step 2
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

  // Step 3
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

  const [domainPrefix, setDomainPrefix] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [customFullDomain, setCustomFullDomain] = useState('');
  const [useManualDomain, setUseManualDomain] = useState(false);
  const [waitForSsl, setWaitForSsl] = useState(true);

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
    if (target === 'pages') return `https://${name}.pages.dev`;
    const sub = currentCfProfile?.workersSubdomain;
    return sub ? `https://${name}.${sub}.workers.dev` : `https://${name}.workers.dev`;
  }, [resolvedCustomDomain, projectName, target, currentCfProfile?.workersSubdomain]);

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
    setDomainPrefix('');
    setCustomFullDomain('');
    setShowExtraConfig(
      m.envVars.length > 0 ||
        m.kvBindings.length > 0 ||
        m.d1Bindings.length > 0 ||
        m.r2Bindings.length > 0
    );
  };

  const modeOptions = useMemo<
    Array<{
      id: GithubDeployMode;
      title: string;
      badge: string;
      desc: string;
    }>
  >(
    () => [
      {
        id: 'cf_git',
        title: t('step3.modeCfGitTitle'),
        badge: t('step3.modeCfGitBadge'),
        desc: t('step3.modeCfGitDesc'),
      },
      {
        id: 'github_actions',
        title: t('step3.modeActionsTitle'),
        badge: t('step3.modeActionsBadge'),
        desc: t('step3.modeActionsDesc'),
      },
      {
        id: 'direct_static',
        title: t('step3.modeDirectTitle'),
        badge: t('step3.modeDirectBadge'),
        desc: t('step3.modeDirectDesc'),
      },
    ],
    [t]
  );

  const handleDetectAndNext = async (overrideRepo?: string, overrideBranch?: string) => {
    const repoStr = (overrideRepo ?? githubRepoInput).trim();
    if (!repoStr) {
      setDetectError(t('step2.repoRequiredErr'));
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
      setDetectError(err instanceof Error ? err.message : t('step2.detectFailedErr'));
    } finally {
      setDetecting(false);
      setDetectingRepoName('');
    }
  };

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
      setInlineGhError(err instanceof Error ? err.message : t('step2.ghVerifyFailed'));
    } finally {
      setBindingInlineGh(false);
    }
  };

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
      const msg = err instanceof Error ? err.message : t('step3.deployStreamError');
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
    <div className="min-h-screen flex flex-col bg-[#18111B] text-[#F4EFE6]">
      {/* 全局吸顶导航栏 — 复刻主站深茄紫精装风格 */}
      <header className="sticky top-0 z-40 bg-[#18111B]/95 backdrop-blur-sm border-b border-[#3B2B42]">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 md:px-8">
          <button
            type="button"
            onClick={() => {
              setShowProjectsView(false);
              setStep(cfProfiles.length > 0 ? 2 : 1);
            }}
            className="group flex items-center gap-2.5 rounded text-left"
          >
            <img
              src="/profile.png"
              alt={t('common.brandLogoAlt')}
              width="32"
              height="32"
              className="h-8 w-8 rounded object-cover border border-[#3B2B42] group-hover:border-[#E5A93C] transition-colors"
            />
            <div className="flex items-center gap-2">
              <span className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#F4EFE6] group-hover:text-[#E5A93C]">
                CF Launchpad
              </span>
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#E5A93C]" />
            </div>
          </button>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="https://lishenghua.com"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-xs text-[#CFC4D6] hover:text-[#E5A93C]"
            >
              <span>{t('nav.homeSite')}</span>
              <ExternalLink className="h-3 w-3" />
            </a>

            {currentCfProfile && (
              <button
                type="button"
                onClick={() => {
                  setShowProjectsView(false);
                  setStep(1);
                }}
                className="hidden sm:inline-flex items-center gap-1.5 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-3 py-1 font-mono text-xs text-[#CFC4D6] hover:text-[#F4EFE6]"
                title={t('nav.switchCfAccountTitle')}
              >
                <Cloud className="h-3.5 w-3.5 text-[#E5A93C]" />
                <span>{currentCfProfile.alias}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowProjectsView((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-xs font-medium ${
                showProjectsView
                  ? 'border-[#E5A93C] bg-[#894CAA] text-[#F4EFE6]'
                  : 'border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] text-[#CFC4D6] hover:text-[#F4EFE6]'
              }`}
            >
              <Layers className="h-3.5 w-3.5 text-[#E5A93C]" />
              <span>{t('nav.projects')}</span>
              {projects.length > 0 && (
                <span className="rounded-sm bg-[#130E16] border border-[#3B2B42] px-1.5 py-0.5 text-[10px] text-[#E5A93C]">
                  {projects.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleLocale}
              title={t('nav.langSwitchTitle')}
              aria-label={t('nav.langSwitchTitle')}
              className="inline-flex items-center gap-1.5 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-xs text-[#CFC4D6] hover:text-[#E5A93C]"
            >
              <Languages className="h-3.5 w-3.5 text-[#E5A93C]" />
              <span className={locale === 'zh' ? 'font-semibold text-[#F4EFE6]' : 'text-[#9F8EA8]'}>
                中
              </span>
              <span className="text-[#553F60]">/</span>
              <span className={locale === 'en' ? 'font-semibold text-[#F4EFE6]' : 'text-[#9F8EA8]'}>
                EN
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* 主舞台 */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 md:px-8 sm:py-10">
        {showProjectsView ? (
          <ProjectsView
            projects={projects}
            cfProfiles={cfProfiles}
            onRedeploy={(r) => void handleRedeployFromRecord(r)}
            onSyncState={syncLocalState}
            onBackWizard={() => setShowProjectsView(false)}
          />
        ) : (
          <div className="space-y-7">
            {/* 三步进度索引条 */}
            <nav className="grid grid-cols-3 gap-3">
              {[
                {
                  code: '01',
                  num: 1 as const,
                  title: t('steps.step1Title'),
                  sub: currentCfProfile ? currentCfProfile.alias : t('steps.step1Sub'),
                  done: cfProfiles.length > 0 && step > 1,
                  enabled: true,
                },
                {
                  code: '02',
                  num: 2 as const,
                  title: t('steps.step2Title'),
                  sub: manifest ? manifest.githubRepo : t('steps.step2Sub'),
                  done: Boolean(manifest) && step > 2,
                  enabled: cfProfiles.length > 0,
                },
                {
                  code: '03',
                  num: 3 as const,
                  title: t('steps.step3Title'),
                  sub: manifest ? previewTargetUrl.replace('https://', '') : t('steps.step3Sub'),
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
                    className={`flex items-center gap-3 rounded border p-3.5 text-left ${
                      isActive
                        ? 'border-[#E5A93C] bg-[#2A1D2F] hairline-top'
                        : item.done
                          ? 'border-[#894CAA]/70 bg-[#211725] hover:border-[#E5A93C]'
                          : 'border-[#3B2B42] bg-[#211725]/60 opacity-50'
                    }`}
                  >
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded font-mono text-xs font-bold ${
                        isActive
                          ? 'bg-[#E5A93C] text-[#18111B]'
                          : item.done
                            ? 'bg-[#894CAA] text-[#F4EFE6]'
                            : 'bg-[#130E16] border border-[#3B2B42] text-[#9F8EA8]'
                      }`}
                    >
                      {item.done ? <Check className="h-4 w-4" /> : item.code}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-display text-sm font-semibold text-[#F4EFE6]">
                        {item.title}
                      </div>
                      <div className="truncate font-mono text-xs text-[#9F8EA8]">{item.sub}</div>
                    </div>
                  </button>
                );
              })}
            </nav>

            {/* 第 1 步 */}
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

            {/* 第 2 步 */}
            {step === 2 && (
              <section className="monograph-card space-y-6 rounded p-6 sm:p-8 animate-fade-up">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#3B2B42]">
                  <div>
                    <span className="font-mono text-[11px] uppercase tracking-wider text-[#E5A93C]">
                      {t('step2.stepTag')}
                    </span>
                    <h2 className="font-display text-xl font-bold text-[#F4EFE6]">
                      {t('step2.title')}
                    </h2>
                  </div>
                  {githubProfile ? (
                    <span className="inline-flex items-center gap-2 rounded border border-[#3B2B42] bg-[#130E16] px-3 py-1.5 font-mono text-xs text-[#D8ACEE]">
                      <Github className="h-3.5 w-3.5 text-[#E5A93C]" />
                      @{githubProfile.username}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowInlineGhBind((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-3.5 py-2 font-mono text-xs text-[#CFC4D6] hover:text-[#E5A93C]"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-[#E5A93C]" />
                      {t('step2.bindGithubBtn')}
                    </button>
                  )}
                </div>

                {/* 内联快捷绑定 GitHub */}
                {showInlineGhBind && !githubProfile && (
                  <form
                    onSubmit={(e) => void handleInlineBindGithub(e)}
                    className="space-y-3 rounded border border-[#894CAA] bg-[#130E16] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#CFC4D6]">
                      <span>{t('step2.inlineBindHint')}</span>
                      <a
                        href={buildGithubPrefilledTokenUrl()}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#E5A93C] hover:underline"
                      >
                        {t('step2.generateGhToken')}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type={showInlineGhToken ? 'text' : 'password'}
                          value={inlineGhToken}
                          onChange={(e) => setInlineGhToken(e.target.value)}
                          placeholder={t('step2.ghPatPlaceholder')}
                          className="w-full rounded border border-[#3B2B42] bg-[#211725] py-2.5 pl-3.5 pr-10 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowInlineGhToken((v) => !v)}
                          className="absolute inset-y-0 right-3 flex items-center text-[#9F8EA8] hover:text-[#E5A93C]"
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
                        className="rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-5 py-2.5 font-mono text-xs font-medium text-[#F4EFE6] disabled:opacity-40"
                      >
                        {bindingInlineGh ? t('step2.verifying') : t('step2.confirmBind')}
                      </button>
                    </div>
                    {inlineGhError && <div className="font-mono text-xs text-rose-300">{inlineGhError}</div>}
                  </form>
                )}

                {/* 直接输入仓库地址 */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <input
                    type="text"
                    value={githubRepoInput}
                    onChange={(e) => setGithubRepoInput(e.target.value)}
                    placeholder={t('step2.repoInputPlaceholder')}
                    className="sm:col-span-7 rounded border border-[#3B2B42] bg-[#130E16] px-4 py-3 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={githubBranch}
                    onChange={(e) => setGithubBranch(e.target.value)}
                    placeholder={t('step2.branchPlaceholder')}
                    className="sm:col-span-2 rounded border border-[#3B2B42] bg-[#130E16] px-3.5 py-3 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={detecting || !githubRepoInput.trim()}
                    onClick={() => void handleDetectAndNext()}
                    className="sm:col-span-3 inline-flex items-center justify-center gap-2 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-5 py-3 font-mono text-xs font-medium text-[#F4EFE6] disabled:opacity-40"
                  >
                    {detecting && detectingRepoName === githubRepoInput.trim() ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    {t('step2.detectAndContinue')}
                  </button>
                </div>

                {detectError && (
                  <div className="rounded border border-rose-500/50 bg-rose-950/30 px-4 py-3 font-mono text-xs text-rose-200">
                    {detectError}
                  </div>
                )}

                {/* 最近识别仓库快捷胶囊 */}
                {recentRepos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-[#9F8EA8]">{t('step2.recentLabel')}</span>
                    {recentRepos.map((repoName) => (
                      <button
                        key={repoName}
                        type="button"
                        onClick={() => void handleDetectAndNext(repoName, '')}
                        className="rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-3 py-1 font-mono text-xs text-[#CFC4D6] hover:text-[#E5A93C]"
                      >
                        {repoName}
                      </button>
                    ))}
                  </div>
                )}

                {/* 可搜索仓库卡片 */}
                {githubProfile && (
                  <div className="space-y-3 border-t border-[#3B2B42] pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="font-mono text-xs uppercase tracking-wider text-[#9F8EA8]">
                        {t('step2.repoListTitle', { count: githubRepos.length })}
                      </span>
                      <div className="relative w-full max-w-xs">
                        <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#9F8EA8]" />
                        <input
                          type="text"
                          value={repoSearchKeyword}
                          onChange={(e) => setRepoSearchKeyword(e.target.value)}
                          placeholder={t('step2.searchRepoPlaceholder')}
                          className="w-full rounded border border-[#3B2B42] bg-[#130E16] py-1.5 pl-8 pr-3 text-xs text-[#F4EFE6] placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                        />
                      </div>
                    </div>

                    {loadingRepos ? (
                      <div className="flex items-center justify-center py-10 font-mono text-xs text-[#9F8EA8]">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#E5A93C]" />
                        {t('step2.loadingRepos')}
                      </div>
                    ) : filteredGithubRepos.length === 0 ? (
                      <div className="rounded border border-dashed border-[#3B2B42] py-8 text-center font-mono text-xs text-[#9F8EA8]">
                        {t('step2.noMatchingRepos')}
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
                              className="group flex items-start justify-between gap-3 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] p-4 text-left disabled:opacity-60"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="truncate font-mono text-sm font-semibold text-[#F4EFE6] group-hover:text-[#E5A93C]">
                                    {repo.name}
                                  </span>
                                  {repo.private && (
                                    <Lock className="h-3.5 w-3.5 shrink-0 text-[#E5A93C]" />
                                  )}
                                </div>
                                <div className="mt-1 truncate text-xs text-[#CFC4D6]">
                                  {repo.description || repo.fullName}
                                </div>
                                <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[#9F8EA8]">
                                  <GitBranch className="h-3 w-3" />
                                  <span>{repo.defaultBranch}</span>
                                </div>
                              </div>
                              <div className="shrink-0 pt-1 text-[#9F8EA8] group-hover:text-[#E5A93C]">
                                {isBusy ? (
                                  <Loader2 className="h-4 w-4 animate-spin text-[#E5A93C]" />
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

                <div className="flex items-center justify-between border-t border-[#3B2B42] pt-4">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex items-center gap-1.5 font-mono text-xs text-[#9F8EA8] hover:text-[#E5A93C]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    {t('step2.backToAccounts')}
                  </button>
                  {manifest && (
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-[#E5A93C] hover:underline"
                    >
                      {t('step2.backToDetectedConfig')}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* 第 3 步 */}
            {step === 3 && manifest && (
              <section className="monograph-card space-y-6 rounded p-6 sm:p-8 animate-fade-up">
                {/* 顶部部署概览横幅 */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded border border-[#3B2B42] bg-[#130E16] p-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#F4EFE6]">
                        {manifest.githubRepo}
                      </span>
                      <span className="rounded-sm border border-[#3B2B42] bg-[#211725] px-2 py-0.5 font-mono text-xs text-[#CFC4D6]">
                        {githubBranch}
                      </span>
                      <span className="rounded-sm bg-[#894CAA] px-2 py-0.5 font-mono text-xs font-medium text-[#F4EFE6]">
                        {localizeFrameworkName(framework, locale)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[#9F8EA8]">
                      <span>{t('step3.targetAccountLabel')}</span>
                      {cfProfiles.length > 1 ? (
                        <select
                          value={selectedCfProfileId}
                          onChange={(e) => setSelectedCfProfileId(e.target.value)}
                          className="rounded border border-[#3B2B42] bg-[#211725] px-2 py-0.5 text-xs font-semibold text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                        >
                          {cfProfiles.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.alias}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <strong className="text-[#F4EFE6]">{currentCfProfile?.alias}</strong>
                      )}
                      <span>{t('step3.previewUrlLabel')}</span>
                      <span className="text-[#E5A93C]">{previewTargetUrl}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-3 py-1.5 font-mono text-xs text-[#CFC4D6] hover:text-[#F4EFE6]"
                  >
                    {t('step3.changeRepo')}
                  </button>
                </div>

                {manifest.notes.length > 0 && (
                  <div className="space-y-1 rounded border border-[#3B2B42] bg-[#130E16] px-4 py-3 text-xs text-[#D8ACEE]">
                    {manifest.notes.map((n, i) => (
                      <div key={i}>• {localizeDetectNote(n, locale)}</div>
                    ))}
                  </div>
                )}

                {/* 部署方式 3 选 1 */}
                <div>
                  <label className="mb-2.5 block font-display text-sm font-semibold text-[#F4EFE6]">
                    {t('step3.deployModeLabel')}
                  </label>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {modeOptions.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          setDeployMode(mode.id);
                          if (mode.id !== 'github_actions' && target === 'workers') {
                            setTarget('pages');
                          }
                        }}
                        className={`rounded border p-4 text-left ${
                          deployMode === mode.id
                            ? 'border-[#E5A93C] bg-[#2A1D2F]'
                            : 'border-[#3B2B42] bg-[#130E16] hover:border-[#E5A93C] hover:bg-[#261B2B]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-semibold text-[#F4EFE6]">
                            {mode.title}
                          </span>
                          <span
                            className={`shrink-0 rounded-sm px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                              deployMode === mode.id
                                ? 'bg-[#894CAA] text-[#F4EFE6]'
                                : 'bg-[#211725] border border-[#3B2B42] text-[#9F8EA8]'
                            }`}
                          >
                            {mode.badge}
                          </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#CFC4D6]">{mode.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {deployMode === 'github_actions' && !githubProfile && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E5A93C]/50 bg-[#130E16] px-4 py-3 text-xs text-[#F1D08A]">
                    <span>{t('step3.actionsNeedGhTip')}</span>
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="rounded bg-[#E5A93C] px-3 py-1 font-mono font-bold text-[#18111B] hover:bg-[#F1D08A]"
                    >
                      {t('step3.goToStep1Bind')}
                    </button>
                  </div>
                )}

                {/* 核心参数 */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block font-mono text-xs text-[#CFC4D6]">
                      {t('step3.targetPlatformLabel')}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setTarget('pages')}
                        className={`rounded border py-2.5 font-mono text-xs font-semibold ${
                          target === 'pages'
                            ? 'border-[#E5A93C] bg-[#894CAA] text-[#F4EFE6]'
                            : 'border-[#3B2B42] bg-[#130E16] text-[#9F8EA8] hover:border-[#E5A93C] hover:text-[#F4EFE6]'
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
                        title={t('step3.workersTooltip')}
                        className={`rounded border py-2.5 font-mono text-xs font-semibold ${
                          target === 'workers'
                            ? 'border-[#E5A93C] bg-[#894CAA] text-[#F4EFE6]'
                            : 'border-[#3B2B42] bg-[#130E16] text-[#9F8EA8] hover:border-[#E5A93C] hover:text-[#F4EFE6]'
                        }`}
                      >
                        CF Workers
                      </button>
                    </div>
                    {deployMode !== 'github_actions' && (
                      <p className="mt-1.5 font-mono text-[11px] text-[#9F8EA8]">
                        {t('step3.pagesOnlyHint')}
                      </p>
                    )}
                    {target === 'workers' &&
                      currentCfProfile?.capabilities &&
                      !currentCfProfile.capabilities.workers && (
                        <p className="mt-1.5 font-mono text-[11px] text-[#E5A93C]">
                          {t('step3.missingWorkersHint')}
                        </p>
                      )}
                  </div>

                  <div>
                    <label className="mb-1.5 block font-mono text-xs text-[#CFC4D6]">
                      {t('step3.projectNameLabel')}
                    </label>
                    <input
                      type="text"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      className="w-full rounded border border-[#3B2B42] bg-[#130E16] px-3.5 py-2.5 font-mono text-sm text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block font-mono text-xs text-[#CFC4D6]">
                      {t('step3.deployBranchLabel')}
                    </label>
                    <select
                      value={githubBranch}
                      onChange={(e) => setGithubBranch(e.target.value)}
                      className="w-full rounded border border-[#3B2B42] bg-[#130E16] px-3.5 py-2.5 font-mono text-sm text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                    >
                      {Array.from(
                        new Set([githubBranch || 'main', ...githubBranches].filter(Boolean))
                      ).map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 自定义域名 */}
                <div className="rounded border border-[#3B2B42] bg-[#130E16] p-4">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-[#F4EFE6]">
                      <Globe className="h-4 w-4 text-[#E5A93C]" />
                      <span>{t('step3.customDomainLabel')}</span>
                    </div>
                    {currentCfProfile && currentCfProfile.zones.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setUseManualDomain((v) => !v)}
                        className="font-mono text-xs text-[#D8ACEE] hover:text-[#E5A93C] hover:underline"
                      >
                        {useManualDomain ? t('step3.useZoneDropdown') : t('step3.useManualDomain')}
                      </button>
                    )}
                  </div>

                  {!useManualDomain && currentCfProfile && currentCfProfile.zones.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        type="text"
                        value={domainPrefix}
                        onChange={(e) => setDomainPrefix(e.target.value)}
                        placeholder={t('step3.domainPrefixPlaceholder')}
                        className="w-64 rounded border border-[#3B2B42] bg-[#211725] px-3.5 py-2.5 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                      />
                      <span className="text-[#9F8EA8]">.</span>
                      <select
                        value={selectedZoneId}
                        onChange={(e) => setSelectedZoneId(e.target.value)}
                        className="rounded border border-[#3B2B42] bg-[#211725] px-3.5 py-2.5 font-mono text-sm text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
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
                      placeholder={t('step3.manualDomainPlaceholder')}
                      className="w-full max-w-md rounded border border-[#3B2B42] bg-[#211725] px-3.5 py-2.5 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                    />
                  )}
                </div>

                {/* 折叠区：构建参数、KV/D1/R2、环境变量 */}
                <div className="rounded border border-[#3B2B42] bg-[#130E16]">
                  <button
                    type="button"
                    onClick={() => setShowExtraConfig((v) => !v)}
                    className="flex w-full items-center justify-between rounded px-4 py-3.5 text-left hover:bg-[#2A1D2F]"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[#F4EFE6]">
                      {showExtraConfig ? (
                        <ChevronDown className="h-4 w-4 text-[#9F8EA8]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-[#9F8EA8]" />
                      )}
                      <Settings2 className="h-4 w-4 text-[#E5A93C]" />
                      <span>{t('step3.advancedToggleTitle')}</span>
                    </div>
                    <span className="font-mono text-xs text-[#9F8EA8]">
                      {t('step3.advancedSummary', {
                        resources: totalResourcesCount,
                        envCount: selectedEnvCount,
                      })}
                    </span>
                  </button>

                  {showExtraConfig && (
                    <div className="space-y-6 border-t border-[#3B2B42] p-5">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <label className="mb-1.5 block font-mono text-xs text-[#9F8EA8]">
                            {t('step3.buildCommandLabel')}
                          </label>
                          <input
                            type="text"
                            value={buildCommand}
                            onChange={(e) => setBuildCommand(e.target.value)}
                            placeholder={t('step3.buildCommandPlaceholder')}
                            className="w-full rounded border border-[#3B2B42] bg-[#211725] px-3 py-2 font-mono text-xs text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block font-mono text-xs text-[#9F8EA8]">
                            {target === 'pages'
                              ? t('step3.outputDirLabel')
                              : t('step3.staticAssetsDirLabel')}
                          </label>
                          <input
                            type="text"
                            value={outputDir}
                            onChange={(e) => setOutputDir(e.target.value)}
                            placeholder={t('step3.outputDirPlaceholder')}
                            className="w-full rounded border border-[#3B2B42] bg-[#211725] px-3 py-2 font-mono text-xs text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1.5 block font-mono text-xs text-[#9F8EA8]">
                            {target === 'workers'
                              ? t('step3.workerEntryLabel')
                              : t('step3.installCommandLabel')}
                          </label>
                          {target === 'workers' ? (
                            <input
                              type="text"
                              value={workerEntry}
                              onChange={(e) => setWorkerEntry(e.target.value)}
                              className="w-full rounded border border-[#3B2B42] bg-[#211725] px-3 py-2 font-mono text-xs text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                            />
                          ) : (
                            <input
                              type="text"
                              value={installCommand}
                              onChange={(e) => setInstallCommand(e.target.value)}
                              className="w-full rounded border border-[#3B2B42] bg-[#211725] px-3 py-2 font-mono text-xs text-[#F4EFE6] focus:border-[#E5A93C] focus:outline-none"
                            />
                          )}
                        </div>
                      </div>

                      {/* KV / D1 / R2 资源绑定 */}
                      <div className="space-y-3 border-t border-[#3B2B42] pt-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-2 font-semibold text-[#F4EFE6]">
                            <Database className="h-4 w-4 text-[#E5A93C]" />
                            {t('step3.backendBindingsTitle')}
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
                              className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-[#CFC4D6]"
                            >
                              <Plus className="h-3 w-3" /> {t('step3.addKv')}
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
                              className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-[#CFC4D6]"
                            >
                              <Plus className="h-3 w-3" /> {t('step3.addD1')}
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
                              className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-[#CFC4D6]"
                            >
                              <Plus className="h-3 w-3" /> {t('step3.addR2')}
                            </button>
                          </div>
                        </div>

                        {kvBindings.map((kv, i) => (
                          <div key={`kv-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded-sm bg-[#894CAA] px-1.5 py-1 text-center font-mono font-semibold text-[#F4EFE6]">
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
                              placeholder={t('step3.kvBindingPlaceholder')}
                              className="w-32 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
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
                              placeholder={t('step3.kvTitlePlaceholder')}
                              className="flex-1 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setKvBindings((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="p-1 text-[#9F8EA8] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}

                        {d1Bindings.map((d1, i) => (
                          <div key={`d1-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded-sm bg-[#E5A93C] px-1.5 py-1 text-center font-mono font-semibold text-[#18111B]">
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
                              placeholder={t('step3.d1BindingPlaceholder')}
                              className="w-32 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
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
                              placeholder={t('step3.d1NamePlaceholder')}
                              className="flex-1 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
                            />
                            {d1.schemaFile && (
                              <span className="font-mono text-[11px] text-[#E5A93C]">
                                {t('step3.d1AutoMigrate', { file: d1.schemaFile })}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setD1Bindings((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="p-1 text-[#9F8EA8] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}

                        {r2Bindings.map((r2, i) => (
                          <div key={`r2-${i}`} className="flex flex-wrap items-center gap-2">
                            <span className="w-10 rounded-sm border border-[#3B2B42] bg-[#2A1D2F] px-1.5 py-1 text-center font-mono font-semibold text-[#D8ACEE]">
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
                              placeholder={t('step3.r2BindingPlaceholder')}
                              className="w-32 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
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
                              placeholder={t('step3.r2NamePlaceholder')}
                              className="flex-1 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setR2Bindings((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="p-1 text-[#9F8EA8] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      {/* 环境变量与批量 .env 粘贴 */}
                      <div className="space-y-3 border-t border-[#3B2B42] pt-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#F4EFE6]">
                            {t('step3.envVarsTitle', { count: selectedEnvCount })}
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
                              className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-[#CFC4D6]"
                            >
                              <Plus className="h-3 w-3" /> {t('step3.addEnvBtn')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowPasteEnv((v) => !v)}
                              className="inline-flex items-center gap-1 rounded border border-[#894CAA] hover:border-[#E5A93C] bg-[#211725] px-2.5 py-1 font-mono text-[#D8ACEE]"
                            >
                              <ClipboardPaste className="h-3 w-3" /> {t('step3.pasteEnvBtn')}
                            </button>
                          </div>
                        </div>

                        {showPasteEnv && (
                          <div className="space-y-2 rounded border border-[#894CAA] bg-[#211725] p-3">
                            <textarea
                              rows={4}
                              value={pasteEnvText}
                              onChange={(e) => setPasteEnvText(e.target.value)}
                              placeholder={t('step3.pasteEnvPlaceholder')}
                              className="w-full rounded border border-[#3B2B42] bg-[#130E16] p-2.5 font-mono text-xs text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setShowPasteEnv(false)}
                                className="rounded border border-[#3B2B42] px-3 py-1 font-mono text-[#CFC4D6]"
                              >
                                {t('common.cancel')}
                              </button>
                              <button
                                type="button"
                                onClick={handleApplyPastedEnv}
                                className="rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-3 py-1 font-mono font-medium text-[#F4EFE6]"
                              >
                                {t('step3.parseAndImportBtn')}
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
                              className="accent-[#E5A93C]"
                            />
                            <input
                              type="text"
                              value={item.key}
                              onChange={(e) =>
                                setEnvVars((prev) =>
                                  prev.map((v, i) => (i === idx ? { ...v, key: e.target.value } : v))
                                )
                              }
                              placeholder={t('step3.keyPlaceholder')}
                              className="w-44 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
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
                              placeholder={t('step3.valuePlaceholder')}
                              className="min-w-[180px] flex-1 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1.5 font-mono text-[#F4EFE6]"
                            />
                            <label className="inline-flex items-center gap-1 text-[#9F8EA8]">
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
                                className="accent-[#E5A93C]"
                              />
                              {t('step3.secretLabel')}
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setEnvVars((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-[#9F8EA8] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      {/* 兼容性开关 */}
                      <div className="grid grid-cols-1 gap-3 border-t border-[#3B2B42] pt-4 text-xs sm:grid-cols-2">
                        <label className="flex items-center gap-2 text-[#CFC4D6]">
                          <input
                            type="checkbox"
                            checked={nodejsCompat}
                            onChange={(e) => setNodejsCompat(e.target.checked)}
                            className="accent-[#E5A93C]"
                          />
                          {t('step3.nodejsCompatLabel')}
                        </label>
                        <label className="flex items-center gap-2 text-[#CFC4D6]">
                          <input
                            type="checkbox"
                            checked={waitForSsl}
                            onChange={(e) => setWaitForSsl(e.target.checked)}
                            className="accent-[#E5A93C]"
                          />
                          {t('step3.waitForSslLabel')}
                        </label>
                        <label className="flex items-center gap-2 text-[#CFC4D6]">
                          <input
                            type="checkbox"
                            checked={enableStaticRoutes}
                            onChange={(e) => setEnableStaticRoutes(e.target.checked)}
                            className="accent-[#E5A93C]"
                          />
                          {t('step3.enableStaticRoutesLabel')}
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[#9F8EA8]">{t('step3.compatDateLabel')}</span>
                          <input
                            type="text"
                            value={compatibilityDate}
                            onChange={(e) => setCompatibilityDate(e.target.value)}
                            className="w-32 rounded border border-[#3B2B42] bg-[#211725] px-2.5 py-1 font-mono text-xs text-[#F4EFE6]"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 底部提交栏 */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#3B2B42] pt-5">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-1.5 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-4 py-2.5 font-mono text-xs text-[#CFC4D6]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    {t('step3.prevStepBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={deploying || !projectName.trim()}
                    onClick={() => void handleSubmitDeploy()}
                    className="inline-flex items-center gap-2 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-8 py-3 font-mono text-xs font-semibold text-[#F4EFE6] disabled:opacity-40"
                  >
                    {deploying ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Rocket className="h-4 w-4" />
                    )}
                    {t('step3.deployNowBtn')}
                  </button>
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* 精装专著风极简页脚 */}
      <footer className="mt-16 border-t border-[#3B2B42] bg-[#130E16]">
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-4 px-4 py-7 md:flex-row md:items-center md:px-8">
          <div>
            <div className="font-display text-sm font-semibold text-[#F4EFE6]">
              CF Launchpad // Edge Deployment Console
            </div>
            <p className="mt-0.5 font-mono text-xs text-[#9F8EA8]">
              Deep Aubergine Monograph · Stateless Browser-Only Vault
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 font-mono text-xs text-[#CFC4D6]">
            <a
              href="https://lishenghua.com"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#E5A93C]"
            >
              LISHENGHUA.COM ↗
            </a>
            <a
              href="https://github.com/GaryLee1314/cf-launchpad"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#E5A93C]"
            >
              GITHUB ↗
            </a>
          </div>
        </div>
      </footer>

      {/* 实时日志流弹窗 */}
      <DeployLogsModal
        open={logsModalOpen}
        projectName={logsModalProjectName || projectName || t('common.projectFallback')}
        githubRepo={logsModalRepo}
        githubToken={githubProfile?.token}
        logs={deployLogs}
        onClose={() => setLogsModalOpen(false)}
      />
    </div>
  );
}
