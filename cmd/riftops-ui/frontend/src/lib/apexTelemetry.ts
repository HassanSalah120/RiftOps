export type DecayStatus = 'safe' | 'warning' | 'critical' | 'immune' | 'unknown';

export interface DecayBank {
  known: boolean;
  maxBank: number;
  bankedDays: number;
  status: DecayStatus;
}

export function decayBank(tier: string, daysUntilDecay: number | null | undefined): DecayBank {
  const tierUpper = tier.trim().toUpperCase();
  const apex = tierUpper === 'MASTER' || tierUpper === 'GRANDMASTER' || tierUpper === 'CHALLENGER';
  const diamond = tierUpper === 'DIAMOND';
  if (!apex && !diamond) return { known: true, maxBank: 0, bankedDays: 0, status: 'immune' };
  const maxBank = apex ? 14 : 28;
  if (typeof daysUntilDecay !== 'number' || !Number.isFinite(daysUntilDecay)) {
    return { known: false, maxBank, bankedDays: 0, status: 'unknown' };
  }
  const bankedDays = Math.max(0, Math.min(maxBank, Math.trunc(daysUntilDecay)));
  const status: DecayStatus = bankedDays === 0 ? 'critical' : bankedDays <= 3 ? 'warning' : 'safe';
  return { known: true, maxBank, bankedDays, status };
}

export interface ReportedCutoffs {
  known: boolean;
  grandmaster: number | null;
  challenger: number | null;
}

const activeMissionStatuses = new Set(['pending', 'not_started', 'select_rewards']);

export function isActiveMissionStatus(status: unknown): boolean {
  return activeMissionStatuses.has(String(status || '').toLowerCase());
}

const internalMissionKeyPattern = /^[A-Za-z0-9]+_[A-Za-z0-9]+_[A-Za-z0-9_]+$/;

/** Detects raw internal Riot mission identifiers such as `Kiwi_26S3_Mission_Dance_Boon`. */
export function isInternalMissionKey(value: unknown): boolean {
  const raw = String(value ?? '').trim();
  if (!raw || /\s/.test(raw)) return false;
  return internalMissionKeyPattern.test(raw);
}

/** Returns false for empty or internal Riot tracking entries that have no player-facing copy. */
export function isDisplayableMission(mission: {
  title?: unknown;
  description?: unknown;
  helperText?: unknown;
}): boolean {
  const candidate = cleanMissionText(mission.title || mission.description || mission.helperText, '');
  if (!candidate) return false;
  return !isInternalMissionKey(candidate);
}

/** Sanitizes LCU mission copy by converting line-break tags, stripping internal (DNT) prefixes, and decoding basic entities. */
export function cleanMissionText(value: unknown, fallback = ''): string {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/^(?:\(DNT\)|\[DNT\]|DNT)\s*[-:]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function reportedCutoffs(grandmaster?: number | null, challenger?: number | null): ReportedCutoffs {
  if (typeof grandmaster !== 'number' || typeof challenger !== 'number' || !Number.isFinite(grandmaster) || !Number.isFinite(challenger) || grandmaster <= 0 || challenger <= 0) {
    return { known: false, grandmaster: null, challenger: null };
  }
  return { known: true, grandmaster, challenger };
}

export interface MatchParticipant {
  puuid?: string;
  participantId?: number;
  championId?: number;
  kills?: number;
  deaths?: number;
  assists?: number;
  win?: unknown;
  stats?: { win?: unknown; kills?: number; deaths?: number; assists?: number };
}

export interface MatchIdentity {
  participantId?: number;
  puuid?: string;
  player?: { puuid?: string };
}

export function localHistoryParticipant<T extends MatchParticipant>(
  match: { participants?: T[]; participantIdentities?: MatchIdentity[] },
  puuid?: string,
): T | null {
  if (!puuid) return null;
  const participants = match.participants ?? [];
  const direct = participants.find((entry) => entry?.puuid === puuid);
  if (direct) return direct;
  const identity = match.participantIdentities?.find((entry) => entry?.player?.puuid === puuid || entry?.puuid === puuid);
  if (!identity || identity.participantId == null) return null;
  return participants.find((entry) => entry?.participantId === identity.participantId) ?? null;
}

export function localMatchRecord(
  matches: Array<{ participants?: MatchParticipant[]; participantIdentities?: MatchIdentity[] }>,
  puuid?: string,
): { wins: number; losses: number } {
  let wins = 0;
  let losses = 0;
  if (!puuid) return { wins, losses };
  for (const match of matches) {
    const participant = localHistoryParticipant(match, puuid);
    if (!participant) continue;
    const win = participant.stats?.win ?? participant.win;
    if (win === true || String(win).toLowerCase() === 'win') wins += 1;
    else if (win === false || String(win).toLowerCase() === 'fail' || String(win).toLowerCase() === 'loss') losses += 1;
  }
  return { wins, losses };
}
