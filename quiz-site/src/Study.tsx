import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Bookmark,
  NotebookPen,
  Flag,
  Send,
  Check,
  X,
  LayoutGrid,
  MessageSquare,
  ChevronDown,
} from 'lucide-react';
import { api, typeName, confidenceName } from './api';
import { useApp } from './context';
import { useLoad, Loading, Modal, FeedbackDialog, Back } from './ui';
import { SavedAIAnswers, notifySavedAIAnswers, useSavedAIMetadata } from './SavedAIAnswers';

function QMedia({ q }: any) {
  return (
    <div className="question-media">
      {q.mediaMissing && (
        <p className="notice">部分历史配图未随记录迁移，或当前账号无访问权，请回查自己的原题库。</p>
      )}
      {q.media?.map((m) => (
        <img
          key={m.fileId + m.id}
          src={'/api/v1/files/' + m.fileId + '/media/' + m.id}
          alt="题目配图"
        />
      ))}
    </div>
  );
}
function Options({ q, selected, onChange, disabled, result }: any) {
  const options =
    q.type === 'judge'
      ? [
          { id: 'true', text: '正确' },
          { id: 'false', text: '错误' },
        ]
      : q.options;
  return (
    <div className="answer-options" role="group" aria-label="题目选项">
      {options.map((o, i) => (
        <button
          key={o.id}
          disabled={disabled}
          aria-pressed={selected.includes(o.id)}
          onClick={() =>
            onChange(
              q.type === 'multi'
                ? selected.includes(o.id)
                  ? selected.filter((x) => x !== o.id)
                  : [...selected, o.id]
                : [o.id],
            )
          }
          className={
            'answer-option ' +
            (selected.includes(o.id) ? 'selected ' : '') +
            (result
              ? q.answer.includes(o.id)
                ? 'correct '
                : selected.includes(o.id)
                  ? 'incorrect '
                  : ''
              : '')
          }
        >
          <span className="option-letter">{String.fromCharCode(65 + i)}</span>
          <span>{o.text}</span>
          {result && q.answer.includes(o.id) && <CheckCircle2 size={20} />}
          {result && !q.answer.includes(o.id) && selected.includes(o.id) && <X />}
        </button>
      ))}
    </div>
  );
}
function answerText(q, ids) {
  if (!ids?.length) return '未作答';
  return ids
    .map((id) =>
      q.type === 'judge'
        ? id === 'true'
          ? 'A（正确）'
          : 'B（错误）'
        : String.fromCharCode(65 + q.options.findIndex((o) => o.id === id)),
    )
    .join('、');
}
function ExamReport({ p, exam }) {
  const results = exam ? p.results : Object.values(p.results),
    unanswered = results.filter((r) => !r.answered).length;
  const seconds = exam
    ? Math.max(0, Math.round((p.submitted - p.start) / 1000))
    : results.reduce((sum, r) => sum + (r.duration || 0), 0);
  return (
    <details className="card report-detail">
      <summary>
        本次学习报告 · 未答 {unanswered} 题 · 用时 {Math.floor(seconds / 60)} 分 {seconds % 60} 秒
      </summary>
      {exam && (
        <p>
          按总分60%参考及格线：{p.score / p.maxScore >= 0.6 ? '达到参考线' : '继续巩固'}
          {p.networkLate ? ' · 本次由主机到时结算，使用截止前保存的答案' : ''}
        </p>
      )}
      <div className="report-table">
        <div>
          <strong>题型 / 章节</strong>
          <strong>正确 / 题数</strong>
          <strong>未答</strong>
        </div>
        {[...Object.keys(typeName), ...new Set<string>(p.questions.map((q) => q.chapter))].map(
          (key) => {
            const list = results.filter(
              (r) => r.question.type === key || r.question.chapter === key,
            );
            return (
              list.length > 0 && (
                <div key={key}>
                  <span>{typeName[key] || key}</span>
                  <span>
                    {list.filter((r) => r.correct).length} / {list.length}
                  </span>
                  <span>{list.filter((r) => !r.answered).length}</span>
                </div>
              )
            );
          },
        )}
      </div>
      <p className="small muted">未答计零分，可在错题本的「未答」中补练。</p>
    </details>
  );
}
export function NoteModal({ q, onClose }: any) {
  const { run, notify } = useApp(),
    { data, error, reload } = useLoad(() => api('/questions/' + q.id + '/personal'));
  const [value, setValue] = useState<any>(null),
    [saving, setSaving] = useState(false);
  const changed =
    !!value && ['note', 'reason', 'favorite'].some((k) => (value[k] || '') !== (data?.[k] || ''));
  useEffect(() => {
    if (data) setValue(data);
  }, [data]);
  return (
    <Modal
      title="我的笔记与错因"
      dirty={changed}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      {!value ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          <label>
            错因
            <select
              value={value.reason || ''}
              onChange={(e) => setValue({ ...value, reason: e.target.value })}
            >
              <option value="">尚未标记</option>
              {['知识点不熟', '概念混淆', '审题疏忽', '计算出错', '原题存疑', '其他'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            学习笔记
            <textarea
              rows={5}
              value={value.note || ''}
              onChange={(e) => setValue({ ...value, note: e.target.value })}
            />
          </label>
          <label className="check-line">
            <input
              type="checkbox"
              checked={!!value.favorite}
              onChange={(e) => setValue({ ...value, favorite: e.target.checked })}
            />
            收藏这道题
          </label>
          <button
            className="primary"
            disabled={saving || !changed}
            onClick={async () => {
              setSaving(true);
              await run(async () => {
                await api('/questions/' + q.id + '/personal', { method: 'PUT', body: value });
                notify('笔记已保存');
                onClose();
              });
              setSaving(false);
            }}
          >
            {saving ? '保存中…' : '保存笔记'}
          </button>
        </>
      )}
    </Modal>
  );
}
function AIExplain({ attemptId, questionId }: any) {
  const location = useLocation();
  function rememberQuestion() {
    try {
      sessionStorage.setItem('quiz-question:' + location.key, questionId);
    } catch {}
  }
  const { run, notify } = useApp();
  const { metadata } = useSavedAIMetadata(questionId);
  const { data: profile, error, reload } = useLoad(() => api('/ai'));
  const [history, setHistory] = useState<any[]>([]),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState<string | null>(null);
  const savingRef = useRef(false);
  const currentAttempt = useRef(attemptId);
  currentAttempt.current = attemptId;
  useEffect(() => {
    setHistory([]);
    setMessage('');
  }, [attemptId]);
  async function ask(e?: any) {
    e?.preventDefault();
    setBusy(true);
    await run(async () => {
      const text = message.trim() || '请解释这道题，并说明易错点。';
      const r = await api('/ai/explain', {
        method: 'POST',
        body: {
          attemptId,
          message: text,
          history: history.map(({ role, content }) => ({ role, content })),
        },
      });
      if (currentAttempt.current !== attemptId) return;
      setHistory((h) => [
        ...h,
        { role: 'user', content: text },
        { role: 'assistant', content: r.text, id: crypto.randomUUID(), model: r.model },
      ]);
      setMessage('');
    });
    setBusy(false);
  }
  async function saveReply(reply) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(reply.id);

    const base = '/questions/' + encodeURIComponent(questionId) + '/ai-explanations';
    try {
      await run(async () => {
        const value = await api(base, {
          method: 'POST',
          body: { attemptId, text: reply.content, model: reply.model },
        });
        setHistory((list) =>
          list.map((item) => (item.id === reply.id ? { ...item, savedId: value.entry.id } : item)),
        );
        notifySavedAIAnswers(questionId, value.metadata);
        notify('已保存到本题，下次可以直接查看');
      });
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  }
  if (!profile) return <Loading error={error} reload={reload} />;
  if (!profile.configured)
    return (
      <p className="small muted">
        使用自己的 AI 服务获取解答。
        <Link to="/settings/ai" state={{ backToQuestion: true }} onClick={rememberQuestion}>
          配置 AI 服务
        </Link>
      </p>
    );
  return (
    <section className="ai-panel">
      <div className="row between">
        <h3>AI 讲解</h3>
        <Link
          to="/settings/ai"
          className="text"
          state={{ backToQuestion: true }}
          onClick={rememberQuestion}
        >
          服务设置
        </Link>
      </div>
      <p className="muted small">
        发送本题文字、选项、作答与本框对话，暂不发送配图。回答供学习参考，评分依据仍是已确认答案。
      </p>
      {history.map((m, i) => (
        <div className={'chat-message ' + m.role} key={i}>
          <strong>{m.role === 'user' ? '我' : 'AI'}</strong>
          <p>{m.content}</p>
          {m.role === 'assistant' && (
            <div className="saved-ai-chat-actions">
              {m.savedId && metadata?.items?.some((item) => item.id === m.savedId) ? (
                <span className="small muted">
                  <Check /> 已保存
                </span>
              ) : (
                <button className="small" disabled={saving !== null} onClick={() => saveReply(m)}>
                  <Bookmark />
                  {saving === m.id ? '正在保存…' : '保存解答'}
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      <form className="row" onSubmit={ask}>
        <input
          aria-label="向AI提问"
          placeholder="这道题为什么选这个答案？"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={3000}
        />
        <button disabled={busy}>
          {busy ? '思考中…' : history.length ? '追问' : '讲解本题'}
          <Send size={15} />
        </button>
      </form>
    </section>
  );
}
export function Study({ exam }: any) {
  const nav = useNavigate(),
    location = useLocation();
  const [loadedAI, setLoadedAI] = useState('');
  const [feedback, setFeedback] = useState(false),
    [confirmAll, askSubmit] = useState(false),
    [showAI, setAI] = useState(false),
    [leaving, setLeaving] = useState(false);
  const { id } = useParams(),
    { user, run, notify } = useApp(),
    kind = exam ? 'exams' : 'practices',
    url = '/' + kind + '/' + id;
  const { data: p, error, reload, setData } = useLoad(() => api(url), [id, exam]);
  const [index, setIndex] = useState(0),
    [drafts, setDrafts] = useState<any>({}),
    [busy, setBusy] = useState(false),
    [saveState, setSaveState] = useState('已保存'),
    [card, setCard] = useState(false),
    [note, setNote] = useState(false),
    [remaining, setRemaining] = useState(0);
  const pending = useRef(new Map<string, Promise<any>>()),
    clock = useRef<any>(null),
    initialized = useRef(''),
    autoSubmitting = useRef(false),
    spent = useRef<any>({}),
    lastActivity = useRef(Date.now()),
    draftRef = useRef<any>({}),
    failed = useRef(new Set<string>());
  draftRef.current = drafts;
  const storageKey = 'quiz-drafts:' + user.id + ':' + kind + ':' + id;
  const finished = exam ? p?.status === 'submitted' : p?.status === 'completed';
  useEffect(() => {
    if (!p) return;
    if (exam) {
      clock.current = { server: p.serverTime, perf: performance.now() };
      setRemaining(Math.max(0, Math.ceil((p.deadline - p.serverTime) / 1000)));
    }
    if (initialized.current !== storageKey) {
      initialized.current = storageKey;
      const remote = exam ? p.answers : p.drafts;
      let cache: any = {};
      try {
        cache = JSON.parse(localStorage.getItem(storageKey) || '{}');
      } catch {}
      const merged = { ...remote };
      for (const [qid, d] of Object.entries(cache) as any)
        if (
          p.questions.some((q) => q.id === qid) &&
          (!remote[qid] || d.revision > remote[qid].revision) &&
          (exam || !p.results[qid]) &&
          !finished
        )
          merged[qid] = d;
      setDrafts(merged);
      for (const [qid, d] of Object.entries(merged) as any)
        if (!finished && d.revision > (remote[qid]?.revision || 0)) saveDraft(qid, d);
      let savedIndex = 0;
      try {
        savedIndex = Number(localStorage.getItem(storageKey + ':index')) || 0;
      } catch {}
      const next = p.questions.findIndex((q) =>
        exam || p.feedback === 'group' ? !merged[q.id]?.selected?.length : !p.results[q.id],
      );
      const fallback =
        Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < p.questions.length
          ? savedIndex
          : 0;
      let returnId = '';
      try {
        const key = 'quiz-question:' + location.key;
        returnId = sessionStorage.getItem(key) || '';
        sessionStorage.removeItem(key);
      } catch {}
      const returnIndex = p.questions.findIndex((question) => question.id === returnId);
      if (returnIndex >= 0) {
        setIndex(returnIndex);
        setLoadedAI(returnId);
        setAI(true);
        requestAnimationFrame(() =>
          document.querySelector('.explain-tools')?.scrollIntoView({ block: 'center' }),
        );
      } else
        setIndex(
          !finished &&
            next >= 0 &&
            (exam || p.feedback === 'group'
              ? merged[p.questions[fallback].id]?.selected?.length
              : p.results[p.questions[fallback].id])
            ? next
            : fallback,
        );
    }
    if (finished) {
      try {
        localStorage.removeItem(storageKey);
      } catch {}
      askSubmit(false);
      setLeaving(false);
    }
  }, [p, storageKey]);
  useEffect(() => {
    if (finished) window.scrollTo(0, 0);
  }, [finished]);
  useEffect(() => {
    if (!exam || finished || !p) return;
    const tick = () => {
      if (!clock.current) return;
      const left = Math.max(
        0,
        Math.ceil(
          (p.deadline - clock.current.server - (performance.now() - clock.current.perf)) / 1000,
        ),
      );
      setRemaining(left);
      if (!left && !autoSubmitting.current) {
        autoSubmitting.current = true;
        api(url + '/submit', { method: 'POST' })
          .then(() => reload())
          .catch(() => {
            autoSubmitting.current = false;
            setSaveState('到时交卷确认中，请保持连接');
          });
      }
    };
    const syncIfActive = () => {
      if (!document.hidden) void reload();
    };
    document.addEventListener('visibilitychange', syncIfActive);
    const timer = setInterval(tick, 500),
      poll = setInterval(syncIfActive, 15000);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', syncIfActive);
    };
  }, [p?.deadline, p?.status, exam]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.size || failed.current.size) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    if (!p || finished || exam) return;
    const qid = p.questions[index]?.id;
    if (!qid || p.results[qid]) return;
    const touch = () => {
      lastActivity.current = Date.now();
    };
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastActivity.current < 60000)
        spent.current[qid] = (spent.current[qid] ?? draftRef.current[qid]?.duration ?? 0) + 1;
    }, 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [p?.id, index, finished, p?.results]);
  function saveDraft(qid, d) {
    setSaveState('保存中…');
    const request = api(url + (exam ? '/answers' : '/draft'), {
      method: 'PUT',
      keepalive: true,
      body: { questionId: qid, ...d },
    })
      .then(() => {
        if (pending.current.get(qid) === request) failed.current.delete(qid);
      })
      .catch((e) => {
        if (pending.current.get(qid) !== request) return;
        failed.current.add(qid);
        setSaveState('等待重新保存');
        throw e;
      })
      .finally(() => {
        if (pending.current.get(qid) === request) pending.current.delete(qid);
        setSaveState(
          failed.current.size ? '等待重新保存' : pending.current.size ? '保存中…' : '已保存',
        );
      });
    pending.current.set(qid, request);
    request.catch(() => {});
    return request;
  }
  function change(patch) {
    const q = p.questions[index],
      old = drafts[q.id] || {},
      d = {
        selected: [],
        confidence: 'certain',
        ...old,
        ...patch,
        revision: Math.max(Date.now(), (old.revision || 0) + 1),
        duration: spent.current[q.id] ?? old.duration ?? 0,
      };
    const next = { ...drafts, [q.id]: d };
    setDrafts(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      notify('本机缓存不可用，请保持连接', true);
    }
    saveDraft(q.id, d);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        !p ||
        e.repeat ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.isComposing ||
        busy ||
        document.querySelector('[role=dialog]')
      )
        return;
      if (
        (e.target as HTMLElement)?.closest(
          'input,select,textarea,[contenteditable=true],.ai-panel,details',
        )
      )
        return;
      if (e.key === 'ArrowLeft' && index > 0) {
        e.preventDefault();
        go(index - 1);
        return;
      }
      if (e.key === 'ArrowRight' && index + 1 < p.questions.length) {
        e.preventDefault();
        go(index + 1);
        return;
      }
      if (/^[a-t1-9]$/i.test(e.key)) {
        const n = /[1-9]/.test(e.key) ? Number(e.key) - 1 : e.key.toUpperCase().charCodeAt(0) - 65;
        const button = document.querySelectorAll<HTMLButtonElement>('.answer-option')[n];
        if (button && !button.disabled) {
          e.preventDefault();
          button.click();
        }
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  useEffect(() => {
    if (!p || finished) return;
    const unsaved = saveState.includes('等待') || saveState.includes('中');
    if (unsaved || exam)
      document.body.dataset.closeWarning = unsaved
        ? '有答案尚未保存，确定退出？'
        : '退出后考试仍会继续计时，到时自动交卷。确定退出？';
    return () => {
      delete document.body.dataset.closeWarning;
    };
  }, [saveState, exam, finished, !!p]);
  const origin = location.state?.from;
  const back =
    finished && origin === '/records?view=active'
      ? '/records'
      : origin || (finished ? '/records' : exam ? '/exams' : '/');
  const backTitle = back.startsWith('/records')
    ? '学习记录'
    : back.startsWith('/reviews')
      ? '错题本'
      : exam
        ? '模拟考试'
        : '练习';
  async function flush() {
    await Promise.all([...pending.current.values()]);
    await Promise.all(
      [...failed.current].filter((qid) => drafts[qid]).map((qid) => saveDraft(qid, drafts[qid])),
    );
    if (failed.current.size) throw new Error('还有答案未保存，请重试');
    if (!exam) {
      const qid = p.questions[index].id,
        d = drafts[qid];
      if (d && !p.results[qid] && spent.current[qid] > d.duration) {
        const updated = {
          ...d,
          revision: Math.max(Date.now(), d.revision + 1),
          duration: spent.current[qid],
        };
        await saveDraft(qid, updated);
        setDrafts((prev) => ({ ...prev, [qid]: updated }));
      }
    }
  }
  async function leave() {
    if (busy) return;
    setBusy(true);
    await run(async () => {
      if (!finished) await flush();
      nav(back, { replace: true });
    });
    setBusy(false);
    setLeaving(false);
  }
  async function submit(all = false) {
    if (busy) return;
    setBusy(true);
    await run(async () => {
      await flush();
      const r = await api(url + '/submit', {
        method: 'POST',
        body: exam ? {} : { finish: all, questionId: p.questions[index].id },
      });
      setData(r);
      askSubmit(false);
      if (exam) await reload();
      else if (r.status === 'active')
        requestAnimationFrame(() =>
          document.querySelector('.explanation')?.scrollIntoView({ block: 'nearest' }),
        );
    });
    setBusy(false);
  }
  function go(i) {
    if (busy || i < 0 || i >= p.questions.length) return;
    setIndex(i);
    try {
      localStorage.setItem(storageKey + ':index', String(i));
    } catch {}
    setCard(false);
    setAI(false);
    setLoadedAI('');
    window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.question-stem')?.focus({ preventScroll: true });
      document
        .querySelector<HTMLElement>('.answer-numbers .current')
        ?.scrollIntoView({ block: 'nearest' });
    });
  }
  if (!p)
    return (
      <>
        <Back to={back}>{backTitle}</Back>
        <Loading error={error} reload={reload} />
      </>
    );
  const q = p.questions[index],
    results = exam ? p.results || [] : Object.values(p.results);
  const resultsById = exam ? Object.fromEntries(results.map((r) => [r.questionId, r])) : p.results;
  const resultOf = (item) => resultsById[item.id];
  const result = resultOf(q),
    resultQ = result?.question || q,
    draft = drafts[q.id] || {},
    selected = result?.selected || draft.selected || [];
  const locked = finished || !!result || busy || (exam && remaining <= 0);
  const answered = p.questions.filter(
    (item) => (resultOf(item) || drafts[item.id])?.selected?.length,
  ).length;
  const each = !exam && p.feedback === 'each',
    total = p.questions.length;
  const unansweredIndex = p.questions.findIndex(
    (item) => !(resultOf(item) || drafts[item.id])?.selected?.length,
  );
  const need = each ? p.questions.findIndex((item) => !resultOf(item)) : unansweredIndex;
  const missed = results.filter((r) => !r.correct && r.answered),
    right = results.filter((r) => r.correct).length;
  const endLabel = exam ? '交卷' : each ? '提前结束' : '提交整组';
  const last = index === total - 1,
    next = !last ? index + 1 : unansweredIndex >= 0 ? unansweredIndex : need;
  const jump = () => {
    const wrong = (item) => resultOf(item)?.answered && !resultOf(item)?.correct;
    const i = p.questions.findIndex((item, k) => k > index && wrong(item));
    go(i >= 0 ? i : p.questions.findIndex(wrong));
  };
  const sheet = (
    <div className="answer-content">
      <div className="row between">
        <h3>答题卡</h3>
        <span>
          {finished ? '答对' : '已答'} {finished ? right : answered} / {total}
        </span>
      </div>
      <div className="answer-numbers">
        {p.questions.map((item, i) => {
          const r = resultOf(item),
            d = drafts[item.id],
            marked = exam && finished ? p.answers[item.id]?.marked : d?.marked;
          const state = r
            ? r.answered
              ? r.correct
                ? 'right'
                : 'wrong'
              : 'blank'
            : d?.selected?.length
              ? 'answered'
              : '';
          const status =
            { right: '正确', wrong: '错误', blank: '未答', answered: '已答' }[state] || '未答';
          return (
            <button
              key={item.id}
              aria-label={'第' + (i + 1) + '题，' + status + (marked ? '，已标记' : '')}
              aria-current={i === index ? 'step' : undefined}
              className={(i === index ? 'current ' : '') + state + (marked ? ' marked' : '')}
              onClick={() => go(i)}
              disabled={busy}
            >
              {i + 1}
              {state === 'right' ? <Check /> : state === 'wrong' ? <X /> : null}
            </button>
          );
        })}
      </div>
      <div className="legend">
        <span>
          <i />
          未答
        </span>
        {!finished && (
          <span>
            <i className="answered" />
            已答
          </span>
        )}
        {(finished || each) && (
          <>
            <span>
              <Check />
              正确
            </span>
            <span>
              <X />
              错误
            </span>
          </>
        )}
        <span>
          <i className="marked" />
          标记
        </span>
      </div>
    </div>
  );
  return (
    <div className="study">
      <header className="focus-header">
        <button
          className="text"
          disabled={busy}
          onClick={() => (exam && !finished ? setLeaving(true) : leave())}
        >
          <ArrowLeft />
          {finished ? '返回' + backTitle : '保存退出'}
        </button>
        <strong>{exam ? p.name : each ? '逐题练习' : '整组练习'}</strong>
        <div className="row">
          {exam && !finished && (
            <span className={'timer ' + (remaining < 300 ? 'danger' : '')}>
              <Clock3 />
              {String(Math.floor(remaining / 60)).padStart(2, '0')}:
              {String(remaining % 60).padStart(2, '0')}
            </span>
          )}
          {!finished && !(last && !each) && (
            <button className="end-early" disabled={busy} onClick={() => askSubmit(true)}>
              {endLabel}
            </button>
          )}
        </div>
      </header>
      {!finished && (
        <div className="progress study-progress">
          <i style={{ width: (100 * answered) / total + '%' }} />
        </div>
      )}
      {!finished && (failed.current.size > 0 || error) && (
        <div className="notice" role="alert">
          连接异常，请重试保存。
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await flush();
                if (error) await reload();
              })
            }
          >
            重试保存
          </button>
        </div>
      )}
      {finished && (
        <section className="card results">
          <div className="row between wrap">
            <div>
              <h2>{exam ? p.score + ' / ' + p.maxScore + ' 分' : '练习完成'}</h2>
              <p>
                答对 {right} 题　答错 {missed.length} 题　未答 {total - answered} 题
              </p>
            </div>
            {!!missed.length && (!result?.answered || result?.correct || missed.length > 1) && (
              <button onClick={jump}>
                {result?.answered && !result?.correct ? '下一道错题' : '查看错题'}
                <ArrowRight />
              </button>
            )}
          </div>
          <ExamReport p={p} exam={exam} />
        </section>
      )}
      <div className="study-grid">
        <section className="card question-workspace">
          <div className="row between">
            <div className="row wrap">
              <span className="pill">{typeName[q.type]}</span>
              <span className="muted small">
                {q.chapter} · {index + 1} / {total}
              </span>
            </div>
            {!finished && !result && (
              <button
                className="text"
                disabled={locked}
                aria-pressed={!!draft.marked}
                onClick={() => change({ marked: !draft.marked })}
              >
                <Flag fill={draft.marked ? 'currentColor' : 'none'} />
                {draft.marked ? '已标记' : '标记'}
              </button>
            )}
          </div>
          <h2 className="question-stem" tabIndex={-1}>
            {index + 1}. {q.stem}
          </h2>
          {q.type === 'multi' && (
            <p className="muted small">选出所有正确选项，少选、多选均不得分。</p>
          )}
          <QMedia q={q} />
          <Options
            q={resultQ}
            selected={selected}
            disabled={locked}
            onChange={(selected) => change({ selected })}
            result={!!result}
          />
          {!finished && !result && (
            <div className="confidence">
              <div className="row wrap" role="group" aria-label="答题把握">
                <span className="small muted">把握</span>
                {Object.entries(confidenceName).map(([k, t]) => (
                  <label key={k} className="check-line">
                    <input
                      type="radio"
                      name="confidence"
                      checked={(draft.confidence || 'certain') === k}
                      disabled={locked}
                      onChange={() => change({ confidence: k })}
                    />
                    {t}
                  </label>
                ))}
              </div>
              {!exam && (
                <button className="text" onClick={() => setNote(true)}>
                  <Bookmark />
                  收藏与笔记
                </button>
              )}
            </div>
          )}
          {result && (
            <section className={'explanation ' + (result.correct ? 'right' : 'wrong')}>
              <h3>{!result.answered ? '未作答' : result.correct ? '回答正确' : '回答错误'}</h3>
              <p className="answer-summary">
                <span>
                  正确答案 <strong>{answerText(resultQ, resultQ.answer)}</strong>
                </span>
                {!result.correct && result.answered && (
                  <span>
                    你的答案 <strong>{answerText(resultQ, result.selected)}</strong>
                  </span>
                )}
              </p>
              {resultQ.explanation && <p className="source-text">{resultQ.explanation}</p>}
              {!result.independent && (
                <p className="small muted">今天已作答或看过答案，本次不推进复习。</p>
              )}
              <div className="row wrap explain-tools">
                <button className="text" onClick={() => setNote(true)}>
                  <NotebookPen />
                  收藏与笔记
                </button>
                <button
                  className="text"
                  aria-expanded={showAI}
                  onClick={() => {
                    setLoadedAI(q.id);
                    setAI(!showAI);
                  }}
                >
                  <MessageSquare />
                  AI 讲解
                  <ChevronDown />
                </button>
                <button className="text" onClick={() => setFeedback(true)}>
                  反馈问题
                </button>
              </div>
              <SavedAIAnswers
                key={q.id}
                questionId={q.id}
                questionVersion={resultQ.version}
                autoShow
              />
              {loadedAI === q.id && (
                <div hidden={!showAI}>
                  <AIExplain key={result.id} attemptId={result.id} questionId={q.id} />
                </div>
              )}
            </section>
          )}
          <footer className="question-footer">
            {index > 0 ? (
              <button className="text" disabled={busy} onClick={() => go(index - 1)}>
                <ArrowLeft />
                上一题
              </button>
            ) : (
              <span />
            )}
            <button className="text mobile-card-toggle" onClick={() => setCard(true)}>
              <LayoutGrid />
              答题卡
            </button>
            {!finished && each && !result ? (
              <button
                className="primary"
                disabled={!selected.length || busy}
                onClick={() => submit()}
              >
                提交本题
                <Check />
              </button>
            ) : !finished && !each && last ? (
              <button className="primary" disabled={busy} onClick={() => askSubmit(true)}>
                {endLabel}
              </button>
            ) : finished && last ? (
              <span className="muted small">{total > 1 ? '已到最后一题' : ''}</span>
            ) : (
              <button className="primary" disabled={busy} onClick={() => go(next)}>
                {last ? (answered === total ? '回到待提交题' : '回到未答题') : '下一题'}
                <ArrowRight />
              </button>
            )}
          </footer>
        </section>
        <aside className="card answer-card">
          {sheet}
          {!finished && (
            <div className="save-state small">
              <p role="status">{saveState}</p>
              <p>按字母键选择，← → 切换题目</p>
            </div>
          )}
        </aside>
      </div>
      {card && (
        <Modal title="选择题号" onClose={() => setCard(false)}>
          {sheet}
        </Modal>
      )}
      {note && <NoteModal q={q} onClose={() => setNote(false)} />}
      {feedback && <FeedbackDialog id={q.id} close={() => setFeedback(false)} />}
      {leaving && (
        <Modal title="暂时离开考试？" onClose={() => setLeaving(false)}>
          <p>进度会保存，倒计时仍会继续。到时会自动交卷。</p>
          <div className="row end">
            <button disabled={busy} onClick={leave}>
              保存并离开
            </button>
            <button className="primary" onClick={() => setLeaving(false)}>
              继续考试
            </button>
          </div>
        </Modal>
      )}
      {confirmAll && (
        <Modal title={exam ? '确认交卷？' : '结束并批阅练习？'} onClose={() => askSubmit(false)}>
          <p>
            共 {total} 题，已答 {answered} 题。
            {total > answered ? '剩余 ' + (total - answered) + ' 题按未答处理。' : ''}
            提交后不能再修改答案。
          </p>
          <div className="row end">
            <button
              onClick={() => {
                askSubmit(false);
                if (unansweredIndex >= 0) go(unansweredIndex);
              }}
            >
              {unansweredIndex >= 0 ? '查看未答题' : '返回检查'}
            </button>
            <button className="primary" disabled={busy} onClick={() => submit(true)}>
              {exam ? '确认交卷' : '确认提交'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
