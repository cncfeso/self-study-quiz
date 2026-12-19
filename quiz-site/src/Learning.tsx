import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Timer,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react';
import { api, typeName, formatDate } from './api';
import { useApp } from './context';
import { useLoad, Loading, PageTitle, Modal, Empty } from './ui';
import { StartBank } from './Banks';

const allTypes = Object.keys(typeName);
export const filters = {
  all: '全部题目',
  new: '未练过',
  favorite: '我的收藏',
  wrong: '错题',
  uncertain: '不确定',
  due: '到期复习',
};
export function practiceTitle(p, banks) {
  const names = p.bankIds?.map((id) => banks.find((b) => b.id === id)?.name).filter(Boolean) || [];
  return (
    (names.length > 1 ? names[0] + ' 等 ' + names.length + ' 个题库' : names[0] || '练习') +
    (p.chapter ? ' · ' + p.chapter : '')
  );
}
function usePreview(path, body, enabled = true) {
  const key = JSON.stringify(body);
  const [state, set] = useState<any>({}),
    [retry, retryNow] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let valid = true;
    const t = setTimeout(
      () =>
        api(path, { method: 'POST', body: JSON.parse(key) })
          .then((value) => {
            if (valid) set({ key, value });
          })
          .catch((e) => {
            if (valid) set({ key, error: e.message });
          }),
      160,
    );
    return () => {
      valid = false;
      clearTimeout(t);
    };
  }, [path, key, enabled, retry]);
  return {
    value: enabled && state.key === key ? state.value : null,
    error: enabled && state.key === key ? state.error : null,
    retry: () => {
      set({});
      retryNow((r) => r + 1);
    },
  };
}
function Scope({ banks, v, change }: any) {
  const chapters = Array.from(
    new Set(
      banks
        .filter((b) => !v.bankIds.length || v.bankIds.includes(b.id))
        .flatMap((b) => b.activeChapters || b.chapters),
    ),
  ) as string[];
  return (
    <div className="scope">
      {banks.length === 1 ? (
        <div className="only-bank">
          <span>题库</span>
          <strong>{banks[0].name}</strong>
        </div>
      ) : (
        <label>
          题库
          <select
            aria-label="题库"
            value={v.bankIds[0] || ''}
            onChange={(e) =>
              change({ ...v, bankIds: e.target.value ? [e.target.value] : [], chapters: [] })
            }
          >
            {banks.length > 1 && <option value="">全部题库</option>}
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}（{b.questionCount} 题）
              </option>
            ))}
          </select>
        </label>
      )}
      {chapters.length <= 1 && !v.chapters.length ? (
        <div className="only-bank">
          <span>章节</span>
          <strong>{chapters[0] || '全部章节'}</strong>
        </div>
      ) : (
        <label>
          章节
          <select
            aria-label="章节"
            value={v.chapters[0] || ''}
            onChange={(e) => change({ ...v, chapters: e.target.value ? [e.target.value] : [] })}
          >
            <option value="">全部章节</option>
            {chapters.map((c) => (
              <option value={c} key={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
function Segments({ label, options, value, change }: any) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {Object.entries(options).map(([id, name]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => change(id)}>
          {String(name)}
        </button>
      ))}
    </div>
  );
}
function Resume({ item, banks, exam, onNew }: any) {
  return (
    <section className="resume card">
      <div className="row muted">
        <Clock3 />
        {exam ? '考试进行中' : '上次练习'}
      </div>
      <h2>{exam ? item.name : practiceTitle(item, banks)}</h2>
      <div className="progress">
        <i style={{ width: (100 * item.answered) / item.total + '%' }} />
      </div>
      <div className="row between wrap">
        <p>
          已答 {item.answered} / {item.total} 题
        </p>
        <p className="muted">
          {exam
            ? formatDate(item.deadline) + ' 截止'
            : (item.feedback === 'group' ? '整组批阅' : '逐题批阅') +
              ' · ' +
              formatDate(item.updated)}
        </p>
      </div>
      <div className="row wrap">
        <Link className="button primary tall" to={(exam ? '/exams/' : '/practice/') + item.id}>
          {exam ? '继续考试' : '继续练习'}
          <ArrowRight />
        </Link>
        {!exam && (
          <button className="text" onClick={onNew}>
            新建练习
          </button>
        )}
      </div>
    </section>
  );
}
function Landing({ exam = false }) {
  const { state } = useLocation();
  const [params] = useSearchParams(),
    bank = params.get('bank'),
    filter = params.get('filter');
  const { data, error, reload } = useLoad(() =>
    Promise.all([
      api('/banks'),
      api(exam ? '/exams?active=1' : '/practices?active=1'),
      api(exam ? '/templates' : '/stats?today=1'),
    ]).then(async ([banks, history, extra]) => {
      const needsImport = !exam && !banks.some((b) => !b.archived && b.questionCount);
      return [banks, history, extra, needsImport ? await api('/imports') : []];
    }),
  );
  const [fresh, setFresh] = useState(!!bank || !!filter);
  const activeExam = exam
    ? data?.[1]?.find((item) => item.status === 'active')
    : data?.[2]?.activeExam;
  const deadline = activeExam?.deadline;
  useEffect(() => {
    if (!deadline) return;
    const t = setTimeout(reload, Math.max(5000, Math.min(60000, deadline - Date.now() + 300)));
    return () => clearTimeout(t);
  }, [deadline, exam, reload, data]);
  if (!data) return <Loading error={error} reload={reload} />;
  const [all, history, extra, jobs] = data,
    banks = all.filter((b) => !b.archived && b.questionCount),
    active = history.filter((p) => p.status === 'active'),
    current = active[0];
  const preset = banks.find((b) => b.id === bank),
    initial = preset ? [preset.id] : banks.length === 1 ? [banks[0].id] : [];
  const resume = current && (!fresh || exam);
  const notice = !exam && !!banks.length && !!extra.due;
  return (
    <div className="compact">
      <PageTitle
        title={exam ? '模拟考试' : '练习'}
        action={
          !exam &&
          !!banks.length && (
            <div className="daily">
              {notice && (
                <Link to="/reviews?tab=due" className="due-count">
                  到期复习 {extra.due} 题
                </Link>
              )}
              今日已答 <strong>{extra.todayDone}</strong> / {extra.goal} 题
            </div>
          )
        }
      />
      {!exam && activeExam && (
        <Link to={'/exams/' + activeExam.id} className="notice exam-reminder">
          <span>
            <Timer />「{activeExam.name}」仍在计时，{formatDate(activeExam.deadline)} 截止
          </span>
          <strong>
            继续考试 <ArrowRight />
          </strong>
        </Link>
      )}
      {resume ? (
        <>
          <Resume item={current} banks={all} exam={exam} onNew={() => setFresh(true)} />
          {active.length > 1 && (
            <Link className="under-link" to="/records?view=active">
              还有 {active.length - 1} 组未完成，查看记录 <ArrowRight />
            </Link>
          )}
        </>
      ) : !banks.length ? (
        exam ? (
          <Empty title="没有可用的试题">
            <p>考试需要至少一道已入库的题目。</p>
            <Link className="button primary" to="/banks">
              前往题库
              <ArrowRight />
            </Link>
          </Empty>
        ) : (
          <StartBank banks={all} jobs={jobs} />
        )
      ) : bank && !preset ? (
        <div className="notice">
          所选题库没有可用题目。<Link to="/banks">返回题库</Link>
        </div>
      ) : exam ? (
        <ExamForm banks={banks} bankIds={initial} templates={extra} reload={reload} />
      ) : (
        <PracticeForm
          imported={state?.imported}
          banks={banks}
          bankIds={initial}
          filter={Object.hasOwn(filters, filter) ? filter : 'all'}
          onCancel={current ? () => setFresh(false) : null}
        />
      )}
    </div>
  );
}
export function Practice() {
  return <Landing />;
}
export function Exams() {
  return <Landing exam />;
}

function PracticeForm({ imported, banks, bankIds, filter, onCancel }) {
  const nav = useNavigate(),
    { run } = useApp();
  const [v, set] = useState<any>({ bankIds, chapters: [], filter, types: allTypes }),
    [count, setCount] = useState('20'),
    [custom, setCustom] = useState(false),
    [random, setRandom] = useState(true),
    [feedback, setFeedback] = useState('each'),
    [busy, setBusy] = useState(false);
  const { value, error, retry } = usePreview('/practices/preview', v);
  const max = value?.total || 0;
  const choices = Object.fromEntries(
    [5, 10, 20, 50].filter((n) => (n !== 5 || max < 20) && n < max).map((n) => [n, n + ' 题']),
  );
  if (max > 0 && max <= 300) choices[max] = '全部 ' + max + ' 题';
  const shown = custom || +count <= max ? count : String(max);
  const valid = Number.isInteger(+count) && +count >= 1 && +count <= 300,
    n = valid ? Math.min(max, +count) : 0;
  async function start(e) {
    e.preventDefault();
    if (!n || busy) return;
    setBusy(true);
    await run(async () => {
      const id = await api('/practices', {
        method: 'POST',
        body: { ...v, count: n, random, feedback },
      });
      nav('/practice/' + id);
    });
    setBusy(false);
  }
  return (
    <form className="sheet card" onSubmit={start}>
      {!!imported && (
        <p className="imported">
          <CheckCircle2 />
          已入库 {imported} 题，可以直接开始练习。
        </p>
      )}
      <Scope banks={banks} v={v} change={set} />
      <div className="field">
        <span>练习范围</span>
        <Segments
          label="练习范围"
          options={{
            all: '全部题目',
            new: '未练过',
            favorite: '我的收藏',
            ...(['wrong', 'uncertain', 'due'].includes(filter)
              ? { [filter]: filters[filter] }
              : {}),
          }}
          value={v.filter}
          change={(filter) => set({ ...v, filter })}
        />
      </div>
      <div className="field">
        <span>题数</span>
        <div className="row wrap count-choices">
          <Segments
            label="常用题数"
            options={choices}
            value={custom ? '' : String(n)}
            change={(c) => {
              setCount(c);
              setCustom(false);
            }}
          />
          <input
            className="amount"
            type="number"
            min="1"
            max="300"
            aria-label="自定义题数"
            disabled={!max}
            placeholder="自定义"
            value={custom || (!!max && !choices[shown]) ? count : ''}
            onChange={(e) => {
              setCustom(true);
              setCount(e.target.value);
            }}
            onFocus={(e) => {
              e.target.select();
            }}
          />
        </div>
      </div>
      <details className="more-options">
        <summary>
          <SlidersHorizontal />
          更多选项
          <span>
            {v.types.length === 3
              ? '全部题型'
              : v.types.map((t) => typeName[t]).join('、') || '未选题型'}{' '}
            · {random ? '随机' : '顺序'} · {feedback === 'each' ? '逐题' : '整组'}
          </span>
          <ChevronDown />
        </summary>
        <div className="field">
          <span>题型</span>
          <div className="row wrap">
            {allTypes.map((t) => (
              <label className="check-line" key={t}>
                <input
                  type="checkbox"
                  checked={v.types.includes(t)}
                  onChange={(e) =>
                    set({
                      ...v,
                      types: e.target.checked ? [...v.types, t] : v.types.filter((x) => x !== t),
                    })
                  }
                />
                {typeName[t]}
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <span>出题顺序</span>
          <Segments
            label="出题顺序"
            options={{ random: '随机', ordered: '按原顺序' }}
            value={random ? 'random' : 'ordered'}
            change={(id) => setRandom(id === 'random')}
          />
        </div>
        <div className="field">
          <span>批阅方式</span>
          <Segments
            label="批阅方式"
            options={{ each: '逐题看解析', group: '整组提交' }}
            value={feedback}
            change={setFeedback}
          />
        </div>
      </details>
      <div className="sheet-bottom practice-bottom">
        <div aria-live="polite">
          {error ? (
            <>
              <span className="error">{error}</span>
              <button className="text" type="button" onClick={retry}>
                重试
              </button>
            </>
          ) : !v.types.length ? (
            '请至少选一种题型'
          ) : !value ? (
            '正在统计…'
          ) : !valid ? (
            '题数须为 1 至 300 的整数'
          ) : !max ? (
            '当前范围没有题目，请调整选项'
          ) : (
            <span className="muted">
              {custom && max < +count
                ? '只有 ' + max + ' 题，本次全部练习'
                : max > 300
                  ? '可用 ' + max + ' 题，每组最多 300 题'
                  : ''}
            </span>
          )}
        </div>
        <div className="row">
          {onCancel && (
            <button type="button" className="text" onClick={onCancel}>
              取消
            </button>
          )}
          <button type="submit" className="primary tall" disabled={!n || busy}>
            {busy ? '准备中…' : n ? '开始练习 · ' + n + ' 题' : '开始练习'}
            <ArrowRight />
          </button>
        </div>
      </div>
    </form>
  );
}
function ExamForm({ banks, bankIds, templates, reload }) {
  const nav = useNavigate(),
    { run, notify } = useApp();
  const [v, set] = useState<any>({
      name: '模拟考试',
      bankIds,
      chapters: [],
      mode: 'count',
      minutes: 30,
      counts: null,
      points: { single: 2, multi: 6, judge: 3 },
    }),
    [busy, setBusy] = useState(false),
    [save, setSave] = useState(false),
    [confirmed, confirmStart] = useState(false),
    [template, setTemplate] = useState('');
  const request = useRef(crypto.randomUUID());
  const pool = usePreview('/practices/preview', { bankIds: v.bankIds, chapters: v.chapters });
  const limits = pool.value?.counts,
    defaults = { single: 20, multi: 5, judge: 10 };
  const counts =
    v.counts ||
    Object.fromEntries(allTypes.map((t) => [t, Math.min(defaults[t], limits?.[t] || 0)]));
  const valid =
    !!limits &&
    allTypes.some((t) => +counts[t] > 0) &&
    allTypes.every(
      (t) =>
        counts[t] !== '' &&
        +counts[t] >= 0 &&
        Number.isInteger(+counts[t]) &&
        +counts[t] <= 300 &&
        +v.points[t] >= 1 &&
        +v.points[t] <= 100,
    );
  const body = { ...v, counts, types: allTypes };
  const preview = usePreview('/exams/preview', body, valid),
    paper = preview.value;
  function change(next) {
    set(next);
    confirmStart(false);
    request.current = crypto.randomUUID();
  }
  async function start() {
    if (busy || !paper?.ok) return;
    setBusy(true);
    await run(async () => {
      const exam = await api('/exams', {
        method: 'POST',
        body: { ...body, mutationId: request.current },
      });
      if (save)
        await api('/templates', { method: 'POST', body }).catch(() =>
          notify('考试已开始，模板未保存', true),
        );
      nav('/exams/' + exam.id);
    });
    setBusy(false);
  }
  function loadTemplate(id) {
    const t = templates.find((t) => t.id === id);
    if (!t) return;
    if (
      t.bankIds?.some((id) => !banks.some((b) => b.id === id)) ||
      t.chapters?.some(
        (ch) =>
          !banks.some(
            (b) =>
              (!t.bankIds?.length || t.bankIds.includes(b.id)) && b.activeChapters.includes(ch),
          ),
      )
    ) {
      notify('模板中的题库或章节不可用，请重新选择范围。', true);
      return;
    }
    setTemplate(id);
    change({
      name: t.name,
      bankIds: t.bankIds?.length ? t.bankIds : banks.length === 1 ? [banks[0].id] : [],
      chapters: t.chapters || [],
      minutes: t.minutes,
      finalMinutes: t.finalMinutes,
      mode: t.mode,
      points: t.points,
      counts: Object.fromEntries(
        allTypes.map((k) => [k, t.types && !t.types.includes(k) ? 0 : t.counts[k]]),
      ),
    });
  }
  return (
    <form
      className="card sheet exam-sheet"
      onSubmit={(e) => {
        e.preventDefault();
        if (paper?.ok) confirmStart(true);
      }}
    >
      <Scope
        banks={banks}
        v={v}
        change={(next) => {
          setTemplate('');
          change({ ...next, counts: null });
        }}
      />
      {templates.length > 0 && (
        <div className="row">
          <label className="grow">
            组卷模板
            <select value={template} onChange={(e) => loadTemplate(e.target.value)}>
              <option value="" disabled>
                选择已保存的模板
              </option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {template && (
            <button
              type="button"
              className="icon"
              aria-label="删除模板"
              onClick={() => {
                if (confirm('删除所选模板？已完成的考试不受影响。'))
                  run(async () => {
                    await api('/templates/' + template, { method: 'DELETE' });
                    setTemplate('');
                    await reload();
                  });
              }}
            >
              <Trash2 />
            </button>
          )}
        </div>
      )}
      <div className="field">
        <span>组卷方式</span>
        <Segments
          label="组卷方式"
          options={{ count: '按题数', time: '按时间' }}
          value={v.mode}
          change={(mode) => change({ ...v, mode, counts: null })}
        />
      </div>
      <div className="count-table">
        <div>
          <span>题型</span>
          <span>可用</span>
          <span>{v.mode === 'time' ? '权重' : '题数'}</span>
          <span>每题分值</span>
        </div>
        {allTypes.map((t) => (
          <div key={t}>
            <strong>{typeName[t]}</strong>
            <span>{limits?.[t] ?? '—'}</span>
            <input
              type="number"
              required
              min="0"
              max="300"
              aria-label={typeName[t] + (v.mode === 'time' ? '权重' : '题数')}
              value={counts[t]}
              onChange={(e) => change({ ...v, counts: { ...counts, [t]: e.target.value } })}
            />
            <input
              type="number"
              min="1"
              max="100"
              required
              aria-label={typeName[t] + '每题分值'}
              value={v.points[t]}
              onChange={(e) => change({ ...v, points: { ...v.points, [t]: e.target.value } })}
            />
          </div>
        ))}
      </div>
      <p className="muted small">
        {v.mode === 'count'
          ? '题数填 0 可排除该题型。'
          : '按权重分配题量，填 0 可排除该题型。单选按 45 秒、多选 90 秒、判断 20 秒估算，另留 10% 检查时间。'}
      </p>
      <div className="scope">
        <label>
          限时（分钟）
          <input
            type="number"
            min="1"
            max="300"
            required={v.mode === 'time'}
            value={v.mode === 'time' ? v.minutes : (v.finalMinutes ?? '')}
            placeholder={
              paper?.suggested ? '自动 · ' + paper.suggested + ' 分钟' : '按题数自动计算'
            }
            onChange={(e) =>
              change({ ...v, [v.mode === 'time' ? 'minutes' : 'finalMinutes']: e.target.value })
            }
          />
        </label>
        <label>
          考试名称
          <input
            required
            maxLength={100}
            value={v.name}
            onChange={(e) => change({ ...v, name: e.target.value })}
          />
        </label>
      </div>
      <label className="check-line">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
        保存为组卷模板
      </label>
      <div className="sheet-bottom">
        <div aria-live="polite">
          {pool.error || preview.error ? (
            <>
              <span className="error">{pool.error || preview.error}</span>
              <button
                className="text"
                type="button"
                onClick={pool.error ? pool.retry : preview.retry}
              >
                重新计算
              </button>
            </>
          ) : !limits ? (
            '统计题量中…'
          ) : !valid ? (
            '请检查分值与题数，至少选 1 题'
          ) : !paper ? (
            '正在计算…'
          ) : paper.ok ? (
            <>
              <strong>
                {paper.total} 题 · {paper.maxScore} 分 · {paper.minutes} 分钟
              </strong>
              {v.mode === 'time' && (
                <p className="muted small">
                  {allTypes.map((t) => typeName[t] + ' ' + paper.counts[t]).join(' · ')}
                </p>
              )}
            </>
          ) : (
            <div>
              {paper.shortages.map((s) => (
                <p className="error" key={s.type}>
                  {typeName[s.type]}需要 {s.required} 题，只有 {s.available} 题
                </p>
              ))}
              <button
                className="text"
                type="button"
                onClick={() =>
                  change({
                    ...v,
                    mode: 'count',
                    counts: Object.fromEntries(
                      allTypes.map((t) => [t, Math.min(paper.counts[t], limits[t])]),
                    ),
                  })
                }
              >
                按可用题数调整
              </button>
            </div>
          )}
        </div>
        <button className="primary tall" disabled={busy || !paper?.ok}>
          开始考试
          <ArrowRight />
        </button>
      </div>
      {confirmed && paper?.ok && (
        <Modal title="准备开始考试" onClose={() => confirmStart(false)}>
          <h3>{v.name}</h3>
          <p>
            共 {paper.total} 题，满分 {paper.maxScore} 分。确认后开始计时，限时 {paper.minutes}{' '}
            分钟。
          </p>
          <p className="notice">离开页面不会暂停计时。到时自动交卷，以主机收到的答案为准。</p>
          <div className="row end">
            <button type="button" onClick={() => confirmStart(false)}>
              返回修改
            </button>
            <button type="button" className="primary" disabled={busy} onClick={start}>
              <Timer />
              确认开考
            </button>
          </div>
        </Modal>
      )}
    </form>
  );
}
