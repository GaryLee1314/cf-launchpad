/**
 * 实时 SSE 部署日志终端弹窗组件
 * 支持 GitHub Actions 构建状态自动轮询，以及在站点/自定义域名 SSL 真正探活就绪前保持等待态提示。
 */
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DeployLogEvent, GithubWorkflowRunStatus } from '../../shared/types.ts';
import { checkPublicUrlReadyApi, fetchLatestWorkflowRunApi } from '../lib/api.ts';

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
  const [urlReady, setUrlReady] = useState(false);
  const [checkingUrl, setCheckingUrl] = useState(false);

  const lastLog = logs[logs.length - 1];
  const isDone = Boolean(lastLog?.done);
  const result = lastLog?.result;
  const isSuccess = Boolean(result?.success);
  const isActionsMode = Boolean(result?.actionsUrl);
  const primaryUrl = result?.primaryUrl || '';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length]);

  useEffect(() => {
    if (!open) {
      setRunStatus(null);
      setUrlReady(false);
      setCheckingUrl(false);
    }
  }, [open, projectName]);

  // 1. 若是 GitHub Actions 模式且已成功推送工作流，自动轮询最新运行状态
  useEffect(() => {
    if (!open || !isDone || !isSuccess || !isActionsMode || !githubRepo) return;

    let cancelled = false;
    let timer: number | null = null;
    let attempts = 0;

    const pollRun = async () => {
      if (cancelled || attempts >= 45) return;
      attempts += 1;
      try {
        const res = await fetchLatestWorkflowRunApi({ repo: githubRepo, githubToken });
        if (cancelled) return;
        if (res.run) {
          setRunStatus(res.run);
          if (res.run.status === 'completed') {
            return;
          }
        }
      } catch {
        // 忽略瞬时网络错误继续轮询
      }
      if (!cancelled) {
        timer = window.setTimeout(() => void pollRun(), 4000);
      }
    };

    void pollRun();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [open, isDone, isSuccess, isActionsMode, githubRepo, githubToken]);

  // 2. 在构建完成（或非 Actions 模式完成）后，自动探活线上 URL 与 SSL 证书是否真正可用
  const actionsFailed = isActionsMode && runStatus?.status === 'completed' && runStatus.conclusion !== 'success';
  const actionsSucceeded = !isActionsMode || (runStatus?.status === 'completed' && runStatus.conclusion === 'success');

  useEffect(() => {
    if (!open || !isDone || !isSuccess || !primaryUrl || !actionsSucceeded) return;

    let cancelled = false;
    let timer: number | null = null;
    let attempts = 0;
    setCheckingUrl(true);

    const pollUrl = async () => {
      if (cancelled || attempts >= 30) {
        if (!cancelled) setCheckingUrl(false);
        return;
      }
      attempts += 1;
      try {
        const res = await checkPublicUrlReadyApi(primaryUrl);
        if (cancelled) return;
        if (res.ready) {
          setUrlReady(true);
          setCheckingUrl(false);
          return;
        }
      } catch {
        // 忽略单次探测异常
      }
      if (!cancelled) {
        timer = window.setTimeout(() => void pollUrl(), 3000);
      }
    };

    void pollUrl();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [open, isDone, isSuccess, primaryUrl, actionsSucceeded]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0b0f19] shadow-2xl">
        {/* 头部状态栏 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400">
              {!isDone ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : actionsFailed || !isSuccess ? (
                <XCircle className="h-5 w-5 text-rose-400" />
              ) : urlReady || !primaryUrl ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <Clock className="h-5 w-5 animate-pulse text-amber-300" />
              )}
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                {!isDone
                  ? `正在云端编排「${projectName}」...`
                  : !isSuccess
                    ? `「${projectName}」配置下发失败`
                    : actionsFailed
                      ? `「${projectName}」GitHub Actions 构建失败`
                      : urlReady
                        ? `「${projectName}」已成功上线`
                        : `「${projectName}」正在构建与激活域名...`}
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
            <span>CF Launchpad Cloud Stream</span>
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

        {/* 底部实时进度与访问入口 */}
        {isDone && (
          <div className="space-y-3 border-t border-slate-800 bg-slate-900/60 px-5 py-4">
            {isSuccess && result ? (
              <>
                {/* GitHub Actions 实时状态条 */}
                {isActionsMode && (
                  <div
                    className={`space-y-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                      actionsFailed
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                        : actionsSucceeded
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {actionsFailed ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                      ) : actionsSucceeded ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
                      )}
                      <span>
                        {actionsFailed
                          ? `GitHub Actions 在「${runStatus?.failedStep || '部署步骤'}」失败，详情如下：`
                          : actionsSucceeded
                            ? 'GitHub Actions 已完成构建并推送到 Cloudflare！'
                            : runStatus
                              ? `GitHub Actions 正在执行中（状态：${runStatus.status}）...`
                              : '正在等待 GitHub Actions 分配 Runner...'}
                      </span>
                    </div>
                    {actionsFailed && runStatus?.errorTail && (
                      <pre className="max-h-36 overflow-auto rounded-lg bg-black/50 p-2.5 font-mono text-[11px] leading-relaxed text-rose-200/90">
                        {runStatus.errorTail}
                      </pre>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-slate-300">
                      {actionsFailed
                        ? '当前构建未成功，站点暂不可访问'
                        : urlReady
                          ? '域名与 HTTPS 证书已检测生效，可正常访问'
                          : '正在等待构建与域名/SSL 解析生效（约需 30~60 秒）...'}
                    </div>
                    {primaryUrl && (
                      <div className="font-mono text-xs text-slate-400">{primaryUrl}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(result.actionsRunUrl || result.actionsUrl) && (
                      <a
                        href={runStatus?.htmlUrl || result.actionsRunUrl || result.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                          actionsFailed
                            ? 'border-rose-400 bg-rose-500 text-white hover:bg-rose-400'
                            : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20'
                        }`}
                      >
                        查看 Actions 日志
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    {primaryUrl && !actionsFailed && (
                      urlReady ? (
                        <a
                          href={primaryUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                        >
                          打开访问
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs text-amber-200">
                          {checkingUrl || !actionsSucceeded ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Clock className="h-3.5 w-3.5" />
                          )}
                          等待域名生效中...
                        </span>
                      )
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
