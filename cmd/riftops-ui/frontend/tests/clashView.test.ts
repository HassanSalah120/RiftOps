import assert from 'node:assert/strict';
import test from 'node:test';
import { clashDetail, clashHeadline, clashRewardLine, clashRosterWarning } from '../src/lib/clashView.ts';
import type { ClashView } from '../src/api.ts';

function view(overrides: Partial<ClashView> = {}): ClashView {
  return {
    active: true,
    restricted: true,
    ready: true,
    wins: 1,
    losses: 0,
    points: 0,
    tier: 4,
    state: 'SCOUTING',
    roster: [
      { position: 'TOP', state: 'READY', ticket: 'BASIC', yours: false },
      { position: 'JUNGLE', state: 'READY', ticket: 'BASIC', yours: false },
      { position: 'MIDDLE', state: 'READY', ticket: 'BASIC', yours: false },
      { position: 'BOTTOM', state: 'READY', ticket: 'BASIC', yours: true },
      { position: 'UTILITY', state: 'READY', ticket: 'BASIC', yours: false },
    ],
    current: { round: 2, status: 'UPCOMING', loserBracket: false, opponentAssigned: true, opponentTag: 'AWAY', gameStarted: false, highestPlace: 1, lowestPlace: 8 },
    rewards: { seasonVp: 800, themeVp: 250, kinds: ['TROPHY', 'VP'] },
    ...overrides,
  };
}

test('a checked-in cup with an assigned opponent is a waiting room', () => {
  const cup = view();
  assert.equal(clashHeadline(cup), 'Waiting for opponent');
  assert.equal(clashHeadline(view({ phase: 'ChampSelect' })), 'Champion select');
  assert.match(clashDetail(cup), /Round 2/);
  assert.match(clashDetail(cup), /places 1–8/);
  assert.match(clashDetail(cup), /1-0/);
  assert.match(clashDetail(cup), /Tier 4/);
  assert.match(clashDetail(cup), /vs AWAY/);
  assert.equal(clashRosterWarning(cup), '');
});

test('a missing seat and a player who is not ready are called out', () => {
  assert.match(clashRosterWarning(view({ roster: view().roster?.slice(1) })), /Missing Top/);
  const waiting = view();
  waiting.roster = waiting.roster?.map((slot) => slot.position === 'JUNGLE' ? { ...slot, state: 'PENDING' } : slot);
  assert.match(clashRosterWarning(waiting), /Jungle still not ready/);
});

test('clash state replaces underscores and hides non-positive VP sentinels', () => {
  const locked = view({ current: undefined, state: 'LOCK_IN', rewards: { seasonVp: -1, themeVp: 0, kinds: ['TROPHY'] } });
  assert.equal(clashHeadline(locked), 'Clash lock in');
  assert.equal(clashRewardLine(locked), 'Trophy');
});
