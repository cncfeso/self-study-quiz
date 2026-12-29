import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { temporaryApp } from './fixtures.mjs';
import { createBackup, restoreBackup } from '../server/archives.mjs';

const backupDir = (store) => path.join(store.dir, 'backups');
const readZip = (store, id) => readFileSync(path.join(backupDir(store), id + '.zip'));
const workspace = (t) => temporaryApp(t, { nativeKey: 'only-this-session' });
test('跨设备整站迁移保留题库与作答，移除失效密钥、登录会话和共享配置', async (t) => {
  const a = await workspace(t),
    b = await workspace(t);
  const owner = a.store.all('users')[0].id;
  a.store.put('ai', {
    id: owner,
    owner,
    model: 'example',
    baseUrl: 'https://example.org',
    secret: a.store.seal('fake-test-key'),
    tested: 123,
  });
  a.store.put('banks', { id: 'lesson', owner, name: '课堂练习' });
  a.store.put('attempts', { id: 'one', owner, correct: true });
  a.store.put('settings', { id: 'network', enabled: true, ip: '192.0.2.1' });
  a.store.put('sessions', { id: 'previous', owner });
  a.store.put('files', {
    id: 'one',
    owner,
    path: 'files/one.docx',
    media: [{ path: 'media/one.bin', mime: 'image/png', supported: true }],
  });
  writeFileSync(path.join(a.store.dir, 'files/one.docx'), 'course');
  writeFileSync(path.join(a.store.dir, 'media/one.bin'), 'illustration');
  const { id } = await createBackup(a.service, owner);
  assert.deepEqual(readdirSync(backupDir(a.store)), [id + '.zip']);
  const zip = readZip(a.store, id);
  await restoreBackup(b.service, zip);
  assert.equal(b.store.all('users')[0].id, owner);
  assert.equal(b.store.get('banks', 'lesson').name, '课堂练习');
  assert.equal(b.store.get('attempts', 'one').correct, true);
  assert.equal(b.store.get('ai', owner).secret, null);
  assert.equal(b.store.get('ai', owner).tested, null);
  assert.equal(b.store.all('sessions').length, 0);
  assert.equal(b.store.all('backups').length, 0);
  assert.equal(b.store.get('settings', 'network'), null);
  assert.equal(readFileSync(path.join(b.store.dir, 'media/one.bin'), 'utf8'), 'illustration');
  assert.deepEqual(
    readdirSync(backupDir(b.store)).map((n) => /^replaced-\d+\.sqlite$/.test(n)),
    [true],
  );
  await restoreBackup(a.service, zip);
  assert.equal(a.store.unseal(a.store.get('ai', owner).secret), 'fake-test-key');
});

test('冲突资源和损坏清单拒绝恢复，现有数据库和原件保持不变', async (t) => {
  const { store, service } = await workspace(t);
  const owner = store.all('users')[0].id;
  const original = path.join(store.dir, 'files/test.pdf');
  writeFileSync(original, 'source');
  store.put('files', { id: 'test', owner, path: 'files/test.pdf' });
  const { id } = await createBackup(service, owner);
  const backup = readZip(store, id);
  store.put('banks', { id: 'new', owner, name: '新题库' });
  writeFileSync(original, 'different');
  await assert.rejects(restoreBackup(service, backup), /冲突/);
  const broken = await JSZip.loadAsync(backup);
  broken.file('manifest.json', 'not a manifest');
  await assert.rejects(
    restoreBackup(service, await broken.generateAsync({ type: 'nodebuffer' })),
    /清单/,
  );
  assert.equal(store.get('banks', 'new').name, '新题库');
  assert.equal(readFileSync(original, 'utf8'), 'different');
  assert.deepEqual(readdirSync(backupDir(store)), [id + '.zip']);
  assert.equal(service.restoring, false);
});

test('资源缺失时不生成半成品，重复备份请求不会同时写入', async (t) => {
  const { store, service } = await workspace(t);
  const owner = store.all('users')[0].id;
  store.put('files', { id: 'absent', owner, path: 'files/absent.pdf' });
  await assert.rejects(createBackup(service, owner), /缺少/);
  assert.deepEqual(readdirSync(backupDir(store)), []);
  assert.equal(service.backingUp, false);
  store.del('files', 'absent');
  const one = createBackup(service, owner);
  await assert.rejects(createBackup(service, owner), /等待/);
  await one;
  assert.equal(readdirSync(backupDir(store)).length, 1);
});
