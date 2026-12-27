import test from 'node:test';
import assert from 'node:assert/strict';
import type { LaunchProfile } from '../src/api/profiles.ts';
import { filterAndSortProfiles, getSessionInfo, parseRiotId } from '../src/lib/accountsFilter.ts';

function makeProfile(overrides: Partial<LaunchProfile>): LaunchProfile {
  return {
    id: 'p1',
    name: 'Main',
    enabled: true,
    status: 'offline',
    defaultGame: 'lol',
    startupStatus: 'last',
    connectToMUC: true,
    patchline: 'live',
    ...overrides,
  };
}

test('filterAndSortProfiles supports starred, region, tier, search, and rank/name sorting', () => {
  const profiles: LaunchProfile[] = [
    makeProfile({
      id: 'p-euw',
      name: 'EUW Climb',
      riotId: 'Alpha#EUW',
      region: 'EUW1',
      starred: false,
      rank: {
        solo: { tier: 'EMERALD', division: 'I', leaguePoints: 53 },
        flex: { tier: 'UNRANKED', leaguePoints: 0 },
        updatedAt: '2026-11-20T00:00:00Z',
      },
    }),
    makeProfile({
      id: 'p-eune',
      name: 'Main EUNE',
      riotId: 'Moonstone#EU2',
      region: 'EUN1',
      starred: true,
      notes: 'Solo/Duo primary account',
      rank: {
        solo: { tier: 'MASTER', leaguePoints: 2 },
        flex: { tier: 'DIAMOND', division: 'IV', leaguePoints: 18 },
        updatedAt: '2026-11-24T00:00:00Z',
      },
    }),
  ];

  const starred = filterAndSortProfiles({
    profiles,
    queueMode: 'solo',
    tierFilter: null,
    regionFilter: 'all',
    starredOnly: true,
    searchQuery: '',
    sortBy: 'rank-desc',
  });
  assert.deepEqual(starred.map((p) => p.id), ['p-eune']);

  const noteMatch = filterAndSortProfiles({
    profiles,
    queueMode: 'solo',
    tierFilter: null,
    regionFilter: 'all',
    starredOnly: false,
    searchQuery: 'primary',
    sortBy: 'name',
  });
  assert.deepEqual(noteMatch.map((p) => p.id), ['p-eune']);

  const byRank = filterAndSortProfiles({
    profiles,
    queueMode: 'solo',
    tierFilter: null,
    regionFilter: 'all',
    starredOnly: false,
    searchQuery: '',
    sortBy: 'rank-desc',
  });
  assert.deepEqual(byRank.map((p) => p.id), ['p-eune', 'p-euw']);
});

test('parseRiotId and getSessionInfo format display values cleanly', () => {
  assert.deepEqual(parseRiotId('Moonstone#EU2', 'Fallback'), { name: 'Moonstone', tag: '#EU2' });
  assert.equal(getSessionInfo({ saved: true, expired: false }).label, 'Login saved');
  assert.equal(getSessionInfo({ saved: false, expired: false }).label, 'Not saved');
});
