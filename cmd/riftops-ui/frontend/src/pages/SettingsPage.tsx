import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  EyeOff,
  FolderOpen,
  Gauge,
  Globe,
  HardDrive,
  LayoutGrid,
  Monitor,
  MessageCircle,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import type * as api from '../api';
import { GAMES, type LogLine, type Release } from '../types';
import PageHeader from '../components/PageHeader';
import { EmptyState, StatusBadge, ActionFeedback, type FeedbackState } from '../components/DesignPrimitives';
import { SkeletonRowList, StateBanner, StatePanel } from '../components/StatePrimitives';
import ConfirmModal from '../components/ConfirmModal';
import LogViewer from '../components/LogViewer';
import { PERFORMANCE_MODES, useLCUConnection } from '../context/lcuConnectionContext';
import type { ConfirmAction } from '../types';
import { errorMessage } from '../lib/errors';

export type SettingsPageProps = {
  snapshot: {
    Version: string;
    Platform: string;
    Phase: string;
    Detail: string;
    Game: string;
    Status: string;
    Enabled: boolean;
    ChatPort: number;
    StartedAt: string;
    ActiveProfileID: string;
  };
  prefGame: string;
  setPrefGame: (game: string) => void;
  prefStartup: string;
  setPrefStartup: (status: string) => void;
  prefMUC: boolean;
  setPrefMUC: (enabled: boolean) => void;
  prefUpdates: boolean;
  setPrefUpdates: (enabled: boolean) => void;
  riotClientPath: string;
  setRiotClientPath: (path: string) => void;
  riotLocationBusy: boolean;
  settingsFeedback: FeedbackState;
  setSettingsFeedback: (feedback: FeedbackState) => void;
  autostartEnabled: boolean;
  handleAutostart: (enabled: boolean) => Promise<void>;
  compactMode: boolean;
  setCompactMode: (enabled: boolean) => void;
  reducedMotion: boolean;
  setReducedMotion: (enabled: boolean) => void;
  performanceMode: keyof typeof PERFORMANCE_MODES;
  setPerformanceMode: (mode: keyof typeof PERFORMANCE_MODES) => void;
  locale: 'en' | 'ar';
  setLocale: (locale: 'en' | 'ar') => void;
  t: (key: string) => string;
  persistPreferences: (prefs: Partial<api.Preferences>) => Promise<void>;
  updateRiotLocation: (action: () => Promise<api.RiotClientLocation>, successMessage: string) => Promise<void>;
  api: typeof api;
  handleQuit: () => void;
  resetWorkspacePreferences: () => void;
  clearAssetCache: () => void;
  showToast: (title: string, message: string, type?: 'info' | 'success' | 'error') => void;
  lcuConnected: boolean;
  onUpdateDetected?: (release: Release) => void;
  logs?: LogLine[];
  onClearLogs?: () => void;
  initialTab?: SettingsTab;
  onInitialTabConsumed?: () => void;
};

type SettingsTab = 'all' | 'launch' | 'interface' | 'league' | 'system' | 'diagnostics';

const PRESENCE_MODES = [
  { id: 'last', label: 'Remember Last', color: 'bg-cyan-400' },
  { id: 'chat', label: 'Online', color: 'bg-emerald-400' },
  { id: 'offline', label: 'Offline (Masked)', color: 'bg-slate-400' },
  { id: 'mobile', label: 'Mobile', color: 'bg-sky-400' },
] as const;

export default function SettingsPage({
  snapshot,
  prefGame,
  setPrefGame,
  prefStartup,
  setPrefStartup,
  prefMUC,
  setPrefMUC,
  prefUpdates,
  setPrefUpdates,
  riotClientPath,
  setRiotClientPath,
  riotLocationBusy,
  settingsFeedback,
  setSettingsFeedback,
  autostartEnabled,
  handleAutostart,
  compactMode,
  setCompactMode,
  reducedMotion,
  setReducedMotion,
  performanceMode,
  setPerformanceMode,
  locale,
  setLocale,
  t,
  persistPreferences,
  updateRiotLocation,
  api: apiActions,
  handleQuit,
  resetWorkspacePreferences,
  clearAssetCache,
  showToast,
  lcuConnected,
  onUpdateDetected,
  logs = [],
  onClearLogs,
  initialTab,
  onInitialTabConsumed,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab || 'interface');
  const categoriesRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!initialTab) return;
    setActiveTab(initialTab);
    onInitialTabConsumed?.();
    if (initialTab === 'system') {
      window.requestAnimationFrame(() => {
        document.getElementById('settings-system')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    }
  }, [initialTab, onInitialTabConsumed]);

  useEffect(() => {
    const nav = categoriesRef.current;
    const selected = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !selected) return;
    const bounds = nav.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.left < bounds.left) nav.scrollBy({ left: item.left - bounds.left - 8 });
    else if (item.right > bounds.right) nav.scrollBy({ left: item.right - bounds.right + 8 });
  }, [activeTab]);
  const [confirmModal, setConfirmModal] = useState<ConfirmAction | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [chatPrivacy, setChatPrivacy] = useState<api.ChatPrivacy | null>(null);
  const [chatPrivacyLoading, setChatPrivacyLoading] = useState(false);
  const [chatPrivacyError, setChatPrivacyError] = useState('');
  const [chatPrivacyBusy, setChatPrivacyBusy] = useState('');
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [proxySetup, setProxySetup] = useState<api.ProxySetupStatus | null>(null);
  const [proxyError, setProxyError] = useState('');
  const [proxyHostname, setProxyHostname] = useState('');
  const [proxyToken, setProxyToken] = useState('');
  const [proxyEmail, setProxyEmail] = useState('');
  const [proxyBusy, setProxyBusy] = useState(false);
  const { streamerMode, setStreamerMode } = useLCUConnection();

  useEffect(() => {
    let cancelled = false;
    setProxyError('');
    void apiActions.fetchProxySetupStatus().then((status) => {
      if (cancelled) return;
      setProxySetup(status);
      setProxyHostname(status.hostname || '');
    }).catch((err) => {
      if (!cancelled) setProxyError(errorMessage(err, 'Proxy setup status could not be loaded; local loopback remains usable.'));
    });
    return () => { cancelled = true; };
  }, [apiActions]);

  const handleProxySetup = async () => {
    if (!proxyHostname.trim() || !proxyToken.trim()) {
      setSettingsFeedback({ tone: 'error', message: 'Enter your DuckDNS hostname and token.' });
      return;
    }
    setProxyBusy(true);
    setSettingsFeedback({ tone: 'working', message: 'Requesting a trusted certificate. This can take a minute…' });
    try {
      const status = await apiActions.setupProxyCertificate(proxyHostname.trim(), proxyToken, proxyEmail.trim());
      setProxySetup(status);
      setProxyToken('');
      setSettingsFeedback({ tone: 'success', message: 'Trusted chat proxy is ready. Close and restart Riot Client from RiftOps.' });
    } catch (error) {
      setSettingsFeedback({ tone: 'error', message: errorMessage(error, 'Trusted chat setup failed.') });
    } finally {
      setProxyBusy(false);
    }
  };

  const handleProxyClear = async () => {
    setProxyBusy(true);
    try {
      const status = await apiActions.clearProxySetup();
      setProxySetup(status);
      setProxyHostname('');
      setSettingsFeedback({ tone: 'success', message: 'Trusted hostname removed. RiftOps will use its normal local fallback.' });
    } catch (error) {
      setSettingsFeedback({ tone: 'error', message: errorMessage(error, 'Could not clear trusted chat setup.') });
    } finally {
      setProxyBusy(false);
    }
  };

  const loadChatPrivacy = useRef<() => void>(() => {});

  useEffect(() => {
    if (!lcuConnected || (activeTab !== 'all' && activeTab !== 'league')) {
      if (!lcuConnected) {
        setChatPrivacy(null);
        setChatPrivacyError('');
        setChatPrivacyLoading(false);
      }
      return undefined;
    }
    let cancelled = false;
    const runFetch = () => {
      setChatPrivacyLoading(true);
      setChatPrivacyError('');
      void apiActions.fetchLCUChatPrivacy().then((value) => {
        if (!cancelled) setChatPrivacy(value);
      }).catch((err) => {
        if (!cancelled) {
          setChatPrivacy(null);
          setChatPrivacyError(errorMessage(err, 'Could not load League chat privacy settings.'));
        }
      }).finally(() => {
        if (!cancelled) setChatPrivacyLoading(false);
      });
    };
    loadChatPrivacy.current = runFetch;
    runFetch();
    return () => { cancelled = true; };
  }, [activeTab, apiActions, lcuConnected]);

  const updateChatPrivacy = async (key: string, value: boolean) => {
    setChatPrivacyBusy(key);
    try {
      const settings = await apiActions.updateLCUChatSettings({ [key]: value });
      setChatPrivacy((current) => current ? { ...current, settings: { ...current.settings, ...settings } } : current);
      setSettingsFeedback({ tone: 'success', message: 'League chat privacy updated.' });
    } catch (reason) {
      setSettingsFeedback({ tone: 'error', message: errorMessage(reason, 'League chat privacy could not be updated.') });
    } finally {
      setChatPrivacyBusy('');
    }
  };

  const handleManualUpdateCheck = async () => {
    setCheckingUpdates(true);
    try {
      const res = await apiActions.checkUpdate(true);
      if (res.available && res.release) {
        onUpdateDetected?.(res.release);
      } else if (res.error) {
        showToast('Update check failed', res.error, 'error');
      } else {
        const ver = res.currentVersion || snapshot.Version;
        showToast('Up to date', ver ? `You are using the latest version of RiftOps (v${ver}).` : 'You are using the latest development build of RiftOps.', 'success');
      }
    } catch (err) {
      showToast('Update check failed', errorMessage(err, 'Could not reach update service'), 'error');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const platformLabel = useMemo(() => {
    if (snapshot.Platform === 'darwin') return 'macOS';
    if (snapshot.Platform === 'windows') return 'Windows x64';
    return snapshot.Platform || 'Desktop';
  }, [snapshot.Platform]);

  const pathStatus = useMemo(() => {
    if (riotClientPath && riotClientPath.trim()) {
      return { tone: 'live' as const, label: 'Custom Override Active' };
    }
    return { tone: 'neutral' as const, label: 'Auto-discovery Engine' };
  }, [riotClientPath]);

  const handleResetConfirm = () => {
    setConfirmModal({
      open: true,
      title: 'Reset Workspace Preferences?',
      message: 'This will restore layout density, motion settings, skin filters, and tab selections back to their factory defaults.',
      actionLabel: 'Reset Defaults',
      danger: true,
      onConfirm: () => {
        setConfirmModal(null);
        resetWorkspacePreferences();
      },
    });
  };

  const handleClearCacheConfirm = () => {
    setConfirmModal({
      open: true,
      title: 'Clear Asset Cache?',
      message: 'This removes cached skin portraits, splash metadata, and offline game catalogs. Catalogs will re-sync cleanly on next open.',
      actionLabel: 'Clear Cache',
      danger: false,
      onConfirm: () => {
        setConfirmModal(null);
        clearAssetCache();
      },
    });
  };

  return (
    <div className="settings-page animate-fadeIn">
      {confirmModal && <ConfirmModal action={confirmModal} onClose={() => setConfirmModal(null)} />}

      {/* Header */}
      <PageHeader
        icon={SlidersHorizontal}
        eyebrow="WORKSPACE & SYSTEM PREFERENCES"
        title="Settings"
        description="Configure launch targets, client performance mode, League installation paths, and desktop integration."
        meta={
          <StatusBadge tone="neutral" icon={ShieldCheck}>
            {snapshot.Version ? `RiftOps v${snapshot.Version}` : 'RiftOps Desktop'} · {platformLabel}
          </StatusBadge>
        }
        actions={
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-extrabold text-cyan-300 bg-cyan-500/15 border border-cyan-400/30">
              <Monitor className="w-3.5 h-3.5 text-cyan-300" />
              <span>{lcuConnected ? 'LCU Connected' : 'LCU Idle'}</span>
            </span>
          </div>
        }
      />

      <div className="settings-layout">
      {/* Category Sub-Navigation Bar (Frosted Pill Rail) */}
      <nav ref={categoriesRef} className="settings-categories ro-glass-panel p-2 rounded-2xl" aria-label="Settings categories">
        {[
          { id: 'all', label: 'All Settings', icon: SlidersHorizontal },
          { id: 'launch', label: 'Launch & Startup', icon: Play },
          { id: 'interface', label: 'Interface & Performance', icon: Sparkles },
          { id: 'league', label: 'League Installation', icon: FolderOpen },
          { id: 'system', label: 'System & Storage', icon: HardDrive },
          { id: 'diagnostics', label: 'Developer Tools & Logs', icon: Terminal },
        ].map((item) => {
          const IconComp = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs transition whitespace-nowrap border cursor-pointer ${
                active
                  ? 'bg-gradient-to-r from-cyan-500/20 to-blue-500/10 text-white border-cyan-400/35 font-semibold'
                  : 'border-transparent text-slate-400 hover:text-white hover:bg-white/[0.05] font-medium'
              }`}
              onClick={() => setActiveTab(item.id as typeof activeTab)}
              aria-current={active ? 'page' : undefined}
            >
              <IconComp className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-cyan-300' : 'text-slate-400'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="settings-content">
      {/* Feedback Bar */}
      {settingsFeedback && (
        <ActionFeedback state={settingsFeedback} className="settings-feedback mb-4" />
      )}

      {/* Main Cockpit Grid */}
      <div className={activeTab === 'all' ? 'grid grid-cols-1 lg:grid-cols-2 gap-5' : 'max-w-4xl space-y-5'}>
        {/* LEFT COLUMN: Launch & Interface */}
        {(activeTab === 'all' || activeTab === 'launch' || activeTab === 'interface') && (
          <div className="space-y-5">
            {/* Card 1: Launch & Presence */}
            {(activeTab === 'all' || activeTab === 'launch') && (
            <section className="ro-glass-panel p-5 rounded-2xl space-y-2" id="settings-launch">
              <div className="flex items-center gap-3 pb-3 border-b border-white/[0.07]">
                <span className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/25 flex items-center justify-center text-cyan-300 shrink-0">
                  <Play className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-slate-50">Startup Behavior</h2>
                  <p className="text-xs text-slate-400">Choose what RiftOps launches and how your presence starts.</p>
                </div>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {/* Default Game */}
                <div className="settings-preference settings-preference--options">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <SlidersHorizontal className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <label className="text-xs font-semibold text-white">Default Launch Game</label>
                      <span className="text-[11px] text-slate-400">Select which title opens by default in Command Center.</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {GAMES.map((game) => {
                      const active = prefGame === game.value;
                      return (
                        <button
                          key={game.value}
                          aria-pressed={active}
                          type="button"
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs transition cursor-pointer ${
                            active
                              ? 'bg-cyan-500/15 border-cyan-400/45 text-white font-semibold'
                              : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.06]'
                          }`}
                          onClick={() => {
                            setPrefGame(game.value);
                            void persistPreferences({ game: game.value }).catch((err) =>
                              showToast('Save failed', errorMessage(err), 'error')
                            );
                          }}
                        >
                          <span className="truncate">{game.label}</span>
                          {active && <Check className="w-3.5 h-3.5 text-cyan-300 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Startup Presence */}
                <div className="settings-preference settings-preference--options">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <ShieldCheck className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <label className="text-xs font-semibold text-white">Initial Chat Presence</label>
                      <span className="text-[11px] text-slate-400">The availability status applied immediately upon starting Riot Client.</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {PRESENCE_MODES.map((mode) => {
                      const active = prefStartup === mode.id;
                      return (
                        <button
                          key={mode.id}
                          aria-pressed={active}
                          type="button"
                          className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs transition cursor-pointer ${
                            active
                              ? 'border-cyan-400/45 text-white bg-cyan-500/15 font-semibold'
                              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:text-white hover:bg-white/[0.06]'
                          }`}
                          onClick={() => {
                            setPrefStartup(mode.id);
                            void persistPreferences({ startupStatus: mode.id }).catch((err) =>
                              showToast('Save failed', errorMessage(err), 'error')
                            );
                          }}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${mode.color}`} />
                            <span className="truncate">{mode.label}</span>
                          </span>
                          {active && <Check className="w-3.5 h-3.5 text-cyan-300 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Keep Lobby Chat Connected (MUC) */}
                <div className="settings-preference settings-preference--switch">
                  <div className="flex items-start gap-3 min-w-0 pr-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <MessageCircle className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold text-white">Keep Lobby Chat Connected (MUC)</span>
                      <span className="text-[11px] text-slate-400">
                        Maintains multi-user chat connection in game lobbies even while presence is masked.
                      </span>
                    </div>
                  </div>
                  <label className="toggle shrink-0">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Keep lobby chat connected"
                      checked={prefMUC}
                      onChange={(e) => {
                        setPrefMUC(e.target.checked);
                        void persistPreferences({ connectToMUC: e.target.checked }).catch((err) =>
                          showToast('Save failed', errorMessage(err), 'error')
                        );
                      }}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
            </section>
          )}

          {/* Card 2: Interface & Performance */}
          {(activeTab === 'all' || activeTab === 'interface') && (
            <section className="ro-glass-panel p-5 rounded-2xl space-y-2" id="settings-interface">
              <div className="flex items-center gap-3 pb-3 border-b border-white/[0.07]">
                <span className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/25 flex items-center justify-center text-cyan-300 shrink-0">
                  <Sparkles className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-slate-50">Workspace Preferences</h2>
                  <p className="text-xs text-slate-400">Display language, client performance mode, and visual comfort.</p>
                </div>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {/* App Language Radio Cards */}
                <div className="settings-preference settings-preference--options">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <Globe className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <label className="text-xs font-semibold text-white">{t('settings.language') || 'App language'}</label>
                      <span className="text-[11px] text-slate-400">{t('settings.languageHelp') || 'Choose between English and Arabic.'}</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {[
                      { id: 'en' as const, label: 'English', sub: 'LTR layout' },
                      { id: 'ar' as const, label: 'العربية', sub: 'RTL layout' },
                    ].map((lang) => {
                      const active = locale === lang.id;
                      return (
                        <button
                          key={lang.id}
                          type="button"
                          aria-pressed={active}
                          className={`flex items-center justify-between p-3 rounded-xl border text-left transition cursor-pointer ${
                            active
                              ? 'border-cyan-400/45 bg-cyan-500/15 text-white'
                              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:text-white hover:bg-white/[0.06]'
                          }`}
                          onClick={() => {
                            setLocale(lang.id);
                            setSettingsFeedback({
                              tone: 'success',
                              message: lang.id === 'ar' ? 'Arabic interface enabled.' : 'English interface enabled.',
                            });
                          }}
                        >
                          <div>
                            <strong className="block text-xs font-semibold">{lang.label}</strong>
                            <small className="block text-[11px] text-slate-400">{lang.sub}</small>
                          </div>
                          {active && (
                            <span className="w-5 h-5 rounded-full bg-cyan-500/30 border border-cyan-400/50 grid place-items-center text-cyan-200 shrink-0">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Performance Mode Radio Cards */}
                <div className="settings-preference settings-preference--options">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <Gauge className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <label className="text-xs font-semibold text-white">Client Polling Profile</label>
                      <span className="text-[11px] text-slate-400">Adjust background LCU refresh intervals to save CPU/battery.</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {Object.entries(PERFORMANCE_MODES).map(([key, mode]) => {
                      const active = performanceMode === key;
                      return (
                        <button
                          key={key}
                          aria-pressed={active}
                          type="button"
                          className={`relative flex flex-col items-start justify-between p-3 rounded-xl border text-xs transition cursor-pointer ${
                            active
                              ? 'border-cyan-400/45 text-white bg-cyan-500/15 font-semibold'
                              : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:text-white hover:bg-white/[0.06]'
                          }`}
                          onClick={() => {
                            setPerformanceMode(key as keyof typeof PERFORMANCE_MODES);
                            setSettingsFeedback({ tone: 'success', message: `${mode.label} profile activated.` });
                          }}
                        >
                          <div className="w-full flex items-center justify-between gap-1">
                            <strong>{mode.label}</strong>
                            {active && <Check className="w-3.5 h-3.5 text-cyan-300 shrink-0" />}
                          </div>
                          <small className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                            {key === 'fast' ? 'Every 15s' : key === 'quiet' ? 'Every 60s' : 'Every 30s'}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Compact Mode */}
                <div className="settings-preference settings-preference--switch">
                  <div className="flex items-start gap-3 min-w-0 pr-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <LayoutGrid className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold text-white">Compact Workspace Density</span>
                      <span className="text-[11px] text-slate-400">Reduces padding and card heights for smaller screens or windowed mode.</span>
                    </div>
                  </div>
                  <label className="toggle shrink-0">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Use compact workspace density"
                      checked={compactMode}
                      onChange={(e) => {
                        setCompactMode(e.target.checked);
                        setSettingsFeedback({ tone: 'success', message: e.target.checked ? 'Compact density enabled.' : 'Comfortable density enabled.' });
                      }}
                    />
                    <span className="slider" />
                  </label>
                </div>

                {/* Reduced Motion */}
                <div className="settings-preference settings-preference--switch">
                  <div className="flex items-start gap-3 min-w-0 pr-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <Sparkles className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold text-white">Reduce Interface Motion</span>
                      <span className="text-[11px] text-slate-400">Disables intense glowing pulses, radar sweeps, and transition animations.</span>
                    </div>
                  </div>
                  <label className="toggle shrink-0">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Reduce interface motion"
                      checked={reducedMotion}
                      onChange={(e) => {
                        setReducedMotion(e.target.checked);
                        setSettingsFeedback({ tone: 'success', message: e.target.checked ? 'Interface motion reduced.' : 'Standard interface motion restored.' });
                      }}
                    />
                    <span className="slider" />
                  </label>
                </div>

                {/* Streamer & Privacy Mode */}
                <div className="settings-preference settings-preference--switch">
                  <div className="flex items-start gap-3 min-w-0 pr-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <EyeOff className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold text-white">Streamer &amp; Privacy Mode</span>
                      <span className="text-[11px] text-slate-400">Masks summoner names, Riot IDs, and friend identities across the entire interface for streaming and screenshots.</span>
                    </div>
                  </div>
                  <label className="toggle shrink-0">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Streamer and privacy mode"
                      checked={streamerMode}
                      onChange={(e) => {
                        setStreamerMode(e.target.checked);
                        setSettingsFeedback({ tone: 'success', message: e.target.checked ? 'Streamer & privacy mode enabled.' : 'Streamer & privacy mode disabled.' });
                      }}
                    />
                    <span className="slider" />
                  </label>
                </div>

                {/* Automatic Updates */}
                <div className="settings-preference settings-preference--switch">
                  <div className="flex items-start gap-3 min-w-0 pr-3">
                    <span className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-cyan-300 shrink-0">
                      <Download className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-semibold text-white">Automatic Update Checks</span>
                      <span className="text-[11px] text-slate-400">Notifies you silently when a newer verified release of RiftOps is published.</span>
                    </div>
                  </div>
                  <label className="toggle shrink-0">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label="Automatically check for updates"
                      checked={prefUpdates}
                      onChange={(e) => {
                        setPrefUpdates(e.target.checked);
                        void persistPreferences({ checkUpdates: e.target.checked }).catch((err) =>
                          showToast('Save failed', errorMessage(err), 'error')
                        );
                      }}
                    />
                    <span className="slider" />
                  </label>
                </div>
              </div>
            </section>
          )}
          </div>
        )}

        {/* RIGHT COLUMN: League Installation, Specs & Maintenance */}
        {(activeTab === 'all' || activeTab === 'league' || activeTab === 'system') && (
          <div className="space-y-5">
            {/* Card 3: League Installation */}
            {(activeTab === 'all' || activeTab === 'league') && (
            <section className="ro-glass-panel p-5 rounded-2xl space-y-4" id="settings-league">
              <div className="flex items-center gap-3 pb-3 border-b border-white/5">
                <span className="w-9 h-9 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-400">
                  <FolderOpen className="w-4 h-4" />
                </span>
                <div>
                  <small>LEAGUE INSTALLATION</small>
                  <h2>Client Location & Desktop</h2>
                  <p>Configure the Riot Client executable RiftOps binds to.</p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">Installation Engine Status</span>
                  <StatusBadge tone={pathStatus.tone}>{pathStatus.label}</StatusBadge>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text">Riot Client Executable Path</label>
                  <input
                    aria-label="Riot Client location"
                    name="riot-client-location"
                    autoComplete="off"
                    spellCheck={false}
                    value={riotClientPath}
                    disabled={riotLocationBusy}
                    onChange={(event) => setRiotClientPath(event.target.value)}
                    placeholder={
                      snapshot.Platform === 'darwin'
                        ? '/Applications/League of Legends.app'
                        : 'Auto-detected path or path to RiotClientServices.exe'
                    }
                    className="w-full text-xs font-mono bg-bg-card border border-white/10 rounded-lg px-3 py-2 text-text focus:border-primary focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={riotLocationBusy}
                    onClick={() => void updateRiotLocation(apiActions.detectRiotClientLocation, 'Installation detected and saved.')}
                    className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-xs"
                  >
                    <Search className={`w-3.5 h-3.5 ${riotLocationBusy ? 'animate-spin' : ''}`} />
                    <span>Auto-detect</span>
                  </button>

                  <button
                    type="button"
                    disabled={riotLocationBusy || !riotClientPath.trim()}
                    onClick={() => void updateRiotLocation(() => apiActions.saveRiotClientLocation(riotClientPath), 'Saved and validated.')}
                    className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-xs"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Save Path</span>
                  </button>

                  {snapshot.Platform === 'darwin' && (
                    <button
                      type="button"
                      disabled={riotLocationBusy}
                      onClick={() => void updateRiotLocation(apiActions.browseRiotClientLocation, 'Application selected and saved.')}
                      className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-xs"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Browse…</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={riotLocationBusy || !riotClientPath}
                    onClick={() => void updateRiotLocation(apiActions.clearRiotClientLocation, 'Saved override cleared; automatic discovery restored.')}
                    className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                </div>

                {/* Windows Autostart */}
                {snapshot.Platform === 'windows' && (
                  <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-dark-bg/40 border border-white/5 hover:border-white/10 transition mt-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-bold text-white">Start RiftOps with Windows</span>
                      <span className="text-[11px] text-text-dim">Automatically launch RiftOps in the system tray when you sign in to this PC.</span>
                    </div>
                    <label className="toggle">
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label="Start RiftOps with Windows"
                        disabled={autostartBusy}
                        checked={autostartEnabled}
                        onChange={(e) => {
                          if (autostartBusy) return;
                          setAutostartBusy(true);
                          void handleAutostart(e.target.checked).finally(() => setAutostartBusy(false));
                        }}
                      />
                      <span className="slider" />
                    </label>
                  </div>
                )}

                <div className="mt-4 pt-4 border-t border-white/5 space-y-3" aria-labelledby="chat-privacy-title" aria-busy={chatPrivacyLoading}>
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-cyan-500/15 flex items-center justify-center text-cyan-300"><MessageCircle className="w-4 h-4" /></span>
                    <div><small>CHAT PRIVACY</small><h2 id="chat-privacy-title">League chat settings</h2><p>Control client notifications and typing visibility. RiftOps changes only the supported League fields.</p></div>
                  </div>
                  {!lcuConnected && (
                    <EmptyState
                      size="compact"
                      icon={MessageCircle}
                      title="League Client offline"
                      description="Connect League Client to read and adjust your client chat privacy settings."
                    />
                  )}
                  {lcuConnected && chatPrivacyLoading && !chatPrivacy && (
                    <SkeletonRowList count={3} />
                  )}
                  {lcuConnected && !chatPrivacyLoading && !chatPrivacy && (
                    <StatePanel
                      compact
                      kind={chatPrivacyError ? 'error' : 'empty'}
                      icon={MessageCircle}
                      title="Chat privacy settings unavailable"
                      description={chatPrivacyError || 'League did not expose editable chat privacy flags for this patch.'}
                      action={<button type="button" className="btn-secondary text-xs" onClick={() => loadChatPrivacy.current()}><RefreshCw />Retry</button>}
                    />
                  )}
                  {chatPrivacy && <div className="space-y-2">
                    {[
                      ['friendRequestToastsDisabled', 'Friend request toasts', 'Hide League toast notifications for new friend requests.'],
                      ['linkClickWarningEnabled', 'Link click warning', 'Warn before opening links sent through League chat.'],
                      ['messageNotificationsEnabled', 'Message notifications', 'Show notifications for incoming chat messages.'],
                      ['showWhenTypingEnabled', 'Show when typing', 'Let friends see when you are typing.'],
                      ['chatFilterDisabled', 'Chat filter', 'Keep League’s chat filter enabled for incoming messages.'],
                    ].map(([key, label, description]) => {
                      const raw = chatPrivacy.settings[key];
                      const checked = key === 'chatFilterDisabled' ? !raw : raw;
                      return <div key={key} className="flex items-center justify-between gap-4 p-3 rounded-xl bg-dark-bg/40 border border-white/5">
                        <div className="flex flex-col gap-0.5"><span className="text-xs font-bold text-white">{label}</span><span className="text-[11px] text-text-dim">{description}</span></div>
                        <label className="toggle"><input type="checkbox"
                      role="switch" aria-label={label} checked={Boolean(checked)} disabled={chatPrivacyBusy === key} onChange={(event) => { const next = key === 'chatFilterDisabled' ? !event.target.checked : event.target.checked; void updateChatPrivacy(key, next); }} /><span className="slider" /></label>
                      </div>;
                    })}
                  </div>}
                </div>
              </div>
            </section>
          )}

          {/* Card 4: System & Storage Maintenance */}
          {(activeTab === 'all' || activeTab === 'system') && (
            <section className="ro-glass-panel p-5 rounded-2xl space-y-4" id="settings-system">
              <div className="flex items-center gap-3 pb-3 border-b border-white/5">
                <span className="w-9 h-9 rounded-xl bg-cyan-500/15 flex items-center justify-center text-cyan-300">
                  <HardDrive className="w-4 h-4" />
                </span>
                <div>
                  <small>SYSTEM & MAINTENANCE</small>
                  <h2>App Storage & Runtime</h2>
                  <p>Inspect active runtime specs and perform local maintenance.</p>
                </div>
              </div>

              <div className="space-y-3">
                {/* Runtime Specs */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1 p-3 rounded-xl bg-white/[0.032]">
                    <span className="text-[11px] font-semibold tracking-wider text-text-dim uppercase">Version</span>
                    <div className="flex items-center gap-2">
                      <strong className="text-xs font-medium text-white tabular-nums">{snapshot.Version ? `v${snapshot.Version}` : 'Development build'}</strong>
                      <button
                        type="button"
                        disabled={checkingUpdates}
                        onClick={handleManualUpdateCheck}
                        className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-text-muted hover:text-white transition inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title="Check GitHub for new updates"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingUpdates ? 'animate-spin' : ''}`} />
                        <span>{checkingUpdates ? 'Checking…' : 'Check'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 p-3 rounded-xl bg-white/[0.032]">
                    <span className="text-[11px] font-semibold tracking-wider text-text-dim uppercase">Architecture</span>
                    <strong className="text-xs font-medium text-white">{platformLabel}</strong>
                  </div>
                  <div className="flex flex-col gap-1 p-3 rounded-xl bg-white/[0.032]">
                    <span className="text-[11px] font-semibold tracking-wider text-text-dim uppercase">Chat port</span>
                    <strong className="text-xs font-medium text-white tabular-nums">{snapshot.ChatPort > 0 ? snapshot.ChatPort : 'Standby'}</strong>
                  </div>
                  <div className="flex flex-col gap-1 p-3 rounded-xl bg-white/[0.032]">
                    <span className="text-[11px] font-semibold tracking-wider text-text-dim uppercase">LCU status</span>
                    <strong className={`text-xs font-medium inline-flex items-center gap-1.5 ${lcuConnected ? 'text-emerald-300' : 'text-slate-300'}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${lcuConnected ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                      {lcuConnected ? 'Connected' : 'Offline'}
                    </strong>
                  </div>
                </div>

                {/* Trusted local chat proxy */}
                {proxyError && (
                  <StateBanner kind="warning" compact message={proxyError} />
                )}
                <div className="p-3.5 rounded-xl bg-dark-bg/40 border border-cyan-400/30 space-y-3">
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-cyan-500/15 flex items-center justify-center text-cyan-300">
                      <ShieldCheck className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-xs font-bold text-white">Trusted local chat proxy</strong>
                        <StatusBadge tone={proxySetup?.certificateReady && proxySetup.loopbackReady ? 'live' : proxySetup?.bundled && !proxySetup.certificateReady ? 'warning' : 'neutral'}>
                          {proxySetup?.certificateReady && proxySetup.loopbackReady
                            ? (proxySetup.bundled ? 'Built in' : 'Ready')
                            : proxySetup?.bundled && !proxySetup.certificateReady
                              ? 'Certificate expired'
                              : proxySetup?.bundled && !proxySetup.loopbackReady
                                ? 'Needs loopback DNS'
                                : (proxySetup?.configured && !proxySetup.loopbackReady ? 'Needs loopback DNS' : 'Not configured')}
                        </StatusBadge>
                      </div>
                      <p className="text-[11px] text-text-dim mt-1">
                        {proxySetup?.bundled && proxySetup.certificateReady
                          ? `This release includes a trusted certificate for ${proxySetup.hostname || 'the RiftOps local hostname'}. End users do not need a DuckDNS token.`
                          : proxySetup?.bundled && !proxySetup.certificateReady
                            ? `The bundled certificate for ${proxySetup.hostname || 'the RiftOps local hostname'} expired, so Riot falls back to native online chat. Renew it below with your DuckDNS token or install an updated RiftOps build.`
                            : 'Optional personal-PC setup using your free DuckDNS hostname and a Let’s Encrypt certificate. The token is used once in memory and is never saved or logged.'}
                      </p>
                    </div>
                  </div>

                  {(!proxySetup?.bundled || !proxySetup?.certificateReady) && <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-text-dim">DuckDNS hostname</span>
                      <input
                        value={proxyHostname}
                        onChange={(event) => setProxyHostname(event.target.value)}
                        placeholder="riftops-local-hassan.duckdns.org"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={proxyBusy}
                        className="w-full text-xs font-mono bg-bg-card border border-white/10 rounded-lg px-3 py-2 text-text focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-text-dim">DuckDNS token</span>
                      <input
                        type="password"
                        value={proxyToken}
                        onChange={(event) => setProxyToken(event.target.value)}
                        placeholder="Paste locally; never send it in chat"
                        autoComplete="new-password"
                        disabled={proxyBusy}
                        className="w-full text-xs font-mono bg-bg-card border border-white/10 rounded-lg px-3 py-2 text-text focus:border-primary focus:outline-none"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-text-dim">Optional ACME email</span>
                    <input
                      type="email"
                      value={proxyEmail}
                      onChange={(event) => setProxyEmail(event.target.value)}
                      placeholder="Used only for certificate notices"
                      autoComplete="email"
                      disabled={proxyBusy}
                      className="w-full text-xs bg-bg-card border border-white/10 rounded-lg px-3 py-2 text-text focus:border-primary focus:outline-none"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" disabled={proxyBusy} onClick={() => void handleProxySetup()} className="btn-primary inline-flex items-center gap-2 px-3 py-2 text-xs">
                      <ShieldCheck className={`w-3.5 h-3.5 ${proxyBusy ? 'animate-pulse' : ''}`} />
                      {proxyBusy ? 'Setting up…' : proxySetup?.bundled ? 'Renew certificate' : 'Set up trusted chat'}
                    </button>
                    {proxySetup?.configured && !proxySetup?.bundled && (
                      <button type="button" disabled={proxyBusy} onClick={() => void handleProxyClear()} className="btn-secondary inline-flex items-center gap-2 px-3 py-2 text-xs">
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove setup
                      </button>
                    )}
                    {proxySetup?.expiresAt && <span className="text-[10px] text-text-dim">Certificate expires {new Date(proxySetup.expiresAt).toLocaleDateString()}</span>}
                  </div>
                  </>}
                  {proxySetup?.bundled && !proxySetup.loopbackReady && (
                    <p className="text-[10px] text-cyan-300">
                      The bundled hostname must resolve to 127.0.0.1. The installer or your local DNS/hosts policy must provide that loopback mapping.
                    </p>
                  )}
                  <p className="text-[10px] text-text-dim">
                    Riot Client must be fully closed before launching through RiftOps. RiftOps will never restart your PC or silently kill Riot.
                  </p>
                </div>

                {/* Maintenance Actions */}
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={handleClearCacheConfirm}
                    className="btn-secondary w-full justify-between py-2 text-xs"
                  >
                    <span className="flex items-center gap-2">
                      <Trash2 className="w-3.5 h-3.5 text-cyan-300" />
                      <span>Clear RiftOps Asset & Catalog Cache</span>
                    </span>
                    <span className="text-[10px] text-text-dim">Re-downloads fresh</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleResetConfirm}
                    className="btn-secondary w-full justify-between py-2 text-xs"
                  >
                    <span className="flex items-center gap-2">
                      <RotateCcw className="w-3.5 h-3.5 text-cyan-300" />
                      <span>Reset Layout Density & Tab Filters</span>
                    </span>
                    <span className="text-[10px] text-text-dim">Defaults</span>
                  </button>
                </div>

                {/* Application Quit */}
                <div className="pt-3 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={handleQuit}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-danger/15 text-danger border border-danger/30 hover:bg-danger hover:text-white transition text-xs font-bold"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>Quit RiftOps Application</span>
                  </button>
                </div>
              </div>
            </section>
          )}
          </div>
        )}

        {/* FULL WIDTH SECTION: Developer Tools & Diagnostics */}
        {(activeTab === 'diagnostics' || activeTab === 'all') && (
          <div className="col-span-full space-y-4">
            <section className="ro-glass-panel p-5 rounded-2xl space-y-4" aria-labelledby="settings-diagnostics-title">
              <div className="flex items-center justify-between pb-3 border-b border-white/5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
                    <Terminal className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 id="settings-diagnostics-title" className="font-bold text-sm text-white">Developer Diagnostics & Logs</h2>
                    <p className="text-xs text-text-muted">Live console logs and internal client event stream for troubleshooting</p>
                  </div>
                </div>
              </div>
              <LogViewer logs={logs} onClear={onClearLogs || (() => {})} />
            </section>
          </div>
        )}
      </div>
      </div>
      </div>
    </div>
  );
}
