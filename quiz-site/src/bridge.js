// Host bindings shared by WebView2, WKWebView, Android WebView and LAN clients.
// Rust owns the screens and event transitions. This file owns browser objects.
import morphdom from 'morphdom';
import { api } from './api';
import './style.css';

const root = document.getElementById('root');
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const touch = navigator.maxTouchPoints > 0 || matchMedia('(pointer:coarse)').matches;
const timers = new Map(),
  latest = new Map(),
  files = new Map();
const focusStack = [];
let dispatch,
  epoch = 0,
  dirty = false,
  warning = '',
  composing = false;
let lastActivity = Date.now(),
  sequence = 0,
  pdfView,
  pdfRequest = 0;
const url = () => location.pathname + location.search;
const uuid = () => crypto.randomUUID();
const topDialog = () => Array.from(document.querySelectorAll('[role=dialog]')).pop();
const inform = (value, bad = false) => send({ action: 'toast', value, bad });

function paint(html) {
  const oldDialog = topDialog();
  const oldName = oldDialog?.getAttribute('aria-label');
  const previous = document.activeElement;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = html;
  morphdom(root, wrapper, {
    childrenOnly: true,
    onBeforeElUpdated(old, next) {
      if (old.tagName === 'DETAILS' && !next.hasAttribute('data-controlled')) next.open = old.open;
      if (old.hasAttribute('data-pdf') && old.dataset.pdf === next.dataset.pdf) return false;
      if (old.tagName === 'CANVAS') return false;
      if (old.isEqualNode(next) && !['INPUT', 'SELECT', 'TEXTAREA', 'OPTION'].includes(old.tagName))
        return false;
      return true;
    },
  });
  const dialog = topDialog();
  document.body.style.overflow = dialog ? 'hidden' : '';
  if (dialog && (!oldDialog || oldName !== dialog.getAttribute('aria-label'))) {
    if (!oldDialog) focusStack.push(previous);
    (dialog.querySelector('[autofocus]') || dialog).focus();
  } else if (oldDialog && !dialog) {
    focusStack.pop()?.focus?.({ preventScroll: true });
  }
  const mount = root.querySelector('[data-pdf]');
  const key = mount?.dataset.pdf;
  if (mount !== (pdfView?.node ?? null) || key !== pdfView?.key) {
    pdfView?.destroy?.();
    pdfView = null;
    const token = ++pdfRequest;
    if (mount) {
      pdfView = { key, node: mount };
      import('./pdf-view.js')
        .then(({ attach }) => {
          if (token === pdfRequest && mount.isConnected) {
            pdfView = {
              key,
              node: mount,
              destroy: attach(mount, (file) => selectFile('image', file)),
            };
          }
        })
        .catch(() => {
          if (token === pdfRequest && mount.isConnected)
            mount.textContent = '暂时无法预览原页。可以展开下方的提取文本，或下载原文件对照校对。';
        });
    }
  }
}
function wasmDispatch(wasm, message) {
  const bytes = encoder.encode(message);
  const ptr = wasm.input(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  const output = wasm.dispatch();
  return decoder.decode(new Uint8Array(wasm.memory.buffer, output, wasm.output_size()));
}
function send(event) {
  if (!dispatch) return;
  const message = JSON.stringify({
    ...event,
    now: Date.now(),
    perf: performance.now(),
    touch,
    offset: new Date().getTimezoneOffset(),
    uuid: uuid(),
    hidden: document.hidden,
    active: Date.now() - lastActivity < 60000,
    from: history.state?.from || '',
  });
  const result = JSON.parse(dispatch(message));
  if (epoch !== result.epoch) {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    latest.clear();
    files.clear();
    epoch = result.epoch;
  }
  dirty = result.dirty;
  warning = result.warning || '';
  if (warning) document.body.dataset.closeWarning = warning;
  else delete document.body.dataset.closeWarning;
  if (typeof result.html === 'string') paint(result.html);
  for (const cmd of result.effects) effect(cmd);
}
function schedule(id, ms, fn) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms),
  );
}
function effect(cmd) {
  const page = epoch;
  const respond = (payload) => {
    if (page === epoch) send({ action: cmd.tag, meta: cmd.meta, ...payload });
  };
  switch (cmd.op) {
    case 'page':
      document.title = cmd.title;
      window.scrollTo(0, 0);
      break;
    case 'nav':
      navigate(cmd.url, cmd.replace, cmd.from);
      break;
    case 'back':
      history.back();
      break;
    case 'timer':
      schedule('timer:' + cmd.tag, cmd.ms, () => respond({}));
      break;
    case 'cancel':
      latest.delete(cmd.latest);
      clearTimeout(timers.get('fetch:' + cmd.latest));
      break;
    case 'fetch':
    case 'load': {
      const key = cmd.latest || (cmd.op === 'load' ? 'page-data' : null);
      const token = ++sequence;
      if (key) latest.set(key, token);
      const current = () => page === epoch && (!key || latest.get(key) === token);
      const request = async () => {
        if (!current()) return;
        const done = { completed: true, background: !!cmd.background };
        try {
          let data;
          if (cmd.op === 'load') {
            const pairs = await Promise.all(
              Object.entries(cmd.paths).map(async ([k, p]) => [k, await api(p)]),
            );
            data = Object.fromEntries(pairs);
          } else {
            const options = { method: cmd.method };
            if (cmd.keepalive) options.keepalive = true;
            if (cmd.file) {
              const input = files.get(cmd.file);
              if (!input) throw Error('请重新选择文件');
              options.body = new FormData();
              options.body.append('file', input);
            } else if (Object.hasOwn(cmd, 'body')) options.body = cmd.body;
            data = await api(cmd.path, options);
          }
          if (current()) respond({ ...done, data });
        } catch (err) {
          if (current())
            respond({ ...done, error: err.message || '操作失败', status: err.status || 0 });
        }
      };
      if (cmd.delay) schedule('fetch:' + key, cmd.delay, request);
      else void request();
      break;
    }
    case 'storage':
      try {
        const store = cmd.session ? sessionStorage : localStorage;
        if (cmd.read) {
          let saved = null;
          try {
            saved = JSON.parse(store.getItem(cmd.key) || 'null');
          } catch {}
          const index = Number(store.getItem(cmd.key + ':index')) || 0;
          const question =
            sessionStorage.getItem('quiz-question:' + (history.state?.key || 'default')) || '';
          sessionStorage.removeItem('quiz-question:' + (history.state?.key || 'default'));
          respond({ data: { saved, index, question } });
        } else if (cmd.remove) store.removeItem(cmd.key);
        else if (cmd.remember)
          sessionStorage.setItem(
            'quiz-question:' + (history.state?.key || 'default'),
            cmd.remember,
          );
        else store.setItem(cmd.key, JSON.stringify(cmd.value));
      } catch {
        if (cmd.read) respond({ data: {} });
        else if (!cmd.remove) inform('本机缓存不可用，请保持连接', true);
      }
      break;
    case 'clock': {
      const clock = root.querySelector('[data-clock]');
      if (clock) {
        clock.textContent = cmd.value;
        clock.parentElement.classList.toggle('danger', cmd.danger);
      }
      break;
    }
    case 'reset-editor': {
      const panel = root.querySelector('.edit-panel');
      if (panel) panel.scrollTop = 0;
      break;
    }
    case 'scroll':
      requestAnimationFrame(() => {
        if (page !== epoch) return;
        if (cmd.selector)
          document.querySelector(cmd.selector)?.scrollIntoView({ block: cmd.block || 'nearest' });
        else window.scrollTo(0, 0);
      });
      break;
    case 'copy':
      Promise.resolve()
        .then(() => navigator.clipboard.writeText(cmd.value))
        .then(
          () => inform(cmd.message || '已复制'),
          () => inform('无法自动复制，请手动复制。', true),
        );
      break;
    case 'focus':
      requestAnimationFrame(() =>
        document.querySelector(cmd.selector)?.focus({ preventScroll: true }),
      );
      break;
    case 'confirm':
      if (window.confirm(cmd.message)) respond({ value: cmd.value });
      else if (cmd.cancel) send({ action: cmd.cancel });
      break;
    case 'reload':
      location.reload();
      break;
  }
}
function discard() {
  return !dirty || confirm('修改尚未保存，确定要放弃吗？');
}
function enter() {
  send({ action: 'enter', url: url() });
}
function navigate(path, replace = false, from = '') {
  if (!path.startsWith('/') || path.startsWith('//')) return;
  const idx = (history.state?.idx || 0) + (replace ? 0 : 1);
  history[replace ? 'replaceState' : 'pushState']({ key: uuid(), from, idx }, '', path);
  enter();
}
function selectFile(key, file) {
  if (!file) return;
  files.set(key, file);
  send({ action: 'file', key, name: file.name, size: file.size, mime: file.type });
}
function bind(node) {
  if (!node.dataset.bind) return;
  const value = node.type === 'checkbox' ? node.checked : node.value;
  send({
    action: 'input',
    key: node.dataset.bind,
    value,
    typed: true,
    index: node.dataset.index,
    id: node.dataset.id,
  });
}
function clickAction(node) {
  const d = node.dataset;
  if (node.disabled || (d.confirm && !confirm(d.confirm))) return;
  if (d.do === 'close' && !discard()) return;
  send({ action: d.do, key: d.key || '', value: d.val || '', id: d.id || '', index: d.index });
}
function wire() {
  root.addEventListener('click', (event) => {
    const target = event.target;
    if (target.matches('[data-overlay]')) {
      if (discard()) send({ action: 'close' });
      return;
    }
    const pick = target.closest('[data-pick]');
    if (pick) {
      event.preventDefault();
      root.querySelector('[data-file="' + pick.dataset.pick + '"]')?.click();
      return;
    }
    const button = target.closest('[data-do]');
    if (button) {
      if (button.tagName !== 'INPUT') event.preventDefault();
      clickAction(button);
      return;
    }
    const link = target.closest('a[href]');
    if (
      !link ||
      link.origin !== location.origin ||
      link.pathname.startsWith('/api/') ||
      link.target === '_blank' ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    if (discard() && (dirty || !warning || confirm(warning)))
      navigate(
        link.pathname + link.search,
        link.hasAttribute('data-replace'),
        link.hasAttribute('data-from') ? url() : '',
      );
  });
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    if (!form.dataset.submit) return;
    const fields = {};
    for (const field of form.querySelectorAll('[data-bind]'))
      fields[field.dataset.bind] = field.type === 'checkbox' ? field.checked : field.value;
    send({ action: form.dataset.submit, fields });
  });
  root.addEventListener('change', (e) => {
    const node = e.target,
      d = node.dataset;
    if (d.file) {
      const file = node.files?.[0];
      node.value = '';
      selectFile(d.file, file);
      return;
    }
    if (d.change && d.guard && !discard()) {
      node.value = d.guard;
      return;
    }
    if (d.change) {
      send({
        action: d.change,
        value: node.value,
        checked: node.checked,
        id: d.id,
        index: d.index,
      });
      return;
    }
    if (node.tagName === 'SELECT' || ['radio', 'checkbox'].includes(node.type)) bind(node);
  });
  root.addEventListener('compositionstart', () => {
    composing = true;
  });
  root.addEventListener('compositionend', (e) => {
    composing = false;
    bind(e.target);
  });
  root.addEventListener('input', (e) => {
    const n = e.target;
    if (
      !composing &&
      !e.isComposing &&
      n.tagName !== 'SELECT' &&
      !['checkbox', 'radio', 'file'].includes(n.type)
    )
      bind(n);
  });
  root.addEventListener('focusin', (e) => {
    if (e.target.matches('[data-select]')) e.target.select();
  });
  for (const event of ['dragover', 'dragleave', 'drop'])
    root.addEventListener(event, (e) => {
      const drop = e.target.closest('.drop-area');
      if (!drop) return;
      e.preventDefault();
      drop.classList.toggle('drag', e.type === 'dragover');
      if (e.type === 'drop') selectFile('document', e.dataTransfer.files[0]);
    });
  const activity = () => {
    lastActivity = Date.now();
    if (root.querySelector('.toast')) send({ action: 'clear-toast' });
  };
  window.addEventListener('pointerdown', activity);
  window.addEventListener('keydown', (e) => {
    activity();
    const dialog = topDialog();
    if (dialog) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (discard()) send({ action: 'close' });
      } else if (e.key === 'Tab') {
        const nodes = dialog.querySelectorAll(
          'button:not(:disabled),input:not([hidden]):not(:disabled),textarea,select:not(:disabled),a[href],summary',
        );
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          last?.focus();
          e.preventDefault();
        } else if (!e.shiftKey && document.activeElement === last) {
          first?.focus();
          e.preventDefault();
        }
      }
      return;
    }
    if (
      composing ||
      e.isComposing ||
      e.repeat ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.target.closest?.('input,textarea,select,[contenteditable=true],.ai-panel,details')
    )
      return;
    if (root.querySelector('.focus-header')) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        send({ action: 'step', value: e.key === 'ArrowRight' ? '1' : '-1' });
      } else if (/^[a-t1-9]$/i.test(e.key)) {
        const i = /[1-9]/.test(e.key) ? Number(e.key) - 1 : e.key.toUpperCase().charCodeAt(0) - 65;
        const option = root.querySelectorAll('.answer-option')[i];
        if (option && !option.disabled) {
          e.preventDefault();
          option.click();
        }
      }
    }
  });
  let reversing = false;
  window.addEventListener('popstate', () => {
    if (reversing) {
      reversing = false;
      return;
    }
    if (!discard() || (!dirty && warning && !confirm(warning))) {
      reversing = true;
      history.go(1);
      return;
    }
    enter();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) send({ action: 'visible' });
  });
  window.addEventListener('beforeunload', (e) => {
    if (dirty || warning.includes('尚未保存')) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
async function boot() {
  // Chrome 69 cannot instantiate WebAssembly under a strict script policy.
  // Our Android WebView calls the same Rust crate in libquiz.so through JNI.
  if (typeof globalThis.QuizRenderer?.render === 'function') {
    dispatch = (message) => globalThis.QuizRenderer.render(message);
  } else {
    const res = await fetch('/quiz.wasm', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw Error('无法载入应用');
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    dispatch = (message) => wasmDispatch(instance.exports, message);
  }
  wire();
  if (!history.state?.key) history.replaceState({ key: uuid(), idx: 0 }, '', url());
  enter();
}
boot().catch((error) => {
  console.error('WebView initialization:', error);
  root.textContent = '学习界面载入失败，请重新打开应用，并检查系统 WebView 是否可用。';
});
