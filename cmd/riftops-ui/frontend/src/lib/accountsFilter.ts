import type { LaunchProfile, ProfileSessionStatus, QueueRank } from '../api/profiles.ts';

export const TIER_ORDER = [
  'Challenger',
  'Grandmaster',
  'Master',
  'Diamond',
  'Emerald',
  'Platinum',
  'Gold',
  'Silver',
  'Bronze',
  'Iron',
  'Unranked',
] as const;

export type TierName = (typeof TIER_ORDER)[number];

export const APEX_TIERS = new Set(['Challenger', 'Grandmaster', 'Master']);

export const TIER_PALETTES: Record<TierName, { base: string; light: string; dark: string; aura: string }> = {
  Challenger: {
    base: '#f7d478',
    light: '#fff4cc',
    dark: '#2a6f9a',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(247, 212, 120, 0.22), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(56, 189, 248, 0.14), transparent 60%)',
  },
  Grandmaster: {
    base: '#f25d68',
    light: '#ffbcc1',
    dark: '#7d1720',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(242, 93, 104, 0.22), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.16), transparent 60%)',
  },
  Master: {
    base: '#c084fc',
    light: '#ebcbff',
    dark: '#5d2a8a',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(59, 130, 246, 0.22), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.18), transparent 60%)',
  },
  Diamond: {
    base: '#7d98ff',
    light: '#cdd8ff',
    dark: '#2c3d9e',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(125, 152, 255, 0.22), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.14), transparent 60%)',
  },
  Emerald: {
    base: '#34d399',
    light: '#a6f7c6',
    dark: '#13643a',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(16, 185, 129, 0.20), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(56, 189, 248, 0.14), transparent 60%)',
  },
  Platinum: {
    base: '#0ac8b9',
    light: '#a6f3e7',
    dark: '#17675e',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(10, 200, 185, 0.20), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.14), transparent 60%)',
  },
  Gold: {
    base: '#d4b472',
    light: '#ffe7a3',
    dark: '#8a6316',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(212, 180, 114, 0.22), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(235, 209, 154, 0.12), transparent 60%)',
  },
  Silver: {
    base: '#b4c3d0',
    light: '#eef4f9',
    dark: '#5e6b78',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(180, 195, 208, 0.18), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.10), transparent 60%)',
  },
  Bronze: {
    base: '#c48357',
    light: '#efb489',
    dark: '#6a3f26',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(196, 131, 87, 0.18), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.10), transparent 60%)',
  },
  Iron: {
    base: '#9a8f8a',
    light: '#c9bdb7',
    dark: '#4a403c',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(154, 143, 138, 0.16), transparent 65%)',
  },
  Unranked: {
    base: '#9ba6b8',
    light: '#cbd5e1',
    dark: '#2b313d',
    aura: 'radial-gradient(ellipse 90% 80% at 85% 0%, rgba(155, 166, 184, 0.14), transparent 65%), radial-gradient(ellipse 75% 70% at 15% 0%, rgba(212, 180, 114, 0.12), transparent 60%)',
  },
};

export type AccountSortMode = 'rank-desc' | 'rank-asc' | 'lp' | 'name' | 'be-desc' | 'honor-desc';

export function normalizeTier(tier?: string): TierName {
  if (!tier) return 'Unranked';
  const match = TIER_ORDER.find((t) => t.toLowerCase() === tier.trim().toLowerCase());
  return match ?? 'Unranked';
}

export function getRankData(profile: LaunchProfile, queue: 'solo' | 'flex'): QueueRank {
  if (queue === 'flex' && profile.rank?.flex) return profile.rank.flex;
  if (profile.rank?.solo) return profile.rank.solo;
  return { tier: 'UNRANKED', leaguePoints: 0 };
}

export function calculateLpProgress(rank: QueueRank): number {
  const tier = normalizeTier(rank.tier);
  if (tier === 'Unranked') return 0;
  const lp = rank.leaguePoints || 0;
  if (APEX_TIERS.has(tier)) {
    return Math.max(0.04, Math.min(1, lp / 1000));
  }
  return Math.max(0.04, Math.min(1, lp / 100));
}

export function rankScore(rank: QueueRank): number {
  const tier = normalizeTier(rank.tier);
  const tierIdx = TIER_ORDER.indexOf(tier);
  const divMap: Record<string, number> = { I: 1, IV: 4, III: 3, II: 2, '1': 1, '2': 2, '3': 3, '4': 4 };
  const div = rank.division ? divMap[rank.division.toUpperCase()] || 5 : 5;
  const lp = rank.leaguePoints || 0;
  return tierIdx * 10000 + div * 1000 - lp;
}

export function parseRiotId(riotId?: string, fallbackName?: string): { name: string; tag: string } {
  const source =
    riotId && riotId.includes('#') ? riotId : fallbackName && fallbackName.includes('#') ? fallbackName : '';
  if (source) {
    const parts = source.split('#');
    return { name: parts[0], tag: `#${parts.slice(1).join('#')}` };
  }
  return { name: riotId || fallbackName || 'Summoner', tag: '' };
}

export function getSessionInfo(status?: ProfileSessionStatus) {
  if (!status) return { label: 'Checking…', type: 'pending' as const, tip: 'Checking saved session' };
  if (status.incomplete) return { label: 'Incomplete', type: 'warn' as const, tip: 'Sign into Riot Client with "Stay signed in" checked' };
  if (status.needsRecapture) return { label: 'Re-save needed', type: 'warn' as const, tip: 'Verification updated in Riot Client; re-save needed' };
  if (status.expired) return { label: 'Expired', type: 'danger' as const, tip: 'Session token expired in Riot Client' };
  if (!status.saved) return { label: 'Not saved', type: 'dim' as const, tip: 'Sign into Riot Client to save 1-click login' };
  if (!status.expiresAt) return { label: 'Login saved', type: 'success' as const, tip: 'Verified local save ready to launch' };
  const remaining = new Date(status.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return { label: 'Expired', type: 'danger' as const, tip: 'Session token expired' };
  const days = Math.max(1, Math.ceil(remaining / 86_400_000));
  return { label: `Login saved · ${days}d`, type: 'success' as const, tip: `Verified session token (${days} days remaining)` };
}

export function filterAndSortProfiles({
  profiles,
  queueMode,
  tierFilter,
  regionFilter,
  starredOnly,
  searchQuery,
  sortBy,
}: {
  profiles: LaunchProfile[];
  queueMode: 'solo' | 'flex';
  tierFilter: string | null;
  regionFilter: string;
  starredOnly: boolean;
  searchQuery: string;
  sortBy: AccountSortMode;
}): LaunchProfile[] {
  let result = [...profiles];

  if (starredOnly) {
    result = result.filter((p) => Boolean(p.starred));
  }

  if (tierFilter) {
    result = result.filter((p) => normalizeTier(getRankData(p, queueMode).tier) === tierFilter);
  }

  if (regionFilter !== 'all') {
    const normalized = regionFilter.toUpperCase();
    result = result.filter((p) => p.region?.toUpperCase() === normalized);
  }

  const trimmed = searchQuery.trim().toLowerCase();
  if (trimmed) {
    result = result.filter(
      (p) =>
        p.name.toLowerCase().includes(trimmed) ||
        p.riotId?.toLowerCase().includes(trimmed) ||
        p.accountLabel?.toLowerCase().includes(trimmed) ||
        p.notes?.toLowerCase().includes(trimmed) ||
        p.loginUsername?.toLowerCase().includes(trimmed),
    );
  }

  result.sort((a, b) => {
    const rankA = getRankData(a, queueMode);
    const rankB = getRankData(b, queueMode);

    if (sortBy === 'rank-desc') return rankScore(rankA) - rankScore(rankB);
    if (sortBy === 'rank-asc') return rankScore(rankB) - rankScore(rankA);
    if (sortBy === 'lp') return (rankB.leaguePoints || 0) - (rankA.leaguePoints || 0);
    if (sortBy === 'be-desc') return (b.currencies?.blueEssence || 0) - (a.currencies?.blueEssence || 0);
    if (sortBy === 'honor-desc') {
      const honorA = (a.honor?.honorLevel || 0) * 10 + (a.honor?.checkpoint || 0);
      const honorB = (b.honor?.honorLevel || 0) * 10 + (b.honor?.checkpoint || 0);
      return honorB - honorA;
    }
    if (sortBy === 'name') return a.name.localeCompare(b.name);
    return 0;
  });

  return result;
}
