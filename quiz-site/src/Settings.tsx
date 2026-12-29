import { version } from '../package.json';
import { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronRight,
  CheckCircle2,
  Wifi,
  Users,
  Download,
  Trash2,
  Plus,
} from 'lucide-react';
import { api, formatDate } from './api';
import { useApp } from './context';
import { useLoad, Loading, PageTitle, Modal, Back } from './ui';

const presets = {
  deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' },
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' },
};
export function AISettings() {
  const nav = useNavigate(),
    loc = useLocation();
  const { run, notify } = useApp(),
    { data, error, reload } = useLoad(() => api('/ai'));
  const [v, setV] = useState<any>(null),
    [busy, setBusy] = useState(''),
    [dirty, setDirty] = useState(false),
    [test, setTest] = useState('');
  useEffect(() => {
    if (data) {
      const preset = !data.baseUrl
        ? 'deepseek'
        : Object.keys(presets).find(
            (k) => presets[k].baseUrl === data.baseUrl && presets[k].model === data.model,
          ) || 'custom';
      setV({
        preset,
        baseUrl: data.baseUrl || presets.deepseek.baseUrl,
        model: data.model || presets.deepseek.model,
        apiKey: '',
      });
      setDirty(false);
    }
  }, [data]);
  function change(key, value) {
    if (key === 'preset') {
      const config = presets[value] || { baseUrl: '', model: '' };
      setV({ preset: value, baseUrl: config.baseUrl, model: config.model, apiKey: '' });
    } else {
      setV({ ...v, [key]: value, ...(key === 'baseUrl' ? { apiKey: '' } : {}) });
    }
    setDirty(true);
    setTest('');
  }
  async function save(e) {
    e.preventDefault();
    setBusy('save');
    await run(async () => {
      await api('/ai', {
        method: 'PUT',
        body: { baseUrl: v.baseUrl, model: v.model, apiKey: v.apiKey.trim() },
      });
      await reload();
      setTest('');
      notify('AI 讲解已保存，可以返回题目使用');
    });
    setBusy('');
  }
  async function connect() {
    setBusy('test');
    await run(async () => {
      const r = await api('/ai/test', { method: 'POST' });
      setTest(r.text);
      await reload();
      notify('连接测试成功');
    });
    setBusy('');
  }
  return (
    <>
      <div className="compact">
        {loc.state?.backToQuestion ? (
          <button className="text" onClick={() => nav(-1)}>
            <ArrowLeft />
            返回本题
          </button>
        ) : (
          <Back to="/settings">设置</Back>
        )}
        <PageTitle title="AI 讲解设置" subtitle="按需配置，不影响正常答题和评分。" />
        {!v ? (
          <Loading error={error} reload={reload} />
        ) : (
          <div>
            <form className="card form-card" onSubmit={save}>
              <div className="row between">
                <h2>我的模型服务</h2>
                <span className={'pill ' + (data.tested ? '' : 'amber')}>
                  {data.tested ? '已测试连接' : data.configured ? '待测试' : '尚未配置'}
                </span>
              </div>
              <p className="muted">
                练习和考试无需密钥。只有测试连接或主动提问才会请求所选服务，可能产生费用。
              </p>
              <label>
                服务商
                <select value={v.preset} onChange={(e) => change('preset', e.target.value)}>
                  {Object.entries(presets).map(([key, provider]) => (
                    <option key={key} value={key}>
                      {provider.name}
                    </option>
                  ))}
                  <option value="custom">其他兼容服务</option>
                </select>
              </label>
              {v.preset === 'custom' ? (
                <>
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
                </>
              ) : (
                <small>
                  已选 {v.model} · {new URL(v.baseUrl).hostname}
                </small>
              )}
              <label>
                {presets[v.preset]?.name} API Key
                <input
                  aria-label="API Key"
                  type="password"
                  autoComplete="new-password"
                  required={!data.hasKey || v.baseUrl !== data.baseUrl}
                  value={v.apiKey}
                  onChange={(e) => change('apiKey', e.target.value)}
                  placeholder={
                    data.hasKey && v.baseUrl === data.baseUrl
                      ? '已保存，留空保留原密钥'
                      : '粘贴所选服务商的密钥'
                  }
                />
                <small>密钥加密保存在学习主机上，保存后不回显。切换服务地址需要重新填写。</small>
              </label>
              <div className="row wrap">
                <button
                  className={!data.configured || dirty ? 'primary' : ''}
                  disabled={!!busy || !dirty}
                >
                  {busy === 'save' ? '正在保存…' : '保存配置'}
                </button>
                <button
                  type="button"
                  className={!dirty && data.configured ? 'primary' : ''}
                  disabled={!!busy || dirty || !data.configured}
                  onClick={connect}
                >
                  {busy === 'test' ? '连接中…' : '测试连接'}
                </button>
                {data.baseUrl && (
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
          </div>
        )}
      </div>
    </>
  );
}
export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const panel = params.get('section') || 'account';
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
      <div className="collection">
        <PageTitle title="设置" />
        <div className="settings-layout">
          <nav className="pref-menu" aria-label="设置分类">
            {Object.entries({
              account: '账号与目标',
              data: '数据备份',
              feedback: '题目反馈',
              ...(user.role === 'admin' ? { members: '成员管理', network: '局域网共享' } : {}),
            }).map(([id, label]) => (
              <button
                key={id}
                aria-pressed={panel === id}
                onClick={() => setParams({ section: id }, { replace: true })}
              >
                {label}
              </button>
            ))}
            <Link to="/settings/ai">
              AI 讲解
              <ChevronRight />
            </Link>
          </nav>
          <div className="settings-grid">
            {panel === 'account' && (
              <section className="card form-card">
                <div className="row between wrap">
                  <div>
                    <h2>{user.username}</h2>
                    <p className="muted">{user.role === 'admin' ? '管理员' : '成员'}</p>
                  </div>
                  {user.localOnly ? (
                    <span className="pill">本机免登录</span>
                  ) : (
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
                  )}
                </div>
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
                      required
                      max="500"
                      value={goal}
                      onChange={(e) => setGoal(+e.target.value)}
                    />
                  </label>
                  <details>
                    <summary>{user.localOnly ? '为本机账号设置密码' : '修改登录密码'}</summary>
                    {user.localOnly ? (
                      <p className="muted">
                        设置后将关闭免登录。请记住用户名「{user.username}」和密码。
                      </p>
                    ) : (
                      <label>
                        当前密码
                        <input
                          type="password"
                          value={current}
                          onChange={(e) => setCurrent(e.target.value)}
                          autoComplete="current-password"
                        />
                      </label>
                    )}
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
                  <button className="primary" disabled={!password && goal === user.dailyGoal}>
                    {password ? '保存并重新登录' : '保存目标'}
                  </button>
                </form>
              </section>
            )}
            {panel === 'data' && (
              <section className="card form-card">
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
                    <input
                      type="file"
                      className="file-control"
                      accept=".json"
                      onChange={personalRestore}
                    />
                  </label>
                </div>
              </section>
            )}
            {panel === 'feedback' && <Feedback />}
            {user.role === 'admin' && ['network', 'members', 'data'].includes(panel) && (
              <AdminSettings panel={panel} />
            )}
            <p className="muted small version">自主刷题　{version}　·　cncfeso</p>
          </div>
        </div>
      </div>
    </>
  );
}
function Feedback() {
  const { run, notify } = useApp(),
    { data, reload } = useLoad(() => api('/feedback'));
  return (
    <section className="card form-card">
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
function AdminSettings({ panel }) {
  const [reset, setReset] = useState<any>(null),
    [newPassword, setNewPassword] = useState('');
  const { run, notify } = useApp(),
    { data, error, reload } = useLoad(() =>
      Promise.all([
        api('/system/network'),
        api('/admin/users'),
        api('/invites'),
        api('/admin/backups'),
      ]),
    );
  const [restoreFile, setRestoreFile] = useState<File | null>(null),
    [approved, setApproved] = useState(false),
    [ip, setIp] = useState(''),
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
  function selectBackup(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || working) return;
    if (!/\.zip$/i.test(file.name) || file.size > 200 * 1024 * 1024) {
      notify('请选择不超过 200 MB 的整站备份 ZIP。', true);
      return;
    }
    setApproved(false);
    setRestoreFile(file);
  }
  async function restore() {
    if (!restoreFile || !approved || working) return;
    setWorking(true);
    await run(async () => {
      const f = new FormData();
      f.append('file', restoreFile);
      await api('/admin/restore?confirm=RESTORE', { method: 'POST', body: f });
      window.location.replace('/');
    });
    setWorking(false);
    setRestoreFile(null);
  }
  return (
    <>
      {panel === 'network' && (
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
      )}
      {panel === 'members' && (
        <>
          {' '}
          <section className="card form-card">
            <h2>
              <Users size={20} /> 邀请朋友加入本站
            </h2>
            <p className="muted">
              邀请7天有效、仅使用一次。加入后，还需在题库“分享”中授权朋友访问。
            </p>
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
              .filter((i) => !i.used && !i.revoked && i.expires > Date.now())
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
                          .writeText(network.enabled ? network.url + '/?invite=' + i.id : i.id)
                          .then(() => notify(network.enabled ? '邀请链接已复制' : '口令已复制'))
                          .catch(() => notify('请手动复制口令'))
                      }
                    >
                      {network.enabled ? '复制邀请链接' : '复制口令'}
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
          <section className="card form-card">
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
                  {u.role !== 'admin' && (
                    <button
                      className="text"
                      onClick={() => {
                        setReset(u);
                        setNewPassword('');
                      }}
                    >
                      重置密码
                    </button>
                  )}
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
          {reset && (
            <Modal title={'重置 ' + reset.username + ' 的密码'} onClose={() => setReset(null)}>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    await api('/admin/users/' + reset.id, {
                      method: 'PUT',
                      body: { password: newPassword },
                    });
                    notify('密码已重置，原登录已失效');
                    setReset(null);
                    setNewPassword('');
                    reload();
                  });
                }}
              >
                <label>
                  新密码（至少 10 个字符）
                  <input
                    type="password"
                    value={newPassword}
                    required
                    minLength={10}
                    maxLength={128}
                    autoComplete="new-password"
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </label>
                <button className="primary">确认重置密码</button>
              </form>
            </Modal>
          )}
        </>
      )}
      {panel === 'data' && (
        <section className="card form-card">
          <h2>整站备份与恢复</h2>
          <p className="muted">
            备份包含账号、题库、原文件与学习记录，不包含本机加密主密钥。跨设备恢复后，成员需重新配置
            AI 密钥。生成后请点下方记录，将 ZIP 保存到应用外。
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
              <input
                className="file-control"
                disabled={working}
                type="file"
                accept=".zip"
                onChange={selectBackup}
              />
            </label>
          </div>
          {restoreFile && (
            <Modal title="将备份恢复到这台设备？" onClose={() => !working && setRestoreFile(null)}>
              <p className="backup-name">{restoreFile.name}</p>
              <p>当前账号、题库和学习记录将被替换。需要保留的内容请先备份并另存到应用外。</p>
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={working}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                我确认要替换当前数据
              </label>
              <div className="row end wrap">
                <button disabled={working} onClick={() => setRestoreFile(null)}>
                  取消
                </button>
                <button className="danger" disabled={working || !approved} onClick={restore}>
                  {working ? '正在恢复…' : '替换并恢复'}
                </button>
              </div>
            </Modal>
          )}
          {backups.map((b) => (
            <a key={b.id} className="backup-item" href={'/api/v1/admin/backups/' + b.id}>
              <Download size={16} />
              {formatDate(b.created)} · {(b.size / 1024 / 1024).toFixed(2)}MB
            </a>
          ))}
        </section>
      )}
    </>
  );
}
