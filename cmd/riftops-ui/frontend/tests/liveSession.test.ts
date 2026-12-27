import assert from 'node:assert/strict';
import test from 'node:test';
import { buildChampionPortraitMaps, formatElapsed, formatKnownQueue, formatMatchMap, formatMatchMode, formatMatchQueue, livePhaseLabel, normalizeLivePhase } from '../src/lib/liveSession.ts';
test('normalizes the LCU gameflow phases into one live-session state machine', () => {
  assert.equal(normalizeLivePhase('Matchmaking'), 'QUEUE');
  assert.equal(normalizeLivePhase('ReadyCheck'), 'READY_CHECK');
  assert.equal(normalizeLivePhase('ChampSelect'), 'CHAMP_SELECT');
  assert.equal(normalizeLivePhase('GameStart'), 'LOADING');
  assert.equal(normalizeLivePhase('InProgress'), 'IN_GAME');
  assert.equal(normalizeLivePhase('EndOfGame'), 'POST_GAME');
  assert.equal(normalizeLivePhase('WaitingForStats'), 'POST_GAME');
  assert.equal(normalizeLivePhase('CheckedIntoTournament'), 'CLASH');
  assert.equal(livePhaseLabel('CLASH'), 'Clash');
  assert.equal(normalizeLivePhase('None', 'Invalid'), 'IDLE');
});

test('queue state can identify a search while the gameflow endpoint reports lobby', () => {
  assert.equal(normalizeLivePhase('Lobby', 'Searching'), 'QUEUE');
  assert.equal(normalizeLivePhase('Lobby', ''), 'IDLE');
});

test('labels and timers stay stable for the UI', () => {
  assert.equal(livePhaseLabel('READY_CHECK'), 'Ready');
  assert.equal(formatElapsed(0), '0:00');
  assert.equal(formatElapsed(125), '2:05');
});

test('arena match facts use the queue name, mode, and map instead of raw ids', () => {
  assert.equal(formatMatchMode('CHERRY'), 'Arena');
  assert.equal(formatMatchMode(''), 'League match');
  assert.equal(formatMatchQueue('Arena 3x6', 1750), 'Arena 3x6');
  assert.equal(formatMatchQueue('', 440), 'Ranked Flex');
  assert.equal(formatMatchQueue('', 1750), 'Arena');
  assert.equal(formatMatchQueue('', 2400), 'ARAM');
  assert.equal(formatMatchMap('Map30', 30), 'Arena');
  assert.equal(formatMatchMap('11'), "Summoner's Rift");
  assert.equal(formatKnownQueue(1750, 'CHERRY'), 'Arena');
  assert.equal(formatKnownQueue(0, 'CHERRY'), 'Arena');
  assert.equal(formatKnownQueue(2400), 'ARAM');
  assert.equal(formatKnownQueue(0, ''), 'Match');
});

test('champion portraits keep standard icons instead of letting >=60000 classic entries overwrite byName', () => {
  const { byId, byName } = buildChampionPortraitMaps([
    { id: 60084, name: 'Akali', alias: 'Akali', squarePortraitPath: '/lol-game-data/assets/v1/champion-icons/60084.png' },
    { id: 62, name: 'Wukong', alias: 'MonkeyKing', squarePortraitPath: '/lol-game-data/assets/v1/champion-icons/62.png' },
    { id: 84, name: 'Akali', alias: 'Akali', squarePortraitPath: '/lol-game-data/assets/v1/champion-icons/84.png' },
    { id: 60062, name: 'Wukong', alias: 'MonkeyKing', squarePortraitPath: '/lol-game-data/assets/v1/champion-icons/60062.png' },
  ]);
  assert.equal(byName.get('wukong')?.icon, '/lol-game-data/assets/v1/champion-icons/62.png');
  assert.equal(byName.get('monkeyking')?.icon, '/lol-game-data/assets/v1/champion-icons/62.png');
  assert.equal(byName.get('akali')?.icon, '/lol-game-data/assets/v1/champion-icons/84.png');
  assert.equal(byId.get(60062)?.icon, '/lol-game-data/assets/v1/champion-icons/60062.png');
});
