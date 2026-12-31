// PDF.js stays inside the system WebView. Only the canvas selection leaves
// this module, as a PNG passed through the normal attachment endpoint.
import './pdf-compat.js';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerURL from './pdf.worker.ts?worker&url';
GlobalWorkerOptions.workerSrc = workerURL;

export function attach(node, onCrop) {
  const file = node.dataset.fileId,
    touch = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
  let page = Number(node.dataset.page) || 1,
    pages = 1,
    pdf,
    task,
    closed = false,
    rendered = false;
  let cropping = !touch,
    origin,
    selection;
  const allow = node.hasAttribute('data-crop');
  node.innerHTML =
    '<div class="row"><button type="button">上一页</button><span></span><button type="button">下一页</button><button type="button">框选配图</button></div>' +
    '<p role="status"></p><div class="pdf-canvas"><canvas></canvas><div class="crop-box"></div></div>' +
    '<div class="notice">在原页拖框选择必要配图，避免把题目答案一起截入。 <button type="button">将选区附为本题配图</button></div>';
  const [prev, next, toggle, crop] = node.querySelectorAll('button');
  const box = node.querySelector('.crop-box'),
    canvas = node.querySelector('canvas'),
    wrap = canvas.parentElement;
  const label = node.querySelector('span'),
    status = node.querySelector('[role=status]');
  const visible = (el, ok) => {
    el.style.display = ok ? '' : 'none';
  };
  function sync() {
    prev.disabled = page <= 1;
    next.disabled = page >= pages;
    label.textContent = '第 ' + page + ' / ' + pages + ' 页';
    visible(wrap, rendered);
    visible(toggle, allow && touch);
    toggle.disabled = !rendered && !cropping;
    toggle.textContent = cropping ? '退出框选' : '框选配图';
    toggle.setAttribute('aria-pressed', String(cropping));
    wrap.classList.toggle('cropping', allow && cropping && rendered);
    visible(crop.parentElement, allow && cropping && rendered);
    visible(box, !!selection);
    crop.disabled = !selection || selection.width < 10 || selection.height < 10;
  }
  function reset() {
    selection = origin = null;
    rendered = false;
    status.className = '';
    status.textContent = '正在绘制原页…';
    visible(status, true);
    sync();
  }
  let serial = 0;
  async function draw() {
    const current = ++serial;
    task?.cancel();
    reset();
    try {
      const p = await pdf.getPage(page);
      if (closed || serial !== current) return;
      const base = p.getViewport({ scale: 1 });
      const scale = Math.min(
        1.5,
        Math.sqrt((touch ? 3000000 : 8000000) / (base.width * base.height)),
        4096 / Math.max(base.width, base.height),
      );
      const viewport = p.getViewport({ scale });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.setAttribute('aria-label', '原文第 ' + page + ' 页');
      task = p.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
      await task.promise;
      if (closed || serial !== current) return;
      rendered = true;
      visible(status, false);
      sync();
    } catch (e) {
      if (!closed && serial === current && e.name !== 'RenderingCancelledException') {
        status.className = 'error';
        status.textContent = '第 ' + page + ' 页暂时无法显示。请查看提取文本或下载原文件。';
      }
    }
  }
  reset();
  const loading = getDocument({
    url: '/api/v1/files/' + encodeURIComponent(file) + '/content',
    withCredentials: true,
    cMapUrl: '/pdf-cmaps/',
    isEvalSupported: false,
  });
  loading.promise
    .then((doc) => {
      if (closed) return;
      pdf = doc;
      pages = pdf.numPages;
      page = Math.min(pages, Math.max(page, 1));
      draw();
    })
    .catch(() => {
      if (!closed) {
        status.className = 'error';
        status.textContent = '无法打开 PDF 预览。可展开下方提取文本，或下载原文件对照校对。';
      }
    });
  prev.onclick = () => {
    if (page > 1) {
      page--;
      draw();
    }
  };
  next.onclick = () => {
    if (page < pages) {
      page++;
      draw();
    }
  };
  toggle.onclick = () => {
    cropping = !cropping;
    origin = selection = null;
    sync();
  };
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(r.width, e.clientX - r.left)),
      y: Math.max(0, Math.min(r.height, e.clientY - r.top)),
      w: r.width,
      h: r.height,
    };
  }
  wrap.onpointerdown = (e) => {
    if (!allow || !cropping || !rendered || !e.isPrimary || e.button !== 0) return;
    origin = point(e);
    wrap.setPointerCapture(e.pointerId);
    selection = null;
    sync();
  };
  wrap.onpointermove = (e) => {
    if (!origin || !e.isPrimary) return;
    const p = point(e),
      s = origin;
    if (s.w !== p.w || s.h !== p.h) {
      origin = selection = null;
      sync();
      return;
    }
    selection = {
      x: Math.min(s.x, p.x),
      y: Math.min(s.y, p.y),
      width: Math.abs(s.x - p.x),
      height: Math.abs(s.y - p.y),
      w: p.w,
      h: p.h,
    };
    for (const [key, value, dim] of [
      ['left', 'x', 'w'],
      ['top', 'y', 'h'],
      ['width', 'width', 'w'],
      ['height', 'height', 'h'],
    ]) {
      box.style[key] = (100 * selection[value]) / selection[dim] + '%';
    }
    sync();
  };
  wrap.onpointercancel = () => {
    origin = selection = null;
    sync();
  };
  wrap.onpointerup = () => {
    origin = null;
  };
  crop.onclick = () => {
    if (!selection || !rendered) return;
    const b = selection,
      dx = canvas.width / b.w,
      dy = canvas.height / b.h;
    const target = document.createElement('canvas');
    target.width = Math.max(1, b.width * dx);
    target.height = Math.max(1, b.height * dy);
    target
      .getContext('2d')
      .drawImage(
        canvas,
        b.x * dx,
        b.y * dy,
        b.width * dx,
        b.height * dy,
        0,
        0,
        target.width,
        target.height,
      );
    target.toBlob((blob) => {
      if (blob && !closed) onCrop(new File([blob], '原页裁取.png', { type: 'image/png' }));
    });
  };
  return () => {
    closed = true;
    task?.cancel();
    loading.destroy();
  };
}
