/**
 * 已部署项目台账视图组件
 * 区分自动部署模式（GitHub Actions / CF 原生 Git）与手动直传模式，支持安全销毁 Cloudflare 线上项目。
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

interface ProjectsViewProps {
  projects: DeployedProjectRecord[];
  cfProfiles: CfProfileLocal[];
  onRedeploy: (record: DeployedProjectRecord) => void;
  onSyncState: () => void;
  onBackWizard: () => void;
}

const MODE_LABELS: Record<DeployedProjectRecord['deployMode'], string> = {
  github_actions: 'GitHub Actions',
  cf_git: 'CF 原生 Git',
  direct_static: '云端静态直传',
};

export function ProjectsView({
  projects,
  cfProfiles,
  onRedeploy,
  onSyncState,
  onBackWizard,
}: ProjectsViewProps) {
  const [keyword, setKeyword] = useState('');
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
        setDeleteError(err instanceof Error ? err.message : '删除线上项目失败');
      } finally {
        setDeleting(false);
      }
      return;
    }

    removeDeployedProjectLocal(pendingDelete.id);
    setNoticeMsg(`已从本地台账移除「${pendingDelete.projectName}」（线上服务保留未受影响）`);
    setPendingDelete(null);
    onSyncState();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackWizard}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回部署向导
          </button>
          <h2 className="text-lg font-bold text-white">已部署项目台账</h2>
        </div>

        {projects.length > 0 && (
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索项目名或仓库..."
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 pl-10 pr-4 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        )}
      </div>

      {noticeMsg && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-xs text-cyan-200">
          {noticeMsg}
        </div>
      )}

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 py-20 text-center backdrop-blur-xl">
          <Rocket className="mx-auto mb-3 h-9 w-9 text-slate-600" />
          <h3 className="text-base font-semibold text-slate-200">暂无部署记录</h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
            完成任意 GitHub 仓库的首次部署后，这里会自动保存配置快照以便管理或重推配置。
          </p>
          <button
            type="button"
            onClick={onBackWizard}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400"
          >
            立即去部署
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((p) => {
            const isAutoDeploy = p.deployMode === 'github_actions' || p.deployMode === 'cf_git';
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-slate-900/65 p-6 shadow-lg backdrop-blur-xl transition hover:border-cyan-500/35"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-white">{p.projectName}</h3>
                        <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-300">
                          {p.target === 'pages' ? 'Pages' : 'Workers'}
                        </span>
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                          {MODE_LABELS[p.deployMode]}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span>
                          账号：{p.cfProfileAlias} · {p.framework}
                        </span>
                        {isAutoDeploy && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            已开启 push 自动部署
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openDeleteModal(p)}
                      title="删除项目"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2 rounded-xl bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-300">
                    <Github className="h-4 w-4 shrink-0 text-slate-300" />
                    <span className="truncate font-mono">
                      {p.githubRepo} ({p.githubBranch || 'main'})
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-3.5">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Clock className="h-3.5 w-3.5" />
                    <span>{new Date(p.lastDeployedAt).toLocaleString('zh-CN')}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.actionsUrl && (
                      <a
                        href={p.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:bg-slate-700"
                      >
                        Actions
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {p.primaryUrl && (
                      <a
                        href={p.primaryUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500 hover:bg-slate-700"
                      >
                        访问
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onRedeploy(p)}
                      title={
                        isAutoDeploy
                          ? '平时推代码会自动部署；此处用于重推配置或重新同步 Secrets'
                          : '拉取 GitHub 最新静态代码并重新上传'
                      }
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                        isAutoDeploy
                          ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:border-cyan-400 hover:bg-cyan-500/25'
                          : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                      }`}
                    >
                      {isAutoDeploy ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5" />
                          重推配置
                        </>
                      ) : (
                        <>
                          <Rocket className="h-3.5 w-3.5" />
                          一键再部署
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 安全删除确认弹窗 */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#0d121d] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">删除项目确认</h3>
                  <p className="text-xs text-slate-400">
                    {pendingDelete.projectName} ({pendingDelete.target === 'pages' ? 'CF Pages' : 'CF Workers'})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !deleting && setPendingDelete(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {matchedCfForDelete ? (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-100">
                  <input
                    type="checkbox"
                    checked={alsoDeleteRemote}
                    onChange={(e) => setAlsoDeleteRemote(e.target.checked)}
                    className="mt-0.5 accent-rose-500"
                  />
                  <div>
                    <div className="font-semibold text-rose-200">
                      同时彻底删除 Cloudflare 线上项目
                    </div>
                    <div className="mt-1 leading-relaxed text-rose-200/80">
                      将销毁账号「{matchedCfForDelete.alias}」下的线上服务、路由与自定义域名绑定（已创建的 KV / D1 / R2 存储会保留）。
                    </div>
                  </div>
                </label>
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
                  未在当前浏览器匹配到该项目的 Cloudflare 账号凭证，仅支持移除本地台账记录。
                </div>
              )}

              {deleteError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                  {deleteError}
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold ${
                  alsoDeleteRemote && matchedCfForDelete
                    ? 'bg-rose-500 text-white hover:bg-rose-400'
                    : 'bg-slate-100 text-slate-950 hover:bg-white'
                } disabled:opacity-50`}
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {alsoDeleteRemote && matchedCfForDelete ? '确认彻底删除线上项目' : '仅移除本地记录'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
