import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const compat = readFileSync(new URL('../src/pdf-compat.js', import.meta.url), 'utf8');

test('旧 WebView 中原页和独立 PDF 线程都能创建、完成和拒绝异步任务', async () => {
  for (const entry of ['SourcePdf.tsx', 'pdf.worker.ts']) {
    const code = readFileSync(new URL('../src/' + entry, import.meta.url), 'utf8');
    const script = code.indexOf("import './pdf-compat.js'");
    assert.ok(script >= 0 && script < code.indexOf('pdfjs-dist/'), entry);
    const { ok, bad, enumerable } = runInNewContext(
      'delete Promise.withResolvers;\n' +
        compat +
        '\n({ok:Promise.withResolvers(),bad:Promise.withResolvers(),' +
        'enumerable:Object.keys(Promise).includes("withResolvers")})',
    );
    assert.equal(enumerable, false);
    ok.resolve('rendered');
    assert.equal(await ok.promise, 'rendered');
    bad.reject(new Error('unavailable'));
    await assert.rejects(bad.promise, /unavailable/);
  }
});

test('已有原生 Promise.withResolvers 的浏览器保留原实现', () => {
  const before = Promise.withResolvers;
  assert.equal(runInNewContext(compat + '\nPromise.withResolvers', { Promise }), before);
});

test('旧版 PDF 线程转交字体时保留数据，按需截断或补零', () => {
  for (const size of [0, 2, 3, 5]) {
    const { original, transferred } = runInNewContext(
      'delete ArrayBuffer.prototype.transferToFixedLength;\n' +
        compat +
        '\nconst original = new Uint8Array([17, 26, 35]).buffer;' +
        '({ original, transferred: original.transferToFixedLength(size) })',
      { structuredClone, size },
    );
    assert.equal(original.byteLength, 0);
    assert.deepEqual([...new Uint8Array(transferred)], [17, 26, 35, 0, 0].slice(0, size));
    assert.equal(transferred.resizable, false);
  }
  const native = ArrayBuffer.prototype.transferToFixedLength;
  assert.equal(
    runInNewContext(compat + '\nArrayBuffer.prototype.transferToFixedLength', { ArrayBuffer }),
    native,
  );
});
