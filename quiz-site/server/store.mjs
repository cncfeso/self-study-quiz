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
// Keep partial-index predicates identical to their queries, so old records are
// indexed on first open without rewriting a user's JSON or backup format.
const answered = `kind='attempts' AND json_extract(data,'$.answered')=1`;
const independentAnswers = `${answered} AND json_extract(data,'$.independent')=1`;
const activeExams = `kind='exams' AND json_extract(data,'$.status')='active'`;
const activePractices = `kind='practices' AND json_extract(data,'$.status')='active'`;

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
    CREATE INDEX IF NOT EXISTS attempts_independent ON records(owner,json_extract(data,'$.questionId'),json_extract(data,'$.question.parent')) WHERE ${independentAnswers};
    CREATE INDEX IF NOT EXISTS attempts_by_day ON records(owner,json_extract(data,'$.date'),json_extract(data,'$.questionId')) WHERE ${answered};
    CREATE INDEX IF NOT EXISTS question_catalog ON records(parent,json_extract(data,'$.order'),json_extract(data,'$.chapter'),json_extract(data,'$.status'),json_extract(data,'$.type'),id) WHERE kind='questions';
    CREATE INDEX IF NOT EXISTS exams_due ON records(json_extract(data,'$.deadline')) WHERE ${activeExams};
    CREATE INDEX IF NOT EXISTS practices_pending ON records(owner,updated DESC) WHERE ${activePractices};
    PRAGMA user_version=1;`);
    // Prepared statements belong to one connection. A restore reopens the DB.
    this.statements = new Map();
  }
  // Only constant SQL is cached here. All request data remains bound.
  stmt(sql) {
    if (!this.statements.has(sql)) this.statements.set(sql, this.db.prepare(sql));
    return this.statements.get(sql);
  }
  hasUsers() {
    return !!this.stmt("SELECT 1 FROM records WHERE kind='users' LIMIT 1").get();
  }
  hasIndependentAnswer(owner, questionId) {
    return !!this.stmt(
      `SELECT 1 FROM records INDEXED BY attempts_independent WHERE ${independentAnswers} AND owner=? AND json_extract(data,'$.questionId')=? LIMIT 1`,
    ).get(owner, questionId);
  }
  activePractices(owner) {
    return this.stmt(
      `SELECT data FROM records WHERE ${activePractices} AND owner=? ORDER BY updated DESC`,
    )
      .all(owner)
      .map((r) => JSON.parse(r.data));
  }
  // This set is normally empty. Avoid the planner's generic kind/owner index,
  // which would read all past exams on each tick until SQLite collects statistics.
  activeExams(owner) {
    return this.stmt(
      `SELECT data FROM records INDEXED BY exams_due WHERE ${activeExams} AND owner=? ORDER BY updated DESC`,
    )
      .all(owner)
      .map((r) => JSON.parse(r.data));
  }
  nextDeadline() {
    return this.stmt(
      `SELECT json_extract(data,'$.deadline') deadline FROM records INDEXED BY exams_due WHERE ${activeExams} ORDER BY deadline LIMIT 1`,
    ).get()?.deadline;
  }
  expiredExams() {
    return this.stmt(
      `SELECT data FROM records INDEXED BY exams_due WHERE ${activeExams} AND json_extract(data,'$.deadline')<=? ORDER BY updated DESC`,
    )
      .all(this.now())
      .map((r) => JSON.parse(r.data));
  }
  examInfo(owner) {
    const current = this.stmt(
      `SELECT id,json_extract(data,'$.name') name,json_extract(data,'$.deadline') deadline FROM records INDEXED BY exams_due WHERE ${activeExams} AND owner=? AND json_extract(data,'$.deadline')>? ORDER BY updated DESC LIMIT 1`,
    ).get(owner, this.now());
    const { count } = this.stmt(
      "SELECT COUNT(*) count FROM records WHERE kind='exams' AND owner=?",
    ).get(owner);
    return { exams: count, activeExam: current ?? null };
  }
  byParent(kind, parent, owner) {
    const rows =
      owner === undefined
        ? this.stmt('SELECT data FROM records WHERE kind=? AND parent=? ORDER BY updated DESC').all(
            kind,
            parent,
          )
        : this.stmt(
            'SELECT data FROM records WHERE kind=? AND parent=? AND owner=? ORDER BY updated DESC',
          ).all(kind, parent, owner);
    return rows.map((r) => JSON.parse(r.data));
  }
  bankQuestions(bankIds) {
    if (!bankIds.length) return [];
    if (bankIds.length === 1) return this.byParent('questions', bankIds[0]);
    return this.stmt(
      `SELECT data FROM records WHERE kind='questions' AND parent IN (SELECT value FROM json_each(?)) ORDER BY updated DESC`,
    )
      .all(json(bankIds))
      .map((r) => JSON.parse(r.data));
  }
  questionCatalog(bankIds) {
    if (!bankIds.length) return [];
    return this.stmt(
      `SELECT id,parent,json_extract(data,'$.order') AS "order",json_extract(data,'$.chapter') chapter,json_extract(data,'$.status') status,json_extract(data,'$.type') type
      FROM records INDEXED BY question_catalog WHERE kind='questions' AND parent IN (SELECT value FROM json_each(?))`,
    ).all(json(bankIds));
  }
  answeredIds(owner) {
    return new Set(
      this.stmt(
        `SELECT DISTINCT json_extract(data,'$.questionId') questionId FROM records INDEXED BY attempts_by_day WHERE ${answered} AND owner=?`,
      )
        .all(owner)
        .map((r) => r.questionId),
    );
  }
  answersToday(owner, date) {
    return this.stmt(
      `SELECT count(*) total FROM records INDEXED BY attempts_by_day WHERE ${answered} AND owner=? AND json_extract(data,'$.date')=?`,
    ).get(owner, date).total;
  }
  // Statistics only need a few scalars. Stream these instead of materializing
  // every historical snapshot with full question text, options and images.
  attemptMetrics(owner) {
    return this.stmt(
      `SELECT json_extract(data,'$.questionId') questionId, json_extract(data,'$.question.chapter') chapter,
        json_extract(data,'$.date') date, json_extract(data,'$.answered') answered,
        json_extract(data,'$.first') first, json_extract(data,'$.independent') independent,
        json_extract(data,'$.correct') correct,
        CASE WHEN json_extract(data,'$.mode')='practice' THEN json_extract(data,'$.duration') ELSE 0 END duration
      FROM records WHERE kind='attempts' AND owner=?`,
    ).iterate(owner);
  }
  learnedCounts(owner) {
    const rows = this.stmt(
      `SELECT json_extract(data,'$.question.parent') bank,
      count(DISTINCT json_extract(data,'$.questionId')) learned
      FROM records INDEXED BY attempts_independent WHERE ${independentAnswers} AND owner=? GROUP BY bank`,
    ).all(owner);
    return new Map(rows.map((r) => [r.bank, r.learned]));
  }
  now() {
    return this.clock();
  }
  get(kind, id) {
    const row = this.stmt('SELECT data FROM records WHERE kind=? AND id=?').get(kind, id);
    return row ? JSON.parse(row.data) : null;
  }
  all(kind, owner) {
    return (
      owner === undefined
        ? this.stmt('SELECT data FROM records WHERE kind=? ORDER BY updated DESC').all(kind)
        : this.stmt('SELECT data FROM records WHERE kind=? AND owner=? ORDER BY updated DESC').all(
            kind,
            owner,
          )
    ).map((r) => JSON.parse(r.data));
  }
  put(kind, value) {
    const object = { ...value, id: value.id || uid() };
    this.stmt(
      'INSERT INTO records(kind,id,owner,parent,data,updated) VALUES(?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET owner=excluded.owner,parent=excluded.parent,data=excluded.data,updated=excluded.updated',
    ).run(kind, object.id, object.owner || null, object.parent || null, json(object), this.now());
    return object;
  }
  del(kind, id) {
    this.stmt('DELETE FROM records WHERE kind=? AND id=?').run(kind, id);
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
