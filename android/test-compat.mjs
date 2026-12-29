import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { webViewOptions } from './request.js';

test('Android 10 can save a draft without changing the answer or other requests', () => {
  const old = 'Android 10 Chrome/74.0.3729.185 Mobile';
  const options = Object.freeze({
    method: 'PUT',
    body: JSON.stringify({ selected: ['B'], revision: 17 }),
    headers: { 'X-Quiz-Request': '1' },
    keepalive: true,
  });
  const safe = webViewOptions(options, old);
  assert.equal(Object.hasOwn(safe, 'keepalive'), false);
  assert.deepEqual({ ...safe, keepalive: true }, options);
  assert.equal(webViewOptions(options, 'Android 11 Chrome/83.0.1 Mobile'), options);
  assert.equal(webViewOptions(options, 'Android 16 Chrome/133.0 Mobile'), options);
  const submit = { ...options, method: 'POST' };
  assert.equal(webViewOptions(submit, old), submit);
});

// Give the page and worker polyfills a fresh global object for each scenario.
function runIsolated(source) {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', "import assert from 'node:assert/strict';\n" + source],
    { cwd: import.meta.dirname, encoding: 'utf8' },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}

test('modern WebViews keep existing randomUUID and array helpers', () => {
  runIsolated(`
    const nativeUUID = crypto.randomUUID;
    const nativeAt = Array.prototype.at;
    const nativeHasOwn = Object.hasOwn;
    await import('./compat.js');
    assert.equal(crypto.randomUUID, nativeUUID);
    assert.equal(Array.prototype.at, nativeAt);
    assert.equal(Object.hasOwn, nativeHasOwn);
  `);
});

test('older WebViews can clone PDF data, identify questions and use missing helpers', () => {
  runIsolated(`
    delete Object.getPrototypeOf(crypto).randomUUID;
    delete Object.fromEntries;
    delete globalThis.queueMicrotask;
    delete Object.hasOwn;
    delete Array.prototype.at;
    delete Array.prototype.findLast;
    delete Array.prototype.findLastIndex;
    delete Object.getPrototypeOf(Uint8Array.prototype).at;
    delete String.prototype.at;
    delete String.prototype.replaceAll;
    delete globalThis.structuredClone;
    assert.equal(typeof crypto.randomUUID, 'undefined');
    delete globalThis.globalThis;
    await import('./compat.js');

    assert.equal(globalThis, global);
    assert.deepEqual(Object.fromEntries([['A', 1], ['B', 2]]), { A: 1, B: 2 });
    assert.equal(await new Promise(resolve => queueMicrotask(() => resolve('ok'))), 'ok');
    const id = crypto.randomUUID();
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.notEqual(id, crypto.randomUUID());
    const question = { id, data: new Uint8Array([1, 2, 3]) };
    const copy = structuredClone(question);
    assert.deepEqual(copy, question);
    copy.data[2] = 42;
    assert.equal(question.data.at(-1), 3);
    assert.equal(Object.hasOwn(copy, 'id'), true);
    assert.equal(Object.hasOwn(copy, 'toString'), false);
    assert.equal([0, 1, 2].at(-1), 2);
    assert.equal([2, 4, 5].findLast(n => n % 2 === 0), 4);
    assert.equal([2, 4, 5].findLastIndex(n => n % 2 === 0), 1);
    assert.equal('题目'.at(-1), '目');
    assert.equal('第1题 第2题'.replaceAll('题', '章'), '第1章 第2章');
  `);
});
