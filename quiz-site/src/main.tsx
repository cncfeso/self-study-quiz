import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useNavigate,
  useLocation,
  Navigate,
} from 'react-router-dom';
import {
  Library,
  PenLine,
  NotebookTabs,
  Timer,
  History,
  Settings,
  X,
  ArrowRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import { api } from './api';
import { Member } from './types';
import './style.css';
import { Ctx, useApp } from './context';
import { Loading, useLoad } from './ui';
import { Practice, Exams } from './Learning';
import { Records, Reviews } from './Records';
import { Study } from './Study';
import { Banks, BankDetail, ImportReview } from './Banks';
import { SettingsPage, AISettings } from './Settings';

function App() {
  const [user, setUser] = useState<Member | null>(null),
    [setup, setSetup] = useState(false),
    [toast, setToast] = useState<any>(null);
  const nav = useNavigate();
  const notify = (text: string, bad = false) => setToast({ text, bad });
  async function run(fn: () => any) {
    try {
      return await fn();
    } catch (e) {
      notify((e as Error).message, true);
      return null;
    }
  }
  const { data, error, reload } = useLoad(() => api('/me'));
  useEffect(() => {
    if (data) {
      setUser(data.user);
      setSetup(data.setup);
    }
  }, [data]);
  useEffect(() => {
    const clear = () => setUser(null);
    window.addEventListener('quiz-session-expired', clear);
    return () => window.removeEventListener('quiz-session-expired', clear);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const clear = () => setToast(null);
    const t = setTimeout(clear, toast.bad ? 7000 : 2450);
    window.addEventListener('pointerdown', clear, { once: true });
    window.addEventListener('keydown', clear, { once: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', clear);
      window.removeEventListener('keydown', clear);
    };
  }, [toast]);
  function signedIn(u) {
    setUser(u);
    setSetup(false);
    nav('/', { replace: true });
  }
  return (
    <Ctx.Provider value={{ user, setUser, setup, notify, run, signedIn }}>
      {!data ? <Loading error={error} reload={reload} /> : user ? <Site key={user.id} /> : <Auth />}
      {toast && (
        <div role={toast.bad ? 'alert' : 'status'} className={'toast ' + (toast.bad ? 'bad' : '')}>
          <span>{toast.text}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)}>
            <X size={17} />
          </button>
        </div>
      )}
    </Ctx.Provider>
  );
}
function Brand() {
  return (
    <span className="brand">
      <img src="/mark.svg" alt="" width="32" height="32" />
      自主刷题
    </span>
  );
}
function Auth() {
  const { setup, signedIn } = useApp(),
    invite = new URLSearchParams(location.search).get('invite');
  const [join, setJoin] = useState(!!invite),
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const create = setup || join;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try {
      const r = await api(setup ? '/setup' : join ? '/register' : '/login', {
        method: 'POST',
        body,
      });
      signedIn(r.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section>
        <Brand />
        <h1>{setup ? '创建本机账号' : join ? '使用邀请口令注册' : '登录'}</h1>
        <p className="muted">
          {setup
            ? '这是这台设备的第一个账号，可以管理题库和成员。'
            : join
              ? '输入管理员发给你的口令，设置自己的用户名和密码。'
              : '用你的账号继续上次的学习。'}
        </p>
        <form onSubmit={submit} className="stack" key={Number(join)}>
          {join && !setup && (
            <label>
              邀请口令
              <input name="token" required defaultValue={invite || ''} />
            </label>
          )}
          <label>
            用户名
            <input
              name="username"
              autoComplete="username"
              required
              autoFocus={
                !(navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches)
              }
              minLength={2}
              maxLength={40}
              placeholder={create ? '2 到 40 个字符' : '请输入用户名'}
            />
          </label>
          <div className="password">
            <label htmlFor="password">密码</label>
            <input
              id="password"
              type={show ? 'text' : 'password'}
              name="password"
              autoComplete={create ? 'new-password' : 'current-password'}
              required
              minLength={create ? 10 : 1}
              maxLength={128}
              placeholder={create ? '至少 10 个字符' : '请输入密码'}
            />
            <button
              type="button"
              className="icon"
              aria-label={show ? '隐藏密码' : '显示密码'}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary tall" disabled={busy}>
            {busy ? '请稍候…' : setup ? '创建账号并进入' : join ? '注册并进入' : '登录'}
            <ArrowRight />
          </button>
        </form>
        {!setup && (
          <button
            className="text"
            onClick={() => {
              setJoin(!join);
              setShow(false);
              setError('');
            }}
          >
            {join ? '已有账号，返回登录' : '我有邀请口令'}
          </button>
        )}
      </section>
    </main>
  );
}
const nav = [
  ['/', '练习', PenLine],
  ['/reviews', '错题本', NotebookTabs],
  ['/exams', '模拟考试', Timer],
  ['/banks', '题库', Library],
  ['/records', '学习记录', History],
] as const;
function Site() {
  const { user } = useApp(),
    { pathname, search } = useLocation();
  const focus = /^\/(practice|exams)\/[\w-]+$/.test(pathname) && !pathname.endsWith('/new');
  const active = (path) =>
    path === '/'
      ? pathname === '/' || pathname === '/practice'
      : pathname.startsWith(path) || (path === '/banks' && pathname.startsWith('/imports'));
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title =
      (focus ? '答题' : nav.find(([url]) => active(url))?.[1] || '设置') + ' · 自主刷题';
  }, [pathname]);
  return (
    <div className={'app' + (focus ? ' focused' : '')}>
      {!focus && (
        <header className="app-bar">
          <div className="bar-inner">
            <Brand />
            <nav aria-label="主导航">
              {nav.map(([url, title, Icon]) => (
                <Link key={url} to={url} aria-current={active(url) ? 'page' : undefined}>
                  <Icon />
                  <span>{title}</span>
                </Link>
              ))}
            </nav>
            <Link
              className="account"
              to="/settings"
              aria-label="账号与设置"
              aria-current={active('/settings') ? 'page' : undefined}
            >
              <span>{user.username}</span>
              <Settings />
            </Link>
          </div>
        </header>
      )}
      <main className="page">
        <Routes key={pathname}>
          <Route path="/" element={<Practice key={search} />} />
          <Route path="/practice" element={<Navigate to={'/' + search} replace />} />
          <Route path="/practice/:id" element={<Study exam={false} />} />
          <Route path="/reviews" element={<Reviews />} />
          <Route path="/exams" element={<Exams key={search} />} />
          <Route path="/exams/new" element={<Navigate to={'/exams' + search} replace />} />
          <Route path="/exams/:id" element={<Study exam />} />
          <Route path="/banks" element={<Banks />} />
          <Route path="/banks/:id" element={<BankDetail />} />
          <Route path="/imports" element={<Navigate to="/banks?add=1" replace />} />
          <Route path="/imports/:id" element={<ImportReview />} />
          <Route path="/records" element={<Records />} />
          <Route path="/stats" element={<Navigate to="/records?view=stats" replace />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/ai" element={<AISettings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
