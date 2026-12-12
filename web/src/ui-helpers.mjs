// Pure helpers for the document screen. Kept free of DOM access so node --test can check them.

/** Folder path → clickable breadcrumb parts, root first. */
export function crumbParts(folder) {
  const parts = [{name: '전체', path: '.'}];
  if (!folder || folder === '.') return parts;
  const names = folder.split('/').filter(Boolean);
  names.forEach((name, index) => parts.push({name, path: names.slice(0, index + 1).join('/')}));
  return parts;
}

/** File name → format badge text. */
export function badgeOf(name) {
  const extension = name.toLowerCase().split('.').pop();
  return extension === 'pdf' ? 'PDF' : extension === 'hwp' ? 'HWP' : 'HWPX';
}

export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Draft records older than maxAge (or with no valid time) → their keys. */
export function expiredDraftKeys(drafts, now, maxAge = DRAFT_MAX_AGE_MS) {
  return drafts.filter(draft => !(draft.savedAt > now - maxAge)).map(draft => draft.key);
}

/** Most recently opened documents first, one entry per id, at most `limit`. */
export function rememberRecent(list, doc, now, limit = 5) {
  const entry = {id: doc.id, path: doc.path, name: doc.name, at: now};
  return [entry, ...list.filter(item => item && item.id !== doc.id)].slice(0, limit);
}

/** Index summary → "색인 N · 미색인 M · 마지막 전체 갱신 <time>[ state]", the status line between refreshes. */
export function indexSummaryText(summary, autoIndex = '') {
  const ready = summary.counts.ready ?? 0;
  const last = summary.last_full;
  const state = {completed: '', running: ' 진행 중', cancelled: ' 중단', interrupted: ' 중단', failed: ' 실패'};
  const when = last ? `${shortTime((last.finished_at ?? last.started_at) * 1000)}${last.trigger === 'scheduled' ? '(자동)' : ''}${state[last.state] ?? ` ${last.state}`}` : '기록 없음';
  const [from, to] = autoIndex.split('-');
  return `색인 ${ready} · 미색인 ${summary.total - ready} · 마지막 전체 갱신 ${when}${autoIndex ? ` · 자동 색인 ${from}~${to}시` : ''}`;
}

/** Epoch milliseconds → "11. 23. 10:42" in Korean locale, 24-hour. */
export function shortTime(ms) {
  return new Date(ms).toLocaleString('ko-KR', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
}
