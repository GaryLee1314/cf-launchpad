/**
 * 已部署项目台账视图组件（读取浏览器 localStorage 台账）
 */
import { Clock, ExternalLink, Github, Rocket, Trash2 } from 'lucide-react';
import type { DeployedProjectRecord } from '../../shared/types.ts';
import { removeDeployedProjectLocal } from '../lib/localStore.ts';

interface ProjectsViewProps {
  projects: DeployedProjectRecord[];
  onRedeploy: (record: DeployedProjectRecord) => void;
  onSyncState: () => void;
}

const MODE_LABELS: Record<DeployedProjectRecord['deployMode'], string> = {
  github_actions: 'GitHub Actions',
  cf_git: 'CF 原生 Git',
  direct_static: '云端静态直传',
};

export function ProjectsView({ projects, onRedeploy, onSyncState }: ProjectsViewProps) {
  const handleDelete = (id: string) => {
    removeDeployedProjectLocal(id);
    onSyncState();
  };

  if (projects.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 py-20 text-center">
        <Rocket className="mx-auto mb-3 h-8 w-8 text-slate-600" />
        <h3 className="text-sm font-medium text-slate-300">暂无部署记录</h3>
        <p className="mt-1 text-xs text-slate-500">
          在「云端发射台」完成任意 GitHub 仓库的首次部署后，这里会在当前浏览器中记录部署档案，支持一键再部署
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {projects.map((p) => (
        <div
          key={p.id}
          className="flex flex-col justify-between rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 transition hover:border-slate-700"
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-slate-100">{p.projectName}</h3>
                  <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-300">
                    {p.target === 'pages' ? 'Pages' : 'Workers'}
                  </span>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                    {MODE_LABELS[p.deployMode]}
                  </span>
                  <span className="rounded-md bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-400">
                    {p.framework}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-400">账号：{p.cfProfileAlias}</div>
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

            <div className="flex items-center gap-2 rounded-lg bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
              <Github className="h-4 w-4 shrink-0 text-slate-300" />
              <span className="truncate font-mono">
                {p.githubRepo} ({p.githubBranch || 'main'})
              </span>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              <span>{new Date(p.lastDeployedAt).toLocaleString('zh-CN')}</span>
            </div>
            <div className="flex items-center gap-2">
              {p.actionsUrl && (
                <a
                  href={p.actionsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-slate-700"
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
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700"
                >
                  访问站点
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <button
                type="button"
                onClick={() => onRedeploy(p)}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
              >
                <Rocket className="h-3.5 w-3.5" />
                一键再部署
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
