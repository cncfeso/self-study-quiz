import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Store } from '../server/store.mjs';
import { createApp, createServices } from '../server/app.mjs';
test('个人JSON与恢复练习不能借历史引用读取他人的私有配图', async () => {
  const s = new Store(mkdtempSync(path.join(os.tmpdir(), 'quiz-media-'))),
    app = await createApp(createServices(s));
  let cookie = '';
  async function req(method, url, payload, expected = 200) {
    const r = await app.inject({
      method,
      url,
      headers: { host: 'localhost', 'x-quiz-request': '1', ...(cookie ? { cookie } : {}) },
      ...(payload === undefined ? {} : { payload }),
    });
    assert.equal(r.statusCode, expected, r.body);
    if (r.cookies?.[0]) cookie = r.cookies[0].name + '=' + r.cookies[0].value;
    return r;
  }
  const admin = (
    await req('POST', '/api/v1/setup', { username: '管理员', password: 'TestMediaAdmin2026' })
  ).json().user;
  s.put('banks', { id: 'private-bank', owner: admin.id, shared: [] });
  writeFileSync(path.join(s.dir, 'media', 'private-image.bin'), Buffer.from('private fixture'));
  s.put('files', {
    id: 'private-file',
    owner: admin.id,
    parent: 'private-bank',
    format: 'pdf',
    path: 'files/private.pdf',
    media: [{ id: 'image1', path: 'media/private-image.bin', mime: 'image/png', supported: true }],
  });
  const invite = (await req('POST', '/api/v1/invites', {})).json();
  await req('POST', '/api/v1/register', {
    username: '成员',
    password: 'TestMediaMember2026',
    token: invite.id,
  });
  const snapshot = {
    id: 'invented-question',
    parent: 'private-bank',
    stem: '测试题？',
    type: 'single',
    options: [
      { id: 'A', text: '甲' },
      { id: 'B', text: '乙' },
    ],
    answer: ['A'],
    version: 1,
    media: [{ fileId: 'private-file', id: 'image1' }],
  };
  const boundary = 'privacy-test',
    body = Buffer.from(
      JSON.stringify({
        format: 'quiz-personal-v1',
        records: {
          practices: [
            {
              id: 'imported-practice',
              owner: admin.id,
              status: 'active',
              feedback: 'each',
              questions: [snapshot],
              results: {},
              drafts: {},
            },
          ],
          attempts: [
            {
              id: admin.id + ':invented',
              owner: admin.id,
              parent: snapshot.id,
              questionId: snapshot.id,
              question: snapshot,
              selected: ['A'],
              answered: true,
            },
          ],
        },
      }),
    );
  const upload = await app.inject({
    method: 'POST',
    url: '/api/v1/restore/personal',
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
          '\r\nContent-Disposition: form-data; name="file"; filename="records.json"\r\n\r\n',
      ),
      body,
      Buffer.from('\r\n--' + boundary + '--\r\n'),
    ]),
  });
  assert.equal(upload.statusCode, 200, upload.body);
  await req('GET', '/api/v1/files/private-file/media/image1', undefined, 403);
  const p = (await req('GET', '/api/v1/practices')).json()[0];
  await req('PUT', '/api/v1/practices/' + p.id + '/draft', {
    questionId: snapshot.id,
    selected: ['A'],
    revision: 1,
  });
  await req('POST', '/api/v1/practices/' + p.id + '/submit', { finish: true });
  await req('GET', '/api/v1/files/private-file/media/image1', undefined, 403);
  const history = (await req('GET', '/api/v1/practices/' + p.id)).json();
  assert.equal(history.questions[0].mediaMissing, true);
  assert.deepEqual(history.questions[0].media, []);
  await app.close();
  s.db.close();
});
