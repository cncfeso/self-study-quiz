import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { runtime, form } from './fixtures.mjs';

async function word() {
  const z = new JSZip();
  z.file(
    'word/document.xml',
    '<w:document xmlns:w="w" xmlns:r="r" xmlns:a="a"><w:body><w:p><w:r><w:t>1. 有插图。（√）</w:t><a:blip r:embed="img1"/></w:r></w:p><w:p><w:r><w:t>2. 另一题。（×）</w:t></w:r></w:p></w:body></w:document>',
  );
  z.file(
    'word/_rels/document.xml.rels',
    '<Relationships><Relationship Id="img1" Target="media/one.png"/></Relationships>',
  );
  z.file('word/media/one.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return z.generateAsync({ type: 'nodebuffer' });
}
async function published(app) {
  const { api } = app;
  const buf = await word();
  const job = await app.document('练习.docx', buf);
  assert.equal(job.status, 'review');
  assert.equal(job.candidates.length, 2);
  assert.equal((await api('/imports', 'POST', form('练习.docx', buf))).duplicate, true);
  const ids = job.candidates.map((q) => q.id);
  const path = '/imports/' + job.id;
  await api(path + '/confirm-clean', 'POST', { ids, ack: true });
  assert.equal((await api(path + '/publish', 'POST', { ids })).count, 2);
  assert.equal((await api(path + '/publish', 'POST', { ids })).count, 0);
  return job;
}
test('本机令牌、请求来源和更新请求头', async (t) => {
  const app = await runtime(t);
  for (const p of ['/', '/quiz.wasm', '/api/v1/me', '/icons.svg']) {
    assert.equal((await fetch(app.address + p)).status, 403);
    const response = await app.fetch(p);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal((await fetch(app.address + '/api/health')).status, 200);
  assert.equal(
    (
      await app.fetch('/api/v1/invites', {
        method: 'POST',
        headers: { origin: 'https://other.invalid' },
      })
    ).status,
    403,
  );
  assert.equal(
    (await app.fetch('/api/v1/invites', { method: 'POST', headers: { 'x-quiz-request': '' } }))
      .status,
    403,
  );
  const home = await app.fetch('/banks');
  assert.equal(home.headers.get('cache-control'), 'no-store');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  await home.text();
  assert.match(home.headers.get('content-security-policy'), /script-src 'self' 'wasm-unsafe-eval'/);
  const wasm = await app.fetch('/quiz.wasm');
  assert.match(wasm.headers.get('content-type'), /wasm/);
  await wasm.arrayBuffer();
});
test('独立题库 ZIP 重新分配题目和图片，整站 ZIP 可迁到另一设备', async (t) => {
  const a = await runtime(t),
    b = await runtime(t);
  const job = await published(a);
  const bank = await a.api('/banks/' + job.parent + '/export');
  const old = (await a.api('/banks/' + job.parent + '/questions?edit=1')).find(
    (q) => q.media.length,
  );
  const copy = await b.api('/banks/restore', 'POST', form('bank.zip', bank));
  const qs = await b.api('/banks/' + copy.id + '/questions?edit=1');
  const q = qs.find((x) => x.media.length);
  assert.notEqual(q.id, old.id);
  assert.notEqual(q.parent, old.parent);
  assert.notEqual(q.media[0].fileId, old.media[0].fileId);
  assert.deepEqual(q.answer, old.answer);
  assert.deepEqual(copy.shared, []);
  assert.equal((await b.api('/files/' + q.media[0].fileId + '/media/' + q.media[0].id)).length, 8);
  const created = await a.api('/admin/backups', 'POST');
  const archive = await a.api('/admin/backups/' + created.id);
  const z = await JSZip.loadAsync(archive);
  const manifest = JSON.parse(await z.file('manifest.json').async('string'));
  assert.equal(manifest.secretIncluded, false);
  assert.equal(
    Object.keys(z.files).some((name) => name.includes('.private') || name.includes('master.key')),
    false,
  );
  const broken = await JSZip.loadAsync(archive);
  broken.file('manifest.json', 'bad');
  await b.api(
    '/admin/restore?confirm=RESTORE',
    'POST',
    form('bad.zip', await broken.generateAsync({ type: 'nodebuffer' })),
    400,
  );
  assert.equal((await b.api('/banks'))[0].id, copy.id);
  await b.api('/admin/restore?confirm=RESTORE', 'POST', form('site.zip', archive));
  assert.equal((await b.api('/banks'))[0].id, job.parent);
  assert.equal((await b.api('/admin/backups')).length, 0);
});
test('候选题暂存、跳过、恢复、拆分、重新上传和分批入库', async (t) => {
  const app = await runtime(t),
    { api } = app;
  const job = await app.document('练习.docx', await word());
  const [a, b] = job.candidates;
  const query = () => api('/imports').then((rows) => rows.find((x) => x.id === job.id));
  const prefix = '/imports/' + job.id;
  const img = await api(
    prefix + '/media',
    'POST',
    form('test.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  );
  let row = await api('/candidates/' + a.id, 'PUT', {
    ...a,
    stem: '改写第一题。',
    media: [{ id: img.id, fileId: img.fileId }],
  });
  assert.equal(row.reviewed, false);
  assert.equal((await query()).pending, 2);
  row = await api('/candidates/' + a.id, 'PUT', { ...row, skipped: true });
  assert.equal((await query()).skipped, 1);
  row = await api('/candidates/' + a.id, 'PUT', { ...row, skipped: false, reviewed: true });
  const split = await api('/candidates/' + b.id + '/duplicate', 'POST');
  assert.notEqual(split.id, b.id);
  assert.ok(split.order > b.order);
  assert.equal((await query()).ready, 1);
  await api(prefix + '/publish', 'POST', { ids: [a.id] });
  assert.equal((await query()).published, 1);
  assert.equal((await query()).pending, 2);
  await api('/candidates/' + a.id, 'PUT', row, 400);
});
test('个人学习记录可合并，重复合并不会覆盖已有笔记或导入外部私有配图', async (t) => {
  const a = await runtime(t);
  const { api } = a;
  const job = await published(a);
  const item = (await api('/banks/' + job.parent + '/questions?edit=1')).find(
    (q) => q.media.length,
  );
  await api('/questions/' + item.id + '/personal', 'PUT', { note: '示例笔记', favorite: true });
  const p = await api('/practices', 'POST', { questionIds: [item.id], count: 1 });
  await api('/practices/' + p + '/draft', 'PUT', {
    questionId: item.id,
    selected: ['false'],
    revision: 1,
  });
  const result = await api('/practices/' + p + '/submit', 'POST', { finish: true });
  const attempt = result.results[item.id];
  await api('/questions/' + item.id + '/ai-explanations', 'POST', {
    attemptId: attempt.id,
    text: '示例解析',
    model: 'fixture',
  });
  const bytes = await api('/export/personal');
  const data = JSON.parse(bytes);
  assert.equal(data.format, 'quiz-personal-v1');
  assert.equal(data.records.personal[0].aiExplanations[0].text, '示例解析');
  const invite = await api('/invites', 'POST');
  const member = await api('/register', 'POST', {
    token: invite.id,
    username: '测试同学',
    password: 'fixture password',
  });
  assert.equal(member.user.role, 'member');
  assert.equal((await api('/imports')).length, 0);
  const first = await api('/restore/personal', 'POST', form('my.json', bytes));
  assert.ok(first.count > 0);
  assert.equal((await api('/restore/personal', 'POST', form('my.json', bytes))).count, 0);
  const history = (await api('/practices'))[0];
  const detail = await api('/practices/' + history.id);
  assert.equal(detail.questions[0].media.length, 0);
  assert.equal(detail.questions[0].mediaMissing, true);
  assert.equal(detail.results[item.id].owner, member.user.id);
  await api('/files/' + item.media[0].fileId + '/media/' + item.media[0].id, 'GET', undefined, 403);
  await api('/files/' + item.media[0].fileId + '/content', 'GET', undefined, 403);
  await api('/banks/' + job.parent + '/export', 'GET', undefined, 403);
  const review = (await api('/reviews'))[0];
  assert.equal(review.paused, true);
  assert.equal(review.personal.note, '示例笔记');
});
