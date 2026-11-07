import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, uid } from '../server/store.mjs';
import { createServices, createApp } from '../server/app.mjs';
import { attempt, day } from '../server/domain.mjs';

// All records and credentials below are synthetic and live in a fresh temporary directory.
test('AI解答保存：权限、复习曝光、版本、移除撤销与个人备份', async (t) => {
  let now = Date.parse('2026-10-23T02:00:00Z');
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'quiz-saved-ai-test-'));
  const store = new Store(temporary, () => now);
  const service = createServices(store);
  let aiCalls = 0;
  const app = await createApp(service, {
    aiCall: async () => {
      aiCalls++;
      return { text: '合成测试解答：额定电压应符合规定，不能任意选择。', usage: {} };
    },
  });
  t.after(async () => {
    await app.close();
    for (const worker of service.workers.values()) await worker.terminate();
    store.db.close();
    assert.ok(path.resolve(temporary).startsWith(path.resolve(os.tmpdir()) + path.sep));
    assert.ok(path.basename(temporary).startsWith('quiz-saved-ai-test-'));
    rmSync(temporary, { recursive: true, force: true });
  });
  const request = async (method, url, body, cookie = '', expected = 200) => {
    const response = await app.inject({
      method,
      url,
      headers: { host: 'localhost', 'x-quiz-request': '1', ...(cookie ? { cookie } : {}) },
      ...(body !== undefined ? { payload: body } : {}),
    });
    assert.ok(
      (Array.isArray(expected) ? expected : [expected]).includes(response.statusCode),
      method + ' ' + url + ' returned ' + response.statusCode + ': ' + response.body,
    );
    return {
      body: response.json(),
      cookie: response.cookies?.[0]
        ? response.cookies[0].name + '=' + response.cookies[0].value
        : '',
    };
  };
  const adminResponse = await request('POST', '/api/v1/setup', {
    username: '解析测试管理员',
    password: 'SyntheticAdminPassword-2026',
  });
  const adminCookie = adminResponse.cookie,
    admin = adminResponse.body.user;
  const invite = (await request('POST', '/api/v1/invites', {}, adminCookie)).body;
  const memberResponse = await request('POST', '/api/v1/register', {
    token: invite.id,
    username: '解析测试朋友',
    password: 'SyntheticMemberPassword-2026',
  });
  const memberCookie = memberResponse.cookie,
    member = memberResponse.body.user;
  const bank = store.put('banks', {
    id: uid(),
    owner: admin.id,
    name: '合成测试题库',
    shared: [member.id],
    archived: false,
  });
  const q = store.put('questions', {
    id: uid(),
    owner: admin.id,
    parent: bank.id,
    type: 'single',
    chapter: '安全用电',
    stem: '额定电压应如何选择？',
    options: [
      { id: 'A', text: '符合规定' },
      { id: 'B', text: '任意选择' },
    ],
    answer: ['A'],
    explanation: '人工确认解析',
    status: 'confirmed',
    version: 1,
  });
  const otherQuestion = store.put('questions', { ...q, id: uid(), stem: '第二道独立测试题' });
  const personalId = member.id + ':' + q.id,
    base = '/api/v1/questions/' + q.id + '/ai-explanations';
  const submit = async (cookie, question = q, selected = ['B']) => {
    const sessionId = (
      await request(
        'POST',
        '/api/v1/practices',
        {
          questionIds: [question.id],
          count: 1,
        },
        cookie,
      )
    ).body;
    await request(
      'PUT',
      '/api/v1/practices/' + sessionId + '/draft',
      {
        questionId: question.id,
        selected,
        confidence: 'certain',
        revision: 1,
      },
      cookie,
    );
    const result = (
      await request(
        'POST',
        '/api/v1/practices/' + sessionId + '/submit',
        {
          questionId: question.id,
        },
        cookie,
      )
    ).body;
    return result.results[question.id];
  };
  const result = await submit(memberCookie),
    adminResult = await submit(adminCookie);
  let first, second, explanation;
  const assertMetadata = (metadata, count) => {
    assert.equal(metadata.count, count);
    assert.equal(metadata.items.length, count);
    for (const item of metadata.items) {
      assert.equal(item.text, undefined, '元数据接口不应提前返回AI正文');
      assert.equal(item.sourceAttemptId, undefined);
      assert.equal(typeof item.id, 'string');
      assert.equal(typeof item.savedAt, 'number');
    }
  };

  await t.test('未登录与跨账号请求不能读取或修改他人的解答', async () => {
    await request('GET', base, undefined, '', 401);
    await request('POST', base, { attemptId: result.id, text: '禁止匿名保存' }, '', 401);
    await request(
      'POST',
      base,
      { attemptId: adminResult.id, text: '禁止借用管理员作答' },
      memberCookie,
      403,
    );
    await request(
      'POST',
      '/api/v1/questions/' + otherQuestion.id + '/ai-explanations',
      {
        attemptId: result.id,
        text: '禁止将解答绑定到其他题目',
      },
      memberCookie,
      [400, 403],
    );
    assertMetadata((await request('GET', base, undefined, memberCookie)).body, 0);
    assertMetadata(
      (
        await request(
          'GET',
          '/api/v1/questions/unknown-synthetic-question/ai-explanations',
          undefined,
          memberCookie,
        )
      ).body,
      0,
    );
    assert.equal(store.get('personal', personalId), null);
  });
  await t.test('已问AI后显式保存，保留原有笔记、错题记录和成绩', async () => {
    await request(
      'PUT',
      '/api/v1/questions/' + q.id + '/personal',
      {
        note: '自己的复习笔记',
        reason: '概念混淆',
        favorite: true,
      },
      memberCookie,
    );
    await request(
      'PUT',
      '/api/v1/ai',
      {
        baseUrl: 'https://api.example.com/v1',
        model: 'synthetic-model',
        apiKey: 'synthetic-not-real-key',
      },
      memberCookie,
    );
    const response = (
      await request('POST', '/api/v1/ai/explain', { attemptId: result.id }, memberCookie)
    ).body;
    explanation = response.text;
    const reviewBefore = store.get('reviews', personalId),
      attemptsBefore = store.all('attempts', member.id);
    const saved = (
      await request(
        'POST',
        base,
        {
          attemptId: result.id,
          text: explanation,
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body;
    first = saved.entry;
    assert.equal(first.text, explanation);
    assert.equal(first.sourceAttemptId, result.id);
    assert.equal(first.questionVersion, 1);
    assert.equal(first.model, 'synthetic-model');
    assertMetadata(saved.metadata, 1);
    assert.deepEqual(store.get('reviews', personalId), reviewBefore);
    assert.deepEqual(store.all('attempts', member.id), attemptsBefore);
    const own = store.get('personal', personalId);
    assert.equal(own.note, '自己的复习笔记');
    assert.equal(own.reason, '概念混淆');
    assert.equal(own.favorite, true);
    assert.equal(aiCalls, 1, '保存不得再次请求大模型');
  });
  await t.test('重复点击幂等、多个回答独立保存，普通个人接口仅提供数量', async () => {
    const duplicate = (
      await request(
        'POST',
        base,
        {
          attemptId: result.id,
          text: explanation,
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body;
    assert.equal(duplicate.entry.id, first.id);
    assertMetadata(duplicate.metadata, 1);
    second = (
      await request(
        'POST',
        base,
        {
          attemptId: result.id,
          text: '追问合成解答：可以结合铭牌核对。',
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body.entry;
    assert.notEqual(second.id, first.id);
    const personal = (
      await request('GET', '/api/v1/questions/' + q.id + '/personal', undefined, memberCookie)
    ).body;
    assert.equal(personal.aiExplanations, undefined);
    assert.equal(personal.aiExplanationCount, 2);
    assert.ok(!JSON.stringify(personal).includes(explanation));
    const updated = (
      await request(
        'PUT',
        '/api/v1/questions/' + q.id + '/personal',
        {
          note: '更新后的个人笔记',
          favorite: true,
        },
        memberCookie,
      )
    ).body;
    assert.equal(updated.aiExplanations, undefined);
    assert.equal(store.get('personal', personalId).aiExplanations.length, 2);
    const reviews = (await request('GET', '/api/v1/reviews', undefined, memberCookie)).body;
    const review = reviews.find((r) => r.parent === q.id);
    assert.equal(review.personal.aiExplanations, undefined);
    assert.equal(review.personal.aiExplanationCount, 2);
    assert.ok(!JSON.stringify(reviews).includes(explanation));
    assertMetadata((await request('GET', base, undefined, adminCookie)).body, 0);
    assertMetadata((await request('POST', base + '/reveal', {}, adminCookie)).body, 0);
    await request('DELETE', base + '/' + first.id, undefined, adminCookie, [403, 404]);
    await request('POST', base + '/' + first.id + '/restore', {}, adminCookie, [403, 404]);
    assertMetadata((await request('GET', base, undefined, memberCookie)).body, 2);
  });
  await t.test('只查数量不影响独立作答，主动展开正文会标记当日已看解析', async () => {
    now += 86400000;
    const exposureId = member.id + ':' + q.id + ':' + day(now);
    assert.equal(store.get('exposures', exposureId), null);
    assertMetadata((await request('GET', base, undefined, memberCookie)).body, 2);
    assert.equal(store.get('exposures', exposureId), null);
    const visible = (await request('POST', base + '/reveal', {}, memberCookie)).body;
    assert.equal(visible.items.find((item) => item.id === first.id).text, explanation);
    assert.ok(store.get('exposures', exposureId));
    const afterReveal = await submit(memberCookie, q, ['A']);
    assert.equal(afterReveal.independent, false, '已看保存解析的重复作答不能推进遗忘曲线');
  });
  await t.test('移除、重复移除与撤销仅修改保存解答，刷新后仍可恢复', async () => {
    const reviewBefore = store.get('reviews', personalId),
      attemptsBefore = store.all('attempts', member.id);
    const removed = (await request('DELETE', base + '/' + first.id, undefined, memberCookie)).body;
    assertMetadata(removed, 1);
    assert.equal(removed.lastRemoved.id, first.id);
    assert.equal(typeof removed.lastRemoved.removedAt, 'number');
    assertMetadata(
      (await request('DELETE', base + '/' + first.id, undefined, memberCookie)).body,
      1,
    );
    const refreshed = (await request('GET', base, undefined, memberCookie)).body;
    assert.equal(refreshed.lastRemoved.id, first.id);
    const visible = (await request('POST', base + '/reveal', {}, memberCookie)).body;
    assert.equal(
      visible.items.some((item) => item.id === first.id),
      false,
    );
    assertMetadata(
      (await request('POST', base + '/' + first.id + '/restore', {}, memberCookie)).body,
      2,
    );
    assertMetadata(
      (await request('POST', base + '/' + first.id + '/restore', {}, memberCookie)).body,
      2,
    );
    assert.deepEqual(store.get('reviews', personalId), reviewBefore);
    assert.deepEqual(store.all('attempts', member.id), attemptsBefore);
    const personal = store.get('personal', personalId);
    assert.equal(personal.note, '更新后的个人笔记');
    assert.equal(personal.favorite, true);
    assert.equal(aiCalls, 1);
  });
  await t.test('当前题目变更后保留保存时的题目版本，旧作答不绑定到新版本', async () => {
    store.put('questions', { ...q, stem: '新版本题干', answer: ['B'], version: 2 });
    const visible = (await request('POST', base + '/reveal', {}, memberCookie)).body;
    assert.equal(visible.items.find((item) => item.id === first.id).questionVersion, 1);
    const oldSave = (
      await request(
        'POST',
        base,
        {
          attemptId: result.id,
          text: '针对旧版题目的另一条合成讲解',
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body.entry;
    assert.equal(oldSave.questionVersion, 1);
    const current = await submit(memberCookie, q, ['B']);
    const newSave = (
      await request(
        'POST',
        base,
        {
          attemptId: current.id,
          text: '针对新版题目的合成讲解',
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body.entry;
    assert.equal(newSave.questionVersion, 2);
    assert.equal(store.get('questions', q.id).answer[0], 'B');
  });
  await t.test('整组练习未完成时，不能借用已存在的中间作答保存答案', async () => {
    const groupAttempt = attempt(
      store,
      member,
      otherQuestion,
      ['B'],
      'certain',
      'practice',
      'unfinished-group',
    );
    const group = store.put('practices', {
      id: uid(),
      owner: member.id,
      feedback: 'group',
      status: 'active',
      questions: [otherQuestion],
      results: { [otherQuestion.id]: groupAttempt },
      drafts: {},
    });
    const groupPath = '/api/v1/questions/' + otherQuestion.id + '/ai-explanations';
    await request(
      'POST',
      groupPath,
      {
        attemptId: groupAttempt.id,
        text: '不应在交整组前保存',
      },
      memberCookie,
      403,
    );
    await request('POST', '/api/v1/ai/explain', { attemptId: groupAttempt.id }, memberCookie, 403);
    assert.equal(store.get('personal', member.id + ':' + otherQuestion.id), null);
    store.put('practices', { ...group, status: 'completed' });
    const saved = (
      await request(
        'POST',
        groupPath,
        {
          attemptId: groupAttempt.id,
          text: '交整组后可以保存',
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body;
    assert.equal(saved.entry.text, '交整组后可以保存');
    assert.equal(aiCalls, 1);
  });
  await t.test('题库共享撤销后，个人已有解答和历史版本仍可查看及管理', async () => {
    store.put('banks', { ...bank, shared: [] });
    const visible = (await request('POST', base + '/reveal', {}, memberCookie)).body;
    assert.ok(visible.items.some((item) => item.id === first.id));
    await request('DELETE', base + '/' + second.id, undefined, memberCookie);
    await request('POST', base + '/' + second.id + '/restore', {}, memberCookie);
    store.put('banks', bank);
  });
  await t.test('个人导出恢复保留正文、版本和移除历史，AI密钥不进入导出', async () => {
    await request('DELETE', base + '/' + second.id, undefined, memberCookie);
    const before = store.get('personal', personalId),
      exported = (await request('GET', '/api/v1/export/personal', undefined, memberCookie)).body;
    assert.equal(
      exported.records.personal
        .find((row) => row.id === personalId)
        .aiExplanations.find((entry) => entry.id === first.id).text,
      explanation,
    );
    assert.ok(!JSON.stringify(exported).includes('synthetic-not-real-key'));
    store.del('personal', personalId);
    const boundary = 'savedAiRestoreBoundary';
    const payload = Buffer.from(
      '--' +
        boundary +
        '\r\nContent-Disposition: form-data; name="file"; filename="records.json"\r\nContent-Type: application/json\r\n\r\n' +
        JSON.stringify(exported) +
        '\r\n--' +
        boundary +
        '--\r\n',
    );
    const restored = await app.inject({
      method: 'POST',
      url: '/api/v1/restore/personal',
      headers: {
        host: 'localhost',
        cookie: memberCookie,
        'x-quiz-request': '1',
        'content-type': 'multipart/form-data; boundary=' + boundary,
      },
      payload,
    });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.deepEqual(store.get('personal', personalId), before);
    const metadata = (await request('GET', base, undefined, memberCookie)).body;
    assert.equal(metadata.lastRemoved.id, second.id);
    assert.equal(metadata.items.find((item) => item.id === first.id).questionVersion, 1);
    assert.equal(aiCalls, 1);
  });
  await t.test('HTML片段作为原样解析文字保存，空白解析不产生保存项', async () => {
    const htmlText =
      '<script>globalThis.savedAiInjected = true</script>\n<img src=x onerror=alert(1)>这只是测试文字';
    const saved = (
      await request(
        'POST',
        base,
        {
          attemptId: result.id,
          text: htmlText,
          model: 'synthetic-model',
        },
        memberCookie,
      )
    ).body.entry;
    const visible = (await request('POST', base + '/reveal', {}, memberCookie)).body;
    assert.equal(visible.items.find((entry) => entry.id === saved.id).text, htmlText);
    const count = visible.count;
    await request('POST', base, { attemptId: result.id, text: '  \n\t ' }, memberCookie, 400);
    assertMetadata((await request('GET', base, undefined, memberCookie)).body, count);
    assert.equal(aiCalls, 1);
  });
});
