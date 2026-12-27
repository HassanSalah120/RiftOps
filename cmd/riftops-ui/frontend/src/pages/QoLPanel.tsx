import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CircleStop,
  Gift,
  Heart,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Swords,
  Zap,
  ArrowRight,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import {
  fetchHonorBallot,
  fetchQoLPreferences,
  honorPlayer,
  lcuClaimEventRewards,
  lcuDodge,
  lcuPlayAgain,
  lcuQuitCustomSession,
  lcuSetAvailability,
  lcuSetStatusMessage,
  saveQoLPreferences,
  type HonorBallot,
  type HonorPlayer,
  type QoLPreferences,
  type QoLState,
} from '../api';
import ConfirmModal from '../components/ConfirmModal';
import SafeToolsPanel from '../components/SafeToolsPanel';
import PageHeader from '../components/PageHeader';
import { RefreshIndicator, SkeletonRowList, StateBanner } from '../components/StatePrimitives';
import { EmptyState, StatusBadge, WorkspaceSection } from '../components/DesignPrimitives';
import { useLCUConnection } from '../context/lcuConnectionContext';
import type { ConfirmAction } from '../types';
import { errorMessage } from '../lib/errors';

const AVAILABILITY_OPTIONS = [
  { value: 'chat', label: 'Online', color: '#16c79d' },
  { value: 'away', label: 'Away', color: '#d69b42' },
  { value: 'mobile', label: 'Mobile', color: '#34a9dc' },
  { value: 'offline', label: 'Offline', color: '#666d78' },
] as const;

type ToastState = { message: string; ok: boolean } | null;

const DEFAULT_PREFERENCES: QoLPreferences = {
  autoAccept: false,
  autoAcceptDelaySeconds: 0,
  autoAcceptRandomDelay: false,
  autoPlayAgain: false,
  autoHonor: false,
  autoStartQueue: false,
  autoClaimRewards: false,
  grindMode: false,
};

function formatPhaseLabel(rawPhase?: string): string {
  if (!rawPhase || rawPhase === 'None' || rawPhase === 'Disconnected') return 'Client menu';
  switch (rawPhase) {
    case 'Lobby': return 'Party lobby';
    case 'Matchmaking': return 'In queue';
    case 'ReadyCheck': return 'Ready check';
    case 'ChampSelect': return 'Champion select';
    case 'InProgress': return 'In game';
    case 'EndOfGame':
    case 'PreEndOfGame':
    case 'WaitingForStats': return 'Post game';
    default: return rawPhase.replace(/([a-z])([A-Z])/g, '$1 $2');
  }
}

function formatDisplayStatus(rawPhase?: string, rawQueueState?: string, connected = false): string {
  if (!connected) return 'League client offline';
  const queueState = (rawQueueState || '').trim();
  if (queueState && !['invalid', 'none', 'default'].includes(queueState.toLowerCase())) return queueState;
  switch ((rawPhase || '').trim()) {
    case 'Lobby': return 'In party lobby';
    case 'Matchmaking': return 'Searching for a match';
    case 'ReadyCheck': return 'Match ready';
    case 'ChampSelect': return 'In champion select';
    case 'InProgress': return 'Match in progress';
    case 'EndOfGame':
    case 'PreEndOfGame':
    case 'WaitingForStats': return 'Post-game results';
    default: return 'Standing by in menu';
  }
}

function AutomationRule({
  title, description, icon: Icon, checked, disabled, onChange,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button type="button" className="automation-rule" role="switch" aria-label={title}
      aria-checked={checked} disabled={disabled} onClick={onChange}>
      <Icon size={21} aria-hidden="true" />
      <span><strong>{title}</strong><small>{description}</small></span>
      <i aria-hidden="true" />
    </button>
  );
}

export default function QoLPanel({ onOpenLive, onOpenPlayFlow }: { onOpenLive?: () => void; onOpenPlayFlow?: () => void }) {
  const { qol: sharedQolState, connected: sharedConnected, refresh: refreshConnection } = useLCUConnection();
  const [state, setState] = useState<QoLState | null>(null);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [preferences, setPreferences] = useState<QoLPreferences>(DEFAULT_PREFERENCES);
  const [preferencesLoading, setPreferencesLoading] = useState(true);
  const [activeAction, setActiveAction] = useState('');
  const actionLock = useRef(false);
  const preferencesLock = useRef(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const statusHydrated = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const [honorBallot, setHonorBallot] = useState<HonorBallot | null>(null);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const showToast = useCallback((message: string, ok = true) => {
    setToast({ message, ok });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const refreshState = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      await refreshConnection();
      setConnected(sharedConnected);
      setState(sharedQolState);
      if (sharedQolState && !statusHydrated.current) {
        setStatusMessage(sharedQolState.statusMessage || '');
        statusHydrated.current = true;
      }
    } catch {
      setConnected(false);
      setState(null);
      statusHydrated.current = false;
    } finally {
      if (showSpinner) setRefreshing(false);
    }
  }, [refreshConnection, sharedConnected, sharedQolState]);

  useEffect(() => {
    setState(sharedQolState);
    setConnected(sharedConnected);
    if (sharedQolState && !statusHydrated.current) {
      setStatusMessage(sharedQolState.statusMessage || '');
      statusHydrated.current = true;
    }
  }, [sharedQolState, sharedConnected]);

  useEffect(() => {
    fetchQoLPreferences()
      .then(setPreferences)
      .catch((error) => showToast(errorMessage(error, 'Could not load automation preferences.'), false))
      .finally(() => setPreferencesLoading(false));
  }, [showToast]);

  const runAction = useCallback(async (key: string, successMessage: string, action: () => Promise<unknown>) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setActiveAction(key);
    try {
      await action();
      showToast(successMessage);
      await refreshState();
    } catch (error) {
      showToast(errorMessage(error, 'The action could not be completed.'), false);
    } finally {
      actionLock.current = false;
      setActiveAction('');
    }
  }, [refreshState, showToast]);

  const updatePreferences = async (next: QoLPreferences) => {
    if (preferencesLock.current) return;
    preferencesLock.current = true;
    setSavingPreferences(true);
    const previous = preferences;
    setPreferences(next);
    try {
      setPreferences(await saveQoLPreferences(next));
      showToast('Automation preferences saved.');
    } catch (error) {
      setPreferences(previous);
      showToast(errorMessage(error, 'Could not save automation preferences.'), false);
    } finally {
      preferencesLock.current = false;
      setSavingPreferences(false);
    }
  };

  const loadHonorBallot = () => runAction('honor-load', 'Honor ballot loaded.', async () => {
    const ballot = await fetchHonorBallot();
    setHonorBallot(ballot);
  });

  const honorPlayerAction = (player: HonorPlayer) => runAction(`honor-${player.puuid}`, `${player.summonerName} honored.`, () => honorPlayer({
    summonerId: player.summonerId,
    puuid: player.puuid,
    gameId: honorBallot?.gameId,
    honorType: 'HEART',
  }));

  const phase = state?.phase || 'Disconnected';
  const inChampSelect = phase === 'ChampSelect';
  const postGame = ['EndOfGame', 'PreEndOfGame', 'WaitingForStats'].includes(phase);
  const customSession = Boolean(state?.isCustom || state?.queueId === 3140);
  const customQuitAvailable = customSession && ['Lobby', 'Matchmaking', 'ChampSelect', 'GameStart', 'Loading', 'InProgress', 'Reconnect'].includes(phase);

  return (
    <div className="qol-page" aria-busy={refreshing || preferencesLoading || Boolean(activeAction)}>
      {confirmAction && <ConfirmModal action={confirmAction} onClose={() => setConfirmAction(null)} />}

      <PageHeader
        variant="workspace"
        icon={Zap}
        eyebrow="AUTOMATIONS HUB"
        title="Automations Hub"
        description={connected ? formatDisplayStatus(state?.phase, state?.queueState, connected) : 'League client offline'}
        meta={<StatusBadge tone={connected ? 'live' : 'neutral'} pulse={connected}>{connected ? formatPhaseLabel(phase) : 'League offline'}</StatusBadge>}
        actions={
          <button type="button" className="page-header__button" onClick={() => void refreshState(true)} disabled={refreshing} aria-busy={refreshing}>
            <RefreshCw className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        }
      />

      {refreshing && <RefreshIndicator refreshing label="Syncing automation state with League…" />}

      {toast && (
        <StateBanner
          kind={toast.ok ? 'success' : 'error'}
          compact
          message={toast.message}
          actionLabel="Dismiss"
          onAction={() => setToast(null)}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Match automations */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          <WorkspaceSection eyebrow="BACKGROUND ROUTINES" title="Match automations" id="qol-match-heading">
            {preferencesLoading ? (
              <SkeletonRowList count={4} />
            ) : (
              <div className="automation-rules" aria-label="Individual background automation rules">
                <AutomationRule
                  title="Grind mode"
                  description="Automates the full post-game cycle: return to lobby, honor first teammate, requeue, and claim rewards."
                  icon={Zap}
                  checked={preferences.grindMode}
                  disabled={preferencesLoading || savingPreferences}
                  onChange={() =>
                    preferences.grindMode
                      ? void updatePreferences({ ...preferences, grindMode: false })
                      : setConfirmAction({
                          open: true,
                          title: 'Enable Grind mode?',
                          message:
                            'After each match, Grind mode automatically returns to the lobby, honors an ally, requeues, and claims battle-pass rewards. Queue and draft configurations are managed in Play & Queue.',
                          actionLabel: 'Enable Grind mode',
                          danger: false,
                          onConfirm: () => {
                            setConfirmAction(null);
                            void updatePreferences({ ...preferences, grindMode: true });
                          },
                        })
                  }
                />
                <AutomationRule
                  title="Auto-accept ready checks"
                  description="Automatically accept ready checks when matchmaking finds a game."
                  icon={Check}
                  checked={preferences.autoAccept}
                  disabled={preferencesLoading || savingPreferences}
                  onChange={() => void updatePreferences({ ...preferences, autoAccept: !preferences.autoAccept })}
                />
                <AutomationRule
                  title="Return to lobby"
                  description="Click Play Again automatically when the post-game summary opens."
                  icon={Play}
                  checked={preferences.autoPlayAgain}
                  disabled={preferencesLoading || savingPreferences}
                  onChange={() => void updatePreferences({ ...preferences, autoPlayAgain: !preferences.autoPlayAgain })}
                />
                <AutomationRule
                  title="Honor first teammate"
                  description="Honor the first eligible ally after each completed match."
                  icon={Heart}
                  checked={preferences.autoHonor}
                  disabled={preferencesLoading || savingPreferences}
                  onChange={() => void updatePreferences({ ...preferences, autoHonor: !preferences.autoHonor })}
                />
                <AutomationRule
                  title="Claim event rewards"
                  description="Claim unlocked battle-pass and event-track rewards after each game."
                  icon={Gift}
                  checked={preferences.autoClaimRewards}
                  disabled={preferencesLoading || savingPreferences}
                  onChange={() => void updatePreferences({ ...preferences, autoClaimRewards: !preferences.autoClaimRewards })}
                />
              </div>
            )}
          </WorkspaceSection>
        </div>

        {/* Right: Presence + Unified Engine Status Bento Card */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <WorkspaceSection eyebrow="SOCIAL" title="Presence" id="qol-presence-heading">
            {!connected && (
              <div className="mb-3">
                <EmptyState
                  size="compact"
                  icon={Zap}
                  title="Connect League to edit live presence"
                  description="Availability and custom status updates apply immediately once League Client connects."
                />
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="Availability">
              {AVAILABILITY_OPTIONS.map(({ value, label, color }) => {
                const selected = state?.availability === value;
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={!connected || activeAction !== ''}
                    onClick={() => void runAction('presence', `Availability set to ${label}.`, () => lcuSetAvailability(value))}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                      selected
                        ? 'bg-cyan-500/15 border-cyan-400/45 text-slate-50'
                        : 'bg-white/[0.03] border-white/[0.08] hover:bg-white/[0.06] text-slate-300'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <label htmlFor="qol-status-input" className="font-semibold uppercase tracking-wider">Custom status</label>
                <span className="tabular-nums">{statusMessage.length}/255</span>
              </div>
              <div className="flex gap-2">
                <input
                  id="qol-status-input"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-slate-50 text-xs focus:outline-none focus:border-cyan-400/50"
                  value={statusMessage}
                  maxLength={255}
                  disabled={!connected}
                  placeholder="What should friends see?"
                  onChange={(event) => setStatusMessage(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void runAction('status', 'Status message updated.', () => lcuSetStatusMessage(statusMessage.trim()));
                  }}
                />
                <button
                  type="button"
                  className="ro-btn-primary px-3 py-2 text-xs rounded-xl cursor-pointer shrink-0 disabled:opacity-50"
                  aria-label="Save custom status"
                  disabled={!connected || !statusMessage.trim() || activeAction === 'status'}
                  onClick={() => void runAction('status', 'Status message updated.', () => lcuSetStatusMessage(statusMessage.trim()))}
                >
                  {activeAction === 'status' ? <Loader2 className="animate-spin h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </WorkspaceSection>

          <WorkspaceSection
            eyebrow="ACTIVE ENGINE"
            title="Engine status & safety"
            id="qol-safety-heading"
            actions={
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-cyan-500/15 text-[11px] font-semibold text-cyan-200 tabular-nums">
                {[preferences.grindMode, preferences.autoAccept, preferences.autoPlayAgain, preferences.autoHonor, preferences.autoClaimRewards].filter(Boolean).length} armed
              </span>
            }
          >
            <div className="space-y-3">
              {/* Compact 2x2 Engine Status Grid */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="px-3 py-2 rounded-xl bg-white/[0.035] flex items-center justify-between gap-2">
                  <span className="text-slate-400">Auto Accept</span>
                  <strong className={preferences.autoAccept ? 'text-emerald-300' : 'text-slate-500'}>
                    {preferences.autoAccept ? 'Ready' : 'Off'}
                  </strong>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white/[0.035] flex items-center justify-between gap-2">
                  <span className="text-slate-400">Play Again</span>
                  <strong className={preferences.autoPlayAgain || preferences.grindMode ? 'text-emerald-300' : 'text-slate-500'}>
                    {preferences.autoPlayAgain || preferences.grindMode ? 'Ready' : 'Off'}
                  </strong>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white/[0.035] flex items-center justify-between gap-2">
                  <span className="text-slate-400">Auto Honor</span>
                  <strong className={preferences.autoHonor || preferences.grindMode ? 'text-rose-300' : 'text-slate-500'}>
                    {preferences.autoHonor || preferences.grindMode ? 'Ready' : 'Off'}
                  </strong>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white/[0.035] flex items-center justify-between gap-2">
                  <span className="text-slate-400">Claim Rewards</span>
                  <strong className={preferences.autoClaimRewards || preferences.grindMode ? 'text-cyan-300' : 'text-slate-500'}>
                    {preferences.autoClaimRewards || preferences.grindMode ? 'Ready' : 'Off'}
                  </strong>
                </div>
              </div>

              {inChampSelect && (
                <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs space-y-2">
                  <div className="flex items-center gap-2 text-rose-300 font-bold">
                    <Swords size={14} />
                    <span>Champion select is live</span>
                  </div>
                  <p className="text-slate-400 text-[11px]">
                    Open the live draft workspace or apply a standard queue dodge.
                  </p>
                  <div className="flex gap-2 pt-1">
                    {onOpenLive && (
                      <button type="button" className="btn-primary text-xs px-3 py-1.5 cursor-pointer" onClick={onOpenLive}>
                        <Swords size={13} className="inline mr-1" /> Open live draft
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-danger text-xs px-3 py-1.5 cursor-pointer"
                      onClick={() => setConfirmAction({
                        open: true,
                        title: 'Dodge this champion select?',
                        message: 'League will apply standard queue dodge penalties. This action cannot be undone.',
                        actionLabel: 'Dodge game',
                        danger: true,
                        onConfirm: () => {
                          setConfirmAction(null);
                          void runAction('dodge', 'Dodge request sent to League.', lcuDodge);
                        },
                      })}
                    >
                      <CircleStop size={13} className="inline mr-1" /> Dodge game
                    </button>
                  </div>
                </div>
              )}

              {customSession && customQuitAvailable && !inChampSelect && (
                <div className="p-3 rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-xs space-y-2">
                  <div className="text-cyan-300 font-bold">Custom or practice session</div>
                  <p className="text-slate-400 text-[11px]">Leave the custom lobby without sending a dodge penalty.</p>
                  <button
                    type="button"
                    className="btn-danger text-xs px-3 py-1.5 cursor-pointer inline-flex items-center gap-1.5"
                    disabled={activeAction !== ''}
                    onClick={() => void runAction('quit-custom', 'Custom session closed.', lcuQuitCustomSession)}
                  >
                    {activeAction === 'quit-custom' ? <Loader2 size={13} className="animate-spin" /> : <CircleStop size={13} />}
                    <span>{activeAction === 'quit-custom' ? 'Closing…' : 'Quit custom'}</span>
                  </button>
                </div>
              )}

              {postGame && (
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-2.5">
                  <div className="text-xs font-bold text-slate-50 flex items-center gap-1.5">
                    <Sparkles size={13} className="text-cyan-300" />
                    <span>Post-game actions</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-primary text-xs px-3 py-1.5 cursor-pointer inline-flex items-center gap-1.5"
                      disabled={activeAction !== ''}
                      onClick={() => void runAction('play-again', 'Returning to lobby.', lcuPlayAgain)}
                    >
                      {activeAction === 'play-again' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                      <span>{activeAction === 'play-again' ? 'Returning…' : 'Play again'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary text-xs px-3 py-1.5 cursor-pointer inline-flex items-center gap-1.5"
                      disabled={activeAction !== ''}
                      onClick={() => void loadHonorBallot()}
                    >
                      {activeAction === 'honor-load' ? <Loader2 size={13} className="animate-spin" /> : <Heart size={13} />}
                      <span>{activeAction === 'honor-load' ? 'Loading ballot…' : 'Load honor ballot'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary text-xs px-3 py-1.5 cursor-pointer inline-flex items-center gap-1.5"
                      disabled={activeAction !== ''}
                      onClick={() => void runAction('rewards', 'Event rewards checked.', lcuClaimEventRewards)}
                    >
                      {activeAction === 'rewards' ? <Loader2 size={13} className="animate-spin" /> : <Gift size={13} />}
                      <span>{activeAction === 'rewards' ? 'Claiming…' : 'Claim rewards'}</span>
                    </button>
                  </div>
                  {honorBallot && (
                    <div className="pt-2 border-t border-white/5 space-y-1">
                      <span className="text-[11px] text-slate-400 block uppercase font-semibold">Eligible Players</span>
                      {[...(honorBallot.eligibleAllies || []), ...(honorBallot.eligibleOpponents || [])].length === 0 ? (
                        <EmptyState
                          size="compact"
                          icon={Heart}
                          title="No eligible players"
                          description="League returned an empty honor ballot for this post-game session."
                        />
                      ) : (
                        [...(honorBallot.eligibleAllies || []), ...(honorBallot.eligibleOpponents || [])].map((player) => (
                          <button
                            type="button"
                            key={player.puuid}
                            disabled={activeAction !== ''}
                            onClick={() => void honorPlayerAction(player)}
                            className="w-full flex items-center justify-between p-2 rounded-lg bg-white/[0.02] hover:bg-white/[0.05] text-xs text-left cursor-pointer"
                          >
                            <span>
                              <strong className="text-slate-50 block">{player.summonerName}</strong>
                              <small className="text-slate-400">{player.championName}</small>
                            </span>
                            <Heart size={14} className="text-rose-400" />
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="px-3 py-2.5 rounded-xl bg-white/[0.035] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.75)]' : 'bg-slate-500'}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-50 truncate">
                      {connected ? `Phase: ${formatPhaseLabel(phase)}` : 'Connect League to unlock'}
                    </div>
                  </div>
                </div>
                {onOpenPlayFlow && (
                  <button
                    type="button"
                    onClick={onOpenPlayFlow}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer shrink-0"
                  >
                    <span>Open Draft Monitor</span>
                    <ArrowRight size={12} />
                  </button>
                )}
              </div>

              <details className="qol-disclosure">
                <summary className="cursor-pointer text-xs font-semibold text-slate-300 hover:text-slate-50 flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-cyan-300" />
                  <span>Reviewed client utilities</span>
                </summary>
                <div className="qol-disclosure__body mt-3">
                  <SafeToolsPanel />
                </div>
              </details>
            </div>
          </WorkspaceSection>
        </div>
      </div>
    </div>
  );
}
