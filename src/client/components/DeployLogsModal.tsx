/**
 * 实时 SSE 部署日志终端弹窗组件（支持部署后追踪 GitHub Actions 构建状态）
 */
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DeployLogEvent, GithubWorkflowRunStatus } from '../../shared/types.ts';
import { fetchLatestWorkflowRunApi } from '../lib/api.ts';

interface DeployLogsModalProps {
  open: boolean;
  projectName: string;
  githubRepo?: string;
  githubToken?: string;
  logs: DeployLogEvent[];
  onClose: () => void;
}

export function DeployLogsModal({
  open,
  projectName,
  githubRepo,
  githubToken,
  logs,
  onClose,
}: DeployLogsModalProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [runStatus, setRunStatus] = useState<GithubWorkflowRunStatus | null>(null);
  const [checkingRun, setCheckingRun] = useState(false);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length]);

  useEffect(() => {
    setRunStatus(null);
  }, [open, projectName]);

  if (!open) return null;

  const lastLog = logs[logs.length - 1];
  const isDone = Boolean(lastLog?.done);
  const result = lastLog?.result;
  const isSuccess = Boolean(result?.success);

  const handleRefreshRun = async () => {
    if (!githubRepo) return;
    setCheckingRun(true);
    try {
      const res = await fetchLatestWorkflowRunApi({ repo: githubRepo, githubToken });
      setRunStatus(res.run);
    } finally {
      setCheckingRun(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0b0f19] shadow-2xl">
        {/* 头部状态栏 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400">
              {!isDone ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isSuccess ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <XCircle className="h-5 w-5 text-rose-400" />
              )}
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                {!isDone
                  ? `正在云端编排「${projectName}」...`
                  : isSuccess
                    ? `「${projectName}」部署指令已成功完成`
                    : `「${projectName}」部署遇到问题`}
              </h3>
              <p className="text-xs text-slate-400">
                {lastLog?.stage ? `当前阶段：${lastLog.stage}` : '无状态边缘部署实时日志流'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 终端日志体 */}
        <div className="flex-1 overflow-y-auto bg-[#060911] p-4 font-mono text-xs leading-relaxed">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-slate-500">
            <Terminal className="h-3.5 w-3.5" />
            <span>Aurora Launchpad Cloud Stream</span>
          </div>
          <div className="space-y-1.5">
            {logs.map((ev) => {
              const colorClass =
                ev.level === 'step'
                  ? 'text-cyan-300 font-semibold'
                  : ev.level === 'success'
                    ? 'text-emerald-400 font-semibold'
                    : ev.level === 'warn'
                      ? 'text-amber-300'
                      : ev.level === 'error'
                        ? 'text-rose-400'
                        : 'text-slate-300';
              return (
                <div key={ev.seq} className="flex gap-2.5 break-all">
                  <span className="shrink-0 text-slate-600">[{ev.time}]</span>
                  <span className={colorClass}>{ev.message}</span>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* 底部完成结果卡片 */}
        {isDone && (
          <div className="space-y-3 border-t border-slate-800 bg-slate-900/60 px-5 py-4">
            {isSuccess && result ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-emerald-400">
                      {result.actionsUrl
                        ? 'GitHub Actions 工作流已触发运行（构建完成后站点即上线）'
                        : '线上访问入口已就绪'}
                    </div>
                    {result.primaryUrl && (
                      <div className="font-mono text-xs text-slate-300">{result.primaryUrl}</div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {result.actionsUrl && githubRepo && (
                      <button
                        type="button"
                        disabled={checkingRun}
                        onClick={() => void handleRefreshRun()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 transition hover:bg-slate-700"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${checkingRun ? 'animate-spin' : ''}`} />
                        查询 Actions 状态
                      </button>
                    )}
                    {(result.actionsRunUrl || result.actionsUrl) && (
                      <a
                        href={result.actionsRunUrl || result.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/20"
                      >
                        查看 Actions 日志
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    {result.primaryUrl && (
                      <a
                        href={result.primaryUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                      >
                        打开访问
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                {runStatus && (
                  <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs">
                    <span className="text-slate-300">
                      最新构建任务 #{runStatus.id}：状态{' '}
                      <strong className="text-cyan-300">{runStatus.status}</strong>
                      {runStatus.conclusion ? `（结果：${runStatus.conclusion}）` : ''}
                    </span>
                    <a
                      href={runStatus.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-400 underline"
                    >
                      前往详情
                    </a>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-rose-300">
                  {result?.error || '部署失败，请查看上方日志'}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs text-slate-200 hover:bg-slate-700"
                >
                  关闭
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
