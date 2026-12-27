import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CircleStop,
  Clipboard,
  Clock3,
  Compass,
  Flame,
  Gamepad2,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  launchLCULeague,
  lcuAutoAccept,
  lcuDeclineReady,
  lcuPlayAgain,
  lcuQuitCustomSession,
  lcuStopQueue,
  type LCUGameflowSession,
  type GameClientData,
} from '../api';
import { isArenaQueue } from '../lib/arenaBravery';
import { normalizeArenaTelemetry } from '../lib/arenaTelemetry';
import {
  buildChampionPortraitMaps,
  formatElapsed,
  formatMatchMap,
  formatMatchMode,
  formatMatchQueue,
  isActiveLivePhase,
  livePhaseDescription,
  livePhaseLabel,
  normalizeLivePhase,
  type ChampionPortrait,
  type LiveSessionPhase,
} from '../lib/liveSession';
import { useLCUConnection } from '../context/lcuConnectionContext';
import ChampSelectWorkspace from '../components/ChampSelectWorkspace';
import ClashBoard from '../components/ClashBoard';
import { ActionFeedback, SafeImage, type FeedbackState } from '../components/DesignPrimitives';
import { RefreshIndicator } from '../components/StatePrimitives';
import '../styles/livePage.css';
import { errorMessage } from '../lib/errors';

type Toast = (message: string, type?: 'info' | 'success' | 'error') => void;

const STAGES: LiveSessionPhase[] = ['QUEUE', 'READY_CHECK', 'CHAMP_SELECT', 'LOADING', 'IN_GAME', 'POST_GAME'];

function readString(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function readNumber(value: unknown): number | null {
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : null;
}

function gameData(session: LCUGameflowSession | null): Record<string, unknown> {
  return session?.gameData && typeof session.gameData === 'object' ? session.gameData : {};
}

function nestedQueue(data: Record<string, unknown>): Record<string, unknown> {
  return data.queue && typeof data.queue === 'object' ? data.queue as Record<string, unknown> : {};
}

function formatGameMode(data: Record<string, unknown>, live?: GameClientData | null): string {
  const queue = nestedQueue(data);
  return formatMatchMode(readString(live?.gameData?.gameMode || data.gameMode || data.gameModeName || queue.gameMode));
}

function readableQueueState(value: string | null | undefined): string {
  const state = String(value || '').trim();
  if (!state || /^(invalid|none|default)$/i.test(state)) return 'League is matching your party.';
  return state;
}

function formatQueue(data: Record<string, unknown>, live?: GameClientData | null): string {
  const queue = nestedQueue(data);
  const id = Number(queue.id || data.queueId || live?.gameData?.queueId) || 0;
  return formatMatchQueue(readString(queue.name || queue.description || data.queueName || data.queueType), id);
}

function formatMap(data: Record<string, unknown>, live?: GameClientData | null): string {
  const queue = nestedQueue(data);
  const mapNumber = Number(live?.gameData?.mapNumber || queue.mapId || data.mapId) || 0;
  return formatMatchMap(readString(live?.gameData?.mapName || data.mapName || data.mapId || queue.mapId), mapNumber);
}

function teamRows(data: Record<string, unknown>): Array<Record<string, unknown>> {
  return ['teamOne', 'teamTwo'].flatMap((key) => (
    Array.isArray(data[key]) ? data[key].filter((value): value is Record<string, unknown> => Boolean(value && typeof value === 'object')) : []
  ));
}

function participants(data: Record<string, unknown>): Array<Record<string, unknown>> {
  const values = data.playerChampionSelections || data.participants || data.players;
  return Array.isArray(values) ? values.filter((value): value is Record<string, unknown> => Boolean(value && typeof value === 'object')) : [];
}

function sessionPhase(session: LCUGameflowSession | null): string {
  const value = session?.gameData && typeof session.gameData === 'object'
    ? (session.gameData as Record<string, unknown>).gameState
    : undefined;
  return readString(value);
}

function formatScore(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number).toLocaleString() : '—';
}

function readyCheckNumber(value: unknown): number | null {
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : null;
}

function ActionButton({
  busy,
  icon: Icon,
  children,
  onClick,
  tone = 'gold',
  disabled = false,
}: {
  busy: boolean;
  icon: LucideIcon;
  children: React.ReactNode;
  onClick: () => void;
  tone?: 'gold' | 'quiet' | 'danger';
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`live-session__action is-${tone}`}
      onClick={onClick}
      disabled={disabled || busy}
    >
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />}
      <span>{children}</span>
    </button>
  );
}

/* ─────────────────────────────────────────────────────────────
   Arena Telemetry Sub-Card
   ───────────────────────────────────────────────────────────── */
function ArenaLiveCard({ data }: { data: GameClientData }) {
  const telemetry = normalizeArenaTelemetry({
    gameData: data.gameData,
    arena: data.arena,
    activePlayer: data.activePlayer,
    events: data.events,
  });
  if (!telemetry.isArena) return null;

  const fields = [
    ['EVENT', telemetry.eventLabel],
    ['ROUND', telemetry.round === null ? 'League has not exposed it' : String(telemetry.round)],
    ['TEAMS LEFT', telemetry.teamsRemaining === null ? 'League has not exposed it' : String(telemetry.teamsRemaining)],
    ['PLACEMENT', telemetry.placement === null ? 'In progress' : `#${telemetry.placement}`],
    ['FAME', telemetry.fame === null ? 'League has not exposed it' : telemetry.fame.toLocaleString()],
    ['PARTNER', telemetry.partnerName || 'League has not exposed it'],
  ];

  return (
    <section className="active-game-dashboard__arena" aria-label="Arena match status">
      <div className="active-game-dashboard__arena-heading">
        <div>
          <span className="live-session__eyebrow">ARENA TELEMETRY</span>
          <h2>Round-by-round status</h2>
          <p>Read-only values directly exposed by League client. Augments and placements stay honest.</p>
        </div>
        <span className="active-game-dashboard__arena-pill">
          <Sparkles className="w-3 h-3 text-cyan-300" /> ARENA
        </span>
      </div>
      <div className="active-game-dashboard__arena-grid">
        {fields.map(([label, value]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="active-game-dashboard__arena-augments">
        <div className="active-game-dashboard__team-head">
          <span className="flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-cyan-300" /> AUGMENTS
          </span>
          <small>{telemetry.augments.length ? `${telemetry.augments.length} exposed` : 'Waiting for League data'}</small>
        </div>
        {telemetry.augments.length ? (
          <div className="active-game-dashboard__augment-list">
            {telemetry.augments.map((augment, index) => (
              <span key={`${augment.id || augment.name}-${index}`} title={augment.description || augment.name}>
                {augment.name}
                {augment.tier ? ` · ${augment.tier}` : ''}
              </span>
            ))}
          </div>
        ) : (
          <p className="active-game-dashboard__empty">
            Arena augments are not present in the current local game payload. Match history may expose them after the game.
          </p>
        )}
      </div>
    </section>
  );
}

const TRINKET_ITEM_IDS = new Set([3340, 3363, 3364, 3513, 3514]);

const STEP_SHORT_LABELS: Record<LiveSessionPhase, string> = {
  IDLE: 'Idle',
  QUEUE: 'Queue',
  READY_CHECK: 'Ready',
  CHAMP_SELECT: 'Champ Select',
  LOADING: 'Loading',
  IN_GAME: 'In Game',
  POST_GAME: 'Post Game',
  RECONNECTING: 'Recovering',
  CLASH: 'Clash',
};

function normalizeRoleShort(position: unknown): string {
  switch (String(position || '').trim().toUpperCase()) {
    case 'TOP':
      return 'TOP';
    case 'JUNGLE':
      return 'JG';
    case 'MIDDLE':
    case 'MID':
      return 'MID';
    case 'BOTTOM':
    case 'BOT':
    case 'ADC':
      return 'BOT';
    case 'UTILITY':
    case 'SUPPORT':
    case 'SUP':
      return 'SUP';
    default:
      return '';
  }
}

function splitPlayerItems(itemsList: NonNullable<GameClientData['players']>[number]['items']) {
  const raw = itemsList || [];
  const mainSlots: Array<(typeof raw)[number] | null> = [null, null, null, null, null, null];
  let trinket: (typeof raw)[number] | null = null;
  const unslotted: typeof raw = [];
  for (const item of raw) {
    const id = Number(item.itemID || item.id) || 0;
    if (id <= 0 && !item.displayName) continue;
    if (item.slot === 6 || (item.slot === undefined && TRINKET_ITEM_IDS.has(id) && !trinket)) {
      trinket = item;
    } else if (typeof item.slot === 'number' && item.slot >= 0 && item.slot < 6 && !mainSlots[item.slot]) {
      mainSlots[item.slot] = item;
    } else {
      unslotted.push(item);
    }
  }
  for (const item of unslotted) {
    const emptyIdx = mainSlots.indexOf(null);
    if (emptyIdx >= 0) mainSlots[emptyIdx] = item;
    else if (!trinket) trinket = item;
  }
  return { mainSlots, trinket };
}

/* ─────────────────────────────────────────────────────────────
   In-Game Real-Time Scoreboard & Telemetry (Zero-Scroll Layout)
   ───────────────────────────────────────────────────────────── */
function ActiveGameDashboard({
  data,
  portraits,
  items,
  streamerMode,
}: {
  data: GameClientData;
  portraits: Map<string, ChampionPortrait>;
  items: Map<number, { name: string; icon: string }>;
  streamerMode?: boolean;
}) {
  const players = data.players || [];
  const active = data.activePlayer;
  const activeSummonerLower = (active?.summonerName || '').trim().toLowerCase();
  const activeRosterPlayer = players.find(
    (p) => activeSummonerLower && (p.summonerName || '').trim().toLowerCase() === activeSummonerLower,
  );
  const activeChampionName = active?.championName || activeRosterPlayer?.championName || '';
  const activePortrait = activeChampionName ? portraits.get(activeChampionName.toLowerCase()) : undefined;
  const activeDisplayName = streamerMode ? 'Demo Player#EUW' : active?.summonerName || 'You';

  const allies = players.filter((player) => String(player.team || '').toUpperCase() === 'ORDER');
  const opponents = players.filter((player) => String(player.team || '').toUpperCase() === 'CHAOS');
  const unassigned = players.filter((player) => {
    const team = String(player.team || '').toUpperCase();
    return team !== 'ORDER' && team !== 'CHAOS';
  });
  const splitTeams = allies.length > 0 && opponents.length > 0 && unassigned.length === 0;
  const columns = splitTeams
    ? [
        { label: 'Your Team', team: allies, side: 'order' as const },
        { label: 'Opponents', team: opponents, side: 'chaos' as const },
      ]
    : [{ label: 'Players', team: players, side: 'order' as const }];

  const recentEvents = (data.events || []).slice(-4).reverse();
  const championStats = active?.championStats || {};
  const magicResistRaw = Number(championStats.magicResist ?? championStats.spellBlock);
  const hasMagicResist = Number.isFinite(magicResistRaw) && magicResistRaw > 0;

  return (
    <div className="space-y-3" aria-label="Live match telemetry and 5v5 scoreboard">
      <ArenaLiveCard data={data} />

      {/* B. Compact Player Telemetry Bar (1 Slim Horizontal Strip) */}
      <section
        className="ro-panel px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2"
        aria-label="Active player telemetry"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative w-9 h-9 rounded-xl overflow-hidden bg-[#0b0d18] border border-cyan-400/40 shrink-0">
            <SafeImage
              src={activePortrait?.icon || ''}
              alt={activeChampionName || 'Champion'}
              className="w-full h-full object-cover"
              fallback={
                <span className="w-full h-full grid place-items-center text-xs font-bold text-cyan-300">
                  {(activeChampionName || activeDisplayName || '?').charAt(0).toUpperCase()}
                </span>
              }
            />
          </div>
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-sm font-semibold text-slate-50 truncate">{activeDisplayName}</span>
            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/35 text-[11px] font-bold text-cyan-200 tabular-nums shrink-0">
              Lv {formatScore(active?.level)}
            </span>
            {activeChampionName && (
              <span className="text-xs text-slate-400 truncate">{activeChampionName}</span>
            )}
          </div>
        </div>

          <div className="flex items-center gap-4 text-xs tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Gold</span>
            <strong className="font-bold text-emerald-300">{formatScore(active?.currentGold ?? 0)}</strong>
          </div>
          <span className="w-px h-3.5 bg-white/10" aria-hidden="true" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">AD</span>
            <strong className="font-semibold text-slate-100">{formatScore(championStats.attackDamage ?? 0)}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">AP</span>
            <strong className="font-semibold text-cyan-300">{formatScore(championStats.abilityPower ?? 0)}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Armor</span>
            <strong className="font-semibold text-slate-100">{formatScore(championStats.armor ?? 0)}</strong>
          </div>
          {hasMagicResist && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">MR</span>
              <strong className="font-semibold text-slate-100">{formatScore(magicResistRaw)}</strong>
            </div>
          )}
        </div>
      </section>

      {/* C. Full 5v5 Matchup Board Above the Fold */}
      <div className={`grid gap-3 ${splitTeams ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
        {columns.map(({ label, team, side }) => {
          const teamKills = team.reduce((sum, p) => sum + (Number(p.scores?.kills) || 0), 0);
          return (
            <section
              key={side}
              className={`ro-panel overflow-hidden border-l-[3px] ${
                side === 'order' ? 'border-l-cyan-400/85' : 'border-l-rose-400/85'
              }`}
              aria-label={label}
            >
              <header className="px-3.5 py-2 border-b border-white/[0.06] bg-white/[0.02] flex items-center justify-between text-[11px] font-bold uppercase tracking-wider">
                <span className={side === 'order' ? 'text-cyan-200' : 'text-rose-200'}>{label}</span>
                <span className="text-slate-400 font-medium tabular-nums">
                  {team.length} players · {teamKills} kills
                </span>
              </header>

              {team.length === 0 ? (
                <p className="p-4 text-xs text-slate-400">Team data is still synchronizing with the game client.</p>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {team.map((player, index) => {
                    const portrait = portraits.get((player.championName || '').toLowerCase());
                    const avatarSrc = portrait?.icon || '';
                    const role = normalizeRoleShort(player.position);
                    const isLocal = Boolean(
                      activeSummonerLower && (player.summonerName || '').trim().toLowerCase() === activeSummonerLower,
                    );
                    const displayRiotId = isLocal && streamerMode ? 'Demo Player#EUW' : player.summonerName || player.championName || 'Player';
                    const { mainSlots, trinket } = splitPlayerItems(player.items);

                    return (
                      <div
                        key={`${player.summonerName || player.championName || 'player'}-${index}`}
                        className={`px-3 py-2 flex items-center justify-between gap-2.5 transition-colors ${
                          isLocal ? 'bg-cyan-500/[0.12]' : 'hover:bg-white/[0.03]'
                        } ${player.isDead ? 'opacity-55' : ''}`}
                      >
                        {/* Left: Champion Portrait + Role + Riot ID */}
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="relative w-9 h-9 rounded-lg overflow-hidden bg-[#0b0d18] border border-white/15 shrink-0">
                            <SafeImage
                              src={avatarSrc}
                              alt={player.championName || 'Champion'}
                              className="w-full h-full object-cover"
                              fallback={
                                <span className="w-full h-full grid place-items-center text-xs font-bold text-cyan-300">
                                  {(player.championName || '?').charAt(0)}
                                </span>
                              }
                            />
                            {player.level ? (
                              <span className="absolute bottom-0 right-0 px-1 rounded-tl bg-[#05050a]/90 text-[9px] font-bold text-cyan-200 tabular-nums leading-tight">
                                {player.level}
                              </span>
                            ) : null}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {role && (
                                <span className="px-1 py-0.2 rounded bg-white/[0.07] border border-white/[0.1] text-[9px] font-bold text-slate-300 tracking-wider shrink-0">
                                  {role}
                                </span>
                              )}
                              <strong className="text-xs font-semibold text-slate-50 truncate">{displayRiotId}</strong>
                            </div>
                            <div className="text-[11px] text-slate-400 truncate mt-0.5">
                              {player.championName || 'Champion unavailable'}
                            </div>
                          </div>
                        </div>

                        {/* Center: 6 Item Slots + Trinket */}
                        <div className="hidden sm:flex items-center gap-1 shrink-0" aria-label="Items and trinket">
                          {mainSlots.map((item, slotIdx) => {
                            const itemId = item ? Number(item.itemID || item.id) || 0 : 0;
                            const known = itemId > 0 ? items.get(itemId) : undefined;
                            const label = item?.displayName || known?.name || (itemId ? `Item ${itemId}` : '');
                            return (
                              <span
                                key={slotIdx}
                                title={label || undefined}
                                className="w-[22px] h-[22px] rounded bg-[#0b0d18]/90 border border-white/[0.1] overflow-hidden grid place-items-center shrink-0"
                              >
                                {item && known?.icon ? (
                                  <SafeImage
                                    src={known.icon}
                                    alt={label}
                                    className="w-full h-full object-cover"
                                    fallback={<span className="text-[8px] text-slate-500">{label.slice(0, 2)}</span>}
                                  />
                                ) : item ? (
                                  <span className="text-[8px] text-slate-400">{label.slice(0, 2)}</span>
                                ) : null}
                              </span>
                            );
                          })}
                          <span className="w-px h-4 bg-white/10 mx-0.5" aria-hidden="true" />
                          {(() => {
                            const trinketId = trinket ? Number(trinket.itemID || trinket.id) || 0 : 0;
                            const known = trinketId > 0 ? items.get(trinketId) : undefined;
                            const label = trinket?.displayName || known?.name || (trinketId ? `Trinket ${trinketId}` : 'Trinket');
                            return (
                              <span
                                title={label}
                                className="w-[22px] h-[22px] rounded-full bg-[#0b0d18]/90 border border-cyan-400/25 overflow-hidden grid place-items-center shrink-0"
                              >
                                {trinket && known?.icon ? (
                                  <SafeImage
                                    src={known.icon}
                                    alt={label}
                                    className="w-full h-full object-cover"
                                    fallback={<span className="text-[8px] text-slate-400">W</span>}
                                  />
                                ) : null}
                              </span>
                            );
                          })()}
                        </div>

                        {/* Right: K/D/A & CS */}
                        <div className="text-right tabular-nums shrink-0 min-w-[66px]">
                          <div className="text-xs font-bold text-slate-50">
                            {formatScore(player.scores?.kills ?? 0)} /{' '}
                            <span className="text-rose-400">{formatScore(player.scores?.deaths ?? 0)}</span> /{' '}
                            {formatScore(player.scores?.assists ?? 0)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            CS {formatScore(player.scores?.creepScore ?? 0)}
                            {player.isDead && <span className="text-rose-400 font-semibold"> · DEAD</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Slim Horizontal Match Events Ticker */}
      <section className="ro-panel px-4 py-2 flex items-center gap-3 overflow-x-auto" aria-label="Recent Match Events">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-cyan-300 shrink-0">
          <Flame className="w-3.5 h-3.5" /> Events
        </span>
        <span className="w-px h-3.5 bg-white/10 shrink-0" aria-hidden="true" />
        {recentEvents.length === 0 ? (
          <span className="text-xs text-slate-400 truncate">Listening for objective, turret, dragon, and baron events…</span>
        ) : (
          <div className="flex items-center gap-3 text-xs whitespace-nowrap">
            {recentEvents.map((event, idx) => (
              <span
                key={`${event.eventId || event.eventName || 'event'}-${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08] text-slate-200 tabular-nums"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
                <span className="font-medium">{event.eventName || 'Game event'}</span>
                <span className="text-slate-400">{formatElapsed(Number(event.eventTime) || 0)}</span>
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   Main LiveSessionPage Component
   ───────────────────────────────────────────────────────────── */
export default function LiveSessionPage({
  onOpenPlayFlow,
  onOpenCommandCenter,
  showToast: publishToast,
  remoteClient = false,
}: {
  onOpenPlayFlow: () => void;
  onOpenCommandCenter: () => void;
  showToast: Toast;
  remoteClient?: boolean;
}) {
  const {
    qol,
    status,
    health,
    connected,
    loading,
    stale,
    error,
    lastUpdated,
    gameflowSession,
    gameflowSessionAvailable,
    activeGame,
    activeGameAvailable,
    streamerMode,
    refresh,
  } = useLCUConnection();

  const [busy, setBusy] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [portraitsByName, setPortraitsByName] = useState<Map<string, ChampionPortrait>>(() => new Map());
  const [portraitsById, setPortraitsById] = useState<Map<number, ChampionPortrait>>(() => new Map());
  const [itemIcons, setItemIcons] = useState<Map<number, { name: string; icon: string }>>(() => new Map());
  const phaseStarted = useRef(Date.now());
  const previousPhase = useRef<LiveSessionPhase>('IDLE');
  const latestGameEvent = useRef('');
  const readyAnchor = useRef<{ seconds: number | null; at: number }>({ seconds: null, at: Date.now() });
  const [lastActivePhase, setLastActivePhase] = useState<LiveSessionPhase>('IDLE');
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const showToast = useCallback<Toast>((message, type = 'info') => {
    setFeedback({ tone: type === 'success' ? 'success' : type === 'error' ? 'error' : 'info', message });
    publishToast(message, type);
  }, [publishToast]);

  const normalized = normalizeLivePhase(qol?.phase, qol?.queueState);
  const livePayloadLost = (normalized === 'LOADING' || normalized === 'IN_GAME') && gameflowSessionAvailable === false;
  const phase = (stale && isActiveLivePhase(lastActivePhase)) || livePayloadLost ? 'RECONNECTING' : normalized;
  const data = useMemo(() => gameData(gameflowSession), [gameflowSession]);
  const arenaMode = isArenaQueue(qol?.queueId) || normalizeArenaTelemetry({ gameData: data, arena: activeGame?.arena }).isArena;
  const roster = useMemo(() => {
    const namesByPuuid = new Map<string, string>();
    const namesByChampion = new Map<number, string>();
    teamRows(data).forEach((member) => {
      const name = readString(member.summonerName || member.riotIdGameName || member.displayName);
      if (!name) return;
      const puuid = readString(member.puuid);
      if (puuid) namesByPuuid.set(puuid, name);
      const championId = Number(member.championId) || 0;
      if (championId > 0 && !namesByChampion.has(championId)) namesByChampion.set(championId, name);
    });
    return participants(data).map((player) => {
      const id = Number(player.championId) || 0;
      const portrait = portraitsById.get(id);
      const puuid = readString(player.puuid);
      const summoner = readString(player.summonerName || player.riotIdGameName || player.displayName)
        || (puuid ? namesByPuuid.get(puuid) || '' : '')
        || (id ? namesByChampion.get(id) || '' : '');
      return {
        id,
        name: portrait?.name || (id ? `Champion ${id}` : 'Champion'),
        icon: portrait?.icon || (id ? `/lol-game-data/assets/v1/champion-icons/${id}.png` : ''),
        summoner,
      };
    });
  }, [data, portraitsById]);
  const elapsed = Math.floor((now - phaseStarted.current) / 1000);
  const gameId = readString(data.gameId || data.gameID || data.id);
  const gameLength = readNumber(data.gameLength);
  const liveSeconds = activeGame?.available ? Number(activeGame.gameData?.gameTime) : Number.NaN;
  const matchSeconds = Number.isFinite(liveSeconds) && liveSeconds >= 0 ? liveSeconds : (gameLength ?? elapsed);
  const estimatedWait = readNumber(data.estimatedWaitTime || data.estimatedWaitSeconds);
  const partySize = readNumber(data.partySize || data.partyCount);
  const queueRecord = nestedQueue(data);
  const customSession = Boolean(
    qol?.isCustom ||
    qol?.queueId === 3140 ||
    data.isCustom === true ||
    data.isCustomGame === true ||
    queueRecord.isCustom === true ||
    readNumber(data.queueId) === 3140 ||
    readNumber(queueRecord.id) === 3140 ||
    readString(data.gameMode).toUpperCase() === 'PRACTICETOOL' ||
    readString(queueRecord.gameMode).toUpperCase() === 'PRACTICETOOL'
  );

  const readyPayload = qol?.readyCheck;
  const readyRaw = readyPayload ? readyCheckNumber(readyPayload.timeLeft ?? readyPayload.remainingTime ?? readyPayload.timer) : null;
  const readySeconds = readyRaw === null ? null : readyRaw > 120 ? readyRaw / 1000 : readyRaw;

  useEffect(() => {
    if (readySeconds !== readyAnchor.current.seconds) {
      readyAnchor.current = { seconds: readySeconds, at: Date.now() };
    }
  }, [readySeconds]);

  const readyTimeLeft = useMemo(() => {
    return readySeconds === null ? null : Math.max(0, Math.ceil(readySeconds - (now - readyAnchor.current.at) / 1000));
  }, [now, readySeconds]);

  const readyResponse = readString(readyPayload?.playerResponse || readyPayload?.response) || 'Not answered';
  const acceptedPlayers = Array.isArray(readyPayload?.playerResponses)
    ? readyPayload.playerResponses.filter((entry) => {
        const rec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
        return String(rec.response || rec.status || '').toLowerCase() === 'accepted';
      }).length
    : null;

  useEffect(() => {
    let cancelled = false;
    fetch('/lol-game-data/assets/v1/champion-summary.json')
      .then((response) => (response.ok ? response.json() : []))
      .then((rows: unknown) => {
        if (cancelled) return;
        const { byName, byId } = buildChampionPortraitMaps(rows);
        setPortraitsByName(byName);
        setPortraitsById(byId);
      })
      .catch(() => undefined);
    fetch('/lol-game-data/assets/v1/items.json')
      .then((response) => (response.ok ? response.json() : []))
      .then((rows: unknown) => {
        if (cancelled) return;
        const values = Array.isArray(rows) ? rows : rows && typeof rows === 'object' ? Object.values(rows) : [];
        const icons = new Map<number, { name: string; icon: string }>();
        values.forEach((row) => {
          if (!row || typeof row !== 'object') return;
          const record = row as Record<string, unknown>;
          const id = Number(record.id);
          if (!Number.isFinite(id) || id <= 0) return;
          icons.set(id, { name: readString(record.name), icon: readString(record.iconPath) });
        });
        setItemIcons(icons);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== previousPhase.current) {
      previousPhase.current = phase;
      phaseStarted.current = Date.now();
      if (isActiveLivePhase(phase)) setLastActivePhase(phase);
    }
  }, [phase]);

  useEffect(() => {
    if (!isActiveLivePhase(phase)) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'IN_GAME' || !activeGame?.available || !activeGame.events?.length) return;
    const event = activeGame.events[activeGame.events.length - 1];
    const key = `${event.eventId || ''}:${event.eventName || ''}:${event.eventTime || ''}`;
    if (!latestGameEvent.current) {
      latestGameEvent.current = key;
      return;
    }
    if (latestGameEvent.current === key) return;
    latestGameEvent.current = key;
    const name = String(event.eventName || '');
    if (/dragon|baron|rift herald|turret|inhibitor|ace|game end/i.test(name)) {
      publishToast(`Game event: ${name}`, 'info');
    }
  }, [activeGame, phase, publishToast]);

  const run = useCallback(async (key: string, success: string, action: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await action();
      showToast(success, 'success');
      await refresh();
    } catch (reason) {
      showToast(errorMessage(reason, 'League rejected the action.'), 'error');
    } finally {
      setBusy('');
    }
  }, [refresh, showToast]);

  const copyGameId = async () => {
    if (!gameId) return;
    try {
      await navigator.clipboard.writeText(gameId);
      showToast('Game ID copied.', 'success');
    } catch {
      showToast('Game ID could not be copied on this device.', 'error');
    }
  };

  const leaveCustomSession = () => {
    if (!customSession) return;
    void run('quit-custom', 'Custom/practice session closed.', lcuQuitCustomSession);
  };

  const unavailable = !connected || !status?.leagueReady;
  const stageIndex = STAGES.indexOf(phase);
  const stageTitle = unavailable ? 'Connect League' : phase === 'IDLE' ? 'Standby' : livePhaseLabel(phase);
  const latencyDisplay = health && typeof health.latencyMs === 'number'
    ? (health.latencyMs === 0 ? '< 1 ms' : `${health.latencyMs} ms`)
    : '—';
  const showMatchContext = phase === 'LOADING' || phase === 'IN_GAME' || phase === 'POST_GAME' || phase === 'RECONNECTING';
  const badgeLabel = unavailable
    ? 'OFFLINE'
    : stale || phase === 'RECONNECTING'
      ? 'RECOVERING'
      : phase === 'IN_GAME'
        ? 'LIVE'
        : isActiveLivePhase(phase)
          ? STEP_SHORT_LABELS[phase].toUpperCase()
          : 'STANDBY';
  const queueAndMap = [formatQueue(data, activeGame), formatMap(data, activeGame)].filter(Boolean).join(' · ');

  return (
    <div className="live-command" role="region" aria-label="Live Game Session">
      {/* A. Single Compact Glass Header Bar (~60px) */}
      <header className="live-header-bar" aria-label="Live match header">
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wider uppercase border shrink-0 ${
              unavailable
                ? 'bg-white/[0.05] border-white/15 text-slate-400'
                : isActiveLivePhase(phase)
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full bg-current ${isActiveLivePhase(phase) ? 'shadow-[0_0_8px_currentColor]' : ''}`}
              aria-hidden="true"
            />
            {badgeLabel}
          </span>

          {showMatchContext ? (
            <>
              <h1 id="live-stage-title" className="text-sm font-semibold text-slate-50 truncate">
                {queueAndMap || stageTitle}
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.1] text-xs font-semibold text-cyan-200 tabular-nums shrink-0">
                <Clock3 className="w-3 h-3 text-cyan-300" />
                {formatElapsed(matchSeconds)}
              </span>
              {gameId && (
                <button
                  type="button"
                  aria-label={`Copy Game ID ${gameId}`}
                  title="Click to copy Game ID"
                  onClick={() => void copyGameId()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] text-[11px] font-mono text-slate-300 hover:text-slate-50 transition-colors cursor-pointer shrink-0"
                >
                  <Clipboard className="w-3 h-3 text-cyan-300" />
                  <span>{gameId}</span>
                </button>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <h1 id="live-stage-title" className="text-sm font-semibold text-slate-50 truncate">
                {stageTitle}
              </h1>
              <span className="hidden sm:inline text-xs text-slate-400 truncate">
                {phase === 'CLASH'
                  ? 'Checked into the cup'
                  : isActiveLivePhase(phase)
                    ? `${formatElapsed(elapsed)} elapsed`
                    : livePhaseDescription(phase)}
              </span>
            </div>
          )}
        </div>

        {/* Center: Compact 6-Dot/Pill Gameflow Stepper */}
        {!unavailable && phase !== 'CLASH' && (
          <ol className="live-stepper hidden xl:flex" aria-label="Match progress">
            {STAGES.map((stage, index) => {
              const isCurrent = stage === phase;
              const isPassed = stageIndex >= 0 && index < stageIndex;
              return (
                <li
                  key={stage}
                  className={isCurrent ? 'is-current' : isPassed ? 'is-complete' : ''}
                  aria-current={isCurrent ? 'step' : undefined}
                >
                  <span className="live-stepper__dot" aria-hidden="true" />
                  <span>{STEP_SHORT_LABELS[stage]}</span>
                </li>
              );
            })}
          </ol>
        )}

        {/* Right: Refresh + Play & Queue + Home */}
        <div className="flex items-center gap-2 shrink-0">
          {showMatchContext && customSession && (
            <button
              type="button"
              onClick={leaveCustomSession}
              disabled={busy === 'quit-custom'}
              className="ro-btn-ghost h-8 px-2.5 text-xs text-rose-300 border-rose-400/30 cursor-pointer"
            >
              <CircleStop className="w-3.5 h-3.5" />
              <span>Quit</span>
            </button>
          )}
          <button
            type="button"
            className="ro-btn-ghost h-8 px-3 text-xs cursor-pointer"
            onClick={() => void refresh()}
            disabled={loading}
            aria-busy={loading}
            title="Refresh live telemetry"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="ro-btn-secondary h-8 px-3 text-xs text-cyan-200 cursor-pointer"
            onClick={onOpenPlayFlow}
          >
            <Swords className="w-3.5 h-3.5 text-cyan-300" />
            <span>Play &amp; Queue</span>
          </button>
          <button
            type="button"
            className="ro-btn-ghost h-8 w-8 p-0 grid place-items-center cursor-pointer"
            onClick={onOpenCommandCenter}
            title="Home"
            aria-label="Home"
          >
            <Compass className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <div className="live-ledger" aria-busy={loading || Boolean(busy)}>
      {loading && <RefreshIndicator refreshing label="Syncing live session state…" />}
      <ActionFeedback state={feedback} className="live-session__local-feedback" />

        {/* Stale or Reconnecting Banner */}
        {(stale || error || livePayloadLost) && (
          <div className="live-session__notice is-warn">
            <ShieldAlert className="w-4 h-4 text-cyan-300 shrink-0" />
            <div className="flex-1 min-w-0">
              <strong>
                {livePayloadLost
                  ? 'Live game data is temporarily unavailable'
                  : stale
                  ? 'Live data is temporarily stale'
                  : 'Live session data needs attention'}
              </strong>
              <span>
                {livePayloadLost
                  ? 'The LCU gameflow is still active, but its session payload did not respond. RiftOps will keep retrying without resetting the page.'
                  : error || 'RiftOps is preserving the last known phase while it retries the League client.'}
              </span>
            </div>
            <button type="button" className="btn-secondary text-xs" disabled={loading} onClick={() => void refresh()}>
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Retry
            </button>
          </div>
        )}

        {phase === 'CLASH' && <ClashBoard />}

        {/* ─────────────────────────────────────────────────────────────
           1. IDLE STATE: Pre-Flight Mission Control
           ───────────────────────────────────────────────────────────── */}
        {phase === 'IDLE' && (
          <section className="live-idle-cockpit">
            {/* Standby Command Card */}
            <div className="live-glass-card">
              <div className="live-glass-card__head">
                <div className="live-glass-card__well is-gold" aria-hidden="true">
                  <Gamepad2 className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2>{unavailable ? 'Connect League to follow your match' : 'Waiting for a match'}</h2>
                  <p>
                    {unavailable
                      ? 'Sign in to League to see live stats when your match starts.'
                      : customSession
                      ? 'A custom lobby is currently open in League. Launch it or close the session below.'
                      : 'Select your queue, lane preference, and auto-draft rules in Play & Queue. This view switches automatically as soon as matchmaking starts.'}
                  </p>
                </div>
              </div>

              <div className="live-readiness-chips">
                <span className="live-readiness-chip">
                  <small>CLIENT LISTENER</small>
                  <strong>{unavailable ? 'Waiting for client' : 'Bound & Listening'}</strong>
                </span>
                <span className="live-readiness-chip">
                  <small>AUTO TRANSITION</small>
                  <strong>Queue → Draft → Live</strong>
                </span>
              </div>

              <div className="live-card-actions">
                {unavailable && !remoteClient ? (
                  <ActionButton
                    busy={busy === 'launch'}
                    icon={Play}
                    onClick={() => void run('launch', 'League Client launch requested.', launchLCULeague)}
                  >
                    Open League Client
                  </ActionButton>
                ) : (
                  <ActionButton
                    busy={false}
                    icon={Swords}
                    onClick={onOpenPlayFlow}
                  >
                    Go to Play &amp; Queue
                  </ActionButton>
                )}

                {customSession && (
                  <ActionButton
                    busy={busy === 'quit-custom'}
                    icon={CircleStop}
                    onClick={leaveCustomSession}
                    tone="danger"
                  >
                    Quit custom lobby
                  </ActionButton>
                )}

                {unavailable && !remoteClient && (
                  <ActionButton
                    busy={false}
                    icon={Swords}
                    onClick={onOpenPlayFlow}
                    tone="quiet"
                  >
                    Configure Play &amp; Queue
                  </ActionButton>
                )}

                <ActionButton
                  busy={false}
                  icon={ArrowRight}
                  onClick={onOpenCommandCenter}
                  tone="quiet"
                >
                  Home
                </ActionButton>
              </div>
            </div>

            {/* Always-Visible Connection Health Card */}
            <div className="live-glass-card">
              <div className="live-glass-card__head">
                <div className="live-glass-card__well is-cyan" aria-hidden="true">
                  <ShieldCheck className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2>Connection Health</h2>
                  <p>Real-time LCU listener status and client latency.</p>
                </div>
              </div>

              <div className="live-telemetry-grid">
                <div className="live-telemetry-cell">
                  <small>WEBSOCKET</small>
                  <strong className={connected ? 'text-emerald-300' : 'text-[#9ba6b8]'}>
                    {connected ? 'Active' : 'Disconnected'}
                  </strong>
                </div>
                <div className="live-telemetry-cell">
                  <small>LATENCY</small>
                  <strong className="font-mono">{latencyDisplay}</strong>
                </div>
                <div className="live-telemetry-cell">
                  <small>GAMEFLOW</small>
                  <strong>{qol?.phase || 'Idle'}</strong>
                </div>
                <div className="live-telemetry-cell">
                  <small>PRESENCE</small>
                  <strong>
                    {!connected
                      ? 'Unavailable'
                      : ({ chat: 'Online', online: 'Online', away: 'Away', mobile: 'Mobile', dnd: 'In game', offline: 'Offline' }[
                          String(qol?.availability || '').toLowerCase()
                        ] || 'Online')}
                  </strong>
                </div>
              </div>

              <div className="live-health-footer">
                <span className="flex items-center gap-1.5">
                  <Wifi className={`w-3.5 h-3.5 ${connected ? 'text-emerald-400' : 'text-[#798499]'}`} />
                  <span>{connected ? 'League Client connected' : 'League Client offline'}</span>
                </span>
                <span>
                  {lastUpdated
                    ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : 'Waiting for sync'}
                </span>
              </div>
            </div>

            {/* Compact 3-step live pipeline indicator (no marketing fluff) */}
            <div className="col-span-full grid grid-cols-1 md:grid-cols-3 gap-3">
              {[
                { step: '01', title: 'Queue & Ready Check', state: connected ? 'Auto-ready armed' : 'Client offline', tone: connected ? 'text-emerald-300' : 'text-slate-500' },
                { step: '02', title: 'Champion Select Draft', state: unavailable ? 'Waiting for League' : 'Watching draft actions', tone: unavailable ? 'text-slate-500' : 'text-[#c9b6ff]' },
                { step: '03', title: '5v5 Live Scoreboard', state: 'Activates in loading screen', tone: 'text-slate-400' },
              ].map((stage) => (
                <div key={stage.step} className="flex items-center gap-3 px-4 py-3 rounded-xl bg-white/[0.028]">
                  <span className="text-xs font-bold tabular-nums text-slate-500">{stage.step}</span>
                  <div className="min-w-0">
                    <strong className="block text-[13px] font-semibold text-slate-100 truncate">{stage.title}</strong>
                    <span className={`block text-[11px] font-medium ${stage.tone}`}>{stage.state}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ─────────────────────────────────────────────────────────────
           2. QUEUE STATE: Matchmaking Deck
           ───────────────────────────────────────────────────────────── */}
        {phase === 'QUEUE' && (
          <section className="live-session__panel is-queue glass-card p-5 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-4 border-b border-white/[0.06] pb-4">
              <div className="space-y-1">
                <span className="live-session__eyebrow">
                  <Zap className="w-3.5 h-3.5 text-cyan-300" /> ACTIVE MATCHMAKING
                </span>
                <h2 className="text-xl font-black text-white">Searching for opponents</h2>
                <p className="text-xs text-text-muted">
                  {readableQueueState(qol?.queueState)}
                </p>
              </div>

              {/* Big Timer Dial */}
              <div className="live-queue-timer flex items-center gap-3 px-4 py-2.5 rounded-xl bg-primary/10 border border-primary/20">
                <Clock3 className="w-5 h-5 text-primary animate-pulse" />
                <div>
                  <strong className="block text-xl font-black font-mono text-white">
                    {formatElapsed(elapsed)}
                  </strong>
                  <small className="block text-[10px] text-text-muted">ELAPSED TIME</small>
                </div>
              </div>
            </div>

            {/* Queue Facts Grid */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                <small className="block text-[10px] font-bold text-text-muted">QUEUE</small>
                <strong className="block text-xs font-semibold text-white mt-0.5">{formatQueue(data, activeGame)}</strong>
              </div>
              <div className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                <small className="block text-[10px] font-bold text-text-muted">GAME MODE</small>
                <strong className="block text-xs font-semibold text-white mt-0.5">{formatGameMode(data, activeGame)}</strong>
              </div>
              <div className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                <small className="block text-[10px] font-bold text-text-muted">PRIMARY ROLE</small>
                <strong className="block text-xs font-semibold text-primary mt-0.5">
                  {qol?.firstRole || 'Unassigned'}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                <small className="block text-[10px] font-bold text-text-muted">PARTY SIZE</small>
                <strong className="block text-xs font-semibold text-white mt-0.5">
                  {partySize === null ? 'Solo (1)' : `${partySize} Players`}
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-white/[0.02] border border-white/[0.05]">
                <small className="block text-[10px] font-bold text-text-muted">ESTIMATED WAIT</small>
                <strong className="block text-xs font-semibold text-white mt-0.5">
                  {estimatedWait === null ? 'Unavailable' : formatElapsed(estimatedWait)}
                </strong>
              </div>
            </div>

            {/* Queue Controls */}
            <div className="flex items-center justify-between pt-2">
              <ActionButton
                busy={busy === 'stop'}
                icon={CircleStop}
                tone="danger"
                onClick={() => void run('stop', 'Matchmaking stopped.', lcuStopQueue)}
              >
                Cancel Queue
              </ActionButton>
              <ActionButton busy={false} icon={ArrowRight} tone="quiet" onClick={onOpenCommandCenter}>
                Command Center
              </ActionButton>
            </div>
          </section>
        )}

        {/* ─────────────────────────────────────────────────────────────
           3. READY CHECK STATE: High Urgency Prompt
           ───────────────────────────────────────────────────────────── */}
        {phase === 'READY_CHECK' && (
          <section className="live-ready-card glass-card p-6 text-center space-y-4 max-w-xl mx-auto border-cyan-400/35">
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 grid place-items-center mx-auto text-cyan-300">
              <Check className="w-6 h-6 animate-pulse" />
            </div>

            <div className="space-y-1">
              <span className="live-session__eyebrow text-cyan-300">TIME-SENSITIVE ACTION</span>
              <h2 className="text-2xl font-semibold tracking-tight text-white">Match Found!</h2>
              <p className="text-xs text-text-muted">
                Confirm your participation before the timer expires.
              </p>
            </div>

            {/* Countdown and Acceptance Pill */}
            <div className="flex items-center justify-center gap-4 py-2">
              <div className="px-4 py-2 rounded-xl bg-cyan-500/15 border border-cyan-400/30">
                <span className="text-[10px] text-text-muted uppercase block">COUNTDOWN</span>
                <strong className="text-2xl font-semibold tabular-nums text-cyan-300">
                  {readyTimeLeft === null ? '—' : `${readyTimeLeft}s`}
                </strong>
              </div>
              <div className="px-4 py-2 rounded-xl bg-white/[0.04] border border-white/10">
                <span className="text-[10px] text-text-muted uppercase block">ACCEPTED</span>
                <strong className="text-2xl font-black font-mono text-white">
                  {acceptedPlayers === null ? '—' : `${acceptedPlayers}/10`}
                </strong>
              </div>
            </div>

            <div className="text-[11px] text-text-muted">
              Response: <span className="text-white font-semibold">{readyResponse}</span>
            </div>

            {/* Primary Action Buttons */}
            <div className="flex items-center justify-center gap-3 pt-2">
              <ActionButton
                busy={busy === 'accept'}
                disabled={busy !== ''}
                icon={Check}
                onClick={() => void run('accept', 'Ready check accepted.', lcuAutoAccept)}
              >
                ACCEPT MATCH
              </ActionButton>
              <ActionButton
                busy={busy === 'decline'}
                disabled={busy !== ''}
                icon={X}
                tone="quiet"
                onClick={() => void run('decline', 'Ready check declined.', lcuDeclineReady)}
              >
                Decline
              </ActionButton>
            </div>
          </section>
        )}

        {/* ─────────────────────────────────────────────────────────────
           4. CHAMP SELECT STATE: Full Drafting Workspace
           ───────────────────────────────────────────────────────────── */}
        {phase === 'CHAMP_SELECT' && (
          <section className="live-session__panel live-session__champ-select-panel space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
              <div>
                <span className="live-session__eyebrow">
                  <Swords className="w-3.5 h-3.5 text-primary" /> DRAFT COCKPIT
                </span>
                <h2 className="text-lg font-black text-white">
                  {arenaMode ? 'Arena Champion Select' : 'Champion Select'}
                </h2>
              </div>
              {customSession && (
                <ActionButton
                  busy={busy === 'quit-custom'}
                  icon={CircleStop}
                  tone="danger"
                  onClick={leaveCustomSession}
                >
                  Quit custom game
                </ActionButton>
              )}
            </div>

            <ChampSelectWorkspace
              connected={connected}
              active
              arenaMode={arenaMode}
              remoteClient={remoteClient}
              onToast={showToast}
            />
          </section>
        )}

        {/* ─────────────────────────────────────────────────────────────
           5. LOADING, IN_GAME, POST_GAME, RECONNECTING STATES
           ───────────────────────────────────────────────────────────── */}
        {(phase === 'LOADING' || phase === 'IN_GAME' || phase === 'POST_GAME' || phase === 'RECONNECTING') && (
          phase === 'IN_GAME' && activeGame?.available ? (
            <ActiveGameDashboard
              data={activeGame}
              portraits={portraitsByName}
              items={itemIcons}
              streamerMode={streamerMode}
            />
          ) : (
            <section className="ro-panel p-5 space-y-4">
              {roster.length > 0 ? (
                <div className="live-session__roster space-y-3">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-50">
                    <span className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-cyan-300" />
                      <span>Players</span>
                    </span>
                    <span className="text-slate-400 font-normal">
                      {sessionPhase(gameflowSession) || livePhaseDescription(phase)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    {roster.map((player, index) => (
                      <div
                        className="flex items-center gap-2 p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.06] text-xs"
                        key={`${player.id}-${index}`}
                      >
                        <SafeImage
                          src={player.icon}
                          alt=""
                          width={28}
                          height={28}
                          className="h-7 w-7 rounded-md object-cover shrink-0"
                          fallback={<span className="h-7 w-7 rounded-md bg-white/[0.06] grid place-items-center text-[10px] font-bold text-cyan-300 shrink-0" aria-hidden="true">{(player.name || '?').slice(0, 2).toUpperCase()}</span>}
                        />
                        <span className="min-w-0">
                          <strong className="block text-slate-50 truncate">{player.name}</strong>
                          {player.summoner ? <small className="block text-slate-400 truncate">{player.summoner}</small> : null}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="live-session__unavailable py-8 text-center space-y-2">
                  <WifiOff className="w-6 h-6 text-slate-400 mx-auto" />
                  <span className="block text-xs text-slate-400 max-w-md mx-auto">
                    {phase === 'IN_GAME' && activeGameAvailable === false
                      ? 'League client local telemetry endpoint is still preparing. Scoreboard will populate automatically once the game client exposes its read-only data feed.'
                      : 'Scoreboard is synchronizing with League client.'}
                  </span>
                </div>
              )}

              {(phase === 'POST_GAME' || phase === 'RECONNECTING' || customSession) && (
                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    {(phase === 'LOADING' || phase === 'IN_GAME' || phase === 'RECONNECTING') && customSession && (
                      <ActionButton
                        busy={busy === 'quit-custom'}
                        icon={CircleStop}
                        tone="danger"
                        onClick={leaveCustomSession}
                      >
                        Quit custom game
                      </ActionButton>
                    )}
                    {phase === 'POST_GAME' && (
                      <ActionButton
                        busy={busy === 'again'}
                        icon={RotateCcw}
                        onClick={() => void run('again', 'Returning to the lobby.', lcuPlayAgain)}
                      >
                        Play Again
                      </ActionButton>
                    )}
                    {phase === 'RECONNECTING' && (
                      <ActionButton
                        busy={busy === 'refresh'}
                        icon={RefreshCw}
                        onClick={() => void run('refresh', 'League state refreshed.', refresh)}
                      >
                        Reconnect
                      </ActionButton>
                    )}
                  </div>

                  {phase !== 'POST_GAME' && (
                    <ActionButton busy={false} icon={ArrowRight} tone="quiet" onClick={onOpenCommandCenter}>
                      Command Center
                    </ActionButton>
                  )}
                </div>
              )}
            </section>
          )
        )}

        {phase !== 'IDLE' && (
          <footer className="live-session__footer flex items-center justify-between text-[11px] text-[#8b96ab] pt-2 border-t border-white/[0.06]">
            <span className="flex items-center gap-1.5">
              <Wifi className={`w-3.5 h-3.5 ${connected ? 'text-emerald-400' : 'text-[#798499]'}`} />
              <span>League client</span>
            </span>
            <span>
              {lastUpdated
                ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'Waiting for update'}
            </span>
            <span>{latencyDisplay}</span>
          </footer>
        )}
      </div>
    </div>
  );
}
