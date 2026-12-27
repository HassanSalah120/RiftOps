import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRelativeAge, resolveUIState } from '../src/lib/uiState.ts';
import { friendlyErrorMessage } from '../src/lib/errors.ts';

test('resolveUIState preserves cached data during refresh and background errors', () => {
  const refreshing = resolveUIState({
    hasData: true,
    loading: true,
    error: null,
  });
  assert.equal(refreshing.primary, 'ready');
  assert.equal(refreshing.isRefreshing, true);
  assert.equal(refreshing.partialError, null);

  const partialErr = resolveUIState({
    hasData: true,
    loading: false,
    error: 'Request timed out',
    offline: true,
  });
  assert.equal(partialErr.primary, 'ready');
  assert.equal(partialErr.partialError, 'Request timed out');
  assert.equal(partialErr.isOfflineStale, true);
});

test('resolveUIState distinguishes offline, permission, loading, error, empty, and no-results', () => {
  assert.equal(
    resolveUIState({ hasData: false, loading: false, permissionRestricted: true }).primary,
    'permission',
  );
  assert.equal(
    resolveUIState({ hasData: false, loading: false, unconfigured: true }).primary,
    'unconfigured',
  );
  assert.equal(
    resolveUIState({ hasData: false, loading: false, offline: true }).primary,
    'offline',
  );
  assert.equal(
    resolveUIState({ hasData: false, loading: true }).primary,
    'loading',
  );
  assert.equal(
    resolveUIState({ hasData: false, loading: false, error: 'HTTP 500' }).primary,
    'error',
  );
  assert.equal(
    resolveUIState({ hasData: false, loading: false, hasActiveFilters: true, totalCount: 10 }).primary,
    'no-results',
  );
  assert.equal(
    resolveUIState({ hasData: false, loading: false, hasActiveFilters: false, totalCount: 0 }).primary,
    'empty',
  );
});

test('friendlyErrorMessage classifies offline, permission, timeout, and fallback errors', () => {
  assert.equal(friendlyErrorMessage(new Error('LCU not connected')).kind, 'offline');
  assert.equal(friendlyErrorMessage(new Error('Failed to fetch')).kind, 'offline');
  assert.equal(friendlyErrorMessage({ code: 'DESKTOP_ONLY', message: 'Desktop only' }).kind, 'permission');
  assert.equal(friendlyErrorMessage({ name: 'AbortError' }).kind, 'timeout');
  assert.equal(friendlyErrorMessage(null, 'Custom fallback').message, 'Custom fallback');
});

test('formatRelativeAge formats elapsed timestamps cleanly', () => {
  const now = 1_000_000;
  assert.equal(formatRelativeAge(now - 3_000, now), 'Updated just now');
  assert.equal(formatRelativeAge(now - 45_000, now), 'Updated 45s ago');
  assert.equal(formatRelativeAge(now - 5 * 60_000, now), 'Updated 5m ago');
  assert.equal(formatRelativeAge(null, now), '');
});
