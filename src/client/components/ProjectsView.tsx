/**
 * 已部署项目台账视图组件（深茄紫精装专著风）
 */
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  ExternalLink,
  Github,
  Loader2,
  RefreshCw,
  Rocket,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CfProfileLocal, DeployedProjectRecord } from '../../shared/types.ts';
import { deleteCloudflareProjectApi } from '../lib/api.ts';
import { removeDeployedProjectLocal } from '../lib/localStore.ts';
import { localizeFrameworkName, useI18n } from '../i18n/index.tsx';

interface ProjectsViewProps {
  projects: DeployedProjectRecord[];
  cfProfiles: CfProfileLocal[];
  onRedeploy: (record: DeployedProjectRecord) => void;
  onSyncState: () => void;
  onBackWizard: () => void;
}

export function ProjectsView({
  projects,
  cfProfiles,
  onRedeploy,
  onSyncState,
  onBackWizard,
}: ProjectsViewProps) {
  const { locale, t } = useI18n();
  const [keyword, setKeyword] = useState('');

  const modeLabels: Record<DeployedProjectRecord['deployMode'], string> = {
    github_actions: t('projects.modeActions'),
    cf_git: t('projects.modeCfGit'),
    direct_static: t('projects.modeDirectStatic'),
  };
  const [pendingDelete, setPendingDelete] = useState<DeployedProjectRecord | null>(null);
  const [alsoDeleteRemote, setAlsoDeleteRemote] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.projectName.toLowerCase().includes(q) ||
        p.githubRepo.toLowerCase().includes(q) ||
        p.cfProfileAlias.toLowerCase().includes(q)
    );
  }, [projects, keyword]);

  const matchedCfForDelete = useMemo(() => {
    if (!pendingDelete) return null;
    return (
      cfProfiles.find((c) => c.id === pendingDelete.cfProfileId) ||
      cfProfiles.find((c) => c.accountId === pendingDelete.configSnapshot.cfAccountId) ||
      null
    );
  }, [pendingDelete, cfProfiles]);

  const openDeleteModal = (record: DeployedProjectRecord) => {
    setPendingDelete(record);
    setAlsoDeleteRemote(true);
    setDeleteError('');
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleteError('');
    setNoticeMsg('');

    if (alsoDeleteRemote && matchedCfForDelete) {
      setDeleting(true);
      try {
        const res = await deleteCloudflareProjectApi({
          cfToken: matchedCfForDelete.token,
          cfAccountId: matchedCfForDelete.accountId,
          projectName: pendingDelete.projectName,
          target: pendingDelete.target,
        });
        removeDeployedProjectLocal(pendingDelete.id);
        setNoticeMsg(res.message);
        setPendingDelete(null);
        onSyncState();
      } catch (err) {
        setDeleteError(err instanceof Error ? err.message : t('projects.deleteRemoteFailed'));
      } finally {
        setDeleting(false);
      }
      return;
    }

    removeDeployedProjectLocal(pendingDelete.id);
    setNoticeMsg(t('projects.removedLocalNotice', { name: pendingDelete.projectName }));
    setPendingDelete(null);
    onSyncState();
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#3B2B42]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackWizard}
            className="inline-flex items-center gap-1.5 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-3.5 py-2 font-mono text-xs text-[#CFC4D6] hover:text-[#F4EFE6]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t('projects.backToWizard')}
          </button>
          <h2 className="font-display text-xl font-bold text-[#F4EFE6]">{t('projects.title')}</h2>
        </div>

        {projects.length > 0 && (
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#9F8EA8]" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={t('projects.searchPlaceholder')}
              className="w-full rounded border border-[#3B2B42] bg-[#130E16] py-2 pl-9 pr-4 text-xs text-[#F4EFE6] placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>
        )}
      </div>

      {noticeMsg && (
        <div className="rounded border border-[#894CAA] bg-[#211725] px-4 py-3 font-mono text-xs text-[#E2BDF4]">
          {noticeMsg}
        </div>
      )}

      {projects.length === 0 ? (
        <div className="monograph-card rounded py-16 text-center">
          <Rocket className="mx-auto mb-3 h-8 w-8 text-[#E5A93C]" />
          <h3 className="font-display text-base font-semibold text-[#F4EFE6]">
            {t('projects.emptyTitle')}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#9F8EA8]">
            {t('projects.emptyDesc')}
          </p>
          <button
            type="button"
            onClick={onBackWizard}
            className="mt-5 inline-flex items-center gap-2 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-5 py-2.5 font-mono text-xs font-medium text-[#F4EFE6]"
          >
            {t('projects.deployFirstBtn')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {filtered.map((p) => {
            const isAutoDeploy = p.deployMode === 'github_actions' || p.deployMode === 'cf_git';
            return (
              <article
                key={p.id}
                className="monograph-interactive rounded p-6 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-lg font-semibold text-[#F4EFE6]">
                          {p.projectName}
                        </h3>
                        <span className="rounded-sm bg-[#894CAA] px-2 py-0.5 font-mono text-[11px] font-medium text-[#F4EFE6]">
                          {p.target === 'pages' ? 'Pages' : 'Workers'}
                        </span>
                        <span className="rounded-sm border border-[#3B2B42] bg-[#130E16] px-2 py-0.5 font-mono text-[11px] text-[#CFC4D6]">
                          {modeLabels[p.deployMode]}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-xs text-[#9F8EA8]">
                        <span>
                          {t('projects.accountPrefix')}
                          {p.cfProfileAlias} · {localizeFrameworkName(p.framework, locale)}
                        </span>
                        {isAutoDeploy && (
                          <span className="inline-flex items-center gap-1.5 text-[#E5A93C]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#E5A93C]" />
                            {t('projects.autoDeployEnabled')}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openDeleteModal(p)}
                      title={t('projects.deleteProjectTitle')}
                      className="rounded border border-transparent hover:border-[#E5A93C] p-1.5 text-[#9F8EA8] hover:bg-[#130E16] hover:text-[#F4EFE6]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2 rounded border border-[#3B2B42] bg-[#130E16] px-3.5 py-2.5 font-mono text-xs text-[#D8ACEE]">
                    <Github className="h-4 w-4 shrink-0 text-[#CFC4D6]" />
                    <span className="truncate">
                      {p.githubRepo} ({p.githubBranch || 'main'})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#3B2B42] pt-3.5">
                  <div className="flex items-center gap-1.5 font-mono text-xs text-[#9F8EA8]">
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      {new Date(p.lastDeployedAt).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.actionsUrl && (
                      <a
                        href={p.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-3 py-1.5 font-mono text-xs text-[#CFC4D6] hover:text-[#E5A93C]"
                      >
                        {t('projects.actionsBtn')}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {p.primaryUrl && (
                      <a
                        href={p.primaryUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-3 py-1.5 font-mono text-xs text-[#F4EFE6] hover:text-[#E5A93C]"
                      >
                        {t('projects.visitBtn')}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onRedeploy(p)}
                      title={
                        isAutoDeploy
                          ? t('projects.redeploySyncTooltip')
                          : t('projects.redeployDirectTooltip')
                      }
                      className="inline-flex items-center gap-1.5 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-3.5 py-1.5 font-mono text-xs font-medium text-[#F4EFE6]"
                    >
                      {isAutoDeploy ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5" />
                          {t('projects.redeploySyncBtn')}
                        </>
                      ) : (
                        <>
                          <Rocket className="h-3.5 w-3.5" />
                          {t('projects.redeployDirectBtn')}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 安全删除确认弹窗 */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded border border-[#3B2B42] bg-[#211725] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#3B2B42]">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-[#3B2B42] bg-[#130E16] text-[#E5A93C]">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-base font-bold text-[#F4EFE6]">
                    {t('projects.deleteModalTitle')}
                  </h3>
                  <p className="font-mono text-xs text-[#9F8EA8]">
                    {pendingDelete.projectName} ({pendingDelete.target === 'pages' ? 'CF Pages' : 'CF Workers'})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !deleting && setPendingDelete(null)}
                className="rounded border border-transparent hover:border-[#E5A93C] p-1 text-[#9F8EA8] hover:text-[#F4EFE6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {matchedCfForDelete ? (
                <label className="flex cursor-pointer items-start gap-2.5 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] p-3.5 text-xs text-[#CFC4D6]">
                  <input
                    type="checkbox"
                    checked={alsoDeleteRemote}
                    onChange={(e) => setAlsoDeleteRemote(e.target.checked)}
                    className="mt-0.5 accent-[#E5A93C]"
                  />
                  <div>
                    <div className="font-semibold text-[#F4EFE6]">
                      {t('projects.deleteRemoteTitle')}
                    </div>
                    <div className="mt-1 leading-relaxed text-[#9F8EA8]">
                      {t('projects.deleteRemoteDesc', { alias: matchedCfForDelete.alias })}
                    </div>
                  </div>
                </label>
              ) : (
                <div className="rounded border border-[#3B2B42] bg-[#130E16] p-3 text-xs text-[#9F8EA8]">
                  {t('projects.deleteNoCredsHint')}
                </div>
              )}

              {deleteError && (
                <div className="rounded border border-rose-500/50 bg-rose-950/30 px-3 py-2 font-mono text-xs text-rose-200">
                  {deleteError}
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
                className="rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-4 py-2 font-mono text-xs text-[#CFC4D6]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className={`inline-flex items-center gap-1.5 rounded border px-4 py-2 font-mono text-xs font-medium ${
                  alsoDeleteRemote && matchedCfForDelete
                    ? 'border-rose-500 bg-rose-600 text-white hover:border-[#E5A93C] hover:bg-rose-500'
                    : 'border-[#894CAA] bg-[#894CAA] text-[#F4EFE6] hover:border-[#E5A93C] hover:bg-[#9658B8]'
                } disabled:opacity-50`}
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {alsoDeleteRemote && matchedCfForDelete
                  ? t('projects.confirmDeleteRemoteBtn')
                  : t('projects.removeLocalOnlyBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
