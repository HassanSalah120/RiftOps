export interface DraftEvent {
  sessionId?: string;
  timestamp: string;
  phase?: string;
  type: string;
  actionId?: number;
  actionType?: string;
  championId?: number;
  timerRemainingMs?: number;
  durationMs?: number;
  outcome: string;
  reason?: string;
}

export interface DraftEventsSnapshot {
  sessionKey?: string;
  events: DraftEvent[];
  archivedEvents?: DraftEvent[];
  lastConfirmedAt?: string;
}

export interface Snapshot {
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
}

export interface LogLine {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface AssistantMessage {
  text: string;
  action: string | null;
  tab: 'dashboard' | 'settings' | null;
}

export interface Notification {
  title: string;
  message: string;
  type: 'info' | 'success' | 'error';
}

export interface ConfirmAction {
  open: boolean;
  title: string;
  message: string;
  actionLabel: string;
  danger: boolean;
  onConfirm: () => void | Promise<void>;
}

export interface Release {
  version: string;
  url: string;
  name?: string;
  notes?: string;
  checksumAvailable?: boolean;
  signatureStatus?: 'not-verified-by-updater';
  downloadAssetNames?: string[];
}

export type Tab = 'dashboard' | 'accounts' | 'play' | 'live' | 'social' | 'history' | 'skins' | 'progress' | 'loot' | 'qol' | 'remote' | 'settings';

/** Go-compatible game codes — these are what ParseGame() accepts */
export const GAMES = [
  { value: "lol",      label: "League of Legends",     color: "#22d3ee", bg: "from-cyan-500/20 via-blue-500/15 to-blue-950/30" },
  { value: "valorant", label: "VALORANT",               color: "#ff4655", bg: "from-red-900/40 via-stone-950/30 to-red-950/40" },
  { value: "lor",      label: "Legends of Runeterra",   color: "#22d3ee", bg: "from-cyan-500/15 via-slate-950/30 to-blue-500/20" },
  { value: "lion",     label: "2XKO",                   color: "#ff0055", bg: "from-rose-900/40 via-slate-950/30 to-pink-950/40" },
  { value: "riot-client", label: "Riot Client",         color: "#00b4d8", bg: "from-sky-900/40 via-blue-950/30 to-slate-950/40" },
] as const;

/** Look up display label from a game code */
export function gameLabel(code: string): string {
  return GAMES.find((g) => g.value === code)?.label ?? 'Not selected';
}

/** Look up game display color from a game code */
export function gameColor(code: string): string {
  return GAMES.find((g) => g.value === code)?.color ?? '#8888a0';
}

export const REGIONS = ["Auto", "BR1", "EUN1", "EUW1", "JP1", "KR", "LA1", "LA2", "NA1", "OC1", "PH2", "SG2", "TH2", "TR1", "TW2", "VN2"] as const;

/** Predefined avatar colors for profile color dots */
export const AVATAR_COLORS = [
  '#22d3ee', // hextech gold
  '#ff4655', // riot red
  '#22d3ee', // hextech teal
  '#f97316', // orange
  '#10b981', // emerald
  '#03b6c1', // cyan
  '#3b82f6', // electric blue accent
  '#3b82f6', // blue
] as const;

export interface DesktopWindowBridge {
  riftopsStartWindowResize?: (edge: string) => void;
  riftopsIsWindowMaximized?: () => Promise<boolean> | boolean;
  riftopsCloseWindow?: () => void;
  riftopsOpenExternal?: (url: string) => Promise<void> | void;
  MSStream?: unknown;
}

export interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}
