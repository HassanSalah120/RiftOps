import assert from 'node:assert/strict';
import test from 'node:test';
import { launchGame } from '../src/api/app.ts';

test('launchGame serializes a boolean stopExisting flag and rejects circular event objects', async () => {
  const originalFetch = globalThis.fetch;
  const payloads: Array<{ game: string; stopExisting: boolean }> = [];

  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    payloads.push(JSON.parse(String(init?.body ?? '{}')));
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  try {
    const circularEvent: Record<string, unknown> = { target: {} };
    (circularEvent.target as Record<string, unknown>).stateNode = circularEvent;

    await launchGame('league', circularEvent as unknown as boolean);
    await launchGame('league', true);
    await launchGame('league');

    assert.deepEqual(payloads, [
      { game: 'league', stopExisting: false },
      { game: 'league', stopExisting: true },
      { game: 'league', stopExisting: false },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
