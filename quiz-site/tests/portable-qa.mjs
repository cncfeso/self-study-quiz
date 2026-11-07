import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
const root = path.resolve(process.env.QUIZ_TEST_ROOT||'.qa/解压验收/自主刷题V1-Windows'),
  base = 'http://127.0.0.1:3212';
let cookie = '';
async function call(url, body, method = 'POST') {
  const r = await fetch(base + '/api/v1' + url, {
    method,
    headers: {
      'x-quiz-request': '1',
      ...(cookie ? { cookie } : {}),
      ...(body === undefined || body instanceof FormData
        ? {}
        : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  const b = await r.json();
  assert.ok(r.ok, JSON.stringify(b));
  return b;
}
const me = await call('/me', undefined, 'GET');
await call(me.setup ? '/setup' : '/login', {
  username: '便携验收',
  password: 'DisposablePortable2026',
});
const net = await call('/system/network', undefined, 'GET'),
  choice =
    net.interfaces.find(
      (i) => /WLAN|Ethernet|以太网/.test(i.name) && i.ip.startsWith('192.168.'),
    ) || net.interfaces.find((i) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.ip));
assert.ok(choice, 'No LAN interface available');
const enabled = await call('/system/network', { enabled: true, ip: choice.ip }, 'PUT');
const cert = readFileSync(path.join(root, 'data/.private/server-cert.pem'));
assert.equal(new X509Certificate(cert).fingerprint256, enabled.fingerprint);
const tls = await new Promise((resolve, reject) => {
  const payload = JSON.stringify({ username: '便携验收', password: 'DisposablePortable2026' });
  const r = https.request(
    enabled.url + '/api/v1/login',
    {
      method: 'POST',
      ca: cert,
      headers: {
        'content-type': 'application/json',
        'x-quiz-request': '1',
        'content-length': Buffer.byteLength(payload),
      },
    },
    (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          cookie: res.headers['set-cookie']?.[0],
          body: JSON.parse(data),
        }),
      );
    },
  );
  r.on('error', reject);
  r.end(payload);
});
assert.equal(tls.status, 200);
assert.ok(tls.cookie.includes('Secure'));
assert.ok(tls.cookie.includes('HttpOnly'));
await call('/system/network', { enabled: false }, 'PUT');
const pdf = await PDFDocument.create(),
  font = await pdf.embedFont(StandardFonts.Helvetica),
  p = pdf.addPage(),
  p2 = pdf.addPage();
p.drawText('1. Which option is correct? (A)', { font, x: 50, y: 720 });
p.drawText('A. Alpha', { font, x: 50, y: 690 });
p2.drawText('B. Beta', { font, x: 50, y: 720 });
const bytes = Buffer.from(await pdf.save());
writeFileSync('.qa/跨页文字样本.pdf', bytes);
const form = new FormData();
form.append('file', new Blob([bytes]), 'cross-page.pdf');
let job = await call('/imports', form);
let imported;
for (let i = 0; i < 100; i++) {
  imported = await call('/imports/' + job.id, undefined, 'GET');
  if (imported.status === 'review' || imported.status === 'failed') break;
  await new Promise((r) => setTimeout(r, 100));
}
assert.equal(imported.status, 'review', imported.error);
assert.equal(imported.candidates[0].options.length, 2);
assert.deepEqual(imported.candidates[0].answer, ['A']);
const stats = await call('/stats', undefined, 'GET');
assert.equal(stats.learned, 0);
writeFileSync(
  '.qa/portable-results.json',
  JSON.stringify(
    {
      launched: true,
      tls: { status: tls.status, certificateVerified: true, secureCookie: true },
      pdfImportId: job.id,
      initialEmptyStats: true,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    result: 'PASS',
    httpsCertificate: true,
    secureCookie: true,
    pdfImportId: job.id,
  }),
);
