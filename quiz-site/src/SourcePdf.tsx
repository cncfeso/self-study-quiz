import React, { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerURL from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
GlobalWorkerOptions.workerSrc = workerURL;
export function SourcePdf({
  fileId,
  pageNumber = 1,
  onCrop,
}: {
  fileId: string;
  pageNumber?: number;
  onCrop?: (file: File) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    render = useRef<any>(null),
    start = useRef<any>(null);
  const [page, setPage] = useState(pageNumber),
    [pages, setPages] = useState(1),
    [error, setError] = useState(''),
    [box, setBox] = useState<any>(null),
    [doc, setDoc] = useState<any>(null);
  useEffect(() => {
    setPage(pageNumber);
  }, [pageNumber, fileId]);
  useEffect(() => {
    const loading = getDocument({
      url: '/api/v1/files/' + fileId + '/content',
      withCredentials: true,
    });
    let alive = true;
    loading.promise
      .then((d) => {
        if (alive) {
          setDoc(d);
          setPages(d.numPages);
        }
      })
      .catch((e) => setError(e.message));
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
    (async () => {
      render.current?.cancel();
      const p = await doc.getPage(page);
      if (!alive) return;
      const viewport = p.getViewport({ scale: 1.25 });
      canvas.current.width = viewport.width;
      canvas.current.height = viewport.height;
      const task = p.render({
        canvas: canvas.current,
        canvasContext: canvas.current.getContext('2d'),
        viewport,
      });
      render.current = task;
      try {
        await task.promise;
      } catch (e) {
        if ((e as any).name !== 'RenderingCancelledException') setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
      render.current?.cancel();
    };
  }, [doc, page]);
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
    if (!box || !canvas.current) return;
    const c = canvas.current,
      scale = c.width / box.w;
    const target = document.createElement('canvas');
    target.width = Math.max(1, box.width * scale);
    target.height = Math.max(1, box.height * scale);
    target
      .getContext('2d')!
      .drawImage(
        c,
        box.x * scale,
        box.y * scale,
        box.width * scale,
        box.height * scale,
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
      </div>
      {error && <p className="error">{error}</p>}
      <div
        className="pdf-canvas"
        onPointerDown={(e) => {
          if (!onCrop) return;
          start.current = point(e);
          e.currentTarget.setPointerCapture(e.pointerId);
          setBox(null);
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const p = point(e),
            s = start.current;
          setBox({
            x: Math.min(s.x, p.x),
            y: Math.min(s.y, p.y),
            width: Math.abs(p.x - s.x),
            height: Math.abs(p.y - s.y),
            w: p.w,
            h: p.h,
          });
        }}
        onPointerUp={() => {
          start.current = null;
        }}
      >
        <canvas ref={canvas} />
        {box && (
          <div
            className="crop-box"
            style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
          />
        )}
      </div>
      {onCrop && (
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
