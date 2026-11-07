import { lookup } from 'node:dns/promises';
import https from 'node:https';
import ipaddr from 'ipaddr.js';
import { fail } from './domain.mjs';
export async function callAI(profile, key, messages, { timeout = 60000 } = {}) {
  let url;
  try {
    url = new URL(profile.baseUrl.replace(/\/+$/, '') + '/chat/completions');
  } catch {
    fail('服务地址格式不正确');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search)
    fail('第一版接入地址必须为不带凭证、查询参数的公网HTTPS基础地址');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    fail('无法解析服务域名');
  }
  if (!addresses.length || addresses.some((a) => ipaddr.process(a.address).range() !== 'unicast'))
    fail('不允许请求本机、内网或保留地址；本地模型接入属于后续功能');
  const payload = JSON.stringify({ model: profile.model, messages, stream: false });
  return await new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + key,
          'Content-Length': Buffer.byteLength(payload),
        },
        lookup: (_h, opts, cb) =>
          opts?.all ? cb(null, addresses) : cb(null, addresses[0].address, addresses[0].family),
      },
      (res) => {
        let data = '';
        res.on('data', (part) => {
          data += part;
          if (data.length > 2 * 1024 * 1024) req.destroy(new Error('模型响应过大'));
        });
        res.on('end', () => {
          if (res.statusCode >= 300 && res.statusCode < 400)
            return reject(new Error('服务返回重定向，请直接填写最终服务地址'));
          if (res.statusCode !== 200)
            return reject(new Error(`模型服务返回 ${res.statusCode}，请检查模型、密钥或额度`));
          try {
            const body = JSON.parse(data),
              content = body.choices?.[0]?.message?.content;
            if (typeof content !== 'string') throw new Error();
            resolve({ text: content, usage: body.usage || null });
          } catch {
            reject(new Error('响应不符合兼容聊天接口协议'));
          }
        });
      },
    );
    req.setTimeout(timeout, () => req.destroy(new Error('模型请求超时，请手动重试')));
    req.on('error', (error) =>
      reject(
        new Error(
          error.message.includes('超时') ? error.message : '连接模型服务失败，请检查地址与网络',
        ),
      ),
    );
    req.end(payload);
  });
}
