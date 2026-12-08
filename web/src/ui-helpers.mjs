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

/** Epoch milliseconds → "11. 23. 10:42" in Korean locale, 24-hour. */
export function shortTime(ms) {
  return new Date(ms).toLocaleString('ko-KR', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
}
