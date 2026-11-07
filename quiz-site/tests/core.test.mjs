import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Store, uid, hash } from '../server/store.mjs';
import { createServices, createApp } from '../server/app.mjs';
import { attempt, grade, day, selectQuestions, buildExam } from '../server/domain.mjs';
import { extract } from '../server/importer.mjs';
import { callAI } from '../server/ai.mjs';
const question = (extra = {}) => ({
  id: uid(),
  owner: 'u',
  parent: 'b',
  type: 'single',
  chapter: '测试章',
  stem: '额定电压应如何选择？',
  options: [
    { id: 'A', text: '按要求' },
    { id: 'B', text: '任意' },
  ],
  answer: ['A'],
  status: 'confirmed',
  version: 1,
  ...extra,
});
const storeFor = (clock) => new Store(mkdtempSync(path.join(os.tmpdir(), 'quiz-v1-')), clock);
test('单选、多选、判断：稳定选项ID与全对计分', () => {
  const q = question();
  assert.equal(grade(q, ['A']), true);
  assert.equal(grade(q, []), false);
  assert.equal(grade(q, ['A', 'B']), false);
  assert.equal(grade({ ...q, type: 'multi', answer: ['A', 'B'] }, ['B', 'A']), true);
  assert.equal(grade({ ...q, type: 'multi', answer: ['A', 'B'] }, ['A']), false);
  assert.equal(grade({ ...q, type: 'judge', answer: ['false'] }, ['false']), true);
});
test('UTC+8、重复提交、错题回退、猜对、跨日归档和暂停', () => {
  let now = Date.parse('2026-10-22T15:59:59Z');
  const s = storeFor(() => now),
    u = { id: 'u' },
    q = question();
  s.put('banks', { id: 'b', owner: 'u' });
  s.put('questions', q);
  assert.equal(day(now), '2026-10-22');
  const wrong = attempt(s, u, q, ['B'], 'certain', 'practice', '1');
  assert.equal(attempt(s, u, q, ['A'], 'certain', 'practice', '1').correct, false);
  let r = s.get('reviews', 'u:' + q.id);
  assert.equal(r.due, '2026-10-23');
  assert.equal(r.wrongCount, 1);
  assert.equal(attempt(s, u, q, ['A'], 'certain', 'practice', '2').independent, false);
  assert.equal(s.get('reviews', r.id).stage, 0);
  now += 2000;
  assert.equal(day(now), '2026-10-23');
  attempt(s, u, q, ['A'], 'guess', 'practice', '3');
  r = s.get('reviews', r.id);
  assert.equal(r.due, '2026-10-24');
  assert.equal(r.uncertain, true);
  assert.equal(r.stage, 0);
  now += 86400000;
  attempt(s, u, q, ['A'], 'certain', 'practice', '4');
  assert.equal(s.get('reviews', r.id).wrongActive, true);
  now += 86400000;
  attempt(s, u, q, ['A'], 'certain', 'practice', '5');
  r = s.get('reviews', r.id);
  assert.equal(r.archived, true);
  assert.equal(r.wrongActive, false);
  assert.equal(r.stage, 2);
  s.put('banks', { id: 'b', owner: 'u', archived: true });
  assert.equal(selectQuestions(s, u, {}).length, 0);
  s.db.close();
});
test('按时长/题量组卷、题型排除与数量不足明示', () => {
  const s = storeFor(),
    u = { id: 'u' };
  s.put('banks', { id: 'b', owner: 'u' });
  for (let i = 0; i < 40; i++) s.put('questions', question());
  const result = buildExam(s, u, {
    types: ['single'],
    mode: 'time',
    minutes: 10,
    counts: { single: 1, multi: 1, judge: 1 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.total, 12);
  assert.equal(result.counts.multi, 0);
  assert.equal(result.minutes, 10);
  const missing = buildExam(s, u, { mode: 'count', counts: { single: 41, multi: 0, judge: 0 } });
  assert.equal(missing.ok, false);
  assert.equal(missing.shortages[0].missing, 1);
  const q = s.all('questions')[0];
  assert.equal(selectQuestions(s, u, { questionIds: [q.id] }).length, 1);
  s.db.close();
});
async function fixtureDocx() {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      [
        '第一章 安全用电',
        '判断题',
        '1. 安全第一。（√）',
        '单项选择题',
        '2. 选择（A）。',
        'A. 甲 B. 乙',
        '多项选择题',
        '3. 选择（AB）。',
        'A. 甲 B. 乙 C. 丙',
        '4. 多处（A）和（B）。',
        'A. 甲 B. 乙',
      ]
        .map((x) => '<w:p><w:r><w:t>' + x + '</w:t></w:r></w:p>')
        .join('') +
      '</w:body></w:document>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}
test('DOCX真实结构提取、答案、异常与初始未确认', async () => {
  const r = await extract(await fixtureDocx(), 'docx', 'f');
  assert.equal(r.candidates.length, 4);
  assert.deepEqual(
    r.candidates.map((q) => q.type),
    ['judge', 'single', 'multi', 'multi'],
  );
  assert.equal(r.candidates[0].stem, '安全第一。');
  assert.deepEqual(r.candidates[2].answer, ['A', 'B']);
  assert.equal(
    r.candidates[3].issues.some((i) => i.includes('多处')),
    true,
  );
  assert.equal(
    r.candidates.every((q) => !q.reviewed),
    true,
  );
  assert.equal(r.candidates[0].source[0].paragraph, 3);
});
test('文字PDF保留页码/坐标，扫描空白PDF给出可恢复错误', async () => {
  const pdf = await PDFDocument.create(),
    font = await pdf.embedFont(StandardFonts.Helvetica),
    p = pdf.addPage();
  p.drawText('1. Choose (A).', { x: 50, y: 700, font });
  p.drawText('A. Alpha B. Beta', { x: 50, y: 680, font });
  const r = await extract(Buffer.from(await pdf.save()), 'pdf', 'f');
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].source[0].page, 1);
  assert.ok(r.blocks[0].locator);
  const empty = await PDFDocument.create();
  empty.addPage();
  await assert.rejects(async () => extract(Buffer.from(await empty.save()), 'pdf', 'f'));
});
test('AI拒绝回环、私网、云元数据与非HTTPS地址', async () => {
  for (const baseUrl of [
    'http://example.com/v1',
    'https://127.0.0.1/v1',
    'https://[::1]/v1',
    'https://169.254.169.254/v1',
    'https://192.168.1.5/v1',
  ])
    await assert.rejects(() => callAI({ baseUrl, model: 'test' }, 'test-key', []));
});
test('完整API流程：权限、导入校对、快照、复习、考试、AI隔离、备份恢复', async (t) => {
  let now = Date.parse('2026-10-23T02:00:00Z');
  const store = storeFor(() => now),
    service = createServices(store),
    calls = [];
  const app = await createApp(service, {
    aiCall: async (p, key, messages) => {
      calls.push({ owner: p.owner, key, messages });
      return { text: '测试适配器：解析成功', usage: { total_tokens: 9 } };
    },
  });
  const request = async (method, url, body, cookie = '', expect = 200) => {
    const r = await app.inject({
      method,
      url,
      headers: { host: 'localhost', 'x-quiz-request': '1', ...(cookie ? { cookie } : {}) },
      ...(body !== undefined ? { payload: body } : {}),
    });
    assert.equal(r.statusCode, expect, r.body);
    return {
      body: r.json(),
      raw: r,
      cookie: r.cookies?.[0] ? r.cookies[0].name + '=' + r.cookies[0].value : '',
    };
  };
  let admin, member, u, m, bank, q, session, exam, backup;
  await t.test('首次初始化、邀请、账号与CSRF边界', async () => {
    await request('GET', '/api/v1/banks', undefined, '', 401);
    const a = await request('POST', '/api/v1/setup', {
      username: '测试管理员',
      password: 'ExamplePassword-2026',
    });
    admin = a.cookie;
    u = a.body.user;
    const invite = (await request('POST', '/api/v1/invites', {}, admin)).body;
    const b = await request('POST', '/api/v1/register', {
      token: invite.id,
      username: '朋友',
      password: 'FriendPassword-2026',
    });
    member = b.cookie;
    m = b.body.user;
    await request('GET', '/api/v1/admin/users', undefined, member, 403);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/banks',
      headers: { host: 'localhost', cookie: admin },
      payload: { name: '错误来源' },
    });
    assert.equal(bad.statusCode, 403);
    const foreign = await app.inject({
      method: 'POST',
      url: '/api/v1/banks',
      headers: {
        host: 'localhost',
        cookie: admin,
        'x-quiz-request': '1',
        origin: 'https://evil.test',
      },
      payload: { name: '错误来源' },
    });
    assert.equal(foreign.statusCode, 403);
  });
  await t.test('文件上传、Worker识别、批量确认、分批入库与重复防护', async () => {
    const boundary = 'testBoundary',
      doc = await fixtureDocx(),
      payload = Buffer.concat([
        Buffer.from(
          '--' +
            boundary +
            '\r\nContent-Disposition: form-data; name="file"; filename="questions.docx"\r\nContent-Type: application/octet-stream\r\n\r\n',
        ),
        doc,
        Buffer.from('\r\n--' + boundary + '--\r\n'),
      ]);
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/imports',
        headers: {
          host: 'localhost',
          cookie: admin,
          'x-quiz-request': '1',
          'content-type': 'multipart/form-data; boundary=' + boundary,
        },
        payload,
      });
    const first = await send();
    assert.equal(first.statusCode, 200, first.body);
    const job = first.json();
    bank = { id: job.parent };
    let ready;
    for (let i = 0; i < 100; i++) {
      ready = (await request('GET', '/api/v1/imports/' + job.id, undefined, admin)).body;
      if (ready.status === 'review' || ready.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(ready.status, 'review', ready.error);
    assert.equal(ready.candidates.length, 4);
    await request(
      'POST',
      '/api/v1/imports/' + job.id + '/publish',
      { ids: [ready.candidates[0].id] },
      admin,
      400,
    );
    const ids = ready.candidates.filter((c) => !c.issues.length).map((c) => c.id);
    assert.equal(ids.length, 3);
    await request(
      'POST',
      '/api/v1/imports/' + job.id + '/confirm-clean',
      { ids, ack: true },
      admin,
    );
    assert.equal(
      (await request('POST', '/api/v1/imports/' + job.id + '/publish', { ids }, admin)).body.count,
      3,
    );
    assert.equal(
      (await request('POST', '/api/v1/imports/' + job.id + '/publish', { ids }, admin)).body.count,
      0,
    );
    assert.equal((await send()).json().duplicate, true);
    q = (
      await request('GET', '/api/v1/banks/' + bank.id + '/questions?edit=1', undefined, admin)
    ).body.find((q) => q.type === 'single');
  });
  await t.test('共享读取、个人隔离与原文件权限', async () => {
    await request('GET', '/api/v1/banks/' + bank.id + '/questions', undefined, member, 403);
    await request('PUT', '/api/v1/banks/' + bank.id, { shared: [m.id] }, admin);
    const qs = (
      await request('GET', '/api/v1/banks/' + bank.id + '/questions?edit=1', undefined, member)
    ).body;
    assert.equal(qs[0].answer, undefined);
    await request('PUT', '/api/v1/questions/' + q.id, { ...q, stem: '非法修改' }, member, 403);
    await request(
      'PUT',
      '/api/v1/questions/' + q.id + '/personal',
      { note: '仅朋友自己的笔记', reason: '概念混淆' },
      member,
    );
    assert.equal(
      (await request('GET', '/api/v1/questions/' + q.id + '/personal', undefined, admin)).body.note,
      '',
    );
  });
  await t.test('刷题隐藏答案、自动批阅、重复幂等与版本快照', async () => {
    session = (
      await request('POST', '/api/v1/practices', { questionIds: [q.id], count: 1 }, member)
    ).body;
    let p = (await request('GET', '/api/v1/practices/' + session, undefined, member)).body;
    assert.equal(p.questions[0].answer, undefined);
    await request(
      'PUT',
      '/api/v1/practices/' + session + '/draft',
      { questionId: q.id, selected: ['B'], confidence: 'certain', revision: 2 },
      member,
    );
    await request(
      'PUT',
      '/api/v1/practices/' + session + '/draft',
      { questionId: q.id, selected: ['A'], revision: 1 },
      member,
    );
    p = (
      await request(
        'POST',
        '/api/v1/practices/' + session + '/submit',
        { questionId: q.id },
        member,
      )
    ).body;
    assert.equal(p.results[q.id].correct, false);
    const attempts = store.all('attempts', m.id).length;
    await request('POST', '/api/v1/practices/' + session + '/submit', { finish: true }, member);
    assert.equal(store.all('attempts', m.id).length, attempts);
    assert.equal(
      (await request('GET', '/api/v1/reviews', undefined, member)).body[0].wrongActive,
      true,
    );
    await request('PUT', '/api/v1/questions/' + q.id, { ...q, stem: '修改后的题干' }, admin);
    p = (await request('GET', '/api/v1/practices/' + session, undefined, member)).body;
    assert.equal(p.questions[0].stem, q.stem);
    await request('GET', '/api/v1/practices/' + session, undefined, admin, 404);
  });
  await t.test('整组反馈在提交之前隐藏全部答案', async () => {
    const id = (await request('POST', '/api/v1/practices', { count: 2, feedback: 'group' }, member))
      .body;
    await request('POST', '/api/v1/practices/' + id + '/submit', { questionId: q.id }, member, 400);
    const p = (await request('GET', '/api/v1/practices/' + id, undefined, member)).body;
    assert.deepEqual(p.results, {});
    assert.equal(
      p.questions.some((q) => q.answer),
      false,
    );
  });
  await t.test('考试预览、幂等开考、截止前保存、到时自动批阅和迟到拒绝', async () => {
    const config = {
      bankIds: [bank.id],
      mode: 'count',
      types: ['single'],
      counts: { single: 1, multi: 0, judge: 0 },
      finalMinutes: 1,
      mutationId: 'fixed-start-id',
    };
    assert.equal((await request('POST', '/api/v1/exams/preview', config, member)).body.total, 1);
    exam = (await request('POST', '/api/v1/exams', config, member)).body.id;
    assert.equal((await request('POST', '/api/v1/exams', config, member)).body.id, exam);
    let e = (await request('GET', '/api/v1/exams/' + exam, undefined, member)).body;
    assert.equal(e.questions[0].answer, undefined);
    const latest = store.get('questions', q.id);
    await request('PUT', '/api/v1/questions/' + q.id, { ...latest, answer: ['B'] }, admin);
    await request(
      'PUT',
      '/api/v1/exams/' + exam + '/answers',
      { questionId: q.id, selected: ['A'], revision: 1 },
      member,
    );
    now += 60001;
    await request(
      'PUT',
      '/api/v1/exams/' + exam + '/answers',
      { questionId: q.id, selected: ['B'], revision: 2 },
      member,
      409,
    );
    e = (await request('GET', '/api/v1/exams/' + exam, undefined, member)).body;
    assert.equal(e.status, 'submitted');
    assert.equal(e.score, e.maxScore);
    const n = store.all('attempts', m.id).length;
    await request('POST', '/api/v1/exams/' + exam + '/submit', {}, member);
    assert.equal(store.all('attempts', m.id).length, n);
  });
  await t.test('AI自配、加密、密钥不回显、测试和当前用户题目边界', async () => {
    await request(
      'PUT',
      '/api/v1/ai',
      { baseUrl: 'https://api.example.com/v1', model: 'test', apiKey: 'secret-for-test' },
      member,
    );
    const profile = (await request('GET', '/api/v1/ai', undefined, member)).body;
    assert.equal(profile.secret, undefined);
    assert.equal(JSON.stringify(store.get('ai', m.id)).includes('secret-for-test'), false);
    assert.equal((await request('GET', '/api/v1/ai', undefined, admin)).body.configured, false);
    await request('POST', '/api/v1/ai/test', {}, member);
    const a = store.all('attempts', m.id)[0];
    await request('POST', '/api/v1/ai/explain', { attemptId: a.id }, member);
    assert.equal(calls[1].key, 'secret-for-test');
    assert.equal(calls[1].owner, m.id);
    await request(
      'PUT',
      '/api/v1/ai',
      { baseUrl: 'https://api.example.com/v1', model: 'test', apiKey: 'admin-key' },
      admin,
    );
    await request('POST', '/api/v1/ai/explain', { attemptId: a.id }, admin, 403);
    await request('POST', '/api/v1/ai/test', {}, admin);
    assert.equal(calls.at(-1).key, 'admin-key');
    await request(
      'PUT',
      '/api/v1/ai',
      { baseUrl: 'https://api.example.com/v1', model: 'replacement', apiKey: 'replacement-key' },
      admin,
    );
    assert.equal((await request('GET', '/api/v1/ai', undefined, admin)).body.tested, null);
    await request('DELETE', '/api/v1/ai', undefined, admin);
    assert.equal((await request('GET', '/api/v1/ai', undefined, admin)).body.configured, false);
  });
  await t.test('访问撤销后暂停复习，历史考试保留', async () => {
    await request('PUT', '/api/v1/banks/' + bank.id, { shared: [] }, admin);
    const r = (await request('GET', '/api/v1/reviews', undefined, member)).body;
    assert.equal(
      r.every((r) => r.paused),
      true,
    );
    assert.equal((await request('GET', '/api/v1/stats', undefined, member)).body.due, 0);
    await request('GET', '/api/v1/exams/' + exam, undefined, member);
    await request('PUT', '/api/v1/banks/' + bank.id, { shared: [m.id] }, admin);
  });
  await t.test('整站校验备份、恢复登出与数据保留', async () => {
    const id = (await request('POST', '/api/v1/admin/backups', {}, admin)).body.id;
    const b = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/backups/' + id,
      headers: { host: 'localhost', cookie: admin },
    });
    assert.equal(b.statusCode, 200);
    backup = b.rawPayload;
    const z = await JSZip.loadAsync(backup),
      manifest = JSON.parse(await z.file('manifest.json').async('string'));
    assert.equal(z.file('.private/master.key'), null);
    assert.equal(
      hash(await z.file('quiz.sqlite').async('nodebuffer')),
      manifest.files['quiz.sqlite'],
    );
    await request('POST', '/api/v1/banks', { name: '备份之后创建' }, admin);
    const boundary = 'restoreBoundary',
      payload = Buffer.concat([
        Buffer.from(
          '--' +
            boundary +
            '\r\nContent-Disposition: form-data; name="file"; filename="backup.zip"\r\nContent-Type: application/zip\r\n\r\n',
        ),
        backup,
        Buffer.from('\r\n--' + boundary + '--\r\n'),
      ]);
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/restore?confirm=RESTORE',
      headers: {
        host: 'localhost',
        cookie: admin,
        'x-quiz-request': '1',
        'content-type': 'multipart/form-data; boundary=' + boundary,
      },
      payload,
    });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(
      store.all('banks').some((b) => b.name === '备份之后创建'),
      false,
    );
    assert.ok(store.get('exams', exam));
    await request('GET', '/api/v1/banks', undefined, admin, 401);
  });
  await app.close();
  for (const w of service.workers.values()) await w.terminate();
  store.db.close();
});
