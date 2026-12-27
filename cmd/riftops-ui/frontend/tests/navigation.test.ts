import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCollectionTab,
  visibleAllNavEntries,
  visibleCollectionTabs,
  visiblePrimaryTabs,
} from '../src/lib/navigation.ts';

test('top bar navigation exposes desktop accounts, tools, and loot while filtering phone tabs', () => {
  const desktopPrimary = visiblePrimaryTabs(false).map((entry) => entry.key);
  assert.deepEqual(desktopPrimary, ['dashboard', 'accounts', 'play', 'live', 'history', 'social']);

  const desktopCollection = visibleCollectionTabs(false).map((entry) => entry.key);
  assert.deepEqual(desktopCollection, ['skins', 'progress', 'loot']);

  const phonePrimary = visiblePrimaryTabs(true).map((entry) => entry.key);
  assert.deepEqual(phonePrimary, ['dashboard', 'play', 'live', 'history', 'social']);

  const phoneCollection = visibleCollectionTabs(true).map((entry) => entry.key);
  assert.deepEqual(phoneCollection, ['skins', 'progress']);

  assert.equal(isCollectionTab('skins'), true);
  assert.equal(isCollectionTab('loot'), true);
  assert.equal(isCollectionTab('accounts'), false);
  assert.equal(visibleAllNavEntries(true).some((entry) => entry.key === 'settings'), false);
});
