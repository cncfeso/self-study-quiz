import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Store } from '../server/store.mjs';
import { createServices, createApp } from '../server/app.mjs';
import { extract } from '../server/importer.mjs';
test('PDF跨页选项保留两页定位', async () => {
  const pdf = await PDFDocument.create(),
    font = await pdf.embedFont(StandardFonts.Helvetica),
    a = pdf.addPage(),
    b = pdf.addPage();
  a.drawText('1. Choose (A).', { x: 50, y: 90, font });
  a.drawText('A. Alpha', { x: 50, y: 60, font });
  b.drawText('B. Beta', { x: 50, y: 700, font });
  const r = await extract(Buffer.from(await pdf.save()), 'pdf', 'f');
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].options.length, 2);
  assert.deepEqual([...new Set(r.candidates[0].source.map((s) => s.page))], [1, 2]);
});
test('Word正文图保留，无法显示的图阻止无检查入库', async () => {
  for (const ext of ['png', 'emf']) {
    const z = new JSZip();
    z.file(
      'word/document.xml',
      '<w:document xmlns:w="w" xmlns:r="r" xmlns:a="a"><w:body><w:p><w:r><w:t>1. Is this true? (√)</w:t><a:blip r:embed="img1"/></w:r></w:p></w:body></w:document>',
    );
    z.file(
      'word/_rels/document.xml.rels',
      '<Relationships><Relationship Id="img1" Target="media/image.' + ext + '"/></Relationships>',
    );
    z.file('word/media/image.' + ext, Buffer.from([1, 2, 3]));
    const r = await extract(await z.generateAsync({ type: 'nodebuffer' }), 'docx', 'f');
    assert.equal(r.media.length, 1);
    if (ext === 'png') assert.equal(r.candidates[0].media.length, 1);
    else {
      assert.equal(r.candidates[0].media.length, 0);
      assert.equal(r.candidates[0].mediaRequired, true);
      assert.ok(r.candidates[0].issues.some((x) => x.includes('原图格式')));
    }
  }
});
test('题库私有副本、个人跨账号迁移、错误备份回滚', async () => {
  const s = new Store(mkdtempSync(path.join(os.tmpdir(), 'quiz-transfer-'))),
    service = createServices(s),
    app = await createApp(service);
  let cookie = '';
  async function req(method, url, body, expect = 200) {
    const r = await app.inject({
      method,
      url,
      headers: { host: 'localhost', 'x-quiz-request': '1', ...(cookie ? { cookie } : {}) },
      ...(body === undefined ? {} : { payload: body }),
    });
    assert.equal(r.statusCode, expect, r.body);
    if (r.cookies?.[0]) cookie = r.cookies[0].name + '=' + r.cookies[0].value;
    return r;
  }
  async function upload(url, bytes, name) {
    const boundary = 'transfer-boundary';
    return app.inject({
      method: 'POST',
      url,
      headers: {
        host: 'localhost',
        cookie,
        'x-quiz-request': '1',
        'content-type': 'multipart/form-data; boundary=' + boundary,
      },
      payload: Buffer.concat([
        Buffer.from(
          '--' +
            boundary +
            '\r\nContent-Disposition: form-data; name="file"; filename="' +
            name +
            '"\r\nContent-Type: application/octet-stream\r\n\r\n',
        ),
        bytes,
        Buffer.from('\r\n--' + boundary + '--\r\n'),
      ]),
    });
  }
  await req('POST', '/api/v1/setup', { username: '管理员', password: 'TransferAdmin2026' });
  const adminCookie = cookie,
    bank = (await req('POST', '/api/v1/banks', { name: '迁移测试' })).json(),
    q = (
      await req('POST', '/api/v1/banks/' + bank.id + '/questions', {
        stem: '测试题？',
        type: 'single',
        chapter: '测试',
        options: [
          { id: 'a', text: '甲' },
          { id: 'b', text: '乙' },
        ],
        answer: ['a'],
      })
    ).json(),
    practice = (await req('POST', '/api/v1/practices', { questionIds: [q.id], count: 1 })).json();
  await req('PUT', '/api/v1/practices/' + practice + '/draft', {
    questionId: q.id,
    selected: ['a'],
    revision: 1,
  });
  await req('POST', '/api/v1/practices/' + practice + '/submit', { finish: true });
  await req('POST', '/api/v1/questions/' + q.id + '/consolidate');
  assert.equal((await req('GET', '/api/v1/stats')).json().due, 1);
  const personal = (await req('GET', '/api/v1/export/personal')).rawPayload,
    bankZip = (await req('GET', '/api/v1/banks/' + bank.id + '/export')).rawPayload,
    invite = (await req('POST', '/api/v1/invites', {})).json();
  await req('POST', '/api/v1/register', {
    username: '朋友',
    password: 'TransferFriend2026',
    token: invite.id,
  });
  const memberCookie = cookie;
  let restored = await upload('/api/v1/banks/restore', bankZip, 'bank.zip');
  assert.equal(restored.statusCode, 200, restored.body);
  const privateBank = restored.json();
  assert.notEqual(privateBank.id, bank.id);
  assert.deepEqual(privateBank.shared, []);
  restored = await upload('/api/v1/restore/personal', personal, 'records.json');
  assert.equal(restored.statusCode, 200, restored.body);
  assert.ok(restored.json().count > 0);
  let ps = (await req('GET', '/api/v1/practices')).json();
  assert.equal(ps.length, 1);
  assert.notEqual(ps[0].id, practice);
  assert.equal((await req('GET', '/api/v1/practices/' + ps[0].id)).json().status, 'completed');
  assert.equal(
    (await upload('/api/v1/restore/personal', personal, 'records.json')).json().count,
    0,
  );
  assert.equal(
    (await upload('/api/v1/restore/personal', Buffer.from('{broken'), 'bad.json')).statusCode,
    400,
  );
  cookie = adminCookie;
  const backupId = (await req('POST', '/api/v1/admin/backups', {})).json().id;
  const backup = (await req('GET', '/api/v1/admin/backups/' + backupId)).rawPayload;
  const z = await JSZip.loadAsync(backup);
  z.file('quiz.sqlite', Buffer.from('tampered'));
  const invalid = await upload(
    '/api/v1/admin/restore?confirm=RESTORE',
    await z.generateAsync({ type: 'nodebuffer' }),
    'bad.zip',
  );
  assert.equal(invalid.statusCode, 400);
  assert.equal((await req('GET', '/api/v1/me')).json().user.username, '管理员');
  assert.ok(s.get('banks', bank.id));
  await app.close();
  s.db.close();
});
