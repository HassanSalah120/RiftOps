import assert from 'node:assert/strict';
import test from 'node:test';
import { orderedTeamIDs } from '../src/lib/matchBoard.ts';

test('arena scoreboards keep every team and lead with the signed-in team', () => {
  const participants = [
    { teamId: 200 },
    { teamId: 100 },
    { teamId: 300 },
    { teamId: 100 },
  ];
  assert.deepEqual(orderedTeamIDs(participants, 100), [100, 200, 300]);
  assert.deepEqual(orderedTeamIDs(participants, 300), [300, 200, 100]);
});
