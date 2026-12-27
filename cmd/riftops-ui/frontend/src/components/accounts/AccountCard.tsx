import {
  AlertTriangle,
  Check,
  Copy,
  Edit2,
  Loader2,
  MoreVertical,
  Play,
  ShieldCheck,
  Star,
  Trash2,
  UserCheck,
  Zap,
} from 'lucide-react';
import type { LaunchProfile, ProfileSessionStatus } from '../../api';
import { accountRankLabel, normalizeRegionLabel } from '../../lib/accountRank';
import {
  APEX_TIERS,
  TIER_PALETTES,
  getRankData,
  getSessionInfo,
  normalizeTier,
  parseRiotId,
} from '../../lib/accountsFilter';
import { ProfileAvatar } from '../DesignPrimitives';

interface AccountCardProps {
  profile: LaunchProfile;
  resolvedDisplayName: string;
  queueMode: 'solo' | 'flex';
  viewMode: 'grid' | 'list';
  isActive: boolean;
  isSelected: boolean;
  isConnectedInClient: boolean;
  isSwitching: boolean;
  switchingBusy: boolean;
  savingSession: boolean;
  status?: ProfileSessionStatus;
  copiedId: string | null;
  menuOpen: boolean;
  onSelect: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onToggleStar: () => void;
  onCopyRiotId: (fullName: string) => void;
  onEdit: () => void;
  onSwitch: () => void;
  onSaveSession: () => void;
  onDelete: () => void;
}

function formatSavedTime(status?: ProfileSessionStatus): string {
  const raw = status?.capturedAt;
  if (!raw) return 'Ready to configure';
  const ts = new Date(raw).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return 'Session saved';
  const diffDays = Math.floor((Date.now() - ts) / 86_400_000);
  if (diffDays <= 0) return 'Saved today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays < 30) return `${diffDays} days ago`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function AccountCard({
  profile,
  resolvedDisplayName,
  queueMode,
  viewMode,
  isActive,
  isSelected,
  isConnectedInClient,
  isSwitching,
  switchingBusy,
  savingSession,
  status,
  copiedId,
  menuOpen,
  onSelect,
  onToggleMenu,
  onCloseMenu,
  onToggleStar,
  onCopyRiotId,
  onEdit,
  onSwitch,
  onSaveSession,
  onDelete,
}: AccountCardProps) {
  const rank = getRankData(profile, queueMode);
  const tier = normalizeTier(rank.tier);
  const tierPalette = TIER_PALETTES[tier] || TIER_PALETTES.Unranked;
  const parsed = parseRiotId(resolvedDisplayName, profile.name);
  const sessionInfo = getSessionInfo(status);
  const secondaryRank = queueMode === 'solo' ? profile.rank?.flex : profile.rank?.solo;
  const secondaryLabel = secondaryRank ? accountRankLabel(secondaryRank) : null;
  const regionLabel = normalizeRegionLabel(profile.region);

  const rankText =
    tier === 'Unranked'
      ? 'Unranked'
      : `${tier}${!APEX_TIERS.has(tier) && rank.division ? ` ${rank.division}` : ''}`;
  const lpText = tier === 'Unranked' ? '' : `${(rank.leaguePoints || 0).toLocaleString()} LP`;

  if (viewMode === 'list') {
    return (
      <article
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onSelect();
          }
        }}
        tabIndex={0}
        aria-selected={isSelected}
        aria-label={`${parsed.name} account card, ${rankText}`}
        className={`account-card ro-card ${isSelected ? 'is-selected' : ''} px-4 py-3 flex items-center justify-between gap-4 cursor-pointer`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="relative shrink-0">
            {profile.rank?.profileIconId != null ? (
              <ProfileAvatar
                iconId={profile.rank.profileIconId}
                size={38}
                className="w-[38px] h-[38px] rounded-full object-cover bg-white/[0.06]"
              />
            ) : (
              <div className="w-[38px] h-[38px] rounded-full bg-white/[0.06] grid place-items-center text-xs font-bold text-cyan-200">
                {parsed.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <strong className="text-sm font-bold text-slate-50 truncate">{parsed.name}</strong>
              {parsed.tag && <span className="text-xs text-[#9ba6b8] shrink-0">{parsed.tag}</span>}
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white/[0.06] text-cyan-300 shrink-0">
                {regionLabel}
              </span>
              {isConnectedInClient ? (
                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 shrink-0">
                  In Client
                </span>
              ) : isActive ? (
                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-cyan-500/18 text-cyan-200 shrink-0">
                  Active
                </span>
              ) : null}
            </div>
            <div className="text-[11px] text-[#9ba6b8] truncate mt-0.5">
              {profile.accountLabel || profile.notes || sessionInfo.label}
            </div>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2.5 shrink-0 min-w-[140px]">
          <img
            src={`/league/ranks/${tier.toLowerCase()}.png`}
            alt={tier}
            className="w-7 h-7 object-contain"
            onError={(e) => {
              e.currentTarget.src = '/league/ranks/unranked.png';
            }}
          />
          <div>
            <div className="text-xs font-bold" style={{ color: tierPalette.base }}>
              {rankText}
            </div>
            {lpText && <div className="text-[11px] text-[#9ba6b8] tabular-nums">{lpText}</div>}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={onToggleStar}
            aria-label={profile.starred ? `Unstar ${parsed.name}` : `Star ${parsed.name}`}
            aria-pressed={Boolean(profile.starred)}
            title={profile.starred ? 'Remove star' : 'Star account'}
            className={`w-7 h-7 rounded-lg ro-subtile grid place-items-center cursor-pointer ${
              profile.starred ? 'text-cyan-200' : 'text-[#798499] hover:text-slate-50'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${profile.starred ? 'fill-current' : ''}`} aria-hidden="true" />
          </button>

          {isActive ? (
            <button
              type="button"
              onClick={onSaveSession}
              disabled={savingSession}
              aria-busy={savingSession}
              className="ro-btn-ghost h-7 px-3 text-xs text-cyan-300 cursor-pointer"
              title="Update saved Riot Client login"
            >
              {savingSession ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{savingSession ? 'Saving…' : 'Save login'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSwitch}
              disabled={switchingBusy}
              aria-busy={isSwitching}
              className="ro-btn-primary h-7 px-3 text-xs cursor-pointer"
            >
              {isSwitching ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Play className="w-3 h-3 fill-current" aria-hidden="true" />}
              <span>{isSwitching ? 'Switching…' : 'Play'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${parsed.name}`}
            title="Edit account"
            className="w-7 h-7 rounded-lg ro-subtile grid place-items-center text-[#9ba6b8] hover:text-slate-50 cursor-pointer"
          >
            <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </article>
    );
  }

  return (
    <article
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onSelect();
        }
      }}
      tabIndex={0}
      aria-selected={isSelected}
      aria-label={`${parsed.name} account card, ${rankText}`}
      className={`account-card ro-card ${isSelected ? 'is-selected' : ''} flex flex-col cursor-pointer relative`}
    >
      {/* Rank-tinted subtle top sheen & 2px top-edge hairline */}
      <div
        className="pointer-events-none absolute inset-0 rounded-[inherit] z-0"
        style={{
          background:
            tier !== 'Unranked'
              ? `radial-gradient(280px circle at 16% 0%, ${tierPalette.base}1f 0%, transparent 65%)`
              : undefined,
        }}
      />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] z-20"
        style={{
          background:
            tier !== 'Unranked'
              ? `linear-gradient(90deg, transparent 5%, ${tierPalette.base}cc 50%, transparent 95%)`
              : 'linear-gradient(90deg, transparent 5%, var(--ro-accent-border) 50%, transparent 95%)',
        }}
      />

      {/* Top Identity Strip */}
      <div className="relative z-10 p-4 pb-2 flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            {profile.rank?.profileIconId != null ? (
              <ProfileAvatar
                iconId={profile.rank.profileIconId}
                size={44}
                className="w-12 h-12 rounded-full border border-cyan-400/40 object-cover bg-white/[0.06]"
              />
            ) : (
              <div className="w-12 h-12 rounded-full border border-cyan-400/40 bg-white/[0.06] grid place-items-center font-bold text-sm text-cyan-200">
                {parsed.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <strong className="font-bold text-base text-slate-50 truncate" title={resolvedDisplayName}>
                {parsed.name || resolvedDisplayName}
              </strong>
              {isConnectedInClient ? (
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/18 text-emerald-300 shrink-0"
                  title="Currently running in League Client"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.75)]" />
                  In Client
                </span>
              ) : isActive ? (
                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300 shrink-0">
                  Active
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2 mt-1 text-[11px] flex-wrap">
              <span className="font-bold text-cyan-300">{regionLabel}</span>
              <span className="text-white/25">•</span>
              <span
                title={sessionInfo.tip}
                className={`inline-flex items-center gap-1 font-semibold ${
                  sessionInfo.type === 'success'
                    ? 'text-emerald-300'
                    : sessionInfo.type === 'warn'
                      ? 'text-cyan-300'
                      : sessionInfo.type === 'danger'
                        ? 'text-rose-300'
                        : 'text-slate-400'
                }`}
              >
                {sessionInfo.type === 'success' && <ShieldCheck className="w-3 h-3" />}
                {sessionInfo.type === 'warn' && <AlertTriangle className="w-3 h-3" />}
                <span>{sessionInfo.label}</span>
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar();
          }}
          aria-pressed={Boolean(profile.starred)}
          title={profile.starred ? 'Unstar profile' : 'Star profile'}
          className={`p-1 rounded-lg transition cursor-pointer shrink-0 ${
            profile.starred ? 'text-cyan-300' : 'text-white/25 hover:text-cyan-300'
          }`}
        >
          <Star className={`w-4 h-4 ${profile.starred ? 'fill-current' : ''}`} />
        </button>
      </div>

      {/* Rank Body */}
      <div className="relative z-10 px-4 py-3 flex items-center gap-3.5">
        <div className="w-14 h-14 grid place-items-center shrink-0">
          <img
            src={`/league/ranks/${tier.toLowerCase()}.png`}
            alt={tier}
            className="w-14 h-14 object-contain"
            onError={(e) => {
              e.currentTarget.src = '/league/ranks/unranked.png';
            }}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#9ba6b8]">
            {queueMode === 'solo' ? 'Solo / Duo' : 'Flex 5v5'}
          </div>
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-sm font-bold truncate" style={{ color: tierPalette.base }}>
              {rankText}
            </span>
            {lpText && <span className="text-xs font-semibold text-slate-50 tabular-nums shrink-0">{lpText}</span>}
          </div>
          <div className="text-[11px] text-[#9ba6b8] truncate mt-0.5">
            {secondaryLabel && secondaryLabel !== 'Unranked'
              ? `${queueMode === 'solo' ? 'Flex' : 'Solo'}: ${secondaryLabel}`
              : profile.accountLabel || (parsed.tag ? `${parsed.name}${parsed.tag}` : 'Click to inspect details')}
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div
        className="relative z-10 mt-auto px-4 pb-3.5 pt-2.5 flex items-center justify-between gap-2 text-xs border-t border-white/[0.06]"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-[11px] text-slate-400 truncate">{formatSavedTime(status)}</span>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${parsed.name}`}
            title="Edit account details"
            className="w-7 h-7 rounded-lg ro-subtile grid place-items-center text-[#9ba6b8] hover:text-slate-50 cursor-pointer"
          >
            <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <div className="relative account-card__menu-wrap">
            <button
              type="button"
              onClick={onToggleMenu}
              aria-label={`More actions for ${parsed.name}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="More actions"
              className="w-7 h-7 rounded-lg ro-subtile grid place-items-center text-[#9ba6b8] hover:text-slate-50 cursor-pointer"
            >
              <MoreVertical className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            {menuOpen && (
              <div role="menu" className="absolute right-0 bottom-9 w-44 rounded-xl ro-inspector-glass p-1 z-30 flex flex-col gap-0.5 text-xs">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMenu();
                    onCopyRiotId(resolvedDisplayName);
                  }}
                  className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-[#cbd5e1] hover:text-slate-50 hover:bg-white/[0.06] text-left cursor-pointer"
                >
                  {copiedId === profile.id ? <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                  <span>Copy Riot ID</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMenu();
                    onSaveSession();
                  }}
                  disabled={savingSession}
                  className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-cyan-300 hover:bg-cyan-500/12 text-left cursor-pointer disabled:opacity-50"
                >
                  {savingSession ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}
                  <span>{status?.saved ? 'Update Saved Login' : 'Save Current Login'}</span>
                </button>
                {!isActive && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={switchingBusy}
                    onClick={() => {
                      onCloseMenu();
                      onSwitch();
                    }}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-cyan-200 hover:bg-cyan-500/12 text-left cursor-pointer disabled:opacity-50"
                  >
                    <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Switch Account</span>
                  </button>
                )}
                <div className="h-px bg-white/[0.07] my-0.5" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={switchingBusy}
                  onClick={() => {
                    onCloseMenu();
                    onDelete();
                  }}
                  className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-rose-400 hover:bg-rose-500/12 text-left cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Delete Profile</span>
                </button>
              </div>
            )}
          </div>

          {isActive ? (
            <button
              type="button"
              onClick={onSaveSession}
              disabled={savingSession}
              title={status?.saved ? 'Update saved login session' : 'Save current Riot login'}
              className="ro-btn-ghost h-7 px-3 text-xs text-cyan-300 cursor-pointer"
            >
              {savingSession ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
              <span>{savingSession ? 'Saving…' : 'Save login'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSwitch}
              disabled={switchingBusy}
              title={status?.saved ? 'Switch with saved session' : 'Switch & open sign-in'}
              className="ro-btn-primary h-7 px-3 text-xs cursor-pointer"
            >
              {isSwitching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3 fill-current" />}
              <span>{isSwitching ? 'Switching…' : 'Play'}</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
