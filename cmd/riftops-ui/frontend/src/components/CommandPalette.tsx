import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Bell, BookOpen, Check, CheckCircle2, CircleStop, Command, Gem, History, Play, Radar, RadioTower, RefreshCw, RotateCcw, Search, Settings, Shield, Sparkles, Swords, Users, Wand2, X, type LucideIcon } from 'lucide-react';
import type { Tab } from '../types';
import { commandAvailable } from '../lib/clientCapabilities';
import { useDialogFocus } from '../hooks/useDialogFocus';

type PaletteCommand = {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  tab?: Tab;
  action?: string;
  requiresLCU?: boolean;
};

const COMMANDS: PaletteCommand[] = [
  { id: 'dashboard', label: 'Open Home', description: 'Launch games and manage presence', icon: Radar, tab: 'dashboard' },
  { id: 'play-flow', label: 'Open Play & Queue', description: 'Choose a queue and automate champion select', icon: Swords, tab: 'play' },
  { id: 'live-session', label: 'Open Live Game', description: 'Follow queue, ready check, champion select, and the current match', icon: Activity, tab: 'live' },
  { id: 'social', label: 'Open Friends', description: 'Friends, party invites, and chat settings', icon: Users, tab: 'social' },
  { id: 'qol', label: 'Open Automations', description: 'Queue, automation, champion select, and post-game controls', icon: Wand2, tab: 'qol' },
  { id: 'history', label: 'Open Match History', description: 'Review recent games and performance', icon: History, tab: 'history' },
  { id: 'skins', label: 'Open Skins & Splash', description: 'Browse skins and customize your profile', icon: Sparkles, tab: 'skins' },
  { id: 'progress', label: 'Open Progress', description: 'Review missions, mastery, and rewards', icon: BookOpen, tab: 'progress' },
  { id: 'loot', label: 'Open Hextech Loot', description: 'Review shards, essence, and crafting', icon: Gem, tab: 'loot' },
  { id: 'remote', label: 'Open Phone Companion', description: 'Pair and manage phone sessions', icon: RadioTower, tab: 'remote' },
  { id: 'settings', label: 'Open Settings', description: 'App preferences and Riot Client location', icon: Settings, tab: 'settings' },
  { id: 'launch', label: 'Launch selected game', description: 'Run the preflight launch flow', icon: Check, action: 'launch' },
  { id: 'restart', label: 'Restart Riot Client', description: 'Close Riot Client and the selected game, then start them again', icon: RotateCcw, action: 'restart' },
  { id: 'stop', label: 'Stop RiftOps', description: 'Stop the engine and presence bridge', icon: CircleStop, action: 'stop' },
  { id: 'accept', label: 'Accept ready check', description: 'Confirm the active League ready check', icon: CheckCircle2, action: 'accept', requiresLCU: true },
  { id: 'start-queue', label: 'Start matchmaking', description: 'Start the current lobby queue', icon: Play, action: 'start-queue', requiresLCU: true },
  { id: 'stop-queue', label: 'Stop matchmaking', description: 'Stop the active queue search', icon: CircleStop, action: 'stop-queue', requiresLCU: true },
  { id: 'play-again', label: 'Play again', description: 'Return to the lobby after a match', icon: RotateCcw, action: 'play-again', requiresLCU: true },
  { id: 'toggle-mask', label: 'Toggle presence shield', description: 'Enable or disable presence masking', icon: Shield, action: 'toggle-mask' },
  { id: 'refresh', label: 'Refresh client state', description: 'Reload Riot Client and RiftOps status', icon: RefreshCw, action: 'refresh' },
  { id: 'notifications', label: 'Open notifications', description: 'Review recent RiftOps activity', icon: Bell, action: 'notifications' },
];

export default function CommandPalette({
  open,
  onClose,
  onSelectTab,
  onCommand,
  remoteClient = false,
  lcuConnected = true,
}: {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: Tab) => void;
  onCommand?: (command: string) => void;
  remoteClient?: boolean;
  lcuConnected?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useDialogFocus<HTMLElement>(open, onClose, inputRef);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const available = COMMANDS.filter((command) => commandAvailable(command, remoteClient));
    return available.filter((command) => !normalized || `${command.label} ${command.description}`.toLowerCase().includes(normalized));
  }, [query, remoteClient]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(Math.max(0, filtered.length - 1));
  }, [activeIndex, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-command-index="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const isDisabled = (command: PaletteCommand) => Boolean(command.requiresLCU && !lcuConnected);
  const activeCommand = filtered[activeIndex];

  const choose = (command: PaletteCommand | undefined) => {
    if (!command || isDisabled(command)) return;
    if (command.tab) onSelectTab(command.tab);
    if (command.action) onCommand?.(command.action);
    onClose();
  };

  return (
    <div className="command-palette__backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section ref={dialogRef} tabIndex={-1} className="command-palette" role="dialog" aria-modal="true" aria-label="RiftOps command palette">
        <div className="command-palette__search">
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            name="riftops-command-search"
            role="combobox"
            aria-expanded={true}
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeCommand ? `cmd-opt-${activeCommand.id}` : undefined}
            autoComplete="off"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => Math.min(index + 1, Math.max(0, filtered.length - 1))); }
              if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)); }
              if (event.key === 'Enter') { event.preventDefault(); choose(filtered[activeIndex]); }
            }}
            placeholder="Search RiftOps…"
            aria-label="Search commands"
          />
          {query && (
            <button type="button" onClick={() => { setQuery(''); setActiveIndex(0); inputRef.current?.focus(); }} aria-label="Clear search">
              <X />
            </button>
          )}
          <kbd>ESC</kbd>
          <button type="button" onClick={onClose} aria-label="Close command palette"><X /></button>
        </div>

        <div className="command-palette__hint"><Command aria-hidden="true" /> <span>Navigate with arrow keys</span><span className="command-palette__hint-spacer" /><span>Press Enter to open</span></div>

        <div ref={listRef} id="command-palette-listbox" role="listbox" aria-label="Commands" className="command-palette__list">
          {filtered.map((command, index) => {
            const Icon = command.icon;
            const active = index === activeIndex;
            const disabled = isDisabled(command);
            return (
              <button
                key={command.id}
                id={`cmd-opt-${command.id}`}
                data-command-index={index}
                role="option"
                aria-selected={active}
                aria-disabled={disabled || undefined}
                disabled={disabled}
                type="button"
                className={`command-palette__item ${active ? 'is-active' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(command)}
                title={disabled ? 'Connect League Client to run this command' : undefined}
              >
                <span className="command-palette__item-icon"><Icon aria-hidden="true" /></span>
                <span className="command-palette__item-copy">
                  <strong>{command.label}</strong>
                  <small>{disabled ? 'League Client offline — connect League first' : command.description}</small>
                </span>
                {active && !disabled && <span className="command-palette__item-enter">↵</span>}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="command-palette__empty flex flex-col items-center gap-2 py-6">
              <span>No commands match “{query}”.</span>
              <button
                type="button"
                className="ro-btn-ghost text-xs py-1 px-2.5"
                onClick={() => { setQuery(''); setActiveIndex(0); inputRef.current?.focus(); }}
              >
                Reset search
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
