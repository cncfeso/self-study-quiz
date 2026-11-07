import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../src/api.ts';
test('客户端空POST不发送JSON类型，有正文才序列化JSON', async () => {
  const original = globalThis.fetch,
    seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push(options);
    return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
  };
  try {
    await api('/logout', { method: 'POST' });
    assert.equal(seen[0].headers['Content-Type'], undefined);
    assert.equal(seen[0].body, undefined);
    await api('/banks', { method: 'POST', body: { name: '题库' } });
    assert.equal(seen[1].headers['Content-Type'], 'application/json');
    assert.equal(seen[1].body, '{"name":"题库"}');
    const form = new FormData();
    form.append('test', 'value');
    await api('/imports', { method: 'POST', body: form });
    assert.equal(seen[2].headers['Content-Type'], undefined);
    assert.equal(seen[2].body, form);
  } finally {
    globalThis.fetch = original;
  }
});
