import test from 'node:test';
import assert from 'node:assert/strict';
import { temporaryApp } from './fixtures.mjs';
import { day, addDays } from '../server/domain.mjs';
import { createApp } from '../server/app.mjs';

const nativeKey = 'a'.repeat(64);
const invoke = (app, path, payload, method = payload ? 'POST' : 'GET', key = nativeKey) =>
  app.inject({
    url: '/api/v1' + path,
    method,
    payload,
    headers: { host: '127.0.0.1', 'x-quiz-request': '1', cookie: 'quiz_device=' + key },
  });

test('安装版在新数据目录免配置启动，其他本机窗口和局域网不会获得管理员身份', async (t) => {
  const { app, service, store } = await temporaryApp(t, { nativeKey });
  const owner = (await invoke(app, '/me')).json().user;
  assert.equal(owner.role, 'admin');
  assert.equal(owner.localOnly, true);
  assert.equal(owner.username, '本机用户');
  assert.equal(store.all('users').length, 1);
  assert.equal((await invoke(app, '/me', undefined, 'GET', 'other')).statusCode, 403);
  assert.equal((await app.inject('/api/v1/me')).statusCode, 403);
  const network = await createApp(service);
  t.after(() => network.close());
  assert.equal((await invoke(network, '/me')).json().user, null);
  assert.equal((await invoke(network, '/admin/users')).statusCode, 401);
  assert.equal(
    (await invoke(network, '/login', { username: owner.username, password: '' })).statusCode,
    401,
  );
  const reopened = await createApp(service, { nativeKey: 'other' });
  t.after(() => reopened.close());
  assert.equal((await invoke(reopened, '/me', undefined, 'GET', 'other')).json().user.id, owner.id);
  assert.equal((await invoke(reopened, '/me')).statusCode, 403);
  assert.equal(store.all('users').length, 1);
});

test('设置密码后停止自动登录，升级旧库也不会增设或跳过账号', async (t) => {
  const { app, service, store } = await temporaryApp(t, { nativeKey });
  const login = { username: '本机用户', password: 'ExampleForTest2026' };
  assert.equal((await invoke(app, '/me', { password: 'short' }, 'PUT')).statusCode, 400);
  assert.equal(
    (await invoke(app, '/me', { password: login.password }, 'PUT')).json().passwordChanged,
    true,
  );
  assert.equal((await invoke(app, '/me')).json().user, null);
  assert.equal((await invoke(app, '/login', login)).statusCode, 200);
  const reopened = await createApp(service, { nativeKey });
  t.after(() => reopened.close());
  assert.equal((await invoke(reopened, '/me')).json().user, null);
  assert.equal(store.all('users').length, 1);
});

test('旧版已有密码的账号在安装版首次启动后保持原权限', async (t) => {
  const { app, service, store } = await temporaryApp(t);
  const login = { username: '旧账户', password: 'ExampleOnly1987' };
  const old = (await invoke(app, '/setup', login)).json().user;
  const desktop = await createApp(service, { nativeKey });
  t.after(() => desktop.close());
  assert.equal((await invoke(desktop, '/me')).json().user, null);
  assert.equal(store.all('users').length, 1);
  assert.equal((await invoke(desktop, '/login', login)).json().user.id, old.id);
});

test('换服务商时禁止复用原密钥，保存后不回显，测试连接使用选中的服务', async (t) => {
  const calls = [];
  const { app } = await temporaryApp(t, {
    nativeKey,
    aiCall: async (p, key) => {
      calls.push([p.baseUrl, p.model, key]);
      return { text: '收到' };
    },
  });
  const profile = {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    apiKey: ' EXAMPLE-ONLY ',
  };
  assert.equal((await invoke(app, '/ai', profile, 'PUT')).statusCode, 200);
  assert.equal(calls.length, 0);
  assert.ok(!(await invoke(app, '/ai')).body.includes('EXAMPLE-ONLY'));
  const alt = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini', apiKey: '' };
  assert.equal((await invoke(app, '/ai', alt, 'PUT')).statusCode, 400);
  assert.equal((await invoke(app, '/ai/test', undefined, 'POST')).statusCode, 200);
  assert.deepEqual(calls, [[profile.baseUrl, profile.model, 'EXAMPLE-ONLY']]);
  assert.equal(
    (await invoke(app, '/ai', { ...alt, apiKey: 'EXAMPLE-TWO' }, 'PUT')).statusCode,
    200,
  );
  assert.equal((await invoke(app, '/ai/test', undefined, 'POST')).statusCode, 200);
  assert.deepEqual(calls.at(-1), [alt.baseUrl, alt.model, 'EXAMPLE-TWO']);
});

test('只为最近的未交卷考试安排计时，完成后无需轮询', async (t) => {
  const { store } = await temporaryApp(t);
  assert.equal(store.nextDeadline(), undefined);
  store.put('exams', { id: 'a', status: 'submitted', deadline: 1 });
  store.put('exams', { id: 'b', status: 'active', deadline: 30 });
  store.put('exams', { id: 'c', status: 'active', deadline: 20 });
  assert.equal(store.nextDeadline(), 20);
  store.del('exams', 'c');
  assert.equal(store.nextDeadline(), 30);
  store.del('exams', 'b');
  assert.equal(store.nextDeadline(), undefined);
});

test('移动端与桌面按相同 UTC+8 日期归档，跨年和闰日复习日期有效', () => {
  assert.equal(day(Date.parse('2026-12-31T15:59:59Z')), '2026-12-31');
  assert.equal(day(Date.parse('2026-12-31T16:00:00Z')), '2027-01-01');
  assert.equal(addDays(day(Date.parse('2028-02-28T04:00:00Z')), 1), '2028-02-29');
});
