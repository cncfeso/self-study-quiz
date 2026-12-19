import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store, uid } from '../server/store.mjs';
import { createServices, createApp } from '../server/app.mjs';

async function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'quiz-flow-'));
  const db = new Store(dir);
  const app = await createApp(createServices(db));
  t.after(async () => {
    await app.close();
    db.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let cookie = '';
  async function req(url, payload, method = payload ? 'POST' : 'GET') {
    const r = await app.inject({
      url: '/api/v1' + url,
      method,
      headers: { host: 'localhost', 'x-quiz-request': '1', cookie },
      payload,
    });
    assert.equal(r.statusCode, 200, r.body);
    if (r.cookies[0]) cookie = r.cookies[0].name + '=' + r.cookies[0].value;
    return r.json();
  }
  const { user } = await req('/setup', { username: '测试用户', password: 'DisposableTest2' });
  const bank = await req('/banks', { name: '课堂练习' });
  const add = (n, extra = {}) =>
    db.put('questions', {
      owner: user.id,
      id: uid(),
      parent: bank.id,
      order: n,
      chapter: '算术',
      type: 'single',
      stem: '练习 ' + n,
      options: [
        { id: 'A', text: '甲' },
        { id: 'B', text: '乙' },
      ],
      answer: ['A'],
      explanation: '解析',
      status: 'confirmed',
      version: 1,
      ...extra,
    });
  const questions = [
    add(1),
    add(2),
    add(3, { type: 'judge', answer: ['true'], options: [], chapter: '判断' }),
  ];
  return { req, db, user, bank, add, questions };
}
test('练习预览与选题一致，不提供答案，不生成记录，忽略停用、归档和无权限题目', async (t) => {
  const { req, db, bank, add } = await fixture(t);
  add(4, { status: 'disabled', chapter: '已停用' });
  const other = db.put('banks', { owner: uid(), id: uid(), shared: [], archived: false });
  add(5, { parent: other.id });
  const archived = await req('/banks', { name: '往期' });
  add(6, { parent: archived.id });
  await req('/banks/' + archived.id, { archived: true }, 'PUT');
  const preview = await req('/practices/preview', {});
  assert.deepEqual(preview, { total: 3, counts: { single: 2, multi: 0, judge: 1 } });
  assert.equal((await req('/practices')).length, 0);
  assert.equal(
    (await req('/banks')).find((x) => x.id === bank.id).activeChapters.includes('已停用'),
    false,
  );
  const scope = { chapters: ['判断'], types: ['judge'] };
  assert.equal((await req('/practices/preview', scope)).total, 1);
  const id = await req('/practices', { ...scope, count: 20 });
  assert.equal((await req('/practices/' + id)).questions.length, 1);
});
test('整组作答跨端可续练，标记持久化，迟到的保存不覆盖新草稿', async (t) => {
  const { req, questions, bank } = await fixture(t);
  const id = await req('/practices', { feedback: 'group', random: false, count: 2 });
  const url = '/practices/' + id;
  const draft = { questionId: questions[0].id, selected: ['A'], marked: true, revision: 22 };
  await req(url + '/draft', draft, 'PUT');
  await req(url + '/draft', { ...draft, selected: ['B'], marked: false, revision: 20 }, 'PUT');
  const active = await req(url),
    [summary] = await req('/practices');
  assert.equal(summary.answered, 1);
  assert.equal(summary.done, 0);
  assert.equal(summary.correct, 0);
  assert.deepEqual(summary.bankIds, [bank.id]);
  assert.deepEqual(active.results, {});
  assert.equal(active.questions[0].answer, undefined);
  assert.equal(active.drafts[draft.questionId].marked, true);
  assert.deepEqual(active.drafts[draft.questionId].selected, ['A']);
  await req(url + '/submit', { finish: true });
  const [done] = await req('/practices');
  assert.equal(done.answered, 1);
  assert.equal(done.done, 2);
  assert.equal(done.correct, 1);
  assert.equal(done.status, 'completed');
  assert.equal((await req('/unanswered')).length, 1);
});
test('答错后归档和取消归档可逆，已批阅的选项不被重试修改', async (t) => {
  const { req, questions } = await fixture(t),
    questionId = questions[0].id;
  const id = await req('/practices', { feedback: 'each', random: false });
  const url = '/practices/' + id;
  await req(url + '/draft', { questionId, selected: ['B'], revision: 1 }, 'PUT');
  await req(url + '/submit', { questionId });
  await req(url + '/draft', { questionId, selected: ['A'], revision: 2 }, 'PUT');
  assert.deepEqual((await req(url)).drafts[questionId].selected, ['B']);
  const wrong = async () => (await req('/practices/preview', { filter: 'wrong' })).total;
  assert.equal(await wrong(), 1);
  await req('/reviews/' + questionId, { archived: true }, 'PUT');
  assert.equal(await wrong(), 0);
  await req('/reviews/' + questionId, { archived: false }, 'PUT');
  assert.equal(await wrong(), 1);
});
test('导入列表区分待核对、已确认、已跳过和已入库，状态按账号隔离', async (t) => {
  const { req, db, user, bank, questions } = await fixture(t);
  const job = db.put('jobs', {
    id: uid(),
    owner: user.id,
    parent: bank.id,
    status: 'review',
    count: 4,
  });
  for (const extra of [
    {},
    { reviewed: true },
    { reviewed: true, published: questions[0].id },
    { skipped: true },
    { owner: 'else' },
  ]) {
    db.put('candidates', { id: uid(), owner: user.id, parent: job.id, ...extra });
  }
  assert.deepEqual((await req('/imports'))[0], {
    ...job,
    pending: 1,
    ready: 1,
    published: 1,
    skipped: 1,
  });
});
test('考试进行中准确显示已答数和标记题，预览和记录不泄露答案', async (t) => {
  const { req } = await fixture(t);
  const input = { mode: 'count', counts: { single: 2, multi: 0, judge: 0 }, mutationId: uid() };
  assert.equal((await req('/exams/preview', input)).questions, undefined);
  const { id } = await req('/exams', input),
    url = '/exams/' + id;
  const { activeExam } = await req('/stats');
  assert.equal(activeExam.id, id);
  assert.deepEqual(Object.keys(activeExam).sort(), ['deadline', 'id', 'name']);
  const [a, b] = (await req(url)).questions;
  await req(url + '/answers', { questionId: a.id, selected: ['B'], revision: 1 }, 'PUT');
  await req(url + '/answers', { questionId: b.id, selected: [], marked: true, revision: 1 }, 'PUT');
  const [summary] = await req('/exams');
  assert.equal(summary.answered, 1);
  assert.equal(summary.total, 2);
  assert.equal(summary.questions, undefined);
  assert.equal((await req(url)).answers[b.id].marked, true);
});

test('题库章节沿用文档顺序，编辑题目或停用某章不改变其他章节的位置', async (t) => {
  const { req, db, add, questions } = await fixture(t);
  add(6, { chapter: '第四章', status: 'disabled' });
  add(5, { chapter: '第三章' });
  db.put('questions', { ...questions[2], stem: '修改后的判断题' });
  add(0, { chapter: '导言' });
  const [bank] = await req('/banks');
  assert.deepEqual(bank.chapters, ['导言', '算术', '判断', '第三章', '第四章']);
  assert.deepEqual(bank.activeChapters, ['导言', '算术', '判断', '第三章']);
  assert.equal(bank.questionCount, 5);
});
