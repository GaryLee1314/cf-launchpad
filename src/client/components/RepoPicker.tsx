/**
 * 可搜索的 GitHub 仓库选择器组件
 * 支持按仓库名/描述实时过滤、展示 Private/Public 标签并点击即触发智能识别。
 */
import { ChevronDown, GitBranch, Github, Lock, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GithubRepoSummary } from '../../shared/types.ts';

interface RepoPickerProps {
  repos: GithubRepoSummary[];
  loading: boolean;
  selectedFullName: string;
  onPickRepo: (repo: GithubRepoSummary) => void;
}

export function RepoPicker({
  repos,
  loading,
  selectedFullName,
  onPickRepo,
}: RepoPickerProps) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q))
    );
  }, [repos, keyword]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between rounded-xl border border-slate-700/80 bg-slate-950/80 px-4 py-2.5 text-left text-sm transition hover:border-cyan-500/50"
      >
        <span className="flex items-center gap-2.5 truncate">
          <Github className="h-4 w-4 shrink-0 text-slate-400" />
          <span className={selectedFullName ? 'font-mono text-slate-100' : 'text-slate-400'}>
            {loading
              ? '正在拉取你的 GitHub 仓库列表...'
              : selectedFullName || `从我的 ${repos.length} 个仓库中搜索选择...`}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-2 overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0d1320] shadow-2xl">
          <div className="border-b border-slate-800 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="text"
                autoFocus
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="输入关键词筛选仓库名或简介..."
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5">
            {loading ? (
              <div className="py-8 text-center text-xs text-slate-400">加载仓库列表中...</div>
            ) : filtered.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">没有匹配的仓库</div>
            ) : (
              filtered.map((r) => (
                <button
                  key={r.fullName}
                  type="button"
                  onClick={() => {
                    onPickRepo(r);
                    setOpen(false);
                  }}
                  className="flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-800/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-mono text-xs font-semibold text-slate-100">
                        {r.fullName}
                      </span>
                      {r.private && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                          <Lock className="h-2.5 w-2.5" />
                          私有
                        </span>
                      )}
                    </div>
                    {r.description && (
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">
                        {r.description}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1 text-[11px] text-slate-500">
                    <GitBranch className="h-3 w-3" />
                    <span>{r.defaultBranch}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
