import { uid } from './store.mjs';
// Learning days use the original UTC+8 boundary on every platform. Mobile
// small-ICU builds may format en-CA dates as M/D/YYYY instead of ISO dates.
export const day = (time) => new Date(Number(time) + 8 * 3600000).toISOString().slice(0, 10);
export const addDays = (date, n) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const intervals = [1, 3, 7, 14, 30];
export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { statusCode: status });
}
export function canAccessBank(b, user, edit = false) {
  return (
    !!b && (b.owner === user.id || (!edit && Array.isArray(b.shared) && b.shared.includes(user.id)))
  );
}
export function visibleBanks(store, user) {
  return store.all('banks').filter((b) => canAccessBank(b, user));
}
export function bankAccess(store, user, bankId, edit = false) {
  const b = store.get('banks', bankId);
  if (!canAccessBank(b, user, edit)) fail('没有访问该题库的权限', 403);
  return b;
}
export function available(store, user, q) {
  try {
    return q.status === 'confirmed' && !bankAccess(store, user, q.parent).archived;
  } catch {
    return false;
  }
}
export function questionProblems(q) {
  const issues = [];
  if (!['single', 'multi', 'judge'].includes(q.type)) issues.push('请选择支持的题型');
  if (!q.stem?.trim()) issues.push('题干不能为空');
  if (q.type !== 'judge' && (!q.options || q.options.length < 2)) issues.push('选项至少需要两项');
  if (q.options?.some((o) => !o.text?.trim())) issues.push('选项内容不能为空');
  const ids = new Set((q.options || []).map((o) => o.id));
  if (ids.size !== (q.options || []).length) issues.push('选项标识重复');
  if (!q.answer?.length) issues.push('缺少确认答案');
  if (q.type === 'judge' && q.answer?.some((a) => !['true', 'false'].includes(a)))
    issues.push('判断题答案无效');
  if (q.type !== 'judge' && q.answer?.some((a) => !ids.has(a))) issues.push('答案引用不存在的选项');
  if (q.type === 'single' && q.answer?.length !== 1) issues.push('单选题必须只有一个正确答案');
  if ((q.stem?.match(/[（(]\s*(?:[A-H](?:[\s,，、]*[A-H])*|[√✓×✕Xx])\s*[）)]/g) || []).length > 1)
    issues.push('疑似多个作答空位，请拆题或改写后确认');
  if (q.mediaRequired && !(q.media || []).length)
    issues.push('本题需要图片，请关联必要配图或明确确认无需配图');
  return issues;
}
export function safeQuestion(q) {
  const { answer, explanation, sourceText, issues, ...safe } = q;
  return safe;
}
export function grade(q, selected) {
  const a = [...new Set(selected || [])].sort(),
    b = [...q.answer].sort();
  return a.length > 0 && JSON.stringify(a) === JSON.stringify(b);
}
export function attempt(
  store,
  user,
  q,
  selected,
  confidence = 'certain',
  mode = 'practice',
  mutationId = uid(),
  options = {},
) {
  const id = user.id + ':' + mutationId;
  const existing = store.get('attempts', id);
  if (existing) return existing;
  const date = day(store.now()),
    exposure = store.get('exposures', user.id + ':' + q.id + ':' + date);
  const independent = !exposure,
    correct = grade(q, selected),
    answered = !!selected?.length;
  const previous = independent && answered && store.hasIndependentAnswer(user.id, q.id);
  const result = {
    id,
    owner: user.id,
    parent: q.id,
    questionId: q.id,
    question: q,
    selected: [...new Set(selected || [])],
    confidence,
    mode,
    correct,
    answered,
    independent,
    first: independent && answered && !previous,
    created: store.now(),
    date,
    duration: Math.min(Math.max(Number(options.duration) || 0, 0), 86400),
  };
  store.put('attempts', result);
  if (answered) {
    let r = store.get('reviews', user.id + ':' + q.id) || {
      id: user.id + ':' + q.id,
      owner: user.id,
      parent: q.id,
      stage: 0,
      due: addDays(date, 1),
      wrongCount: 0,
      wrongActive: false,
      uncertain: false,
      archived: false,
      passDates: [],
      lastPromote: null,
      lastFailure: null,
    };
    if (!correct) {
      r.wrongCount++;
      r.wrongActive = true;
      r.archived = false;
      r.passDates = [];
    }
    if (confidence !== 'certain') {
      r.uncertain = true;
      r.archived = false;
    }
    if (independent) {
      if (!correct) {
        r.stage = 0;
        r.due = addDays(date, 1);
        r.lastFailure = date;
      } else if (confidence !== 'certain') {
        r.due = addDays(date, 1);
      } else {
        if (previous && r.lastPromote !== date && r.lastFailure !== date) {
          r.stage = Math.min(4, r.stage + 1);
          r.lastPromote = date;
        }
        r.due = addDays(date, intervals[r.stage]);
        r.uncertain = false;
        r.passDates = [...new Set([...r.passDates, date])];
        if (r.wrongActive && r.passDates.length >= 2) {
          r.archived = true;
          r.wrongActive = false;
        }
      }
    }
    r.lastAttempt = store.now();
    store.put('reviews', r);
  }
  store.put('exposures', { id: user.id + ':' + q.id + ':' + date, owner: user.id, parent: q.id });
  return result;
}
export function selectQuestions(store, user, input, { preview = false } = {}) {
  const chosen = new Set((input.bankIds || []).filter(Boolean));
  const banks = visibleBanks(store, user).filter(
    (b) => !b.archived && (!chosen.size || chosen.has(b.id)),
  );
  const chapters = new Set(input.chapters || []),
    ids = new Set(input.questionIds || []),
    types = new Set(input.types || ['single', 'multi', 'judge']);
  const bankIds = banks.map((b) => b.id);
  const source = preview ? store.questionCatalog(bankIds) : store.bankQuestions(bankIds);
  let qs = source.filter(
    (q) =>
      q.status === 'confirmed' &&
      (!ids.size || ids.has(q.id)) &&
      (!chapters.size || chapters.has(q.chapter)) &&
      types.has(q.type),
  );
  let dueDates;
  if (input.filter === 'favorite') {
    const ids = new Set(
      store
        .all('personal', user.id)
        .filter((p) => p.favorite)
        .map((p) => p.parent),
    );
    qs = qs.filter((q) => ids.has(q.id));
  }
  if (input.filter === 'new') {
    const done = store.answeredIds(user.id);
    qs = qs.filter((q) => !done.has(q.id));
  }
  if (['wrong', 'uncertain', 'due'].includes(input.filter)) {
    const today = day(store.now());
    const records = store
      .all('reviews', user.id)
      .filter((r) =>
        input.filter === 'wrong'
          ? r.wrongActive
          : input.filter === 'uncertain'
            ? r.uncertain && !r.archived
            : r.due <= today,
      );
    if (input.filter === 'due') dueDates = new Map(records.map((r) => [r.parent, r.due]));
    const ids = new Set(records.map((r) => r.parent));
    qs = qs.filter((q) => ids.has(q.id));
  }
  if (preview) return qs;
  if (input.random !== false) qs = shuffle(qs);
  else qs.sort((a, b) => (a.order || 0) - (b.order || 0));
  if (dueDates)
    qs.sort((a, b) => String(dueDates.get(a.id)).localeCompare(String(dueDates.get(b.id))));
  return qs;
}
export function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function buildExam(store, user, input, { preview = false } = {}) {
  const pool = selectQuestions(store, user, { ...input, filter: null, random: true }, { preview });
  const weights = {
    single: Math.max(0, Number(input.counts?.single ?? 20)),
    multi: Math.max(0, Number(input.counts?.multi ?? 5)),
    judge: Math.max(0, Number(input.counts?.judge ?? 10)),
  };
  for (const t of Object.keys(weights)) {
    if (input.types && !input.types.includes(t)) weights[t] = 0;
    weights[t] = Math.floor(weights[t]);
    if (!Number.isFinite(weights[t])) fail('题数或比例必须为有效数字');
  }
  const seconds = { single: 45, multi: 90, judge: 20 };
  let counts = { ...weights };
  const minutes = Math.min(300, Math.max(1, Number(input.minutes) || 30));
  if (input.mode === 'time') {
    const total = Object.values(weights).reduce((a, b) => a + b, 0);
    if (!total) fail('至少选择一种题型');
    const per = Object.keys(weights).reduce((sum, t) => sum + (weights[t] / total) * seconds[t], 0);
    const n = Math.floor((minutes * 60 * 0.9) / per);
    counts = { single: 0, multi: 0, judge: 0 };
    let allocated = 0;
    const remainders = [];
    for (const t of Object.keys(weights)) {
      const raw = (n * weights[t]) / total;
      counts[t] = Math.floor(raw);
      allocated += counts[t];
      remainders.push([t, raw - counts[t]]);
    }
    remainders.sort((a, b) => b[1] - a[1]);
    for (let i = 0; i < n - allocated; i++) counts[remainders[i % 3][0]]++;
  }
  if (Object.values(counts).reduce((a, b) => a + b, 0) > 300) fail('每次考试最多300题');
  const chosen = [],
    shortages = [];
  for (const type of Object.keys(counts)) {
    const items = pool.filter((q) => q.type === type),
      required = counts[type];
    if (items.length < required)
      shortages.push({ type, required, available: items.length, missing: required - items.length });
    else chosen.push(...items.slice(0, required));
  }
  if (shortages.length) return { ok: false, shortages, counts };
  if (!chosen.length) fail('当前条件下没有可用题目');
  const estimated = Object.keys(counts).reduce((sum, t) => sum + counts[t] * seconds[t], 0);
  const suggested = Math.ceil(estimated / 60 / 0.9),
    duration =
      input.mode === 'time'
        ? minutes
        : Math.min(300, Math.max(1, Number(input.finalMinutes) || suggested));
  const points = {
    single: Math.max(1, Number(input.points?.single) || 2),
    multi: Math.max(1, Number(input.points?.multi) || 6),
    judge: Math.max(1, Number(input.points?.judge) || 3),
  };
  return {
    ok: true,
    ...(preview ? {} : { questions: shuffle(chosen) }),
    counts,
    points,
    total: chosen.length,
    maxScore: chosen.reduce((s, q) => s + points[q.type], 0),
    estimated,
    suggested,
    minutes: duration,
  };
}

// Keep chapter ordering stable as attempts are streamed in arbitrary order.
export function learningStats(questions, attempts) {
  const chapters = new Map(),
    learned = new Set(),
    days = new Set();
  const first = { total: 0, correct: 0 },
    review = { total: 0, correct: 0 };
  let duration = 0;
  questions.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const { chapter } of questions) {
    if (!chapters.has(chapter))
      chapters.set(chapter, { chapter, count: 0, attempted: 0, correct: 0 });
    chapters.get(chapter).count++;
  }
  for (const a of attempts) {
    duration += a.duration || 0;
    if (!a.answered) continue;
    days.add(a.date);
    if (a.independent) learned.add(a.questionId);
    if (a.first) {
      first.total++;
      if (a.correct) first.correct++;
      const stat = chapters.get(a.chapter);
      if (stat) {
        stat.attempted++;
        if (a.correct) stat.correct++;
      }
    } else if (a.independent) {
      review.total++;
      if (a.correct) review.correct++;
    }
  }
  return {
    total: questions.length,
    learned: questions.filter((q) => learned.has(q.id)).length,
    first,
    review,
    duration,
    days: days.size,
    chapters: [...chapters.values()],
  };
}
