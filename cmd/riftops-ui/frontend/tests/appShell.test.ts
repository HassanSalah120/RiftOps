import assert from 'node:assert/strict';
import test from 'node:test';
import { externalHttpsTarget, shouldBlockBrowserShortcut } from '../src/lib/appShell.ts';

test('shouldBlockBrowserShortcut suppresses browser navigation, refresh, print, devtools, and zoom', () => {
  const base = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, editable: false };
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'F5' }), true);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'F12' }), true);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'r', ctrlKey: true }), true);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'p', ctrlKey: true }), true);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'I', ctrlKey: true, shiftKey: true }), true);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'ArrowLeft', altKey: true }), true);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: '0', ctrlKey: true, editable: false }), true);

  // Preserve app command palette and numeric input typing.
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'k', ctrlKey: true }), false);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: '0', ctrlKey: true, editable: true }), false);
  assert.equal(shouldBlockBrowserShortcut({ ...base, key: 'c', ctrlKey: true, editable: true }), false);
});

test('externalHttpsTarget returns only cross-origin HTTPS targets', () => {
  const origin = 'http://127.0.0.1:24080/';
  assert.equal(externalHttpsTarget('https://op.gg/lol/summoners/euw/test', origin), 'https://op.gg/lol/summoners/euw/test');
  assert.equal(externalHttpsTarget('/api/snapshot', origin), '');
  assert.equal(externalHttpsTarget('javascript:alert(1)', origin), '');
  assert.equal(externalHttpsTarget('http://example.com', origin), '');
});
