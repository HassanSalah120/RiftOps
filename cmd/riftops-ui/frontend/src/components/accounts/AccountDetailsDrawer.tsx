import { useEffect, useState } from 'react';
import {
  Award,
  Check,
  ChevronDown,
  Copy,
  Edit2,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Star,
  UserCheck,
} from 'lucide-react';
import type { LaunchProfile, ProfileSessionStatus } from '../../api';
import { accountRankLabel, normalizeRegionLabel } from '../../lib/accountRank';
import {
  APEX_TIERS,
  TIER_PALETTES,
  calculateLpProgress,
  getRankData,
  getSessionInfo,
  normalizeTier,
  parseRiotId,
} from '../../lib/accountsFilter';
import { ProfileAvatar } from '../DesignPrimitives';

interface AccountDetailsDrawerProps {
  profile: LaunchProfile | null;
  resolvedDisplayName: string;
  queueMode: 'solo' | 'flex';
  isActive: boolean;
  isConnectedInClient: boolean;
  isSwitching: boolean;
  switchingBusy: boolean;
  savingSession: boolean;
  loading: boolean;
  status?: ProfileSessionStatus;
  copied: boolean;
  onCopyRiotId: () => void;
  onToggleStar: () => void;
  onEdit: () => void;
  onRefresh: () => void;
  onSwitch: () => void;
  onSaveSession: () => void;
  onSaveNotes: (profile: LaunchProfile, notes: string) => Promise<void>;
}

function formatDateLabel(raw?: string): string {
  if (!raw) return 'Not recorded';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AccountDetailsDrawer({
  profile,
  resolvedDisplayName,
  queueMode,
  isActive,
  isConnectedInClient,
  isSwitching,
  switchingBusy,
  savingSession,
  loading,
  status,
  copied,
  onCopyRiotId,
  onToggleStar,
  onEdit,
  onRefresh,
  onSwitch,
  onSaveSession,
  onSaveNotes,
}: AccountDetailsDrawerProps) {
  const [activityOpen, setActivityOpen] = useState(true);
  const [notesOpen, setNotesOpen] = useState(true);
  const [notesDraft, setNotesDraft] = useState(profile?.notes || '');
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => {
    setNotesDraft(profile?.notes || '');
  }, [profile?.id, profile?.notes]);

  if (!profile) {
    return (
      <aside className="ro-inspector-glass p-5 text-xs text-[#9ba6b8]">
        Select an account card to inspect rank, currencies, login status, and notes.
      </aside>
    );
  }

  const rank = getRankData(profile, queueMode);
  const tier = normalizeTier(rank.tier);
  const tierPalette = TIER_PALETTES[tier] || TIER_PALETTES.Unranked;
  const progress = calculateLpProgress(rank);
  const parsed = parseRiotId(resolvedDisplayName, profile.name);
  const sessionInfo = getSessionInfo(status);
  const regionLabel = normalizeRegionLabel(profile.region);
  const secondaryRank = queueMode === 'solo' ? profile.rank?.flex : profile.rank?.solo;
  const secondaryLabel = secondaryRank ? accountRankLabel(secondaryRank) : 'Unranked';
  const rankTitle =
    tier === 'Unranked'
      ? 'Unranked'
      : `${tier}${!APEX_TIERS.has(tier) && rank.division ? ` ${rank.division}` : ''}`;
  const notesDirty = notesDraft.trim() !== (profile.notes || '').trim();

  const handleSaveNotes = async () => {
    if (!notesDirty || savingNotes) return;
    setSavingNotes(true);
    try {
      await onSaveNotes(profile, notesDraft);
    } finally {
      setSavingNotes(false);
    }
  };

  return (
    <aside
      className="account-inspector ro-glass-panel overflow-hidden relative"
      style={{
        borderTopColor: tier !== 'Unranked' ? `${tierPalette.base}66` : undefined,
      }}
    >
      {/* Rank-tinted subtle 2px top-edge accent hairline */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] z-20"
        style={{
          background:
            tier !== 'Unranked'
              ? `linear-gradient(90deg, transparent 5%, ${tierPalette.base}cc 50%, transparent 95%)`
              : 'linear-gradient(90deg, transparent 5%, rgba(6, 182, 212, 0.55) 50%, transparent 95%)',
        }}
      />

      <div className="relative z-10 p-4 space-y-4">
        {/* Inspector Header */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: tier !== 'Unranked' ? tierPalette.base : '#22d3ee' }}>
            Account Details
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleStar}
              aria-label={profile.starred ? `Unstar ${parsed.name}` : `Star ${parsed.name}`}
              aria-pressed={Boolean(profile.starred)}
              title={profile.starred ? 'Unstar' : 'Star'}
              className={`w-7 h-7 rounded-lg ro-subtile grid place-items-center cursor-pointer ${
                profile.starred ? 'text-cyan-300' : 'text-[#94a3b8] hover:text-slate-50'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${profile.starred ? 'fill-current' : ''}`} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onEdit}
              aria-label={`Edit ${parsed.name}`}
              title="Edit account"
              className="w-7 h-7 rounded-lg ro-subtile grid place-items-center text-[#94a3b8] hover:text-slate-50 cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-busy={loading}
              aria-label="Refresh saved profiles"
              title="Refresh profiles"
              className="w-7 h-7 rounded-lg ro-subtile grid place-items-center text-[#94a3b8] hover:text-slate-50 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Identity Row */}
        <div className="flex items-center gap-3 pb-3 border-b border-white/[0.07]">
          <div className="shrink-0">
            {profile.rank?.profileIconId ? (
              <ProfileAvatar
                iconId={profile.rank.profileIconId}
                size={50}
                className="w-12 h-12 rounded-full border border-cyan-400/35 object-cover bg-[#0b0d18]"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-[#0b0d18] border border-cyan-400/35 grid place-items-center font-bold text-cyan-300">
                {parsed.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <strong className="font-bold text-sm text-slate-50 truncate">{parsed.name}</strong>
              {parsed.tag && <span className="text-xs text-[#94a3b8] shrink-0">{parsed.tag}</span>}
              <button
                type="button"
                onClick={onCopyRiotId}
                aria-label={`Copy Riot ID ${parsed.name}${parsed.tag || ''}`}
                title="Copy Riot ID"
                className="text-[#64748b] hover:text-cyan-300 cursor-pointer shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="flex items-center gap-1.5 mt-1 text-[11px] flex-wrap">
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-bold">
                {regionLabel}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded font-semibold ${
                  sessionInfo.type === 'success'
                    ? 'bg-emerald-500/12 text-emerald-300'
                    : 'bg-white/[0.06] text-[#94a3b8]'
                }`}
              >
                {sessionInfo.label}
              </span>
              {profile.honor && (
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <Award className="w-3 h-3 text-cyan-300" />
                  Honor {profile.honor.honorLevel}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Ranked Summary Slab */}
        <div className="ro-subtile rounded-xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#94a3b8]">
                {queueMode === 'solo' ? 'Ranked Solo / Duo' : 'Ranked Flex 5v5'}
              </div>
              <div
                className="text-lg font-semibold tracking-tight mt-0.5"
                style={{ color: tierPalette.base }}
              >
                {rankTitle}
              </div>
              <div className="text-xs text-slate-300 tabular-nums">
                {tier === 'Unranked' ? 'No placement rank recorded' : `${(rank.leaguePoints || 0).toLocaleString()} LP`}
                {secondaryLabel && secondaryLabel !== 'Unranked'
                  ? ` · ${queueMode === 'solo' ? 'Flex' : 'Solo'}: ${secondaryLabel}`
                  : ''}
              </div>
            </div>
            <img
              src={`/league/ranks/${tier.toLowerCase()}.png`}
              alt={tier}
              className="w-12 h-12 object-contain shrink-0"
              onError={(e) => {
                e.currentTarget.src = '/league/ranks/unranked.png';
              }}
            />
          </div>

          {tier !== 'Unranked' && (
            <div
              className="h-1.5 rounded-full bg-white/10 overflow-hidden"
              role="progressbar"
              aria-label="Ranked LP progress"
              aria-valuenow={Math.round(progress * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.round(progress * 100)}%`,
                  background: `linear-gradient(90deg, ${tierPalette.dark}, ${tierPalette.base})`,
                }}
              />
            </div>
          )}
        </div>

        {/* Primary CTA Row */}
        <div className="flex items-center gap-2">
          {isActive ? (
            <button
              type="button"
              disabled
              className="ro-btn-ghost flex-1 h-9 text-xs text-cyan-300 cursor-default"
            >
              <UserCheck className="w-4 h-4" />
              <span>{isConnectedInClient ? 'Running in Client' : 'Active in RiftOps'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSwitch}
              disabled={switchingBusy}
              className="ro-btn-primary flex-1 h-9 text-xs cursor-pointer"
            >
              {isSwitching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{isSwitching ? 'Switching Account…' : 'Play / Switch Account'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSaveSession}
            disabled={savingSession}
            title={status?.saved ? 'Refresh saved Riot Client session' : 'Save current Riot Client login'}
            className="ro-btn-ghost h-9 px-3 text-xs text-cyan-300 cursor-pointer"
          >
            {savingSession ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          </button>
        </div>

        {/* Currencies Grid (hairline rows — no nested box fatigue) */}
        {profile.currencies && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
              Currencies
            </div>
            <div className="grid grid-cols-2 gap-x-4 text-xs tabular-nums border-t border-white/[0.06]">
              <div className="border-b border-white/[0.06] py-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-cyan-300 font-semibold">
                  <img src="/league/blue-essence.svg" alt="BE" className="w-3.5 h-3.5 object-contain" />
                  BE
                </span>
                <span className="font-bold text-slate-50">{profile.currencies.blueEssence.toLocaleString()}</span>
              </div>
              <div className="border-b border-white/[0.06] py-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-200 font-semibold">
                  <img src="/league/riot-points.svg" alt="RP" className="w-3.5 h-3.5 object-contain" />
                  RP
                </span>
                <span className="font-bold text-slate-50">{profile.currencies.rp.toLocaleString()}</span>
              </div>
              <div className="border-b border-white/[0.06] py-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-300 font-semibold">
                  <img src="/league/orange-essence.png" alt="OE" className="w-3.5 h-3.5 object-contain" />
                  OE
                </span>
                <span className="font-bold text-slate-50">{profile.currencies.orangeEssence.toLocaleString()}</span>
              </div>
              <div className="border-b border-white/[0.06] py-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-cyan-300 font-semibold">
                  <img src="/league/mythic-essence.svg" alt="ME" className="w-3.5 h-3.5 object-contain" />
                  ME
                </span>
                <span className="font-bold text-slate-50">{profile.currencies.mythicEssence.toLocaleString()}</span>
              </div>
            </div>
          </div>
        )}

        {/* Expandable Activity Section */}
        <div className="pt-2 border-t border-white/[0.07]">
          <button
            type="button"
            aria-expanded={activityOpen}
            onClick={() => setActivityOpen((open) => !open)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-slate-50 cursor-pointer"
          >
            <span>Activity &amp; Session</span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${activityOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {activityOpen && (
            <div className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Session captured</span>
                <span className="text-slate-50">{formatDateLabel(status?.capturedAt)}</span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Rank synced</span>
                <span className="text-slate-50">{formatDateLabel(profile.rank?.updatedAt)}</span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Default launch mode</span>
                <span className="text-cyan-300 uppercase">{profile.status || 'offline'}</span>
              </div>
            </div>
          )}
        </div>

        {/* Expandable Notes & Tags Section */}
        <div className="pt-2 border-t border-white/[0.07]">
          <button
            type="button"
            aria-expanded={notesOpen}
            onClick={() => setNotesOpen((open) => !open)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-slate-50 cursor-pointer"
          >
            <span>Notes &amp; Tags</span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${notesOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {notesOpen && (
            <div className="mt-2.5 space-y-2 text-xs">
              {profile.accountLabel && (
                <div className="inline-flex items-center px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-200 font-semibold">
                  {profile.accountLabel}
                </div>
              )}
              <textarea
                rows={3}
                maxLength={500}
                aria-label={`Personal notes for ${parsed.name}`}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Add personal notes for this account (e.g. duo partner, lane focus)..."
                className="w-full rounded-xl bg-white/[0.04] border border-white/[0.09] focus:border-cyan-400/55 px-3 py-2 text-xs text-slate-50 placeholder-[#798499] outline-none resize-none"
              />
              {notesDirty && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleSaveNotes()}
                    disabled={savingNotes}
                    aria-busy={savingNotes}
                    className="ro-btn-primary h-7 px-3 text-xs cursor-pointer"
                  >
                    {savingNotes ? 'Saving…' : 'Save Notes'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
