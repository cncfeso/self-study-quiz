import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { readFileSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { X509Certificate, randomBytes } from 'node:crypto';
import selfsigned from 'selfsigned';
import { createInterface } from 'node:readline';
import { Store } from './store.mjs';
import { createServices, createApp } from './app.mjs';
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url))),
  store = new Store(process.env.QUIZ_DATA_DIR || path.join(root, 'data')),
  service = createServices(store),
  dist = path.join(root, 'dist');
const nativeKey = process.env.QUIZ_NATIVE === '1' ? randomBytes(32).toString('hex') : undefined,
  readyPath = path.join(store.dir, '.private', 'native.json'),
  preferred = path.join(store.dir, '.private', 'port'),
  port = Number(process.env.QUIZ_PORT ?? 3210),
  lanPort = Number(process.env.QUIZ_LAN_PORT) || 3443;
let lanApp = null;
function networkCards() {
  // Some Android builds restrict access to network interface enumeration.
  try {
    return os.networkInterfaces();
  } catch {
    return {};
  }
}
const interfaces = () =>
  Object.entries(networkCards())
    .flatMap(([name, items]) =>
      (items || [])
        .filter((i) => i.family === 'IPv4' && !i.internal)
        .map((i) => ({ name, ip: i.address })),
    )
    .sort((a, b) => {
      const rank = (x) =>
        (/WLAN|Ethernet|以太网/i.test(x.name) ? 4 : 0) +
        (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.ip) ? 2 : 0);
      return rank(b) - rank(a);
    });
service.network = {
  ip: null,
  enabled: false,
  fingerprint: null,
  info() {
    return {
      enabled: this.enabled,
      ip: this.ip,
      port: lanPort,
      url: this.enabled ? `https://${this.ip}:${lanPort}` : null,
      interfaces: interfaces(),
      fingerprint: this.fingerprint,
    };
  },
  async configure(input) {
    if (lanApp) {
      await lanApp.close();
      lanApp = null;
    }
    this.enabled = false;
    this.ip = null;
    if (input.enabled) {
      if (!interfaces().some((i) => i.ip === input.ip))
        throw Object.assign(new Error('请选择当前主机的有效网卡地址'), { statusCode: 400 });
      const certPath = path.join(store.dir, '.private', 'server-cert.pem'),
        keyPath = path.join(store.dir, '.private', 'server-key.pem');
      let cert, key;
      if (existsSync(certPath) && existsSync(keyPath)) {
        const previous = new X509Certificate(readFileSync(certPath));
        if (
          previous.checkIP(input.ip) &&
          new Date(previous.validTo).getTime() > Date.now() + 86400000
        ) {
          cert = readFileSync(certPath, 'utf8');
          key = readFileSync(keyPath, 'utf8');
        }
      }
      if (!cert) {
        const pems = await selfsigned.generate([{ name: 'commonName', value: 'quiz-local' }], {
          algorithm: 'sha256',
          keySize: 2048,
          extensions: [
            { name: 'basicConstraints', cA: false },
            { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
            { name: 'extKeyUsage', serverAuth: true },
            {
              name: 'subjectAltName',
              altNames: [
                { type: 2, value: 'localhost' },
                { type: 7, ip: '127.0.0.1' },
                { type: 7, ip: input.ip },
              ],
            },
          ],
        });
        cert = pems.cert;
        key = pems.private;
        writeFileSync(certPath, cert, { mode: 0o600 });
        writeFileSync(keyPath, key, { mode: 0o600 });
      }
      this.ip = input.ip;
      this.fingerprint = new X509Certificate(cert).fingerprint256;
      try {
        lanApp = await createApp(service, { dist, https: { key, cert } });
        await lanApp.listen({ port: lanPort, host: input.ip });
        this.enabled = true;
      } catch (e) {
        this.ip = null;
        throw e;
      }
    }
    store.put('settings', { id: 'network', enabled: this.enabled, ip: this.ip });
    return this.info();
  },
};
const app = await createApp(service, { dist, nativeKey });
let requested = port;
if (nativeKey && !port && existsSync(preferred)) {
  const previousPort = Number(readFileSync(preferred, 'utf8'));
  if (Number.isInteger(previousPort) && previousPort >= 1024 && previousPort <= 65535)
    requested = previousPort;
}
try {
  await app.listen({ port: requested, host: '127.0.0.1' });
} catch (error) {
  if (port || error.code !== 'EADDRINUSE') throw error;
  await app.listen({ port: 0, host: '127.0.0.1' });
}
const boundPort = app.server.address().port;
if (nativeKey) {
  writeFileSync(preferred, String(boundPort), { mode: 0o600 });
  writeFileSync(readyPath + '.tmp', JSON.stringify({ port: boundPort, key: nativeKey }), {
    mode: 0o600,
  });
  renameSync(readyPath + '.tmp', readyPath);
}
console.log(`自主刷题已启动：http://127.0.0.1:${boundPort}`);
service.queue();
// No idle polling. Wake only for a pending deadline and recheck after resume.
let timer;
service.reschedule = () => {
  clearTimeout(timer);
  service.nextDue = store.nextDeadline();
  if (service.nextDue == null) return;
  timer = setTimeout(
    () => {
      if (!service.restoring) service.expire();
      service.reschedule();
    },
    Math.max(50, Math.min(60000, service.nextDue - store.now())),
  );
};
service.expire();
service.reschedule();
const previous = store.get('settings', 'network');
if (previous?.enabled)
  try {
    await service.network.configure(previous);
    console.log('局域网：' + service.network.info().url);
  } catch {
    console.log('局域网地址已变化，请在本机设置页重新开启。');
  }
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  service.restoring = true;
  clearTimeout(timer);
  if (nativeKey) rmSync(readyPath, { force: true });
  for (const w of service.workers.values()) await w.terminate();
  if (lanApp) await lanApp.close();
  await app.close();
  store.db.close();
  process.exit(0);
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
// The desktop process owns this pipe. A broken pipe also ends its local service.
if (process.platform !== 'android') {
  const control = createInterface({ input: process.stdin });
  if (process.env.QUIZ_DESKTOP === '1') control.once('close', close);
  control.on('line', (line) => {
    if (line.trim() === 'quiz:shutdown') void close();
  });
}
