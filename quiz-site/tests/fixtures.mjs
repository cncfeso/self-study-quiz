// Exercise the same executable and loopback HTTP server as the installed app.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export function form(name, bytes) {
  const f = new FormData();
  f.append('file', new Blob([bytes]), name);
  return f;
}
export async function runtime(t) {
  const parent = realpathSync(tmpdir());
  const dir = mkdtempSync(path.join(parent, 'quiz-test-'));
  const bin = path.join(
    process.env.CARGO_TARGET_DIR || '../target',
    'debug',
    process.platform === 'win32' ? 'quiz-engine.exe' : 'quiz-engine',
  );
  const child = spawn(bin, [], {
    env: {
      ...process.env,
      QUIZ_NATIVE: '1',
      QUIZ_DESKTOP: '1',
      QUIZ_PORT: '0',
      QUIZ_DATA_DIR: dir,
      QUIZ_PDFIUM:
        process.env.QUIZ_PDFIUM ||
        path.resolve(
          process.platform === 'win32'
            ? '../vendor-pdfium/win-x64/bin/pdfium.dll'
            : '../vendor-pdfium/mac-univ/lib/libpdfium.dylib',
        ),
    },
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  const stopped = new Promise((resolve) => child.once('close', resolve));
  t.after(async () => {
    child.stdin.end('quiz:shutdown\n');
    const timeout = setTimeout(() => child.kill(), 9000);
    const exit = await stopped;
    clearTimeout(timeout);
    assert.equal(path.dirname(dir), parent);
    assert.match(path.basename(dir), /^quiz-test-[a-zA-Z0-9]{6}$/);
    assert.equal(realpathSync(dir), dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
    assert.equal(exit, 0);
  });
  const ready = path.join(dir, '.private/native.json');
  for (let i = 0; i < 250 && !existsSync(ready) && child.exitCode === null; i++) await delay(40);
  const { port, key } = JSON.parse(readFileSync(ready));
  const address = 'http://127.0.0.1:' + port;
  let token = '';
  const request = (url, options = {}) =>
    fetch(address + url, {
      ...options,
      headers: {
        cookie: 'quiz_device=' + key + token,
        'x-quiz-request': '1',
        ...options.headers,
      },
    });
  async function api(url, method = 'GET', payload, expected = 200) {
    const hasJSON = payload !== undefined && !(payload instanceof FormData);
    const response = await request('/api/v1' + url, {
      method,
      body: hasJSON ? JSON.stringify(payload) : payload,
      headers: hasJSON ? { 'content-type': 'application/json' } : {},
    });
    if (response.status !== expected)
      assert.fail(
        method + ' ' + url + ': ' + response.status + ' ' + (await response.text()).slice(0, 180),
      );
    const cookie = response.headers.get('set-cookie');
    if (cookie) token = '; ' + cookie.split(';')[0];
    if (
      response.headers.has('content-disposition') ||
      !response.headers.get('content-type')?.includes('application/json')
    )
      return Buffer.from(await response.arrayBuffer());
    return response.json();
  }
  async function wait(id) {
    for (let i = 0; i < 220; i++) {
      const job = await api('/imports/' + id);
      if (!['queued', 'running'].includes(job.status)) return job;
      await delay(50);
    }
    throw Error('Import did not finish');
  }
  async function document(name, bytes) {
    const job = await api('/imports', 'POST', form(name, bytes));
    return wait(job.id);
  }
  return { dir, api, document, wait, fetch: request, address };
}
