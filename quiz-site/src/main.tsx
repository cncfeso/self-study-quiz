import React, { useState, useEffect, useRef, useContext, createContext, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useNavigate,
  useParams,
  useLocation,
  useSearchParams,
  Navigate,
} from 'react-router-dom';
import {
  Home,
  Library,
  PenLine,
  BookOpen,
  Clock3,
  ChartNoAxesCombined,
  Settings,
  Upload,
  ArrowRight,
  ArrowLeft,
  Check,
  CheckCircle2,
  AlertCircle,
  Plus,
  Search,
  LogOut,
  LockKeyhole,
  Bookmark,
  Files,
  ChevronDown,
  X,
  Download,
  Users,
  Archive,
  Play,
  RotateCcw,
  FileText,
  NotebookPen,
  Wifi,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, typeName, formatDate, confidenceName } from './api';
import { Question, Member } from './types';
import { SourcePdf } from './SourcePdf';
import './style.css';
import { Ctx, useApp } from './context';
import { useLoad, Loading, Empty, Modal, PageTitle } from './ui';
import { PracticeSetup, Study, Reviews, ExamList, ExamSetup, Stats } from './Learning';
import { SettingsPage, AISettings } from './Settings';
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
const pct = (value: any) =>
  value?.total ? Math.round((value.correct / value.total) * 100) + '%' : '—';
function App() {
  const [user, setUser] = useState<Member | null>(null),
    [setup, setSetup] = useState(false),
    [ready, setReady] = useState(false),
    [toast, setToast] = useState<any>(null);
  const notify = (text: string, bad = false) => {
    setToast({ text, bad });
  };
  const run = async (fn: () => any) => {
    try {
      return await fn();
    } catch (e) {
      notify((e as Error).message, true);
      return null;
    }
  };
  useEffect(() => {
    api('/me')
      .then((r) => {
        setUser(r.user);
        setSetup(r.setup);
      })
      .catch((e) => notify(e.message, true))
      .finally(() => setReady(true));
    const clear = () => setUser(null);
    window.addEventListener('quiz-session-expired', clear);
    return () => window.removeEventListener('quiz-session-expired', clear);
  }, []);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(null), 7000);
      return () => clearTimeout(t);
    }
  }, [toast]);
  return (
    <Ctx.Provider value={{ user, setUser, setup, notify, run }}>
      {!ready ? <Loading /> : !user ? <Auth /> : <Site />}
      {toast && (
        <div role="status" className={'toast ' + (toast.bad ? 'bad' : '')}>
          <span>{toast.text}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)}>
            <X size={16} />
          </button>
        </div>
      )}
    </Ctx.Provider>
  );
}
function Auth() {
  const { setUser, setup, run } = useApp();
  const invite = new URLSearchParams(window.location.search).get('invite');
  const [mode, setMode] = useState(invite ? 'register' : 'login'),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    await run(async () => {
      const r = await api(setup ? '/setup' : mode === 'register' ? '/register' : '/login', {
        method: 'POST',
        body: { ...form, token: form.token || invite },
      });
      setUser(r.user);
      window.history.replaceState(null, '', '/');
    });
    setBusy(false);
  }
  return (
    <div className="auth">
      <section className="auth-story">
        <div className="brand">
          <BookOpen /> 自主刷题
        </div>
        <p className="eyebrow">YOUR OWN LEARNING SPACE</p>
        <h1>
          让每一次练习，
          <br />
          都留下进步。
        </h1>
        <p>
          把文档变成题库，把错题变成掌握。
          <br />
          按照自己的节奏，认真学会每一道题。
        </p>
        <div className="auth-points">
          <span>
            <Files /> 原文校对
          </span>
          <span>
            <RotateCcw /> 到期复习
          </span>
          <span>
            <Clock3 /> 计时考试
          </span>
        </div>
        <small>题库与学习数据保存在本站主机上</small>
      </section>
      <section className="auth-form card">
        <span className="pill">本地学习空间</span>
        <h2>
          {setup ? '创建你的学习空间' : mode === 'register' ? '接受邀请，开始学习' : '欢迎回来'}
        </h2>
        <p className="muted">
          {setup
            ? '先创建本站管理员，之后可邀请朋友加入。'
            : '使用自己的账号，保留独立的学习进度。'}
        </p>
        <form onSubmit={submit}>
          {mode === 'register' && !setup && (
            <label>
              邀请口令
              <input name="token" required defaultValue={invite || ''} />
            </label>
          )}
          <label>
            用户名
            <input name="username" autoComplete="username" required minLength={2} maxLength={40} />
          </label>
          <label>
            密码
            <input
              type="password"
              name="password"
              autoComplete={setup || mode === 'register' ? 'new-password' : 'current-password'}
              required
              minLength={setup || mode === 'register' ? 10 : 1}
              maxLength={128}
            />
          </label>
          {setup && <small>密码至少10位；本站没有预置通用密码。</small>}
          <button className="primary wide" disabled={busy}>
            {busy
              ? '请稍候…'
              : setup
                ? '创建管理员并进入'
                : mode === 'register'
                  ? '加入并开始学习'
                  : '登录学习空间'}
            <ArrowRight size={18} />
          </button>
        </form>
        {!setup && (
          <button className="text" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? '我有邀请口令' : '已有账号，返回登录'}
          </button>
        )}
      </section>
    </div>
  );
}
const nav = [
  ['/', '今日', Home],
  ['/banks', '题库', Library],
  ['/practice', '练习', PenLine],
  ['/reviews', '错题与复习', BookOpen],
  ['/exams', '考试', Clock3],
  ['/stats', '统计', ChartNoAxesCombined],
] as const;
function Site() {
  const { user, setUser, run } = useApp(),
    loc = useLocation();
  const focused =
    /^\/(practice|exams)\/[\w-]+$/.test(loc.pathname) && !loc.pathname.endsWith('/new');
  const active = (url: string) =>
    url === '/'
      ? loc.pathname === '/'
      : loc.pathname.startsWith(url) || (url === '/banks' && loc.pathname.startsWith('/imports'));
  return (
    <div className={'app ' + (focused ? 'focused' : '')}>
      {!focused && (
        <aside className="sidebar">
          <Link to="/" className="brand">
            <BookOpen /> 自主刷题
          </Link>
          <div className="space-name">
            我的学习空间 <span className="live-dot" />
          </div>
          <nav>
            {nav.map(([url, title, Icon]) => (
              <Link key={url} to={url} className={active(url) ? 'active' : ''}>
                <Icon size={20} />
                {title}
              </Link>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <Link to="/settings" className={active('/settings') ? 'active' : ''}>
              <Settings size={20} /> 个人与设置
            </Link>
            <span className="muted small">一点一滴，学有所获。</span>
          </div>
        </aside>
      )}
      <main className="main">
        {!focused && (
          <header className="topbar">
            <div className="muted">
              学习 / {nav.find(([url]) => active(url))?.[1] || '个人与设置'}
            </div>
            <div className="row">
              <span className="local-tag">
                <span className="live-dot" /> 本地数据
              </span>
              <span className="avatar">{user.username.slice(0, 1)}</span>
              <span>{user.username}</span>
              <button
                className="icon"
                aria-label="退出登录"
                onClick={() =>
                  run(async () => {
                    await api('/logout', { method: 'POST' });
                    setUser(null);
                  })
                }
              >
                <LogOut size={17} />
              </button>
            </div>
          </header>
        )}
        <div className="page">
          <Routes>
            <Route path="/" element={<Today />} />
            <Route path="/banks" element={<Banks />} />
            <Route path="/banks/:id" element={<BankDetail />} />
            <Route path="/imports" element={<Imports />} />
            <Route path="/imports/:id" element={<ImportReview />} />
            <Route path="/practice" element={<PracticeSetup />} />
            <Route path="/practice/:id" element={<Study exam={false} />} />
            <Route path="/reviews" element={<Reviews />} />
            <Route path="/exams" element={<ExamList />} />
            <Route path="/exams/new" element={<ExamSetup />} />
            <Route path="/exams/:id" element={<Study exam />} />
            <Route path="/stats" element={<Stats />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/ai" element={<AISettings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      {!focused && (
        <nav className="mobile-nav">
          {[
            ['/', '今日', Home],
            ['/banks', '题库', Library],
            ['/reviews', '复习', BookOpen],
            ['/exams', '考试', Clock3],
            ['/settings', '我的', Settings],
          ].map(([url, title, Icon]: any) => (
            <Link key={url} to={url} className={active(url) ? 'active' : ''}>
              <Icon size={20} />
              <span>{title}</span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
function Today() {
  const { data, error, reload } = useLoad(() =>
    Promise.all([api('/stats'), api('/banks'), api('/practices')]),
  );
  if (!data) return <Loading error={error} reload={reload} />;
  const [s, banks, practices] = data,
    p = practices.find((p) => p.status === 'active');
  return (
    <>
      <PageTitle
        title={s.due ? '今天，先把该复习的题做好' : '今天，也向前走一步。'}
        subtitle={new Date().toLocaleDateString('zh-CN', {
          month: 'long',
          day: 'numeric',
          weekday: 'long',
        })}
      />
      <div className="dashboard-grid">
        <div>
          <section className="review-hero">
            <div>
              <span className="pill amber">
                <Clock3 size={16} /> 今日到期
              </span>
              <div className="big-number">
                {s.due}
                <span>题</span>
              </div>
              <p>
                {s.due
                  ? `其中 ${s.overdue} 题逾期，慢慢来，一题一题学会。`
                  : '到期任务已完成，开始新题或巩固薄弱内容。'}
              </p>
            </div>
            <Link className="button primary" to={s.due ? '/practice?filter=due' : '/practice'}>
              {s.due ? '开始今日复习' : '开始自由练习'}
              <ArrowRight size={18} />
            </Link>
          </section>
          <section className="card continue-card">
            <div className="row">
              <FileText size={20} />
              <h3>{p ? '继续上次练习' : '开启一段新的练习'}</h3>
            </div>
            <div className="row between">
              <div>
                <h2>{p ? `已提交 ${p.done} / ${p.total} 题` : '按章节、题型，找到你的节奏。'}</h2>
                <p className="muted">
                  {p
                    ? '进度已保存在本站，可以随时继续。'
                    : '先做一组小练习，再把薄弱内容留给复习。'}
                </p>
              </div>
              <Link className="button" to={p ? '/practice/' + p.id : '/practice'}>
                {p ? '继续练习' : '选择题目'}
                <ArrowRight size={16} />
              </Link>
            </div>
          </section>
          <div className="stats-grid">
            <Metric
              title="今日完成"
              value={`${s.todayDone} / ${s.goal}`}
              suffix="题"
              icon={CheckCircle2}
            />
            <Metric
              title="首次正确率"
              value={pct(s.first)}
              detail={`${s.first.total} 个独立首次样本`}
              icon={ChartNoAxesCombined}
            />
            <Metric title="学习天数" value={s.days} suffix="天" icon={BookOpen} />
          </div>
        </div>
        <aside className="dashboard-aside">
          <section className="card">
            <div className="row between">
              <h3>我的题库</h3>
              <Link to="/banks" className="text">
                全部
              </Link>
            </div>
            {banks.length ? (
              banks.slice(0, 3).map((b) => (
                <Link key={b.id} to={'/banks/' + b.id} className="bank-mini">
                  <strong>{b.name}</strong>
                  {!b.canEdit && <span className="pill">共享</span>}
                  <p className="muted">
                    {b.learned} 已学 / {b.questionCount} 可用
                  </p>
                  <div className="progress">
                    <i
                      style={{
                        width:
                          (b.questionCount
                            ? Math.min(100, (b.learned / b.questionCount) * 100)
                            : 0) + '%',
                      }}
                    />
                  </div>
                </Link>
              ))
            ) : (
              <p className="muted">上传自己的文件，或使用朋友分享给你的题库。</p>
            )}
            <Link className="button wide" to="/imports">
              <Upload size={17} /> 导入题库
            </Link>
          </section>
          <section className="card">
            <h3>快速开始</h3>
            <Link className="quick-link" to="/practice">
              <PenLine />
              章节练习
              <ArrowRight />
            </Link>
            <Link className="quick-link" to="/exams/new">
              <Clock3 />
              计时考试
              <ArrowRight />
            </Link>
            <Link className="quick-link" to="/settings/ai">
              <LockKeyhole />
              我的 AI 服务
              <ArrowRight />
            </Link>
          </section>
          <p className="muted small">
            <ShieldCheck size={14} /> 仅统计你的学习记录；暂停 {s.paused} 题不计入到期数量。
          </p>
        </aside>
      </div>
    </>
  );
}
function Metric({ title, value, suffix, detail, icon: Icon }: any) {
  return (
    <section className="card metric">
      <span className="row muted">
        <Icon size={18} />
        {title}
      </span>
      <strong>
        {value}
        <small>{suffix}</small>
      </strong>
      {detail && <small className="muted">{detail}</small>}
    </section>
  );
}
function Banks() {
  const { user, run, notify } = useApp(),
    nav = useNavigate();
  const { data, error, reload } = useLoad(() => api('/banks'));
  const [query, setQuery] = useState(''),
    [tab, setTab] = useState('all');
  async function restore(e: any) {
    const file = e.target.files[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    await run(async () => {
      const b = await api('/banks/restore', { method: 'POST', body: form });
      notify('题库已恢复为你的私有副本');
      nav('/banks/' + b.id);
    });
    e.target.value = '';
  }
  return (
    <>
      <PageTitle
        title="把资料，变成自己的题库。"
        subtitle="我的题库与朋友分享的内容，在这里整理。"
        action={
          <div className="row">
            <label className="button">
              <Download size={17} />
              恢复题库
              <input hidden type="file" accept=".zip" onChange={restore} />
            </label>
            <Link className="button primary" to="/imports">
              <Plus size={18} />
              导入题库
            </Link>
          </div>
        }
      />
      <div className="toolbar">
        <div className="tabs">
          {[
            ['all', '全部'],
            ['mine', '我的'],
            ['shared', '共享给我'],
          ].map(([v, t]) => (
            <button className={tab === v ? 'active' : ''} onClick={() => setTab(v)} key={v}>
              {t}
            </button>
          ))}
        </div>
        <div className="search">
          <Search size={17} />
          <input placeholder="搜索题库" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <div className="bank-grid">
          {data
            .filter(
              (b) =>
                (tab === 'all' || (tab === 'mine' ? b.owner === user.id : b.owner !== user.id)) &&
                b.name.includes(query),
            )
            .map((b) => (
              <Link
                key={b.id}
                to={'/banks/' + b.id}
                className={'card bank-card ' + (b.archived ? 'archived' : '')}
              >
                <div className="row between">
                  <span className="book-tile">
                    <Library />
                  </span>
                  <span className="pill">
                    {b.archived ? '已归档' : b.canEdit ? '我的题库' : '朋友共享'}
                  </span>
                </div>
                <h2>{b.name}</h2>
                <p className="muted">
                  {b.chapters.length} 个章节 · {b.questionCount} 道可用题
                </p>
                <div className="progress">
                  <i
                    style={{
                      width:
                        (b.questionCount ? Math.min(100, (b.learned / b.questionCount) * 100) : 0) +
                        '%',
                    }}
                  />
                </div>
                <div className="row between small">
                  <span>已独立作答 {b.learned} 题</span>
                  <ArrowRight size={18} />
                </div>
              </Link>
            ))}
        </div>
      )}
      {data && !data.length && (
        <Empty title="还没有题库">
          <Link className="button primary" to="/imports">
            导入第一份文件
          </Link>
        </Empty>
      )}
    </>
  );
}
function QuestionEditor({ q, setQ }: any) {
  function update(k: string, v: any) {
    setQ({ ...q, [k]: v });
  }
  const options =
    q.type === 'judge'
      ? [
          { id: 'true', text: '正确' },
          { id: 'false', text: '错误' },
        ]
      : q.options || [];
  return (
    <div className="editor-fields">
      <div className="form-two">
        <label>
          章节
          <input value={q.chapter || ''} onChange={(e) => update('chapter', e.target.value)} />
        </label>
        <label>
          题型
          <select
            value={q.type}
            onChange={(e) =>
              setQ({
                ...q,
                type: e.target.value,
                answer: [],
                options:
                  e.target.value === 'judge'
                    ? []
                    : q.options?.length
                      ? q.options
                      : [
                          { id: 'A', text: '' },
                          { id: 'B', text: '' },
                        ],
              })
            }
          >
            {Object.entries(typeName).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        题干
        <textarea rows={4} value={q.stem || ''} onChange={(e) => update('stem', e.target.value)} />
      </label>
      {q.type !== 'judge' && (
        <div>
          <div className="row between">
            <label>选项</label>
            <button
              className="text"
              onClick={() =>
                update('options', [...(q.options || []), { id: crypto.randomUUID(), text: '' }])
              }
            >
              ＋添加选项
            </button>
          </div>
          {(q.options || []).map((o: any, i: number) => (
            <div className="option-editor" key={o.id}>
              <b>{String.fromCharCode(65 + i)}</b>
              <textarea
                rows={2}
                value={o.text}
                onChange={(e) =>
                  update(
                    'options',
                    q.options.map((x: any) => (x.id === o.id ? { ...x, text: e.target.value } : x)),
                  )
                }
              />
              <button
                className="icon"
                aria-label="删除选项"
                onClick={() =>
                  setQ({
                    ...q,
                    options: q.options.filter((x: any) => x.id !== o.id),
                    answer: (q.answer || []).filter((x: string) => x !== o.id),
                  })
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      <label>确认答案</label>
      <div className="row wrap">
        {options.map((o: any, i: number) => (
          <label className="choice-chip" key={o.id}>
            <input
              type={q.type === 'multi' ? 'checkbox' : 'radio'}
              name={'answer-' + q.id}
              checked={(q.answer || []).includes(o.id)}
              onChange={() =>
                update(
                  'answer',
                  q.type === 'multi'
                    ? (q.answer || []).includes(o.id)
                      ? q.answer.filter((x: string) => x !== o.id)
                      : [...(q.answer || []), o.id]
                    : [o.id],
                )
              }
            />
            {q.type === 'judge' ? o.text : String.fromCharCode(65 + i)}
          </label>
        ))}
      </div>
      <label>
        答案来源
        <select
          value={q.answerSource || 'manual'}
          onChange={(e) => update('answerSource', e.target.value)}
        >
          <option value="source">原文答案</option>
          <option value="manual">人工确认</option>
        </select>
      </label>
      <label>
        解析（可选）
        <textarea
          rows={3}
          value={q.explanation || ''}
          onChange={(e) => update('explanation', e.target.value)}
        />
      </label>
      <label className="check-line">
        <input
          type="checkbox"
          checked={!!q.mediaRequired}
          onChange={(e) => update('mediaRequired', e.target.checked)}
        />
        本题需要配图（关联完成后才能入库）
      </label>
    </div>
  );
}
function BankDetail() {
  const { id } = useParams(),
    { run, notify } = useApp(),
    nav = useNavigate();
  const { data, error, reload } = useLoad(() =>
    Promise.all([api('/banks'), api('/banks/' + id + '/questions?edit=1'), api('/members')]),
  );
  const [query, setQuery] = useState(''),
    [chapter, setChapter] = useState(''),
    [qtype, setQtype] = useState(''),
    [qstatus, setQstatus] = useState(''),
    [listPage, setListPage] = useState(0),
    [editor, setEditor] = useState<any>(null),
    [sharing, setSharing] = useState(false);
  useEffect(() => setListPage(0), [query, chapter, qtype, qstatus]);
  if (!data) return <Loading error={error} reload={reload} />;
  const [banks, qs, members] = data,
    b = banks.find((x) => x.id === id);
  if (!b) return <Empty title="题库不可访问" />;
  const items = qs.filter(
    (q) =>
      q.stem.includes(query) &&
      (!chapter || q.chapter === chapter) &&
      (!qtype || (qtype === 'favorite' ? q.favorite : q.type === qtype)) &&
      (!qstatus || q.status === qstatus),
  );
  async function save() {
    await run(async () => {
      await api(editor.isNew ? '/banks/' + id + '/questions' : '/questions/' + editor.id, {
        method: editor.isNew ? 'POST' : 'PUT',
        body: editor,
      });
      notify('题目已保存，新任务将使用这个版本');
      setEditor(null);
      reload();
    });
  }
  return (
    <>
      <PageTitle
        title={b.name}
        subtitle={`${qs.length} 道题 · ${b.canEdit ? '我的私有/授权共享题库' : '朋友分享的题库'}${b.archived ? ' · 已归档，暂停新任务' : ''}`}
        action={
          <div className="row wrap">
            {b.canEdit && (
              <>
                <button onClick={() => setSharing(true)}>
                  <Users size={16} />
                  分享
                </button>
                <a className="button" href={'/api/v1/banks/' + id + '/export'}>
                  <Download size={16} />
                  导出
                </a>
                <button
                  onClick={() =>
                    run(async () => {
                      await api('/banks/' + id, { method: 'PUT', body: { archived: !b.archived } });
                      reload();
                    })
                  }
                >
                  <Archive size={16} />
                  {b.archived ? '恢复题库' : '归档'}
                </button>
              </>
            )}
            <Link className="button primary" to={'/practice?bank=' + id}>
              开始练习
              <ArrowRight size={16} />
            </Link>
          </div>
        }
      />
      <div className="toolbar">
        <div className="row">
          <select value={chapter} onChange={(e) => setChapter(e.target.value)}>
            <option value="">全部章节</option>
            {b.chapters.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select aria-label="筛选题型" value={qtype} onChange={(e) => setQtype(e.target.value)}>
            <option value="">全部题型</option>
            <option value="favorite">我的收藏</option>
            {Object.entries(typeName).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选题目状态"
            value={qstatus}
            onChange={(e) => setQstatus(e.target.value)}
          >
            <option value="">全部状态</option>
            <option value="confirmed">可用</option>
            <option value="disabled">已停用</option>
          </select>
          <Link className="button" to={'/exams/new?bank=' + id}>
            <Clock3 size={16} />
            从本题库组卷
          </Link>
        </div>
        <div className="search">
          <Search size={16} />
          <input placeholder="搜索题干" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      {b.canEdit && (
        <button
          className="dashed wide"
          onClick={() =>
            setEditor({
              id: crypto.randomUUID(),
              isNew: true,
              chapter: chapter || '基本要求',
              type: 'single',
              stem: '',
              options: [
                { id: 'A', text: '' },
                { id: 'B', text: '' },
              ],
              answer: [],
              explanation: '',
              media: [],
            })
          }
        >
          <Plus size={18} />
          手动添加题目
        </button>
      )}
      <div className="question-list">
        {items.slice(listPage * 50, (listPage + 1) * 50).map((q, i) => (
          <article className="card question-row" key={q.id}>
            <span className="question-index">{i + 1}</span>
            <div className="grow">
              <h3>{q.stem}</h3>
              <div className="row wrap muted small">
                <span>{q.chapter}</span>
                <span>{typeName[q.type]}</span>
                <span>版本 {q.version}</span>
                {q.status !== 'confirmed' && <span className="pill amber">已停用</span>}
              </div>
            </div>
            {b.canEdit ? (
              <button onClick={() => setEditor({ ...q })}>编辑</button>
            ) : (
              <button
                onClick={() => {
                  const text = prompt('描述题目问题（仅发送给题库所有者）');
                  if (text)
                    run(async () => {
                      await api('/questions/' + q.id + '/feedback', {
                        method: 'POST',
                        body: { text },
                      });
                      notify('问题已提交');
                    });
                }}
              >
                报告问题
              </button>
            )}
          </article>
        ))}
      </div>
      {items.length > 50 && (
        <div className="row between pagination">
          <button disabled={!listPage} onClick={() => setListPage((p) => p - 1)}>
            上一页
          </button>
          <span className="muted small">
            第 {listPage + 1} / {Math.ceil(items.length / 50)} 页 · {items.length} 题
          </span>
          <button
            disabled={(listPage + 1) * 50 >= items.length}
            onClick={() => setListPage((p) => p + 1)}
          >
            下一页
          </button>
        </div>
      )}
      {!items.length && <Empty title="没有符合条件的题目">请先完成导入校对，或调整筛选。</Empty>}
      {editor && (
        <Modal
          title={editor.isNew ? '添加题目' : '编辑题目 · 保存为新版本'}
          onClose={() => setEditor(null)}
        >
          <QuestionEditor q={editor} setQ={setEditor} />
          {!editor.isNew && (
            <label className="check-line">
              <input
                type="checkbox"
                checked={editor.status === 'disabled'}
                onChange={(e) =>
                  setEditor({ ...editor, status: e.target.checked ? 'disabled' : 'confirmed' })
                }
              />
              停用本题（暂停新练习与复习，保留历史）
            </label>
          )}
          <div className="row end">
            <button onClick={() => setEditor(null)}>取消</button>
            <button className="primary" onClick={save}>
              保存题目
            </button>
          </div>
        </Modal>
      )}
      {sharing && (
        <Modal title="分享给指定成员" onClose={() => setSharing(false)}>
          <p className="notice">
            授权成员可查看已入库题目与配图。个人笔记、进度与 AI 配置不会分享。
          </p>
          <ShareForm
            bank={b}
            members={members}
            onDone={() => {
              setSharing(false);
              reload();
            }}
          />
        </Modal>
      )}
    </>
  );
}
function ShareForm({ bank, members, onDone }: any) {
  const [selected, setSelected] = useState(bank.shared || []),
    { user, run, notify } = useApp();
  return (
    <>
      <div className="member-list">
        {members
          .filter((m) => m.id !== user.id)
          .map((m) => (
            <label className="check-line" key={m.id}>
              <input
                type="checkbox"
                checked={selected.includes(m.id)}
                onChange={() =>
                  setSelected(
                    selected.includes(m.id)
                      ? selected.filter((x) => x !== m.id)
                      : [...selected, m.id],
                  )
                }
              />
              {m.username}
            </label>
          ))}
      </div>
      <button
        className="primary wide"
        onClick={() =>
          run(async () => {
            await api('/banks/' + bank.id, { method: 'PUT', body: { shared: selected } });
            notify('共享权限已更新');
            onDone();
          })
        }
      >
        保存分享范围
      </button>
    </>
  );
}
function Imports() {
  const { run, notify } = useApp(),
    nav = useNavigate(),
    { data, reload } = useLoad(() => api('/imports'));
  const [busy, setBusy] = useState(false);
  async function upload(e: any) {
    const file = e.target.files[0];
    if (!file) return;
    setBusy(true);
    await run(async () => {
      const f = new FormData();
      f.append('file', file);
      const j = await api('/imports', { method: 'POST', body: f });
      if (j.duplicate) {
        notify('这份文件已导入，已打开原导入任务');
        if (j.id) nav('/imports/' + j.id);
        else nav('/banks/' + j.bankId);
      } else nav('/imports/' + j.id);
    });
    setBusy(false);
    e.target.value = '';
  }
  return (
    <>
      <PageTitle
        title="让文档里的题目，真正可练。"
        subtitle="先识别，再校对。你确认的内容，才会进入计分题库。"
      />
      <div className="import-steps">
        <span className="active">1 上传文件</span>
        <i />
        <span>2 识别结构</span>
        <i />
        <span>3 对照校对</span>
        <i />
        <span>4 确认入库</span>
      </div>
      <label className={'upload-zone card ' + (busy ? 'disabled' : '')}>
        <span className="upload-icon">
          <Upload size={32} />
        </span>
        <h2>{busy ? '正在上传…' : '选择你的题库文件'}</h2>
        <p>DOCX 或可提取文字的 PDF · 最大20MB</p>
        <span className="button primary">{busy ? '请稍候' : '浏览本机文件'}</span>
        <input
          aria-label="上传题库文件"
          hidden
          disabled={busy}
          type="file"
          accept=".docx,.pdf"
          onChange={upload}
        />
        <small>扫描件 OCR 后续提供 · 上传内容默认仅自己可见</small>
      </label>
      <div className="card notice">
        <ShieldCheck size={20} />
        <div>原文件会保留，识别结果可以逐题修改。遇到缺答案、多空或缺图的题，系统会提示校对。</div>
      </div>
      <h2 className="section-title">最近导入</h2>
      {data?.map((j) => (
        <Link key={j.id} to={'/imports/' + j.id} className="card import-job">
          <FileText />
          <div className="grow">
            <strong>{j.name}</strong>
            <p className="muted small">
              {formatDate(j.created)} · {j.count || 0} 个候选题
            </p>
          </div>
          <span className={'pill ' + (j.status === 'failed' ? 'amber' : '')}>
            {
              {
                queued: '等待识别',
                running: '识别中',
                review: '待校对',
                failed: '识别失败',
                cancelled: '已取消',
              }[j.status]
            }
          </span>
          <ArrowRight size={18} />
        </Link>
      ))}
    </>
  );
}
function ImportReview() {
  const { id } = useParams(),
    { run, notify } = useApp(),
    nav = useNavigate();
  const { data: j, error, reload, setData } = useLoad(() => api('/imports/' + id), [id]);
  const [index, setIndex] = useState(0),
    [q, setQ] = useState<any>(null),
    [filter, setFilter] = useState('all'),
    [mobileTab, setMobileTab] = useState('edit'),
    [bulkAck, setBulkAck] = useState(false),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    if (j && ['queued', 'running'].includes(j.status)) {
      const t = setInterval(reload, 1500);
      return () => clearInterval(t);
    }
  }, [j?.status, reload]);
  const candidates = (j?.candidates || []).sort((a, b) => a.order - b.order);
  const filtered = candidates.filter((c) =>
    filter === 'issues'
      ? c.issues?.length && !c.skipped && !c.published
      : filter === 'pending'
        ? !c.reviewed && !c.published
        : filter === 'reviewed'
          ? c.reviewed && !c.published
          : true,
  );
  const current = filtered[Math.min(index, Math.max(0, filtered.length - 1))];
  useEffect(() => {
    setQ(current ? { ...current } : null);
  }, [current?.id, current?.reviewed, current?.published, j?.completed]);
  if (!j) return <Loading error={error} reload={reload} />;
  const reviewed = candidates.filter((c) => c.reviewed && !c.published && !c.skipped),
    published = candidates.filter((c) => c.published).length;
  async function save(confirm = false) {
    if (!q) return;
    setSaving(true);
    await run(async () => {
      const result = await api('/candidates/' + q.id, {
        method: 'PUT',
        body: { ...q, reviewed: confirm },
      });
      setQ(result);
      await reload();
      if (confirm) {
        if (result.reviewed) {
          notify('本题已确认');
          setIndex((i) => Math.min(i + 1, filtered.length - 1));
        } else notify(result.issues.join('；'), true);
      }
    });
    setSaving(false);
  }
  async function image(file: File) {
    const form = new FormData();
    form.append('file', file);
    await run(async () => {
      const m = await api('/imports/' + id + '/media', { method: 'POST', body: form });
      setQ((old) => ({ ...old, media: [...(old.media || []), { fileId: m.fileId, id: m.id }] }));
      reload();
      notify('配图已上传，请保存当前题目');
    });
  }
  async function bulk() {
    if (!bulkAck) return;
    const clean = filtered.filter((c) => !c.published && !c.skipped && !c.issues?.length);
    if (
      !confirm(
        `确认已抽查当前筛选中的 ${clean.length} 道无异常候选题？此操作只标记已校对，不直接入库。`,
      )
    )
      return;
    setSaving(true);
    await run(async () => {
      await api('/imports/' + id + '/confirm-clean', {
        method: 'POST',
        body: { ids: clean.map((c) => c.id), ack: true },
      });
      await reload();
      notify('批量确认完成，请再选择入库');
    });
    setSaving(false);
  }
  return (
    <>
      <PageTitle
        title="导入题库 · 原文校对"
        subtitle={j.name}
        action={
          <button onClick={() => nav('/banks/' + j.parent)}>
            查看题库
            <ArrowRight size={16} />
          </button>
        }
      />
      <div className="import-steps">
        <span className="done">✓ 上传</span>
        <i />
        <span className={['queued', 'running'].includes(j.status) ? 'active' : 'done'}>识别</span>
        <i />
        <span className={j.status === 'review' ? 'active' : ''}>校对</span>
        <i />
        <span>入库</span>
      </div>
      <div className="card import-summary">
        <div>
          <strong>候选 {candidates.length} 题</strong>
          <span>已入库 {published} 题</span>
          <span>已校对待入库 {reviewed.length} 题</span>
          <span className="amber-text">
            未确认 {candidates.filter((c) => !c.reviewed && !c.published && !c.skipped).length} 题
          </span>
        </div>
        <span className="muted small">
          <LockKeyhole size={14} />
          默认仅自己可见
        </span>
      </div>
      {['queued', 'running'].includes(j.status) ? (
        <div className="card loading">
          <span className="spinner" />
          <h2>正在识别文档结构</h2>
          <p>保留原文件、章节和答案来源。请稍候。</p>
          <button
            onClick={() =>
              run(async () => {
                await api('/imports/' + id + '/cancel', { method: 'POST' });
                reload();
              })
            }
          >
            取消本次识别
          </button>
        </div>
      ) : ['failed', 'cancelled'].includes(j.status) ? (
        <div className="card">
          <h2>识别{j.status === 'failed' ? '遇到问题' : '已取消'}</h2>
          <p className="error">{j.error || '已保留原文件与既有校对结果。'}</p>
          <button
            className="primary"
            onClick={() =>
              run(async () => {
                await api('/imports/' + id + '/retry', { method: 'POST' });
                reload();
              })
            }
          >
            重试识别
          </button>
        </div>
      ) : (
        <>
          {j.warnings?.length > 0 && <div className="notice">{j.warnings.join('；')}</div>}
          {j.unassigned?.length > 0 && (
            <details className="notice">
              <summary>{j.unassigned.length} 个片段未归入题目，点击回查</summary>
              {j.file.blocks
                .filter((b) => j.unassigned.includes(b.id))
                .map((b) => (
                  <p key={b.id}>{b.text}</p>
                ))}
            </details>
          )}
          <div className="mobile-source-tabs">
            <button
              className={mobileTab === 'source' ? 'active' : ''}
              onClick={() => setMobileTab('source')}
            >
              原文
            </button>
            <button
              className={mobileTab === 'edit' ? 'active' : ''}
              onClick={() => setMobileTab('edit')}
            >
              识别结果
            </button>
            <button
              className={mobileTab === 'queue' ? 'active' : ''}
              onClick={() => setMobileTab('queue')}
            >
              待处理
            </button>
          </div>
          <div className={'correction-grid mobile-' + mobileTab}>
            <aside className="card correction-queue">
              <h3>候选与待处理</h3>
              <select
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setIndex(0);
                }}
              >
                <option value="all">全部候选 {candidates.length}</option>
                <option value="issues">带异常提示</option>
                <option value="pending">尚未确认</option>
                <option value="reviewed">已校对待入库</option>
              </select>
              <p className="small muted">当前 {filtered.length} 题</p>
              <div className="candidate-list">
                {filtered.map((c, i) => (
                  <button
                    key={c.id}
                    className={current?.id === c.id ? 'active' : ''}
                    onClick={() => {
                      setIndex(i);
                      setMobileTab('edit');
                    }}
                  >
                    <span>
                      {c.order}. {c.stem.slice(0, 22)}
                    </span>
                    <small>
                      {c.published
                        ? '已入库'
                        : c.skipped
                          ? '已跳过'
                          : c.reviewed
                            ? '已校对'
                            : c.issues?.length
                              ? '需核对'
                              : '未确认'}
                    </small>
                  </button>
                ))}
              </div>
            </aside>
            <section className="card source-panel">
              <div className="row between">
                <h3>原文</h3>
                <a
                  href={'/api/v1/files/' + j.fileId + '/content'}
                  target="_blank"
                  rel="noreferrer"
                  className="text"
                >
                  查看原文件
                </a>
              </div>
              {q &&
                (j.file.format === 'pdf' ? (
                  <SourcePdf
                    fileId={j.fileId}
                    pageNumber={q.source?.[0]?.page || 1}
                    onCrop={image}
                  />
                ) : (
                  <>
                    <p className="muted small">
                      {q.source?.map((s) => '正文段落 ' + s.paragraph).join('、')}（不是页码）
                    </p>
                    <pre className="source-text">{q.sourceText}</pre>
                  </>
                ))}
              {q?.sourceText && (
                <details>
                  <summary>提取文本与来源</summary>
                  <pre className="source-text">{q.sourceText}</pre>
                </details>
              )}
            </section>
            <section className="card edit-panel">
              <h3>识别结果</h3>
              {q ? (
                <>
                  {q.published ? (
                    <div className="notice">
                      <CheckCircle2 />
                      本题已入库，请到题库中修改新版本。
                    </div>
                  ) : (
                    <>
                      {q.issues?.length > 0 && (
                        <div className="notice amber">
                          {q.issues.map((x: string) => (
                            <p key={x}>· {x}</p>
                          ))}
                        </div>
                      )}
                      <QuestionEditor q={q} setQ={setQ} />
                      <label>配图</label>
                      <div className="media-gallery">
                        {(j.file.media || [])
                          .filter((m) => m.supported)
                          .map((m) => (
                            <button
                              key={m.id}
                              className={q.media?.some((x) => x.id === m.id) ? 'selected' : ''}
                              onClick={() =>
                                setQ({
                                  ...q,
                                  media: q.media?.some((x) => x.id === m.id)
                                    ? q.media.filter((x) => x.id !== m.id)
                                    : [...(q.media || []), { fileId: j.fileId, id: m.id }],
                                })
                              }
                            >
                              <img src={'/api/v1/files/' + j.fileId + '/media/' + m.id} />
                              <small>
                                {q.media?.some((x) => x.id === m.id) ? '已关联' : '关联此图'}
                              </small>
                            </button>
                          ))}
                      </div>
                      <label className="button">
                        <Upload size={16} />
                        上传配图
                        <input
                          hidden
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            if (e.target.files?.[0]) image(e.target.files[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <div className="row wrap sticky-editor-actions">
                        <button disabled={saving} onClick={() => save(false)}>
                          暂存
                        </button>
                        <button disabled={saving} className="primary" onClick={() => save(true)}>
                          确认本题并下一题
                        </button>
                        <button
                          className="text"
                          onClick={() =>
                            run(async () => {
                              await api('/candidates/' + q.id, {
                                method: 'PUT',
                                body: { ...q, skipped: true },
                              });
                              reload();
                              setIndex((i) => Math.min(i + 1, filtered.length - 1));
                            })
                          }
                        >
                          跳过
                        </button>
                        <button
                          className="text"
                          onClick={() =>
                            run(async () => {
                              await api('/candidates/' + q.id + '/duplicate', { method: 'POST' });
                              reload();
                              notify('已复制候选，请分别改写成独立完整题');
                            })
                          }
                        >
                          复制拆题
                        </button>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <Empty title="当前筛选没有候选题" />
              )}
            </section>
          </div>
          <section className="card publish-bar">
            <div>
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={bulkAck}
                  onChange={(e) => setBulkAck(e.target.checked)}
                />
                我已抽查当前筛选中的无异常候选
              </label>
              <button disabled={!bulkAck || saving} onClick={bulk}>
                批量标记无异常题为已校对
              </button>
              <p className="small muted">所有候选初始都未确认；异常题必须单独处理。</p>
            </div>
            <button
              className="primary"
              disabled={!reviewed.length || saving}
              onClick={() =>
                run(async () => {
                  const r = await api('/imports/' + id + '/publish', {
                    method: 'POST',
                    body: { ids: reviewed.map((c) => c.id) },
                  });
                  notify(`已入库 ${r.count} 题，其余候选继续保留`);
                  reload();
                })
              }
            >
              确认 {reviewed.length} 题入库
              <ArrowRight size={17} />
            </button>
          </section>
        </>
      )}
    </>
  );
}
