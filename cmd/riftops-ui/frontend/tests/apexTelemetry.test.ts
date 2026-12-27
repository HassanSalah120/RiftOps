import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanMissionText, decayBank, isActiveMissionStatus, isDisplayableMission, localHistoryParticipant, localMatchRecord, reportedCutoffs } from '../src/lib/apexTelemetry.ts';

test('decay uses League daysUntilDecay and stays blank when that field is missing', () => {
  assert.deepEqual(decayBank('MASTER', 2), { known: true, maxBank: 14, bankedDays: 2, status: 'warning' });
  assert.deepEqual(decayBank('DIAMOND', 0), { known: true, maxBank: 28, bankedDays: 0, status: 'critical' });
  assert.deepEqual(decayBank('MASTER', undefined), { known: false, maxBank: 14, bankedDays: 0, status: 'unknown' });
  assert.equal(decayBank('EMERALD', undefined).status, 'immune');
});

test('promotion cutoffs are omitted when League did not return them', () => {
  assert.deepEqual(reportedCutoffs(1800, 2400), { known: true, grandmaster: 1800, challenger: 2400 });
  assert.deepEqual(reportedCutoffs(undefined, undefined), { known: false, grandmaster: null, challenger: null });
  assert.deepEqual(reportedCutoffs(0, 500), { known: false, grandmaster: null, challenger: null });
});

test('recent record counts only the signed-in summoner and skips an unknown result', () => {
  const matches = [
    { participants: [{ puuid: 'other', stats: { win: true } }, { puuid: 'me', stats: { win: false } }] },
    { participants: [{ puuid: 'me', stats: { win: true } }] },
    { participants: [{ puuid: 'me', stats: {} }] },
    { participants: [{ puuid: 'someone', stats: { win: false } }] },
  ];
  assert.deepEqual(localMatchRecord(matches, 'me'), { wins: 1, losses: 1 });
  assert.deepEqual(localMatchRecord(matches, undefined), { wins: 0, losses: 0 });
});

test('League match history identifies the signed-in player on the identity row', () => {
  const match = {
    participants: [{ participantId: 1, championId: 99, stats: { win: true } }],
    participantIdentities: [{ participantId: 1, player: { puuid: 'me' } }],
  };
  const local = localHistoryParticipant(match, 'me');
  assert.equal(local?.championId, 99);
  assert.equal(localHistoryParticipant(match, 'someone'), null);
  const swapped = {
    participants: [
      { participantId: 1, championId: 22, stats: { win: true } },
      { participantId: 2, championId: 145, stats: { win: false } },
    ],
    participantIdentities: [
      { participantId: 1, player: { puuid: 'other' } },
      { participantId: 2, player: { puuid: 'me' } },
    ],
  };
  assert.equal(localHistoryParticipant(swapped, 'me')?.championId, 145);
  assert.deepEqual(localMatchRecord([match], 'me'), { wins: 1, losses: 0 });
});

test('home missions keep pending work and leave completed or dummy entries out', () => {
  assert.equal(isActiveMissionStatus('PENDING'), true);
  assert.equal(isActiveMissionStatus('NOT_STARTED'), true);
  assert.equal(isActiveMissionStatus('SELECT_REWARDS'), true);
  assert.equal(isActiveMissionStatus('COMPLETED'), false);
  assert.equal(isActiveMissionStatus('DUMMY'), false);
  assert.equal(isActiveMissionStatus('INELIGIBLE'), false);
});

test('cleanMissionText strips <br> tags, HTML entities, and internal (DNT) prefixes', () => {
  assert.equal(
    cleanMissionText('League of Legends and TFT. Placing top 4 is a win for TFT. <br> Matchmade games only.'),
    'League of Legends and TFT. Placing top 4 is a win for TFT. Matchmade games only.',
  );
  assert.equal(cleanMissionText('(DNT) Unlocked Opening Act Augment'), 'Unlocked Opening Act Augment');
  assert.equal(cleanMissionText('DNT - Play game as Classic Aatrox'), 'Play game as Classic Aatrox');
  assert.equal(cleanMissionText('  [DNT]:  Win &amp; Play<br/>Games  '), 'Win & Play Games');
  assert.equal(cleanMissionText('', 'Fallback'), 'Fallback');
});

test('isDisplayableMission hides raw internal Riot tracking keys and keeps player-facing missions', () => {
  assert.equal(isDisplayableMission({ title: 'Kiwi_26S3_Mission_Dance_Boon' }), false);
  assert.equal(isDisplayableMission({ title: 'Kiwi_26S3_Mission_Takedowns_Boon' }), false);
  assert.equal(isDisplayableMission({ title: 'Kiwi_26S3_Mission_Skillshots_Boon' }), false);
  assert.equal(isDisplayableMission({ title: '' }), false);
  assert.equal(isDisplayableMission({ title: "Act 2: Winner's Circle (7/10)" }), true);
  assert.equal(isDisplayableMission({ title: 'Classic Weekly Venture' }), true);
  assert.equal(isDisplayableMission({ title: '', description: 'Win 7 games' }), true);
});
