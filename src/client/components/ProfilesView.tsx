/**
 * 第 1 步：连接 Cloudflare 与可选 GitHub 账号（纯浏览器 localStorage 存储）
 */
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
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
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CfProfileLocal, GithubProfileLocal } from '../../shared/types.ts';
import {
  buildCloudflarePrefilledTokenUrl,
  buildGithubPrefilledTokenUrl,
  verifyCfTokenApi,
  verifyGithubTokenApi,
} from '../lib/api.ts';
import {
  maskTokenDisplay,
  removeCfProfileLocal,
  removeGithubProfileLocal,
  saveCfProfileLocal,
  saveGithubProfileLocal,
} from '../lib/localStore.ts';

interface ProfilesViewProps {
  cfProfiles: CfProfileLocal[];
  selectedCfProfileId: string;
  githubProfile: GithubProfileLocal | null;
  onSelectCfProfile: (id: string) => void;
  onSyncState: () => void;
  onContinueNext: () => void;
}

export function ProfilesView({
  cfProfiles,
  selectedCfProfileId,
  githubProfile,
  onSelectCfProfile,
  onSyncState,
  onContinueNext,
}: ProfilesViewProps) {
  const [cfAlias, setCfAlias] = useState('');
  const [cfToken, setCfToken] = useState('');
  const [showCfToken, setShowCfToken] = useState(false);
  const [savingCf, setSavingCf] = useState(false);
  const [cfMsg, setCfMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showAddCfForm, setShowAddCfForm] = useState(() => cfProfiles.length === 0);

  const [ghToken, setGhToken] = useState('');
  const [showGhToken, setShowGhToken] = useState(false);
  const [savingGh, setSavingGh] = useState(false);
  const [ghMsg, setGhMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showGhPanel, setShowGhPanel] = useState(() => Boolean(githubProfile));

  useEffect(() => {
    if (cfProfiles.length === 0) setShowAddCfForm(true);
  }, [cfProfiles.length]);

  const handleSaveCf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfToken.trim()) return;
    setSavingCf(true);
    setCfMsg(null);
    try {
      const res = await verifyCfTokenApi(cfToken.trim());
      const defaultZone =
        res.zones.find((z) => z.status === 'active')?.name || res.zones[0]?.name || '';

      let firstSavedId = '';
      for (let i = 0; i < res.accounts.length; i++) {
        const acc = res.accounts[i];
        const aliasName = cfAlias.trim()
          ? res.accounts.length > 1
            ? `${cfAlias.trim()} (${acc.name})`
            : cfAlias.trim()
          : acc.name;
        const record: CfProfileLocal = {
          id: `cf_${crypto.randomUUID().slice(0, 8)}`,
          alias: aliasName,
          token: cfToken.trim(),
          accountId: acc.id,
          accountName: acc.name,
          zones: res.zones,
          defaultZone,
          capabilities: res.capabilities,
          createdAt: new Date().toISOString(),
        };
        saveCfProfileLocal(record);
        if (i === 0) firstSavedId = record.id;
      }

      setCfAlias('');
      setCfToken('');
      setShowAddCfForm(false);
      setCfMsg({
        type: 'ok',
        text: `已连接 ${res.accounts.length} 个 Cloudflare 账户（识别到 ${res.zones.length} 个托管域名）`,
      });
      onSyncState();
      if (firstSavedId) onSelectCfProfile(firstSavedId);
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
      setGhMsg({ type: 'ok', text: `已连接 GitHub @${res.user.username}` });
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

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-slate-900/70 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-400 ring-1 ring-orange-500/25">
            <Cloud className="h-6 w-6" />
          </div>
          <h2 className="text-xl font-bold text-white">连接你的 Cloudflare 账号</h2>
        </div>

        <a
          href={buildCloudflarePrefilledTokenUrl()}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/15 px-4 py-2.5 text-sm font-semibold text-orange-200 hover:border-orange-400 hover:bg-orange-500/25 hover:shadow-lg hover:shadow-orange-500/10"
        >
          去 Cloudflare 一键生成 Token
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>

      {/* 已连接的账号列表 */}
      {cfProfiles.length > 0 && (
        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              选择要使用的目标账号
            </span>
            <button
              type="button"
              onClick={() => setShowAddCfForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-cyan-400 hover:bg-cyan-500/10 hover:text-cyan-300"
            >
              <Plus className="h-3.5 w-3.5" />
              {showAddCfForm ? '收起添加表单' : '添加其他账号'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {cfProfiles.map((p) => {
              const active = p.id === selectedCfProfileId;
              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectCfProfile(p.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onSelectCfProfile(p.id);
                  }}
                  className={`rounded-xl border p-4 transition ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/10 shadow-md shadow-cyan-500/15'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-600 hover:bg-slate-900/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-cyan-400' : 'text-slate-600'
                        }`}
                      />
                      <span className="text-sm font-semibold text-white">{p.alias}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCf(p.id);
                      }}
                      title="移除账号"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-1.5 pl-6 text-xs text-slate-400">
                    {p.accountName} · <span className="font-mono">{maskTokenDisplay(p.token)}</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-6">
                    <Globe className="h-3.5 w-3.5 text-cyan-400" />
                    {p.zones.length > 0 ? (
                      p.zones.slice(0, 3).map((z) => (
                        <span
                          key={z.id}
                          className="rounded-md bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300"
                        >
                          {z.name}
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        默认 .pages.dev / .workers.dev
                      </span>
                    )}
                    {p.zones.length > 3 && (
                      <span className="text-[11px] text-slate-500">+{p.zones.length - 3}</span>
                    )}
                    {p.capabilities && !p.capabilities.workers && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        缺 Workers 权限
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 添加 Cloudflare Token 表单 */}
      {showAddCfForm && (
        <form
          onSubmit={(e) => void handleSaveCf(e)}
          className="mt-6 space-y-4 rounded-xl border border-slate-800 bg-slate-950/60 p-5"
        >
          <div>
            <label className="mb-2 block text-sm font-medium text-slate-200">
              粘贴 Cloudflare API Token
            </label>
            <div className="relative">
              <input
                type={showCfToken ? 'text' : 'password'}
                value={cfToken}
                onChange={(e) => setCfToken(e.target.value)}
                placeholder="粘贴刚才生成的 Token（已通过上方按钮自动预填所需权限）"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 py-3 pl-4 pr-11 font-mono text-sm text-white placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCfToken((v) => !v)}
                className="absolute inset-y-0 right-3 flex items-center text-slate-400 hover:text-slate-200"
              >
                {showCfToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1.5 block text-xs font-medium text-slate-400">
                账号备注名称（可选，留空自动使用账户名）
              </label>
              <input
                type="text"
                value={cfAlias}
                onChange={(e) => setCfAlias(e.target.value)}
                placeholder="例如：个人主力号"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingCf || !cfToken.trim()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-cyan-500 px-6 py-2.5 text-sm font-bold text-slate-950 shadow-md shadow-cyan-500/20 hover:bg-cyan-400 hover:shadow-cyan-400/30 disabled:opacity-40"
            >
              {savingCf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              验证并连接
            </button>
          </div>
        </form>
      )}

      {cfMsg && (
        <div
          className={`mt-4 rounded-xl px-4 py-3 text-sm ${
            cfMsg.type === 'ok'
              ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {cfMsg.text}
        </div>
      )}

      {/* 可选：同时连接 GitHub 账号 */}
      <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/50">
        <button
          type="button"
          onClick={() => setShowGhPanel((v) => !v)}
          className="flex w-full items-center justify-between rounded-xl px-4 py-3.5 text-left hover:bg-slate-900/70"
        >
          <div className="flex items-center gap-3">
            <Github className="h-5 w-5 text-slate-300" />
            <div>
              <div className="text-sm font-medium text-slate-200">
                可选：绑定 GitHub 账号
                {githubProfile && (
                  <span className="ml-2 rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">
                    已绑定 @{githubProfile.username}
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500">
                绑定后可直接搜索你的私有/公有仓库，并支持「自动注入 GitHub Actions」
              </div>
            </div>
          </div>
          {showGhPanel ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showGhPanel && (
          <div className="space-y-4 border-t border-slate-800/80 p-4">
            {githubProfile ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                <div className="flex items-center gap-3">
                  {githubProfile.avatarUrl && (
                    <img
                      src={githubProfile.avatarUrl}
                      alt={githubProfile.username}
                      className="h-9 w-9 rounded-full border border-slate-700"
                    />
                  )}
                  <div>
                    <div className="text-sm font-semibold text-white">
                      @{githubProfile.username}
                    </div>
                    <div className="font-mono text-xs text-slate-400">
                      {maskTokenDisplay(githubProfile.token)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteGh}
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-1.5 text-xs font-medium text-rose-300 hover:border-rose-400 hover:bg-rose-500/20"
                >
                  断开连接
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSaveGh(e)} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <span>
                    需要勾选 <code className="text-cyan-300">repo</code> 和{' '}
                    <code className="text-cyan-300">workflow</code> 权限
                  </span>
                  <a
                    href={buildGithubPrefilledTokenUrl()}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                  >
                    点此快速生成 GitHub Token
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showGhToken ? 'text' : 'password'}
                      value={ghToken}
                      onChange={(e) => setGhToken(e.target.value)}
                      placeholder="粘贴 GitHub PAT (ghp_...)"
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2.5 pl-3.5 pr-10 font-mono text-sm text-white placeholder:font-sans placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGhToken((v) => !v)}
                      className="absolute inset-y-0 right-3 flex items-center text-slate-400"
                    >
                      {showGhToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={savingGh || !ghToken.trim()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-100 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-white disabled:opacity-40"
                  >
                    {savingGh ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <KeyRound className="h-4 w-4" />
                    )}
                    绑定
                  </button>
                </div>
              </form>
            )}

            {ghMsg && (
              <div
                className={`rounded-xl px-3.5 py-2 text-xs ${
                  ghMsg.type === 'ok'
                    ? 'bg-emerald-500/10 text-emerald-300'
                    : 'bg-rose-500/10 text-rose-300'
                }`}
              >
                {ghMsg.text}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 底部下一步按钮 */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-5">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          <span>无状态架构 · 凭证绝不离开你的浏览器持久化存储</span>
        </div>

        {cfProfiles.length > 0 && (
          <button
            type="button"
            onClick={onContinueNext}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 px-6 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 hover:shadow-cyan-400/35"
          >
            下一步：选择 GitHub 仓库
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </section>
  );
}
