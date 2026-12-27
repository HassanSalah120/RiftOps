import assert from 'node:assert/strict';
import test from 'node:test';
import { asRecord, asRecords, errorCode, errorMessage, isAbortError, readNumber, readText } from '../src/lib/errors.ts';

test('errorMessage extracts Error messages, object messages, and strings cleanly', () => {
  assert.equal(errorMessage(new Error('Boom'), 'Fallback'), 'Boom');
  assert.equal(errorMessage('Plain failure', 'Fallback'), 'Plain failure');
  assert.equal(errorMessage({ message: 'Object error' }, 'Fallback'), 'Object error');
  assert.equal(errorMessage({ message: '   ' }, 'Fallback'), 'Fallback');
  assert.equal(errorMessage(null, 'Fallback'), 'Fallback');
});

test('errorCode and isAbortError narrow unknown errors safely', () => {
  assert.equal(errorCode({ code: 'login-not-persisted' }), 'login-not-persisted');
  assert.equal(errorCode(new Error('nope')), '');
  assert.equal(isAbortError(Object.assign(new Error('aborted'), { name: 'AbortError' })), true);
  assert.equal(isAbortError(new Error('other')), false);
});

test('record and scalar helpers normalize untrusted payloads without any', () => {
  assert.deepEqual(asRecord(null), {});
  assert.deepEqual(asRecord([1, 2]), {});
  assert.deepEqual(asRecord({ a: 1 }), { a: 1 });
  assert.deepEqual(asRecords([{ a: 1 }, null, 'x']), [{ a: 1 }]);
  assert.deepEqual(asRecords({ x: { id: 2 }, y: 3 }), [{ id: 2 }]);
  assert.equal(readText('  hello  ', 'fallback'), 'hello');
  assert.equal(readText(42, 'fallback'), '42');
  assert.equal(readText('', 'fallback'), 'fallback');
  assert.equal(readNumber('15', 0), 15);
  assert.equal(readNumber('NaN', 7), 7);
});
