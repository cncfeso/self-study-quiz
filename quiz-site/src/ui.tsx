import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BookOpen, AlertCircle, X } from 'lucide-react';
export function useLoad(fn: () => Promise<any>, deps: any[] = []) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState('');
  const f = useRef(fn);
  f.current = fn;
  const reload = useCallback(async () => {
    try {
      const r = await f.current();
      setData(r);
      setError('');
      return r;
    } catch (e) {
      setError((e as Error).message);
    }
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, reload, setData };
}
export function Loading({ error = '', reload }: any) {
  return (
    <div className="card loading">
      {error ? (
        <>
          <AlertCircle />
          <p>{error}</p>
          <button onClick={reload}>重试</button>
        </>
      ) : (
        <>
          <span className="spinner" />
          <p>正在读取学习记录…</p>
        </>
      )}
    </div>
  );
}
export function Empty({ title, children }: any) {
  return (
    <div className="empty">
      <BookOpen size={36} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}
export function PageTitle({ title, subtitle, action }: any) {
  return (
    <div className="page-title">
      <div>
        <p className="eyebrow">自主刷题 / LEARNING WORKSPACE</p>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
export function Modal({ title, children, onClose }: any) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const items = ref.current?.querySelectorAll<HTMLElement>(
          'button,input,textarea,select,a[href]',
        );
        if (!items?.length) return;
        const first = items[0],
          last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          last.focus();
          e.preventDefault();
        } else if (!e.shiftKey && document.activeElement === last) {
          first.focus();
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      prev?.focus();
    };
  }, []);
  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="modal card"
        tabIndex={-1}
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="row between">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
