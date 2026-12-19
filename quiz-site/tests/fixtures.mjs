import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.mjs';
import { createApp, createServices } from '../server/app.mjs';

// Register cleanup before opening the database so failed tests are cleaned up too.
export function temporaryStore(t, clock, beforeClose) {
  const root = realpathSync(tmpdir());
  const dir = mkdtempSync(path.join(root, 'quiz-test-'));
  let store;
  t.after(async () => {
    try {
      await beforeClose?.();
    } finally {
      if (store?.db.isOpen) store.db.close();
      assert.equal(path.dirname(dir), root);
      assert.match(path.basename(dir), /^quiz-test-[a-zA-Z0-9]{6}$/);
      assert.equal(realpathSync(dir), dir);
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  store = new Store(dir, clock);
  return store;
}
export async function temporaryApp(t, { clock, ...options } = {}) {
  let app, service;
  const store = temporaryStore(t, clock, async () => {
    try {
      await app?.close();
    } finally {
      if (service) for (const worker of service.workers.values()) await worker.terminate();
    }
  });
  service = createServices(store);
  app = await createApp(service, options);
  return { store, app, service };
}
