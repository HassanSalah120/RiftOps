import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogueMap, matchRows, normalizeRiotMatch, positionLabel, runeSelection } from '../src/pages/matchHistory/matchTypes.ts';

test('matchRows handles both array and LCU nested games envelopes', () => {
  assert.equal(matchRows([{ gameId: 1 }]).length, 1);
  assert.equal(matchRows({ games: { games: [{ gameId: 2 }, { gameId: 3 }] } }).length, 2);
  assert.equal(matchRows(null).length, 0);
});

test('normalizeRiotMatch moves the local participant first', () => {
  const normalized = normalizeRiotMatch({
    metadata: { matchId: '9911' },
    info: {
      gameCreation: 1700000000,
      gameDuration: 1500,
      queueId: 420,
      participants: [
        { puuid: 'enemy-1', championId: 1 },
        { puuid: 'local-1', championId: 103 },
      ],
    },
  }, 'local-1');
  assert.equal(normalized?.gameId, 9911);
  assert.equal(normalized?.participants?.[0]?.puuid, 'local-1');
});

test('runeSelection and positionLabel normalize modern and legacy participant data', () => {
  const runes = runeSelection({
    perks: {
      styles: [
        { style: 8100, selections: [{ perk: 8112 }, { perk: 8139 }] },
        { style: 8200, selections: [{ perk: 8226 }] },
      ],
      statPerks: { offense: 5008, flex: 5008, defense: 5001 },
    },
  });
  assert.deepEqual(runes.styles, [8100, 8200]);
  assert.deepEqual(runes.perks, [8112, 8139, 8226]);
  assert.deepEqual(runes.shards, [5008, 5001]);

  assert.equal(positionLabel({ teamPosition: 'UTILITY' }), 'Support');
  assert.equal(positionLabel({ lane: 'NONE' }), 'Position unavailable');
  assert.equal(catalogueMap([{ id: 1001, name: 'Boots' }, { id: 0, name: 'Ignore' }]).size, 1);
});
