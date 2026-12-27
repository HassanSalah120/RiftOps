import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import type { Tab, Snapshot, LogLine } from './types';
import type { ConfirmAction, Notification, Release } from './types';
import Toast from './components/Toast';
import AmbientCanvas from './components/AmbientCanvas';
import CommandPalette from './components/CommandPalette';
import Sidebar from './components/Sidebar';
import TopShellBar from './components/TopShellBar';
import WindowResizeHandles from './components/WindowResizeHandles';
import * as api from './api';
import ConfirmModal from './components/ConfirmModal';
import UpdateDialog from './components/UpdateDialog';
import NotificationCenter from './components/NotificationCenter';
import type { NotificationEntry } from './components/NotificationCenter';
import { useLCUConnection } from './context/lcuConnectionContext';
import HomePage from './pages/HomePage';
import { GAMES } from './types';
import type { FeedbackState } from './components/DesignPrimitives';
import { ALL_TABS, availableTabs, tabAvailable } from './lib/clientCapabilities';
import { useLocale } from './context/localeContext';
import { livePhaseLabel, normalizeLivePhase } from './lib/liveSession';
import FirstRunSetup from './components/FirstRunSetup';
import ErrorBoundary from './components/ErrorBoundary';
import { WorkspaceSkeleton } from './components/StatePrimitives';
import { errorMessage } from './lib/errors';
import { externalHttpsTarget, shouldBlockBrowserShortcut } from './lib/appShell';

const MatchHistory = lazy(() => import('./pages/MatchHistory'));
const PlayFlowPage = lazy(() => import('./pages/PlayFlowPage'));
const LiveSessionPage = lazy(() => import('./pages/LiveSessionPage'));
const CollectionWorkspace = lazy(() => import('./pages/CollectionWorkspace'));
const ProgressPage = lazy(() => import('./pages/ProgressPage'));
const QoLPanel = lazy(() => import('./pages/QoLPanel'));
const LootDashboard = lazy(() => import('./pages/LootDashboard'));
const RemoteAccessPage = lazy(() => import('./pages/RemoteAccessPage'));
const SocialCenter = lazy(() => import('./pages/SocialCenter'));
const AccountsHubPage = lazy(() => import('./pages/AccountsHubPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

export default function App() {
  const { locale, setLocale, t } = useLocale();
  const [showFirstRun, setShowFirstRun] = useState(() => {
    try {
      return !localStorage.getItem('riftops.setupComplete') && !localStorage.getItem('riftops.activeTab');
    } catch { return false; }
  });
  const [preferencesLoading, setPreferencesLoading] = useState(true);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>(() => {
    try {
      const urlTab = new URLSearchParams(window.location.search).get('tab');
      if (urlTab && ALL_TABS.includes(urlTab as Tab)) return urlTab as Tab;
      const saved = localStorage.getItem('riftops.activeTab');
      return ALL_TABS.includes(saved as Tab) ? saved as Tab : 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  useEffect(() => {
    const navigate = (event: Event) => {
      const tab = (event as CustomEvent<Tab>).detail;
      if (ALL_TABS.includes(tab)) setActiveTab(tab);
    };
    window.addEventListener('riftops:navigate', navigate);
    return () => window.removeEventListener('riftops:navigate', navigate);
  }, []);
  const [homeAction, setHomeAction] = useState('');
  const homeActionLock = useRef(false);
  const [snapshot, setSnapshot] = useState<Snapshot>({
    Version: '', Platform: '', Phase: 'idle', Detail: 'Choose a game and launch with presence masking.',
    Game: '', Status: 'offline', Enabled: false, ChatPort: 0, StartedAt: '',
    ActiveProfileID: '',
  });

  const [updateAvailable, setUpdateAvailable] = useState<Release | null>(null);
  const [notification, setNotification] = useState<Notification | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmAction | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([
    { timestamp: new Date().toLocaleTimeString(), level: 'info', message: 'RiftOps initialized.' },
  ]);
  const [prefGame, setPrefGame] = useState('lol');
  const [selectedGame, setSelectedGame] = useState('lol');
  const [prefStartup, setPrefStartup] = useState('last');
  const [prefMUC, setPrefMUC] = useState(true);
  const [prefUpdates, setPrefUpdates] = useState(true);
  const [riotClientPath, setRiotClientPath] = useState('');
  const [riotLocationBusy, setRiotLocationBusy] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<FeedbackState>(null);
  const [settingsSection, setSettingsSection] = useState<'all' | 'launch' | 'interface' | 'league' | 'system' | 'diagnostics' | undefined>(undefined);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [clientMode, setClientMode] = useState<'loading' | 'desktop' | 'phone'>('loading');
  const remoteClient = clientMode === 'phone';
  const [notificationCenterOpen, setNotificationCenterOpen] = useState(false);
  const [notificationHistory, setNotificationHistory] = useState<NotificationEntry[]>([]);
  const [launchStage, setLaunchStage] = useState<'idle' | 'checking' | 'starting' | 'waiting' | 'ready'>('idle');
  const [compactMode, setCompactMode] = useState(() => {
    try { return localStorage.getItem('riftops.compactMode') === 'true'; } catch { return false; }
  });
  const [reducedMotion, setReducedMotion] = useState(() => {
    try { return localStorage.getItem('riftops.reducedMotion') === 'true'; } catch { return false; }
  });
  const { connected: lcuConnected, qol: lcuQol, performanceMode, setPerformanceMode, pageVisible, streamerMode } = useLCUConnection();
  const previousLcuConnection = useRef<boolean | null>(null);
  const toastTimer = useRef<number | null>(null);
  const toastDuration = useRef<number>(4000);

  useEffect(() => {
    if (showFirstRun && !remoteClient) return;
    try { localStorage.setItem('riftops.activeTab', activeTab); } catch { /* Preferences are optional. */ }
  }, [activeTab, showFirstRun, remoteClient]);

  useEffect(() => {
    try {
      localStorage.setItem('riftops.compactMode', String(compactMode));
      localStorage.setItem('riftops.reducedMotion', String(reducedMotion));
    } catch { /* Preferences are optional. */ }
    document.documentElement.classList.toggle('riftops-compact', compactMode);
    document.documentElement.classList.toggle('riftops-reduced-motion', reducedMotion);
  }, [compactMode, reducedMotion]);

  useEffect(() => {
    document.documentElement.dataset.performance = performanceMode;
    return () => { delete document.documentElement.dataset.performance; };
  }, [performanceMode]);

  const scheduleToastDismiss = useCallback((delayMs: number) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setNotification(null);
      toastTimer.current = null;
    }, delayMs);
  }, []);

  const showToast = useCallback((title: string, message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const next = { title, message, type };
    const delayMs = type === 'error' ? 7000 : 4000;
    toastDuration.current = delayMs;
    setNotification(next);
    setNotificationHistory((current) => [{ ...next, id: Date.now(), createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), read: false }, ...current].slice(0, 80));
    scheduleToastDismiss(delayMs);
  }, [scheduleToastDismiss]);

  const handleToastPauseChange = useCallback((paused: boolean) => {
    if (paused) {
      if (toastTimer.current) {
        window.clearTimeout(toastTimer.current);
        toastTimer.current = null;
      }
    } else if (notification) {
      scheduleToastDismiss(Math.min(toastDuration.current, 3000));
    }
  }, [notification, scheduleToastDismiss]);

  const showPhoneToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    showToast('Phone control', message, type);
  }, [showToast]);

  const openProxySettings = useCallback(() => {
    setSettingsSection('system');
    setActiveTab('settings');
  }, []);

  useEffect(() => {
    let cancelled = false;
    void api.fetchRemoteAccessStatus().then((status) => {
      if (!cancelled) setClientMode(status.remote || status.client === 'phone' ? 'phone' : 'desktop');
    }).catch(() => {
      // The loopback desktop remains usable if phone access is disabled or
      // unavailable; an authenticated phone will always receive this status.
      if (!cancelled) setClientMode('desktop');
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!tabAvailable(activeTab, remoteClient)) setActiveTab('dashboard');
  }, [activeTab, remoteClient]);

  useEffect(() => {
    api.setCacheAccountScope(snapshot.ActiveProfileID || '');
  }, [snapshot.ActiveProfileID]);

  // Quietly prefetch workspace chunks and shared static catalogs after initial mount so
  // tab switching feels instant while staying isolated per account scope.
  useEffect(() => {
    if (clientMode !== 'desktop') return;
    const timer = window.setTimeout(() => {
      void Promise.allSettled([
        import('./pages/AccountsHubPage'),
        import('./pages/PlayFlowPage'),
        import('./pages/LiveSessionPage'),
        import('./pages/MatchHistory'),
        import('./pages/SocialCenter'),
        import('./pages/CollectionWorkspace'),
        import('./pages/ProgressPage'),
        import('./pages/LootDashboard'),
        import('./pages/QoLPanel'),
        import('./pages/SettingsPage'),
        import('./pages/RemoteAccessPage'),
        import('./lib/leagueCatalog').then((m) => m.loadLeagueCatalog()),
      ]);
    }, 550);
    return () => window.clearTimeout(timer);
  }, [clientMode]);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    if (previousLcuConnection.current === null) {
      previousLcuConnection.current = lcuConnected;
      return;
    }
    if (previousLcuConnection.current !== lcuConnected) {
      showToast(
        lcuConnected ? 'League Client connected' : 'League Client disconnected',
        lcuConnected ? 'Live LCU controls are available again.' : 'RiftOps will keep retrying in the background.',
        lcuConnected ? 'success' : 'error',
      );
      previousLcuConnection.current = lcuConnected;
    }
  }, [lcuConnected, showToast]);

  // Prefer the backend event stream and keep a slow polling fallback for
  // clients that temporarily lose the stream during a restart.
  useEffect(() => {
    let polling = false;
    let lastErrorLog = 0;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const snap = await api.fetchSnapshot();
        setSnapshot(snap);
      } catch (err) {
        if (Date.now() - lastErrorLog > 30000) {
          lastErrorLog = Date.now();
          setLogs((prev) => [
            ...prev.slice(-100),
            { timestamp: new Date().toLocaleTimeString(), level: 'error', message: `State refresh paused: ${errorMessage(err)}` },
          ]);
        }
      } finally {
        polling = false;
      }
    };
    if (!pageVisible) return undefined;
    let timer: number | undefined;
    let cancelled = false;
    const interval = performanceMode === 'fast' ? 15000 : performanceMode === 'quiet' ? 60000 : 30000;
    const schedule = async () => {
      await poll();
      if (!cancelled) timer = window.setTimeout(() => void schedule(), interval);
    };
    void schedule();
    const source = new EventSource('/api/events');
    source.onmessage = (event) => {
      try {
        setSnapshot(JSON.parse(event.data) as Snapshot);
      } catch {
        // Ignore malformed event frames; the fallback poll will recover state.
      }
    };
    source.onerror = () => { void poll(); };
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      source.close();
    };
  }, [pageVisible, performanceMode]);

  // Load preferences & update check
  useEffect(() => {
    if (clientMode !== 'desktop') return;
    api.checkUpdate().then((res) => {
      if (res.available && res.release) setUpdateAvailable(res.release);
    }).catch(() => {});
  }, [clientMode]);

  // Keep navigation discoverable for keyboard users without hijacking text inputs.
  useEffect(() => {
    if (showFirstRun && !remoteClient) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || target?.isContentEditable;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
        return;
      }
      if (event.key === 'Escape') {
        setCommandPaletteOpen(false);
        return;
      }
      if (typing || !event.altKey) return;
      const tabs = availableTabs(remoteClient);
      const index = Number(event.key) - 1;
      if (index >= 0 && index < tabs.length) {
        event.preventDefault();
        setActiveTab(tabs[index]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [remoteClient, showFirstRun]);

  // Harden the desktop window against native browser behaviors (context menus,
  // accidental reload/devtools/zoom/history hotkeys, image drag, file drops, and
  // child browser popups on external links).
  useEffect(() => {
    if (clientMode !== 'desktop') return;

    const isEditableTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
    };

    const onContextMenu = (event: MouseEvent) => {
      if (!isEditableTarget(event.target)) {
        event.preventDefault();
      }
    };

    const onDragStart = (event: DragEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('img, a, [draggable="false"]')) {
        event.preventDefault();
      }
    };

    const onDragDropPrevent = (event: DragEvent) => {
      event.preventDefault();
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
      }
    };

    const onBrowserKeyDown = (event: KeyboardEvent) => {
      if (shouldBlockBrowserShortcut({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        editable: isEditableTarget(event.target),
      })) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onLinkClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor || anchor.hasAttribute('download')) return;
      const targetURL = externalHttpsTarget(anchor.href, window.location.href);
      if (targetURL && typeof window.riftopsOpenExternal === 'function') {
        event.preventDefault();
        void window.riftopsOpenExternal(targetURL);
      }
    };

    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('dragover', onDragDropPrevent, true);
    window.addEventListener('drop', onDragDropPrevent, true);
    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    window.addEventListener('keydown', onBrowserKeyDown, true);
    document.addEventListener('click', onLinkClick, true);

    return () => {
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('dragstart', onDragStart, true);
      window.removeEventListener('dragover', onDragDropPrevent, true);
      window.removeEventListener('drop', onDragDropPrevent, true);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('keydown', onBrowserKeyDown, true);
      document.removeEventListener('click', onLinkClick, true);
    };
  }, [clientMode]);

  const loadPreferences = useCallback(async () => {
    if (clientMode !== 'desktop') return;
    setPreferencesLoading(true);
    try {
      const [preferences, autostart, location] = await Promise.all([
        api.fetchPreferences(),
        api.getAutostart(),
        api.fetchRiotClientLocation(),
      ]);
      const game = GAMES.some((candidate) => candidate.value === preferences.game)
        ? preferences.game
        : 'lol';
      setPrefGame(game);
      setSelectedGame(game);
      setPrefStartup(preferences.startupStatus || 'last');
      setPrefMUC(preferences.connectToMUC);
      setPrefUpdates(preferences.checkUpdates);
      setRiotClientPath(preferences.riotClientPath || location.path || '');
      setAutostartEnabled(autostart.enabled);
      setPreferencesReady(true);
    } catch (err) {
      showToast('Preferences unavailable', errorMessage(err, 'Using safe defaults until settings can be loaded.'), 'error');
    } finally {
      setPreferencesLoading(false);
    }
  }, [clientMode, showToast]);

  useEffect(() => {
    void loadPreferences();
  }, [loadPreferences]);

  const persistPreferences = async (next: Partial<api.Preferences>) => {
    const preferences: api.Preferences = {
      game: next.game ?? prefGame,
      startupStatus: next.startupStatus ?? prefStartup,
      connectToMUC: next.connectToMUC ?? prefMUC,
      checkUpdates: next.checkUpdates ?? prefUpdates,
      riotClientPath: next.riotClientPath ?? riotClientPath,
    };
    setSettingsFeedback({ tone: 'working', message: 'Saving this preference…' });
    try {
      await api.savePreferences(preferences);
      setPrefGame(preferences.game);
      setPrefStartup(preferences.startupStatus);
      setPrefMUC(preferences.connectToMUC);
      setPrefUpdates(preferences.checkUpdates);
      setRiotClientPath(preferences.riotClientPath);
      setSettingsFeedback({ tone: 'success', message: 'Preference saved.' });
    } catch (error) {
      setSettingsFeedback({ tone: 'error', message: errorMessage(error, 'The preference could not be saved.') });
      throw error;
    }
  };

  const updateRiotLocation = async (
    action: () => Promise<api.RiotClientLocation>,
    successMessage: string,
  ) => {
    setRiotLocationBusy(true);
    setSettingsFeedback({ tone: 'working', message: 'Validating the Riot Client location…' });
    try {
      const location = await action();
      setRiotClientPath(location.path);
      showToast('Riot Client location', successMessage, 'success');
      setSettingsFeedback({ tone: 'success', message: successMessage });
    } catch (err) {
      showToast('Location failed', errorMessage(err), 'error');
      setSettingsFeedback({ tone: 'error', message: errorMessage(err, 'The Riot Client location could not be saved.') });
    } finally {
      setRiotLocationBusy(false);
    }
  };

  const handleLaunch = async (stopExisting = false) => {
    const shouldStopExisting = stopExisting === true;
    if (homeActionLock.current) return;
    homeActionLock.current = true;
    setHomeAction('launch');
    setLaunchStage('checking');
    setLogs((prev) => [
      ...prev.slice(-100),
      { timestamp: new Date().toLocaleTimeString(), level: 'info', message: `${shouldStopExisting ? 'Restarting' : 'Launching'} ${selectedGame}...` },
    ]);
    try {
      showToast(
        shouldStopExisting ? 'Restarting client' : 'Launch preflight',
        shouldStopExisting ? 'Closing Riot Client and the game, then starting them again.' : 'Checking the Riot Client and RiftOps engine.',
        'info',
      );
      await api.fetchSnapshot();
      setLaunchStage('starting');
      await api.launchGame(selectedGame, shouldStopExisting);
      setLaunchStage('waiting');
      let res = await api.fetchSnapshot();
      for (let attempt = 0; attempt < 15 && (res.Phase === 'idle' || res.Phase === 'error'); attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 700));
        res = await api.fetchSnapshot();
      }
      setSnapshot(res);
      setLaunchStage('ready');
      showToast(
        res.Enabled ? 'Presence shield active' : 'Riot chat connected',
        res.Enabled ? `Presence set to ${res.Status}` : res.Detail,
        res.Enabled ? 'success' : 'info',
      );
    } catch (err) {
      const message = errorMessage(err, '').trim() || 'RiftOps could not start the selected game.';
      setLaunchStage('idle');
      if (/Riot Client is already running/i.test(message)) {
        showToast('Launch paused', 'Riot Client is already running. Choose Restart & launch to continue.', 'info');
        setConfirmModal({
          open: true,
          title: 'Restart Riot Client?',
          message: 'RiftOps must close the running Riot Client before it can apply the selected launch profile. Unsaved client screens will be closed.',
          actionLabel: 'Restart & launch',
          danger: false,
          onConfirm: () => {
            setConfirmModal(null);
            void handleLaunch(true);
          },
        });
      } else {
        showToast('Launch Error', message, 'error');
      }
      setLogs((prev) => [
        ...prev.slice(-100),
        { timestamp: new Date().toLocaleTimeString(), level: 'error', message: `Launch failed: ${message}` },
      ]);
    } finally {
      homeActionLock.current = false;
      setHomeAction('');
      window.setTimeout(() => setLaunchStage('idle'), 1800);
    }
  };

  const handleRestart = () => {
    if (homeActionLock.current || launchStage !== 'idle') return;
    const label = GAMES.find((game) => game.value === selectedGame)?.label || 'League of Legends';
    setConfirmModal({
      open: true,
      title: 'Restart Riot Client?',
      message: `This closes Riot Client and ${label}, then starts them again. A match that is still open will be closed.`,
      actionLabel: 'Restart client',
      danger: true,
      onConfirm: () => {
        setConfirmModal(null);
        void handleLaunch(true);
      },
    });
  };

  const handleStop = async () => {
    if (homeActionLock.current) return;
    homeActionLock.current = true;
    setHomeAction('stop');
    try {
      await api.stopEngine();
      const res = await api.fetchSnapshot();
      setSnapshot(res);
      showToast('Engine Stopped', 'RiftOps is idle.', 'info');
    } catch (err) {
      showToast('Stop Error', errorMessage(err), 'error');
    } finally { homeActionLock.current = false; setHomeAction(''); }
  };

  const handleSetGame = async (game: string) => {
    setSelectedGame(game);
    try {
      await persistPreferences({ game });
    } catch (err) {
      showToast('Game preference not saved', errorMessage(err), 'error');
    }
  };

  const handleAutostart = async (enabled: boolean) => {
    setSettingsFeedback({ tone: 'working', message: 'Updating Windows startup…' });
    try {
      await api.setAutostart(enabled);
      setAutostartEnabled(enabled);
      showToast('Windows startup updated', enabled ? 'RiftOps will start with Windows.' : 'RiftOps will not start with Windows.', 'success');
      setSettingsFeedback({ tone: 'success', message: enabled ? 'RiftOps will start with Windows.' : 'Windows startup is disabled.' });
    } catch (err) {
      showToast('Autostart failed', errorMessage(err), 'error');
      setSettingsFeedback({ tone: 'error', message: errorMessage(err, 'Windows startup could not be changed.') });
    }
  };

  const handleQuit = () => {
    setConfirmModal({
      open: true,
      title: 'Quit RiftOps?',
      message: 'This stops RiftOps and closes the desktop app.',
      actionLabel: 'Quit',
      danger: true,
      onConfirm: () => { void api.quitApp(); },
    });
  };

  const handleToggleMasking = async (enabled: boolean) => {
    if (enabled && !presenceControlsAvailable) {
      const proxyHint = await api.fetchProxySetupStatus()
        .then((status) =>
          !status.certificateReady
            ? 'Trusted chat certificate is missing or expired. Renew it in Settings -> Trusted local chat proxy, then restart Riot Client from RiftOps.'
            : 'Riot Client is running in native chat mode without the RiftOps proxy. Use Restart to relaunch Riot through RiftOps for Ghost Mode.',
        )
        .catch(() => 'Native Riot chat is active without the RiftOps proxy. Restart Riot Client from Home or check Settings -> Trusted local chat proxy.');
      showToast('Ghost Mode unavailable', proxyHint, 'error');
      return;
    }
    if (homeActionLock.current) return;
    homeActionLock.current = true;
    setHomeAction('masking');
    try {
      await api.toggleMasking(enabled);
      const snap = await api.fetchSnapshot();
      setSnapshot(snap);
      showToast('Masking Toggled', enabled ? 'Presence shield enabled' : 'Presence shield disabled', 'info');
    } catch (err) {
      showToast('Toggle Masking Error', errorMessage(err), 'error');
    } finally { homeActionLock.current = false; setHomeAction(''); }
  };

  const handleCommand = (command: string) => {
    if (command === 'launch') void handleLaunch();
    if (command === 'restart') handleRestart();
    if (command === 'stop') void handleStop();
    if (command === 'accept') void runClientCommand('Ready check accepted.', api.lcuAutoAccept);
    if (command === 'start-queue') void runClientCommand('Matchmaking started.', api.lcuAutoRequeue);
    if (command === 'stop-queue') void runClientCommand('Matchmaking stopped.', api.lcuStopQueue);
    if (command === 'play-again') void runClientCommand('Returning to the lobby.', api.lcuPlayAgain);
    if (command === 'refresh') {
      void api.fetchSnapshot().then(setSnapshot).catch((err) => showToast('Refresh failed', errorMessage(err), 'error'));
    }
    if (command === 'toggle-mask') void handleToggleMasking(!snapshot.Enabled);
    if (command === 'notifications') setNotificationCenterOpen(true);
  };

  const runClientCommand = async (successMessage: string, action: () => Promise<unknown>) => {
    if (homeActionLock.current) return;
    homeActionLock.current = true;
    setHomeAction('command');
    try {
      await action();
      setSnapshot(await api.fetchSnapshot());
      showToast('League Client', successMessage, 'success');
    } catch (err) {
      showToast('League Client', errorMessage(err, 'League rejected the action.'), 'error');
    } finally {
      homeActionLock.current = false;
      setHomeAction('');
    }
  };

  const resetWorkspacePreferences = () => {
    ['riftops.activeTab', 'riftops.compactMode', 'riftops.reducedMotion', 'riftops.performanceMode', 'riftops.friends.collapsed', 'riftops.friends.favorites', 'riftops.history.queue', 'riftops.history.period', 'riftops.history.count'].forEach((key) => {
      try { localStorage.removeItem(key); } catch { /* Optional preference. */ }
    });
    try {
      Object.keys(localStorage).filter((key) => key.startsWith('riftops-skin-')).forEach((key) => localStorage.removeItem(key));
    } catch { /* Optional preference. */ }
    setActiveTab('dashboard');
    setCompactMode(false);
    setReducedMotion(false);
    setPerformanceMode('balanced');
    showToast('Workspace reset', 'Layout and local view preferences were restored to defaults.', 'success');
  };

  const clearAssetCache = () => {
    api.clearCachedJSON();
    try {
      ['riftops-skin-cache', 'riftops-skin-cache-updated', 'riftops-skin-cache-v2', 'riftops-skin-cache-v2-updated'].forEach((key) => localStorage.removeItem(key));
    } catch { /* Optional local cache. */ }
    showToast('Asset cache cleared', 'RiftOps will reload catalogues only when you open them.', 'success');
  };

  const isIdle = snapshot.Phase === 'idle' || snapshot.Phase === 'error';
  const leaguePhase = normalizeLivePhase(lcuQol?.phase, lcuQol?.queueState);
  const isLive = lcuConnected && ['IN_GAME', 'LOADING', 'RECONNECTING'].includes(leaguePhase);
  const leagueStatus = !lcuConnected ? 'League offline' : livePhaseLabel(leaguePhase);
  const presenceControlsAvailable = isIdle || snapshot.ChatPort > 0;
  const gameInfo = GAMES.find((g) => g.value === selectedGame);

  const ambientReducedMotion = reducedMotion || performanceMode === 'quiet';

  if (clientMode === 'loading') {
    return (
      <main className="riftops-bootstrap" aria-busy="true" aria-live="polite">
        <img className="riftops-bootstrap__logo" src="/branding/rift-mark.svg" alt="RiftOps" width="64" height="64" />
        <strong>Opening RiftOps…</strong>
        <span>Loading the permissions for this device.</span>
      </main>
    );
  }

  if (showFirstRun && !remoteClient) {
    const finishSetup = () => {
      try { localStorage.setItem('riftops.setupComplete', 'true'); } catch { /* Session remains usable without storage. */ }
      setActiveTab('dashboard');
      setShowFirstRun(false);
      window.requestAnimationFrame(() => document.getElementById('riftops-main')?.focus());
    };
    return (
      <div className="riftops-window riftops-window--topshell flex flex-col h-screen bg-transparent text-text overflow-hidden">
        <AmbientCanvas reducedMotion={ambientReducedMotion} lcuConnected={lcuConnected} />
        <WindowResizeHandles remoteClient={false} platform={snapshot.Platform} />
        <FirstRunSetup
          key={preferencesReady ? 'loaded' : 'loading'}
          game={prefGame} startupStatus={prefStartup} performance={performanceMode}
          preferencesReady={preferencesReady} preferencesLoading={preferencesLoading}
          onRetryPreferences={() => void loadPreferences()}
          onSkip={finishSetup}
          onApply={async (choices) => {
            await persistPreferences({ game: choices.game, startupStatus: choices.startupStatus });
            setSelectedGame(choices.game);
            setPerformanceMode(choices.performance);
            finishSetup();
          }}
        />
      </div>
    );
  }

  return (
    <div className={`riftops-window riftops-window--topshell flex flex-col h-screen bg-transparent text-text overflow-hidden ${compactMode ? 'is-compact' : ''}`} data-workspace={activeTab} data-live={isLive ? 'true' : 'false'} data-phase={snapshot.Phase || 'idle'} data-remote={remoteClient ? 'true' : 'false'}>
      <AmbientCanvas reducedMotion={ambientReducedMotion} lcuConnected={lcuConnected} />
      <WindowResizeHandles remoteClient={remoteClient} platform={snapshot.Platform} />
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[999] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-black focus:shadow-2xl focus:outline-none"
        href="#riftops-main"
      >
        Skip to workspace
      </a>
      <NotificationCenter
        open={notificationCenterOpen}
        entries={notificationHistory}
        onClose={() => setNotificationCenterOpen(false)}
        onRead={(id) => setNotificationHistory((items) => items.map((item) => item.id === id ? { ...item, read: true } : item))}
        onClear={() => setNotificationHistory([])}
      />

      {/* Confirmation Modal */}
      {confirmModal && <ConfirmModal action={confirmModal} onClose={() => setConfirmModal(null)} />}

      {/* Update Dialog */}
      <UpdateDialog release={updateAvailable} onDismiss={() => setUpdateAvailable(null)} />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectTab={setActiveTab}
        onCommand={handleCommand}
        remoteClient={remoteClient}
        lcuConnected={lcuConnected}
      />

      <TopShellBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        remoteClient={remoteClient}
        platform={snapshot.Platform}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onOpenNotifications={() => setNotificationCenterOpen(true)}
        unreadNotifications={notificationHistory.filter((item) => !item.read).length}
        notificationCenterOpen={notificationCenterOpen}
        activeProfileId={snapshot.ActiveProfileID}
        onRefreshSnapshot={async () => { setSnapshot(await api.fetchSnapshot()); }}
        showToast={showToast}
        presenceMasked={snapshot.Enabled}
        onToggleMasking={(enabled) => void handleToggleMasking(enabled)}
        onDodge={() => void runClientCommand('Dodged champion select lobby.', api.lcuDodge)}
        commandBusy={homeAction !== ''}
      />

      <div className="ro-shell-body flex-1 min-h-0 min-w-0 flex overflow-hidden relative z-10">
        <Sidebar activeTab={activeTab} onTabChange={setActiveTab} remoteClient={remoteClient} />

        <main id="riftops-main" className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col relative z-10" tabIndex={-1}>
        <Toast notification={notification} onClose={() => setNotification(null)} onPauseChange={handleToastPauseChange} />
        <ErrorBoundary
          key={activeTab}
          workspaceName="Workspace"
          onResetHome={() => setActiveTab('dashboard')}
        >
        <Suspense
          fallback={<WorkspaceSkeleton variant={activeTab} />}
        >
          {/* QoL Panel */}
          {activeTab === 'qol' && (
            <div className="workspace-stage workspace-stage--qol flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto overflow-x-hidden animate-fadeIn">
              <QoLPanel onOpenLive={() => setActiveTab('live')} onOpenPlayFlow={() => setActiveTab('play')} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             COMMAND CENTER (DASHBOARD / HOME)
             ═══════════════════════════════════════════════ */}
          {activeTab === 'dashboard' && (
            <div className="home-workspace workspace-stage flex-1 min-h-0 overflow-y-auto"
              onScroll={(event) => {
                const view = event.currentTarget;
                view.classList.toggle('is-scrolled', view.scrollTop > 12);
              }}>
              <HomePage
                snapshot={snapshot}
                lcuConnected={lcuConnected}
                leaguePhase={leaguePhase}
                leagueStatus={leagueStatus}
                remoteClient={remoteClient}
                activeProfileId={snapshot.ActiveProfileID}
                onRefreshSnapshot={async () => {
                  setSnapshot(await api.fetchSnapshot());
                }}
                setActiveTab={setActiveTab}
                onOpenProxySettings={openProxySettings}
                onToggleMasking={(enabled) => void handleToggleMasking(enabled)}
                showToast={showToast}
                handleLaunch={() => void handleLaunch(false)}
                handleRestart={handleRestart}
                handleStop={handleStop}
                handleSetGame={handleSetGame}
                selectedGame={selectedGame}
                gameInfo={gameInfo}
                launchStage={launchStage}
                homeAction={homeAction}
                isIdle={isIdle}
              />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             ACCOUNTS HUB TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'accounts' && (
            <div className="workspace-stage workspace-stage--accounts flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden animate-fadeIn">
              <AccountsHubPage
                activeProfileId={snapshot.ActiveProfileID}
                showToast={showToast}
                onRefreshSnapshot={async () => {
                  setSnapshot(await api.fetchSnapshot());
                }}
                streamerMode={streamerMode}
              />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             PLAY FLOW TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'play' && (
            <div className="workspace-stage workspace-stage--play flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden animate-fadeIn">
              <PlayFlowPage remoteClient={remoteClient} showToast={(message, type = 'info') => showToast('Play & Queue', message, type)} onOpenLive={() => setActiveTab('live')} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             LIVE SESSION TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'live' && (
            <div className="workspace-stage workspace-stage--live flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <LiveSessionPage remoteClient={remoteClient} onOpenPlayFlow={() => setActiveTab('play')} onOpenCommandCenter={() => setActiveTab('dashboard')} showToast={(message, type = 'info') => showToast('Live Session', message, type)} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             SOCIAL TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'social' && (
            <div className="workspace-stage workspace-stage--social flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto overflow-x-hidden animate-fadeIn">
              <SocialCenter remoteClient={remoteClient} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             MATCH HISTORY TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'history' && (
            <div className="workspace-stage workspace-stage--history flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <MatchHistory remoteClient={remoteClient} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             SKIN SHOWCASE TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'skins' && (
            <div className="workspace-stage workspace-stage--skins flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <CollectionWorkspace remoteClient={remoteClient} />
            </div>
          )}

          {activeTab === 'progress' && (
            <div className="workspace-stage workspace-stage--progress flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <ProgressPage remoteClient={remoteClient} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             LOOT DASHBOARD TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'loot' && (
            <div className="workspace-stage workspace-stage--loot flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <LootDashboard />
            </div>
          )}

          {activeTab === 'remote' && !remoteClient && (
            <div className="workspace-stage workspace-stage--remote flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <RemoteAccessPage showToast={showPhoneToast} />
            </div>
          )}

          {/* ═══════════════════════════════════════════════
             SETTINGS TAB
             ═══════════════════════════════════════════════ */}
          {activeTab === 'settings' && (
            <div className="workspace-stage workspace-stage--settings flex flex-1 min-h-0 min-w-0 flex-col overflow-y-auto animate-fadeIn">
              <SettingsPage
                snapshot={snapshot}
                initialTab={settingsSection}
                onInitialTabConsumed={() => setSettingsSection(undefined)}
                prefGame={prefGame}
                setPrefGame={setPrefGame}
                prefStartup={prefStartup}
                setPrefStartup={setPrefStartup}
                prefMUC={prefMUC}
                setPrefMUC={setPrefMUC}
                prefUpdates={prefUpdates}
                setPrefUpdates={setPrefUpdates}
                riotClientPath={riotClientPath}
                setRiotClientPath={setRiotClientPath}
                riotLocationBusy={riotLocationBusy}
                settingsFeedback={settingsFeedback}
                setSettingsFeedback={setSettingsFeedback}
                autostartEnabled={autostartEnabled}
                handleAutostart={handleAutostart}
                compactMode={compactMode}
                setCompactMode={setCompactMode}
                reducedMotion={reducedMotion}
                setReducedMotion={setReducedMotion}
                performanceMode={performanceMode}
                setPerformanceMode={setPerformanceMode}
                locale={locale}
                setLocale={setLocale}
                t={t}
                persistPreferences={persistPreferences}
                updateRiotLocation={updateRiotLocation}
                api={api}
                handleQuit={handleQuit}
                resetWorkspacePreferences={resetWorkspacePreferences}
                clearAssetCache={clearAssetCache}
                showToast={showToast}
                lcuConnected={lcuConnected}
                onUpdateDetected={setUpdateAvailable}
                logs={logs}
                onClearLogs={() => setLogs([])}
              />
            </div>
          )}
        </Suspense>
        </ErrorBoundary>
      </main>
      </div>
    </div>
  );
}
