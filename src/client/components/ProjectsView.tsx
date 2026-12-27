/**
 * 已部署项目台账视图组件（读取浏览器 localStorage 台账，支持关键词检索）
 */
import { ArrowLeft, Clock, ExternalLink, Github, Rocket, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DeployedProjectRecord } from '../../shared/types.ts';
import { removeDeployedProjectLocal } from '../lib/localStore.ts';

interface ProjectsViewProps {
  projects: DeployedProjectRecord[];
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
  onRedeploy,
  onSyncState,
  onBackWizard,
}: ProjectsViewProps) {
  const [keyword, setKeyword] = useState('');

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

  const handleDelete = (id: string) => {
    removeDeployedProjectLocal(id);
    onSyncState();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackWizard}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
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

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 py-20 text-center backdrop-blur-xl">
          <Rocket className="mx-auto mb-3 h-9 w-9 text-slate-600" />
          <h3 className="text-base font-semibold text-slate-200">暂无部署记录</h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
            完成任意 GitHub 仓库的首次部署后，这里会自动保存配置快照以便下次一键更新。
          </p>
          <button
            type="button"
            onClick={onBackWizard}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-cyan-400"
          >
            立即去部署
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((p) => (
            <div
              key={p.id}
              className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-slate-900/65 p-6 shadow-lg backdrop-blur-xl transition hover:border-cyan-500/30"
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
                    <div className="mt-1 text-xs text-slate-400">
                      账号：{p.cfProfileAlias} · {p.framework}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    title="移除记录"
                    className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-400"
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
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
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
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      访问
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => onRedeploy(p)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                  >
                    <Rocket className="h-3.5 w-3.5" />
                    一键再部署
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
