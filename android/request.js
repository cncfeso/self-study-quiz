// WebView 74 rejects PUT + keepalive before the request reaches the server.
// Older devices still await the normal PUT before submitting or leaving a quiz.
export function webViewOptions(options, userAgent) {
  if (options?.keepalive && options.method === 'PUT') {
    const version = /\b(?:Chrome|Chromium)\/(\d+)/.exec(userAgent);
    if (version && Number(version[1]) < 83) {
      const { keepalive, ...rest } = options;
      return rest;
    }
  }
  return options;
}

export function fetchForWebView(url, options) {
  return fetch(url, webViewOptions(options, navigator.userAgent));
}
