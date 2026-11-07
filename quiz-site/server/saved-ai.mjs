import { uid } from './store.mjs';
import { fail } from './domain.mjs';

// Metadata can be shown before answering; text is returned only by an explicit reveal.
export function savedAIMetadata(personal = {}) {
  personal ||= {};
  const entries = personal.aiExplanations || [];
  const items = entries
    .filter((entry) => !entry.removedAt)
    .map(({ id, savedAt, model, questionVersion }) => ({ id, savedAt, model, questionVersion }));
  const removed = entries
    .filter((entry) => entry.removedAt)
    .sort((a, b) => b.removedAt - a.removedAt)[0];
  return {
    items,
    count: items.length,
    lastRemoved: removed ? { id: removed.id, removedAt: removed.removedAt } : null,
  };
}

export function personalSummary(personal = {}) {
  personal ||= {};
  const { aiExplanations, ...rest } = personal;
  const metadata = savedAIMetadata(personal);
  return {
    ...rest,
    aiExplanationCount: metadata.count,
    hasRemovedAIExplanation: !!metadata.lastRemoved,
  };
}

export function saveAIExplanation(store, user, questionId, attempt, body) {
  if (typeof body.text !== 'string' || !body.text.trim()) fail('解答内容不能为空');
  if (body.text.length > 50000) fail('单条解答不能超过50000个字符');
  const text = body.text.trim(),
    old = store.get('personal', user.id + ':' + questionId) || {},
    entries = old.aiExplanations || [],
    version = attempt.question.version || 1;
  let entry = entries.find((e) => e.text === text && e.questionVersion === version);
  if (entry && !entry.removedAt) return { entry, metadata: savedAIMetadata(old) };
  if (entries.filter((e) => !e.removedAt).length >= 50)
    fail('每题最多保存50条解答，请先移除不再需要的解答');
  if (entry) {
    delete entry.removedAt;
    entry.savedAt = store.now();
  } else {
    entry = {
      id: uid(),
      text,
      questionVersion: version,
      sourceAttemptId: attempt.id,
      model: typeof body.model === 'string' ? body.model.slice(0, 100) : '',
      created: store.now(),
      savedAt: store.now(),
    };
    entries.push(entry);
  }
  const personal = store.put('personal', {
    ...old,
    id: user.id + ':' + questionId,
    owner: user.id,
    parent: questionId,
    // Retain a small undo history without keeping unbounded removed replies.
    aiExplanations: [
      ...entries.filter((e) => !e.removedAt),
      ...entries
        .filter((e) => e.removedAt)
        .sort((a, b) => b.removedAt - a.removedAt)
        .slice(0, 20),
    ],
  });
  return { entry, metadata: savedAIMetadata(personal) };
}
