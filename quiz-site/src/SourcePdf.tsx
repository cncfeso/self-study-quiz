import React, { useEffect, useRef, useState } from 'react';
import './pdf-compat.js';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerURL from './pdf.worker.ts?worker&url';
GlobalWorkerOptions.workerSrc = workerURL;
export function SourcePdf({
  fileId,
  pageNumber = 1,
  questionId,
  onCrop,
}: {
  fileId: string;
  pageNumber?: number;
  questionId: string;
  onCrop?: (file: File) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    render = useRef<any>(null),
    start = useRef<any>(null);
  const touch = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
  const [cropping, setCropping] = useState(!touch);
  const [page, setPage] = useState(pageNumber),
    [pages, setPages] = useState(1),
    [rendered, setRendered] = useState(0),
    [error, setError] = useState(''),
    [box, setBox] = useState<any>(null),
    [doc, setDoc] = useState<any>(null);
  useEffect(() => {
    setPage(pageNumber);
    setBox(null);
    start.current = null;
  }, [pageNumber, fileId, questionId]);
  useEffect(() => {
    setDoc(null);
    setError('');
    setRendered(0);
    setPages(1);
    const loading = getDocument({
      url: '/api/v1/files/' + fileId + '/content',
      withCredentials: true,
      cMapUrl: '/pdf-cmaps/',
    });
    let alive = true;
    loading.promise
      .then((d) => {
        if (alive) {
          setDoc(d);
          setPages(d.numPages);
        }
      })
      .catch(() => {
        if (alive) setError('无法打开 PDF 预览。可展开下方提取文本，或下载原文件对照校对。');
      });
    return () => {
      alive = false;
      render.current?.cancel();
      loading.destroy();
    };
  }, [fileId]);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let alive = true;
    setBox(null);
    start.current = null;
    setError('');
    setRendered(0);
    (async () => {
      render.current?.cancel();
      const p = await doc.getPage(page);
      if (!alive) return;
      const base = p.getViewport({ scale: 1 });
      // Bound canvas memory even for unusually large page boxes.
      const maxPixels = touch ? 3_000_000 : 8_000_000;
      const scale = Math.min(
        1.5,
        Math.sqrt(maxPixels / (base.width * base.height)),
        4096 / Math.max(base.width, base.height),
      );
      const viewport = p.getViewport({ scale });
      canvas.current.width = viewport.width;
      canvas.current.height = viewport.height;
      const task = p.render({
        canvas: canvas.current,
        canvasContext: canvas.current.getContext('2d'),
        viewport,
      });
      render.current = task;
      await task.promise;
      if (alive) setRendered(page);
    })().catch((e) => {
      if (alive && e.name !== 'RenderingCancelledException')
        setError('第 ' + page + ' 页暂时无法显示。请查看提取文本或下载原文件。');
    });
    return () => {
      alive = false;
      render.current?.cancel();
    };
  }, [doc, page, touch]);
  const ready = rendered === page && !error;
  function point(e: React.PointerEvent) {
    const r = canvas.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(r.width, e.clientX - r.left)),
      y: Math.max(0, Math.min(r.height, e.clientY - r.top)),
      w: r.width,
      h: r.height,
    };
  }
  function crop() {
    if (!box || !ready || !canvas.current) return;
    const c = canvas.current,
      scaleX = c.width / box.w,
      scaleY = c.height / box.h;
    const target = document.createElement('canvas');
    target.width = Math.max(1, box.width * scaleX);
    target.height = Math.max(1, box.height * scaleY);
    target
      .getContext('2d')!
      .drawImage(
        c,
        box.x * scaleX,
        box.y * scaleY,
        box.width * scaleX,
        box.height * scaleY,
        0,
        0,
        target.width,
        target.height,
      );
    target.toBlob((blob) => {
      if (blob) onCrop?.(new File([blob], '原页裁取.png', { type: 'image/png' }));
    });
  }
  return (
    <div className="pdf-view">
      <div className="row">
        <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
          上一页
        </button>
        <span>
          第 {page} / {pages} 页
        </span>
        <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
          下一页
        </button>
        {onCrop && touch && (
          <button
            disabled={!ready && !cropping}
            aria-pressed={cropping}
            onClick={() => {
              setCropping(!cropping);
              start.current = null;
              setBox(null);
            }}
          >
            {cropping ? '退出框选' : '框选配图'}
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="status">
          {error}
        </p>
      )}
      {!ready && !error && <p role="status">正在绘制原页…</p>}
      <div
        className={'pdf-canvas' + (onCrop && cropping && ready ? ' cropping' : '')}
        style={ready ? undefined : { display: 'none' }}
        onPointerDown={(e) => {
          if (!onCrop || !cropping || !ready || !e.isPrimary || e.button !== 0) return;
          start.current = point(e);
          e.currentTarget.setPointerCapture(e.pointerId);
          setBox(null);
        }}
        onPointerMove={(e) => {
          if (!start.current || !e.isPrimary) return;
          const p = point(e),
            s = start.current;
          if (s.w !== p.w || s.h !== p.h) {
            start.current = null;
            setBox(null);
            return;
          }
          setBox({
            x: Math.min(s.x, p.x),
            y: Math.min(s.y, p.y),
            width: Math.abs(p.x - s.x),
            height: Math.abs(p.y - s.y),
            w: p.w,
            h: p.h,
          });
        }}
        onPointerCancel={() => {
          start.current = null;
          setBox(null);
        }}
        onPointerUp={() => {
          start.current = null;
        }}
      >
        <canvas ref={canvas} aria-label={'原文第 ' + page + ' 页'} />
        {box && (
          <div
            className="crop-box"
            style={{
              left: (100 * box.x) / box.w + '%',
              top: (100 * box.y) / box.h + '%',
              width: (100 * box.width) / box.w + '%',
              height: (100 * box.height) / box.h + '%',
            }}
          />
        )}
      </div>
      {onCrop && cropping && ready && (
        <div className="notice">
          在原页拖框选择必要配图，避免把题目答案一起截入。
          <button disabled={!box || box.width < 10 || box.height < 10} onClick={crop}>
            将选区附为本题配图
          </button>
        </div>
      )}
    </div>
  );
}
