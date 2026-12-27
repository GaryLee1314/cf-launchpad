/**
 * 账号与凭证管理视图组件（纯浏览器 localStorage 存储，服务端零持久化）
 */
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  Github,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { CfProfileLocal, GithubProfileLocal } from '../../shared/types.ts';
import {
  buildCloudflarePrefilledTokenUrl,
  buildGithubPrefilledTokenUrl,
  verifyCfTokenApi,
  verifyGithubTokenApi,
} from '../lib/api.ts';
import {
  clearAllBrowserData,
  maskTokenDisplay,
  removeCfProfileLocal,
  removeGithubProfileLocal,
  saveCfProfileLocal,
  saveGithubProfileLocal,
} from '../lib/localStore.ts';

interface ProfilesViewProps {
  cfProfiles: CfProfileLocal[];
  githubProfile: GithubProfileLocal | null;
  onSyncState: () => void;
}

export function ProfilesView({
  cfProfiles,
  githubProfile,
  onSyncState,
}: ProfilesViewProps) {
  const [cfAlias, setCfAlias] = useState('');
  const [cfToken, setCfToken] = useState('');
  const [savingCf, setSavingCf] = useState(false);
  const [cfMsg, setCfMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [ghToken, setGhToken] = useState('');
  const [savingGh, setSavingGh] = useState(false);
  const [ghMsg, setGhMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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

  const handleClearAll = () => {
    clearAllBrowserData();
    setCfMsg(null);
    setGhMsg(null);
    onSyncState();
  };

  return (
    <div className="space-y-5">
      {/* 无状态安全声明条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 px-5 py-3.5">
        <div className="flex items-center gap-2.5 text-xs text-emerald-200/90">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            <strong>无状态零存储架构：</strong>
            所有 Token 仅保存在你当前浏览器的 <code className="text-emerald-300">localStorage</code>{' '}
            中，服务端无数据库、不落盘，仅在单次部署请求内经内存转调官方 API 后立即销毁。
          </span>
        </div>
        <button
          type="button"
          onClick={handleClearAll}
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs text-rose-300 transition hover:bg-rose-500/20"
        >
          清空浏览器所有凭证与台账
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 左侧：Cloudflare 多账号管理 */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 backdrop-blur">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-orange-400">
                <Cloud className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-100">Cloudflare 账号档案</h2>
                <p className="text-xs text-slate-400">
                  自动读取 Account ID 与托管根域名，告别每次重复翻后台
                </p>
              </div>
            </div>
            <a
              href={buildCloudflarePrefilledTokenUrl()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2.5 py-1.5 text-xs font-medium text-orange-300 transition hover:bg-orange-500/20"
            >
              一键生成 Token
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <form
            onSubmit={(e) => void handleSaveCf(e)}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={cfAlias}
                onChange={(e) => setCfAlias(e.target.value)}
                placeholder="备注名称（如：主力号）"
                className="rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <input
                type="password"
                value={cfToken}
                onChange={(e) => setCfToken(e.target.value)}
                placeholder="粘贴 Cloudflare API Token"
                className="sm:col-span-2 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                推荐权限：Pages / Workers / KV / D1 / R2 / Zone / DNS 编辑权限
              </span>
              <button
                type="submit"
                disabled={savingCf || !cfToken.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
              >
                {savingCf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                校验并保存
              </button>
            </div>
            {cfMsg && (
              <div
                className={`rounded-lg px-3 py-2 text-xs ${
                  cfMsg.type === 'ok'
                    ? 'bg-emerald-500/10 text-emerald-300'
                    : 'bg-rose-500/10 text-rose-300'
                }`}
              >
                {cfMsg.text}
              </div>
            )}
          </form>

          <div className="mt-4 space-y-2.5">
            {cfProfiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
                尚未添加 Cloudflare 账号，请在上方粘贴 Token 添加
              </div>
            ) : (
              cfProfiles.map((p) => (
                <div
                  key={p.id}
                  className="flex items-start justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">{p.alias}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
                        {maskTokenDisplay(p.token)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400">
                      账户：{p.accountName}（
                      <span className="font-mono">{p.accountId.slice(0, 10)}...</span>）
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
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
        </div>

        {/* 右侧：GitHub 凭证管理 */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 backdrop-blur">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800 text-slate-100">
                <Github className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-100">GitHub 账号连接</h2>
                <p className="text-xs text-slate-400">
                  支持下拉选择私有/公有仓库，自动提交工作流并加密写入 Actions Secrets
                </p>
              </div>
            </div>
            <a
              href={buildGithubPrefilledTokenUrl()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              创建 GitHub Token
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <form
            onSubmit={(e) => void handleSaveGh(e)}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4"
          >
            <div className="flex gap-2">
              <input
                type="password"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                placeholder="粘贴 GitHub PAT (ghp_...)"
                className="flex-1 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingGh || !ghToken.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-white disabled:opacity-40"
              >
                {savingGh ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
                绑定 GitHub
              </button>
            </div>
            <div className="text-[11px] text-slate-500">
              使用「自动注入 GitHub Actions」时需勾选 <code className="text-slate-300">repo</code> 与{' '}
              <code className="text-slate-300">workflow</code> 权限
            </div>
            {ghMsg && (
              <div
                className={`rounded-lg px-3 py-2 text-xs ${
                  ghMsg.type === 'ok'
                    ? 'bg-emerald-500/10 text-emerald-300'
                    : 'bg-rose-500/10 text-rose-300'
                }`}
              >
                {ghMsg.text}
              </div>
            )}
          </form>

          <div className="mt-4">
            {githubProfile ? (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                <div className="flex items-center gap-3">
                  {githubProfile.avatarUrl ? (
                    <img
                      src={githubProfile.avatarUrl}
                      alt={githubProfile.username}
                      className="h-10 w-10 rounded-full border border-slate-700"
                    />
                  ) : (
                    <Github className="h-8 w-8 text-slate-300" />
                  )}
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                      <span>@{githubProfile.username}</span>
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    </div>
                    <div className="text-xs text-slate-400">
                      Token：{maskTokenDisplay(githubProfile.token)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteGh}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300 transition hover:bg-rose-500/20"
                >
                  断开连接
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
                未绑定 GitHub Token（当前仍可识别并直传公开的纯静态 GitHub 仓库）
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
