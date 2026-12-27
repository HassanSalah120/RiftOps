import { Check, Star } from 'lucide-react';
import { ProfileAvatar, SafeImage } from '../DesignPrimitives';
import LeagueGameIcon from './LeagueGameIcon';
import { championIconSources, championName, type ChampionCatalog } from '../../lib/leagueCatalog';
import {
  activityDurationLabel,
  friendInitials,
  friendName,
  isFriendInGame,
  isFriendOnline,
  splitFriendName,
  statusLabel,
  statusTone,
  type Friend,
  type FriendViewMode,
} from '../../lib/socialFriends';

interface FriendCardProps {
  friend: Friend;
  viewMode: FriendViewMode;
  streamerMode: boolean;
  isSelected: boolean;
  isInspected: boolean;
  isFavorite: boolean;
  inLobby: boolean;
  folderName?: string;
  masteryScore?: number;
  champions?: ChampionCatalog;
  isMuted: boolean;
  busy: boolean;
  now: number;
  onInspect: () => void;
  onToggleSelect: () => void;
  onToggleFavorite: () => void;
  onInvite: () => void;
}

export default function FriendCard({
  friend,
  viewMode,
  streamerMode,
  isSelected,
  isInspected,
  isFavorite,
  inLobby,
  folderName,
  masteryScore,
  champions,
  isMuted,
  busy,
  now,
  onInspect,
  onToggleSelect,
  onToggleFavorite,
  onInvite,
}: FriendCardProps) {
  const fullName = friendName(friend, streamerMode);
  const { base, tag } = splitFriendName(fullName);
  const initials = friendInitials(fullName);
  const online = isFriendOnline(friend);
  const inGame = isFriendInGame(friend);
  const toneClass = inGame ? 'is-ingame' : statusTone(friend.availability);
  const elapsed = activityDurationLabel(friend, now);
  const canInvite = Boolean(friend.summonerId || friend.id);
  const playingChampName = friend.championId && champions ? championName(friend.championId, champions) : '';
  const playingChampIcons = friend.championId && champions ? championIconSources(friend.championId, champions) : [];
  const rankedLabel = friend.rankedTier
    ? `${friend.rankedTier.charAt(0) + friend.rankedTier.slice(1).toLowerCase()}${friend.rankedDivision ? ` ${friend.rankedDivision}` : ''}`
    : '';

  const primaryMeta = inGame
    ? [playingChampName ? `Playing ${playingChampName}` : '', friend.queueLabel || friend.mode || 'In Game', elapsed]
        .filter(Boolean)
        .join(' · ')
    : friend.statusMessage || friend.note || (online ? statusLabel(friend.availability) : 'Offline');

  const avatar = (
    <div className="ro-friend-card__avatar">
      <ProfileAvatar
        iconId={friend.profileIconId}
        alt=""
        size={viewMode === 'list' ? 36 : 42}
        className="ro-friend-card__avatar-img"
        fallback={<span className="ro-friend-card__monogram" aria-hidden="true">{initials}</span>}
      />
      <span className={`ro-friend-card__dot ${toneClass}`} title={statusLabel(friend.availability)} />
    </div>
  );

  const selectButton = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggleSelect();
      }}
      aria-label={`${isSelected ? 'Deselect' : 'Select'} ${fullName}`}
      aria-pressed={isSelected}
      title={isSelected ? 'Deselect' : 'Select for batch actions'}
      className={`ro-hex-check ${isSelected ? 'is-checked' : ''}`}
    >
      <Check className="w-3 h-3 stroke-[2.8]" aria-hidden="true" />
    </button>
  );

  const actionControls = (
    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={onToggleFavorite}
        aria-label={`${isFavorite ? 'Remove' : 'Add'} ${fullName} ${isFavorite ? 'from' : 'to'} favorites`}
        aria-pressed={isFavorite}
        title={isFavorite ? 'Remove favorite' : 'Favorite friend'}
        className={`ro-hex-icon-btn ${isFavorite ? 'is-active' : ''}`}
      >
        <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} aria-hidden="true" />
      </button>

      {canInvite && (
        <button
          type="button"
          disabled={busy}
          onClick={onInvite}
          aria-label={`Invite ${fullName} to lobby`}
          title={`Invite ${fullName}`}
          className="ro-hex-btn ro-hex-btn--sm"
        >
          <LeagueGameIcon kind="invite" size={14} tone="gold" />
          <span className="hidden sm:inline">Invite</span>
        </button>
      )}
    </div>
  );

  if (viewMode === 'list') {
    return (
      <article
        onClick={onInspect}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onInspect();
          }
        }}
        tabIndex={0}
        aria-selected={isInspected}
        aria-label={`${fullName}, ${statusLabel(friend.availability)}`}
        className={`ro-friend-card ro-friend-card--list ${isSelected ? 'is-selected' : ''} ${isInspected ? 'is-inspected' : ''}`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {selectButton}
          {avatar}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <strong className="text-[13px] font-bold text-slate-50 truncate">{base}</strong>
              {tag && <span className="text-[11px] text-[#798499] shrink-0">{tag}</span>}
              {inLobby && <span className="ro-friend-card__badge is-live">In Lobby</span>}
              {friend.isPremade && (
                <span className="ro-friend-card__badge is-gold">
                  Party{friend.partySize && friend.partySize > 1 ? ` · ${friend.partySize}` : ''}
                </span>
              )}
              {isMuted && <span className="ro-friend-card__badge">Muted</span>}
            </div>
            <p className="text-[11.5px] text-[#9ba6b8] truncate mt-0.5">
              {primaryMeta}
              {folderName ? ` · ${folderName}` : ''}
              {masteryScore !== undefined ? ` · Mastery ${masteryScore.toLocaleString()}` : ''}
            </p>
          </div>
        </div>
        {actionControls}
      </article>
    );
  }

  const hasBadgeRow = Boolean(inLobby || friend.isPremade || rankedLabel || (inGame && friend.championId) || folderName || masteryScore !== undefined || isMuted);

  return (
    <article
      onClick={onInspect}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onInspect();
        }
      }}
      tabIndex={0}
      aria-selected={isInspected}
      aria-label={`${fullName}, ${statusLabel(friend.availability)}`}
      className={`ro-friend-card ${isSelected ? 'is-selected' : ''} ${isInspected ? 'is-inspected' : ''} ${inGame ? 'bg-gradient-to-r from-emerald-500/[0.08] to-transparent shadow-[inset_2px_0_0_#10b981]' : ''}`}
    >
      <div className="flex items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {avatar}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <strong className="text-[13.5px] font-bold text-slate-50 truncate">{base}</strong>
              {tag && <span className="text-[11px] text-[#798499] shrink-0">{tag}</span>}
            </div>
            <div className="text-[11.5px] text-[#9ba6b8] truncate mt-0.5 flex items-center gap-1.5">
              {inGame && playingChampIcons[0] && (
                <SafeImage
                  src={playingChampIcons[0]}
                  alt=""
                  width={16}
                  height={16}
                  loading="lazy"
                  className="w-4 h-4 rounded object-cover shrink-0"
                  fallback={null}
                />
              )}
              <span className={`truncate ${inGame ? 'text-cyan-300 font-medium' : online ? 'text-emerald-300' : ''}`}>
                {primaryMeta}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={`${isFavorite ? 'Remove' : 'Add'} ${fullName} ${isFavorite ? 'from' : 'to'} favorites`}
            aria-pressed={isFavorite}
            title={isFavorite ? 'Remove favorite' : 'Favorite friend'}
            className={`ro-hex-icon-btn ${isFavorite ? 'is-active' : ''}`}
          >
            <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} aria-hidden="true" />
          </button>

          {canInvite && (
            <button
              type="button"
              disabled={busy}
              onClick={onInvite}
              aria-label={`Invite ${fullName} to lobby`}
              title={`Invite ${fullName}`}
              className="ro-hex-btn ro-hex-btn--sm"
            >
              <LeagueGameIcon kind="invite" size={14} tone="gold" />
              <span className="hidden sm:inline">Invite</span>
            </button>
          )}

          {selectButton}
        </div>
      </div>

      {hasBadgeRow && (
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap pt-2 border-t border-white/[0.06]">
          {inLobby && <span className="ro-friend-card__badge is-live">In Lobby</span>}
          {rankedLabel && (
            <span className="ro-friend-card__badge">{rankedLabel}</span>
          )}
          {friend.isPremade && (
            <span className="ro-friend-card__badge is-gold">
              Party{friend.partySize && friend.partySize > 1 ? ` · ${friend.partySize}` : ''}
            </span>
          )}
          {folderName && !inLobby && !friend.isPremade && (
            <span className="ro-friend-card__badge truncate max-w-[120px]">{folderName}</span>
          )}
          {masteryScore !== undefined && (
            <span className="ro-friend-card__badge is-gold">Score {masteryScore.toLocaleString()}</span>
          )}
          {isMuted && <span className="ro-friend-card__badge">Muted</span>}
        </div>
      )}
    </article>
  );
}
