import test from 'node:test';
import assert from 'node:assert/strict';
import {
  externalProfileURL,
  filterAndSortFriends,
  friendInitials,
  friendName,
  groupFriends,
  normalizeFriend,
  parseMasteryScout,
  partitionSocialWarnings,
} from '../src/lib/socialFriends.ts';

test('normalizeFriend reads LCU icon, gameTag, note, statusMessage, and lol activity', () => {
  const friend = normalizeFriend({
    id: '123',
    puuid: 'puuid-1',
    gameName: '1DarKNess',
    gameTag: 'EUN1',
    icon: 4568,
    availability: 'dnd',
    note: 'Duo jungle',
    statusMessage: 'Grinding Arena',
    lol: JSON.stringify({ gameStatus: 'Arena', partySize: 2, gameStartTime: 1700000000 }),
  });

  assert.equal(friend.profileIconId, 4568);
  assert.equal(friend.tagLine, 'EUN1');
  assert.equal(friend.note, 'Duo jungle');
  assert.equal(friend.statusMessage, 'Grinding Arena');
  assert.equal(friend.mode, 'Arena');
  assert.equal(friend.isPremade, true);
  assert.equal(friendName(friend), '1DarKNess#EUN1');
  assert.equal(friendInitials('1DarKNess#EUN1'), '1D');

  const rich = normalizeFriend({
    id: '456',
    gameName: 'KaiSaMain',
    tagLine: 'EUW',
    availability: 'dnd',
    lol: {
      championId: 145,
      queueId: 440,
      rankedLeagueTier: 'EMERALD',
      rankedLeagueDivision: 'I',
    },
  });
  assert.equal(rich.championId, 145);
  assert.equal(rich.queueLabel, 'Ranked Flex');
  assert.equal(rich.rankedTier, 'EMERALD');
  assert.equal(rich.rankedDivision, 'I');
});

test('filterAndSortFriends places online/in-game and favorites ahead of offline friends', () => {
  const list = [
    normalizeFriend({ id: '1', gameName: 'ZedMain', availability: 'offline' }),
    normalizeFriend({ id: '2', gameName: 'AhriOTP', availability: 'chat', icon: 29 }),
    normalizeFriend({ id: '3', gameName: 'JinxCarry', availability: 'dnd', lol: { gameMode: 'ARAM' } }),
  ];

  const sorted = filterAndSortFriends(list, {
    filter: 'all',
    query: '',
    favorites: new Set(['1']),
    selected: new Set(),
    getName: (f) => friendName(f),
  });

  assert.deepEqual(
    sorted.map((f) => f.gameName),
    ['JinxCarry', 'AhriOTP', 'ZedMain'],
  );

  const grouped = groupFriends(sorted, 'smart', new Map());
  assert.deepEqual(
    grouped.map((g) => g.label),
    ['In Game & Lobby', 'Online', 'Offline'],
  );
});

test('partitionSocialWarnings separates friend-request notice from capability notes', () => {
  const result = partitionSocialWarnings([
    'Friend requests are unavailable right now',
    'Friend folders are unavailable right now',
    'Lobby membership is unavailable right now',
  ]);

  assert.equal(result.requestsWarning, 'Friend requests are unavailable right now');
  assert.equal(result.capabilityWarnings.length, 2);
});

test('externalProfileURL builds encoded region URL safely', () => {
  assert.equal(
    externalProfileURL('opgg', 'EUN1', 'Test Player', 'KR1'),
    'https://op.gg/lol/summoners/eune/Test%20Player-KR1',
  );
  assert.equal(externalProfileURL('opgg', '', 'Test', 'KR1'), null);
});

test('parseMasteryScout reads totalMasteryScore and top 3 champions', () => {
  const scout = parseMasteryScout({
    totalMasteryScore: 968,
    topMasteries: [
      { championId: 7, championLevel: 47, championPoints: 511242 },
      { championId: 412, championLevel: 38, championPoints: 387698 },
      { championId: 26, championLevel: 29, championPoints: 285870 },
      { championId: 245, championLevel: 27, championPoints: 263113 },
    ],
  });

  assert.equal(scout.totalScore, 968);
  assert.equal(scout.topChampions.length, 3);
  assert.deepEqual(scout.topChampions[0], {
    championId: 7,
    championLevel: 47,
    championPoints: 511242,
  });
});
