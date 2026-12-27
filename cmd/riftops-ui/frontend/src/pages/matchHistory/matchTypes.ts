import { localHistoryParticipant, type MatchIdentity as ApexMatchIdentity, type MatchParticipant as ApexMatchParticipant } from '../../lib/apexTelemetry.ts';
import { normalizeArenaMatch } from '../../lib/arenaTelemetry.ts';


export type AssetEntry = { id: number; name: string; iconPath?: string; inStore?: boolean; displayInItemSets?: boolean; specialRecipe?: number; from?: number[] | string[]; to?: number[] | string[] };
export type MatchAssets = { items: Map<number, AssetEntry>; spells: Map<number, AssetEntry>; perks: Map<number, AssetEntry>; styles: Map<number, AssetEntry> };

export type MatchStats = {
  kills?: number;
  deaths?: number;
  assists?: number;
  win?: unknown;
  winner?: unknown;
  totalMinionsKilled?: number;
  neutralMinionsKilled?: number;
  totalDamageDealtToChampions?: number;
  magicDamageDealtToChampions?: number;
  physicalDamageDealtToChampions?: number;
  trueDamageDealtToChampions?: number;
  totalDamageTaken?: number;
  damageSelfMitigated?: number;
  damageDealtToTurrets?: number;
  timeCCingOthers?: number;
  goldEarned?: number;
  champLevel?: number;
  visionScore?: number;
  visionWardsBoughtInGame?: number;
  wardsPlaced?: number;
  wardsKilled?: number;
  largestKillingSpree?: number;
  doubleKills?: number;
  tripleKills?: number;
  quadraKills?: number;
  pentaKills?: number;
  item0?: number;
  item1?: number;
  item2?: number;
  item3?: number;
  item4?: number;
  item5?: number;
  item6?: number;
  perk0?: number;
  perk1?: number;
  perk2?: number;
  perk3?: number;
  perk4?: number;
  perk5?: number;
  perkPrimaryStyle?: number;
  perkStyle?: number;
  perkSubStyle?: number;
  statPerk0?: number;
  statPerk1?: number;
  statPerk2?: number;
  statPerks?: { offense?: number; flex?: number; defense?: number };
  playerSubteamId?: number;
  subteamPlacement?: number;
  placement?: number;
  playerAugment1?: number;
  playerAugment2?: number;
  playerAugment3?: number;
  playerAugment4?: number;
  playerAugment5?: number;
  playerAugment6?: number;
};

export type MatchParticipant = ApexMatchParticipant & {
  participantIdentityId?: number;
  teamId?: number;
  summonerName?: string;
  gameName?: string;
  riotIdGameName?: string;
  championName?: string;
  champLevel?: number;
  spell1Id?: number;
  spell2Id?: number;
  teamPosition?: string;
  individualPosition?: string;
  lane?: string;
  role?: string;
  timeline?: { lane?: string };
  perks?: {
    styles?: Array<{ style?: number; selections?: Array<{ perk?: number }> }>;
    statPerks?: { offense?: number; flex?: number; defense?: number };
  };
  stats?: MatchStats;
} & Partial<MatchStats>;

export type MatchIdentity = ApexMatchIdentity & {
  player?: { puuid?: string; summonerName?: string; gameName?: string; riotIdGameName?: string };
};

export type MatchTeam = {
  teamId?: number;
  win?: string;
  towerKills?: number;
  dragonKills?: number;
  baronKills?: number;
  riftHeraldKills?: number;
};

export type MatchRecord = {
  gameId?: number;
  queueId?: number;
  gameMode?: string;
  gameDuration?: number;
  gameCreation?: number | string;
  gameCreationDate?: string;
  gameBeginDate?: string;
  gameStartTime?: number | string;
  gameStartTimestamp?: number | string;
  championId?: number;
  championName?: string;
  participants?: MatchParticipant[];
  participantIdentities?: MatchIdentity[];
  teams?: MatchTeam[];
  stats?: MatchStats;
  info?: {
    gameCreation?: number;
    gameDuration?: number;
    queueId?: number;
    gameMode?: string;
    mapId?: number;
    participants?: MatchParticipant[];
  };
  metadata?: { matchId?: number | string };
  _source?: string;
  [key: string]: unknown;
};

export const EMPTY_ASSETS: MatchAssets = { items: new Map(), spells: new Map(), perks: new Map(), styles: new Map() };

export function matchRows(data: unknown): MatchRecord[] {
  if (Array.isArray(data)) return data as MatchRecord[];
  const obj = data && typeof data === 'object' ? (data as { games?: { games?: unknown } }) : {};
  return Array.isArray(obj.games?.games) ? (obj.games.games as MatchRecord[]) : [];
}

export function signedInParticipant(match: MatchRecord, puuid: string): MatchParticipant | null {
  if (puuid) return localHistoryParticipant(match, puuid);
  return match.participants?.[0] || (match.participantIdentities?.[0] as unknown as MatchParticipant | undefined) || null;
}

export function normalizeRiotMatch(match: MatchRecord, puuid: string): MatchRecord | null {
  const info = match.info || {};
  const participants = Array.isArray(info.participants) ? info.participants : [];
  const local = participants.find((participant) => participant.puuid === puuid);
  if (!local) return null;
  return {
    gameId: Number(match.metadata?.matchId || match.gameId) || undefined,
    gameCreation: info.gameCreation,
    gameDuration: info.gameDuration,
    queueId: info.queueId,
    gameMode: info.gameMode,
    participants: [local, ...participants.filter((participant) => participant !== local)],
    _source: 'riot-api',
  };
}

export function catalogueMap(raw: unknown): Map<number, AssetEntry> {
  const values = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw as Record<string, unknown>) : [];
  return new Map(
    values
      .map((item) => {
        const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const id = Number(entry.id);
        return [id, { ...(entry as Omit<AssetEntry, 'id' | 'name'>), id, name: String(entry.name || `#${entry.id}`) }] as [number, AssetEntry];
      })
      .filter(([id]) => Number.isFinite(id) && id > 0),
  );
}

export function runeSelection(participant: MatchParticipant): { perks: number[]; styles: number[]; shards: number[] } {
  const stats = participantStats(participant);
  const modernStyles = Array.isArray(participant.perks?.styles) ? participant.perks.styles : [];
  const modernPerks: number[] = modernStyles.flatMap((style) =>
    Array.isArray(style.selections) ? style.selections.map((selection) => Number(selection.perk)).filter(Boolean) : [],
  );
  const legacyPerks: number[] = [stats.perk0, stats.perk1, stats.perk2, stats.perk3, stats.perk4, stats.perk5].map(Number).filter(Boolean);
  const styles: number[] = modernStyles.map((style) => Number(style.style)).filter(Boolean);
  if (!styles.length) styles.push(...[stats.perkPrimaryStyle, stats.perkStyle, stats.perkSubStyle].map(Number).filter(Boolean));
  const statPerks = participant.perks?.statPerks || stats.statPerks || {};
  const shards: number[] = [statPerks.offense, statPerks.flex, statPerks.defense, stats.statPerk0, stats.statPerk1, stats.statPerk2].map(Number).filter(Boolean);
  return { perks: [...new Set(modernPerks.length ? modernPerks : legacyPerks)], styles: [...new Set(styles)], shards: [...new Set(shards)] };
}


export const TRINKET_IDS = new Set([3340, 3363, 3364, 2055, 3013]);

export const PERIODS: Record<string, { label: string; ms: number }> = {
  all: { label: 'All Time', ms: 0 },
  day: { label: '24 Hours', ms: 86_400_000 },
  week: { label: '7 Days', ms: 604_800_000 },
  month: { label: '30 Days', ms: 2_592_000_000 },
};

export function matchDate(match: MatchRecord): string {
  const raw = match.gameCreation || match.gameCreationDate || match.gameStartTimestamp;
  if (!raw) return 'Time unavailable';
  const date = new Date(typeof raw === 'number' && raw < 10_000_000_000 ? raw * 1000 : raw);
  if (Number.isNaN(date.getTime())) return 'Time unavailable';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function durationLabel(seconds: number): string {
  const safe = Math.max(0, Number(seconds) || 0);
  return `${Math.floor(safe / 60)}m ${safe % 60}s`;
}

export function positionLabel(participant: MatchParticipant): string {
  const value = participant.teamPosition || participant.individualPosition || participant.timeline?.lane || participant.lane || participant.role;
  if (!value || value === 'NONE') return 'Position unavailable';
  const labels: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', MID: 'Mid', BOTTOM: 'Bot', BOT: 'Bot', UTILITY: 'Support', SUPPORT: 'Support' };
  return labels[String(value).toUpperCase()] || String(value).replaceAll('_', ' ').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
}

export function participantStats(participant: MatchParticipant | null | undefined): MatchStats {
  return participant?.stats || participant || {};
}

export function participantName(participant: MatchParticipant, names: Record<number, string>, fallback: string): string {
  return participant.summonerName
    || participant.gameName
    || participant.riotIdGameName
    || (participant.participantId != null ? names[participant.participantId] : '')
    || (participant.participantIdentityId != null ? names[participant.participantIdentityId] : '')
    || fallback;
}

export function isArenaMatch(match: MatchRecord | undefined | null): boolean {
  return Boolean(match && normalizeArenaMatch(match).isArena);
}
