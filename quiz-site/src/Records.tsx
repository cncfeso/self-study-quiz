import { useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChevronRight,
  NotebookPen,
  PenLine,
  Timer,
  Archive,
  Search,
  RotateCcw,
} from 'lucide-react';
import { api, typeName, formatDate, confidenceName } from './api';
import { useLoad, Loading, Empty, PageTitle } from './ui';
import { useApp } from './context';
import { practiceTitle, filters } from './Learning';
import { NoteModal } from './Study';
import { SavedAIAnswers } from './SavedAIAnswers';

function Stats() {
  const { data: s, error, reload } = useLoad(() => api('/stats'));
  if (!s) return <Loading error={error} reload={reload} />;
  const rate = (r) => (r.total ? Math.round((r.correct / r.total) * 100) + '%' : '—');
  return (
    <section className="card stats">
      <dl>
        {[
          ['已练题目', s.learned + ' / ' + s.total, '按独立作答去重'],
          ['首次正确率', rate(s.first), s.first.total + ' 道题'],
          ['复习正确率', rate(s.review), s.review.total + ' 次独立复习'],
          ['练习时长', Math.floor(s.duration / 60) + ' 分钟', '共学习 ' + s.days + ' 天'],
        ].map(([k, v, n]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
            <small>{n}</small>
          </div>
        ))}
      </dl>
      <h2>章节正确率</h2>
      <p className="muted small">只统计每题第一次独立作答。没有做过的题不算错题。</p>
      {s.chapters.map((c) => (
        <div className="chapter-stat" key={c.chapter}>
          <div className="row between">
            <strong>{c.chapter}</strong>
            <span>
              {c.attempted ? Math.round((c.correct / c.attempted) * 100) + '%' : '尚未练习'}
            </span>
          </div>
          <div className="progress">
            <i style={{ width: (c.attempted ? (c.correct / c.attempted) * 100 : 0) + '%' }} />
          </div>
          <p className="muted small">
            首次答对 {c.correct} / {c.attempted} 题 · 共 {c.count} 题
          </p>
        </div>
      ))}
    </section>
  );
}
export function Records() {
  const { data, error, reload } = useLoad(() =>
    Promise.all([api('/practices'), api('/exams'), api('/banks')]),
  );
  const [params, setParams] = useSearchParams(),
    view = params.get('view') || 'all',
    [limit, setLimit] = useState(30);
  if (!data) return <Loading error={error} reload={reload} />;
  const [practices, exams, banks] = data;
  const history = [
    ...practices.map((p) => ({ ...p, title: practiceTitle(p, banks), time: p.updated })),
    ...exams.map((e) => ({ ...e, title: e.name, exam: true, time: e.submitted || e.start })),
  ].sort((a, b) => b.time - a.time);
  const active = history.filter((e) => e.status === 'active');
  const list = history.filter((r) =>
    view === 'active'
      ? r.status === 'active'
      : view === 'exam'
        ? r.exam
        : view === 'practice'
          ? !r.exam
          : true,
  );
  return (
    <div className="collection">
      <PageTitle title="学习记录" />
      <div className="tabs record-tabs">
        {[
          ['all', '全部'],
          ['active', '未完成 ' + active.length],
          ['practice', '练习'],
          ['exam', '考试'],
          ['stats', '统计'],
        ].map(([id, title]) => (
          <button
            key={id}
            aria-pressed={view === id}
            onClick={() => {
              setParams({ view: id }, { replace: true });
              setLimit(30);
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {view === 'stats' ? (
        <Stats />
      ) : (
        <div className="card list">
          {list.slice(0, limit).map((item) => {
            const active = item.status === 'active',
              Icon = item.exam ? Timer : PenLine;
            return (
              <Link
                className="list-link record"
                key={item.id}
                state={{ from: '/records?view=' + view }}
                to={(item.exam ? '/exams/' : '/practice/') + item.id}
              >
                <Icon />
                <div className="grow">
                  <h3>{item.title}</h3>
                  <p className="muted small">
                    {item.exam ? '模拟考试' : item.filter === 'all' ? '练习' : filters[item.filter]}{' '}
                    · {formatDate(item.time)}
                  </p>
                </div>
                <div className="record-status">
                  <strong>
                    {active
                      ? '已答 ' + item.answered + ' / ' + item.total
                      : item.exam
                        ? item.score + ' / ' + item.maxScore + ' 分'
                        : '答对 ' + item.correct + ' / ' + item.total}
                  </strong>
                  <p className="small">{active ? '继续作答' : '查看解析'}</p>
                </div>
                <ChevronRight />
              </Link>
            );
          })}
          {!list.length && (
            <Empty title={view === 'active' ? '没有未完成的任务' : '暂无记录'}>
              <p className="muted">开始练习或考试后，进度会保存在这里。</p>
            </Empty>
          )}
          {list.length > limit && (
            <button className="wide text" onClick={() => setLimit(limit + 30)}>
              加载更多
            </button>
          )}
        </div>
      )}
    </div>
  );
}
const views = {
  wrong: '错题',
  due: '到期',
  uncertain: '不确定',
  unanswered: '未答',
  archived: '已归档',
  paused: '已暂停',
};
export function Reviews() {
  const { run, notify } = useApp(),
    nav = useNavigate(),
    [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad(() => api('/reviews?overview=1'));
  const [chapter, setChapter] = useState(''),
    [kind, setKind] = useState('');
  const [note, setNote] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [query, setQuery] = useState(''),
    [limit, setLimit] = useState(25);
  if (!data) return <Loading error={error} reload={reload} />;
  const { reviews: records, today, unanswered } = data;
  const usable = records.filter((r) => !r.paused),
    groups = {
      wrong: usable.filter((r) => r.wrongActive),
      due: usable.filter((r) => r.due <= today).sort((a, b) => a.due.localeCompare(b.due)),
      uncertain: usable.filter((r) => r.uncertain && !r.archived),
      unanswered,
      archived: usable.filter((r) => r.archived),
      paused: records.filter((r) => r.paused),
    };
  const tab =
    Object.keys(views).find((k) => k === params.get('tab')) ||
    Object.keys(views).find((k) => groups[k].length) ||
    'wrong';
  const chapters = Array.from(
    new Set<string>(groups[tab].map((r) => r.question?.chapter).filter(Boolean)),
  );
  const dueIds = new Set(groups.due.map((r) => r.parent));
  const keyword = query.trim().toLowerCase();
  const items = groups[tab]
    .filter(
      (r) => (!chapter || r.question?.chapter === chapter) && (!kind || r.question?.type === kind),
    )
    .filter(
      (r) =>
        !keyword ||
        [r.question?.stem, r.question?.chapter, r.personal?.note]
          .join(' ')
          .toLowerCase()
          .includes(keyword),
    );
  const ready = items.filter((r) => r.question && !r.paused).slice(0, 300);
  async function start(list) {
    if (!list.length || busy) return;
    setBusy(true);
    await run(async () => {
      const id = await api('/practices', {
        method: 'POST',
        body: {
          count: list.length,
          feedback: 'each',
          questionIds: list.map((r) => r.question.id),
          filter: ['due', 'wrong', 'uncertain'].includes(tab) ? tab : 'all',
        },
      });
      nav('/practice/' + id, { state: { from: '/reviews?tab=' + tab } });
    });
    setBusy(false);
  }
  return (
    <div className="collection">
      <PageTitle
        title="错题本"
        action={
          !!ready.length && (
            <button className="primary" disabled={busy} onClick={() => start(ready)}>
              {tab === 'due' ? '开始复习' : tab === 'unanswered' ? '开始补练' : '重新练习'} ·{' '}
              {ready.length} 题<ArrowRight />
            </button>
          )
        }
      />
      <div className="tabs review-tabs">
        {Object.entries(views).map(([k, title]) => (
          <button
            key={k}
            aria-pressed={tab === k}
            onClick={() => {
              setParams({ tab: k }, { replace: true });
              setQuery('');
              setChapter('');
              setKind('');
              setLimit(25);
            }}
          >
            {title} <span>{groups[k].length}</span>
          </button>
        ))}
      </div>
      {groups[tab].length > 0 && (
        <div className="review-tools">
          <p className="muted small">
            {
              {
                wrong:
                  '答错的题会自动收在这里。在不同日期独立答对两次，且都选了「确定」，会自动归档。',
                due: '优先练习逾期题。基础复习间隔为 1、3、7、14、30 天。',
                uncertain: '作答时选了「不确定」或「猜的」的题目。',
                unanswered: '最近一次没有作答的题目。',
                archived: '归档后仍按复习计划提醒。',
                paused: '题目已停用、题库已归档或访问权限有变。',
              }[tab]
            }
          </p>
          <div className="review-filters">
            {chapters.length > 1 && (
              <select
                aria-label="筛选章节"
                value={chapter}
                onChange={(e) => setChapter(e.target.value)}
              >
                <option value="">全部章节</option>
                {chapters.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
            {new Set(groups[tab].map((r) => r.question?.type)).size > 1 && (
              <select aria-label="筛选题型" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">全部题型</option>
                {Object.entries(typeName).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            )}
            <div className="search">
              <Search />
              <input
                type="search"
                aria-label="搜索题目和笔记"
                placeholder="搜索题目和笔记"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(25);
                }}
              />
            </div>
          </div>
        </div>
      )}
      <div className="list card">
        {items.slice(0, limit).map((r) => (
          <article className="review-row" key={r.id}>
            <p className="muted small">
              {typeName[r.question?.type]} · {r.question?.chapter}
              {tab === 'unanswered'
                ? ' · ' + formatDate(r.created)
                : ' · 累计错 ' + r.wrongCount + ' 次'}
              {r.paused
                ? ' · 已暂停'
                : r.due
                  ? ' · ' +
                    (r.due < today
                      ? '已逾期'
                      : r.due === today
                        ? '今天复习'
                        : '下次复习 ' + r.due.slice(5).replace('-', ' 月 ') + ' 日')
                  : ''}
            </p>
            <h3>{r.question?.stem || '原题不可用，历史记录已保留'}</h3>
            {r.personal?.note && <p className="note-preview">{r.personal.note}</p>}
            {r.personal && (
              <SavedAIAnswers
                questionId={r.parent}
                questionVersion={r.question?.version}
                initialCount={r.personal.aiExplanationCount || 0}
                hasRemoved={!!r.personal.hasRemovedAIExplanation}
              />
            )}
            <div className="row wrap review-actions">
              {!r.paused && r.question && ready.length > 1 && (
                <button className="text" disabled={busy} onClick={() => start([r])}>
                  <RotateCcw />
                  只练这题
                </button>
              )}
              {!r.paused && r.question && (
                <button className="text" onClick={() => setNote(r.question)}>
                  <NotebookPen />
                  笔记与错因
                </button>
              )}
              {tab === 'unanswered'
                ? !r.paused &&
                  !dueIds.has(r.questionId) && (
                    <button
                      className="text"
                      onClick={() =>
                        run(async () => {
                          await api('/questions/' + r.questionId + '/consolidate', {
                            method: 'POST',
                          });
                          notify('已加入今日复习');
                          reload();
                        })
                      }
                    >
                      加入今日复习
                    </button>
                  )
                : !r.paused &&
                  (r.wrongActive || r.archived || r.uncertain) && (
                    <button
                      className="text"
                      onClick={() =>
                        run(async () => {
                          await api('/reviews/' + r.parent, {
                            method: 'PUT',
                            body: { archived: !r.archived },
                          });
                          setParams({ tab }, { replace: true });
                          setChapter('');
                          setKind('');
                          reload();
                          notify(r.archived ? '已取消归档' : '已归档，复习安排保留');
                        })
                      }
                    >
                      <Archive />
                      {r.archived ? '取消归档' : '归档'}
                    </button>
                  )}
            </div>
            {!!r.history?.length && (
              <details>
                <summary>最近作答 · 第 {r.stage + 1} 阶段</summary>
                {r.history.map((h) => (
                  <p className="small" key={h.id}>
                    {formatDate(h.created)} ·{' '}
                    {h.answered === false ? '未答' : h.correct ? '正确' : '错误'} ·{' '}
                    {confidenceName[h.confidence]} ·{' '}
                    {h.independent ? '独立作答' : '重复作答或已看答案'}
                  </p>
                ))}
              </details>
            )}
          </article>
        ))}
        {items.length > limit && (
          <button className="text wide" onClick={() => setLimit(limit + 25)}>
            加载更多
          </button>
        )}
        {!items.length && (
          <Empty
            title={
              query || chapter || kind
                ? '没有匹配的题目'
                : tab === 'due'
                  ? '今天没有到期的题目'
                  : tab === 'wrong'
                    ? '暂时没有错题'
                    : '暂无记录'
            }
          >
            <p className="muted">
              {query || chapter || kind ? (
                <button
                  className="text"
                  onClick={() => {
                    setQuery('');
                    setChapter('');
                    setKind('');
                  }}
                >
                  清空筛选
                </button>
              ) : tab === 'wrong' ? (
                '练习和考试中答错的题目会自动出现在这里。'
              ) : (
                '这里只显示符合当前分类的题目。'
              )}
            </p>
          </Empty>
        )}
      </div>
      {note && (
        <NoteModal
          q={note}
          onClose={() => {
            setNote(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
