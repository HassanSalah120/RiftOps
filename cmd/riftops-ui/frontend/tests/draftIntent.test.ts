import assert from 'node:assert/strict';
import test from 'node:test';

import { draftActionSummary, draftIntent } from '../src/lib/draftIntent.ts';
import type { DraftEvent } from '../src/types.ts';

const label = (id?: number) => (id === 555 ? 'Pyke' : id === -3 ? 'Bravery' : '');

test('Arena with Auto-pick off says the player chooses and Bravery stays untouched', () => {
  const intent = draftIntent({
    mode: 'arena',
    autoPick: false,
    autoBan: true,
    pickNames: ['Bravery'],
    banNames: ['Pyke', 'Caitlyn'],
    roleAware: false,
  });
  assert.equal(intent.pickTitle, 'You choose');
  assert.match(intent.pickDetail, /will not lock Bravery/);
  assert.equal(intent.banTitle, 'RiftOps bans Pyke');
  assert.match(intent.banDetail, /Caitlyn/);
  assert.equal(intent.showBanSwitch, true);
});

test('Arena with Auto-pick on names the first list entry', () => {
  const intent = draftIntent({
    mode: 'arena',
    autoPick: true,
    autoBan: false,
    pickNames: ['Bravery', 'Janna'],
    banNames: ['Pyke'],
    roleAware: false,
  });
  assert.equal(intent.pickTitle, 'RiftOps locks Bravery');
  assert.equal(intent.banTitle, 'You ban');
});

test('ARAM has no ban switch', () => {
  const intent = draftIntent({
    mode: 'aram',
    autoPick: false,
    autoBan: true,
    pickNames: ['Janna'],
    banNames: ['Pyke'],
    roleAware: false,
  });
  assert.equal(intent.banTitle, 'No ban');
  assert.equal(intent.showBanSwitch, false);
});

test('a locked ban and a skipped pick stay separate sentences', () => {
  const events: DraftEvent[] = [
    { timestamp: '2026-11-23T22:04:08Z', type: 'lock-confirmed', actionType: 'ban', championId: 555, outcome: 'confirmed' },
    { timestamp: '2026-11-23T22:04:36Z', type: 'failed-or-blocked', actionType: 'pick', outcome: 'blocked', reason: 'Auto-pick is off. Choose a champion in League.' },
  ];
  const summary = draftActionSummary(events, label, 'previous');
  assert.equal(summary.headline, 'Last champion select. RiftOps banned Pyke. RiftOps left the pick to you.');
  assert.match(summary.detail, /outside RiftOps/);
});
