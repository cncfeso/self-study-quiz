import { useEffect, useRef, useState } from 'react';
import { BookmarkCheck, ChevronDown, ChevronUp, RotateCcw, Trash2 } from 'lucide-react';
import { api, formatDate } from './api';
import { useApp } from './context';

export const savedAIAnswersEvent = 'quiz-ai-explanations-changed';

export function notifySavedAIAnswers(questionId: string, metadata: any) {
  window.dispatchEvent(new CustomEvent(savedAIAnswersEvent, { detail: { questionId, metadata } }));
}

export function useSavedAIMetadata(questionId: string, initialCount?: number, deferLoad = false) {
  const [metadata, setMetadata] = useState<any>(
    initialCount === undefined ? null : { count: initialCount, lastRemoved: null },
  );
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setMetadata(initialCount === undefined ? null : { count: initialCount, lastRemoved: null });
    setError('');
    if (initialCount === undefined && !deferLoad)
      api('/questions/' + encodeURIComponent(questionId) + '/ai-explanations')
        .then((value) => active && setMetadata(value))
        .catch((e) => active && setError(e.message));
    const changed = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.questionId === questionId && detail.metadata) {
        setMetadata(detail.metadata);
        setError('');
      }
    };
    window.addEventListener(savedAIAnswersEvent, changed);
    return () => {
      active = false;
      window.removeEventListener(savedAIAnswersEvent, changed);
    };
  }, [questionId]);
  return { metadata, setMetadata, error };
}

export function SavedAIAnswers({
  questionId,
  questionVersion,
  autoShow = false,
  initialCount,
  hasRemoved = false,
}: {
  questionId: string;
  questionVersion?: number;
  autoShow?: boolean;
  initialCount?: number;
  hasRemoved?: boolean;
}) {
  const { run, notify } = useApp();
  const { metadata, setMetadata } = useSavedAIMetadata(questionId, initialCount, autoShow);
  const [open, setOpen] = useState(autoShow);
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const busyRef = useRef(false);
  const loadedSignature = useRef('');
  const signature = metadata?.items
    ? metadata.items
        .map((item) => item.id)
        .sort()
        .join('|')
    : 'unknown';
  const base = '/questions/' + encodeURIComponent(questionId) + '/ai-explanations';

  useEffect(() => {
    setOpen(autoShow);
    setItems(null);
    setError('');
    loadedSignature.current = '';
  }, [questionId, autoShow]);

  useEffect(() => {
    if (!open || (items !== null && loadedSignature.current === signature)) return;
    let active = true;
    setLoading(true);
    setError('');
    api(base + '/reveal', { method: 'POST' })
      .then((value) => {
        if (!active) return;
        loadedSignature.current = value.items
          .map((item) => item.id)
          .sort()
          .join('|');
        setItems(value.items);
        setMetadata(value);
      })
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [questionId, open, signature, retry]);

  async function mutate(action: () => Promise<any>, message: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await run(async () => {
        const value = await action();
        notifySavedAIAnswers(questionId, value);
        notify(message);
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function restoreLatest() {
    await mutate(async () => {
      const current = metadata?.lastRemoved?.id ? metadata : await api(base);
      if (!current.lastRemoved?.id) throw new Error('暂无可恢复的 AI 解答');
      return api(base + '/' + encodeURIComponent(current.lastRemoved.id) + '/restore', {
        method: 'POST',
      });
    }, '已恢复到本题的 AI 解答');
  }

  if (
    !error &&
    !(metadata?.count ?? initialCount) &&
    !metadata?.lastRemoved &&
    !(hasRemoved && !metadata?.items)
  )
    return null;
  return (
    <section className="saved-ai-answers" aria-label="本题已保存的AI解答">
      <div className="saved-ai-toolbar">
        <button
          className="text saved-ai-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <BookmarkCheck size={17} />
          <span>已保存的 AI 解答（{metadata?.count ?? initialCount ?? 0}）</span>
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        {(metadata?.lastRemoved || (hasRemoved && !metadata?.items)) && (
          <button className="text small" disabled={busy} onClick={restoreLatest}>
            <RotateCcw size={14} />
            撤销最近移除
          </button>
        )}
      </div>
      {!open && (
        <p className="saved-ai-hint small muted">
          作答前展开会记为已看答案，今天再做这道题不会推进复习。
        </p>
      )}
      {open && (
        <div className="saved-ai-content">
          <p className="small muted">只有你能看到这些解答。</p>
          {loading && (
            <p className="small muted" role="status">
              正在读取已保存的解答…
            </p>
          )}
          {error && (
            <div className="notice" role="alert">
              {error}
              <button className="text" onClick={() => setRetry((value) => value + 1)}>
                重试读取
              </button>
            </div>
          )}
          {!loading && !error && items?.length === 0 && (
            <p className="saved-ai-empty small muted">
              还没有保存解答。向 AI 提问后，点击回复下方的“保存到本题错题本”。
            </p>
          )}
          {items?.map((item) => (
            <article className="saved-ai-entry" key={item.id}>
              <div className="saved-ai-entry-header">
                <div className="small muted">
                  <span>{formatDate(item.savedAt || item.created)}</span>
                  {item.model && <span> · {item.model}</span>}
                </div>
                <button
                  className="text small"
                  disabled={busy || loading}
                  onClick={() =>
                    mutate(
                      () => api(base + '/' + encodeURIComponent(item.id), { method: 'DELETE' }),
                      '解答已移除，可撤销最近一次移除',
                    )
                  }
                >
                  <Trash2 size={14} />
                  移除
                </button>
              </div>
              {item.questionVersion !== undefined &&
                questionVersion !== undefined &&
                item.questionVersion !== questionVersion && (
                  <p className="notice small saved-ai-version">
                    此解答对应题目第 {item.questionVersion} 版；当前展示第 {questionVersion}{' '}
                    版，请核对题意与答案。
                  </p>
                )}
              <div className="saved-ai-answer-text">{item.text}</div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
