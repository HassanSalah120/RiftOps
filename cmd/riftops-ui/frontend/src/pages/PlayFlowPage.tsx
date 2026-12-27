import { runReviewedOperation } from '../lib/reviewedOperation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Ban, BookOpen, CheckCircle2, GitBranch, Loader2, Play,
  Pencil, RefreshCw, Rocket, ShieldCheck, Sparkles, Square, Swords, WifiOff, X, Zap,
} from 'lucide-react';
import {
  ddChampionIcon,
  ddChampionSplash,
  fetchDDragonVersion, fetchLCUAvailableQueues,
  fetchLCULobby, fetchLCUChampSelect, fetchLCURunePages, launchGame, launchLCULeague,
  fetchQoLPreferences, lcuAutoAccept, lcuAutoRequeue, lcuAutoRoles, lcuCustomStart, lcuStopQueue,
  saveQoLPreferences, updateLCUChampSelectSelection, fetchLCUMatchmakingDiagnostics, fetchLCULeaverRestrictions,
  fetchLCUCustomGames, refreshLCUCustomGames, actOnLCULobbyInvitation, previewExpandedReviewedOperation,
  fetchPlayFlowRuntime, startPlayFlowRuntime, stopPlayFlowRuntime,
} from '../api';
import type { ArenaPriorityItem, DDChampion, LCUAvailableQueue, LCULobby, LCURunePage, MatchmakingDiagnostics, LeaverRestrictionStatus, PlayFlowCycleMode, PlayFlowPreferences, PlayFlowRuntimeStatus, CustomGamesDirectory } from '../api';
import { loadChampionCatalog } from '../lib/leagueCatalog';
import { draftQueueId, localAssignedPosition, normalizeChampSelectSession, rolePickPlanFor } from '../lib/champSelectFlow';
import { useClashView } from '../hooks/useClashView';
import { formatKnownQueue } from '../lib/liveSession';
import type { PickOrderSwapTarget, PickRole, RolePickPlan } from '../lib/champSelectFlow';
import RunePageEditor from '../components/RunePageEditor';
import BuildPlanner from '../components/BuildPlanner';
import GlassSelect from '../components/GlassSelect';
import PreparationPanel from '../components/PreparationPanel';
import { ActionFeedback, type FeedbackState } from '../components/DesignPrimitives';
import ReviewOperationModal, { type ReviewOperationData } from '../components/ReviewOperationModal';
import { PRACTICE_TOOL_QUEUE_ID, queueStartMode } from '../lib/playFlowQueue';
import { recommendedRoleQuestSpells, roleQuestPlan } from '../lib/roleQuest';
import { shouldUseArenaBravery } from '../lib/arenaBravery';
import { arenaEventKey, arenaEventLabel } from '../lib/arenaTelemetry';
import type { BuildPlan } from '../lib/buildPlanner';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { DraftExecutionMonitor } from '../components/DraftExecutionMonitor';
import { draftIntent } from '../lib/draftIntent';
import {
  ARAMPriorityEditor, ArenaPriorityEditor, ChampionPicker, QueuePicker,
  SwitchRow, TimingControl,
} from '../components/PlayFlowControls';
import {
  OFFLINE_FALLBACK_QUEUES, ROLE_OPTIONS, createConfiguredLobby, findQueue, isARAMQueue, isPracticeQueue,
  isRolelessQueue, lobbyIsCustom, queueLabel, roleLabel, sortQueues, type TimingMode,
} from '../lib/playFlowHelpers';
import '../styles/playPage.css';
import { errorMessage } from '../lib/errors';
import { DisabledHint } from '../components/StatePrimitives';

type ToastFn = (message: string, type?: 'info' | 'success' | 'error') => void;

type PrefsSaveState = 'saved' | 'saving' | 'local';

const PICK_ROLES: PickRole[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const EMPTY_ROLE_PICK_PLAN: RolePickPlan = { pickChampionId: 0, fallbackPickChampionId: 0, pickRunePageId: 0, fallbackPickRunePageId: 0 };

const STORAGE_KEY = 'riftops.playFlow';
const MAX_AUTO_ACCEPT_DELAY_SECONDS = 8;
const PICK_ORDER_TARGETS: PickOrderSwapTarget[] = ['latest', 'pick-1', 'pick-2', 'pick-3', 'pick-4', 'pick-5'];

function formatPlayFlowPhase(rawPhase: string): string {
  if (!rawPhase || rawPhase === 'None' || rawPhase === 'Disconnected') return 'Not queued';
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

function normalizeRolePickPlans(value: unknown): Partial<Record<PickRole, RolePickPlan>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const plans: Partial<Record<PickRole, RolePickPlan>> = {};
  for (const role of PICK_ROLES) {
    const raw = (value as Record<string, unknown>)[role];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const numberValue = (key: keyof RolePickPlan) => {
      const number = Number(record[key]);
      return Number.isSafeInteger(number) && number >= 0 ? number : 0;
    };
    plans[role] = {
      pickChampionId: numberValue('pickChampionId'),
      fallbackPickChampionId: numberValue('fallbackPickChampionId'),
      pickRunePageId: numberValue('pickRunePageId'),
      fallbackPickRunePageId: numberValue('fallbackPickRunePageId'),
    };
  }
  return plans;
}

type FlowPrefs = {
  primaryRole: string;
  secondaryRole: string;
  pickChampionId: number;
  fallbackPickChampionId: number;
  banChampionId: number;
  fallbackBanChampionId: number;
  pickRunePageId: number;
  fallbackPickRunePageId: number;
  pickTimingMode: TimingMode;
  pickTimingSeconds: number;
  banTimingMode: TimingMode;
  banTimingSeconds: number;
  selectedQueue: number;
  autoRoles: boolean;
  autoQueue: boolean;
  autoAccept: boolean;
  autoAcceptDelaySeconds: number;
  autoAcceptRandomDelay: boolean;
  autoBan: boolean;
  autoPick: boolean;
  roleAwarePicks: boolean;
  rolePickPlans: Partial<Record<PickRole, RolePickPlan>>;
  autoPickOrderToLast: boolean;
  autoPickOrderTarget: PickOrderSwapTarget;
  instantLock: boolean;
  arenaBraveryPick: boolean;
  arenaPickPriority: ArenaPriorityItem[];
  aramChampionPriority: number[];
};

function loadPrefs(): FlowPrefs {
  const defaults: FlowPrefs = {
    primaryRole: 'TOP', secondaryRole: 'FILL', pickChampionId: 0, fallbackPickChampionId: 0,
    banChampionId: 0, fallbackBanChampionId: 0, pickRunePageId: 0, fallbackPickRunePageId: 0,
    pickTimingMode: 'immediate', pickTimingSeconds: 2,
    banTimingMode: 'immediate', banTimingSeconds: 2,
    selectedQueue: 0,
    autoRoles: true, autoQueue: true, autoAccept: true, autoAcceptDelaySeconds: 0, autoAcceptRandomDelay: false, autoBan: true, autoPick: true, roleAwarePicks: false, rolePickPlans: {}, autoPickOrderToLast: false, autoPickOrderTarget: 'latest', instantLock: false,
    arenaBraveryPick: false,
    arenaPickPriority: [{ type: 'firstAvailable' }], aramChampionPriority: [],
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<FlowPrefs>;
      return {
        ...defaults,
        ...stored,
        roleAwarePicks: stored.roleAwarePicks === true,
        rolePickPlans: normalizeRolePickPlans(stored.rolePickPlans),
        autoPickOrderTarget: PICK_ORDER_TARGETS.includes(stored.autoPickOrderTarget as PickOrderSwapTarget) ? stored.autoPickOrderTarget as PickOrderSwapTarget : defaults.autoPickOrderTarget,
        autoAcceptDelaySeconds: Math.max(0, Math.min(MAX_AUTO_ACCEPT_DELAY_SECONDS, Number(stored.autoAcceptDelaySeconds) || 0)),
        pickTimingSeconds: (stored.pickTimingMode || defaults.pickTimingMode) === 'last-second' ? Math.max(1, Math.min(60, Number(stored.pickTimingSeconds ?? defaults.pickTimingSeconds) || 1)) : Math.max(0, Math.min(60, Number(stored.pickTimingSeconds ?? defaults.pickTimingSeconds) || 0)),
        banTimingSeconds: (stored.banTimingMode || defaults.banTimingMode) === 'last-second' ? Math.max(1, Math.min(60, Number(stored.banTimingSeconds ?? defaults.banTimingSeconds) || 1)) : Math.max(0, Math.min(60, Number(stored.banTimingSeconds ?? defaults.banTimingSeconds) || 0)),
        arenaPickPriority: Array.isArray(stored.arenaPickPriority) ? stored.arenaPickPriority.slice(0, 12) : defaults.arenaPickPriority,
        aramChampionPriority: Array.isArray(stored.aramChampionPriority) ? stored.aramChampionPriority.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 12) : [],
      };
    }
  } catch { /* Defaults are fine when storage is unavailable. */ }
  return defaults;
}

export default function PlayFlowPage({ showToast: publishToast, onOpenLive, remoteClient = false }: { showToast: ToastFn; onOpenLive?: () => void; remoteClient?: boolean }) {
  const { connected, qol, gameflowSession, pageVisible, realtimeInterval } = useLCUConnection();
  const clash = useClashView();
  const [prefs, setPrefs] = useState<FlowPrefs>(loadPrefs);
  const phase = connected ? (qol?.phase || '') : '';
  const [champQueueId, setChampQueueId] = useState(0);
  const [autoMode, setAutoMode] = useState(false);
  const [flowMode, setFlowMode] = useState<'manual' | 'full-auto'>('manual');
  const [cycleMode, setCycleMode] = useState<PlayFlowCycleMode>('single');
  const [runtimeStatus, setRuntimeStatus] = useState<PlayFlowRuntimeStatus>({
    active: false,
    cycleMode: 'single',
    stage: 'idle',
    message: 'Choose how you want to start.',
    updatedAt: new Date(0).toISOString(),
  });
  const [launching, setLaunching] = useState(false);
  const [acting, setActing] = useState('');
  const [version, setVersion] = useState('15.1.1');
  const [champions, setChampions] = useState<Record<number, DDChampion>>({});
  const [pickQuery, setPickQuery] = useState('');
  const [fallbackPickQuery, setFallbackPickQuery] = useState('');
  const [banQuery, setBanQuery] = useState('');
  const [fallbackBanQuery, setFallbackBanQuery] = useState('');
  const [queues, setQueues] = useState<LCUAvailableQueue[]>([]);
  const [lobby, setLobby] = useState<LCULobby | null>(null);
  const [runePages, setRunePages] = useState<LCURunePage[]>([]);
  const [runeEditorOpen, setRuneEditorOpen] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [configureTab, setConfigureTab] = useState<'automation' | 'draft' | 'helpers'>('automation');
  const [draftPlanMode, setDraftPlanMode] = useState<'rift' | 'aram' | 'arena'>('rift');
  const [rolePlanEditorRole, setRolePlanEditorRole] = useState<PickRole>('TOP');
  const [prefsSaveState, setPrefsSaveState] = useState<PrefsSaveState>('saved');
  const [detectedRole, setDetectedRole] = useState<string | null>(null);
  const [savedBuildPlan, setSavedBuildPlan] = useState<BuildPlan | null>(null);
  const [matchmaking, setMatchmaking] = useState<MatchmakingDiagnostics | null>(null);
  const [restrictions, setRestrictions] = useState<LeaverRestrictionStatus | null>(null);
  const [customDirectory, setCustomDirectory] = useState<CustomGamesDirectory | null>(null);
  const [customReview, setCustomReview] = useState<ReviewOperationData | null>(null);
  const [passwordGame, setPasswordGame] = useState<{ game: CustomGamesDirectory['games'][number]; asSpectator: boolean } | null>(null);
  const [customPassword, setCustomPassword] = useState('');
  const [preparingCustomJoin, setPreparingCustomJoin] = useState(false);
  const customJoinLock = useRef(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const closePassword = () => { if (!customJoinLock.current) { setPasswordGame(null); setCustomPassword(''); } };
  const passwordDialogRef = useDialogFocus<HTMLDivElement>(Boolean(passwordGame), closePassword, passwordInputRef);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const prefsTouchedRef = useRef(false);

  const showToast = useCallback<ToastFn>((message, type = 'info') => {
    setFeedback({ tone: type === 'success' ? 'success' : type === 'error' ? 'error' : 'info', message });
    publishToast(message, type);
  }, [publishToast]);

  // Practice Tool is a custom lobby on a dedicated queue; creating it goes
  // through the dedicated payload path on the backend.
  const isPracticeSelection = prefs.selectedQueue === PRACTICE_TOOL_QUEUE_ID;

  // General phase guards are separate from the server-confirmed draft state.
  const roleLoadoutRef = useRef('');
  const detectedRoleRef = useRef<string | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const queuesRef = useRef(queues);
  queuesRef.current = queues;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { /* Optional preference. */ }
  }, [prefs]);

  useEffect(() => {
    if (!pageVisible) return undefined;
    let cancelled = false;
    const refreshRuntime = () => {
      void fetchPlayFlowRuntime().then((status) => {
        if (cancelled) return;
        setRuntimeStatus((previous) => JSON.stringify(previous) === JSON.stringify(status) ? previous : status);
        setAutoMode(status.active);
        if (status.active) {
          setFlowMode('full-auto');
          setCycleMode(status.cycleMode);
        }
      }).catch(() => {
        if (!cancelled) setAutoMode(false);
      });
    };
    refreshRuntime();
    const interval = window.setInterval(refreshRuntime, autoMode ? 750 : 2500);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [autoMode, pageVisible]);

  // Match-flow switches are shared with the background QoL manager. Hydrate
  // only those shared fields from its durable store; the rest of the drawer
  // remains local to the Play & Queue workflow.
  useEffect(() => {
    if (remoteClient) return undefined;
    let cancelled = false;
    void fetchQoLPreferences().then((stored) => {
      if (cancelled || prefsTouchedRef.current) return;
      if (stored.playFlow) {
        setPrefs((current) => ({ ...current, ...stored.playFlow }));
        setPrefsSaveState('saved');
        return;
      }
      // Existing installs only have the legacy localStorage policy. Send it
      // through the backend once so future edits and other tools use the same
      // validated copy without breaking that compatibility path.
      setPrefsSaveState('saving');
      void saveQoLPreferences({ playFlow: prefsRef.current }).then((saved) => {
        if (!cancelled && saved.playFlow) setPrefs((current) => ({ ...current, ...saved.playFlow }));
        if (!cancelled) setPrefsSaveState('saved');
      }).catch(() => {
        if (!cancelled) setPrefsSaveState('local');
      });
    }).catch(() => {
      // The local Play & Queue preferences remain usable while the backend is unavailable.
    });
    return () => { cancelled = true; };
  }, [remoteClient]);

  useEffect(() => {
    if (!configureOpen) return undefined;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawerCloseRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('.ro-glass-select__menu')) return;
        event.preventDefault();
        setConfigureOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      restoreFocusRef.current?.focus();
      restoreFocusRef.current = null;
    };
  }, [configureOpen]);

  // Load the client's game-mode list whenever a League connection appears.
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    void fetchLCUAvailableQueues().then((available) => {
      if (!cancelled) setQueues(sortQueues(available.filter((queue) => Number(queue.id) > 0)));
    }).catch(() => { /* The dropdown falls back to manual entry. */ });
    return () => { cancelled = true; };
  }, [connected]);

  // The selected dropdown is only intent. League's current lobby remains the
  // authority for whether a custom game can actually be started.
  useEffect(() => {
    if (!connected || phase !== 'Lobby') {
      setLobby(null);
      return;
    }
    if (!pageVisible) return;
    let cancelled = false;
    const refreshLobby = () => {
      void fetchLCULobby().then((value) => {
        if (!cancelled) setLobby(value);
      }).catch(() => {
        if (!cancelled) setLobby(null);
      });
    };
    refreshLobby();
    const interval = window.setInterval(refreshLobby, 1250);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [connected, pageVisible, phase]);

  useEffect(() => {
    if (!connected || remoteClient) {
      setMatchmaking(null);
      setRestrictions(null);
      return;
    }
    if (!pageVisible) return;
    let cancelled = false;
    const refreshSafety = () => {
      void Promise.all([
        fetchLCUMatchmakingDiagnostics().catch(() => null),
        fetchLCULeaverRestrictions().catch(() => null),
      ]).then(([queue, leaver]) => {
        if (cancelled) return;
        setMatchmaking(queue);
        setRestrictions(leaver);
      });
    };
    refreshSafety();
    const interval = window.setInterval(refreshSafety, phase === 'Matchmaking' || phase === 'ReadyCheck' ? 2000 : 8000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [connected, pageVisible, phase, remoteClient]);

  useEffect(() => {
    if (!connected || !pageVisible) return;
    let cancelled = false;
    const refreshRunes = () => {
      void fetchLCURunePages().then((pages) => {
        if (!cancelled) setRunePages(pages);
      }).catch(() => {
        // Keep the last known pages. The LCU briefly returns 404 while
        // switching phases and clearing the dropdown makes fallback picks
        // look unconfigured even though the pages still exist.
      });
    };
    refreshRunes();
    const interval = window.setInterval(refreshRunes, phase === 'ChampSelect' ? 5000 : 30000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [connected, pageVisible, phase]);

  useEffect(() => {
    void (async () => {
      const [ddVersion, ddChampions] = await Promise.all([
        fetchDDragonVersion().catch(() => ({ version: '15.1.1' })),
        loadChampionCatalog(),
      ]);
      setVersion(ddVersion.version || '15.1.1');
      const mapped: Record<number, DDChampion> = {};
      Object.values(ddChampions).forEach((champ) => { mapped[Number(champ.key)] = champ; });
      setChampions(mapped);
    })();
  }, []);

  const update = <K extends keyof FlowPrefs>(key: K, value: FlowPrefs[K]) => {
    prefsTouchedRef.current = true;
    setPrefsSaveState('saving');
    setPrefs((current) => ({ ...current, [key]: value }));
    const sharedPatch = key === 'autoAccept'
      ? { autoAccept: value as boolean }
      : key === 'autoQueue'
        ? { autoStartQueue: value as boolean }
        : key === 'autoAcceptDelaySeconds'
          ? { autoAcceptDelaySeconds: Math.max(0, Math.min(MAX_AUTO_ACCEPT_DELAY_SECONDS, Math.trunc(Number(value) || 0))) }
          : key === 'autoAcceptRandomDelay'
            ? { autoAcceptRandomDelay: value as boolean }
            : {};
    const playFlowPatch = { [key]: value } as Partial<PlayFlowPreferences>;
    void saveQoLPreferences({ ...sharedPatch, playFlow: playFlowPatch })
      .then((saved) => {
        if (saved.playFlow) setPrefs((current) => ({ ...current, ...saved.playFlow }));
        setPrefsSaveState('saved');
      })
      .catch(() => {
        setPrefsSaveState('local');
        showToast('Play & Queue was saved locally, but backend sync is unavailable.', 'error');
      });
  };

  const updateRolePickPlan = <K extends keyof RolePickPlan>(key: K, value: RolePickPlan[K]) => {
    const plans = prefsRef.current.rolePickPlans || {};
    const current = plans[rolePlanEditorRole] || EMPTY_ROLE_PICK_PLAN;
    update('rolePickPlans', {
      ...plans,
      [rolePlanEditorRole]: { ...current, [key]: value },
    });
  };

  const runStep = useCallback(async (key: string, action: () => Promise<unknown>, success: string) => {
    setActing(key);
    try {
      await action();
      showToast(success, 'success');
      return true;
    } catch (reason) {
      showToast(errorMessage(reason, 'The League client rejected that step.'), 'error');
      return false;
    } finally {
      setActing('');
    }
  }, [showToast]);

  const applyRoleQuestLoadout = useCallback(async (notify = true, roleOverride?: string | null): Promise<boolean> => {
    const role = roleOverride || detectedRoleRef.current || prefsRef.current.primaryRole;
    const spells = recommendedRoleQuestSpells(role);
    if (!spells) {
      if (notify) showToast('RiftOps needs a confirmed Top lane assignment before applying Flash + Teleport.', 'info');
      return false;
    }
    if (notify) setActing('role-quest');
    try {
      await updateLCUChampSelectSelection({ spell1Id: spells.spell1Id, spell2Id: spells.spell2Id });
      if (notify) showToast(`Role quest loadout ready: ${spells.spell1Name} + ${spells.spell2Name}.`, 'success');
      return true;
    } catch (reason) {
      if (notify) showToast(errorMessage(reason, 'League rejected the role quest spell loadout.'), 'error');
      return false;
    } finally {
      if (notify) setActing('');
    }
  }, [showToast]);

  useEffect(() => {
    if (!connected || phase !== 'ChampSelect') {
      detectedRoleRef.current = null;
      setDetectedRole(null);
      setChampQueueId(0);
      return undefined;
    }
    if (!pageVisible) return undefined;
    let cancelled = false;
    const refreshChampSelect = async () => {
      try {
        const session = normalizeChampSelectSession(await fetchLCUChampSelect());
        if (cancelled) return;
        setChampQueueId(Number(session.queueId) || 0);
        const assignedRole = localAssignedPosition(session);
        detectedRoleRef.current = assignedRole;
        setDetectedRole(assignedRole);
      } catch {
        // Keep the latest known role until phase leaves ChampSelect.
      }
    };
    void refreshChampSelect();
    const interval = window.setInterval(() => void refreshChampSelect(), realtimeInterval);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [connected, pageVisible, phase, realtimeInterval]);
  const launchLeague = async () => {
    setLaunching(true);
    try {
      if (remoteClient) await launchLCULeague();
      else await launchLCULeague().catch(() => launchGame('league'));
      showToast('League is launching.', 'success');
    } catch (reason) {
      showToast(errorMessage(reason, 'Could not start League of Legends.'), 'error');
    } finally {
      setLaunching(false);
    }
  };

  const effectiveQueues = queues.length > 0 ? queues : (!connected ? OFFLINE_FALLBACK_QUEUES : queues);
  const selectedQueue = findQueue(prefs.selectedQueue, effectiveQueues);
  const selectedQueueID = prefs.selectedQueue || Number(lobby?.gameConfig?.queueId || 0);
  const effectiveQueue = selectedQueue || (selectedQueueID > 0 ? {
    id: selectedQueueID,
    name: '',
    gameMode: lobby?.gameConfig?.gameMode,
    mapId: lobby?.gameConfig?.mapId,
  } : undefined);
  const selectedStartMode = queueStartMode(prefs.selectedQueue, effectiveQueues);
  const isCustomSelection = selectedStartMode === 'custom';

  useEffect(() => {
    if (!connected || remoteClient || !isCustomSelection) {
      setCustomDirectory(null);
      return undefined;
    }
    if (!pageVisible) return undefined;
    let cancelled = false;
    const load = () => {
      void fetchLCUCustomGames()
        .then((value) => { if (!cancelled) setCustomDirectory(value); })
        .catch(() => { if (!cancelled) setCustomDirectory(null); });
    };
    load();
    const interval = window.setInterval(load, 10000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [connected, isCustomSelection, pageVisible, remoteClient]);

  const nestedQueue = gameflowSession?.gameData?.queue;
  const sessionQueue = nestedQueue && typeof nestedQueue === 'object'
    ? Number((nestedQueue as { id?: unknown }).id) || 0
    : 0;
  const draftQueueID = draftQueueId([champQueueId, sessionQueue, qol?.queueId, lobby?.gameConfig?.queueId], prefs.selectedQueue);
  const draftQueue = findQueue(draftQueueID, effectiveQueues) || (draftQueueID > 0 ? { id: draftQueueID } as LCUAvailableQueue : undefined);
  const isArenaSelection = shouldUseArenaBravery(true, draftQueue || draftQueueID);
  const isARAMSelection = isARAMQueue(draftQueue || draftQueueID);
  useEffect(() => {
    setDraftPlanMode(isArenaSelection ? 'arena' : isARAMSelection ? 'aram' : 'rift');
  }, [isArenaSelection, isARAMSelection]);
  const selectedArenaEvent = isArenaSelection ? arenaEventLabel(arenaEventKey(effectiveQueue || selectedQueueID)) : '';
  const champSelectLive = connected && phase === 'ChampSelect';
  const roleQuestUnavailable = champSelectLive && (isCustomSelection || isPracticeSelection || isRolelessQueue(selectedQueueID) || isArenaSelection || isARAMSelection);
  const roleQuestWaitingForAssignment = champSelectLive && !roleQuestUnavailable && !detectedRole;
  const selectedRoleQuest = roleQuestWaitingForAssignment || roleQuestUnavailable ? null : roleQuestPlan(detectedRole || prefs.primaryRole);
  const selectedRoleQuestSpells = roleQuestWaitingForAssignment || roleQuestUnavailable ? null : recommendedRoleQuestSpells(detectedRole || prefs.primaryRole);
  const editorRolePlan = rolePickPlanFor(rolePlanEditorRole, prefs.rolePickPlans) || EMPTY_ROLE_PICK_PLAN;
  const editorPickChampionId = prefs.roleAwarePicks ? editorRolePlan.pickChampionId : prefs.pickChampionId;
  const editorFallbackPickChampionId = prefs.roleAwarePicks ? editorRolePlan.fallbackPickChampionId : prefs.fallbackPickChampionId;
  const editorPickRunePageId = prefs.roleAwarePicks ? editorRolePlan.pickRunePageId : prefs.pickRunePageId;
  const editorFallbackPickRunePageId = prefs.roleAwarePicks ? editorRolePlan.fallbackPickRunePageId : prefs.fallbackPickRunePageId;
  const availableRunePages = Array.from(new Map(
    runePages
      .filter((page) => Number.isSafeInteger(page.id) && page.id > 0 && page.id !== 0xffffffff)
      .map((page) => [page.id, page]),
  ).values());
  const editableRunePages = availableRunePages.filter((page) => page.isEditable !== false);
  const currentRunePage = availableRunePages.find((page) => page.current || page.isActive)
    || availableRunePages.find((page) => page.id === editorPickRunePageId)
    || editableRunePages[0]
    || null;
  const configuredRolePlans = PICK_ROLES.filter((role) => {
    const plan = rolePickPlanFor(role, prefs.rolePickPlans);
    return Boolean(plan?.pickChampionId || plan?.fallbackPickChampionId);
  }).length;
  const championLabel = (id: number) => (id > 0 ? champions[id]?.name || `Champion ${id}` : '');
  const arenaNames = prefs.arenaPickPriority.flatMap((item) => {
    if (item.type === 'bravery') return ['Bravery'];
    if (item.type === 'champion') {
      const name = championLabel(item.championId);
      return name ? [name] : [];
    }
    return [];
  });
  const draftMode = isARAMSelection ? 'aram' : isArenaSelection ? 'arena' : 'rift';
  const intent = draftIntent({
    mode: draftMode,
    autoPick: prefs.autoPick,
    autoBan: prefs.autoBan,
    pickNames: isARAMSelection
      ? prefs.aramChampionPriority.map(championLabel).filter(Boolean)
      : isArenaSelection
        ? arenaNames
        : [championLabel(prefs.pickChampionId), championLabel(prefs.fallbackPickChampionId)].filter(Boolean),
    banNames: [championLabel(prefs.banChampionId), championLabel(prefs.fallbackBanChampionId)].filter(Boolean),
    roleAware: prefs.roleAwarePicks && draftMode === 'rift',
  });
  const rulesNote = flowMode === 'full-auto' || autoMode
    ? 'Full Auto starts the queue. The draft card is what gets locked.'
    : 'You start the queue. The draft card is what gets locked.';
  const activeLockout = Boolean(restrictions?.notifications?.some((item) => item.lockoutRemainingMs > 0 || /lockout/i.test(item.type)));
  const activePenalty = Boolean(matchmaking?.lowPriority && matchmaking.lowPriority.penaltySeconds > 0);
  const rankedRestriction = Boolean(restrictions?.ranked && restrictions.ranked.punishedGamesRemaining > 0 && /ranked/i.test(selectedQueue ? queueLabel(selectedQueue) : ''));
  const matchmakingFailure = Boolean(matchmaking && (/^(error|serviceerror|serviceshutdown)$/i.test(matchmaking.state) || (matchmaking.errors?.length ?? 0) > 0));
  const clashLocked = Boolean(clash?.restricted || phase === 'CheckedIntoTournament');
  const queueStartBlocked = activeLockout || activePenalty || rankedRestriction || clashLocked;
  const selectedNeedsRoles = draftQueueID <= 0 || (!isRolelessQueue(draftQueueID) && !isPracticeQueue(draftQueueID) && !isCustomSelection && !isARAMSelection && !isArenaSelection);
  const laneHeadline = selectedNeedsRoles
    ? `${ROLE_OPTIONS.find(([value]) => value === prefs.primaryRole)?.[1] || prefs.primaryRole} / ${ROLE_OPTIONS.find(([value]) => value === prefs.secondaryRole)?.[1] || prefs.secondaryRole}`
    : 'No lane selection';
  const canStartQueue = (phase === 'None' || phase === 'Lobby') && !clashLocked;
  const isLivePhase = phase === 'ChampSelect' || phase === 'GameStart' || phase === 'InProgress' || phase === 'Reconnect';
  const savedQueueLabel = selectedQueue ? queueLabel(selectedQueue) : prefs.selectedQueue > 0 ? (formatKnownQueue(prefs.selectedQueue) || 'Saved queue') : 'Current lobby';
  const liveQueue = findQueue(draftQueueID, effectiveQueues);
  const liveQueueLabel = liveQueue ? queueLabel(liveQueue) : draftQueueID > 0 ? formatKnownQueue(draftQueueID) : '';
  const showingLiveGame = isLivePhase && liveQueueLabel.length > 0;
  const queueHeadline = showingLiveGame ? liveQueueLabel : savedQueueLabel;
  const queueEyebrow = showingLiveGame ? 'This game' : 'Next match';
  const startQueueNote = showingLiveGame && prefs.selectedQueue > 0 && draftQueueID !== prefs.selectedQueue
    ? `Start queue opens ${savedQueueLabel}.`
    : '';
  const primaryActionLabel = autoMode ? 'Stop Full Auto'
    : phase === 'Matchmaking' ? 'Stop queue'
      : phase === 'ReadyCheck' ? 'Accept ready check'
        : isLivePhase ? 'Open Live Game'
          : clashLocked ? 'Clash lock'
          : !canStartQueue ? 'Waiting for League'
            : flowMode === 'full-auto' ? 'Start Full Auto'
              : isCustomSelection ? 'Start game' : 'Start queue';
  const primaryActionDisabled = acting !== '' || (!autoMode && (!connected || (canStartQueue && queueStartBlocked) || (!canStartQueue && phase !== 'Matchmaking' && phase !== 'ReadyCheck' && (!isLivePhase || !onOpenLive))));
  const statusStage = autoMode ? runtimeStatus.stage : runtimeStatus.stage === 'blocked' && canStartQueue ? 'blocked' : phase === 'Matchmaking' ? 'matchmaking' : phase === 'ReadyCheck' ? 'ready-check' : isLivePhase ? 'in-game' : 'idle';
  const statusMessage = autoMode ? runtimeStatus.message
    : !connected ? 'Connect League to start a queue.'
      : phase === 'Matchmaking' ? `Searching${matchmaking?.elapsedSeconds ? ` · ${Math.floor(matchmaking.elapsedSeconds)}s elapsed` : ''}${matchmaking?.estimatedSeconds ? ` · about ${Math.round(matchmaking.estimatedSeconds)}s estimated` : ''}.`
        : phase === 'ReadyCheck' ? 'A match was found. Respond to the ready check in League or here.'
            : phase === 'ChampSelect' ? 'Champion select is open. The draft card is what RiftOps will lock.'
            : isLivePhase ? 'Your game is in progress. Changes here will apply to a later queue.'
              : clashLocked ? 'Clash has this client locked. Other queues wait until the cup releases it.'
              : !canStartQueue ? `League is ${phase.replaceAll('_', ' ')}. Queue start is unavailable right now.`
                : runtimeStatus.stage === 'blocked' ? runtimeStatus.message
                  : queueStartBlocked ? 'League has a restriction that blocks this queue.'
                    : prefs.selectedQueue <= 0 && !lobby ? 'Pick a queue before starting. Use current lobby only works when League already has one open.'
                    : 'Ready to start.';

  const flushPlayFlowPreferences = async () => {
    const saved = await saveQoLPreferences({ playFlow: prefsRef.current });
    if (saved.playFlow) {
      setPrefs((current) => ({ ...current, ...saved.playFlow }));
      prefsRef.current = { ...prefsRef.current, ...saved.playFlow };
    }
    setPrefsSaveState('saved');
  };

  const waitForSelectedLobby = async (queueID: number) => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const current = await fetchLCULobby().catch(() => null);
      if (current && Number(current.gameConfig?.queueId || 0) === queueID) return current;
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    throw new Error('League did not confirm the selected lobby. Queue start was not sent.');
  };

  const startManualFlow = async () => {
    await flushPlayFlowPreferences();
    let currentLobby = await fetchLCULobby().catch(() => null);
    if (prefsRef.current.selectedQueue > 0 && Number(currentLobby?.gameConfig?.queueId || 0) !== prefsRef.current.selectedQueue) {
      await createConfiguredLobby(prefsRef.current.selectedQueue, queuesRef.current);
      currentLobby = await waitForSelectedLobby(prefsRef.current.selectedQueue);
    }
    if (!currentLobby) throw new Error('Create or select a League lobby before starting.');
    const queueID = Number(currentLobby.gameConfig?.queueId || prefsRef.current.selectedQueue || 0);
    if (queueID <= 0) throw new Error('League did not report a valid lobby queue.');
    const custom = lobbyIsCustom(currentLobby) || queueStartMode(queueID, queuesRef.current) === 'custom';
    const roleBased = !custom && !isPracticeQueue(queueID) && !isRolelessQueue(queueID);
    if (roleBased) await lcuAutoRoles(prefsRef.current.primaryRole, prefsRef.current.secondaryRole);
    if (custom) await lcuCustomStart();
    else await lcuAutoRequeue();
  };

  const handlePrimaryAction = async () => {
    if (autoMode) {
      setActing('runtime-stop');
      try {
        const status = await stopPlayFlowRuntime();
        setRuntimeStatus((previous) => JSON.stringify(previous) === JSON.stringify(status) ? previous : status);
        setAutoMode(false);
      } catch (reason) {
        showToast(errorMessage(reason, 'Full Auto could not stop.'), 'error');
      } finally {
        setActing('');
      }
      return;
    }
    if (phase === 'Matchmaking') {
      await runStep('stop', () => lcuStopQueue(), 'Queue stopped.');
      return;
    }
    if (phase === 'ReadyCheck') {
      await runStep('accept', () => lcuAutoAccept(), 'Ready check accepted.');
      return;
    }
    if (isLivePhase) {
      onOpenLive?.();
      return;
    }
    if (!canStartQueue) return;
    if (!connected) {
      showToast('Connect League before starting.', 'error');
      return;
    }
    if (queueStartBlocked) {
      showToast(clashLocked ? 'Clash has this client locked. Other queues wait until the cup releases it.' : activeLockout ? 'Queue start is blocked by an active League lockout.' : activePenalty ? 'Queue start is blocked by a low-priority penalty.' : 'Ranked is currently restricted for this account.', 'error');
      return;
    }
    setActing('primary-start');
    setFeedback(null);
    try {
      if (flowMode === 'full-auto') {
        await flushPlayFlowPreferences();
        const status = await startPlayFlowRuntime(cycleMode);
        setRuntimeStatus((previous) => JSON.stringify(previous) === JSON.stringify(status) ? previous : status);
        setAutoMode(true);
      } else {
        await startManualFlow();
        setRuntimeStatus((status) => ({ ...status, active: false, stage: 'matchmaking', message: 'Queue started. Saved draft rules will run in champion select.', updatedAt: new Date().toISOString() }));
        onOpenLive?.();
      }
    } catch (reason) {
      const message = errorMessage(reason, 'League rejected the start request.');
      setRuntimeStatus((status) => ({ ...status, active: false, stage: 'blocked', message, updatedAt: new Date().toISOString() }));
      showToast(message, 'error');
    } finally {
      setActing('');
    }
  };

  const reviewCustomJoin = async (game: CustomGamesDirectory['games'][number], asSpectator: boolean, password?: string) => {
    if (customJoinLock.current) return;
    if (game.passwordRequired && !password) { setCustomPassword(''); setPasswordGame({ game, asSpectator }); return; }
    customJoinLock.current = true;
    setPreparingCustomJoin(true);
    try {
      const preview = await previewExpandedReviewedOperation({ kind: 'custom-game-join', customJoin: { gameId: game.id, asSpectator, password } });
      setPasswordGame(null);
      setCustomPassword('');
      setCustomReview({ previewId: preview.id, kind: preview.kind, title: asSpectator ? 'Join custom game as spectator' : 'Join custom game', description: 'Joining may replace your current lobby. Confirm the current game before continuing.', confirmation: preview.confirmation, targetCount: 1, targetLabels: [game.name] });
    } catch (reason) { showToast(errorMessage(reason, 'Could not prepare the custom-game join.'), 'error'); }
    finally { customJoinLock.current = false; setPreparingCustomJoin(false); }
  };

  const confirmCustomReview = async (previewID: string, confirmation: string) => {
    const status = await runReviewedOperation(previewID, confirmation);
    if (status.state !== 'complete') throw new Error(`Operation ${status.state}`);
    setCustomReview(null);
    showToast('Custom game joined.', 'success');
  };

  const activeRulesCount = [
    prefs.autoAccept,
    prefs.autoPick,
    prefs.autoBan && intent.showBanSwitch,
    prefs.roleAwarePicks && !isArenaSelection && !isARAMSelection,
    prefs.autoPickOrderToLast && !isArenaSelection && !isARAMSelection,
    prefs.instantLock && !isArenaSelection && !isARAMSelection,
  ].filter(Boolean).length;
  const pickChamp = editorPickChampionId > 0 ? champions[editorPickChampionId] : undefined;
  const banChamp = prefs.banChampionId > 0 ? champions[prefs.banChampionId] : undefined;

  return (
    <div className="play-command" role="region" aria-label="Play and Queue">
      {!connected && (
        <div className="play-stage__offline">
          <div className="play-stage__offline-lead">
            <span className="play-stage__offline-well" aria-hidden="true">
              <WifiOff className="w-4 h-4" />
            </span>
            <span className="play-stage__offline-copy">
              <strong>Prepare your next match</strong>
              <small>Set your queue and draft preferences while League is offline.</small>
            </span>
          </div>
          <button
            type="button"
            disabled={launching}
            onClick={() => void launchLeague()}
            className="ro-hex-btn ro-hex-btn--primary shrink-0"
          >
            {launching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{launching ? 'Starting…' : 'Launch League'}</span>
          </button>
        </div>
      )}

      {(matchmaking?.errors?.length || matchmakingFailure || activePenalty || activeLockout || rankedRestriction || restrictions?.ranked?.needsAck) ? (
        <section className="play-flow__safety-strip" aria-live="polite">
          {activeLockout && <div className="play-flow__safety-warning"><ShieldCheck className="h-4 w-4" /><span>League reports an active queue lockout. Queue start and Full auto are paused until it clears.</span></div>}
          {activePenalty && <div className="play-flow__safety-warning"><ShieldCheck className="h-4 w-4" /><span>League reports a low-priority penalty with {Math.ceil(matchmaking?.lowPriority?.penaltySeconds || 0)} seconds remaining. Full auto is paused.</span></div>}
          {rankedRestriction && <div className="play-flow__safety-warning"><ShieldCheck className="h-4 w-4" /><span>Ranked is restricted for {restrictions?.ranked?.punishedGamesRemaining || 0} game(s). Choose another queue or wait for the restriction to clear.</span></div>}
          {matchmakingFailure && !matchmaking?.errors?.length && <div className="play-flow__safety-warning"><WifiOff className="h-4 w-4" /><span>League matchmaking reported {matchmaking?.state || 'an error'}; Full auto has been paused.</span></div>}
          {restrictions?.ranked?.needsAck && <div className="play-flow__safety-warning"><ShieldCheck className="h-4 w-4" /><span>Ranked restrictions are active: {restrictions.ranked.punishedGamesRemaining} game(s) remaining.</span></div>}
          {matchmaking?.errors?.map((item) => <div className="play-flow__safety-warning" key={item.id}><WifiOff className="h-4 w-4" /><span>{item.message || item.type}</span></div>)}
        </section>
      ) : null}

      <div className="play-deck-grid">
        {/* Left Command Panel: Match Setup + Visual Draft Strategy */}
        <section className="play-panel" aria-labelledby="play-stage-title">
          <header className="play-match-hero relative overflow-hidden rounded-xl p-4 -mx-1">
            <img
              src={pickChamp ? ddChampionSplash(pickChamp.id, 0) : '/ambient/armory.webp'}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full object-cover object-[center_22%] opacity-25 [mask-image:linear-gradient(to_left,black_35%,transparent)]"
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
            <div className="play-match-hero__identity relative z-10">
              <span className="play-match-hero__emblem" aria-hidden="true">
                {isArenaSelection || isARAMSelection ? <Sparkles className="w-5 h-5" /> : <Swords className="w-5 h-5" />}
              </span>
              <div className="play-match-hero__copy">
                <div className="play-match-hero__meta">
                  <span className="play-match-hero__eyebrow">{queueEyebrow}</span>
                  <span className={`play-phase-badge ${connected ? (autoMode || isLivePhase || phase === 'Matchmaking' ? 'is-live' : 'is-gold') : ''}`}>
                    {connected ? formatPlayFlowPhase(phase) : 'Offline'}
                  </span>
                  <span className="play-phase-badge">{laneHeadline}</span>
                </div>
                <h1 id="play-stage-title" className="play-match-hero__title">{queueHeadline}</h1>
                {startQueueNote ? <p className="text-xs text-cyan-300 mt-0.5">{startQueueNote}</p> : null}
              </div>
            </div>

            {!remoteClient && (
              <div className="play-match-hero__actions relative z-10">
                <button type="button" className="play-rules-trigger" onClick={() => setConfigureOpen(true)}>
                  <Zap className="w-3.5 h-3.5 text-cyan-200" aria-hidden="true" />
                  <span>Draft Rules</span>
                  <span className="play-rules-pill-count">{activeRulesCount} on</span>
                </button>
              </div>
            )}
          </header>

          <ActionFeedback state={feedback} />

          {/* Queue & Lanes Row */}
          <div className={`play-selectors-row ${selectedNeedsRoles ? '' : 'is-single'}`}>
            <div className="play-field-group">
              <span className="play-field-label">Game Mode &amp; Queue</span>
              <QueuePicker
                value={prefs.selectedQueue}
                queues={effectiveQueues}
                offline={!connected && queues.length === 0}
                disabled={autoMode}
                onChange={(queueId) => update('selectedQueue', queueId)}
              />
            </div>

            {selectedNeedsRoles && (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="play-field-group">
                  <span className="play-field-label">Primary Lane</span>
                  <GlassSelect
                    variant="field"
                    layout="grid"
                    columns={2}
                    menuTitle="Primary lane"
                    minMenuWidth={280}
                    value={prefs.primaryRole}
                    onChange={(val) => update('primaryRole', val)}
                    ariaLabel="Primary role"
                    disabled={autoMode}
                    searchable={false}
                    options={ROLE_OPTIONS.map(([value, label]) => ({
                      value,
                      label,
                      accentColor: '#22d3ee',
                      icon: <Swords className="w-3.5 h-3.5 text-cyan-300" />,
                    }))}
                  />
                </div>
                <div className="play-field-group">
                  <span className="play-field-label">Secondary Lane</span>
                  <GlassSelect
                    variant="field"
                    layout="grid"
                    columns={2}
                    menuTitle="Secondary lane"
                    minMenuWidth={280}
                    value={prefs.secondaryRole}
                    onChange={(val) => update('secondaryRole', val)}
                    ariaLabel="Secondary role"
                    disabled={autoMode}
                    searchable={false}
                    options={ROLE_OPTIONS.map(([value, label]) => ({
                      value,
                      label,
                      accentColor: '#22d3ee',
                      icon: <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />,
                    }))}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Dual Tactical Draft Tiles with Champion Splash Wash */}
          <div className="space-y-2.5" aria-label="This draft">
            <div className="play-draft-cards">
              <div className={`play-draft-tile relative overflow-hidden ${prefs.autoPick ? 'is-armed' : ''}`}>
                {pickChamp && (
                  <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
                    <img
                      src={ddChampionSplash(pickChamp.id, 0)}
                      alt=""
                      className="w-full h-full object-cover object-[center_20%] opacity-[0.16] scale-[1.06]"
                    />
                    <div
                      className="absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(90deg, rgba(11,13,24,0.92) 0%, rgba(11,13,24,0.68) 58%, rgba(11,13,24,0.42) 100%)',
                      }}
                    />
                  </div>
                )}
                <div className="play-draft-tile__head relative z-10">
                  <span className="play-draft-tile__kicker">Pick Strategy</span>
                  {!remoteClient && (
                    <button
                      type="button"
                      role="switch"
                      aria-label="Auto-pick"
                      aria-checked={prefs.autoPick}
                      onClick={() => update('autoPick', !prefs.autoPick)}
                      className={`inline-flex items-center gap-2 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                        prefs.autoPick
                          ? 'bg-emerald-500/20 text-emerald-200'
                          : 'bg-white/[0.05] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className={`w-6 h-3.5 rounded-full p-0.5 transition-colors ${prefs.autoPick ? 'bg-emerald-500' : 'bg-white/15'}`}>
                        <span className={`block w-2.5 h-2.5 rounded-full bg-white transition-transform ${prefs.autoPick ? 'translate-x-2.5' : 'translate-x-0'}`} />
                      </span>
                      <span>{prefs.autoPick ? 'On' : 'Off'}</span>
                    </button>
                  )}
                </div>
                <div className="play-draft-tile__body relative z-10">
                  <span className="play-draft-tile__portrait" aria-hidden="true">
                    {pickChamp && version ? (
                      <img src={ddChampionIcon(version, pickChamp.id)} alt="" />
                    ) : (
                      <Swords className="w-4.5 h-4.5" />
                    )}
                  </span>
                  <div className="play-draft-tile__copy">
                    <strong>{intent.pickTitle}</strong>
                    <small>{intent.pickDetail}</small>
                  </div>
                </div>
              </div>

              <div className={`play-draft-tile relative overflow-hidden ${prefs.autoBan && intent.showBanSwitch ? 'is-armed' : ''}`}>
                {banChamp && (
                  <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
                    <img
                      src={ddChampionSplash(banChamp.id, 0)}
                      alt=""
                      className="w-full h-full object-cover object-[center_20%] opacity-[0.16] scale-[1.06]"
                    />
                    <div
                      className="absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(90deg, rgba(11,13,24,0.92) 0%, rgba(11,13,24,0.68) 58%, rgba(11,13,24,0.42) 100%)',
                      }}
                    />
                  </div>
                )}
                <div className="play-draft-tile__head relative z-10">
                  <span className="play-draft-tile__kicker">Ban Strategy</span>
                  {!remoteClient && intent.showBanSwitch && (
                    <button
                      type="button"
                      role="switch"
                      aria-label="Auto-ban"
                      aria-checked={prefs.autoBan}
                      onClick={() => update('autoBan', !prefs.autoBan)}
                      className={`inline-flex items-center gap-2 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                        prefs.autoBan
                          ? 'bg-rose-500/20 text-rose-200'
                          : 'bg-white/[0.05] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className={`w-6 h-3.5 rounded-full p-0.5 transition-colors ${prefs.autoBan ? 'bg-rose-500' : 'bg-white/15'}`}>
                        <span className={`block w-2.5 h-2.5 rounded-full bg-white transition-transform ${prefs.autoBan ? 'translate-x-2.5' : 'translate-x-0'}`} />
                      </span>
                      <span>{prefs.autoBan ? 'On' : 'Off'}</span>
                    </button>
                  )}
                </div>
                <div className="play-draft-tile__body relative z-10">
                  <span className="play-draft-tile__portrait" aria-hidden="true">
                    {banChamp && version ? (
                      <img src={ddChampionIcon(version, banChamp.id)} alt="" />
                    ) : (
                      <Ban className="w-4.5 h-4.5" />
                    )}
                  </span>
                  <div className="play-draft-tile__copy">
                    <strong>{intent.banTitle}</strong>
                    <small>{intent.banDetail}</small>
                  </div>
                </div>
              </div>
            </div>

            {!remoteClient && (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                <span className="text-[11px] text-slate-400">
                  Configure fallback picks, bans &amp; role profiles
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setConfigureTab('draft');
                    setConfigureOpen(true);
                  }}
                  className="play-rules-summary-link"
                >
                  Edit Champions &amp; Runes →
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right Launch Control Deck */}
        <aside className="play-panel play-panel--launch" aria-label="Queue launch controls">
          <div className="play-deck-head">
            <span>Launch Control</span>
            <span className={`play-phase-badge ${autoMode ? 'is-live' : ''}`}>
              {autoMode ? 'Full Auto Live' : flowMode === 'full-auto' ? 'Full Auto Ready' : 'Manual Mode'}
            </span>
          </div>

          {!remoteClient && (
            <div className="play-flow__launch-options">
              <div className="play-flow__segmented" role="group" aria-label="Queue control mode">
                <button
                  type="button"
                  className={flowMode === 'manual' && !autoMode ? 'is-selected' : ''}
                  aria-pressed={flowMode === 'manual' && !autoMode}
                  disabled={autoMode}
                  onClick={() => setFlowMode('manual')}
                >
                  <strong>Manual</strong><small>Queue once with saved rules.</small>
                </button>
                <button
                  type="button"
                  className={flowMode === 'full-auto' || autoMode ? 'is-selected' : ''}
                  aria-pressed={flowMode === 'full-auto' || autoMode}
                  disabled={autoMode}
                  onClick={() => setFlowMode('full-auto')}
                >
                  <strong>Full Auto</strong><small>Hands-free queue &amp; draft.</small>
                </button>
              </div>

              {(flowMode === 'full-auto' || autoMode) && (
                <div className="play-flow__cycle-options">
                  <span>Full Auto duration</span>
                  <div className="play-flow__segmented play-flow__segmented--cycle" role="group" aria-label="Full Auto duration">
                    <button type="button" className={cycleMode === 'single' ? 'is-selected' : ''} aria-pressed={cycleMode === 'single'} disabled={autoMode} onClick={() => setCycleMode('single')}>
                      <strong>One match</strong><small>Stop when game starts.</small>
                    </button>
                    <button type="button" className={cycleMode === 'repeat' ? 'is-selected' : ''} aria-pressed={cycleMode === 'repeat'} disabled={autoMode} onClick={() => setCycleMode('repeat')}>
                      <strong>Repeat</strong><small>Requeue after matches.</small>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!remoteClient && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Active rule summary">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${prefs.autoAccept ? 'bg-cyan-500/15 border-cyan-400/30 text-cyan-200' : 'bg-white/[0.03] border-white/10 text-slate-400'}`}>
                <Zap className="w-3 h-3 text-cyan-300 shrink-0" />
                <span>Auto-Accept {prefs.autoAccept ? `${prefs.autoAcceptDelaySeconds}s` : 'Off'}</span>
              </span>
              {!isArenaSelection && !isARAMSelection && (
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${prefs.roleAwarePicks ? 'bg-cyan-500/15 border-cyan-400/30 text-cyan-200' : 'bg-white/[0.03] border-white/10 text-slate-400'}`}>
                  <Swords className="w-3 h-3 text-cyan-300 shrink-0" />
                  <span>{prefs.roleAwarePicks ? `${configuredRolePlans}/5 Role Plans` : 'Global Pick Plan'}</span>
                </span>
              )}
              {currentRunePage && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border bg-white/[0.04] border-white/10 text-[11px] font-medium text-slate-200 max-w-full">
                  <Sparkles className="w-3 h-3 text-cyan-300 shrink-0" />
                  <span className="truncate">{currentRunePage.name}</span>
                </span>
              )}
            </div>
          )}

          <div className="play-flow__primary-row">
            <button
              type="button"
              disabled={primaryActionDisabled}
              onClick={() => void handlePrimaryAction()}
              className={`${autoMode || phase === 'Matchmaking' ? 'btn-danger' : 'btn-primary'} play-flow__primary-action flex items-center justify-center gap-2 px-6 py-3 text-sm font-bold disabled:opacity-40`}
            >
              {acting !== '' ? <Loader2 className="h-4 w-4 animate-spin" /> : autoMode || phase === 'Matchmaking' ? <Square className="h-4 w-4 fill-current" /> : phase === 'ReadyCheck' ? <CheckCircle2 className="h-4 w-4" /> : isLivePhase ? <Swords className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
              {primaryActionLabel}
            </button>
            <div className={`play-flow__runtime-status is-${statusStage}`} role="status" aria-live="polite">
              <span className="play-flow__runtime-dot" aria-hidden="true" />
              <span><strong>{autoMode ? `${runtimeStatus.stage.replaceAll('-', ' ')} · ` : ''}</strong>{statusMessage}</span>
            </div>
          </div>

          {!autoMode && flowMode === 'manual' && canStartQueue && prefs.selectedQueue > 0 && (isCustomSelection || isPracticeSelection) && (
            <div className="flex flex-wrap items-center gap-2 play-flow__context-actions">
              <button type="button" disabled={!connected || acting === 'lobby'} onClick={() => {
                const q = queues.find((queue) => queue.id === prefs.selectedQueue);
                const isCustom = isPracticeSelection || (!!q && String(q.category || '').trim().toLowerCase() === 'custom');
                const label = q?.name || `queue ${prefs.selectedQueue}`;
                const msg = isPracticeSelection ? 'Practice Tool lobby created. Use Start game when the lobby is ready.' : isCustom ? `Custom lobby created for ${label}.` : `Lobby created for ${label}.`;
                void runStep('lobby', () => createConfiguredLobby(prefs.selectedQueue, queues), msg);
              }} className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-xs disabled:opacity-40 w-full justify-center">
                <Rocket className={`h-3.5 w-3.5 ${acting === 'lobby' ? 'animate-spin' : ''}`} /> Create lobby
              </button>
            </div>
          )}

          <div className="play-deck-footer">
            <span>{!remoteClient ? rulesNote : 'Read-only remote status.'}</span>
            <span className="shrink-0 font-semibold text-[#9ba6b8]">
              {autoMode ? 'Safe stop' : prefsSaveState === 'saving' ? 'Saving…' : prefsSaveState === 'local' ? 'Saved locally' : 'Auto-saved'}
            </span>
          </div>
        </aside>
      </div>

      <section className="play-ledger" aria-label="What RiftOps did">
      <DraftExecutionMonitor
        champions={champions}
        version={version}
        active={autoMode}
        phase={phase}
      />

      {isCustomSelection && customDirectory && <section className="glass-card p-4 rounded-2xl play-flow__custom-directory" aria-labelledby="custom-directory-title"><div className="flex items-start justify-between gap-3"><div><span className="text-[10px] tracking-[0.14em] text-primary font-black">CUSTOM SESSIONS</span><h2 id="custom-directory-title" className="text-sm font-bold text-white mt-1">Browse custom games</h2><p className="text-xs text-text-muted mt-1">Join only after reviewing the lobby and slot count.</p></div><button type="button" className="btn-secondary text-xs" disabled={acting !== ''} aria-busy={acting === 'custom-refresh'} onClick={() => void runStep('custom-refresh', async () => { setCustomDirectory(await refreshLCUCustomGames()); }, 'Custom games refreshed.')}><RefreshCw className={`w-3.5 ${acting === 'custom-refresh' ? 'animate-spin' : ''}`} /> Refresh</button></div><div className="space-y-2 mt-3">{customDirectory.invitations.map((invitation) => <div key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs"><span><strong className="text-white">Invitation from {invitation.senderName}</strong><small className="block text-text-muted">{invitation.restrictions.length ? invitation.restrictions.join(', ') : 'Ready to review'}</small></span><span className="flex gap-2"><button type="button" className="btn-secondary text-xs" disabled={!invitation.canAccept || acting !== ''} onClick={() => void runStep('invite-accept', async () => { const preview = await previewExpandedReviewedOperation({ kind: 'lobby-invitation-accept', invitation: { invitationId: invitation.id } }); setCustomReview({ previewId: preview.id, kind: preview.kind, title: 'Accept lobby invitation', description: 'Accepting may replace your current lobby.', confirmation: preview.confirmation, targetCount: 1, targetLabels: [invitation.senderName] }); }, 'Review invitation details.')}>Accept</button><button type="button" className="btn-danger text-xs" disabled={acting !== ''} onClick={() => void runStep('invite-decline', () => actOnLCULobbyInvitation(invitation.id, 'decline'), 'Invitation declined.')}>Decline</button></span></div>)}{customDirectory.games.slice(0, 8).map((game) => <div key={game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/20 p-3 text-xs"><span><strong className="text-white">{game.name || 'Custom game'}</strong><small className="block text-text-muted">{game.owner} · {game.players.filled}/{game.players.maximum} players · {game.passwordRequired ? 'Password required' : 'Open'}</small></span><span className="flex gap-2"><button type="button" className="btn-secondary text-xs" disabled={acting !== ''} onClick={() => void reviewCustomJoin(game, true)}>Spectate</button><button type="button" className="btn-primary text-xs" disabled={acting !== ''} onClick={() => void reviewCustomJoin(game, false)}>Join</button></span></div>)}{customDirectory.games.length === 0 && customDirectory.invitations.length === 0 && <p className="text-xs text-text-muted">No custom games or invitations are available.</p>}</div></section>}
      </section>

      {configureOpen && !remoteClient && typeof document !== 'undefined' && createPortal(
        <div className="play-rules-modal-layer">
          <button type="button" className="play-rules-modal-backdrop" aria-label="Close Draft Rules dialog" onClick={() => setConfigureOpen(false)} />
          <div ref={drawerRef} className="play-rules-modal" role="dialog" aria-modal="true" aria-labelledby="configure-title">
            <header className="play-rules-modal__header">
              <div>
                <span className="play-rules-modal__eyebrow">AUTOMATION &amp; DRAFT STRATEGY</span>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 id="configure-title" className="play-rules-modal__title">Draft Rules</h2>
                  <span className="play-phase-badge is-gold">{queueHeadline}</span>
                </div>
                <p className="mt-1 text-xs text-text-muted">Configure queue triggers, champion pick/ban paths, runes, and presets.</p>
              </div>
              <button ref={drawerCloseRef} type="button" className="btn-icon" aria-label="Close Draft Rules" onClick={() => setConfigureOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="play-rules-modal__tabs" role="tablist" aria-label="Draft Rules sections">
              <button
                type="button"
                role="tab"
                aria-selected={configureTab === 'automation'}
                onClick={() => setConfigureTab('automation')}
                className={`play-rules-modal__tab ${configureTab === 'automation' ? 'is-active' : ''}`}
              >
                <Zap className="w-3.5 h-3.5" /> Automation
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={configureTab === 'draft'}
                onClick={() => setConfigureTab('draft')}
                className={`play-rules-modal__tab ${configureTab === 'draft' ? 'is-active' : ''}`}
              >
                <GitBranch className="w-3.5 h-3.5" /> Draft Strategy
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={configureTab === 'helpers'}
                onClick={() => setConfigureTab('helpers')}
                className={`play-rules-modal__tab ${configureTab === 'helpers' ? 'is-active' : ''}`}
              >
                <BookOpen className="w-3.5 h-3.5" /> Loadouts &amp; Helpers
              </button>
            </div>

            <div className="play-rules-modal__body space-y-4">
              {/* Tab 1: Automation */}
              {configureTab === 'automation' && (
                <div className="space-y-4">
                  <div className={`play-flow__automation-hint ${autoMode ? 'is-active' : ''}`} role="status" aria-live="polite">
                    <span className="play-flow__automation-hint-dot" aria-hidden="true" />
                    <span>{autoMode ? 'Full auto is running queue and draft actions. Ready checks follow the background rule.' : 'Full auto is paused. Ready checks still follow their saved background rule.'}</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <section className="play-modal-card play-modal-card--pick">
                      <div className="play-modal-card__head">
                        <span className="play-modal-card__title">
                          <Rocket className="w-3.5 h-3.5 text-cyan-300" /> Queue Automation
                        </span>
                        <span className="play-modal-card__hint">Ready check &amp; delay</span>
                      </div>
                      <div className="play-flow__switch-list">
                        <div className={`play-flow__dependent-setting ${prefs.autoAccept ? 'is-enabled' : ''}`}>
                          <SwitchRow label="Auto-accept ready checks" description={prefs.autoAccept ? 'Background automation applies the saved delay.' : 'Accept ready checks manually.'} checked={prefs.autoAccept} onChange={(checked) => update('autoAccept', checked)} />
                          <div className="play-flow__dependent-controls" aria-label="Auto-accept timing">
                            <label className="play-flow__number-field"><span>Delay</span><span className="play-flow__number-input"><input type="number" min="0" max={MAX_AUTO_ACCEPT_DELAY_SECONDS} step="1" value={prefs.autoAcceptDelaySeconds} onChange={(event) => update('autoAcceptDelaySeconds', Math.max(0, Math.min(MAX_AUTO_ACCEPT_DELAY_SECONDS, Math.trunc(Number(event.target.value) || 0))))} aria-label="Auto-accept delay in seconds" disabled={!prefs.autoAccept} /><small>sec</small></span></label>
                            <SwitchRow label="Random delay" description="Vary the delay by up to the selected time." checked={prefs.autoAcceptRandomDelay} onChange={(checked) => update('autoAcceptRandomDelay', checked)} disabled={!prefs.autoAccept} />
                          </div>
                        </div>
                      </div>
                    </section>

                    <section className="play-modal-card">
                      <div className="play-modal-card__head">
                        <span className="play-modal-card__title">
                          <Zap className="w-3.5 h-3.5 text-cyan-300" /> Draft Automation
                        </span>
                        <span className="play-modal-card__hint">Champion select locks &amp; swaps</span>
                      </div>
                      <div className="play-flow__switch-list">
                        <SwitchRow label="Auto-pick" description={intent.pickDetail} checked={prefs.autoPick} onChange={(checked) => update('autoPick', checked)} />
                        {intent.showBanSwitch && <SwitchRow label="Auto-ban" description={intent.banDetail} checked={prefs.autoBan} onChange={(checked) => update('autoBan', checked)} />}
                        {!isArenaSelection && !isARAMSelection && selectedNeedsRoles && <SwitchRow label="Role-aware picks" description={prefs.roleAwarePicks ? `${configuredRolePlans}/5 lane plans configured. Fill waits for League to assign a lane.` : 'Use a lane-specific pick and fallback instead of one global pick plan.'} checked={prefs.roleAwarePicks} onChange={(checked) => update('roleAwarePicks', checked)} />}
                        {!isArenaSelection && !isARAMSelection && <SwitchRow label="Auto-swap pick order" description="During Full Auto, request a teammate's pick turn. They must accept." checked={prefs.autoPickOrderToLast} onChange={(checked) => update('autoPickOrderToLast', checked)} />}
                        {!isArenaSelection && !isARAMSelection && prefs.autoPickOrderToLast && (
                          <div className="play-flow__pick-order-target">
                            <span><strong>Target pick</strong><small>Choose the teammate turn RiftOps should request.</small></span>
                            <GlassSelect
                              value={prefs.autoPickOrderTarget}
                              onChange={(val) => update('autoPickOrderTarget', val as PickOrderSwapTarget)}
                              ariaLabel="Pick-order swap target"
                              menuTitle="Teammate pick turn"
                              searchable={false}
                              className="w-[188px]"
                              options={[
                                { value: 'latest', label: 'Latest teammate pick' },
                                { value: 'pick-1', label: 'Pick 1', badge: '#1' },
                                { value: 'pick-2', label: 'Pick 2', badge: '#2' },
                                { value: 'pick-3', label: 'Pick 3', badge: '#3' },
                                { value: 'pick-4', label: 'Pick 4', badge: '#4' },
                                { value: 'pick-5', label: 'Pick 5', badge: '#5' },
                              ]}
                            />
                          </div>
                        )}
                        {!isArenaSelection && !isARAMSelection && <SwitchRow label="Instant lock" description="Lock the selected champion without the hover delay." checked={prefs.instantLock} onChange={(checked) => update('instantLock', checked)} />}
                      </div>
                    </section>
                  </div>
                </div>
              )}

              {/* Tab 2: Draft Strategy */}
              {configureTab === 'draft' && (
                <div className="space-y-3.5">
                  <div className="play-strategy-toolbar">
                    <div className="play-strategy-group" role="tablist" aria-label="Draft plan">
                      {([['rift', 'Summoner’s Rift'], ['aram', 'ARAM'], ['arena', 'Arena']] as const).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={draftPlanMode === id}
                          onClick={() => setDraftPlanMode(id)}
                          className={`play-strategy-pill ${draftPlanMode === id ? 'is-selected' : ''}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {draftPlanMode === 'rift' && prefs.roleAwarePicks && (
                      <div className="play-strategy-group" role="tablist" aria-label="Role pick profiles">
                        <span className="text-[10.5px] font-bold text-cyan-300 mr-1">{configuredRolePlans}/5 lanes</span>
                        {PICK_ROLES.map((role) => {
                          const configured = Boolean(rolePickPlanFor(role, prefs.rolePickPlans)?.pickChampionId || rolePickPlanFor(role, prefs.rolePickPlans)?.fallbackPickChampionId);
                          return (
                            <button
                              key={role}
                              type="button"
                              role="tab"
                              aria-selected={rolePlanEditorRole === role}
                              onClick={() => setRolePlanEditorRole(role)}
                              className={`play-strategy-pill ${rolePlanEditorRole === role ? 'is-selected' : ''}`}
                            >
                              <span className={`play-strategy-dot ${configured ? 'is-ready' : ''}`} aria-hidden="true" />
                              <span>{roleLabel(role)}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {draftPlanMode === 'arena' && (
                    <div className="play-modal-card space-y-3">
                      <div className="flex items-center gap-2 p-2.5 rounded-xl bg-primary/10 border border-primary/25 text-xs text-primary">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>{selectedArenaEvent ? `${selectedArenaEvent}. ` : ''}Auto-pick locks the first available entry. Auto-ban uses the saved ban champions, including in Arena.</span>
                      </div>
                      <ArenaPriorityEditor items={prefs.arenaPickPriority} champions={champions} version={version} onChange={(items) => update('arenaPickPriority', items)} />
                    </div>
                  )}

                  {draftPlanMode === 'aram' && (
                    <div className="play-modal-card space-y-3">
                      <div className="flex items-center gap-2 p-2.5 rounded-xl bg-primary/10 border border-primary/25 text-xs text-primary">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>Traditional ARAM keeps League’s assigned champion. RiftOps only improves from cards or the bench and never spends rerolls.</span>
                      </div>
                      <ARAMPriorityEditor championIDs={prefs.aramChampionPriority} champions={champions} version={version} onChange={(ids) => update('aramChampionPriority', ids)} />
                    </div>
                  )}

                  {draftPlanMode === 'rift' && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                      {/* Pick Path */}
                      <section className="play-modal-card play-modal-card--pick">
                        <div className="play-modal-card__head">
                          <span className="play-modal-card__title">
                            <Swords className="w-3.5 h-3.5 text-cyan-300" />
                            {prefs.roleAwarePicks ? `${roleLabel(rolePlanEditorRole)} Pick Path` : 'Pick Path'}
                          </span>
                          <span className="play-modal-card__hint">Primary + fallback</span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <ChampionPicker kind="pick" value={editorPickChampionId} query={pickQuery} onQuery={setPickQuery} onSelect={(id) => prefs.roleAwarePicks ? updateRolePickPlan('pickChampionId', id) : update('pickChampionId', id)} label="Primary pick" version={version} champions={champions} />
                          <ChampionPicker kind="pick" value={editorFallbackPickChampionId} query={fallbackPickQuery} onQuery={setFallbackPickQuery} onSelect={(id) => prefs.roleAwarePicks ? updateRolePickPlan('fallbackPickChampionId', id) : update('fallbackPickChampionId', id)} label="Fallback pick" version={version} champions={champions} />
                        </div>

                        <TimingControl label="Pick timing" mode={prefs.pickTimingMode} seconds={prefs.pickTimingSeconds} onMode={(value) => update('pickTimingMode', value)} onSeconds={(value) => update('pickTimingSeconds', value)} />

                        <div className="play-modal-subcard">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-1.5 text-[#cbd5e1] font-medium">
                              <BookOpen className="w-3.5 h-3.5 text-cyan-300" /> Primary runes
                            </span>
                            <GlassSelect
                              value={String(editorPickRunePageId)}
                              onChange={(val) => prefs.roleAwarePicks ? updateRolePickPlan('pickRunePageId', Number(val)) : update('pickRunePageId', Number(val))}
                              disabled={!editableRunePages.length}
                              ariaLabel="Rune page for the primary pick"
                              menuTitle="Primary rune page"
                              className="w-[188px]"
                              options={[
                                { value: '0', label: 'Keep current page' },
                                ...editableRunePages.map((page) => ({
                                  value: String(page.id),
                                  label: page.name || `Rune page ${page.id}`,
                                  icon: <BookOpen className="w-3.5 h-3.5 text-cyan-300" />,
                                })),
                              ]}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex items-center gap-1.5 text-[#9ba6b8] font-medium">
                              <GitBranch className="w-3.5 h-3.5 text-cyan-300" /> Fallback runes
                            </span>
                            <GlassSelect
                              value={String(editorFallbackPickRunePageId)}
                              onChange={(val) => prefs.roleAwarePicks ? updateRolePickPlan('fallbackPickRunePageId', Number(val)) : update('fallbackPickRunePageId', Number(val))}
                              disabled={!editableRunePages.length}
                              ariaLabel="Rune page for the fallback pick"
                              menuTitle="Fallback rune page"
                              className="w-[188px]"
                              options={[
                                { value: '0', label: 'Use primary runes' },
                                ...editableRunePages.map((page) => ({
                                  value: String(page.id),
                                  label: page.name || `Rune page ${page.id}`,
                                  icon: <GitBranch className="w-3.5 h-3.5 text-[#9ba6b8]" />,
                                })),
                              ]}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08] text-xs">
                            <span className="text-[#9ba6b8] truncate">
                              Active: <strong className="text-white">{currentRunePage?.name || 'None'}</strong>
                            </span>
                            <button type="button" onClick={() => setRuneEditorOpen(true)} disabled={!currentRunePage || currentRunePage.isEditable === false} className="btn-secondary px-2.5 py-1 text-xs flex items-center gap-1 cursor-pointer">
                              <Pencil className="w-3 h-3" /> Edit runes
                            </button>
                          </div>
                          {!editableRunePages.length && (
                            <DisabledHint reason={connected ? 'No editable custom rune pages found on this account.' : 'Connect League Client to select rune pages.'} />
                          )}
                        </div>

                        <BuildPlanner
                          championId={editorPickChampionId}
                          championName={champions[editorPickChampionId]?.name || ''}
                          fallbackChampionId={editorFallbackPickChampionId}
                          fallbackChampionName={champions[editorFallbackPickChampionId]?.name || ''}
                          role={prefs.roleAwarePicks ? rolePlanEditorRole : detectedRole || prefs.primaryRole}
                          onNotice={showToast}
                          onPlanSaved={setSavedBuildPlan}
                        />
                      </section>

                      {/* Ban Path */}
                      <section className="play-modal-card play-modal-card--ban">
                        <div className="play-modal-card__head">
                          <span className="play-modal-card__title">
                            <Ban className="w-3.5 h-3.5 text-rose-400" /> Ban Path
                          </span>
                          <span className="play-modal-card__hint">Primary + fallback</span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <ChampionPicker kind="ban" value={prefs.banChampionId} query={banQuery} onQuery={setBanQuery} onSelect={(id) => update('banChampionId', id)} label="Primary ban" version={version} champions={champions} />
                          <ChampionPicker kind="ban" value={prefs.fallbackBanChampionId} query={fallbackBanQuery} onQuery={setFallbackBanQuery} onSelect={(id) => update('fallbackBanChampionId', id)} label="Fallback ban" version={version} champions={champions} />
                        </div>

                        <TimingControl label="Ban timing" mode={prefs.banTimingMode} seconds={prefs.banTimingSeconds} onMode={(value) => update('banTimingMode', value)} onSeconds={(value) => update('banTimingSeconds', value)} />

                        <div className="play-modal-subcard text-xs text-[#aeb8c9] space-y-1.5">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-50">
                            <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />
                            <span>Smart Fallback Protection</span>
                          </div>
                          <p className="text-[11.5px] leading-relaxed text-[#9ba6b8] m-0">
                            If your primary ban is already banned, hovered by an ally, or unavailable, RiftOps switches to your fallback ban automatically without overriding manual clicks.
                          </p>
                        </div>
                      </section>
                    </div>
                  )}

                  <div className="play-flow__mode-note" role="status" aria-live="polite">
                    <ShieldCheck className="h-4 w-4" />
                    <span>{runtimeStatus.message}</span>
                  </div>
                </div>
              )}

              {/* Tab 3: Loadouts & Helpers */}
              {configureTab === 'helpers' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  <section className="play-modal-card play-modal-card--pick">
                    <div className="play-modal-card__head">
                      <span className="play-modal-card__title">
                        <BookOpen className="w-3.5 h-3.5 text-cyan-300" /> Saved Presets
                      </span>
                    </div>
                    <p className="text-xs text-[#9ba6b8] m-0">Apply a saved lobby, rune, spell, and item setup in one click.</p>
                    <PreparationPanel
                      connected={connected}
                      remoteClient={remoteClient}
                      queueId={prefs.selectedQueue}
                      queue={selectedQueue}
                      firstRole={prefs.primaryRole}
                      secondRole={prefs.secondaryRole}
                      championId={prefs.pickChampionId}
                      runePageId={prefs.pickRunePageId}
                      fallbackRunePageId={prefs.fallbackPickRunePageId}
                      runePages={availableRunePages}
                      itemIds={savedBuildPlan?.championId === prefs.pickChampionId ? savedBuildPlan.itemIds : []}
                      onPreparationApplied={(preset) => {
                        setPrefs((current) => ({
                          ...current,
                          pickChampionId: preset.championId || current.pickChampionId,
                          pickRunePageId: preset.runePageId || current.pickRunePageId,
                          fallbackPickRunePageId: preset.fallbackRunePageId || current.fallbackPickRunePageId,
                        }));
                        if (preset.championId && preset.itemIds?.length) setSavedBuildPlan({ championId: preset.championId, role: preset.role || '', itemIds: preset.itemIds, updatedAt: new Date().toISOString() });
                      }}
                      onToast={showToast}
                    />
                  </section>

                  <section className="play-modal-card">
                    <div className="play-modal-card__head">
                      <span className="play-modal-card__title">
                        <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" /> Role Quest Assistant
                      </span>
                    </div>
                    <p className="text-xs text-[#9ba6b8] m-0">League owns the quest assignment; RiftOps can apply the recommended loadout when available.</p>

                    {selectedRoleQuest ? (
                      <div className="play-modal-subcard gap-3">
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] font-bold uppercase text-[#8b96ab] tracking-wider">Reward</span>
                          <strong className="text-xs font-bold text-white">{selectedRoleQuest.reward}</strong>
                          <small className="text-[11px] text-[#9ba6b8]">{selectedRoleQuest.details}</small>
                        </div>
                        <div className="flex flex-col justify-between gap-2">
                          <p className="text-xs text-[#9ba6b8] m-0">{selectedRoleQuest.assistant}</p>
                          {selectedRoleQuestSpells ? (
                            <button
                              type="button"
                              disabled={!champSelectLive || acting === 'role-quest' || detectedRole !== 'TOP'}
                              onClick={() => void (async () => {
                                const applied = await applyRoleQuestLoadout(true);
                                if (applied) roleLoadoutRef.current = 'manual';
                              })()}
                              className="btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs w-fit disabled:opacity-40 cursor-pointer"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${acting === 'role-quest' ? 'animate-spin' : ''}`} />
                              {champSelectLive && detectedRole === 'TOP' ? 'Apply Flash + Teleport' : champSelectLive ? 'Waiting for Top assignment' : 'Available in Champ Select'}
                            </button>
                          ) : (
                            <span className="text-xs text-[#8b96ab] italic">No RiftOps loadout change is needed for this role.</span>
                          )}
                        </div>
                      </div>
                    ) : roleQuestWaitingForAssignment ? (
                      <p className="play-modal-subcard text-xs text-[#9ba6b8] italic m-0">
                        Waiting for League to assign a concrete lane before showing a role quest recommendation.
                      </p>
                    ) : (
                      <p className="play-modal-subcard text-xs text-[#9ba6b8] italic m-0">
                        Role quests are assigned by League from your queued position. Fill and custom modes may not receive the lane quest.
                      </p>
                    )}
                  </section>
                </div>
              )}
            </div>
            <footer className="play-rules-modal__footer">
              <span className={`play-flow__save-state is-${prefsSaveState}`} role="status" aria-live="polite">
                <span className="play-flow__saved-dot" aria-hidden="true" />
                {prefsSaveState === 'saving' ? 'Saving queue automation…' : prefsSaveState === 'local' ? 'Saved locally · League sync unavailable' : 'Changes saved automatically'}
              </span>
              <button type="button" className="btn-primary px-5 py-2 text-xs font-bold cursor-pointer" onClick={() => setConfigureOpen(false)}>Done</button>
            </footer>
          </div>
        </div>,
        document.body,
      )}
      {passwordGame && <div className="custom-password-backdrop" role="dialog" aria-modal="true" aria-labelledby="custom-password-title" onClick={closePassword}><div className="hextech-modal custom-password-dialog" ref={passwordDialogRef} tabIndex={-1} onClick={(event) => event.stopPropagation()}><h2 id="custom-password-title">Custom game password</h2><p>Enter the password for {passwordGame.game.name}. It is used for this join request and is not saved.</p><form onSubmit={(event) => { event.preventDefault(); if (customPassword) void reviewCustomJoin(passwordGame.game, passwordGame.asSpectator, customPassword); }}><label>Password<input ref={passwordInputRef} type="password" autoComplete="off" value={customPassword} onChange={(event) => setCustomPassword(event.target.value)} disabled={preparingCustomJoin} required /></label><ActionFeedback state={feedback?.tone === 'error' ? feedback : null} /><div><button type="button" className="btn-secondary" onClick={closePassword} disabled={preparingCustomJoin}>Cancel</button><button type="submit" className="btn-primary" disabled={preparingCustomJoin || !customPassword}>{preparingCustomJoin ? <Loader2 className="animate-spin" /> : <ShieldCheck />}Review join</button></div></form></div></div>}
      <ReviewOperationModal operation={customReview} onClose={() => setCustomReview(null)} onConfirm={confirmCustomReview} />
      {!remoteClient && (
        <RunePageEditor
          open={runeEditorOpen}
          page={currentRunePage}
          onClose={() => setRuneEditorOpen(false)}
          onSaved={async (updated) => {
            setRunePages((pages) => pages.map((page) => page.id === updated.id ? updated : page));
            showToast(`${updated.name} saved to League.`, 'success');
          }}
        />
      )}
    </div>
  );
}
