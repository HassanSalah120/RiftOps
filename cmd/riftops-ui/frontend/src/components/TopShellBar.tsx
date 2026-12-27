import React, { useCallback, useEffect, useState } from 'react';
import {
  Radio,
  Bell,
  BookOpen,
  CircleUserRound,
  Eye,
  EyeOff,
  Flame,
  Gem,
  Play,
  Minus,
  MoreHorizontal,
  House,
  Search,
  Settings,
  Smartphone,
  Layers,
  Swords,
  Users,
  Zap,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ConfirmAction, Tab } from '../types';
import { useLocale } from '../context/localeContext';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { tabAvailable } from '../lib/clientCapabilities';
import { livePhaseLabel, normalizeLivePhase } from '../lib/liveSession';
import { MOBILE_PRIMARY_TABS, visibleAllNavEntries } from '../lib/navigation';
import AccountSwitcherPopover from './AccountSwitcherPopover';
import ConfirmModal from './ConfirmModal';
import HealthIndicator from './HealthIndicator';
import { performanceLabel } from '../lib/clientTelemetry';

const TAB_ICONS: Record<Tab, LucideIcon> = {
  dashboard: House,
  accounts: CircleUserRound,
  play: Play,
  live: Radio,
  history: Swords,
  social: Users,
  skins: Layers,
  progress: BookOpen,
  loot: Gem,
  qol: Zap,
  remote: Smartphone,
  settings: Settings,
};

interface TopShellBarProps {
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
  remoteClient?: boolean;
  platform?: string;
  onOpenCommandPalette: () => void;
  onOpenNotifications: () => void;
  unreadNotifications?: number;
  notificationCenterOpen?: boolean;
  activeProfileId?: string;
  onRefreshSnapshot?: () => Promise<void>;
  showToast?: (title: string, message: string, type?: 'info' | 'success' | 'error') => void;
  presenceMasked?: boolean;
  onToggleMasking?: (enabled: boolean) => void;
  onDodge?: () => void;
  commandBusy?: boolean;
}

export default function TopShellBar({
  activeTab,
  onTabChange,
  remoteClient = false,
  platform = '',
  onOpenCommandPalette,
  onOpenNotifications,
  unreadNotifications = 0,
  notificationCenterOpen = false,
  activeProfileId,
  onRefreshSnapshot,
  showToast,
  presenceMasked = false,
  onToggleMasking,
  onDodge,
  commandBusy = false,
}: TopShellBarProps) {
  const { t } = useLocale();
  const { connected, stale, qol, health } = useLCUConnection();
  const [isMaximized, setIsMaximized] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dodgeConfirm, setDodgeConfirm] = useState<ConfirmAction | null>(null);

  const telemetryRef = useDialogFocus<HTMLDivElement>(telemetryOpen, () => setTelemetryOpen(false));
  const moreRef = useDialogFocus<HTMLDivElement>(moreOpen, () => setMoreOpen(false));

  const isMacOS =
    platform === 'darwin' ||
    (!platform &&
      typeof navigator !== 'undefined' &&
      /mac/i.test(navigator.platform || navigator.userAgent) &&
      typeof window.riftopsMinimizeWindow !== 'function');

  const checkMaximized = useCallback(async () => {
    if (typeof window.riftopsIsWindowMaximized === 'function') {
      try {
        setIsMaximized(Boolean(await window.riftopsIsWindowMaximized()));
      } catch {
        // Optional window state check.
      }
      return;
    }
    try {
      const res = await fetch('/api/window/state');
      if (res.ok) {
        const data = await res.json();
        setIsMaximized(Boolean(data.maximized));
      }
    } catch {
      // Browser preview fallback.
    }
  }, []);

  useEffect(() => {
    if (remoteClient || isMacOS) return;
    void checkMaximized();
    const handleResize = () => void checkMaximized();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [checkMaximized, remoteClient, isMacOS]);

  useEffect(() => {
    if (!telemetryOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (telemetryRef.current && !telemetryRef.current.contains(target)) {
        setTelemetryOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [telemetryOpen, telemetryRef]);

  const handleMinimize = () => {
    if (typeof window.riftopsMinimizeWindow === 'function') {
      window.riftopsMinimizeWindow();
    } else {
      fetch('/api/window/minimize', { method: 'POST' }).catch(() => {});
    }
  };

  const handleMaximizeToggle = async () => {
    if (typeof window.riftopsMaximizeWindow === 'function') {
      await window.riftopsMaximizeWindow();
    } else {
      await fetch('/api/window/maximize', { method: 'POST' }).catch(() => {});
    }
    window.setTimeout(() => void checkMaximized(), 100);
  };

  const handleClose = () => {
    if (typeof window.riftopsCloseWindow === 'function') {
      window.riftopsCloseWindow();
    } else {
      fetch('/api/window/close', { method: 'POST' }).catch(() => {});
    }
  };

  const handleDragStart = (event: React.MouseEvent) => {
    if (remoteClient || isMacOS || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button, a, input, select, .ro-no-drag')) return;
    if (typeof window.riftopsStartWindowDrag === 'function') {
      window.riftopsStartWindowDrag();
    }
  };

  const translatedLabel = (localeKey: string, fallback: string) => {
    const value = t(localeKey);
    return value && value !== localeKey ? value : fallback;
  };

  const sessionPhase = normalizeLivePhase(qol?.phase, qol?.queueState);
  const isChampSelect = connected && sessionPhase === 'CHAMP_SELECT';
  const leagueLabel = !connected ? t('shell.leagueOffline') : stale ? t('shell.retrying') : sessionPhase === 'IDLE' ? t('shell.leagueConnected') : livePhaseLabel(sessionPhase);
  const perf = performanceLabel(health);
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';

  const allNavEntries = visibleAllNavEntries(remoteClient);

  return (
    <>
      <header className="ro-top-chrome">
        {/* Single Minimal Frosted Top Command Bar */}
        <div
          className="ro-command-bar"
          onMouseDown={handleDragStart}
          onDoubleClick={!remoteClient && !isMacOS ? (event) => { if (!(event.target as HTMLElement).closest('button, .ro-no-drag')) void handleMaximizeToggle(); } : undefined}
          role="group"
          aria-label="RiftOps header bar"
        >
          <div className="ro-brand">
            <img src="/branding/rift-mark.svg" width="32" height="32" alt="" />
            <strong>RiftOps</strong>
            {remoteClient && (
              <span className="hidden sm:inline-block text-[11px] font-medium text-[#94a3b8] truncate">
                Phone Companion
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Search RiftOps commands"
            title={`Search commands (${shortcut})`}
            className="ro-no-drag ro-header-search hidden md:flex justify-self-center"
          >
            <Search className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-start truncate">{t('shell.searchCommands')}</span>
            <kbd className="px-1.5 py-0.5 rounded bg-black/40 border border-white/12 text-[10px] font-mono text-cyan-300 leading-none">
              {shortcut}
            </kbd>
          </button>

          <div className="ro-tools ro-no-drag flex items-center gap-2 min-w-0 justify-self-end">
            <div className="hidden lg:flex items-center gap-2">
              <div className="relative" ref={telemetryRef}>
                <button
                  type="button"
                  onClick={() => setTelemetryOpen((open) => !open)}
                  aria-haspopup="dialog"
                  aria-expanded={telemetryOpen}
                  aria-label={`League Client status: ${leagueLabel}`}
                  title="League Client telemetry & latency"
                  className={`ro-session-pill ${connected ? 'ro-session-pill--live' : ''}`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: connected ? perf.color : '#64748b', boxShadow: connected ? `0 0 8px ${perf.color}` : 'none' }}
                  />
                  <span className="truncate max-w-[155px]">{leagueLabel}</span>
                  {connected && health?.latencyMs !== undefined && health?.latencyMs !== null ? (
                    <span className="ro-session-latency">{health.latencyMs}ms</span>
                  ) : null}
                </button>

                {telemetryOpen && (
                  <div
                    role="dialog"
                    aria-label="League Client telemetry"
                    className="absolute right-0 top-full mt-2 w-[310px] max-w-[calc(100vw-24px)] rounded-2xl ro-inspector-glass p-4 z-50"
                  >
                    <HealthIndicator />
                  </div>
                )}
              </div>

              {isChampSelect && onDodge && (
                <button
                  type="button"
                  disabled={commandBusy}
                  aria-busy={commandBusy}
                  aria-label="Leave Champion Select (Dodge)"
                  onClick={() =>
                    setDodgeConfirm({
                      open: true,
                      title: 'Leave Champion Select (Dodge)?',
                      message:
                        'This will dodge the current lobby. League LP penalties and timer lockouts apply according to standard Riot queue rules.',
                      actionLabel: 'Dodge Lobby Now',
                      danger: true,
                      onConfirm: () => {
                        setDodgeConfirm(null);
                        onDodge();
                      },
                    })
                  }
                  title="Leave Champion Select (Dodge)"
                  className="ro-session-pill ro-session-pill--danger"
                >
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Dodge</span>
                </button>
              )}

              {!remoteClient && (
                <button
                  type="button"
                  disabled={commandBusy}
                  aria-busy={commandBusy}
                  aria-pressed={presenceMasked}
                  aria-label={presenceMasked ? 'Disable Ghost Mode' : 'Enable Ghost Mode'}
                  onClick={() => onToggleMasking?.(!presenceMasked)}
                  title={
                    presenceMasked
                      ? 'Turn off presence masking'
                      : 'Turn on presence masking'
                  }
                  className={`ro-session-pill ${presenceMasked ? 'ro-session-pill--ghost' : ''}`}
                >
                  {presenceMasked ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                      <span>{t('shell.ghostOn')}</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      <span>{t('shell.ghostOff')}</span>
                    </>
                  )}
                </button>
              )}

              {!remoteClient && (
                <AccountSwitcherPopover
                  activeProfileId={activeProfileId}
                  onRefreshSnapshot={onRefreshSnapshot}
                  onOpenAccountsHub={() => onTabChange('accounts')}
                  showToast={showToast}
                  compact
                  align="right"
                />
              )}
            </div>

            <div className="ro-header-capsule">
              <button
                type="button"
                onClick={onOpenCommandPalette}
                aria-label="Search commands"
                title={`Search commands (${shortcut})`}
                className="md:hidden w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#94a3b8] hover:text-[#f8fafc] grid place-items-center cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onOpenNotifications}
                aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ''}`}
                aria-haspopup="dialog"
                aria-expanded={notificationCenterOpen}
                title="Notifications"
                className="relative w-6 h-6 rounded-md hover:bg-white/[0.08] text-[#94a3b8] hover:text-[#f8fafc] grid place-items-center cursor-pointer transition"
              >
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                {unreadNotifications > 0 && (
                  <span className="ro-unread absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-1 rounded-full bg-gradient-to-br from-cyan-500 to-blue-500 text-white text-[9px] font-bold grid place-items-center tabular-nums">
                    {unreadNotifications > 9 ? '9+' : unreadNotifications}
                  </span>
                )}
              </button>

            </div>

            {!remoteClient && !isMacOS && (
              <div className="hidden md:flex items-center gap-0.5 pl-1.5 border-l border-white/10" aria-label="Window controls">
                <button
                  type="button"
                  onClick={handleMinimize}
                  title="Minimize"
                  aria-label="Minimize"
                  className="w-7 h-7 rounded-md hover:bg-white/[0.08] text-[#94a3b8] hover:text-[#f8fafc] grid place-items-center cursor-pointer transition"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleMaximizeToggle()}
                  title={isMaximized ? 'Restore' : 'Maximize'}
                  aria-label={isMaximized ? 'Restore' : 'Maximize'}
                  className="w-7 h-7 rounded-md hover:bg-white/[0.08] text-[#94a3b8] hover:text-[#f8fafc] grid place-items-center cursor-pointer transition"
                >
                  {isMaximized ? (
                    <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none">
                      <rect x="2.5" y="5.5" width="8" height="8" rx="1" stroke="currentColor" strokeWidth="1.2" />
                      <path
                        d="M5.5 5.5V3.5C5.5 2.94772 5.94772 2.5 6.5 2.5H12.5C13.0523 2.5 13.5 2.94772 13.5 3.5V9.5C13.5 10.0523 13.0523 10.5 12.5 10.5H10.5"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      />
                    </svg>
                  ) : (
                    <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none">
                      <rect x="3.5" y="3.5" width="9" height="9" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  title="Close to tray"
                  aria-label="Close"
                  className="w-7 h-7 rounded-md hover:bg-rose-500/25 text-[#94a3b8] hover:text-rose-300 grid place-items-center cursor-pointer transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Responsive Mobile / Phone Companion Bottom Dock */}
      <nav className="ro-mobile-dock" aria-label="Mobile workspaces">
        {MOBILE_PRIMARY_TABS.filter((tab) => tabAvailable(tab, remoteClient)).map((tab) => {
          const entry = allNavEntries.find((item) => item.key === tab);
          if (!entry) return null;
          const Icon = TAB_ICONS[tab];
          const active = activeTab === tab;
          return (
            <button
              type="button"
              key={tab}
              onClick={() => onTabChange(tab)}
              aria-current={active ? 'page' : undefined}
              className={`flex-1 flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl text-[11px] font-semibold transition ${
                active
                  ? 'text-white bg-gradient-to-r from-cyan-500/25 to-blue-500/15 border border-cyan-400/35'
                  : 'text-[#94a3b8]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{entry.mobileLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-label="More workspaces"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={`flex-1 flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl text-[11px] font-semibold transition ${
            !MOBILE_PRIMARY_TABS.includes(activeTab)
              ? 'text-white bg-gradient-to-r from-cyan-500/25 to-blue-500/15 border border-cyan-400/35'
              : 'text-[#94a3b8]'
          }`}
        >
          <MoreHorizontal className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div
          className="workspace-menu-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) setMoreOpen(false);
          }}
        >
          <div
            ref={moreRef}
            tabIndex={-1}
            className="workspace-menu"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-menu-title"
          >
            <header>
              <h2 id="workspace-menu-title">Workspaces</h2>
              <button type="button" aria-label="Close workspaces" onClick={() => setMoreOpen(false)}>
                <X />
              </button>
            </header>
            <div>
              {allNavEntries.map((item) => {
                const Icon = TAB_ICONS[item.key];
                return (
                  <button
                    type="button"
                    key={item.key}
                    aria-current={item.key === activeTab ? 'page' : undefined}
                    onClick={() => {
                      setMoreOpen(false);
                      onTabChange(item.key);
                    }}
                  >
                    <Icon />
                    <span>
                      <strong>{translatedLabel(item.localeKey, item.label)}</strong>
                      <small>{item.hint}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {dodgeConfirm && <ConfirmModal action={dodgeConfirm} onClose={() => setDodgeConfirm(null)} />}
    </>
  );
}
