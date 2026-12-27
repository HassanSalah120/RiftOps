export type LiveSessionPhase =
  | 'IDLE'
  | 'QUEUE'
  | 'READY_CHECK'
  | 'CHAMP_SELECT'
  | 'LOADING'
  | 'IN_GAME'
  | 'RECONNECTING'
  | 'POST_GAME'
  | 'CLASH';
const ACTIVE_PHASES = new Set<LiveSessionPhase>([
  'QUEUE', 'READY_CHECK', 'CHAMP_SELECT', 'LOADING', 'IN_GAME', 'RECONNECTING', 'POST_GAME',
]);

/** Translate the LCU's current gameflow value into the small stable state
 * machine used by the Live Session page. */
export function normalizeLivePhase(rawPhase: string | null | undefined, queueState = ''): LiveSessionPhase {
  const phase = String(rawPhase || '').trim().toLowerCase().replace(/[_ -]/g, '');
  const queue = String(queueState || '').trim().toLowerCase();
  if (phase === 'matchmaking' || phase === 'searching' || phase === 'queue' || queue === 'searching' || queue === 'inprogress') return 'QUEUE';
  if (phase === 'readycheck' || phase === 'ready') return 'READY_CHECK';
  if (phase === 'champselect' || phase === 'championselect') return 'CHAMP_SELECT';
  if (phase === 'gamestart' || phase === 'loading' || phase === 'preendofgame') return 'LOADING';
  if (phase === 'inprogress' || phase === 'ingame' || phase === 'game') return 'IN_GAME';
  if (phase === 'reconnect' || phase === 'reconnecting') return 'RECONNECTING';
  if (phase === 'endofgame' || phase === 'postgame' || phase === 'waitingforstats') return 'POST_GAME';
  if (phase === 'checkedintotournament') return 'CLASH';
  return 'IDLE';
}

export function isActiveLivePhase(phase: LiveSessionPhase): boolean {
  return ACTIVE_PHASES.has(phase);
}

export function livePhaseLabel(phase: LiveSessionPhase): string {
  switch (phase) {
    case 'QUEUE': return 'Queue';
    case 'READY_CHECK': return 'Ready';
    case 'CHAMP_SELECT': return 'Champ Select';
    case 'LOADING': return 'Loading';
    case 'IN_GAME': return 'In Game';
    case 'RECONNECTING': return 'Reconnecting';
    case 'POST_GAME': return 'Post Game';
    case 'CLASH': return 'Clash';
    default: return 'Idle';
  }
}

export function livePhaseDescription(phase: LiveSessionPhase): string {
  switch (phase) {
    case 'QUEUE': return 'Searching for a match';
    case 'READY_CHECK': return 'A match is waiting for your response';
    case 'CHAMP_SELECT': return 'Make your pick and ban decisions';
    case 'LOADING': return 'League is starting the match';
    case 'IN_GAME': return 'Match in progress';
    case 'RECONNECTING': return 'Trying to restore the League connection';
    case 'POST_GAME': return 'Match complete — results are ready';
    case 'CLASH': return 'Checked into Clash. This client waits for the cup.';
    default: return 'No active queue or game';
  }
}

export function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(safe % 60).padStart(2, '0')}`;
}

/** Turn a League mode token into the name shown on the match card. */
export function formatMatchMode(value: string): string {
  const raw = value.trim();
  const token = raw.toUpperCase();
  if (!token) return 'League match';
  if (token === 'CHERRY' || token === 'ARENA' || token.includes('ARENA')) return 'Arena';
  if (token === 'ARAM' || token === 'KIWI' || token.includes('ARAM')) return 'ARAM';
  if (token === 'PRACTICETOOL') return 'Practice Tool';
  if (token === 'CLASSIC') return 'Classic';
  if (/^\d+$/.test(raw)) return 'League match';
  return raw;
}

const QUEUE_LABELS: Record<number, string> = {
  400: 'Normal Draft',
  420: 'Ranked Solo',
  430: 'Normal Blind',
  440: 'Ranked Flex',
  450: 'ARAM',
  700: 'Clash',
  720: 'ARAM',
  1300: 'Swiftplay',
  1700: 'Arena',
  1710: 'Arena',
  1750: 'Arena',
  2400: 'ARAM',
  3140: 'Practice Tool',
  3200: 'ARAM',
  3210: 'ARAM',
  3220: 'ARAM',
  3230: 'ARAM',
  3270: 'ARAM',
};

/** Prefer League's queue name. Known ids cover the queues whose name is missing. */
export function formatMatchQueue(name: string, id = 0): string {
  const label = name.trim();
  if (label && !/^\d+$/.test(label) && !/^(invalid|none|default)$/i.test(label)) return label;
  if (QUEUE_LABELS[id]) return QUEUE_LABELS[id];
  if (id > 0) return `Queue ${id}`;
  return 'Current queue';
}

/** Name a history or home row. A raw mode such as CHERRY still becomes Arena. */
export function formatKnownQueue(id: number, mode = '', fallback = 'Match'): string {
  if (QUEUE_LABELS[id]) return QUEUE_LABELS[id];
  const raw = mode.trim();
  if (!raw) return fallback;
  const label = formatMatchMode(raw);
  if (label === 'League match') return fallback;
  return label;
}

/** Map ids and names such as "Map30" stay readable on the match card. */
export function formatMatchMap(map: string, mapNumber = 0): string {
  const raw = map.trim();
  const fromName = Number(raw.replace(/^map/i, ''));
  const numeric = mapNumber || (Number.isFinite(fromName) ? fromName : 0);
  if (numeric === 11) return "Summoner's Rift";
  if (numeric === 12) return 'Howling Abyss';
  if (numeric === 30 || /arena/i.test(raw)) return 'Arena';
  if (numeric > 0 && (!raw || /^map\d+$/i.test(raw) || /^\d+$/.test(raw))) return `Map ${numeric}`;
  return raw || 'Map unavailable';
}

export interface ChampionPortrait {
  name: string;
  icon: string;
}

/**
 * Index LCU champion-summary.json rows into ID and name lookup maps.
 * Classic / PvE variants use champion IDs >= 60000 with duplicate display names
 * (e.g. "Wukong" = 62 and 60062), so standard champions (< 60000) must take
 * precedence over classic variants regardless of row order.
 */
export function buildChampionPortraitMaps(rows: unknown): {
  byId: Map<number, ChampionPortrait>;
  byName: Map<string, ChampionPortrait>;
} {
  const byName = new Map<string, ChampionPortrait>();
  const byId = new Map<number, ChampionPortrait>();
  if (!Array.isArray(rows)) return { byId, byName };

  const standardKeys = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const id = Number(record.id);
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!Number.isFinite(id) || id <= 0 || !name) continue;
    const rawIcon = typeof record.squarePortraitPath === 'string' ? record.squarePortraitPath.trim() : '';
    const icon = rawIcon || `/lol-game-data/assets/v1/champion-icons/${id}.png`;
    const portrait: ChampionPortrait = { name, icon };
    byId.set(id, portrait);

    const isStandard = id < 60000;
    const keys = [name.toLowerCase()];
    const alias = typeof record.alias === 'string' ? record.alias.trim().toLowerCase() : '';
    if (alias && alias !== keys[0]) keys.push(alias);

    for (const key of keys) {
      if (isStandard) {
        standardKeys.add(key);
        byName.set(key, portrait);
      } else if (!standardKeys.has(key) && !byName.has(key)) {
        byName.set(key, portrait);
      }
    }
  }
  return { byId, byName };
}
