export async function api(url: string, options: any = {}) {
  const response = await fetch('/api/v1' + url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      'X-Quiz-Request': '1',
      ...(options.body instanceof FormData || options.body === undefined
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...options.headers,
    },
    body:
      options.body instanceof FormData
        ? options.body
        : options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
  }).catch((e) => {
    if (e instanceof TypeError) throw new Error('无法连接学习服务，请检查连接后重试。');
    throw e;
  });
  const value = await response.json().catch(() => ({ error: '响应格式不正确' }));
  if (!response.ok) {
    throw Object.assign(new Error(value.error || '操作失败'), { status: response.status });
  }
  return value;
}
