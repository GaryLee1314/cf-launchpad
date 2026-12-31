/**
 * 第 1 步：连接 Cloudflare 与可选 GitHub 账号（深茄紫精装专著风）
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
import { useI18n } from '../i18n/index.tsx';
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
  const { t } = useI18n();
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
          workersSubdomain: acc.workersSubdomain,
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
        text: t('profiles.connectedMsg', {
          accounts: res.accounts.length,
          zones: res.zones.length,
        }),
      });
      onSyncState();
      if (firstSavedId) onSelectCfProfile(firstSavedId);
    } catch (err) {
      setCfMsg({ type: 'err', text: err instanceof Error ? err.message : t('profiles.verifyFailed') });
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
      setGhMsg({
        type: 'ok',
        text: t('profiles.ghConnectedMsg', { username: res.user.username }),
      });
      onSyncState();
    } catch (err) {
      setGhMsg({
        type: 'err',
        text: err instanceof Error ? err.message : t('profiles.ghVerifyFailed'),
      });
    } finally {
      setSavingGh(false);
    }
  };

  const handleDeleteGh = () => {
    removeGithubProfileLocal();
    onSyncState();
  };

  return (
    <section className="monograph-card rounded p-6 sm:p-8 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#3B2B42]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-[#2A1D2F] border border-[#3B2B42] text-[#E5A93C]">
            <Cloud className="h-5 w-5" />
          </div>
          <div>
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#E5A93C]">
              {t('profiles.stepTag')}
            </span>
            <h2 className="font-display text-xl font-bold text-[#F4EFE6]">
              {t('profiles.title')}
            </h2>
          </div>
        </div>

        <a
          href={buildCloudflarePrefilledTokenUrl()}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center gap-2 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-4 py-2 font-mono text-xs font-medium text-[#E5A93C]"
        >
          {t('profiles.createTokenBtn')}
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {/* 已连接的账号列表 */}
      {cfProfiles.length > 0 && (
        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider text-[#9F8EA8]">
              {t('profiles.selectAccount')}
            </span>
            <button
              type="button"
              onClick={() => setShowAddCfForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-2.5 py-1 font-mono text-xs text-[#D8ACEE] hover:text-[#E5A93C]"
            >
              <Plus className="h-3.5 w-3.5" />
              {showAddCfForm ? t('profiles.hideAddForm') : t('profiles.addOtherAccount')}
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
                  className={`rounded border p-4 transition ${
                    active
                      ? 'border-[#E5A93C] bg-[#2A1D2F]'
                      : 'border-[#3B2B42] bg-[#130E16] hover:border-[#E5A93C] hover:bg-[#261B2B]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-[#E5A93C]' : 'text-[#9F8EA8]'
                        }`}
                      />
                      <span className="font-display text-sm font-semibold text-[#F4EFE6]">
                        {p.alias}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCf(p.id);
                      }}
                      title={t('profiles.removeAccountTitle')}
                      className="rounded border border-transparent hover:border-[#E5A93C] p-1.5 text-[#9F8EA8] hover:bg-[#2A1D2F] hover:text-[#F4EFE6]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-1.5 pl-6 font-mono text-xs text-[#CFC4D6]">
                    {p.accountName} · <span className="text-[#9F8EA8]">{maskTokenDisplay(p.token)}</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-6">
                    <Globe className="h-3.5 w-3.5 text-[#D8ACEE]" />
                    {p.zones.length > 0 ? (
                      p.zones.slice(0, 3).map((z) => (
                        <span
                          key={z.id}
                          className="rounded-sm border border-[#3B2B42] bg-[#211725] px-2 py-0.5 font-mono text-[11px] text-[#CFC4D6]"
                        >
                          {z.name}
                        </span>
                      ))
                    ) : (
                      <span className="font-mono text-[11px] text-[#9F8EA8]">
                        {t('profiles.defaultDomainHint')}
                      </span>
                    )}
                    {p.zones.length > 3 && (
                      <span className="font-mono text-[11px] text-[#9F8EA8]">
                        +{p.zones.length - 3}
                      </span>
                    )}
                    {p.capabilities && !p.capabilities.workers && (
                      <span className="rounded-sm border border-[#E5A93C]/40 bg-[#211725] px-1.5 py-0.5 font-mono text-[10px] text-[#E5A93C]">
                        {t('profiles.missingWorkersScope')}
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
          className="mt-6 space-y-4 rounded border border-[#3B2B42] bg-[#130E16] p-5"
        >
          <div>
            <label className="mb-2 block font-mono text-xs font-medium text-[#CFC4D6]">
              {t('profiles.tokenLabel')}
            </label>
            <div className="relative">
              <input
                type={showCfToken ? 'text' : 'password'}
                value={cfToken}
                onChange={(e) => setCfToken(e.target.value)}
                placeholder={t('profiles.tokenPlaceholder')}
                className="w-full rounded border border-[#3B2B42] bg-[#211725] py-2.5 pl-3.5 pr-11 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCfToken((v) => !v)}
                className="absolute inset-y-0 right-3 flex items-center text-[#9F8EA8] hover:text-[#E5A93C]"
              >
                {showCfToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1.5 block font-mono text-xs text-[#9F8EA8]">
                {t('profiles.aliasLabel')}
              </label>
              <input
                type="text"
                value={cfAlias}
                onChange={(e) => setCfAlias(e.target.value)}
                placeholder={t('profiles.aliasPlaceholder')}
                className="w-full rounded border border-[#3B2B42] bg-[#211725] px-3.5 py-2.5 text-sm text-[#F4EFE6] placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingCf || !cfToken.trim()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-6 py-2.5 font-mono text-xs font-medium text-[#F4EFE6] disabled:opacity-40"
            >
              {savingCf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              {t('profiles.verifyAndConnect')}
            </button>
          </div>
        </form>
      )}

      {cfMsg && (
        <div
          className={`mt-4 rounded border px-4 py-3 font-mono text-xs ${
            cfMsg.type === 'ok'
              ? 'border-[#894CAA] bg-[#130E16] text-[#E2BDF4]'
              : 'border-rose-500/50 bg-rose-950/30 text-rose-200'
          }`}
        >
          {cfMsg.text}
        </div>
      )}

      {/* 可选：同时连接 GitHub 账号 */}
      <div className="mt-6 rounded border border-[#3B2B42] bg-[#130E16]">
        <button
          type="button"
          onClick={() => setShowGhPanel((v) => !v)}
          className="flex w-full items-center justify-between rounded px-4 py-3.5 text-left hover:bg-[#2A1D2F]"
        >
          <div className="flex items-center gap-3">
            <Github className="h-5 w-5 text-[#CFC4D6]" />
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[#F4EFE6]">
                <span>{t('profiles.ghOptionalTitle')}</span>
                {githubProfile && (
                  <span className="rounded-sm bg-[#894CAA] px-2 py-0.5 font-mono text-[11px] text-[#F4EFE6]">
                    @{githubProfile.username}
                  </span>
                )}
              </div>
              <div className="text-xs text-[#9F8EA8]">
                {t('profiles.ghOptionalDesc')}
              </div>
            </div>
          </div>
          {showGhPanel ? (
            <ChevronDown className="h-4 w-4 text-[#9F8EA8]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[#9F8EA8]" />
          )}
        </button>

        {showGhPanel && (
          <div className="space-y-4 border-t border-[#3B2B42] p-4">
            {githubProfile ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#3B2B42] bg-[#211725] p-3.5">
                <div className="flex items-center gap-3">
                  {githubProfile.avatarUrl && (
                    <img
                      src={githubProfile.avatarUrl}
                      alt={githubProfile.username}
                      className="h-9 w-9 rounded border border-[#3B2B42] object-cover"
                    />
                  )}
                  <div>
                    <div className="font-display text-sm font-semibold text-[#F4EFE6]">
                      @{githubProfile.username}
                    </div>
                    <div className="font-mono text-xs text-[#9F8EA8]">
                      {maskTokenDisplay(githubProfile.token)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteGh}
                  className="rounded border border-[#3B2B42] hover:border-[#E5A93C] bg-[#130E16] hover:bg-[#2A1D2F] px-3.5 py-1.5 font-mono text-xs text-[#CFC4D6] hover:text-[#E5A93C]"
                >
                  {t('profiles.disconnect')}
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSaveGh(e)} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9F8EA8]">
                  <span>
                    {t('profiles.ghScopesPrefix')}{' '}
                    <code className="text-[#D8ACEE]">repo</code>{' '}
                    {t('profiles.ghScopesAnd')}{' '}
                    <code className="text-[#D8ACEE]">workflow</code>{' '}
                    {t('profiles.ghScopesSuffix')}
                  </span>
                  <a
                    href={buildGithubPrefilledTokenUrl()}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[#E5A93C] hover:underline"
                  >
                    {t('profiles.ghGenerateToken')}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showGhToken ? 'text' : 'password'}
                      value={ghToken}
                      onChange={(e) => setGhToken(e.target.value)}
                      placeholder={t('profiles.ghTokenPlaceholder')}
                      className="w-full rounded border border-[#3B2B42] bg-[#211725] py-2.5 pl-3.5 pr-10 font-mono text-sm text-[#F4EFE6] placeholder:font-sans placeholder:text-[#9F8EA8] focus:border-[#E5A93C] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGhToken((v) => !v)}
                      className="absolute inset-y-0 right-3 flex items-center text-[#9F8EA8] hover:text-[#E5A93C]"
                    >
                      {showGhToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={savingGh || !ghToken.trim()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-4 py-2.5 font-mono text-xs font-medium text-[#F4EFE6] disabled:opacity-40"
                  >
                    {savingGh ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <KeyRound className="h-4 w-4" />
                    )}
                    {t('profiles.bindBtn')}
                  </button>
                </div>
              </form>
            )}

            {ghMsg && (
              <div
                className={`rounded border px-3.5 py-2 font-mono text-xs ${
                  ghMsg.type === 'ok'
                    ? 'border-[#894CAA] bg-[#211725] text-[#E2BDF4]'
                    : 'border-rose-500/50 bg-rose-950/30 text-rose-200'
                }`}
              >
                {ghMsg.text}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 底部下一步按钮 */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[#3B2B42] pt-5">
        <div className="flex items-center gap-2 font-mono text-xs text-[#9F8EA8]">
          <ShieldCheck className="h-4 w-4 text-[#E5A93C]" />
          <span>{t('profiles.statelessNote')}</span>
        </div>

        {cfProfiles.length > 0 && (
          <button
            type="button"
            onClick={onContinueNext}
            className="inline-flex items-center gap-2 rounded bg-[#894CAA] hover:bg-[#9658B8] border border-[#894CAA] hover:border-[#E5A93C] px-6 py-2.5 font-mono text-xs font-medium text-[#F4EFE6]"
          >
            {t('profiles.nextStepBtn')}
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </section>
  );
}
