import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Bookmark,
  NotebookPen,
  RotateCcw,
  Play,
  Flag,
  Send,
  Check,
  AlertCircle,
} from 'lucide-react';
import { api, typeName, formatDate, confidenceName } from './api';
import { useApp } from './context';
import { useLoad, Loading, Empty, PageTitle, Modal } from './ui';
import { SavedAIAnswers, notifySavedAIAnswers, useSavedAIMetadata } from './SavedAIAnswers';

export function ScopeFields({ banks, value, setValue }: any) {
  const selected = banks.filter((b) => !value.bankIds?.length || value.bankIds.includes(b.id)),
    chapters = [...new Set(selected.flatMap((b) => b.chapters))] as string[];
  return (
    <>
      <label>
        题库范围
        <select
          value={value.bankIds?.[0] || ''}
          onChange={(e) =>
            setValue({ ...value, bankIds: e.target.value ? [e.target.value] : [], chapters: [] })
          }
        >
          <option value="">所有可用题库</option>
          {banks
            .filter((b) => !b.archived)
            .map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}（{b.questionCount}题）
              </option>
            ))}
        </select>
      </label>
      <label>
        章节
        <select
          value={value.chapters?.[0] || ''}
          onChange={(e) => setValue({ ...value, chapters: e.target.value ? [e.target.value] : [] })}
        >
          <option value="">全部章节</option>
          {chapters.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label>题型</label>
      <div className="row wrap">
        {Object.entries(typeName).map(([t, name]) => (
          <label className="choice-chip" key={t}>
            <input
              type="checkbox"
              checked={value.types.includes(t)}
              onChange={(e) =>
                setValue({
                  ...value,
                  types: e.target.checked
                    ? [...value.types, t]
                    : value.types.filter((v) => v !== t),
                })
              }
            />
            {name}
          </label>
        ))}
      </div>
    </>
  );
}
export function PracticeSetup() {
  const { run } = useApp(),
    nav = useNavigate(),
    [params] = useSearchParams(),
    { data: banks, error, reload } = useLoad(() => api('/banks'));
  const [v, setV] = useState<any>({
      bankIds: params.get('bank') ? [params.get('bank')] : [],
      chapters: [],
      types: ['single', 'multi', 'judge'],
      count: 20,
      filter: params.get('filter') || 'all',
      random: true,
      feedback: 'each',
    }),
    [busy, setBusy] = useState(false);
  async function start(e: any) {
    e.preventDefault();
    setBusy(true);
    await run(async () => {
      const id = await api('/practices', { method: 'POST', body: v });
      nav('/practice/' + id);
    });
    setBusy(false);
  }
  return (
    <>
      <PageTitle
        title="练一组，学会一点。"
        subtitle="按自己的节奏选择范围，薄弱内容会进入复习安排。"
      />
      {!banks ? (
        <Loading error={error} reload={reload} />
      ) : (
        <div className="setup-grid">
          <form className="card form-card" onSubmit={start}>
            <h2>这次想练什么？</h2>
            <ScopeFields banks={banks} value={v} setValue={setV} />
            <div className="form-two">
              <label>
                选题方式
                <select value={v.filter} onChange={(e) => setV({ ...v, filter: e.target.value })}>
                  <option value="all">全部可用题</option>
                  <option value="new">尚未作答</option>
                  <option value="favorite">我的收藏</option>
                  <option value="wrong">错题</option>
                  <option value="uncertain">不确定 / 猜对</option>
                  <option value="due">今日到期</option>
                </select>
              </label>
              <label>
                本次题数
                <input
                  type="number"
                  min="1"
                  max="300"
                  value={v.count}
                  onChange={(e) => setV({ ...v, count: +e.target.value })}
                />
              </label>
            </div>
            <label>
              出题顺序
              <select
                value={String(v.random)}
                onChange={(e) => setV({ ...v, random: e.target.value === 'true' })}
              >
                <option value="true">随机练习</option>
                <option value="false">按原题顺序</option>
              </select>
            </label>
            <label>
              反馈方式
              <select value={v.feedback} onChange={(e) => setV({ ...v, feedback: e.target.value })}>
                <option value="each">逐题提交，即时看解析</option>
                <option value="group">整组提交，统一批阅</option>
              </select>
            </label>
            <button className="primary wide" disabled={busy || !v.types.length}>
              {busy ? '正在选题…' : '开始练习'}
              <ArrowRight size={18} />
            </button>
          </form>
          <aside className="card tip-card">
            <span className="eyebrow">SMALL STEPS, REAL PROGRESS</span>
            <h2>
              每一次回答，
              <br />
              都值得认真对待。
            </h2>
            <p>答错、猜对和不确定的题都会留下记录。独立作答的结果，才会推动复习进度。</p>
            <div className="notice">题量不足时，会使用当前范围内的实际题数。</div>
            <Link to="/reviews" className="quick-link">
              <RotateCcw />
              看看待复习的题
              <ArrowRight />
            </Link>
          </aside>
        </div>
      )}
    </>
  );
}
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
          <span className="option-letter">
            {q.type === 'judge' ? (o.id === 'true' ? '√' : '×') : String.fromCharCode(65 + i)}
          </span>
          <span>{o.text}</span>
          {result && q.answer.includes(o.id) && <CheckCircle2 size={20} />}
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
          ? '正确'
          : '错误'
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
      <p className="small muted">未答计零分，未自动计入已掌握或复习成功；可在复习页面单独补练。</p>
    </details>
  );
}
function NoteModal({ q, onClose }: any) {
  const { run, notify } = useApp(),
    { data, error, reload } = useLoad(() => api('/questions/' + q.id + '/personal'));
  const [value, setValue] = useState<any>(null);
  useEffect(() => {
    if (data) setValue(data);
  }, [data]);
  return (
    <Modal title="我的笔记与错因" onClose={onClose}>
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
            onClick={() =>
              run(async () => {
                await api('/questions/' + q.id + '/personal', { method: 'PUT', body: value });
                notify('笔记已保存');
                onClose();
              })
            }
          >
            保存笔记
          </button>
        </>
      )}
    </Modal>
  );
}
function AIExplain({ attemptId, questionId }: any) {
  const { run, notify } = useApp();
  const { metadata } = useSavedAIMetadata(questionId);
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
    const saved = reply.savedId && metadata?.items?.some((item) => item.id === reply.savedId);
    const base = '/questions/' + encodeURIComponent(questionId) + '/ai-explanations';
    try {
      await run(async () => {
        if (saved) {
          const value = await api(base + '/' + encodeURIComponent(reply.savedId), {
            method: 'DELETE',
          });
          notifySavedAIAnswers(questionId, value);
          notify('解答已移除，可在已保存解答中撤销');
        } else {
          const value = await api(base, {
            method: 'POST',
            body: { attemptId, text: reply.content, model: reply.model },
          });
          setHistory((list) =>
            list.map((item) =>
              item.id === reply.id ? { ...item, savedId: value.entry.id } : item,
            ),
          );
          notifySavedAIAnswers(questionId, value.metadata);
          notify('已保存到本题错题本，下次可直接查看');
        }
      });
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  }
  return (
    <section className="ai-panel">
      <div className="row between">
        <h3>AI 学习助手</h3>
        <Link to="/settings/ai" className="text">
          配置我的服务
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
              <button className="small" disabled={saving !== null} onClick={() => saveReply(m)}>
                <Bookmark size={14} />
                {saving === m.id
                  ? '处理中…'
                  : m.savedId && metadata?.items?.some((item) => item.id === m.savedId)
                    ? '已保存 · 移除解答'
                    : '保存到本题错题本'}
              </button>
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
        <button className="primary" disabled={busy}>
          {busy ? '思考中…' : history.length ? '追问' : '讲解本题'}
          <Send size={15} />
        </button>
      </form>
    </section>
  );
}
export function Study({ exam }: any) {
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
    opened = useRef(Date.now()),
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
          !finished
        )
          merged[qid] = d;
      setDrafts(merged);
      for (const [qid, d] of Object.entries(merged) as any)
        if (!finished && d.revision > (remote[qid]?.revision || 0)) saveDraft(qid, d);
      try {
        setIndex(
          Math.min(
            p.questions.length - 1,
            Number(localStorage.getItem(storageKey + ':index')) || 0,
          ),
        );
      } catch {}
    }
    if (finished) {
      localStorage.removeItem(storageKey);
    }
  }, [p, storageKey]);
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
    const timer = setInterval(tick, 500),
      poll = setInterval(reload, 15000);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [p?.deadline, p?.status, exam]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.size) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    if (!p || finished || exam) return;
    const qid = p.questions[index].id;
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
  }, [p?.id, index, finished]);
  function saveDraft(qid, d) {
    setSaveState('保存中…');
    const request = api(url + (exam ? '/answers' : '/draft'), {
      method: 'PUT',
      body: { questionId: qid, ...d },
    })
      .then(() => {
        failed.current.delete(qid);
      })
      .catch((e) => {
        failed.current.add(qid);
        setSaveState('保存失败，已暂存在此浏览器');
        notify(e.message, true);
        throw e;
      })
      .finally(() => {
        if (pending.current.get(qid) === request) pending.current.delete(qid);
        setSaveState(
          failed.current.size
            ? '保存失败，已暂存在此浏览器'
            : pending.current.size
              ? '保存中…'
              : '已保存到本站',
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
    localStorage.setItem(storageKey, JSON.stringify(next));
    saveDraft(q.id, d);
  }
  async function submit(all = false) {
    if (
      all &&
      !confirm(
        exam
          ? '确认交卷？还有 ' +
              p.questions.filter((q) => !drafts[q.id]?.selected?.length).length +
              ' 道未答题，按零分计。'
          : '确认提交这组练习？未作答题将保留为未作答。',
      )
    )
      return;
    setBusy(true);
    await run(async () => {
      await Promise.all(pending.current.values());
      for (const [qid, d] of Object.entries(drafts) as any)
        await saveDraft(qid, {
          ...d,
          revision: Math.max(Date.now(), d.revision + 1),
          duration: spent.current[qid] ?? d.duration ?? 0,
        });
      const r = await api(url + '/submit', {
        method: 'POST',
        body: exam ? {} : { finish: all, questionId: p.questions[index].id },
      });
      setData(r);
      if (exam) await reload();
    });
    setBusy(false);
  }
  function go(i) {
    setIndex(i);
    localStorage.setItem(storageKey + ':index', String(i));
    setCard(false);
    opened.current = Date.now();
  }
  if (!p) return <Loading error={error} reload={reload} />;
  const q = p.questions[index],
    result = exam ? (p.results || []).find((r) => r.questionId === q.id) : p.results[q.id],
    draft = drafts[q.id] || {},
    selected = draft.selected || result?.selected || [],
    locked = finished || !!result || (exam && remaining <= 0),
    done = exam
      ? Object.values(drafts).filter((d: any) => d.selected?.length).length
      : Object.keys(p.results).length;
  const resultQ = result?.question || q;
  return (
    <div className="study">
      <header className="focus-header">
        <Link className="button text" to={exam ? '/exams' : '/practice'}>
          <ArrowLeft size={18} />
          {finished ? '返回记录' : '保存并返回'}
        </Link>
        <strong>
          {exam ? p.name : '自由练习'}{' '}
          <span className="muted small">
            {index + 1} / {p.questions.length}
          </span>
        </strong>
        <div className="row">
          <span className="save-state">{saveState}</span>
          {exam && !finished && (
            <span className={'timer ' + (remaining < 300 ? 'danger' : '')}>
              <Clock3 size={18} />
              {Math.floor(remaining / 60)
                .toString()
                .padStart(2, '0')}
              :{(remaining % 60).toString().padStart(2, '0')}
            </span>
          )}
          <button
            className={finished ? '' : 'primary'}
            disabled={busy || finished}
            onClick={() => submit(true)}
          >
            {finished ? '已批阅' : exam ? '交卷' : '结束并批阅'}
          </button>
        </div>
      </header>
      {finished && <ExamReport p={p} exam={exam} />}
      {finished && (
        <section className="result-summary card">
          <span className="result-seal">
            <CheckCircle2 size={30} />
          </span>
          <div>
            <h2>{exam ? `${p.score} / ${p.maxScore} 分` : '本组练习已批阅'}</h2>
            <p className="muted">
              正确{' '}
              {exam
                ? p.results.filter((r) => r.correct).length
                : Object.values(p.results).filter((r: any) => r.correct).length}{' '}
              / {p.questions.length} 题 ·{' '}
              {exam ? '试卷保留开考时的题目与答案快照' : '作答记录已加入你的学习档案'}
            </p>
          </div>
          <Link className="button" to="/reviews">
            查看错题与复习
            <ArrowRight size={16} />
          </Link>
        </section>
      )}
      <div className="study-grid">
        <section className="card question-workspace">
          <div className="row between">
            <div className="row">
              <span className="pill">{typeName[q.type]}</span>
              <span className="muted small">
                {q.chapter} · v{q.version}
              </span>
            </div>
            <button
              className="text"
              onClick={() => change({ marked: !draft.marked })}
              disabled={finished || !!result}
            >
              <Flag size={16} />
              {draft.marked ? '已标记' : '标记'}
            </button>
          </div>
          <h2 className="question-stem">
            {index + 1}. {q.stem}
          </h2>
          {q.type === 'multi' && (
            <p className="muted small">多项选择 · 全部选对才得分，漏选、多选均不得分</p>
          )}
          <QMedia q={q} />
          <Options
            q={result ? resultQ : q}
            selected={selected}
            disabled={locked}
            onChange={(selected) => change({ selected })}
            result={!!result}
          />
          {!exam && !finished && !result && (
            <button className="text" onClick={() => setNote(true)}>
              <Bookmark size={15} />
              收藏与笔记
            </button>
          )}
          {!locked && (
            <div className="confidence">
              <span>这次作答的把握</span>
              {Object.entries(confidenceName).map(([v, t]) => (
                <label key={v} className="choice-chip">
                  <input
                    type="radio"
                    name="confidence"
                    checked={(draft.confidence || 'certain') === v}
                    onChange={() => change({ confidence: v })}
                  />
                  {t}
                </label>
              ))}
            </div>
          )}
          {!exam && !result && p.feedback === 'each' && (
            <button
              className="primary submit-answer"
              disabled={!selected.length || busy}
              onClick={() => submit(false)}
            >
              提交本题
              <Check size={17} />
            </button>
          )}
          {result && (
            <section className={'explanation ' + (result.correct ? 'right' : 'wrong')}>
              <h3>{result.correct ? '回答正确' : '本题需要再巩固'}</h3>
              <p>
                确认答案：<strong>{answerText(resultQ, resultQ.answer)}</strong>
                <span className="muted">　你的作答：{answerText(resultQ, result.selected)}</span>
              </p>
              <p className="small muted">
                {result.independent ? '独立作答' : '同日已作答或看过答案，本次不推进复习'} ·{' '}
                {confidenceName[result.confidence]}
              </p>
              <div className="source-text">
                {resultQ.explanation ||
                  '原题未提供详细解析，可记录笔记或使用自己的AI服务辅助理解。'}
              </div>
              <div className="row wrap">
                <button onClick={() => setNote(true)}>
                  <NotebookPen size={16} />
                  笔记与错因
                </button>
                <button
                  className="text"
                  onClick={() => {
                    const text = prompt('请描述题目、答案或配图的问题');
                    if (text)
                      run(async () => {
                        await api('/questions/' + q.id + '/feedback', {
                          method: 'POST',
                          body: { text },
                        });
                        notify('已记录反馈，题库所有者可查看');
                      });
                  }}
                >
                  题目反馈
                </button>
              </div>
              <SavedAIAnswers
                key={'saved-' + q.id}
                questionId={q.id}
                questionVersion={resultQ.version}
                autoShow
              />
              <AIExplain key={result.id} attemptId={result.id} questionId={q.id} />
            </section>
          )}
          <footer className="question-footer">
            <button disabled={index === 0} onClick={() => go(index - 1)}>
              <ArrowLeft size={17} />
              上一题
            </button>
            <button className="text mobile-card-toggle" onClick={() => setCard(!card)}>
              答题卡 {index + 1}/{p.questions.length}
            </button>
            <button disabled={index === p.questions.length - 1} onClick={() => go(index + 1)}>
              下一题
              <ArrowRight size={17} />
            </button>
          </footer>
        </section>
        <aside className={'card answer-card ' + (card ? 'mobile-open' : '')}>
          <h3>答题卡</h3>
          <p className="muted small">
            {finished ? '点击题号查看批阅结果' : `已作答 ${done} / ${p.questions.length} 题`}
          </p>
          <div className="answer-numbers">
            {p.questions.map((item, i) => {
              const r = exam
                  ? p.results?.find((r) => r.questionId === item.id)
                  : p.results[item.id],
                d = drafts[item.id];
              return (
                <button
                  key={item.id}
                  aria-label={'第' + (i + 1) + '题'}
                  className={
                    (i === index ? 'current ' : '') +
                    (r ? (r.correct ? 'right' : 'wrong') : d?.selected?.length ? 'answered' : '') +
                    (d?.marked ? ' marked' : '')
                  }
                  onClick={() => go(i)}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <div className="legend">
            <span>● 已答</span>
            <span>○ 未答</span>
            <span>▴ 标记</span>
          </div>
          <p className="small muted">
            {exam
              ? '倒计时以主机时间为准。到时自动批阅服务器已保存的答案。'
              : '不确定和猜对会保留复习，不会直接视为已掌握。'}
          </p>
          <button
            className="wide"
            onClick={async () => {
              await run(() =>
                Promise.all(Object.entries(drafts).map(([qid, d]) => saveDraft(qid, d))),
              );
            }}
          >
            重试保存
          </button>
        </aside>
      </div>
      {note && <NoteModal q={q} onClose={() => setNote(false)} />}
    </div>
  );
}
export function Reviews() {
  const { run, notify } = useApp(),
    nav = useNavigate(),
    { data, error, reload } = useLoad(() =>
      Promise.all([api('/reviews'), api('/stats'), api('/unanswered')]),
    );
  const [tab, setTab] = useState('due'),
    [note, setNote] = useState<any>(null);
  if (!data) return <Loading error={error} reload={reload} />;
  const [records, s, unanswered] = data,
    filter = (r) =>
      tab === 'paused'
        ? r.paused
        : !r.paused &&
          (tab === 'due'
            ? r.due <= s.today
            : tab === 'wrong'
              ? r.wrongActive
              : tab === 'uncertain'
                ? r.uncertain
                : r.archived),
    items = tab === 'unanswered' ? [] : records.filter(filter);
  async function one(q) {
    await run(async () => {
      const id = await api('/practices', {
        method: 'POST',
        body: { questionIds: [q.id], count: 1, feedback: 'each' },
      });
      nav('/practice/' + id);
    });
  }
  return (
    <>
      <PageTitle
        title="把不会，变成会。"
        subtitle="错题是入口，按时复习才是进步。"
        action={
          <Link className="button primary" to="/practice?filter=due">
            <Play size={17} />
            开始到期复习
          </Link>
        }
      />
      <section className="review-banner card">
        <div>
          <span className="eyebrow">TODAY’S REVIEW</span>
          <h2>
            {s.due} 题到期 <small className="muted">其中 {s.overdue} 题逾期</small>
          </h2>
          <p className="muted">逾期题优先处理。错题与不确定题可能是同一道，数字不相加。</p>
        </div>
        <div className="interval-track">
          {['1天', '3天', '7天', '14天', '30天'].map((t, i) => (
            <React.Fragment key={t}>
              <span>{t}</span>
              {i < 4 && <i />}
            </React.Fragment>
          ))}
        </div>
      </section>
      <div className="tabs scroll-tabs">
        {[
          ['due', '到期'],
          ['wrong', '错题'],
          ['uncertain', '不确定'],
          ['archived', '已归档'],
          ['paused', '已暂停'],
          ['unanswered', '未答题'],
        ].map(([v, t]) => (
          <button key={v} className={tab === v ? 'active' : ''} onClick={() => setTab(v)}>
            {t}{' '}
            <span>
              {v === 'unanswered'
                ? unanswered.length
                : records.filter((r) =>
                    v === 'paused'
                      ? r.paused
                      : !r.paused &&
                        (v === 'due'
                          ? r.due <= s.today
                          : v === 'wrong'
                            ? r.wrongActive
                            : v === 'uncertain'
                              ? r.uncertain
                              : r.archived),
                  ).length}
            </span>
          </button>
        ))}
      </div>
      {tab === 'unanswered' && (
        <div className="review-list">
          {unanswered.map((a) => (
            <article className="card review-item" key={a.id}>
              <span className="pill amber">未作答 · {typeName[a.question.type]}</span>
              <h3>{a.question.stem}</h3>
              <p className="muted small">{formatDate(a.created)} · 计分为零，未计入记忆成功</p>
              <div className="row wrap">
                <button disabled={a.paused} className="primary" onClick={() => one(a.question)}>
                  补练本题
                </button>
                <button
                  disabled={a.paused}
                  onClick={() =>
                    run(async () => {
                      await api('/questions/' + a.questionId + '/consolidate', { method: 'POST' });
                      notify('已加入待巩固与今日复习');
                      reload();
                    })
                  }
                >
                  加入待巩固
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      <div className="review-list">
        {items.map((r) => (
          <article className="card review-item" key={r.id}>
            <div className="row between">
              <span className="pill">
                {typeName[r.question?.type]} · {r.question?.chapter}
              </span>
              <span className="small muted">
                {r.paused
                  ? '题库已归档或权限已变化'
                  : r.due < s.today
                    ? '逾期 ' + r.due
                    : '下次 ' + r.due}
              </span>
            </div>
            <h3>{r.question?.stem || '原题不可用，历史记录仍保留'}</h3>
            <div className="row wrap small">
              <span>累计错 {r.wrongCount} 次</span>
              {r.uncertain && <span className="pill amber">不确定 / 猜答</span>}
              <span className="muted">复习阶段 {r.stage + 1} / 5</span>
            </div>
            {r.personal.note && <p className="note-preview">我的笔记：{r.personal.note}</p>}
            <SavedAIAnswers
              questionId={r.parent}
              questionVersion={r.question?.version}
              initialCount={r.personal.aiExplanationCount || 0}
              hasRemoved={!!r.personal.hasRemovedAIExplanation}
            />
            <details>
              <summary>最近作答记录与复习依据</summary>
              <p className="muted small">
                同日重复、提前看答案不推进阶段；答错回到次日，不确定答对也安排次日。错题跨日独立且确定答对两次会归档，复习继续保留。
              </p>
              {r.history.map((h) => (
                <p className="small" key={h.id}>
                  {formatDate(h.created)} · {h.correct ? '正确' : '错误'} ·{' '}
                  {confidenceName[h.confidence]} · {h.independent ? '独立' : '重复/已看答案'}
                </p>
              ))}
            </details>
            <div className="row wrap">
              <button
                className="primary"
                disabled={r.paused || !r.question}
                onClick={() => one(r.question)}
              >
                重练本题
              </button>
              <button disabled={!r.question} onClick={() => setNote(r.question)}>
                <NotebookPen size={16} />
                笔记与错因
              </button>
              <button
                className="text"
                onClick={() =>
                  run(async () => {
                    await api('/reviews/' + r.parent, {
                      method: 'PUT',
                      body: { archived: !r.archived },
                    });
                    reload();
                    notify('已更新归档状态');
                  })
                }
              >
                {r.archived ? '取消归档' : '手动归档'}
              </button>
            </div>
          </article>
        ))}
      </div>
      {!items.length && (tab !== 'unanswered' || !unanswered.length) && (
        <Empty title="这里还没有题目">
          <p className="muted">认真完成一组练习，系统会逐步建立你的复习安排。</p>
          <Link className="button" to="/practice">
            去练一组
          </Link>
        </Empty>
      )}
      {note && (
        <NoteModal
          q={note}
          onClose={() => {
            setNote(null);
            reload();
          }}
        />
      )}
    </>
  );
}
export function ExamList() {
  const { data, error, reload } = useLoad(() => api('/exams'));
  return (
    <>
      <PageTitle
        title="给自己，一次认真检验。"
        subtitle="随机组卷、限时作答。题目、答案和计分规则在开考时固定。"
        action={
          <Link className="button primary" to="/exams/new">
            <Clock3 size={18} />
            创建计时考试
          </Link>
        }
      />
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : data.length ? (
        <div className="exam-records">
          {data.map((e) => (
            <Link key={e.id} className="card exam-record" to={'/exams/' + e.id}>
              <span className="book-tile">
                <Clock3 />
              </span>
              <div className="grow">
                <h3>{e.name}</h3>
                <p className="muted small">
                  {formatDate(e.start)} · {e.total} 题
                </p>
              </div>
              <div>
                <strong>
                  {e.status === 'submitted' ? `${e.score} / ${e.maxScore} 分` : '正在考试'}
                </strong>
                <p className="muted small">
                  {e.status === 'submitted' ? '查看试卷与解析' : '继续作答'}
                </p>
              </div>
              <ArrowRight size={18} />
            </Link>
          ))}
        </div>
      ) : (
        <Empty title="还没有考试记录">
          <Link className="button primary" to="/exams/new">
            创建第一场考试
          </Link>
        </Empty>
      )}
    </>
  );
}
export function ExamSetup() {
  const [params] = useSearchParams(),
    nav = useNavigate(),
    { run, notify } = useApp(),
    { data, error, reload } = useLoad(() => Promise.all([api('/banks'), api('/templates')]));
  const [v, setV] = useState<any>({
      name: '计时模拟考试',
      bankIds: params.get('bank') ? [params.get('bank')] : [],
      chapters: [],
      types: ['single', 'multi', 'judge'],
      mode: 'time',
      minutes: 30,
      counts: { single: 20, multi: 5, judge: 10 },
      points: { single: 2, multi: 6, judge: 3 },
    }),
    [preview, setPreview] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [save, setSave] = useState(false);
  function change(n) {
    setV(n);
    setPreview(null);
  }
  async function check(e) {
    e.preventDefault();
    setBusy(true);
    await run(async () => setPreview(await api('/exams/preview', { method: 'POST', body: v })));
    setBusy(false);
  }
  async function start() {
    setBusy(true);
    await run(async () => {
      if (save) await api('/templates', { method: 'POST', body: v });
      const e = await api('/exams', {
        method: 'POST',
        body: { ...v, mutationId: crypto.randomUUID() },
      });
      nav('/exams/' + e.id);
    });
    setBusy(false);
  }
  return (
    <>
      <PageTitle
        title="这次，想检验哪些内容？"
        subtitle="先预览实际题量与分值，再开始计时。题量不足会明确提示。"
      />
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <div className="setup-grid">
          <form className="card form-card" onSubmit={check}>
            <h2>组卷设置</h2>
            {data[1].length > 0 && (
              <label>
                套用我的模板
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const t = data[1].find((t) => t.id === e.target.value);
                    if (t) change(t);
                  }}
                >
                  <option value="">选择模板</option>
                  {data[1].map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              考试名称
              <input
                value={v.name}
                maxLength={100}
                onChange={(e) => change({ ...v, name: e.target.value })}
              />
            </label>
            <ScopeFields banks={data[0]} value={v} setValue={change} />
            <label>
              组卷方式
              <select value={v.mode} onChange={(e) => change({ ...v, mode: e.target.value })}>
                <option value="time">给定时间，匹配题量</option>
                <option value="count">给定题量，建议用时</option>
              </select>
            </label>
            {v.mode === 'time' && (
              <label>
                考试时间（分钟）
                <input
                  type="number"
                  min="1"
                  max="300"
                  value={v.minutes}
                  onChange={(e) => change({ ...v, minutes: +e.target.value })}
                />
              </label>
            )}
            <div className="count-table">
              <div>
                <strong>题型</strong>
                <strong>{v.mode === 'time' ? '题量比例' : '道数'}</strong>
                <strong>每题分值</strong>
              </div>
              {Object.keys(typeName).map((t) => (
                <div key={t}>
                  <span>{typeName[t]}</span>
                  <input
                    aria-label={typeName[t] + (v.mode === 'time' ? '比例' : '题数')}
                    type="number"
                    min="0"
                    max="300"
                    disabled={!v.types.includes(t)}
                    value={v.counts[t]}
                    onChange={(e) =>
                      change({ ...v, counts: { ...v.counts, [t]: Math.floor(+e.target.value) } })
                    }
                  />
                  <input
                    aria-label={typeName[t] + '每题分值'}
                    type="number"
                    min="1"
                    max="100"
                    value={v.points[t]}
                    onChange={(e) =>
                      change({ ...v, points: { ...v.points, [t]: +e.target.value } })
                    }
                  />
                </div>
              ))}
            </div>
            {v.mode === 'count' && (
              <label>
                最终考试时长（留空使用建议）
                <input
                  type="number"
                  min="1"
                  max="300"
                  placeholder="按实际题量自动建议"
                  value={v.finalMinutes || ''}
                  onChange={(e) =>
                    change({ ...v, finalMinutes: e.target.value ? +e.target.value : undefined })
                  }
                />
              </label>
            )}
            <label className="check-line">
              <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
              保存为我的组卷模板
            </label>
            <button className="primary wide" disabled={busy || !v.types.length}>
              预览这份试卷
              <ArrowRight size={17} />
            </button>
          </form>
          <aside className="card exam-preview">
            <span className="eyebrow">YOUR EXAM PAPER</span>
            <h2>试卷预览</h2>
            {!preview ? (
              <>
                <div className="paper-icon">
                  <Clock3 size={45} />
                </div>
                <p className="muted">
                  选择范围后预览。时间模式按单选45秒、多选90秒、判断20秒估算，并保留10%的检查时间。
                </p>
              </>
            ) : !preview.ok ? (
              <>
                <div className="notice amber">
                  <AlertCircle />
                  当前范围题量不足
                </div>
                {preview.shortages.map((s) => (
                  <p key={s.type}>
                    {typeName[s.type]}：需要 {s.required}，可用 {s.available}，缺 {s.missing}
                  </p>
                ))}
                <p className="muted">请缩小题量、延长范围或调整题型比例后重新预览。</p>
              </>
            ) : (
              <>
                <div className="big-number">
                  {preview.total}
                  <span>题</span>
                </div>
                <div className="preview-metrics">
                  <span>
                    时长 <strong>{preview.minutes} 分钟</strong>
                  </span>
                  <span>
                    总分 <strong>{preview.maxScore} 分</strong>
                  </span>
                </div>
                {Object.keys(typeName).map((t) => (
                  <p className="row between" key={t}>
                    <span>{typeName[t]}</span>
                    <strong>
                      {preview.counts[t]} 题 × {preview.points[t]} 分
                    </strong>
                  </p>
                ))}
                <p className="muted small">
                  预计作答 {Math.ceil(preview.estimated / 60)} 分钟 · 建议 {preview.suggested}{' '}
                  分钟。开考后按主机时间计时，刷新不会重置。
                </p>
                <button className="primary wide" disabled={busy} onClick={start}>
                  <Play size={17} />
                  确认并开始考试
                </button>
              </>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
export function Stats() {
  const { data: s, error, reload } = useLoad(() => api('/stats'));
  if (!s) return <Loading error={error} reload={reload} />;
  const rate = (r) => (r.total ? Math.round((r.correct / r.total) * 100) + '%' : '—');
  return (
    <>
      <PageTitle
        title="看见自己，一点点的进步。"
        subtitle="首次作答与复习分开统计，避免重复练习掩盖薄弱内容。"
      />
      <div className="stats-grid four">
        {[
          ['已学题目', s.learned + ' / ' + s.total, '按独立作答去重'],
          ['首次正确率', rate(s.first), s.first.total + ' 个独立首次样本'],
          ['复习正确率', rate(s.review), s.review.total + ' 个独立复习样本'],
          ['学习时长', Math.floor(s.duration / 60) + ' 分钟', '累计练习停留时间'],
        ].map(([t, v, n]) => (
          <div className="card metric" key={t}>
            <span className="muted">{t}</span>
            <strong>{v}</strong>
            <small className="muted">{n}</small>
          </div>
        ))}
      </div>
      <section className="card">
        <h2>按章节了解掌握情况</h2>
        <p className="muted">条形进度表示首次独立作答正确率；未作答章节不显示为0分。</p>
        {s.chapters.map((c) => (
          <div className="chapter-stat" key={c.chapter}>
            <div className="row between">
              <strong>{c.chapter}</strong>
              <span>
                {c.attempted ? Math.round((c.correct / c.attempted) * 100) + '%' : '尚无样本'}
              </span>
            </div>
            <div className="progress">
              <i style={{ width: (c.attempted ? (c.correct / c.attempted) * 100 : 0) + '%' }} />
            </div>
            <small className="muted">
              首次样本 {c.attempted} · 可用题 {c.count}
            </small>
          </div>
        ))}
      </section>
    </>
  );
}
