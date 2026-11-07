import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  randomUUID,
  randomBytes,
  createHash,
  scryptSync,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
export const uid = () => randomUUID();
export const hash = (value) => createHash('sha256').update(value).digest('hex');
export const json = (value) => JSON.stringify(value);
export function passwordHash(value) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(value, salt, 64).toString('hex')}`;
}
export function passwordCheck(value, stored) {
  try {
    const [salt, digest] = stored.split(':');
    const a = Buffer.from(digest, 'hex'),
      b = scryptSync(value, salt, 64);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
export class Store {
  constructor(dir, clock = () => Date.now()) {
    this.dir = path.resolve(dir);
    this.clock = clock;
    for (const folder of ['', 'files', 'media', 'backups', '.private'])
      mkdirSync(path.join(this.dir, folder), { recursive: true });
    const keyfile = path.join(this.dir, '.private', 'master.key');
    if (!existsSync(keyfile)) writeFileSync(keyfile, randomBytes(32), { mode: 0o600 });
    this.key = readFileSync(keyfile);
    this.open();
  }
  open() {
    this.db = new DatabaseSync(path.join(this.dir, 'quiz.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,id TEXT NOT NULL,owner TEXT,parent TEXT,data TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(kind,id));
    CREATE INDEX IF NOT EXISTS records_owner ON records(kind,owner);CREATE INDEX IF NOT EXISTS records_parent ON records(kind,parent);
    PRAGMA user_version=1;`);
  }
  now() {
    return this.clock();
  }
  get(kind, id) {
    const row = this.db.prepare('SELECT data FROM records WHERE kind=? AND id=?').get(kind, id);
    return row ? JSON.parse(row.data) : null;
  }
  all(kind, owner) {
    return (
      owner === undefined
        ? this.db.prepare('SELECT data FROM records WHERE kind=? ORDER BY updated DESC').all(kind)
        : this.db
            .prepare('SELECT data FROM records WHERE kind=? AND owner=? ORDER BY updated DESC')
            .all(kind, owner)
    ).map((r) => JSON.parse(r.data));
  }
  put(kind, value) {
    const object = { ...value, id: value.id || uid() };
    this.db
      .prepare(
        'INSERT INTO records(kind,id,owner,parent,data,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET owner=excluded.owner,parent=excluded.parent,data=excluded.data,updated=excluded.updated',
      )
      .run(kind, object.id, object.owner || null, object.parent || null, json(object), this.now());
    return object;
  }
  del(kind, id) {
    this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, id);
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  async snapshot(destination) {
    await backup(this.db, destination);
  }
  seal(value) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((x) => x.toString('base64')).join('.');
  }
  unseal(value) {
    const [iv, tag, data] = value.split('.').map((x) => Buffer.from(x, 'base64'));
    const cipher = createDecipheriv('aes-256-gcm', this.key, iv);
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
  }
}
