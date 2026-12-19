import test from 'node:test';
import assert from 'node:assert/strict';
import { attempt, day } from '../server/domain.mjs';
import { uid } from '../server/store.mjs';
import { temporaryApp } from './fixtures.mjs';

async function fixture(t) {
  const { store: db, app } = await temporaryApp(t);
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

test('恢复旧库后重建索引，同一题的首次独立作答按账号判定，跳过不占用次数', async (t) => {
  const {
    db,
    req,
    bank,
    user,
    questions: [a, b, c],
  } = await fixture(t);
  const date = day(db.now() - 86400000);
  const legacy = {
    owner: user.id,
    questionId: a.id,
    question: a,
    independent: true,
    answered: true,
    date,
  };
  // Imported attempts may have a questionId but no top-level parent.
  const old = db.put('attempts', legacy);
  db.put('attempts', { ...legacy, questionId: b.id, question: b, answered: false });
  db.put('attempts', { ...legacy, questionId: c.id, question: c, owner: uid() });
  db.put('attempts', { ...legacy, questionId: c.id, question: c, independent: false });
  assert.equal(db.hasIndependentAnswer(user.id, a.id), true);
  db.db.exec(
    'DROP INDEX attempts_independent; DROP INDEX attempts_by_day; DROP INDEX question_catalog',
  );
  db.db.close();
  db.open();
  assert.equal(db.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.get('attempts', old.id), old);
  assert.equal((await req('/banks'))[0].learned, 1);
  assert.equal((await req('/practices/preview', { filter: 'new' })).total, 1);
  assert.equal(attempt(db, user, a, ['A']).first, false);
  assert.equal(attempt(db, user, b, ['A']).first, true);
  assert.equal(attempt(db, user, c, ['A']).first, true);
  assert.equal(db.learnedCounts(user.id).get(bank.id), 3);
  assert.equal((await req('/stats?today=1')).todayDone, 3);
});

test('首页只返回自己的未完成内容，批阅和今日统计不反复读取完整历史', async (t) => {
  const { db, req, user, questions } = await fixture(t);
  const id = await req('/practices', { feedback: 'group', random: false, count: 3 });
  const url = '/practices/' + id;
  for (const q of questions.slice(0, 2)) {
    await req(url + '/draft', { questionId: q.id, selected: ['A'], revision: 1 }, 'PUT');
  }
  const other = uid();
  db.put('practices', { ...db.get('practices', id), id: uid(), owner: other });
  db.put('attempts', {
    owner: other,
    questionId: questions[0].id,
    answered: true,
    date: day(db.now()),
  });
  const all = db.all.bind(db);
  db.all = (kind, ...args) => {
    assert(
      !['practices', 'exams', 'attempts', 'questions'].includes(kind),
      'unexpected history scan: ' + kind,
    );
    return all(kind, ...args);
  };
  assert.deepEqual(
    (await req('/practices?active=1')).map((p) => p.id),
    [id],
  );
  const result = await req(url + '/submit', { finish: true });
  assert.equal(result.status, 'completed');
  await req(url + '/submit', { finish: true });
  assert.deepEqual(await req('/practices?active=1'), []);
  const today = await req('/stats?today=1');
  assert.equal(today.todayDone, 2);
  assert.equal(today.chapters, undefined);
  db.all = all;
  assert.equal(db.all('attempts', user.id).length, 3);
  assert.equal((await req('/practices')).length, 1);
  const stats = await req('/stats');
  for (const key of Object.keys(today)) assert.deepEqual(today[key], stats[key]);
  const tomorrow = db.now() + 86400000;
  db.clock = () => tomorrow;
  assert.equal((await req('/stats?today=1')).todayDone, 0);
});

test('考试到达截止时间才交卷，多次刷新只批阅一次，历史记录可回看', async (t) => {
  const { db, req, user } = await fixture(t);
  const input = { mode: 'count', counts: { single: 2, multi: 0, judge: 0 }, mutationId: uid() };
  const { id } = await req('/exams', input);
  const session = db.get('exams', id);
  db.put('exams', { ...session, owner: uid(), id: uid(), deadline: session.deadline + 120000 });
  const all = db.all.bind(db);
  db.all = (kind, ...args) => {
    assert(!['exams', 'attempts'].includes(kind), 'unexpected history scan: ' + kind);
    return all(kind, ...args);
  };
  db.clock = () => session.deadline - 1;
  assert.equal((await req('/stats?today=1')).activeExam.id, id);
  assert.deepEqual(
    (await req('/exams?active=1')).map((e) => e.id),
    [id],
  );
  db.clock = () => session.deadline;
  assert.equal((await req('/stats?today=1')).activeExam, null);
  assert.deepEqual(await req('/exams?active=1'), []);
  assert.deepEqual(await req('/exams?active=1'), []);
  db.all = all;
  const history = await req('/exams');
  assert.equal(history.length, 1);
  assert.equal(history[0].status, 'submitted');
  assert.equal(history[0].submitted, session.deadline);
  assert.equal(db.all('attempts', user.id).length, 2);
  assert.equal((await req('/stats')).exams, 1);
});

test('多题库预览和实际出题一致，共享撤销后立即失效', async (t) => {
  const { db, req, user, bank, add } = await fixture(t);
  const shared = db.put('banks', {
    id: uid(),
    owner: uid(),
    shared: [user.id],
    archived: false,
    name: '共享',
  });
  const q = add(4, { parent: shared.id, owner: shared.owner });
  const scope = { bankIds: [bank.id, shared.id, shared.id], types: ['single'], random: false };
  const [visible] = (await req('/banks')).filter((b) => b.id === shared.id);
  assert.equal(visible.canEdit, false);
  assert.equal((await req('/practices/preview', scope)).total, 3);
  const id = await req('/practices', scope);
  const qs = (await req('/practices/' + id)).questions;
  assert.equal(qs.length, 3);
  assert.equal(qs.at(-1).id, q.id);
  db.put('banks', { ...shared, shared: [] });
  assert.equal((await req('/practices/preview', scope)).total, 2);
  assert.equal((await req('/practices/preview', { bankIds: [shared.id] })).total, 0);
  assert.equal(
    (await req('/banks')).some((b) => b.id === shared.id),
    false,
  );
});

test('错题本一次读取最近作答，未答和复习记录与单独请求一致', async (t) => {
  const {
    db,
    user,
    req,
    questions: [a, b, c],
  } = await fixture(t);
  const start = db.now();
  let now = start;
  db.clock = () => now++;
  for (let i = 0; i < 12; i++) attempt(db, user, a, ['B']);
  attempt(db, user, b, ['A']);
  attempt(db, user, b, []);
  attempt(db, { id: uid() }, c, []);
  const reviews = await req('/reviews');
  const missed = await req('/unanswered');
  assert.equal(reviews.find((r) => r.parent === a.id).history.length, 10);
  assert.deepEqual(
    missed.map((x) => x.questionId),
    [b.id],
  );
  assert.equal(missed[0].question.answer, undefined);
  const all = db.all.bind(db);
  let reads = 0;
  db.all = (kind, ...args) => {
    if (kind === 'attempts') reads++;
    return all(kind, ...args);
  };
  const overview = await req('/reviews?overview=1');
  assert.equal(reads, 1);
  assert.deepEqual(overview.reviews, reviews);
  assert.deepEqual(overview.unanswered, missed);
  assert.equal(overview.today, day(now));
});

test('统计区分首次、独立复习、重复作答和未答，时长只含练习', async (t) => {
  const {
    db,
    user,
    req,
    questions: [a, b, c],
  } = await fixture(t);
  let now = Date.UTC(2026, 5, 1, 1);
  db.clock = () => now;
  const answer = (q, sel, duration, mode = 'practice') =>
    attempt(db, user, q, sel, 'certain', mode, uid(), { duration });
  answer(a, ['B'], 8);
  answer(a, ['A'], 3);
  answer(b, [], 5);
  answer(c, ['true'], 30, 'exam');
  now += 86400000;
  answer(a, ['A'], 9);
  answer(b, ['A'], 7);
  const all = db.all.bind(db);
  db.all = (kind, ...args) => {
    assert.notEqual(kind, 'attempts');
    return all(kind, ...args);
  };
  const s = await req('/stats');
  assert.deepEqual(s.first, { total: 3, correct: 2 });
  assert.deepEqual(s.review, { total: 1, correct: 1 });
  assert.equal(s.learned, 3);
  assert.equal(s.duration, 32);
  assert.equal(s.days, 2);
  assert.equal(s.todayDone, 2);
  assert.deepEqual(s.chapters, [
    { chapter: '算术', count: 2, attempted: 2, correct: 1 },
    { chapter: '判断', count: 1, attempted: 1, correct: 1 },
  ]);
});

test('模拟考试预览仅按目录统计，给出的时长、题数和分值与开考一致', async (t) => {
  const { db, req } = await fixture(t);
  const input = {
    mode: 'count',
    counts: { single: 2, judge: 1, multi: 0 },
    points: { single: 3, judge: 4 },
    mutationId: uid(),
  };
  const read = db.bankQuestions;
  db.bankQuestions = () => assert.fail('preview should not fetch full questions');
  const preview = await req('/exams/preview', input);
  assert.equal(preview.ok, true);
  assert.equal(preview.total, 3);
  assert.equal(preview.maxScore, 10);
  assert.equal('questions' in preview, false);
  assert.equal((await req('/exams')).length, 0);
  db.bankQuestions = read;
  const { id } = await req('/exams', input);
  const exam = await req('/exams/' + id);
  for (const k of Object.keys(preview)) assert.deepEqual(preview[k], exam[k]);
  assert.equal(exam.questions.length, 3);
  assert.ok(exam.questions.every((q) => !('answer' in q)));
});
