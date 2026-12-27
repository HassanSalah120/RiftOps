import {
  Check,
  Copy,
  History,
  Mail,
  Star,
  UserRound,
  X,
} from 'lucide-react';
import type { ReviewedOperationReceipt } from '../../api';
import { championIconSources, championName, type ChampionCatalog } from '../../lib/leagueCatalog';
import { ProfileAvatar, SafeImage } from '../DesignPrimitives';
import GlassSelect from '../GlassSelect';
import { SkeletonRowList, StateBanner, StatePanel } from '../StatePrimitives';
import LeagueGameIcon from './LeagueGameIcon';
import {
  activityDurationLabel,
  externalProfileURL,
  friendInitials,
  friendKey,
  friendName,
  isFriendInGame,
  isFriendOnline,
  splitFriendName,
  statusLabel,
  statusTone,
  type Friend,
  type FriendMasteryScout,
  type FriendRequest,
  type ProfileProvider,
} from '../../lib/socialFriends';

export type RailTab = 'details' | 'inbox';

interface FriendInspectorRailProps {
  railTab: RailTab;
  onRailTabChange: (tab: RailTab) => void;
  inspectedFriend: Friend | null;
  clientRegion?: string;
  streamerMode: boolean;
  remoteClient: boolean;
  busy: string;
  now: number;
  copiedFriendId: string | null;
  favorites: Set<string>;
  mutedPuuids: Set<string>;
  masteryScouts: Record<string, FriendMasteryScout>;
  champions?: ChampionCatalog;
  groupNames: Map<number, string>;
  provider: ProfileProvider;
  onProviderChange: (provider: ProfileProvider) => void;
  onCopyRiotId: (friend: Friend, displayName: string) => void;
  onToggleFavorite: (friend: Friend) => void;
  onInvite: (friend: Friend) => void;
  onSpectate: (friend: Friend) => void;
  onScoutMastery: (friend: Friend) => void;
  onToggleMute: (friend: Friend) => void;
  onRemoveSingle: (friend: Friend) => void;
  // Inbox props
  loading: boolean;
  hasSnapshot: boolean;
  requests: FriendRequest[];
  requestsWarning: string | null;
  selectedRequests: Set<string>;
  onToggleRequestSelect: (id: string) => void;
  onAcceptRequest: (id: string) => void;
  onDeclineRequest: (id: string) => void;
  onBatchRequests: (action: 'request-accept' | 'request-decline') => void;
  receipts: ReviewedOperationReceipt[];
  onClearHistory: () => void;
  onRetry?: () => void;
}

export default function FriendInspectorRail({
  railTab,
  onRailTabChange,
  inspectedFriend,
  clientRegion,
  streamerMode,
  remoteClient,
  busy,
  now,
  copiedFriendId,
  favorites,
  mutedPuuids,
  masteryScouts,
  champions = {},
  groupNames,
  provider,
  onProviderChange,
  onCopyRiotId,
  onToggleFavorite,
  onInvite,
  onSpectate,
  onScoutMastery,
  onToggleMute,
  onRemoveSingle,
  loading,
  hasSnapshot,
  requests,
  requestsWarning,
  selectedRequests,
  onToggleRequestSelect,
  onAcceptRequest,
  onDeclineRequest,
  onBatchRequests,
  receipts,
  onClearHistory,
  onRetry,
}: FriendInspectorRailProps) {
  const showInboxDot = requests.length > 0;

  return (
    <aside className="social-hub__rail" aria-label="Friend inspector and inbox">
      <div className="ro-friend-inspector">
        {/* Rail Tab Switcher */}
        <div className="grid grid-cols-2 border-b border-white/[0.08] bg-black/30" role="tablist" aria-label="Right rail sections">
          <button
            type="button"
            role="tab"
            aria-selected={railTab === 'details'}
            onClick={() => onRailTabChange('details')}
            className={`h-10 px-3 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition border-b-2 ${
              railTab === 'details'
                ? 'border-cyan-400/35 text-white bg-cyan-500/[0.08]'
                : 'border-transparent text-[#8e9ab0] hover:text-[#e2e8f0]'
            }`}
          >
            <LeagueGameIcon kind="inspector" size={15} tone={railTab === 'details' ? 'gold' : 'steel'} />
            <span>Inspector</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={railTab === 'inbox'}
            onClick={() => onRailTabChange('inbox')}
            className={`h-10 px-3 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition border-b-2 ${
              railTab === 'inbox'
                ? 'border-cyan-400/35 text-white bg-cyan-500/[0.08]'
                : 'border-transparent text-[#8e9ab0] hover:text-[#e2e8f0]'
            }`}
          >
            <LeagueGameIcon kind="inbox" size={15} tone={railTab === 'inbox' ? 'gold' : 'steel'} />
            <span>Inbox</span>
            {(showInboxDot || requests.length > 0) && (
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/18 text-cyan-200 text-[10px] font-bold tabular-nums">
                {requests.length}
              </span>
            )}
          </button>
        </div>

        {/* Tab 1: Selected Friend Details Inspector */}
        {railTab === 'details' && (
          <div className="p-4 space-y-4" role="tabpanel" aria-label="Friend inspector">
            {!inspectedFriend ? (
              <StatePanel
                compact
                kind="empty"
                icon={UserRound}
                title="Select a friend"
                description="Click any friend card to view their status, scout mastery, open OP.GG / U.GG, or manage mutes and invites."
                action={
                  requests.length > 0 ? (
                    <button type="button" className="ro-btn-ghost text-xs h-8 px-3" onClick={() => onRailTabChange('inbox')}>
                      View {requests.length} request{requests.length === 1 ? '' : 's'}
                    </button>
                  ) : undefined
                }
              />
            ) : (() => {
              const id = friendKey(inspectedFriend);
              const fullName = friendName(inspectedFriend, streamerMode);
              const { base, tag } = splitFriendName(fullName);
              const online = isFriendOnline(inspectedFriend);
              const inGame = isFriendInGame(inspectedFriend);
              const favorite = favorites.has(id);
              const isMuted = Boolean(inspectedFriend.puuid && mutedPuuids.has(inspectedFriend.puuid));
              const scout = inspectedFriend.puuid ? masteryScouts[inspectedFriend.puuid] : undefined;
              const folder = inspectedFriend.groupId ? groupNames.get(inspectedFriend.groupId) : undefined;
              const elapsed = activityDurationLabel(inspectedFriend, now);
              const effectiveRegion = inspectedFriend.region || clientRegion || '';
              const profileURL = streamerMode
                ? null
                : externalProfileURL(
                    provider,
                    effectiveRegion,
                    inspectedFriend.gameName || '',
                    inspectedFriend.tagLine || '',
                  );

              return (
                <>
                  <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="ro-friend-card__avatar" style={{ width: 52, height: 52 }}>
                        <ProfileAvatar
                          iconId={inspectedFriend.profileIconId}
                          size={52}
                          className="ro-friend-card__avatar-img"
                          fallback={<span className="ro-friend-card__monogram">{friendInitials(fullName)}</span>}
                        />
                        <span className={`ro-friend-card__dot ${inGame ? 'is-ingame' : statusTone(inspectedFriend.availability)}`} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <strong className="text-sm font-bold text-slate-50 truncate">{base}</strong>
                          <button
                            type="button"
                            onClick={() => onCopyRiotId(inspectedFriend, fullName)}
                            aria-label={`Copy Riot ID ${fullName}`}
                            title="Copy Riot ID"
                            className="text-[#798499] hover:text-cyan-200 cursor-pointer shrink-0"
                          >
                            {copiedFriendId === id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        {tag && <div className="text-xs text-[#9ba6b8]">{tag}</div>}
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className={`ro-friend-card__badge ${inGame || online ? 'is-live' : ''}`}>
                            {statusLabel(inspectedFriend.availability)}
                          </span>
                          {folder && <span className="ro-friend-card__badge is-gold">{folder}</span>}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onToggleFavorite(inspectedFriend)}
                      aria-label={favorite ? `Remove ${fullName} from favorites` : `Add ${fullName} to favorites`}
                      aria-pressed={favorite}
                      className={`ro-hex-icon-btn w-8 h-8 ${favorite ? 'is-active' : ''}`}
                    >
                      <Star className={`w-4 h-4 ${favorite ? 'fill-current' : ''}`} />
                    </button>
                  </div>

                  {/* Presence & Note Details */}
                  <div className="space-y-2 text-xs">
                    <div className="ro-subtile p-3 rounded-xl space-y-1.5">
                      <div className="flex items-center justify-between text-[#9ba6b8]">
                        <span>Activity</span>
                        <span className="text-slate-50 font-medium">
                          {inspectedFriend.mode
                            ? `${inspectedFriend.queueLabel || (inspectedFriend.mode.toLowerCase() === 'ingame' ? 'In game' : inspectedFriend.mode.replace(/[_-]+/g, ' '))}${elapsed ? ` · ${elapsed}` : ''}`
                            : statusLabel(inspectedFriend.availability)}
                        </span>
                      </div>
                      {inspectedFriend.statusMessage && (
                        <div className="flex items-start justify-between gap-2 text-[#9ba6b8]">
                          <span>Status</span>
                          <span className="text-slate-50 text-right truncate max-w-[185px]" title={inspectedFriend.statusMessage}>
                            “{inspectedFriend.statusMessage}”
                          </span>
                        </div>
                      )}
                      {inspectedFriend.note && (
                        <div className="flex items-start justify-between gap-2 text-[#9ba6b8]">
                          <span>Friend note</span>
                          <span className="text-cyan-200 text-right truncate max-w-[185px]">{inspectedFriend.note}</span>
                        </div>
                      )}
                      {scout !== undefined && (
                        <>
                          <div className="flex items-center justify-between text-[#9ba6b8]">
                            <span>Mastery score</span>
                            <span className="text-cyan-200 font-bold tabular-nums">
                              {scout.totalScore.toLocaleString()}
                            </span>
                          </div>
                          {scout.topChampions.length > 0 && (
                            <div className="pt-2 mt-1 border-t border-white/[0.06] space-y-1.5">
                              {scout.topChampions.map((champ) => {
                                const name = championName(champ.championId, champions);
                                const iconSrc = championIconSources(champ.championId, champions)[0] || '';
                                return (
                                  <div key={champ.championId} className="flex items-center justify-between gap-2 text-[11px]">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <SafeImage
                                        src={iconSrc}
                                        alt=""
                                        width={20}
                                        height={20}
                                        className="w-5 h-5 rounded-md border border-cyan-400/35 object-cover shrink-0"
                                      />
                                      <span className="text-slate-50 font-medium truncate">{name}</span>
                                    </div>
                                    <span className="text-[#9ba6b8] tabular-nums shrink-0">
                                      Lv {champ.championLevel} · {champ.championPoints.toLocaleString()} pts
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Primary Action */}
                  {(inspectedFriend.summonerId || inspectedFriend.id) && (
                    <button
                      type="button"
                      disabled={busy !== ''}
                      onClick={() => onInvite(inspectedFriend)}
                      className="ro-hex-btn ro-hex-btn--primary w-full"
                    >
                      <LeagueGameIcon kind="invite" size={16} tone="gold" />
                      <span>{busy === `invite-${id}` ? 'Sending Invite…' : 'Invite to Lobby'}</span>
                    </button>
                  )}

                  {/* Secondary Inspector Actions */}
                  {!remoteClient && (
                    <div className="grid grid-cols-2 gap-2">
                      {inGame && inspectedFriend.puuid && (
                        <button
                          type="button"
                          disabled={busy !== ''}
                          onClick={() => onSpectate(inspectedFriend)}
                          className="ro-hex-btn col-span-2"
                        >
                          <LeagueGameIcon kind="spectate" size={15} tone="cyan" />
                          <span>Spectate Match</span>
                        </button>
                      )}
                      {inspectedFriend.puuid && (
                        <button
                          type="button"
                          disabled={busy !== ''}
                          onClick={() => onScoutMastery(inspectedFriend)}
                          className="ro-hex-btn"
                        >
                          <LeagueGameIcon kind="mastery" size={15} tone="gold" />
                          <span>Scout Mastery</span>
                        </button>
                      )}
                      {inspectedFriend.puuid && (
                        <button
                          type="button"
                          disabled={busy !== ''}
                          onClick={() => onToggleMute(inspectedFriend)}
                          className={`ro-hex-btn ${
                            isMuted ? 'border-rose-500/50 text-rose-200' : ''
                          }`}
                        >
                          <LeagueGameIcon kind={isMuted ? 'unmute' : 'mute'} size={15} tone={isMuted ? 'crimson' : 'steel'} />
                          <span>{isMuted ? 'Unmute Chat' : 'Mute Chat'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* External Lookup + Remove */}
                  <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <GlassSelect
                        ariaLabel="External stats provider"
                        menuTitle="Scouting provider"
                        value={provider}
                        onChange={(val) => onProviderChange(val as ProfileProvider)}
                        searchable={false}
                        minMenuWidth={232}
                        className="flex-1"
                        options={[
                          {
                            value: 'opgg',
                            label: 'OP.GG',
                            description: 'Match history & MMR',
                            accentColor: '#3b82f6',
                            icon: <LeagueGameIcon kind="profile" size={14} tone="gold" />,
                          },
                          {
                            value: 'u.gg',
                            label: 'U.GG',
                            description: 'Builds & ranked tier',
                            accentColor: '#22d3ee',
                            icon: <LeagueGameIcon kind="profile" size={14} tone="cyan" />,
                          },
                          {
                            value: 'poro',
                            label: 'Poro',
                            description: 'Live game scouting',
                            accentColor: '#22d3ee',
                            icon: <LeagueGameIcon kind="profile" size={14} tone="gold" />,
                          },
                          {
                            value: 'aramgg',
                            label: 'ARAM.GG',
                            description: 'Howling Abyss builds',
                            accentColor: '#94a3b8',
                            icon: <LeagueGameIcon kind="profile" size={14} tone="steel" />,
                          },
                        ]}
                      />
                      {profileURL ? (
                        <a
                          href={profileURL}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open ${effectiveRegion} profile`}
                          className="ro-hex-btn h-8.5 px-3 text-xs shrink-0"
                        >
                          <LeagueGameIcon kind="profile" size={14} tone="gold" />
                          <span>Open Profile{effectiveRegion ? ` (${effectiveRegion})` : ''}</span>
                        </a>
                      ) : (
                        <span className="text-[11px] text-[#798499]">Region unavailable</span>
                      )}
                    </div>

                    {!remoteClient && (
                      <button
                        type="button"
                        disabled={busy !== ''}
                        onClick={() => onRemoveSingle(inspectedFriend)}
                        className="ro-hex-btn ro-hex-btn--danger w-full"
                      >
                        <LeagueGameIcon kind="remove" size={15} tone="crimson" />
                        <span>Remove Friend</span>
                      </button>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {/* Tab 2: Inbox & Reviewed History */}
        {railTab === 'inbox' && (
          <div className="p-4 space-y-4" role="tabpanel" aria-label="Friend requests inbox">
            <div>
              <h2 className="text-sm font-bold text-slate-50">Friend Requests</h2>
              <p className="text-[11.5px] text-[#9ba6b8] mt-0.5">
                Account-wide incoming &amp; outgoing Riot friend requests.
              </p>
            </div>

            {loading && !hasSnapshot ? (
              <SkeletonRowList count={2} />
            ) : requests.length === 0 && requestsWarning ? (
              <StateBanner
                kind="info"
                compact
                message={`${requestsWarning}. Requests sync automatically when League chat connects.`}
                actionLabel="Retry sync"
                onAction={onRetry}
              />
            ) : requests.length === 0 ? (
              <StatePanel
                compact
                kind="empty"
                icon={Mail}
                title="Inbox clear"
                description="No pending friend requests right now."
              />
            ) : (
              <div className="space-y-2">
                {requests.map((request, index) => {
                  const id = String(request.puuid || request.pid || request.id || index);
                  const tag = request.tagLine || request.gameTag || '';
                  const label = request.gameName ? (tag ? `${request.gameName}#${tag}` : request.gameName) : request.name || 'Riot ID unavailable';
                  const checked = selectedRequests.has(id);
                  return (
                    <div
                      key={id}
                      className={`p-2.5 rounded-xl border flex items-center gap-2.5 transition ${
                        checked
                          ? 'border-cyan-400/35 bg-cyan-500/18'
                          : 'border-white/[0.08] bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onToggleRequestSelect(id)}
                        aria-label={`${checked ? 'Deselect' : 'Select'} ${label}`}
                        aria-pressed={checked}
                        className={`w-5 h-5 rounded border grid place-items-center shrink-0 cursor-pointer ${
                          checked ? 'bg-cyan-500 border-cyan-400/35 text-[#0b0e16]' : 'border-white/20 text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <strong className="block text-xs text-slate-50 truncate">{label}</strong>
                        <small className="text-[11px] text-[#9ba6b8]">{request.direction || request.state || 'Pending'}</small>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy !== ''}
                          onClick={() => onAcceptRequest(id)}
                          aria-label={`Accept request from ${label}`}
                          className="ro-hex-btn ro-hex-btn--icon border-emerald-500/45"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-300" />
                        </button>
                        <button
                          type="button"
                          disabled={busy !== ''}
                          onClick={() => onDeclineRequest(id)}
                          aria-label={`Decline request from ${label}`}
                          className="ro-hex-btn ro-hex-btn--danger ro-hex-btn--icon"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {selectedRequests.size > 0 && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                    <span className="text-xs text-cyan-200 font-semibold">{selectedRequests.size} selected</span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={busy !== '' || remoteClient}
                        onClick={() => onBatchRequests('request-accept')}
                        className="ro-hex-btn h-7 px-2.5 text-xs"
                      >
                        <LeagueGameIcon kind="accept" size={14} tone="gold" />
                        <span>Accept all</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy !== '' || remoteClient}
                        onClick={() => onBatchRequests('request-decline')}
                        className="ro-hex-btn ro-hex-btn--danger h-7 px-2.5 text-xs"
                      >
                        <LeagueGameIcon kind="remove" size={14} tone="crimson" />
                        <span>Decline all</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!remoteClient && (
              <details className="pt-3 border-t border-white/[0.08] text-xs">
                <summary className="flex items-center justify-between cursor-pointer text-[#cbd5e1] hover:text-slate-50 font-semibold select-none">
                  <span className="inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                    Review history
                  </span>
                  <small className="text-[#9ba6b8]">
                    {receipts.length ? `${receipts.length} recent` : 'None'}
                  </small>
                </summary>
                <div className="mt-2.5 space-y-2 max-h-48 overflow-y-auto">
                  {receipts.length === 0 ? (
                    <p className="text-[11px] text-[#798499]">No reviewed social operations yet.</p>
                  ) : (
                    receipts
                      .slice()
                      .reverse()
                      .map((receipt) => (
                        <div key={receipt.id} className="ro-subtile p-2 rounded-lg flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <strong className="block text-[11.5px] text-slate-50 capitalize truncate">
                              {receipt.kind.replaceAll('-', ' ')}
                            </strong>
                            <small className="text-[10.5px] text-[#9ba6b8]">
                              {receipt.succeeded}/{receipt.total} succeeded · {new Date(receipt.createdAt).toLocaleString()}
                            </small>
                          </div>
                          <span className={`text-[10.5px] font-bold ${receipt.failed > 0 || receipt.cancelled ? 'text-cyan-300' : 'text-emerald-300'}`}>
                            {receipt.cancelled ? 'Cancelled' : receipt.failed > 0 ? `${receipt.failed} failed` : 'Complete'}
                          </span>
                        </div>
                      ))
                  )}
                </div>
                {receipts.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className="ro-btn-ghost w-full h-7 mt-2 text-[11px]"
                  >
                    Clear history
                  </button>
                )}
              </details>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
