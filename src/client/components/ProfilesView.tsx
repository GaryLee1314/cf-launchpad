/**
 * 账号与凭证管理视图组件（纯浏览器 localStorage 存储，服务端零持久化）
 */
import {
  ArrowRight,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Github,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CfProfileLocal, GithubProfileLocal } from '../../shared/types.ts';
import {
  buildCloudflarePrefilledTokenUrl,
  buildGithubPrefilledTokenUrl,
  verifyCfTokenApi,
  verifyGithubTokenApi,
} from '../lib/api.ts';
import {
  clearAllBrowserData,
  exportBrowserBackupJson,
  importBrowserBackupJson,
  maskTokenDisplay,
  removeCfProfileLocal,
  removeGithubProfileLocal,
  saveCfProfileLocal,
  saveGithubProfileLocal,
} from '../lib/localStore.ts';

interface ProfilesViewProps {
  cfProfiles: CfProfileLocal[];
  githubProfile: GithubProfileLocal | null;
  hasAnyData: boolean;
  onSyncState: () => void;
  onGoLaunch: () => void;
}

export function ProfilesView({
  cfProfiles,
  githubProfile,
  hasAnyData,
  onSyncState,
  onGoLaunch,
}: ProfilesViewProps) {
  const [cfAlias, setCfAlias] = useState('');
  const [cfToken, setCfToken] = useState('');
  const [showCfToken, setShowCfToken] = useState(false);
  const [savingCf, setSavingCf] = useState(false);
  const [cfMsg, setCfMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [ghToken, setGhToken] = useState('');
  const [showGhToken, setShowGhToken] = useState(false);
  const [savingGh, setSavingGh] = useState(false);
  const [ghMsg, setGhMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [confirmClear, setConfirmClear] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  const handleSaveCf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfToken.trim()) return;
    setSavingCf(true);
    setCfMsg(null);
    try {
      const res = await verifyCfTokenApi(cfToken.trim());
      const primary = res.accounts[0];
      const defaultZone =
        res.zones.find((z) => z.status === 'active')?.name || res.zones[0]?.name || '';
      const record: CfProfileLocal = {
        id: `cf_${crypto.randomUUID().slice(0, 8)}`,
        alias: cfAlias.trim() || primary.name,
        token: cfToken.trim(),
        accountId: primary.id,
        accountName: primary.name,
        zones: res.zones,
        defaultZone,
        createdAt: new Date().toISOString(),
      };
      saveCfProfileLocal(record);
      setCfAlias('');
      setCfToken('');
      setCfMsg({
        type: 'ok',
        text: `已保存账号「${record.alias}」（检测到 ${res.zones.length} 个托管域名）`,
      });
      onSyncState();
    } catch (err) {
      setCfMsg({ type: 'err', text: err instanceof Error ? err.message : '校验失败' });
    } finally {
      setSavingCf(false);
    }
  };

  const handleDeleteCf = (id: string) => {
    removeCfProfileLocal(id);
    onSyncState();
  };

  const handleSaveGh = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ghToken.trim()) return;
    setSavingGh(true);
    setGhMsg(null);
    try {
      const res = await verifyGithubTokenApi(ghToken.trim());
      saveGithubProfileLocal({
        username: res.user.username,
        name: res.user.name,
        avatarUrl: res.user.avatarUrl,
        token: ghToken.trim(),
        updatedAt: new Date().toISOString(),
      });
      setGhToken('');
      setGhMsg({ type: 'ok', text: `已连接 GitHub 账号 @${res.user.username}` });
      onSyncState();
    } catch (err) {
      setGhMsg({ type: 'err', text: err instanceof Error ? err.message : 'GitHub 校验失败' });
    } finally {
      setSavingGh(false);
    }
  };

  const handleDeleteGh = () => {
    removeGithubProfileLocal();
    onSyncState();
  };

  const handleExportBackup = () => {
    const json = exportBrowserBackupJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cf-launchpad-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg('已导出配置备份文件（含当前浏览器中的凭证与项目台账，请妥善保管）');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = importBrowserBackupJson(text);
      onSyncState();
      setBackupMsg(
        `已成功恢复 ${res.cfCount} 个 Cloudflare 账号、${res.hasGithub ? '1 个 GitHub 账号、' : ''}${res.projectCount} 条项目台账`
      );
    } catch (err) {
      setBackupMsg(err instanceof Error ? `导入失败：${err.message}` : '导入失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleClearClick = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    clearAllBrowserData();
    setConfirmClear(false);
    setCfMsg(null);
    setGhMsg(null);
    setBackupMsg('已清空当前浏览器保存的全部凭证与台账');
    onSyncState();
  };

  return (
    <div className="space-y-6">
      {/* 顶部无状态声明与备份/清理工具条 */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-5 py-4 backdrop-blur-xl">
        <div className="flex items-center gap-3 text-sm text-emerald-100/90">
          <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
          <span>
            <strong className="font-semibold text-emerald-300">无状态零存储架构：</strong>
            Token 仅保存于当前浏览器 <code className="rounded bg-emerald-950/70 px-1.5 py-0.5 text-xs text-emerald-300">localStorage</code>，服务端不留存任何凭证。
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5 text-cyan-400" />
            导入备份
          </button>

          {hasAnyData && (
            <>
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" />
                导出备份
              </button>
              <button
                type="button"
                onClick={handleClearClick}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  confirmClear
                    ? 'border-rose-400 bg-rose-500 text-white'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmClear ? '再次点击确认清空' : '清空本地数据'}
              </button>
            </>
          )}
        </div>
      </div>

      {backupMsg && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          {backupMsg}
        </div>
      )}

      {/* 账号卡片等高双栏 */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        {/* 左侧：Cloudflare 多账号管理 */}
        <section className="flex flex-col rounded-2xl border border-white/[0.08] bg-slate-900/65 p-6 shadow-xl backdrop-blur-xl">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400 ring-1 ring-orange-500/25">
                <Cloud className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">Cloudflare 账号档案</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                  自动读取 Account ID 与托管根域名，告别每次重复翻后台
                </p>
              </div>
            </div>
            <a
              href={buildCloudflarePrefilledTokenUrl()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-xs font-medium text-orange-300 transition hover:bg-orange-500/20"
            >
              一键生成 Token
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <form
            onSubmit={(e) => void handleSaveCf(e)}
            className="space-y-3.5 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                账号备注名称（可选，留空自动使用 Cloudflare 账户名）
              </label>
              <input
                type="text"
                value={cfAlias}
                onChange={(e) => setCfAlias(e.target.value)}
                placeholder="例如：主力号 / 个人测试号"
                className="w-full rounded-xl border border-slate-700/80 bg-slate-900 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Cloudflare API Token
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showCfToken ? 'text' : 'password'}
                    value={cfToken}
                    onChange={(e) => setCfToken(e.target.value)}
                    placeholder="粘贴拥有 Pages / Workers / KV / D1 / R2 / DNS 权限的 Token"
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-900 py-2.5 pl-3.5 pr-10 font-mono text-sm text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCfToken((v) => !v)}
                    className="absolute inset-y-0 right-2.5 flex items-center text-slate-400 hover:text-slate-200"
                    title={showCfToken ? '隐藏' : '显示'}
                  >
                    {showCfToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={savingCf || !cfToken.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
                >
                  {savingCf ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  校验并保存
                </button>
              </div>
            </div>

            {cfMsg && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs ${
                  cfMsg.type === 'ok'
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {cfMsg.text}
              </div>
            )}
          </form>

          <div className="mt-4 flex-1 space-y-2.5">
            {cfProfiles.length === 0 ? (
              <div className="flex h-full min-h-[112px] items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-500">
                尚未添加 Cloudflare 账号，点击右上角「一键生成 Token」即可在 10 秒内完成授权
              </div>
            ) : (
              cfProfiles.map((p) => (
                <div
                  key={p.id}
                  className="flex items-start justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-4 transition hover:border-slate-700"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{p.alias}</span>
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                        {maskTokenDisplay(p.token)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400">
                      账户：{p.accountName}（
                      <span className="font-mono">{p.accountId.slice(0, 10)}...</span>）
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Globe className="h-3.5 w-3.5 text-cyan-400" />
                      {p.zones.length > 0 ? (
                        p.zones.map((z) => (
                          <span
                            key={z.id}
                            className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300"
                          >
                            {z.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          无托管根域名（可使用 .pages.dev / .workers.dev）
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteCf(p.id)}
                    title="移除此账号"
                    className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* 右侧：GitHub 凭证管理 */}
        <section className="flex flex-col rounded-2xl border border-white/[0.08] bg-slate-900/65 p-6 shadow-xl backdrop-blur-xl">
          <div className="mb-5 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-100 ring-1 ring-white/10">
                <Github className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">GitHub 账号连接</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                  支持搜索选择私有/公有仓库，并自动提交工作流与加密 Secrets
                </p>
              </div>
            </div>
            <a
              href={buildGithubPrefilledTokenUrl()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              创建 GitHub Token
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <form
            onSubmit={(e) => void handleSaveGh(e)}
            className="space-y-3.5 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                推荐勾选权限范围
              </label>
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-300">
                <code className="rounded bg-slate-800 px-2 py-0.5 text-cyan-300">repo</code>
                <code className="rounded bg-slate-800 px-2 py-0.5 text-cyan-300">workflow</code>
                <span className="text-slate-500">（仅部署公开静态库时可不填）</span>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                GitHub Personal Access Token
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showGhToken ? 'text' : 'password'}
                    value={ghToken}
                    onChange={(e) => setGhToken(e.target.value)}
                    placeholder="粘贴 GitHub PAT (ghp_...)"
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-900 py-2.5 pl-3.5 pr-10 font-mono text-sm text-slate-100 placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGhToken((v) => !v)}
                    className="absolute inset-y-0 right-2.5 flex items-center text-slate-400 hover:text-slate-200"
                    title={showGhToken ? '隐藏' : '显示'}
                  >
                    {showGhToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={savingGh || !ghToken.trim()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-white disabled:opacity-40"
                >
                  {savingGh ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4" />
                  )}
                  绑定 GitHub
                </button>
              </div>
            </div>

            {ghMsg && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs ${
                  ghMsg.type === 'ok'
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {ghMsg.text}
              </div>
            )}
          </form>

          <div className="mt-4 flex-1">
            {githubProfile ? (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                <div className="flex items-center gap-3.5">
                  {githubProfile.avatarUrl ? (
                    <img
                      src={githubProfile.avatarUrl}
                      alt={githubProfile.username}
                      className="h-11 w-11 rounded-full border border-slate-700"
                    />
                  ) : (
                    <Github className="h-8 w-8 text-slate-300" />
                  )}
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <span>@{githubProfile.username}</span>
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400">
                      Token：{maskTokenDisplay(githubProfile.token)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteGh}
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-1.5 text-xs text-rose-300 transition hover:bg-rose-500/20"
                >
                  断开连接
                </button>
              </div>
            ) : (
              <div className="flex h-full min-h-[112px] items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-500">
                未绑定 GitHub Token（当前仍可直接粘贴公开的纯静态仓库链接并部署）
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 就绪引导条 */}
      {cfProfiles.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-cyan-500/30 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-transparent px-6 py-4">
          <div className="text-sm text-slate-200">
            <strong className="font-semibold text-cyan-300">账号已就绪！</strong>
            现在可以前往发射台选择 GitHub 仓库一键部署到 Cloudflare。
          </div>
          <button
            type="button"
            onClick={onGoLaunch}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400"
          >
            前往云端发射台
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
