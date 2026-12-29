/**
 * 实时 SSE 部署日志终端弹窗组件（深茄紫精装专著风）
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
import { useI18n } from '../i18n/index.tsx';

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
  const { t } = useI18n();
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
          if (res.run.status === 'completed') return;
        }
      } catch {
        // 忽略瞬时网络错误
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

  const actionsFailed =
    isActionsMode && runStatus?.status === 'completed' && runStatus.conclusion !== 'success';
  const actionsSucceeded =
    !isActionsMode || (runStatus?.status === 'completed' && runStatus.conclusion === 'success');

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
        // 忽略探测异常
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
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded border border-[#3B2B42] bg-[#211725] shadow-2xl">
        {/* 头部状态栏 */}
        <div className="flex items-center justify-between border-b border-[#3B2B42] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded border border-[#3B2B42] bg-[#130E16]">
              {!isDone ? (
                <Loader2 className="h-5 w-5 animate-spin text-[#E5A93C]" />
              ) : actionsFailed || !isSuccess ? (
                <XCircle className="h-5 w-5 text-rose-400" />
              ) : urlReady || !primaryUrl ? (
                <CheckCircle2 className="h-5 w-5 text-[#E5A93C]" />
              ) : (
                <Clock className="h-5 w-5 animate-pulse text-[#E5A93C]" />
              )}
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-[#F4EFE6]">
                {!isDone
                  ? t('logs.titleRunning', { name: projectName })
                  : !isSuccess
                    ? t('logs.titleConfigFailed', { name: projectName })
                    : actionsFailed
                      ? t('logs.titleActionsFailed', { name: projectName })
                      : urlReady
                        ? t('logs.titleLive', { name: projectName })
                        : t('logs.titleBuilding', { name: projectName })}
              </h3>
              <p className="font-mono text-xs text-[#9F8EA8]">
                {lastLog?.stage ? `STAGE // ${lastLog.stage}` : 'STREAM // LIVE LOG'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-transparent hover:border-[#E5A93C] p-1.5 text-[#9F8EA8] hover:bg-[#130E16] hover:text-[#F4EFE6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 终端日志体 */}
        <div className="flex-1 overflow-y-auto bg-[#130E16] p-4 font-mono text-xs leading-relaxed">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-[#9F8EA8]">
            <Terminal className="h-3.5 w-3.5 text-[#E5A93C]" />
            <span>CF Launchpad // Edge Stream</span>
          </div>
          <div className="space-y-1.5">
            {logs.map((ev) => {
              const colorClass =
                ev.level === 'step'
                  ? 'text-[#E5A93C] font-semibold'
                  : ev.level === 'success'
                    ? 'text-[#E2BDF4] font-semibold'
                    : ev.level === 'warn'
                      ? 'text-[#F1D08A]'
                      : ev.level === 'error'
                        ? 'text-rose-400'
                        : 'text-[#CFC4D6]';
              return (
                <div key={ev.seq} className="flex gap-2.5 break-all">
                  <span className="shrink-0 text-[#9F8EA8]">[{ev.time}]</span>
                  <span className={colorClass}>{ev.message}</span>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* 底部实时进度与访问入口 */}
        {isDone && (
          <div className="space-y-3 border-t border-[#3B2B42] bg-[#18111B] px-5 py-4">
            {isSuccess && result ? (
              <>
                {isActionsMode && (
                  <div
                    className={`space-y-2 rounded border px-3.5 py-2.5 font-mono text-xs ${
                      actionsFailed
                        ? 'border-rose-500/50 bg-rose-950/30 text-rose-200'
                        : actionsSucceeded
                          ? 'border-[#894CAA] bg-[#211725] text-[#E2BDF4]'
                          : 'border-[#3B2B42] bg-[#211725] text-[#CFC4D6]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {actionsFailed ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                      ) : actionsSucceeded ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#E5A93C]" />
                      ) : (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#E5A93C]" />
                      )}
                      <span>
                        {actionsFailed
                          ? t('logs.actionsFailedStepPrefix', {
                              step: runStatus?.failedStep || t('logs.actionsDefaultStep'),
                            })
                          : actionsSucceeded
                            ? t('logs.actionsSucceeded')
                            : runStatus
                              ? t('logs.actionsRunningStatus', { status: runStatus.status })
                              : t('logs.actionsWaitingRunner')}
                      </span>
                    </div>
                    {actionsFailed && runStatus?.errorTail && (
                      <pre className="max-h-36 overflow-auto rounded border border-[#3B2B42] bg-[#130E16] p-2.5 font-mono text-[11px] leading-relaxed text-rose-200">
                        {runStatus.errorTail}
                      </pre>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#CFC4D6]">
                      {actionsFailed
                        ? t('logs.urlBuildFailed')
                        : urlReady
                          ? t('logs.urlReady')
                          : t('logs.urlWaiting')}
                    </div>
                    {primaryUrl && (
                      <div className="font-mono text-xs text-[#E5A93C]">{primaryUrl}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(result.actionsRunUrl || result.actionsUrl) && (
                      <a
                        href={runStatus?.htmlUrl || result.actionsRunUrl || result.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`inline-flex items-center gap-1.5 rounded border px-3.5 py-2 font-mono text-xs font-medium ${
                          actionsFailed
                            ? 'border-rose-500 bg-rose-600 text-white hover:border-[#E5A93C] hover:bg-rose-500'
                            : 'border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] text-[#CFC4D6] hover:text-[#E5A93C]'
                        }`}
                      >
                        {t('logs.viewActionsLogs')}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    {primaryUrl && !actionsFailed && (
                      urlReady ? (
                        <a
                          href={primaryUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-4 py-2 font-mono text-xs font-medium text-[#F4EFE6]"
                        >
                          {t('logs.openSite')}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded border border-[#3B2B42] bg-[#211725] px-4 py-2 font-mono text-xs text-[#E5A93C]">
                          {checkingUrl || !actionsSucceeded ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Clock className="h-3.5 w-3.5" />
                          )}
                          {t('logs.waitingDomain')}
                        </span>
                      )
                    )}

                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-4 py-2 font-mono text-xs text-[#CFC4D6]"
                    >
                      {t('common.close')}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="font-mono text-xs text-rose-300">
                  {result?.error || t('logs.deployFailedFallback')}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#211725] hover:bg-[#2A1D2F] px-4 py-2 font-mono text-xs text-[#CFC4D6]"
                >
                  {t('common.close')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
