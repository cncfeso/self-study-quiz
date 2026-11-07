import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, existsSync, copyFileSync, lstatSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [sourceArg, targetArg] = process.argv.slice(2);
const source = path.resolve(sourceArg), target = path.resolve(targetArg);
if (source === target || existsSync(path.join(target, 'quiz.sqlite'))) throw new Error('目标目录必须是新的空目录');
if (!existsSync(path.join(source, 'quiz.sqlite'))) throw new Error('源数据库不存在');
const actualSource = realpathSync(source).toLowerCase() + path.sep;
function ownFile(file) { return existsSync(file) && lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink() && realpathSync(file).toLowerCase().startsWith(actualSource); }
mkdirSync(target, { recursive: true });
const db = new DatabaseSync(path.join(source, 'quiz.sqlite'), { readOnly: true });
try { await backup(db, path.join(target, 'quiz.sqlite')); } finally { db.close(); }
const snapshot = new DatabaseSync(path.join(target, 'quiz.sqlite'));
try {
  if (snapshot.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('源数据库完整性检查失败');
  const resources = new Set();
  for (const row of snapshot.prepare("SELECT data FROM records WHERE kind='files'").all()) {
    const file = JSON.parse(row.data); if (file.path) resources.add(file.path);
    for (const media of file.media || []) if (media.path) resources.add(media.path);
  }
  for (const relative of resources) {
    if (!/^(files|media)\/[\w.-]+$/.test(relative)) throw new Error('数据库包含不安全的资源路径');
    const original = path.join(source, relative), output = path.join(target, relative);
    if (!ownFile(original)) throw new Error('缺少源资源或源资源不在旧数据目录内：' + relative);
    mkdirSync(path.dirname(output), { recursive: true }); copyFileSync(original, output);
  }
  const secret = path.join(source, '.private', 'master.key');
  if (existsSync(secret)) { if (!ownFile(secret)) throw new Error('不支持通过链接迁移私钥'); mkdirSync(path.join(target, '.private'), { recursive: true }); copyFileSync(secret, path.join(target, '.private', 'master.key')); }
  else if (snapshot.prepare("SELECT count(*) n FROM records WHERE kind='ai'").get().n) throw new Error('源数据缺少 AI 设置的本机密钥，迁移已取消');
  snapshot.prepare("DELETE FROM records WHERE kind='sessions'").run();
  const network = snapshot.prepare("SELECT data FROM records WHERE kind='settings' AND id='network'").get();
  if (network) { const value = JSON.parse(network.data); value.enabled = false; value.ip = null; snapshot.prepare("UPDATE records SET data=? WHERE kind='settings' AND id='network'").run(JSON.stringify(value)); }
  snapshot.exec('PRAGMA wal_checkpoint(TRUNCATE)');
} finally { snapshot.close(); }
writeFileSync(path.join(target, '迁移说明.txt'), '此目录由旧版数据只读复制而来。旧数据目录未修改。登录会话已清除，局域网共享已关闭；请用原账号重新登录。\r\n', 'utf8');
