import { Component, type ReactNode, useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  FileUp,
  Plus,
  Archive,
  Upload,
  Download,
  CheckCircle2,
  FileText,
  FileArchive,
  Users,
  Search,
  X,
  ArrowRight,
  ChevronRight,
  Ellipsis,
  Pencil,
  Library,
  FilePenLine,
} from 'lucide-react';
import { api, typeName } from './api';
import { useApp } from './context';
import { useLoad, Loading, Empty, PageTitle, Modal, Back, FeedbackDialog } from './ui';

const SourcePdf = lazy(() =>
  import('./SourcePdf').then((module) => ({ default: module.SourcePdf })),
);
// A damaged PDF or unavailable rendering API should never hide the editor.
class PdfBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="notice" role="status">
        暂时无法预览原页。可以展开下方的提取文本，或下载原文件对照校对。
      </p>
    ) : (
      this.props.children
    );
  }
}

function AddBank() {
  const { run, notify } = useApp(),
    nav = useNavigate(),
    file = useRef<HTMLInputElement>(null),
    zip = useRef<HTMLInputElement>(null);
  const [mode, set] = useState('file'),
    [busy, setBusy] = useState(false),
    [drag, setDrag] = useState(false),
    [name, setName] = useState('');
  async function upload(input: File, restore = false) {
    if (!input || busy) return;
    if (input.size > 20 * 1024 * 1024) {
      notify('文件超过 20 MB，请拆分后再试。', true);
      return;
    }
    if (!(restore ? /\.zip$/i : /\.(docx|pdf)$/i).test(input.name)) {
      notify(restore ? '请选择导出的题库 ZIP 文件。' : '请选择 DOCX 或文字型 PDF 文件。', true);
      return;
    }
    setBusy(true);
    await run(async () => {
      const f = new FormData();
      f.append('file', input);
      const j = await api(restore ? '/banks/restore' : '/imports', { method: 'POST', body: f });
      if (restore) {
        notify('已恢复为独立题库');
        nav('/banks/' + j.id, { replace: true });
        return;
      }
      if (j.duplicate) notify('这份文件已导入，已打开原记录');
      nav(j.id ? '/imports/' + j.id : '/banks/' + j.bankId, {
        replace: location.search === '?add=1',
      });
    });
    setBusy(false);
  }
  if (mode === 'manual')
    return (
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await run(async () => {
            const b = await api('/banks', { method: 'POST', body: { name: name.trim() } });
            nav('/banks/' + b.id + '?new=1');
          });
          setBusy(false);
        }}
      >
        <label>
          题库名称
          <input
            value={name}
            required
            autoFocus
            maxLength={100}
            placeholder="例如 大学英语"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="row end">
          <button type="button" onClick={() => set('file')}>
            返回
          </button>
          <button className="primary" disabled={!name.trim() || busy}>
            创建并添加题目
          </button>
        </div>
      </form>
    );
  return (
    <div className="add-bank">
      <div
        className={'drop-area' + (drag ? ' drag' : '')}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          upload(e.dataTransfer.files[0]);
        }}
      >
        <FileUp size={36} />
        <h2>导入题库</h2>
        <p>
          <span className="drag-hint">拖入文件，或点击下方按钮选择。</span>支持 DOCX 和文字型
          PDF，最大 20 MB。
        </p>
        <button className="primary tall" disabled={busy} onClick={() => file.current?.click()}>
          {busy ? '正在导入…' : '选择文件'}
          <ArrowRight />
        </button>
        <input
          hidden
          aria-label="上传题库文件"
          ref={file}
          type="file"
          accept=".docx,.pdf"
          onChange={(e) => {
            upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <details>
          <summary>查看文档格式示例</summary>
          <pre className="source-text">
            1. 一年有多少个月？（B）{'\n'}A. 10 个月{'\n'}B. 12 个月{'\n\n'}2. 一小时有 60
            分钟。（√）
          </pre>
          <p>
            每道题用题号开头，选项分行。识别后可以对照原文修改、补图并确认答案。扫描件请先转成可复制的文字。
          </p>
        </details>
      </div>
      <div className="row wrap alt-add">
        <button className="text" disabled={busy} onClick={() => set('manual')}>
          <FilePenLine />
          手动建题库
        </button>
        <button className="text" disabled={busy} onClick={() => zip.current?.click()}>
          <FileArchive />从 ZIP 恢复题库
        </button>
        <input
          hidden
          type="file"
          aria-label="恢复题库"
          ref={zip}
          accept=".zip"
          onChange={(e) => {
            upload(e.target.files?.[0], true);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
function jobLabel(j) {
  if (!j) return '';
  if (j.status === 'review')
    return j.pending
      ? '待校对 ' + j.pending + ' 题'
      : j.ready
        ? '待入库 ' + j.ready + ' 题'
        : !j.count
          ? '未识别出题目'
          : '';
  return (
    { failed: '识别失败', queued: '等待识别', running: '识别中', cancelled: '识别已取消' }[
      j.status
    ] || ''
  );
}
export function StartBank({ banks, jobs }) {
  const job = jobs.find((j) => jobLabel(j) && !banks.find((b) => b.id === j.parent)?.archived);
  const manual = banks.find((b) => b.canEdit && !b.archived);
  if (!job && !manual && !banks.length)
    return (
      <div className="first-start card">
        <AddBank />
      </div>
    );
  const retry = job && ['failed', 'cancelled'].includes(job.status);
  return (
    <section className="card resume">
      <p className="muted">
        {job ? jobLabel(job) : manual ? '还没有可用题目' : '暂无可练习的题库'}
      </p>
      <h2>{job?.name || manual?.name || '请先添加题目或恢复已归档的题库'}</h2>
      <Link
        className="button primary tall"
        to={job ? '/imports/' + job.id : manual ? '/banks/' + manual.id : '/banks'}
      >
        {job
          ? retry
            ? '重新识别'
            : job.status === 'review'
              ? '继续校对'
              : '查看进度'
          : manual
            ? '管理题目'
            : '打开题库'}
        <ArrowRight />
      </Link>
    </section>
  );
}
export function Banks() {
  const [params, setParams] = useSearchParams(),
    [query, setQuery] = useState(''),
    [scope, setScope] = useState('all');
  const { data, error, reload } = useLoad(() => Promise.all([api('/banks'), api('/imports')]));
  const add = params.has('add');
  useEffect(() => {
    if (!data?.[1].some((j) => ['running', 'queued'].includes(j.status))) return;
    const t = setTimeout(reload, 1800);
    return () => clearTimeout(t);
  }, [data]);
  if (!data) return <Loading error={error} reload={reload} />;
  const [banks, jobs] = data;
  const shown = banks.filter(
    (b) =>
      (scope === 'archived'
        ? b.archived
        : !b.archived && (scope === 'all' || (scope === 'mine' ? b.canEdit : !b.canEdit))) &&
      b.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="collection">
      <PageTitle
        title="题库"
        action={
          !!banks.length && (
            <button className="primary" onClick={() => setParams({ add: '1' })}>
              <Plus />
              添加题库
            </button>
          )
        }
      />
      {!banks.length ? (
        <div className="first-start card">
          <AddBank />
        </div>
      ) : (
        <>
          <div className="toolbar">
            <div className="tabs">
              {[
                ['all', '全部'],
                ['mine', '我的'],
                ['shared', '共享给我'],
                ['archived', '已归档'],
              ].map(([k, t]) => (
                <button key={k} aria-pressed={scope === k} onClick={() => setScope(k)}>
                  {t}
                </button>
              ))}
            </div>
            <div className="search">
              <Search />
              <input
                type="search"
                aria-label="搜索题库"
                placeholder="搜索题库"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <div className="card list">
            {shown.map((b) => {
              const job = jobs.find((j) => j.parent === b.id),
                pending = !b.archived && jobLabel(job);
              return (
                <div className="bank-line" key={b.id}>
                  <Link className="list-link" to={'/banks/' + b.id}>
                    <Library />
                    <div className="grow">
                      <h3>{b.name}</h3>
                      <p className="muted small">
                        {b.canEdit ? '' : '共享 · '}
                        {b.questionCount} 题可用 · 已练 {b.learned} 题
                        {b.archived ? ' · 已归档' : ''}
                      </p>
                    </div>
                    <ChevronRight />
                  </Link>
                  {pending && (
                    <Link className="button" to={'/imports/' + job.id}>
                      {pending}
                      <ArrowRight />
                    </Link>
                  )}
                </div>
              );
            })}
            {!shown.length && (
              <Empty title={query ? '没有匹配的题库' : '这里还没有题库'}>
                {query && (
                  <button className="text" onClick={() => setQuery('')}>
                    清空搜索
                  </button>
                )}
              </Empty>
            )}
          </div>
        </>
      )}
      {add && !!banks.length && (
        <Modal title="添加题库" onClose={() => setParams({}, { replace: true })}>
          <AddBank />
        </Modal>
      )}
    </div>
  );
}
function newQuestion(chapter = '') {
  return {
    id: crypto.randomUUID(),
    isNew: true,
    chapter: chapter || '未分类',
    type: 'single',
    stem: '',
    options: [
      { id: 'A', text: '' },
      { id: 'B', text: '' },
    ],
    answer: [],
    explanation: '',
    media: [],
  };
}
function QuestionEditor({ q, setQ, imported = true }: any) {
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
        <textarea rows={2} value={q.stem || ''} onChange={(e) => update('stem', e.target.value)} />
      </label>
      {q.type !== 'judge' && (
        <div>
          <div className="row between">
            <label>选项</label>
            <button
              className="text"
              disabled={options.length >= 20}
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
                rows={1}
                aria-label={'选项 ' + String.fromCharCode(65 + i)}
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
                aria-label={'删除选项 ' + String.fromCharCode(65 + i)}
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
      {imported && (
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
      )}
      <label>
        解析（可选）
        <textarea
          rows={3}
          value={q.explanation || ''}
          onChange={(e) => update('explanation', e.target.value)}
        />
      </label>
      {(imported || q.media?.length > 0) && (
        <label className="check-line">
          <input
            type="checkbox"
            checked={!!q.mediaRequired}
            onChange={(e) => update('mediaRequired', e.target.checked)}
          />
          本题需要配图
        </label>
      )}
    </div>
  );
}
export function BankDetail() {
  const { id } = useParams(),
    { run, notify } = useApp(),
    [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad(
    () =>
      Promise.all([
        api('/banks'),
        api('/banks/' + id + '/questions?edit=1'),
        api('/members'),
        api('/imports'),
      ]),
    [id],
  );
  const [query, setQuery] = useState(''),
    [chapter, setChapter] = useState(''),
    [type, setType] = useState(''),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(0);
  const [editor, setEditor] = useState<any>(params.has('new') ? newQuestion() : null),
    [edited, setEdited] = useState(false),
    [panel, setPanel] = useState(''),
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState('');
  useEffect(() => setPage(0), [query, chapter, type, status]);
  if (!data)
    return (
      <>
        <Back to="/banks">题库</Back>
        <Loading error={error} reload={reload} />
      </>
    );
  const [banks, qs, members, jobs] = data,
    b = banks.find((x) => x.id === id),
    job = jobs.find((j) => j.parent === id);
  if (!b)
    return (
      <Empty title="无法访问题库">
        <Link to="/banks">返回题库</Link>
      </Empty>
    );
  const availableTypes = new Set(qs.map((q) => q.type));
  const favorites = qs.some((q) => q.favorite);
  const items = qs
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .filter(
      (q) =>
        q.stem.toLowerCase().includes(query.trim().toLowerCase()) &&
        (!chapter || q.chapter === chapter) &&
        (!type || (type === 'favorite' ? q.favorite : q.type === type)) &&
        (!status || status === q.status),
    );
  function updateEditor(next) {
    setEdited(true);
    setEditor(next);
  }
  function closeEditor() {
    setEdited(false);
    setEditor(null);
    if (params.has('new')) setParams({}, { replace: true });
  }
  async function save() {
    setBusy(true);
    await run(async () => {
      await api(editor.isNew ? '/banks/' + id + '/questions' : '/questions/' + editor.id, {
        method: editor.isNew ? 'POST' : 'PUT',
        body: editor,
      });
      notify('题目已保存');
      closeEditor();
      setPage(0);
      await reload();
    });
    setBusy(false);
  }
  async function update(body) {
    await run(async () => {
      await api('/banks/' + id, { method: 'PUT', body });
      setPanel('');
      await reload();
      notify('题库已更新');
    });
  }
  return (
    <div className="collection bank-detail">
      <Back to="/banks">题库</Back>
      <PageTitle
        title={b.name}
        subtitle={
          (b.archived ? '已归档 · ' : b.canEdit ? '' : '共享给我 · ') +
          (b.questionCount === qs.length
            ? '共 ' + qs.length + ' 题'
            : b.questionCount + ' 题可用，共 ' + qs.length + ' 题')
        }
        action={
          <div className="row wrap">
            {b.canEdit && (
              <button onClick={() => setPanel('manage')}>
                <Ellipsis />
                管理
              </button>
            )}
            {b.canEdit && !b.archived && (
              <button
                className={b.questionCount ? '' : 'primary'}
                onClick={() => setEditor(newQuestion(chapter))}
              >
                <Plus />
                添加题目
              </button>
            )}
            {b.canEdit && b.archived && (
              <button className="primary" onClick={() => update({ archived: false })}>
                取消归档
              </button>
            )}
            {!b.archived && !!b.questionCount && (
              <Link className="button primary" to={'/?bank=' + id}>
                练习此题库
                <ArrowRight />
              </Link>
            )}
          </div>
        }
      />
      {job && !!jobLabel(job) && !b.archived && (
        <Link className="notice between" to={'/imports/' + job.id}>
          {jobLabel(job)}
          <span>查看导入进度 →</span>
        </Link>
      )}
      {!!qs.length && (
        <div className="toolbar filters">
          <div className="search">
            <Search />
            <input
              aria-label="搜索题干"
              type="search"
              placeholder="搜索题干"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {(b.chapters.length > 1 || chapter) && (
            <select
              aria-label="筛选章节"
              value={chapter}
              onChange={(e) => setChapter(e.target.value)}
            >
              <option value="">全部章节</option>
              {b.chapters.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          {(availableTypes.size > 1 || favorites || type) && (
            <select aria-label="筛选题型" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">全部题型</option>
              {(favorites || type === 'favorite') && <option value="favorite">我的收藏</option>}
              {Object.entries(typeName)
                .filter(([k]) => availableTypes.has(k) || k === type)
                .map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
            </select>
          )}
          {(status || qs.some((q) => q.status === 'disabled')) && (
            <select
              aria-label="筛选状态"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">全部状态</option>
              <option value="confirmed">可用</option>
              <option value="disabled">已停用</option>
            </select>
          )}
        </div>
      )}
      <div className="card list">
        {items.slice(page * 50, page * 50 + 50).map((q, i) => (
          <article className="question-row" key={q.id}>
            <span className="question-index">{page * 50 + i + 1}</span>
            <div className="grow">
              <h3>{q.stem}</h3>
              <p className="muted small">
                {q.chapter} · {typeName[q.type]}
                {q.favorite ? ' · 已收藏' : ''}
                {q.status !== 'confirmed' ? ' · 已停用' : ''}
              </p>
            </div>
            {b.canEdit ? (
              <button className="text" onClick={() => setEditor(q)}>
                编辑
              </button>
            ) : (
              <button className="text" onClick={() => setFeedback(q.id)}>
                反馈
              </button>
            )}
          </article>
        ))}
        {!items.length && (
          <Empty title={qs.length ? '没有匹配的题目' : '暂无题目'}>
            {!!qs.length && (
              <button
                className="text"
                onClick={() => {
                  setQuery('');
                  setType('');
                  setChapter('');
                  setStatus('');
                }}
              >
                清空筛选
              </button>
            )}
          </Empty>
        )}
      </div>
      {items.length > 50 && (
        <div className="row between pagination">
          <button
            disabled={!page}
            onClick={() => {
              setPage(page - 1);
              window.scrollTo(0, 0);
            }}
          >
            上一页
          </button>
          <span>
            {page + 1} / {Math.ceil(items.length / 50)}
          </span>
          <button
            disabled={page * 50 + 50 >= items.length}
            onClick={() => {
              setPage(page + 1);
              window.scrollTo(0, 0);
            }}
          >
            下一页
          </button>
        </div>
      )}
      {editor && b.canEdit && (
        <Modal
          title={editor.isNew ? '添加题目' : '编辑题目'}
          dirty={edited}
          onClose={() => {
            if (!busy) closeEditor();
          }}
        >
          <QuestionEditor q={editor} setQ={updateEditor} imported={false} />
          {!editor.isNew && (
            <label className="check-line">
              <input
                type="checkbox"
                checked={editor.status === 'disabled'}
                onChange={(e) =>
                  updateEditor({ ...editor, status: e.target.checked ? 'disabled' : 'confirmed' })
                }
              />
              停用本题，保留历史作答
            </label>
          )}
          <div className="row end modal-actions">
            <button
              disabled={busy}
              onClick={() => {
                if (!edited || confirm('修改尚未保存，确定要放弃吗？')) closeEditor();
              }}
            >
              取消
            </button>
            <button className="primary" disabled={busy} onClick={save}>
              保存题目
            </button>
          </div>
        </Modal>
      )}
      {feedback && <FeedbackDialog id={feedback} close={() => setFeedback('')} />}
      {panel && (
        <Modal
          title={
            { manage: '管理题库', rename: '重命名', share: '分享给成员', archive: '归档题库' }[
              panel
            ]
          }
          onClose={() => setPanel('')}
        >
          {panel === 'manage' && (
            <div className="menu-list">
              <button
                onClick={() => {
                  setName(b.name);
                  setPanel('rename');
                }}
              >
                <Pencil />
                重命名
              </button>
              {job && !jobLabel(job) && (
                <Link to={'/imports/' + job.id}>
                  <FileText />
                  查看导入原文
                </Link>
              )}
              <button onClick={() => setPanel('share')}>
                <Users />
                分享给成员
              </button>
              <a href={'/api/v1/banks/' + id + '/export'} download>
                <Download />
                导出题库 ZIP
              </a>
              {!b.archived && (
                <button onClick={() => setPanel('archive')}>
                  <Archive />
                  归档题库
                </button>
              )}
            </div>
          )}
          {panel === 'archive' && (
            <>
              <p>
                归档后，这个题库会暂停练习、组卷和复习。历史记录仍会保留，可以在「已归档」中恢复。
              </p>
              <div className="row end">
                <button onClick={() => setPanel('')}>取消</button>
                <button className="primary" onClick={() => update({ archived: true })}>
                  确认归档
                </button>
              </div>
            </>
          )}
          {panel === 'rename' && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                update({ name: name.trim() });
              }}
            >
              <label>
                题库名称
                <input
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button className="primary" disabled={!name.trim()}>
                保存名称
              </button>
            </form>
          )}
          {panel === 'share' && (
            <>
              <p className="muted">仅分享题目与配图，不分享个人笔记、记录和 AI 设置。</p>
              <ShareForm
                bank={b}
                members={members}
                onDone={() => {
                  setPanel('');
                  reload();
                }}
              />
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
function ShareForm({ bank, members, onDone }: any) {
  const [selected, setSelected] = useState(bank.shared || []),
    { user, run, notify } = useApp();
  if (!members.some((m) => m.id !== user.id))
    return <p className="notice">还没有其他成员。请先由管理员在设置中邀请成员注册。</p>;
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
export function ImportReview() {
  const { id } = useParams(),
    { run, notify } = useApp(),
    nav = useNavigate();
  const { data: j, error, reload } = useLoad(() => api('/imports/' + id), [id]);
  const [q, setQ] = useState<any>(null),
    [filter, setFilter] = useState('all'),
    [mobileTab, setMobileTab] = useState('edit'),
    [bulkOpen, setBulkOpen] = useState(false),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    if (j && ['queued', 'running'].includes(j.status)) {
      const t = setInterval(reload, 1500);
      return () => clearInterval(t);
    }
  }, [j?.status, reload]);
  const [selected, select] = useState(''),
    [changed, dirty] = useState(false);
  useEffect(() => {
    if (!changed) return;
    document.body.dataset.closeWarning = '当前题目尚未保存，确定退出？';
    return () => {
      delete document.body.dataset.closeWarning;
    };
  }, [changed]);
  useEffect(() => {
    if (!changed) return;
    const guard = (e: MouseEvent) => {
      if (
        (e.target as HTMLElement).closest('a[href]:not([download])') &&
        !confirm('当前题目尚未保存，放弃修改并离开？')
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', guard, true);
    return () => document.removeEventListener('click', guard, true);
  }, [changed]);
  const candidates = [...(j?.candidates || [])].sort((a, b) => a.order - b.order);
  const pending = (c) => !c.reviewed && !c.published && !c.skipped;
  const reviewed = candidates.filter((c) => c.reviewed && !c.published && !c.skipped);
  const published = candidates.filter((c) => c.published).length;
  const filtered = candidates.filter((c) =>
    filter === 'issues'
      ? pending(c) && c.issues?.length
      : filter === 'pending'
        ? pending(c)
        : filter === 'reviewed'
          ? reviewed.includes(c)
          : filter === 'skipped'
            ? c.skipped
            : true,
  );
  const current =
    filtered.find((c) => c.id === selected) ||
    filtered.find(pending) ||
    filtered.find((c) => !c.published && !c.skipped) ||
    filtered[0];
  const clean = filtered.filter((c) => pending(c) && !c.issues?.length);
  const remaining = candidates.filter(pending).length;
  const active = j && ['queued', 'running'].includes(j.status);
  useEffect(() => {
    setQ(current ? { ...current } : null);
    dirty(false);
    document.querySelector('.edit-panel')?.scrollTo(0, 0);
  }, [current?.id, current?.reviewed, current?.published, current?.skipped, j?.completed]);
  useEffect(() => {
    if (!changed) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);
  if (!j)
    return (
      <>
        <Back to="/banks">题库</Back>
        <Loading error={error} reload={reload} />
      </>
    );
  function edit(next) {
    dirty(true);
    setQ(next);
  }
  function canSwitch() {
    return !saving && (!changed || confirm('本题还有未保存的修改，放弃修改并切换？'));
  }
  async function save(action) {
    if (!q || saving) return;
    setSaving(true);
    await run(async () => {
      const result = await api('/candidates/' + q.id, {
        method: 'PUT',
        body: { ...q, reviewed: action === 'confirm', skipped: action === 'skip' },
      });
      setQ(result);
      dirty(false);
      await reload();
      if (action === 'draft') notify('已暂存，还需确认后入库');
      else if (action === 'confirm' && !result.reviewed) notify(result.issues.join('，'), true);
      else {
        const i = filtered.indexOf(current),
          next = [...filtered.slice(i + 1), ...filtered.slice(0, i)].find(pending);
        select(next?.id || q.id);
        notify(
          action === 'skip'
            ? '已跳过，可在「已跳过」中恢复'
            : next
              ? '已确认，正在校对下一题'
              : '校对完成，请确认入库',
        );
        if (!next) {
          setFilter('all');
          window.scrollTo(0, 0);
        } else if (window.innerWidth < 960)
          document.querySelector('.mobile-source-tabs')?.scrollIntoView();
      }
    });
    setSaving(false);
  }
  async function image(file: File) {
    const form = new FormData();
    form.append('file', file);
    await run(async () => {
      const m = await api('/imports/' + id + '/media', { method: 'POST', body: form });
      dirty(true);
      setQ((old) => ({ ...old, media: [...(old.media || []), { fileId: m.fileId, id: m.id }] }));
      reload();
      notify('配图已上传，请保存当前题目');
    });
  }
  async function bulk() {
    if (!clean.length || saving || changed) return;
    setSaving(true);
    await run(async () => {
      const r = await api('/imports/' + id + '/confirm-clean', {
        method: 'POST',
        body: { ids: clean.map((c) => c.id), ack: true },
      });
      await reload();
      setBulkOpen(false);
      setFilter('all');
      select('');
      notify('已确认 ' + r.count + ' 题，请点击入库');
    });
    setSaving(false);
  }
  async function publish() {
    if (saving || changed || !reviewed.length) return;
    setSaving(true);
    await run(async () => {
      const r = await api('/imports/' + id + '/publish', {
        method: 'POST',
        body: { ids: reviewed.map((c) => c.id) },
      });
      if (!remaining) {
        nav('/?bank=' + r.bankId, { replace: true, state: { imported: r.count } });
      } else {
        await reload();
        setFilter('pending');
        select('');
        notify('已入库 ' + r.count + ' 题，还有 ' + remaining + ' 题待校对');
      }
    });
    setSaving(false);
  }
  return (
    <div className="import-review">
      <Back to="/banks">题库</Back>
      <PageTitle
        title={active ? '识别文档' : j.status === 'review' ? '校对题目' : '导入题库'}
        subtitle={j.name}
        action={
          !!published && (
            <Link className="button" to={'/banks/' + j.parent}>
              查看题库
              <ArrowRight />
            </Link>
          )
        }
      />
      {j.status === 'review' && (
        <div className="import-summary">
          <p>
            <span>共 {candidates.length} 题</span>
            <strong>待校对 {remaining}</strong>
            <span>待入库 {reviewed.length}</span>
            <span>已入库 {published}</span>
          </p>
          <div className="row wrap">
            {!!clean.length && (
              <button disabled={changed || saving} onClick={() => setBulkOpen(true)}>
                批量确认 {clean.length} 题
              </button>
            )}
            {!!reviewed.length && (
              <button className="primary" disabled={saving || changed} onClick={publish}>
                入库 {reviewed.length} 题<ArrowRight />
              </button>
            )}
          </div>
        </div>
      )}
      {bulkOpen && (
        <Modal title="批量确认" onClose={() => setBulkOpen(false)}>
          <p>
            当前列表中有 {clean.length}{' '}
            道题未发现格式问题。请先抽查题干和答案，有异常提示的题仍需逐题校对。
          </p>
          <p className="muted">确认后还需要点击「入库」。</p>
          <div className="row end">
            <button onClick={() => setBulkOpen(false)}>取消</button>
            <button className="primary" disabled={saving} onClick={bulk}>
              已抽查，确认 {clean.length} 题
            </button>
          </div>
        </Modal>
      )}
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
        <div className="card stack inset">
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
          {!candidates.length && (
            <div className="notice">
              未识别出题目。请检查题号、选项和可复制的文字，或在题库中手动添加。
              {!published && <Link to={'/banks/' + j.parent}>打开题库</Link>}
            </div>
          )}
          {changed && (
            <div className="notice">当前修改还未保存。请暂存或确认本题，再操作其他题目。</div>
          )}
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
              题目列表
            </button>
          </div>
          <div className={'correction-grid mobile-' + mobileTab}>
            <aside className="card correction-queue">
              <h3>题目列表</h3>
              <select
                aria-label="校对状态"
                value={filter}
                onChange={(e) => {
                  if (canSwitch()) {
                    setFilter(e.target.value);
                    select('');
                  }
                }}
              >
                <option value="all">全部题目 {candidates.length}</option>
                <option value="issues">带异常提示</option>
                <option value="pending">尚未确认</option>
                <option value="skipped">已跳过</option>
                <option value="reviewed">已校对待入库</option>
              </select>
              <p className="small muted">当前 {filtered.length} 题</p>
              <div className="candidate-list">
                {filtered.map((c) => (
                  <button
                    key={c.id}
                    className={current?.id === c.id ? 'active' : ''}
                    onClick={() => {
                      if (c.id !== current?.id && !canSwitch()) return;
                      select(c.id);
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
                  href={'/api/v1/files/' + j.fileId + '/content?download=1'}
                  download
                  rel="noreferrer"
                  className="text"
                >
                  下载原文件
                </a>
              </div>
              {q &&
                (j.file.format === 'pdf' ? (
                  <PdfBoundary key={j.fileId}>
                    <Suspense fallback={<p role="status">正在加载原页…</p>}>
                      <SourcePdf
                        fileId={j.fileId}
                        questionId={q.id}
                        pageNumber={q.source?.[0]?.page || 1}
                        onCrop={image}
                      />
                    </Suspense>
                  </PdfBoundary>
                ) : (
                  <>
                    <p className="muted small">
                      {q.source?.map((s) => '正文段落 ' + s.paragraph).join('、')}
                    </p>
                    <pre className="source-text">{q.sourceText}</pre>
                  </>
                ))}
              {j.file.format === 'pdf' && q?.sourceText && (
                <details>
                  <summary>提取文本与来源</summary>
                  <pre className="source-text">{q.sourceText}</pre>
                </details>
              )}
            </section>
            <section className="card edit-panel">
              <h3>{q ? '第 ' + q.order + ' 题 · ' : null}识别结果</h3>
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
                      {q.skipped && <p className="notice">本题已跳过，重新确认可恢复。</p>}
                      <QuestionEditor q={q} setQ={edit} />
                      <label>配图</label>
                      <div className="media-gallery">
                        {(j.file.media || [])
                          .filter((m) => m.supported)
                          .map((m) => (
                            <button
                              key={m.id}
                              className={q.media?.some((x) => x.id === m.id) ? 'selected' : ''}
                              onClick={() =>
                                edit({
                                  ...q,
                                  media: q.media?.some((x) => x.id === m.id)
                                    ? q.media.filter((x) => x.id !== m.id)
                                    : [...(q.media || []), { fileId: j.fileId, id: m.id }],
                                })
                              }
                            >
                              <img
                                alt="待关联配图"
                                src={'/api/v1/files/' + j.fileId + '/media/' + m.id}
                              />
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
                          className="file-control"
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            if (e.target.files?.[0]) image(e.target.files[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <div className="row wrap sticky-editor-actions">
                        <button onClick={() => save('draft')} disabled={saving || !changed}>
                          暂存
                        </button>
                        <button
                          disabled={saving || q.skipped}
                          className="text"
                          onClick={() => save('skip')}
                        >
                          跳过
                        </button>
                        <button
                          disabled={saving || changed}
                          className="text"
                          onClick={() =>
                            run(async () => {
                              const copy = await api('/candidates/' + q.id + '/duplicate', {
                                method: 'POST',
                              });
                              await reload();
                              setFilter('all');
                              select(copy.id);
                              notify('已复制，请将副本改写为独立题目');
                            })
                          }
                        >
                          复制拆题
                        </button>
                        {(!q.reviewed || changed) && (
                          <button
                            disabled={saving}
                            className={reviewed.length && !changed ? '' : 'primary'}
                            onClick={() => save('confirm')}
                          >
                            {remaining > 1 ? '确认并下一题' : '确认本题'}
                          </button>
                        )}
                        {q.reviewed && !changed && <span className="pill">已确认</span>}
                      </div>
                    </>
                  )}
                </>
              ) : (
                <Empty title="当前筛选没有候选题" />
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
