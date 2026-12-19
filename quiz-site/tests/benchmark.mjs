// Opt-in performance check. Only the API handler runs during each timed sample.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store, uid } from '../server/store.mjs';
import { createApp, createServices } from '../server/app.mjs';

const results = {};
async function timed(name, fn, runs = 1) {
  const start = performance.now();
  for (let i = 0; i < runs; i++) await fn();
  (results[name] ??= []).push((performance.now() - start) / runs);
}

async function run() {
  const base = realpathSync(tmpdir());
  const folder = mkdtempSync(path.join(base, 'quiz-bench-'));
  const now = Date.UTC(2026, 6, 15, 4);
  const store = new Store(folder, () => now);
  const service = createServices(store);
  const app = await createApp(service);
  let cookie = '';
  async function request(url, payload) {
    const res = await app.inject({
      url: '/api/v1' + url,
      method: payload ? 'POST' : 'GET',
      payload,
      headers: { host: 'localhost', cookie, 'x-quiz-request': '1' },
    });
    if (res.statusCode !== 200) throw Error(url + ' ' + res.body.slice(0, 150));
    if (res.cookies[0]) cookie = res.cookies[0].name + '=' + res.cookies[0].value;
    return res.json();
  }
  try {
    const { user } = await request('/setup', { username: '性能校验', password: uid() });
    const owner = user.id;
    const banks = Array.from({ length: 10 }, (_, i) => ({
      id: 'bank-' + i,
      name: '测试题库 ' + i,
      owner,
      archived: false,
      shared: [],
    }));
    const questions = Array.from({ length: 3000 }, (_, i) => ({
      id: 'q-' + i,
      owner,
      parent: banks[Math.floor(i / 300)].id,
      order: i,
      chapter: '第' + Math.floor(i / 30) + '章',
      stem: '第 ' + (i + 1) + ' 题，请选择正确的选项。',
      status: 'confirmed',
      type: 'single',
      options: ['A', 'B', 'C', 'D'].map((id) => ({ id, text: '选项 ' + id })),
      answer: ['A'],
      explanation: '测试解析',
      version: 1,
    }));
    store.tx(() => {
      for (const bank of banks) store.put('banks', bank);
      for (const q of questions) store.put('questions', q);
      for (let i = 0; i < 5000; i++) {
        const q = questions[300 + (i % 2500)];
        store.put('attempts', {
          id: owner + ':past-' + i,
          owner,
          parent: q.id,
          question: q,
          questionId: q.id,
          selected: ['A'],
          correct: true,
          answered: true,
          independent: true,
          first: i < 2500,
          mode: 'practice',
          duration: 10,
          created: now - 172800000 + i,
          date: i < 2500 ? '2026-07-13' : '2026-07-14',
        });
      }
      for (let i = 0; i < 60; i++) {
        const paper = questions.slice(i * 50, i * 50 + 50);
        store.put('exams', {
          id: 'paper-' + i,
          owner,
          status: 'submitted',
          name: '历史考试',
          start: now - 7200000,
          deadline: now - 3600000,
          submitted: now - 3600000,
          total: 50,
          questions: paper,
          answers: {},
          results: paper.map((q) => ({
            question: q,
            questionId: q.id,
            correct: true,
            answered: true,
            selected: ['A'],
          })),
        });
      }
    });
    const scope = { bankIds: [banks[0].id], random: false };
    await request('/practices/preview', scope);
    await timed(
      'preview',
      async () => assert.equal((await request('/practices/preview', scope)).total, 300),
      3,
    );
    await timed('stats', async () => assert.equal((await request('/stats')).learned, 2500), 2);
    await timed('deadlineCheck', () => service.expire(), 10);
    const id = await request('/practices', { ...scope, count: 300, feedback: 'group' });
    const practice = store.get('practices', id);
    for (const q of practice.questions)
      practice.drafts[q.id] = { selected: ['A'], confidence: 'certain', revision: 1 };
    store.put('practices', practice);
    await timed('grade300', async () => {
      const result = await request('/practices/' + id + '/submit', { finish: true });
      assert.equal(result.status, 'completed');
      assert.equal(Object.values(result.results).filter((r) => r.correct && r.first).length, 300);
    });
  } finally {
    await app.close();
    store.db.close();
    if (
      path.dirname(realpathSync(folder)) === base &&
      path.basename(folder).startsWith('quiz-bench-')
    )
      rmSync(folder, { recursive: true, force: true });
  }
}
for (let i = 0; i < 5; i++) await run();
console.log(
  '3,000 questions / 5,000 past attempts / 60 submitted exams. Milliseconds, median of five runs.',
);
for (const [name, samples] of Object.entries(results)) {
  const median = [...samples].sort((a, b) => a - b)[2];
  console.log(name, median.toFixed(3), samples.map((n) => n.toFixed(3)).join(' '));
}
