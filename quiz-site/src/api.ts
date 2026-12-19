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
    if (response.status === 401) window.dispatchEvent(new Event('quiz-session-expired'));
    throw new Error(value.error || '操作失败');
  }
  return value;
}
export const typeName = { single: '单选题', multi: '多选题', judge: '判断题' };
export const formatDate = (time: number) =>
  new Date(time).toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
export const confidenceName = { certain: '确定', uncertain: '不确定', guess: '猜的' };
