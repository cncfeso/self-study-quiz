import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import JSZip from 'jszip';
import { uid } from './store.mjs';
import { fail } from './domain.mjs';

const maxRaw = 300 * 1024 * 1024;
const maxArchive = 200 * 1024 * 1024;
const resetDevice =
  "DELETE FROM records WHERE kind IN ('sessions','backups') OR (kind='settings' AND id='network')";
const sourceName = /^files\/[\w-]+\.(docx|pdf|bin)$/;
const mediaName = /^media\/[\w-][\w.-]*$/;
const resources = (db) => db.prepare("SELECT data FROM records WHERE kind='files'").iterate();
const removeTemp = (name) => rmSync(name, { force: true, maxRetries: 3 });

async function digest(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

// Open each entry when JSZip reaches it. Large books no longer compete with
// a second in-memory copy of the database and the whole compressed archive.
function lazyFile(filename) {
  return Readable.from(
    (async function* () {
      yield* createReadStream(filename);
    })(),
    { objectMode: false },
  );
}
export async function createBackup(service, owner) {
  if (service.backingUp || service.restoring) fail('请等待上一次备份或恢复完成', 409);
  const { store } = service,
    id = uid();
  const stem = path.join(store.dir, 'backups', id);
  const snapshot = stem + '.sqlite',
    target = stem + '.zip',
    partial = target + '.part';
  service.backingUp = true;
  try {
    await store.snapshot(snapshot);
    const db = new DatabaseSync(snapshot);
    const entries = new Map([['quiz.sqlite', snapshot]]);
    try {
      db.exec('PRAGMA journal_mode=DELETE;' + resetDevice);
      const add = (name, valid) => {
        if (typeof name !== 'string' || !valid.test(name)) fail('题库资源路径无效');
        entries.set(name, path.join(store.dir, name));
      };
      for (const row of resources(db)) {
        const file = JSON.parse(row.data);
        add(file.path, sourceName);
        for (const image of file.media || []) add(image.path, mediaName);
      }
    } finally {
      db.close();
    }
    const zip = new JSZip(),
      files = {};
    let size = 0;
    for (const [name, filename] of entries) {
      if (!existsSync(filename)) fail('题库缺少原文件或配图，无法生成完整备份');
      size += statSync(filename).size;
      if (size > maxRaw) fail('题库与记录超过 300 MB，请分题库导出');
      files[name] = await digest(filename);
      zip.file(name, lazyFile(filename));
    }
    zip.file(
      'manifest.json',
      JSON.stringify({
        format: 'quiz-site-backup-v1',
        created: store.now(),
        files,
        secretIncluded: false,
      }),
    );
    await pipeline(
      zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE' }),
      createWriteStream(partial, { mode: 0o600, flags: 'wx' }),
    );
    const bytes = statSync(partial).size;
    if (bytes > maxArchive) fail('整站备份超过 200 MB，请分题库导出');
    renameSync(partial, target);
    store.put('backups', { id, created: store.now(), owner, size: bytes });
    return { id };
  } finally {
    service.backingUp = false;
    removeTemp(snapshot);
    removeTemp(partial);
  }
}

function checkDatabase(filename, names) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    if (db.prepare('PRAGMA user_version').get().user_version !== 1) fail('备份数据版本不兼容');
    const schema = db
      .prepare("SELECT name,type FROM sqlite_master WHERE type IN ('table','trigger','view')")
      .all();
    if (schema.length !== 1 || schema[0].name !== 'records' || schema[0].type !== 'table')
      fail('备份数据库结构不受支持');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') fail('备份数据已损坏');
    if (
      !db
        .prepare(
          "SELECT 1 FROM records WHERE kind='users' AND json_extract(data,'$.role')='admin' LIMIT 1",
        )
        .get()
    )
      fail('备份中没有管理员账号');
    for (const row of resources(db)) {
      const file = JSON.parse(row.data);
      if (!sourceName.test(file.path) || !names.has(file.path)) fail('备份文件引用无效');
      for (const m of file.media || [])
        if (
          !mediaName.test(m.path) ||
          !names.has(m.path) ||
          (m.supported && !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(m.mime))
        )
          fail('备份图片引用无效');
    }
  } finally {
    db.close();
  }
}

// Stage and validate each file before replacing the live database. Never let a
// source machine's sessions, network choice or backup index travel with it.
export async function restoreBackup(service, bytes) {
  const { store } = service;
  if (service.restoring || service.backingUp || service.workers.size)
    fail('请先等待导入、备份或恢复任务结束', 409);
  const zip = await JSZip.loadAsync(bytes).catch(() => fail('无法读取备份 ZIP'));
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile || manifestFile._data.uncompressedSize > 8 * 1024 * 1024) fail('备份清单无效');
  let manifest;
  try {
    manifest = JSON.parse(await manifestFile.async('string'));
  } catch {
    fail('备份清单格式错误');
  }
  if (manifest?.format !== 'quiz-site-backup-v1' || !manifest.files?.['quiz.sqlite'])
    fail('不是有效的整站备份');
  const stem = path.join(store.dir, 'backups', uid()),
    temp = stem + '.sqlite';
  const live = path.join(store.dir, 'quiz.sqlite');
  const previous = path.join(store.dir, 'backups', 'replaced-' + Date.now() + '.sqlite');
  const staged = new Map();
  let total = 0;
  if (service.restoring || service.backingUp || service.workers.size)
    fail('请先等待导入、备份或恢复任务结束', 409);
  service.restoring = true;
  try {
    for (const [name, expected] of Object.entries(manifest.files)) {
      if (name !== 'quiz.sqlite' && !sourceName.test(name) && !mediaName.test(name))
        fail('备份包含不允许的路径');
      const entry = zip.file(name);
      if (!entry) fail('备份缺少文件');
      total += entry._data.uncompressedSize;
      if (total > maxRaw) fail('备份展开内容过大');
      const dst = name === 'quiz.sqlite' ? temp : stem + '-' + staged.size + '.part';
      staged.set(name, dst);
      await pipeline(entry.nodeStream(), createWriteStream(dst, { mode: 0o600, flags: 'wx' }));
      if (statSync(dst).size !== entry._data.uncompressedSize || (await digest(dst)) !== expected)
        fail('备份校验失败');
      if (name !== 'quiz.sqlite') {
        const target = path.join(store.dir, name);
        if (existsSync(target) && (await digest(target)) !== expected)
          fail('备份资源与现有同标识文件冲突，请先另存站点');
      }
    }
    try {
      checkDatabase(temp, staged);
    } catch (error) {
      if (error.statusCode) throw error;
      fail('备份数据库损坏或结构不兼容');
    }
    // Sanitize the staged database before switching. Preserve encrypted AI
    // credentials only when this installation can still decrypt them.
    const db = new DatabaseSync(temp);
    try {
      db.exec('PRAGMA journal_mode=DELETE;' + resetDevice);
      const update = db.prepare("UPDATE records SET data=? WHERE kind='ai' AND id=?");
      for (const { id, data } of db.prepare("SELECT id,data FROM records WHERE kind='ai'").all()) {
        const profile = JSON.parse(data);
        try {
          store.unseal(profile.secret);
        } catch {
          update.run(JSON.stringify({ ...profile, secret: null, tested: null }), id);
        }
      }
    } finally {
      db.close();
    }
    if (service.network?.enabled) await service.network.configure({ enabled: false });
    for (const [name, filename] of staged) {
      if (name === 'quiz.sqlite') continue;
      const target = path.join(store.dir, name);
      if (!existsSync(target)) renameSync(filename, target);
    }
    store.db.close();
    try {
      renameSync(live, previous);
      renameSync(temp, live);
      store.open();
    } catch (error) {
      if (store.db.isOpen) store.db.close();
      if (existsSync(previous)) renameSync(previous, live);
      store.open();
      throw error;
    }
    for (const job of store.all('jobs'))
      if (job.status === 'running') store.put('jobs', { ...job, status: 'queued' });
    return { ok: true, message: '已恢复。跨设备使用 AI 时，请重新填写密钥。' };
  } finally {
    service.restoring = false;
    for (const file of staged.values()) removeTemp(file);
    service.reschedule?.();
    service.queue();
  }
}
