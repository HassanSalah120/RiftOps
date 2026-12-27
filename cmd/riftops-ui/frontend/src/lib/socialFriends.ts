import { asRecord, asRecords } from './errors.ts';
import { formatKnownQueue } from './liveSession.ts';

export type Friend = {
  id?: string;
  summonerId?: string;
  puuid?: string;
  gameName?: string;
  tagLine?: string;
  name?: string;
  summonerName?: string;
  displayName?: string;
  availability?: string;
  productName?: string;
  groupId?: number;
  profileIconId?: number;
  region?: string;
  mode?: string;
  queueLabel?: string;
  championId?: number;
  skinName?: string;
  rankedTier?: string;
  rankedDivision?: string;
  note?: string;
  statusMessage?: string;
  activityStartedAt?: number;
  partySize?: number;
  isPremade?: boolean;
};

export type FriendRequest = {
  puuid?: string;
  pid?: string;
  id?: string;
  gameName?: string;
  tagLine?: string;
  gameTag?: string;
  name?: string;
  direction?: string;
  state?: string;
};

export type FriendGroupBy = 'smart' | 'folder' | 'availability' | 'mode';
export type FriendFilterMode = 'all' | 'online' | 'in-game' | 'favorites' | 'selected';
export type FriendViewMode = 'grid' | 'list';
export type ProfileProvider = 'opgg' | 'u.gg' | 'poro' | 'aramgg';

export interface MasteryChampionScout {
  championId: number;
  championLevel: number;
  championPoints: number;
}

export interface FriendMasteryScout {
  totalScore: number;
  topChampions: MasteryChampionScout[];
}

export const ONLINE_AVAILABILITIES = new Set(['chat', 'online', 'away', 'dnd', 'mobile']);

const STREAMER_ALIASES = [
  'Hextech Sentinel',
  'Piltover Scout',
  'Noxian Vanguard',
  'Ionian Master',
  'Zaunite Chemist',
  'Freljordian Nomad',
  'Shuriman Ascendant',
  'Bilgewater Corsair',
  'Targon Stargazer',
  'Shadow Isles Wraith',
  'Demacian Justiciar',
  'Bandle Gunner',
  'Void Stalker',
  'Celestial Oracle',
  'Ironclad Warden',
  'Runeterra Wanderer',
];

const PROFILE_REGION_SLUGS: Record<string, string> = {
  BR1: 'br',
  EUN1: 'eune',
  EUW1: 'euw',
  JP1: 'jp',
  KR: 'kr',
  NA1: 'na',
  OC1: 'oce',
  LA1: 'lan',
  LA2: 'las',
  PH2: 'ph',
  SG2: 'sg',
  TH2: 'th',
  TR1: 'tr',
  TW2: 'tw',
  VN2: 'vn',
  ME1: 'me',
  RU: 'ru',
};

export function parseMasteryScout(row: Record<string, unknown> | undefined): FriendMasteryScout {
  if (!row) return { totalScore: 0, topChampions: [] };
  const totalScore = Number(row.totalMasteryScore ?? row.totalScore ?? 0);
  const rawTop = Array.isArray(row.topMasteries) ? row.topMasteries : [];
  const topChampions = rawTop
    .map((entry) => asRecord(entry))
    .map((entry) => ({
      championId: Number(entry.championId || 0),
      championLevel: Number(entry.championLevel || 0),
      championPoints: Number(entry.championPoints || 0),
    }))
    .filter((entry) => entry.championId > 0)
    .slice(0, 3);
  return {
    totalScore: Number.isFinite(totalScore) ? totalScore : 0,
    topChampions,
  };
}

export function records(value: unknown): Record<string, unknown>[] {
  return asRecords(value);
}

function readPositiveNumber(...values: unknown[]): number | undefined {
  for (const val of values) {
    const parsed = Number(val);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function readNonEmptyString(...values: unknown[]): string | undefined {
  for (const val of values) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

export function normalizeFriend(value: Record<string, unknown>): Friend {
  const nested = asRecord(value.summoner);
  let lol: Record<string, unknown> = {};
  if (value.lol && typeof value.lol === 'object' && !Array.isArray(value.lol)) {
    lol = value.lol as Record<string, unknown>;
  } else if (typeof value.lol === 'string') {
    try {
      lol = asRecord(JSON.parse(value.lol));
    } catch {
      /* League can send an empty presence string. */
    }
  }

  const get = (...keys: string[]) =>
    keys.map((key) => value[key] ?? nested[key]).find((entry) => typeof entry === 'string' && entry.trim()) as string | undefined;

  const started = Number(lol.gameStartTime || lol.timeStamp || value.lastSeenOnlineTimestamp || 0);
  const party = [value.party, value.premadeParty, lol.party, lol.premadeParty].find(
    (entry) => entry && typeof entry === 'object' && !Array.isArray(entry),
  ) as Record<string, unknown> | undefined;
  const partySize =
    readPositiveNumber(value.partySize, value.premadeSize, lol.partySize, lol.premadeSize, party?.size, party?.memberCount);
  const explicitPremade = value.isPremade ?? value.premade ?? lol.isPremade ?? lol.premade;

  const rawGameStatus = readNonEmptyString(lol.gameStatus, lol.gameMode, lol.gameQueueType, lol.queueId);
  const cleanMode =
    rawGameStatus && rawGameStatus.toLowerCase() !== 'outofgame'
      ? rawGameStatus
      : undefined;
  const queueIdNum = Number(lol.queueId || 0);
  const rawQueueType = readNonEmptyString(lol.gameQueueType, lol.gameMode) || '';
  const queueLabel = queueIdNum > 0 || rawQueueType
    ? formatKnownQueue(Number.isFinite(queueIdNum) ? queueIdNum : 0, rawQueueType, cleanMode || '')
    : cleanMode;
  const championId = readPositiveNumber(lol.championId, lol.champion);
  const rankedTier = readNonEmptyString(lol.rankedLeagueTier);
  const rankedDivision = readNonEmptyString(lol.rankedLeagueDivision);
  const skinName = readNonEmptyString(lol.skinname, lol.skinName);

  return {
    id: get('id', 'jid'),
    summonerId: get('summonerId'),
    puuid: get('puuid', 'playerUuid'),
    gameName: get('gameName'),
    tagLine: get('tagLine', 'tagline', 'gameTag'),
    name: get('name'),
    summonerName: get('summonerName'),
    displayName: get('displayName'),
    availability: get('availability', 'status', 'presence'),
    productName: get('productName', 'product'),
    groupId: readPositiveNumber(value.groupId, nested.groupId),
    profileIconId: readPositiveNumber(
      value.profileIconId,
      value.icon,
      value.iconId,
      value.summonerIconId,
      nested.profileIconId,
      nested.icon,
      nested.iconId,
    ),
    region: get('region', 'platformId'),
    mode: cleanMode,
    queueLabel: queueLabel && queueLabel !== 'Match' ? queueLabel : cleanMode,
    championId,
    skinName,
    rankedTier: rankedTier && rankedTier.toUpperCase() !== 'NONE' && rankedTier.toUpperCase() !== 'UNRANKED' ? rankedTier : undefined,
    rankedDivision: rankedDivision && rankedDivision.toUpperCase() !== 'NA' ? rankedDivision : undefined,
    note: readNonEmptyString(value.note, nested.note),
    statusMessage: readNonEmptyString(value.statusMessage, lol.statusMessage, nested.statusMessage),
    activityStartedAt: started > 0 ? (started < 10_000_000_000 ? started * 1000 : started) : undefined,
    partySize,
    isPremade: typeof explicitPremade === 'boolean' ? explicitPremade : Boolean(partySize && partySize > 1),
  };
}

export function friendName(friend: Friend, streamerMode = false): string {
  if (streamerMode) {
    const raw = friend.puuid || friend.summonerId || friend.id || '';
    const hash = raw.split('').reduce((total, character) => total + character.charCodeAt(0), 0);
    return `${STREAMER_ALIASES[hash % STREAMER_ALIASES.length]} #${(hash % 900) + 100}`;
  }
  if (friend.gameName) return friend.tagLine ? `${friend.gameName}#${friend.tagLine}` : friend.gameName;
  return friend.name || friend.summonerName || friend.displayName || 'Unnamed friend';
}

export function splitFriendName(displayName: string): { base: string; tag: string } {
  const hashIndex = displayName.lastIndexOf('#');
  if (hashIndex <= 0) return { base: displayName, tag: '' };
  return {
    base: displayName.slice(0, hashIndex),
    tag: displayName.slice(hashIndex),
  };
}

export function friendInitials(displayName: string): string {
  const base = splitFriendName(displayName).base.trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }
  return base.slice(0, 2).toUpperCase() || 'FR';
}

export function friendKey(friend: Friend): string {
  return friend.summonerId || friend.id || friend.puuid || friend.name || 'friend';
}

export function collectLobbyIDs(value: unknown, target = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((entry) => collectLobbyIDs(entry, target));
  } else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['summonerId', 'puuid']) {
      const id = String(record[key] || '').trim();
      if (id) target.add(id);
    }
    Object.values(record).forEach((entry) => collectLobbyIDs(entry, target));
  }
  return target;
}

export function isFriendOnline(friend: Friend): boolean {
  return ONLINE_AVAILABILITIES.has((friend.availability || '').toLowerCase());
}

export function isFriendInGame(friend: Friend): boolean {
  const avail = (friend.availability || '').toLowerCase();
  return Boolean(friend.mode || friend.activityStartedAt || avail === 'dnd');
}

export function statusTone(value?: string): 'is-online' | 'is-away' | 'is-mobile' | 'is-offline' {
  const availability = (value || '').toLowerCase();
  if (availability === 'chat' || availability === 'online') return 'is-online';
  if (availability === 'away' || availability === 'dnd') return 'is-away';
  if (availability === 'mobile') return 'is-mobile';
  return 'is-offline';
}

export function statusLabel(value?: string): string {
  const availability = (value || '').toLowerCase();
  if (availability === 'chat' || availability === 'online') return 'Online';
  if (availability === 'dnd') return 'In Game';
  if (availability === 'away') return 'Away';
  if (availability === 'mobile') return 'Mobile';
  return 'Offline';
}

export function activityDurationLabel(friend: Friend, nowMs = Date.now()): string {
  if (!friend.activityStartedAt) return '';
  return `${Math.max(0, Math.floor((nowMs - friend.activityStartedAt) / 60_000))}m`;
}

export function externalProfileURL(provider: ProfileProvider, region: string, gameName: string, tagLine: string): string | null {
  const providers: Record<ProfileProvider, string> = {
    opgg: 'https://op.gg/lol/summoners',
    'u.gg': 'https://u.gg/lol/profile',
    poro: 'https://poro.gg/summoner',
    aramgg: 'https://www.aramgg.com/summoner',
  };
  const base = providers[provider];
  if (!base || !region || !gameName || !tagLine) return null;
  const normalizedRegion = PROFILE_REGION_SLUGS[region.trim().toUpperCase()] || region.trim().toLowerCase();
  return `${base}/${encodeURIComponent(normalizedRegion)}/${encodeURIComponent(`${gameName}-${tagLine}`)}`;
}

export function filterAndSortFriends(
  friends: Friend[],
  options: {
    filter: FriendFilterMode;
    query: string;
    favorites: Set<string>;
    selected: Set<string>;
    getName: (friend: Friend) => string;
  },
): Friend[] {
  const { filter, query, favorites, selected, getName } = options;
  const searchLower = query.trim().toLowerCase();

  return friends
    .filter((friend) => {
      if (filter === 'online') return isFriendOnline(friend);
      if (filter === 'in-game') return isFriendInGame(friend);
      if (filter === 'favorites') return favorites.has(friendKey(friend));
      if (filter === 'selected') return selected.has(friendKey(friend));
      return true;
    })
    .filter((friend) => {
      if (!searchLower) return true;
      const hay = `${getName(friend)} ${friend.note || ''} ${friend.statusMessage || ''} ${friend.mode || ''}`.toLowerCase();
      return hay.includes(searchLower);
    })
    .sort((a, b) => {
      const aOnline = Number(isFriendOnline(a));
      const bOnline = Number(isFriendOnline(b));
      if (aOnline !== bOnline) return bOnline - aOnline;
      const aInGame = Number(isFriendInGame(a));
      const bInGame = Number(isFriendInGame(b));
      if (aInGame !== bInGame) return bInGame - aInGame;
      const aFav = Number(favorites.has(friendKey(a)));
      const bFav = Number(favorites.has(friendKey(b)));
      if (aFav !== bFav) return bFav - aFav;
      return getName(a).localeCompare(getName(b));
    });
}

export function groupFriends(
  friends: Friend[],
  groupBy: FriendGroupBy,
  groupNames: Map<number, string>,
): Array<{ key: string; label: string; items: Friend[] }> {
  const map = new Map<string, Friend[]>();

  for (const friend of friends) {
    let label = 'Offline';
    if (groupBy === 'smart') {
      if (isFriendInGame(friend)) label = 'In Game & Lobby';
      else if (isFriendOnline(friend)) label = 'Online';
      else label = 'Offline';
    } else if (groupBy === 'mode') {
      label = friend.mode || (isFriendOnline(friend) ? 'In Client' : 'Offline');
    } else if (groupBy === 'availability') {
      label = statusLabel(friend.availability);
    } else {
      label = friend.groupId
        ? groupNames.get(friend.groupId) || 'League folder'
        : isFriendOnline(friend)
          ? 'Online'
          : 'Offline';
    }
    const bucket = map.get(label);
    if (bucket) bucket.push(friend);
    else map.set(label, [friend]);
  }

  return Array.from(map.entries()).map(([label, items]) => ({ key: label, label, items }));
}

export function partitionSocialWarnings(warnings: string[] | undefined): {
  requestsWarning: string | null;
  capabilityWarnings: string[];
} {
  const list = Array.isArray(warnings) ? warnings.filter((item) => typeof item === 'string' && item.trim()) : [];
  let requestsWarning: string | null = null;
  const capabilityWarnings: string[] = [];

  for (const warning of list) {
    if (warning.toLowerCase().includes('friend request')) {
      requestsWarning = warning;
    } else {
      capabilityWarnings.push(warning);
    }
  }
  return { requestsWarning, capabilityWarnings };
}
