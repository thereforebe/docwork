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
  return extension === 'pdf' ? 'PDF' : extension === 'hwp' ? 'HWP' : openable(name) ? 'HWPX' : extension.toUpperCase();
}

/** HWP·HWPX·PDF open in a tab; the other indexed formats (xlsx·docx·pptx·txt·md) only download. */
export function openable(name) {
  return !name.includes('.') || /\.(hwp|hwpx|pdf)$/i.test(name);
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
  return `색인 ${ready} · 미색인 ${summary.total - ready} · 마지막 전체 갱신 ${when}${last?.message ? `: ${last.message}` : ''}${autoIndex ? ` · 자동 색인 ${from}~${to}시` : ''}${unreadableText(last)}`;
}

/** Folders and files the last pass could not read: their documents are not searched for changes. */
export function unreadableText(state) {
  if (!state?.unreadable?.length) return '';
  const more = state.unreadable_count - Math.min(3, state.unreadable.length);
  return ` · 읽지 못한 폴더·파일 ${state.unreadable_count}개: ${state.unreadable.slice(0, 3).join(', ')}${more > 0 ? ` 외 ${more}개` : ''}`;
}

/** "최근 N개월" → the Korean date N months back ("YYYY-MM-DD", the day clamped to the month's end); 0 → ''. */
export function periodStart(months, now = new Date()) {
  if (!months) return '';
  const korean = new Date(now.getTime() + 9 * 3600_000);  // its UTC fields read as the date in Korea
  const year = korean.getUTCFullYear(), month = korean.getUTCMonth() - months;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(korean.getUTCDate(), last))).toISOString().slice(0, 10);
}

/** Search count line: "N건", and the shown range while more remain. */
export function rangeLabel(total, shown, limited) {
  return `${total}건${limited ? ` · 1–${shown} 표시` : ''}`;
}

/** Epoch milliseconds → "11. 23. 10:42" in Korean locale, 24-hour. */
export function shortTime(ms) {
  return new Date(ms).toLocaleString('ko-KR', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
}

/** One status line for a watched law: the unseen new version, a law the API no longer answers for, or its kind. */
export function lawWatchLine(row) {
  const ymd = value => value.length === 8 ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6)}` : value;
  if (row.missing) return '현행·시행예정 판을 찾지 못함 · 폐지되었는지 확인하세요';
  if (row.changed && row.news.state === '시행예정') return `개정 공포 ${ymd(row.news.promulgated)} · ${ymd(row.news.effective)} 시행 예정`;
  if (row.changed) return `새 판 시행 ${ymd(row.news.effective)}`;
  return [row.kind, row.ministry].filter(Boolean).join(' · ');
}

/** Text split into plain, marked, plain, … pieces around the search terms (longest first wins), for <mark>. */
export function markPieces(text, terms, caseSensitive = false) {
  const fold = value => caseSensitive ? value : value.toLowerCase();
  const hay = fold(text), needles = terms.map(fold);
  // Positions would not line up if lowercasing changed a length.
  if (hay.length !== text.length || needles.some((needle, i) => needle.length !== terms[i].length)) return [text];
  const pieces = []; let at = 0;
  for (;;) {
    let start = -1, size = 0;
    for (const needle of needles) {
      if (!needle) continue;
      const found = hay.indexOf(needle, at);
      if (found >= 0 && (start < 0 || found < start || (found === start && needle.length > size))) {start = found; size = needle.length;}
    }
    if (start < 0) break;
    pieces.push(text.slice(at, start), text.slice(start, start + size)); at = start + size;
  }
  pieces.push(text.slice(at));
  return pieces;
}
/** The folder that holds a document path ('.' at the top). */
export function parentFolder(path) {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '.' : path.slice(0, slash);
}
/**
 * Words to look for inside a document opened from a body-text search, longest first (a short word or particle alone could land
 * somewhere unrelated). The index matches word by word on normalised text, so the editor tries one word at a time.
 * Regex searches and file-name-only hits (no context lines) jump nowhere.
 */
export function jumpTerms(query, options, contexts) {
  if (options.regex || !contexts?.length) return null;
  const terms = [...new Set(query.normalize('NFC').split(/\s+/).filter(Boolean).map(term => term.slice(0, 200)))]
    .sort((a, b) => b.length - a.length);
  return terms.length ? {terms, caseSensitive: !!options.case} : null;
}
