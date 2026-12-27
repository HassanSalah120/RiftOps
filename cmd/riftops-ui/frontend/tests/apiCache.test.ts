import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCachedJSON,
  fetchSWRJSON,
  peekCachedJSON,
  setCacheAccountScope,
} from '../src/api/client.ts';

test('api cache stores large payloads in memory, revalidates stale entries, and scopes by account', async () => {
  const originalFetch = globalThis.fetch;
  clearCachedJSON();
  setCacheAccountScope('acct-a');

  let calls = 0;
  const bigString = 'x'.repeat(600_000);
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls += 1;
    const url = String(input);
    if (url.includes('/api/ddragon/')) {
      return new Response(JSON.stringify({ version: '15.1.1', call: calls }), { status: 200 });
    }
    return new Response(JSON.stringify({ payload: bigString, call: calls }), { status: 200 });
  }) as typeof fetch;

  try {
    const first = await fetchSWRJSON<{ payload: string; call: number }>('/api/lcu/skins', {
      staleMs: 60_000,
      ttlMs: 120_000,
    });
    assert.equal(first.call, 1);
    assert.equal(first.payload.length, 600_000);

    // Second read hits in-memory cache cleanly even though payload > 512KB.
    const second = await fetchSWRJSON<{ payload: string; call: number }>('/api/lcu/skins', {
      staleMs: 60_000,
      ttlMs: 120_000,
    });
    assert.equal(second.call, 1);
    assert.equal(calls, 1);

    const peeked = peekCachedJSON<{ call: number }>('/api/lcu/skins');
    assert.equal(peeked?.value.call, 1);

    // Stale entry returns immediately and updates via background revalidation.
    let updatedCall = 0;
    const swrInitial = await fetchSWRJSON<{ call: number }>('/api/lcu/loot', {
      staleMs: 0,
      ttlMs: 60_000,
    });
    assert.equal(swrInitial.call, 2);

    const swrCached = await fetchSWRJSON<{ call: number }>('/api/lcu/loot', {
      staleMs: 0,
      ttlMs: 60_000,
      onUpdate: (next) => {
        updatedCall = next.call;
      },
    });
    assert.equal(swrCached.call, 2);
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(updatedCall, 3);

    // Static DDragon entry survives account scope change; LCU entry clears.
    await fetchSWRJSON('/api/ddragon/version', { staleMs: 60_000, ttlMs: 120_000 });
    setCacheAccountScope('acct-b');
    assert.equal(peekCachedJSON('/api/lcu/skins'), null);
    assert.notEqual(peekCachedJSON('/api/ddragon/version'), null);
  } finally {
    globalThis.fetch = originalFetch;
    clearCachedJSON();
  }
});
