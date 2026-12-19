import { useState, useEffect, useRef, useCallback } from 'react';
import { BookOpen, AlertCircle, X, ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from './context';
import { api } from './api';
export function Back({ to, children }: any) {
  return (
    <Link className="back" to={to}>
      <ArrowLeft />
      {children}
    </Link>
  );
}
export function useLoad(fn: () => Promise<any>, deps: any[] = []) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState('');
  const last = useRef(0);
  const f = useRef(fn);
  f.current = fn;
  const reload = useCallback(async () => {
    const id = ++last.current;
    try {
      const r = await f.current();
      if (id !== last.current) return;
      setData(r);
      setError('');
      return r;
    } catch (e) {
      if (id === last.current) setError((e as Error).message);
    }
  }, deps);
  useEffect(() => {
    reload();
    return () => {
      last.current++;
    };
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
          <p>正在加载…</p>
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
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
export function Modal({ title, children, onClose, dirty = false }: any) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = () => {
    if (!dirty || confirm('修改尚未保存，确定要放弃吗？')) onClose();
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelectorAll('[role=dialog]')[
          document.querySelectorAll('[role=dialog]').length - 1
        ] !== ref.current
      )
        return;
      if (e.key === 'Escape') close.current();
      if (e.key === 'Tab') {
        const items = ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not([hidden]):not(:disabled),textarea,select:not(:disabled),a[href],summary',
        );
        if (!items?.length) return;
        const first = items[0],
          last = items[items.length - 1];
        if (
          e.shiftKey &&
          (document.activeElement === first || document.activeElement === ref.current)
        ) {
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
      document.body.style.overflow = overflow;
      prev?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && close.current()}>
      <div
        className="modal card"
        tabIndex={-1}
        ref={ref}
        role="dialog"
        data-unsaved={dirty ? true : undefined}
        aria-modal="true"
        aria-label={title}
      >
        <header className="row between">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="关闭" onClick={() => close.current()}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function FeedbackDialog({ id, close }: any) {
  const { notify, run } = useApp(),
    [text, setText] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <Modal title="反馈题目问题" onClose={close}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await run(async () => {
            await api('/questions/' + id + '/feedback', {
              method: 'POST',
              body: { text: text.trim() },
            });
            notify('已发给题库所有者');
            close();
          });
          setBusy(false);
        }}
      >
        <label>
          问题描述
          <textarea
            rows={4}
            required
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="请说明题干、答案或配图的问题"
          />
        </label>
        <div className="row end">
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={!text.trim() || busy}>
            提交反馈
          </button>
        </div>
      </form>
    </Modal>
  );
}
