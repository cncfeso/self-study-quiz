import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  LockKeyhole,
  CheckCircle2,
  Wifi,
  Users,
  Download,
  ShieldCheck,
  Trash2,
  Plus,
  KeyRound,
} from 'lucide-react';
import { api, formatDate } from './api';
import { useApp } from './context';
import { useLoad, Loading, PageTitle } from './ui';

export function AISettings() {
  const { run, notify } = useApp(),
    { data, error, reload } = useLoad(() => api('/ai'));
  const [v, setV] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [test, setTest] = useState('');
  useEffect(() => {
    if (data) {
      setV({ baseUrl: data.baseUrl || '', model: data.model || '', apiKey: '' });
      setDirty(false);
    }
  }, [data]);
  function change(key, value) {
    setV({ ...v, [key]: value });
    setDirty(true);
    setTest('');
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    await run(async () => {
      await api('/ai', { method: 'PUT', body: v });
      await reload();
      setTest('');
      notify('AI配置已保存，请测试连接');
    });
    setBusy(false);
  }
  async function connect() {
    setBusy(true);
    await run(async () => {
      const r = await api('/ai/test', { method: 'POST' });
      setTest(r.text);
      await reload();
      notify('连接测试成功');
    });
    setBusy(false);
  }
  return (
    <>
      <PageTitle
        title="你的 AI，由你连接。"
        subtitle="每个账号独立配置服务与密钥，核心刷题功能无需AI也能使用。"
      />
      {!v ? (
        <Loading error={error} reload={reload} />
      ) : (
        <div className="setup-grid">
          <form className="card form-card" onSubmit={save}>
            <div className="row between">
              <h2>我的模型服务</h2>
              <span className={'pill ' + (data.tested ? '' : 'amber')}>
                {data.tested ? '已测试连接' : data.configured ? '待测试' : '尚未配置'}
              </span>
            </div>
            <label>
              接入协议
              <select value="openai" disabled>
                <option value="openai">OpenAI 兼容 Chat Completions</option>
              </select>
            </label>
            <label>
              API 基础地址
              <input
                type="url"
                required
                placeholder="https://你的服务地址/v1"
                value={v.baseUrl}
                onChange={(e) => change('baseUrl', e.target.value)}
              />
              <small>
                填写服务商给出的基础地址，系统追加 /chat/completions；仅支持公网HTTPS地址。
              </small>
            </label>
            <label>
              模型名称
              <input
                required
                placeholder="填写服务商提供的模型ID"
                value={v.model}
                maxLength={200}
                onChange={(e) => change('model', e.target.value)}
              />
            </label>
            <label>
              API Key
              <input
                aria-label="API Key"
                type="password"
                autoComplete="new-password"
                required={!data.hasKey}
                value={v.apiKey}
                onChange={(e) => change('apiKey', e.target.value)}
                placeholder={data.hasKey ? '已保存，留空保留原密钥' : '输入你的密钥'}
              />
              <small>密钥加密保存在本站主机，保存后不回显。本站主机管理员拥有机器访问权。</small>
            </label>
            <div className="row wrap">
              <button className="primary" disabled={busy}>
                保存配置
              </button>
              <button type="button" disabled={busy || dirty || !data.configured} onClick={connect}>
                {busy ? '连接中…' : '测试已保存配置'}
              </button>
              {data.configured && (
                <button
                  type="button"
                  className="text danger"
                  onClick={() => {
                    if (confirm('删除自己的AI配置与密钥？'))
                      run(async () => {
                        await api('/ai', { method: 'DELETE' });
                        setTest('');
                        reload();
                        notify('已删除AI配置');
                      });
                  }}
                >
                  <Trash2 size={15} />
                  删除配置
                </button>
              )}
            </div>
            {dirty && <p className="small amber-text">修改后请先保存，再测试。</p>}
            {test && (
              <div className="notice">
                <CheckCircle2 size={18} />
                <span>{test}</span>
              </div>
            )}
          </form>
          <aside className="card tip-card">
            <span className="eyebrow">A LITTLE HELP, WHEN YOU NEED IT</span>
            <h2>
              理解答案，
              <br />
              比记住答案更重要。
            </h2>
            <p>提交作答后，可以让AI解释本题、比较选项，再继续追问。AI不会改动题库答案或分数。</p>
            <div className="notice">
              <LockKeyhole size={20} />
              <div>只发送当前题目、你的作答与主动提交的对话。调用费用由你的服务商账户承担。</div>
            </div>
            <p className="muted small">
              支持提供兼容接口的服务商；本地模型、OAuth授权与其他协议可在后续版本增加。请勿填写网页聊天链接。
            </p>
          </aside>
        </div>
      )}
    </>
  );
}
export function SettingsPage() {
  const { user, setUser, run, notify } = useApp(),
    [goal, setGoal] = useState(user.dailyGoal || 20),
    [password, setPassword] = useState(''),
    [current, setCurrent] = useState('');
  async function personalRestore(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (confirm('将备份记录合并到当前账号？同标识记录保留现有版本。'))
      await run(async () => {
        const f = new FormData();
        f.append('file', file);
        const r = await api('/restore/personal', { method: 'POST', body: f });
        notify('已合并 ' + r.count + ' 条记录。缺少题库的复习会暂停。');
      });
    e.target.value = '';
  }
  return (
    <>
      <PageTitle
        title="把学习空间，调成你的样子。"
        subtitle="个人偏好、数据备份，以及朋友一起使用时的管理。"
        action={
          <button
            onClick={() =>
              run(async () => {
                await api('/logout', { method: 'POST' });
                setUser(null);
              })
            }
          >
            退出登录
          </button>
        }
      />
      <div className="settings-grid">
        <section className="card form-card">
          <h2>我的学习偏好</h2>
          <p className="muted">
            {user.username} · {user.role === 'admin' ? '站点管理员' : '学习成员'}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const r = await api('/me', {
                  method: 'PUT',
                  body: { dailyGoal: goal, password, currentPassword: current },
                });
                if (r.passwordChanged) {
                  setUser(null);
                  notify('密码已更新，请重新登录');
                } else {
                  setUser(r.user);
                  notify('学习目标已保存');
                }
                setPassword('');
                setCurrent('');
              });
            }}
          >
            <label>
              每日学习目标（题）
              <input
                type="number"
                min="1"
                max="500"
                value={goal}
                onChange={(e) => setGoal(+e.target.value)}
              />
            </label>
            <details>
              <summary>修改登录密码</summary>
              <label>
                当前密码
                <input
                  type="password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  autoComplete="current-password"
                />
              </label>
              <label>
                新密码（至少10位）
                <input
                  type="password"
                  minLength={10}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </label>
            </details>
            <button className="primary">保存偏好</button>
          </form>
          <Link to="/settings/ai" className="quick-link">
            <KeyRound />
            我的 AI 接入
            <ArrowRight />
          </Link>
        </section>
        <section className="card">
          <h2>我的数据</h2>
          <p className="muted">
            导出独立的学习记录。题库请在题库页面单独导出，AI密钥不包含在备份中。
          </p>
          <div className="row wrap">
            <a className="button" href="/api/v1/export/personal">
              <Download size={16} />
              导出个人记录
            </a>
            <label className="button">
              合并个人记录
              <input type="file" hidden accept=".json" onChange={personalRestore} />
            </label>
          </div>
          <div className="notice">
            <ShieldCheck size={19} />
            <div>
              本站主机保存题库和个人记录。分享给朋友的全新运行包会创建独立站点，学习记录不会自动同步。
            </div>
          </div>
        </section>
        <Feedback />
      </div>
      {user.role === 'admin' && <AdminSettings />}
    </>
  );
}
function Feedback() {
  const { run, notify } = useApp(),
    { data, reload } = useLoad(() => api('/feedback'));
  return (
    <section className="card">
      <h2>题目反馈</h2>
      {!data?.length ? (
        <p className="muted">尚无反馈。题库所有者可在这里处理成员反馈。</p>
      ) : (
        data.map((f) => (
          <div className="feedback-item" key={f.id}>
            <p>{f.text}</p>
            <span className="muted small">
              {formatDate(f.created)} · {f.resolved ? '已处理' : '待处理'}
            </span>
            {!f.resolved && (
              <button
                className="text"
                onClick={() =>
                  run(async () => {
                    await api('/feedback/' + f.id, { method: 'PUT' });
                    notify('已标为处理完成');
                    reload();
                  })
                }
              >
                标为已处理
              </button>
            )}
          </div>
        ))
      )}
    </section>
  );
}
function AdminSettings() {
  const { run, notify, setUser } = useApp(),
    { data, error, reload } = useLoad(() =>
      Promise.all([
        api('/system/network'),
        api('/admin/users'),
        api('/invites'),
        api('/admin/backups'),
      ]),
    );
  const [ip, setIp] = useState(''),
    [working, setWorking] = useState(false);
  useEffect(() => {
    if (data) setIp(data[0].ip || data[0].interfaces?.[0]?.ip || '');
  }, [data]);
  if (!data) return <Loading error={error} reload={reload} />;
  const [network, users, invites, backups] = data;
  async function configure(enabled) {
    setWorking(true);
    await run(async () => {
      await api('/system/network', { method: 'PUT', body: { enabled, ip } });
      await reload();
      notify(enabled ? '局域网HTTPS已启动' : '局域网访问已关闭');
    });
    setWorking(false);
  }
  async function restore(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = prompt(
      '此操作将替换整站数据，并要求所有账号重新登录。系统会先保留当前数据库副本。请输入“恢复整站”确认。',
    );
    if (text === '恢复整站') {
      setWorking(true);
      await run(async () => {
        const f = new FormData();
        f.append('file', file);
        const r = await api('/admin/restore?confirm=RESTORE', { method: 'POST', body: f });
        notify(r.message);
        setUser(null);
      });
      setWorking(false);
    }
    e.target.value = '';
  }
  return (
    <>
      <h2 className="section-title">站点管理</h2>
      <div className="settings-grid">
        <section className="card form-card">
          <div className="row between">
            <h2>
              <Wifi size={20} /> 局域网共享
            </h2>
            <span className="pill">{network.enabled ? '已开启HTTPS' : '仅本机'}</span>
          </div>
          <p className="muted">同一局域网内，朋友用自己的账号访问这台主机；主机需要保持运行。</p>
          <label>
            主机网卡地址
            <select value={ip} onChange={(e) => setIp(e.target.value)}>
              <option value="">选择有效IPv4网卡</option>
              {network.interfaces?.map((i) => (
                <option key={i.ip} value={i.ip}>
                  {i.name} · {i.ip}
                </option>
              ))}
            </select>
          </label>
          <div className="row wrap">
            <button className="primary" disabled={working || !ip} onClick={() => configure(true)}>
              {network.enabled ? '更新地址与证书' : '开启局域网HTTPS'}
            </button>
            {network.enabled && (
              <button disabled={working} onClick={() => configure(false)}>
                关闭局域网
              </button>
            )}
          </div>
          {network.enabled && (
            <div className="network-info">
              <label>
                朋友访问地址
                <input readOnly value={network.url} />
              </label>
              <button
                onClick={() =>
                  navigator.clipboard
                    .writeText(network.url)
                    .then(() => notify('访问地址已复制'))
                    .catch(() => notify('请手动复制访问地址'))
                }
              >
                复制地址
              </button>
              <details>
                <summary>首次访问：证书与连接说明</summary>
                <p>
                  本站使用本机生成的证书。请通过可信方式把证书发给朋友，核对下方SHA-256指纹后，在朋友电脑的“当前用户
                  → 受信任的根证书颁发机构”中导入。网站不会自动安装证书。
                </p>
                <a className="button" href="/api/v1/system/certificate">
                  下载本站证书
                </a>
                <p className="small break">SHA-256：{network.fingerprint}</p>
                <p className="muted small">
                  若Windows防火墙拦截，只对专用网络允许此程序的3443端口。不要配置路由器公网端口映射。更换网卡IP后需重新获取证书。
                </p>
              </details>
            </div>
          )}
        </section>
        <section className="card">
          <h2>
            <Users size={20} /> 邀请朋友加入本站
          </h2>
          <p className="muted">邀请7天有效、仅使用一次。加入后，还需在题库“分享”中授权朋友访问。</p>
          <button
            className="primary"
            onClick={() =>
              run(async () => {
                await api('/invites', { method: 'POST' });
                reload();
              })
            }
          >
            <Plus size={16} />
            生成邀请口令
          </button>
          {invites
            .filter((i) => !i.used && !i.revoked)
            .map((i) => (
              <div className="invite-item" key={i.id}>
                <label>
                  邀请口令
                  <input readOnly value={i.id} />
                </label>
                <p className="small muted">到期 {formatDate(i.expires)}</p>
                <div className="row">
                  <button
                    onClick={() =>
                      navigator.clipboard
                        .writeText((network.url || window.location.origin) + '/?invite=' + i.id)
                        .then(() => notify('邀请链接已复制'))
                        .catch(() => notify('请手动复制口令'))
                    }
                  >
                    复制邀请链接
                  </button>
                  <button
                    className="text danger"
                    onClick={() =>
                      run(async () => {
                        await api('/invites/' + i.id, { method: 'DELETE' });
                        reload();
                      })
                    }
                  >
                    撤销
                  </button>
                </div>
              </div>
            ))}
        </section>
        <section className="card">
          <h2>本站成员</h2>
          {users.map((u) => (
            <div className="member-item" key={u.id}>
              <div>
                <strong>{u.username}</strong>
                <p className="muted small">
                  {u.role === 'admin' ? '管理员' : '成员'} · {u.disabled ? '已停用' : '正常'}
                </p>
              </div>
              <div className="row wrap">
                <button
                  className="text"
                  onClick={() => {
                    const pwd = prompt(
                      '为 ' + u.username + ' 设置新密码（至少10位），请自行通过可信方式告知本人',
                    );
                    if (pwd)
                      run(async () => {
                        await api('/admin/users/' + u.id, {
                          method: 'PUT',
                          body: { password: pwd },
                        });
                        notify('密码已重置，原登录已失效');
                        reload();
                      });
                  }}
                >
                  重置密码
                </button>
                {u.role !== 'admin' && (
                  <button
                    className="text"
                    onClick={() =>
                      run(async () => {
                        await api('/admin/users/' + u.id, {
                          method: 'PUT',
                          body: { disabled: !u.disabled },
                        });
                        reload();
                      })
                    }
                  >
                    {u.disabled ? '启用' : '停用'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
        <section className="card">
          <h2>整站备份与恢复</h2>
          <p className="muted">
            备份包含账号、题库、原文件与学习记录，不包含本机加密主密钥。跨电脑恢复后，成员需重新配置AI密钥。
          </p>
          <div className="row wrap">
            <button
              className="primary"
              disabled={working}
              onClick={async () => {
                setWorking(true);
                await run(async () => {
                  await api('/admin/backups', { method: 'POST' });
                  reload();
                  notify('整站备份已生成');
                });
                setWorking(false);
              }}
            >
              创建整站备份
            </button>
            <label className="button danger">
              恢复整站
              <input hidden disabled={working} type="file" accept=".zip" onChange={restore} />
            </label>
          </div>
          {backups.map((b) => (
            <a key={b.id} className="backup-item" href={'/api/v1/admin/backups/' + b.id}>
              <Download size={16} />
              {formatDate(b.created)} · {(b.size / 1024 / 1024).toFixed(2)}MB
            </a>
          ))}
        </section>
      </div>
    </>
  );
}
