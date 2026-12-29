import {readPersonalFonts,supplyPersonalFonts} from './hancom-fonts.mjs';
import {createEditor, type RhwpEditor} from '@rhwp/editor';
import './style.css';
import {listWatchedLaws, renderLaw, setupLaw, ymd, type LawRef} from './law';
import {initResearch, papersSaved, renderView, setupResearch, type ResearchView} from './research';
import {badgeOf, openable, crumbParts, expiredDraftKeys, indexSummaryText, jumpTerms, markPieces, parentFolder, periodStart, rangeLabel, rememberRecent, shortTime, unreadableText} from './ui-helpers.mjs';
import {clearDrafts, deleteDraft, getDraft, listDrafts, putDraft, type Draft} from './drafts';

type Doc = {id: string; path: string; name: string; size?: number; mtime?: number; status?: string; error?: string; contexts?: string[]};
type Saved = Doc & {hash: string; saved: boolean; indexed: boolean; warning?: string};
type Tab = {doc: Doc | null; law: LawRef | null; view: ResearchView | null; etag: string; editor: RhwpEditor | null; pdfUrl: string; dirty: boolean;
  creating: boolean; loaded: boolean; pane: HTMLDivElement; button: HTMLDivElement;
  // Device draft: key in IndexedDB, last autosave time or problem, the autosave timer with the time of the first input not stored yet
  // and the longest wait after it, an offered draft from an earlier visit, whether one was restored,
  // and the draft this tab came from when its original is gone (keeps its name, format and link to the original).
  draftKey: string; draftAt: number; draftNote: string; draftTimer: number; draftSince: number; draftWait: number; offered: Draft | null; restored: boolean; lost: Draft | null;
  // The NAS file has an open password. Only the original takes this tab's text, locked again with the password typed to open it.
  locked: boolean | null};  // null: the editor could not say, so it is asked again before anything is stored
const LOCKED = '암호 문서입니다. 원본에 저장하면 연 암호를 그대로 걸어 저장합니다. 이 기기 임시저장과 다른 이름으로 저장은 하지 않습니다';
const tabName = (tab: Tab) => tab.doc?.name ?? tab.lost?.name ?? tab.view?.name ?? (tab.law ? `${tab.law.name} (${ymd(tab.law.effective)})` : '새 문서');
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
// shortcut: fixed cap because every editor tab holds its own WASM instance; raise it if client devices have memory to spare.
const MAX_TABS = 8;
const TABS_KEY = 'docwork.tabs', SIDEBAR_KEY = 'docwork.sidebar', SEARCH_KEY = 'docwork.search', RECENT_KEY = 'docwork.recent';
const OPTIONS = ['content', 'regex', 'word', 'case', 'path'] as const;
let csrf = '', folder = '.', busy = false, busyText = '', job = '';
let tabs: Tab[] = [], active: Tab | null = null;
// Phones (and short landscape screens) use three screens: function menu → function screen → document. Wider screens keep the
// sidebar and the document side by side.
const PHONE = matchMedia('(max-width:800px),(max-height:500px)');
type Screen = 'menu' | 'list' | 'doc';
let closing = false, closeAfterSave = false, messageTimer = 0;
const message = (text: string, error = false) => {
  const box = element('message'); box.textContent = text; box.classList.toggle('error', error);
  clearTimeout(messageTimer);
  // The status floats over the content, so notices clear themselves; errors stay until the next message or a tap.
  if (text && !error) messageTimer = window.setTimeout(() => {if (box.textContent === text) box.textContent = '';}, 5000);
};
const isPdf = (doc: Doc | null) => !!doc?.name.toLowerCase().endsWith('.pdf');
const formatOf = (name?: string) => name?.toLowerCase().endsWith('.hwp') ? 'hwp' : 'hwpx';
const lossy = (exported: {contentLoss: {count: number; losses: unknown[]}}) => exported.contentLoss.count !== 0 || exported.contentLoss.losses.length !== 0;
const toBuffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer;

async function api(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
  const response = await fetch(url, {...options, headers});
  if (!response.ok) {
    const body = await response.json().catch(() => ({detail: '서버 연결에 실패했습니다'}));
    if (response.status === 401) {element('login').hidden=false;element('app').hidden=true;}
    throw Object.assign(new Error(body.detail ?? '요청 실패'), {status: response.status});
  }
  return response;
}
async function json(url: string, options: RequestInit = {}) {return (await api(url, options)).json();}
function action(work: () => Promise<void>, label = '처리 중') {return async () => {
  // Clicks during work are ignored on purpose; say why instead of doing nothing.
  if (busy) {message(`${busyText}입니다. 끝나면 다시 선택하세요`); return;}
  busy = true; busyText = label; document.body.classList.add('busy'); updateControls();
  element('panes').inert=true;
  active?.pane.querySelector('iframe')?.blur();
  try {await work();} catch (error) {message(error instanceof Error ? error.message : String(error), true);}
  finally {busy = false; document.body.classList.remove('busy'); element('panes').inert=false; updateControls();}
};}
function updateControls() {
  const doc = active?.doc ?? null;
  const editable = !!active?.editor && !isPdf(doc);
  for (const id of ['new', 'refresh', 'upload', 'logout']) (element(id) as HTMLButtonElement).disabled = busy;
  (element('more') as HTMLButtonElement).disabled = busy || !active;
  for (const id of ['save', 'save-as']) (element(id) as HTMLButtonElement).disabled = busy || !editable;
  for (const id of ['reopen', 'download', 'versions', 'delete']) (element(id) as HTMLButtonElement).disabled = busy || !doc;
  (element('close') as HTMLButtonElement).disabled = busy || !active;
  element('document-name').textContent = active ? (active.law ? `법령 · ${tabName(active)}` : active.view ? active.view.name : (doc?.path ?? '새 문서')) : '';
  element('doc-title').textContent = active ? tabName(active) : '';
  const documentArea = document.querySelector('.document')!;
  documentArea.classList.toggle('no-doc', !active); documentArea.classList.toggle('dirty', !!active?.dirty);
  document.querySelector<HTMLElement>('.dirty-label')!.hidden = !active?.dirty;
  const autosave = element('autosave');
  autosave.textContent = active?.locked ? '· 암호 문서라 임시저장 안 됨' : active?.offered ? '· 임시저장 멈춤(복구·버리기 선택 필요)' : active?.draftNote || (active?.draftAt ? `· 이 기기에 임시저장 ${shortTime(active.draftAt).split(' ').pop()}` : '');
  autosave.hidden = !(active?.dirty || active?.locked) || !autosave.textContent;
  element('draft-bar').hidden = !active?.offered;
  if (active?.offered) element('draft-text').textContent = `이 기기에 임시저장본이 있습니다 · ${shortTime(active.offered.savedAt)}`
    + (active.offered.etag !== active.etag ? ' · 그 뒤 원본이 바뀌었습니다' : '');
  document.querySelector<HTMLElement>('.start')!.hidden = !!active;
  for (const proxy of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-proxy]'))) proxy.disabled = (element(proxy.dataset.proxy!) as HTMLButtonElement).disabled;
  for (const row of Array.from(document.querySelectorAll<HTMLElement>('#results .doc-row'))) row.classList.toggle('open', row.dataset.id === doc?.id);
  for (const tab of tabs) {
    const name = tab.button.querySelector<HTMLButtonElement>('.name')!;
    name.textContent = (tab.dirty ? '● ' : '') + tabName(tab);
    name.title = tab.doc?.path ?? tabName(tab);
    tab.button.querySelector<HTMLButtonElement>('.close')!.setAttribute('aria-label', `${tabName(tab)} 닫기`);
  }
}
async function refreshDirty(tab: Tab) {
  // getDocumentState는 부를 때마다 문서를 내보내 해시를 계산한다(2초마다 부르면 큰 문서에서 입력이 끊김). 명령 문맥의 isDirty가 같은 값이다.
  if (tab.editor) try {tab.dirty = tab.creating || tab.restored || (await tab.editor.commands.context()).isDirty === true;} catch {/* keep last state */}
  return tab.dirty;
}

function storeTabs() {
  try {
    sessionStorage.setItem(TABS_KEY, JSON.stringify({active: active?.doc?.id ?? '',
      tabs: tabs.filter(tab => tab.doc).map(tab => ({id: tab.doc!.id, path: tab.doc!.path, name: tab.doc!.name}))}));
  } catch {/* restoring tabs is a convenience only */}
}
function newTab(doc: Doc | null, law: LawRef | null = null, view: ResearchView | null = null): Tab {
  if (tabs.length >= MAX_TABS) throw new Error(`탭은 ${MAX_TABS}개까지 열 수 있습니다. 다른 탭을 닫으세요`);
  const pane = document.createElement('div'); pane.className = 'pane'; element('panes').append(pane);
  const button = document.createElement('div'); button.className = 'tab';
  const name = document.createElement('button'); name.className = 'name'; name.setAttribute('role', 'tab');
  const close = document.createElement('button'); close.className = 'close'; close.textContent = '×';
  button.append(name, close); element('tabs').append(button);
  const tab: Tab = {doc, law, view, etag: '', editor: null, pdfUrl: '', dirty: false, creating: false, loaded: false, pane, button,
    draftKey: doc ? `doc:${doc.id}` : `new:${Date.now()}`, draftAt: 0, draftNote: '', draftTimer: 0, draftSince: 0, draftWait: DRAFT_DELAY_MS, offered: null, restored: false, lost: null, locked: false};
  name.onclick = action(async () => activate(tab), '문서 여는 중');
  close.onclick = action(async () => closeTab(tab));
  button.onauxclick = event => {if (event.button === 1) void action(async () => closeTab(tab))();};
  tabs.push(tab);
  return tab;
}
async function activate(tab: Tab) {
  active = tab;
  for (const other of tabs) {
    other.pane.classList.toggle('active', other === tab);
    other.button.querySelector('.name')!.setAttribute('aria-selected', String(other === tab));
  }
  element('history').hidden = true;
  tab.button.scrollIntoView({block: 'nearest', inline: 'nearest'});
  // The pane must be on screen before the editor starts: an iframe created while hidden measures zero.
  go('doc');
  updateControls(); storeTabs();
  if (!tab.loaded && (tab.doc || tab.law || tab.view)) {
    try {
      await loading(tab, async () => {
        if (tab.law) {await renderLaw(tab.pane, tab.law); tab.loaded = true; message('법령 열기 완료');}
        else if (tab.view) {await renderView(tab.pane, tab.view); tab.loaded = true; message(`${{papers: '선별표', stats: '근거표', rnd: 'R&D 과제', bills: '의안', budget: '예산'}[tab.view.kind]} 열기 완료`);}
        else await load(tab);
      });
    } catch (error) {await closeTab(tab, true); throw error;}
  }
}
async function closeTab(tab: Tab, force = false) {
  if (!force && await refreshDirty(tab)) {
    if (!confirm(`${tabName(tab)}의 미저장 변경을 버리고 닫을까요?`)) return;
    await dropDraft(tab);  // the user chose to discard the changes, so the device copy goes too
  }
  clearTimeout(tab.draftTimer);
  tab.editor?.destroy();
  if (tab.pdfUrl) URL.revokeObjectURL(tab.pdfUrl);
  tab.pane.remove(); tab.button.remove();
  const index = tabs.indexOf(tab); tabs.splice(index, 1);
  if (active === tab) {
    active = null;
    const next = tabs[Math.min(index, tabs.length - 1)];
    // On phones closing a document returns to the list instead of showing another open tab.
    if (next && !PHONE.matches) await activate(next);
  }
  updateControls(); storeTabs();
  if (PHONE.matches && !active && screenOf() === 'doc') history.back();
}
async function loading<T>(tab: Tab, work: () => Promise<T>) {
  tab.pane.dataset.loading = tab.view ? '자료 불러오는 중…' : tab.law ? '법령 불러오는 중…' : isPdf(tab.doc) ? '문서 여는 중…' : '편집기 준비 중…';
  try {return await work();} finally {delete tab.pane.dataset.loading;}
}
async function ensureEditor(tab: Tab) {
  if (tab.editor) return tab.editor;
  busyText = '편집기 준비 중';
  message('편집기 준비 중…');
  const fonts = await readPersonalFonts();
  const editor = await createEditor(tab.pane, {studioUrl: `${location.origin}/rhwp/?chrome=embed&keyboard=hancom`, renderer:fonts ? 'canvaskit' : 'canvas2d', handshakeTimeoutMs: 30000, requestTimeoutMs: 60000});
  try {if (fonts) await supplyPersonalFonts(editor.element.contentWindow,fonts,new URL('/hancom-fonts/',location.origin));}
  catch (error) {editor.destroy(); throw error;}
  tab.editor = editor;
  // Input events in the editor frame (IME composition, the editor's own dialogs) do not always change the document. Mark the
  // tab at once so unload and close stay guarded, then let the editor's saved state decide shortly after: a stray event after
  // a save no longer leaves the tab marked unsaved.
  let verify: number | undefined;
  const changed = () => {
    tab.dirty = true; updateControls(); scheduleDraft(tab);
    clearTimeout(verify); verify = window.setTimeout(() => void refreshDirty(tab).then(updateControls), 800);
  };
  editor.onDocumentChanged(changed);
  // Same-origin iframe key capture runs before embed mode consumes Ctrl+S.
  editor.element.contentWindow!.addEventListener('keydown', saveKey, true);
  editor.element.contentWindow!.addEventListener('input', changed, true);
  // Enter, Backspace, menus and pasting change the document without an input event. Whether they did is asked when the timer runs.
  for (const type of ['keydown', 'pointerup', 'paste', 'drop']) editor.element.contentWindow!.addEventListener(type, () => scheduleDraft(tab), true);
  return editor;
}
// The editor answers for HWP and HWPX only; other content it can open (HML named .hwp) has no password.
const hasPassword = (editor: RhwpEditor) => editor.getSaveProtectionState().then(state => state.requiresPasswordForSave,
  error => {if (error.code !== 'UNSUPPORTED_SAVE_FORMAT') throw new Error('암호 문서인지 확인하지 못해 멈췄습니다. 다시 시도하세요'); return false;});
/** The only way text leaves a tab to be stored. The editor is asked again in the same breath: the file may be read again meanwhile,
 * or its password typed after load() gave up waiting. */
async function exportToStore(tab: Tab, editor: RhwpEditor, format: 'hwp' | 'hwpx') {
  const [exported, secret] = await Promise.all([editor.exportWithReport(format), hasPassword(editor)]);
  if (secret) tab.locked = true;
  return exported;
}
/** The editor locks the copy again with the password typed to open the file, and refuses one that does not reopen with it as this document. */
async function exportLocked(editor: RhwpEditor, format: 'hwp' | 'hwpx') {
  try {
    const state = await editor.getSaveProtectionState();
    return await editor.exportWithOpenPassword({schemaVersion: 1, format, expectedDocumentEpoch: state.documentEpoch, expectedChangeSeq: state.changeSeq});
  } catch (error) {
    // Only a lost or rejected open password needs a reopen; a timeout or a changed document keeps the edits here for another try.
    throw new Error((error as {code?: string}).code === 'PASSWORD_SAVE_FAILED' ? '암호를 지킨 채 저장하지 못해 원본을 그대로 두었습니다. 다시 열어 암호를 넣은 뒤 저장하세요'
      : '암호를 지킨 채 저장하지 못해 원본을 그대로 두었습니다. 고친 글은 이 탭에 남아 있으니 다시 저장하세요');
  }
}
function saveKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault(); event.stopImmediatePropagation(); void action(save)();
  }
}
window.addEventListener('keydown', saveKey, true);
window.addEventListener('beforeunload', event => {if (busy || tabs.some(tab => tab.dirty)) {event.preventDefault(); event.returnValue='';}});

async function load(tab: Tab) {
  const doc = tab.doc!;
  const response = await api(`/api/documents/${doc.id}/content`);
  const bytes = await response.arrayBuffer();
  const etag = response.headers.get('ETag');
  if (!etag) throw new Error('서버 원본 버전을 확인할 수 없습니다');
  if (isPdf(doc)) {
    if (tab.pdfUrl) URL.revokeObjectURL(tab.pdfUrl);
    tab.pdfUrl = URL.createObjectURL(new Blob([bytes], {type:'application/pdf'}));
    let frame = tab.pane.querySelector('iframe');
    if (!frame) {
      // iOS Safari shows only the first page of a PDF inside an iframe; a new tab shows every page.
      const link = document.createElement('a'); link.className = 'button-link'; link.textContent = '새 탭에서 PDF 열기';
      link.href = `/api/documents/${doc.id}/content`; link.target = '_blank'; link.rel = 'noopener';
      frame = document.createElement('iframe'); frame.title = `${doc.name} PDF 조회`; tab.pane.classList.add('pdf'); tab.pane.append(link, frame);
    }
    frame.src = tab.pdfUrl;
  } else {
    const editor = await ensureEditor(tab);
    const panes = element('panes'), wasInert = panes.inert, loadingText = tab.pane.dataset.loading;
    panes.inert = false;
    delete tab.pane.dataset.loading;
    try {await editor.loadFile(bytes, doc.name, {skipUnsavedGuard:true, suppressDialogs:true});}
    finally {panes.inert = wasInert; if (loadingText !== undefined) tab.pane.dataset.loading = loadingText;}
    // Kept on the tab: a draft restored later replaces what the editor knows, not what is on the NAS.
    tab.locked = await hasPassword(editor).catch(() => null);
  }
  tab.etag = etag; tab.loaded = true; tab.creating = false; tab.dirty = false; tab.restored = false; tab.draftAt = 0; tab.draftNote = '';
  tab.offered = isPdf(doc) ? null : await getDraft(tab.draftKey) ?? null;
  rememberOpened(doc);
  if (tab.locked) message(LOCKED, true); else message('문서 열기 완료');
  updateControls();
}
async function openLaw(law: LawRef) {
  const existing = tabs.find(tab => tab.law?.mst === law.mst && tab.law.effective === law.effective);
  const base = input('law-date').value;
  if (existing && existing.law!.base !== base) {existing.law!.base = base; existing.loaded = false;}  // marks and warnings follow the base date
  await activate(existing ?? newTab(null, {id: law.id, mst: law.mst, name: law.name, effective: law.effective, admrul: law.admrul, base}));
}
setupLaw({json, run: action, message, openLaw});
async function openView(view: ResearchView) {
  const key = (v: ResearchView) => v.kind === 'papers' ? `p${v.id}` : v.kind === 'stats' ? `s${v.ids.join(',')}` : JSON.stringify({...v, name: ''});
  const existing = tabs.find(tab => tab.view && key(tab.view) === key(view));
  if (existing) {existing.loaded = false; existing.view = view;}  // reopening refreshes the table
  await activate(existing ?? newTab(null, null, view));
}
async function closeViews(match: (view: ResearchView) => boolean) {
  for (const tab of tabs.filter(tab => tab.view && match(tab.view))) await closeTab(tab, true);
}
setupResearch({json, run: action, message, openView, closeViews});
const MODES = ['docs', 'law', 'papers', 'stats', 'rnd', 'bills', 'budget'] as const;
for (const mode of MODES) element(`mode-${mode}`).onclick = () => {
  element('mode-title').textContent = element(`mode-${mode}`).textContent!;
  for (const other of MODES) {
    element(`${other}-panel`).hidden = other !== mode;
    element(`mode-${other}`).setAttribute('aria-pressed', String(other === mode));
  }
  // On touch screens focusing raises the keyboard over the law text.
  if (mode === 'law' && matchMedia('(pointer:fine)').matches) input('law-query').focus();
};
type Jump = {terms: string[]; caseSensitive: boolean};
async function open(doc: Doc, jump: Jump | null = null) {
  const lost = tabs.find(tab => !tab.doc && tab.lost?.docId === doc.id);
  if (lost) {
    // Its draft is already open without it. A second tab would share the draft's key, so once the original is back that tab becomes
    // the original's, as after '복구'. A list from before the rename still shows a missing one: this request then fails.
    await api(`/api/documents/${doc.id}/text?limit=1`);
    lost.doc = doc; lost.lost = null; lost.creating = false; lost.restored = true;
    rememberOpened(doc);
    message('열려 있던 임시저장본을 이 원본에 연결했습니다. 원본 내용은 더보기의 다시 열기로 봅니다');
  }
  const tab = tabs.find(tab => tab.doc?.id === doc.id) ?? newTab(doc);
  await activate(tab);
  if (jump && tab.loaded) await jumpTo(tab, jump);
}
// A document opened from a search result goes to the first match. Moving the caret is a convenience: failing leaves it open.
async function jumpTo(tab: Tab, jump: Jump) {
  const frame = tab.pane.querySelector('iframe');
  if (tab.pdfUrl && frame) {frame.src = `${tab.pdfUrl}#search=${encodeURIComponent(jump.terms[0])}`; return;}  // viewers without it ignore it
  for (const query of jump.terms) {
    try {if ((await tab.editor!.commands.execute('edit:find-again', {query, caseSensitive: jump.caseSensitive})).ok) return;}
    catch {break;}
  }
  message(`문서 안에서 '${jump.terms[0]}'을(를) 바로 찾지 못했습니다. Ctrl+F로 찾으세요`);
}
function sortParams() {
  return `sort=${element<HTMLSelectElement>('sort').value}&desc=${element<HTMLSelectElement>('sort-dir').value === 'desc'}`;
}
function searchParams() {
  const ext = element<HTMLSelectElement>('filter-ext').value, since = periodStart(Number(element<HTMLSelectElement>('filter-period').value));
  return OPTIONS.filter(name => input(`opt-${name}`).checked).map(name => `&${name}=true`).join('') + '&' + sortParams()
    + (ext ? `&ext=${ext}` : '') + (since ? `&modified_from=${since}` : '');
}
function storeSearchOptions() {
  try {
    localStorage.setItem(SEARCH_KEY, JSON.stringify({sort: element<HTMLSelectElement>('sort').value,
      dir: element<HTMLSelectElement>('sort-dir').value, ext: element<HTMLSelectElement>('filter-ext').value,
      period: element<HTMLSelectElement>('filter-period').value, ...Object.fromEntries(OPTIONS.map(name => [name, input(`opt-${name}`).checked]))}));
  } catch {/* options are a convenience only */}
}
try {
  const saved = JSON.parse(localStorage.getItem(SEARCH_KEY) ?? 'null');
  if (saved) {
    for (const name of OPTIONS) input(`opt-${name}`).checked = !!saved[name];
    if (saved.sort) element<HTMLSelectElement>('sort').value = saved.sort;
    if (saved.dir) element<HTMLSelectElement>('sort-dir').value = saved.dir;
    if (saved.ext) element<HTMLSelectElement>('filter-ext').value = saved.ext;
    if (saved.period) element<HTMLSelectElement>('filter-period').value = saved.period;
  }
} catch {/* ignore */}
// File names are searched by default; document text only with the 내용 포함 option (slow on a large library).
const queryHint = () => {input('query').placeholder = input('opt-content').checked ? '이름·내용 검색 (검색어 모두 포함)' : '파일 이름 검색 (검색어 모두 포함)';};
queryHint();
const formatSize = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
const FOLDER_ICON = '<svg class="i" aria-hidden="true"><use href="#i-folder"/></svg>';
/** One list row: format badge (or folder icon), name, then small lines. Text goes through textContent only.
 * marked: more lines as markPieces() pieces, odd pieces in <mark>. */
function docRow(badge: string, name: string, lines: string[], marked: string[][] = []) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'doc-row';
  const icon = document.createElement('span'); icon.className = `ico ${badge ? badge.toLowerCase() : 'dir'}`;
  if (badge) icon.textContent = badge; else icon.innerHTML = FOLDER_ICON;
  const text = document.createElement('span'); text.className = 't';
  const title = document.createElement('b'); title.textContent = name; text.append(title);
  for (const line of lines) {const small = document.createElement('small'); small.textContent = line; text.append(small);}
  for (const pieces of marked) {
    const small = document.createElement('small');
    pieces.forEach((piece, i) => {if (i % 2) {const mark = document.createElement('mark'); mark.textContent = piece; small.append(mark);} else small.append(piece);});
    text.append(small);
  }
  button.append(icon, text);
  return button;
}
function renderCrumbs() {
  const nav = element('crumbs'); nav.replaceChildren();
  const parts = crumbParts(folder);
  parts.forEach((part, index) => {
    if (index) {const sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = '›'; sep.setAttribute('aria-hidden', 'true'); nav.append(sep);}
    if (index === parts.length - 1) {
      const current = document.createElement('span'); current.className = 'cur'; current.textContent = part.name; current.setAttribute('aria-current', 'page'); nav.append(current);
    } else {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = part.name;
      button.onclick = action(async () => {folder = part.path; await reload();}); nav.append(button);
    }
  });
  element('drop-folder').textContent = parts[parts.length - 1].name;
}
async function browse() {
  const data = await json(`/api/folders?path=${encodeURIComponent(folder)}&${sortParams()}`);
  renderCrumbs();
  element('folders').replaceChildren();
  for (const item of data.folders) {
    const button = docRow('', item.name, []);
    button.onclick = action(async () => {folder=item.path; await reload();}); element('folders').append(button);
  }
  if (!input('query').value.trim()) {results(data.documents, false); element('list-count').textContent = `폴더 ${data.folders.length} · 문서 ${data.documents.length}`;}
}
element('new-folder').onclick = action(async () => {
  const name = prompt('새 폴더 이름')?.trim();
  if (!name) return;
  const made = await json(`/api/folders?path=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}`, {method: 'POST'});
  folder = made.path; await reload();  // inside the new folder, ready for an upload
});
// An empty search box already lists the folder in browse(): search() would fetch it a second time.
async function reload() {await browse(); if (input('query').value.trim()) await search();}
function results(docs: Doc[], showPath: boolean, append = false) {
  if (!append) {element('results').replaceChildren(); element('more-results').hidden = true;}
  // Jump to the words of the search on screen: "더 보기" may run after the box or the options have changed.
  const shown = new URL(searchUrl, location.origin).searchParams;
  for (const doc of docs) {
    if (append && element('results').querySelector(`[data-id="${CSS.escape(doc.id)}"]`)) continue;  // shifted by a refresh
    const lines: string[] = [];
    if (showPath) lines.push(doc.path);
    if (doc.mtime) lines.push(`${shortTime(doc.mtime * 1000)} · ${formatSize(doc.size ?? 0)}`);
    if (doc.status && doc.status !== 'ready') lines.push(doc.error || ({pending:'색인 대기',deferred:'유휴 시 색인',empty:'본문 없음',error:'읽기 오류'}[doc.status] ?? doc.status));
    const jump = jumpTerms(shown.get('q') ?? '', {regex: shown.get('regex') === 'true', case: shown.get('case') === 'true'}, doc.contexts ?? []);
    const contexts = (doc.contexts ?? []).map(line => jump ? markPieces(line, jump.terms, jump.caseSensitive) : [line]);
    const button = docRow(badgeOf(doc.name), doc.name, lines, contexts); button.dataset.id = doc.id;
    // Search-only formats (xlsx·docx·pptx·txt·md) are not opened in a tab: the original file downloads.
    button.onclick = openable(doc.name) ? action(async () => open(doc, jump), '문서 여는 중')
      : () => download(`/api/documents/${doc.id}/content`, doc.name);
    element('results').append(button);
    if (showPath) {  // a found document's attachments and earlier versions usually sit beside it
      const toFolder = document.createElement('button'); toFolder.type = 'button'; toFolder.className = 'row-folder';
      toFolder.textContent = '이 문서의 폴더로'; toFolder.setAttribute('aria-label', `${doc.name}의 폴더로`);
      toFolder.onclick = action(async () => {folder = parentFolder(doc.path); input('query').value = ''; await reload();});
      element('results').append(toFolder);
    }
  }
  updateControls();
}
// "결과 더 보기" asks for the next page of the same search and adds it below.
let nextOffset: number | null = null, shownResults = 0, searchUrl = '';
async function search(append = false) {
  if (!append && !input('query').value.trim()) {await browse(); return;}
  element('list-count').textContent = '검색 중…';
  // "더 보기" continues the search on screen, not what has been typed into the box since.
  const url = append ? searchUrl : `/api/search?q=${encodeURIComponent(input('query').value)}&folder=${encodeURIComponent(folder)}${searchParams()}`;
  const data = await json(url + (append && nextOffset ? `&offset=${nextOffset}` : ''));
  searchUrl = url;  // only once its results are on screen: a failed new search leaves the shown one to continue
  results(data.results, true, append);
  shownResults = (append ? shownResults : 0) + data.results.length;
  nextOffset = data.next_offset ?? null;
  element('list-count').textContent = rangeLabel(data.total, shownResults, data.limited);
  element('more-results').hidden = nextOffset === null;
}
element('more-results').onclick = action(() => search(true), '검색 중');
// Recently opened documents (this browser only), shown on the start card and the phone menu.
function readRecent(): Doc[] {try {return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');} catch {return [];}}
function renderRecent() {
  const list = readRecent();
  for (const section of Array.from(document.querySelectorAll<HTMLElement>('.recent-sec'))) {
    section.hidden = !list.length;
    const box = section.querySelector('.recent-list')!; box.replaceChildren();
    for (const doc of list) {
      const folderPath = doc.path.includes('/') ? doc.path.slice(0, doc.path.lastIndexOf('/')) : '전체';
      const button = docRow(badgeOf(doc.name), doc.name, [folderPath]);
      button.onclick = action(async () => open(doc), '문서 여는 중'); box.append(button);
    }
  }
}
// Documents whose file is gone but whose server backup remains, shown next to the recent list.
type Deleted = {id: string; path: string; name: string; version: string; deleted_at: number; size: number};
async function renderDeleted() {
  const data: {total: number; items: Deleted[]; backup_bytes: number; deleted_bytes: number} = await json('/api/deleted-documents');
  for (const section of Array.from(document.querySelectorAll<HTMLElement>('.deleted-sec'))) {
    section.hidden = !data.total;
    const box = section.querySelector('.deleted-list')!; box.replaceChildren();
    for (const item of data.items.slice(0, 10)) {
      const button = docRow(badgeOf(item.name), item.name, [item.path, `마지막 백업 ${shortTime(item.deleted_at * 1000)} · ${formatSize(item.size)}`]);
      button.onclick = action(async () => restoreDeleted(item), '복원 중'); box.append(button);
    }
    if (data.total > 10) {const more = document.createElement('p'); more.className = 'hint'; more.textContent = `외 ${data.total - 10}건`; box.append(more);}
    // Deleted documents' backups are never pruned by a save: their size tells whether to clear them on the NAS.
    const usage = document.createElement('p'); usage.className = 'hint';
    usage.textContent = `삭제 문서 백업 약 ${formatSize(data.deleted_bytes)} · 전체 백업 약 ${formatSize(data.backup_bytes)}`; box.append(usage);
  }
}
async function restoreDeleted(item: Deleted) {
  const backup = `/api/documents/${item.id}/versions/${item.version}`;
  // An outside delete (SMB, Finder) makes no backup, so its newest backup is the one before the last save.
  if (!confirm(`${item.path}을(를) ${shortTime(item.deleted_at * 1000)} 백업으로 되살릴까요?\n앱 밖에서 지운 문서라면 이 백업 뒤의 수정(마지막 저장 포함)은 들어 있지 않습니다.`)) return;
  let restored: Doc;
  // If-None-Match: * only recreates a missing file: a file made at that path since is never overwritten (409).
  try {restored = await json(`${backup}/restore`, {method: 'POST', headers: {'If-None-Match': '*'}});}
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (confirm(`복원하지 못했습니다: ${reason}\n백업본을 내려받을까요?`)) {
      download(`${backup}/content`, item.name);
    }
    await renderDeleted().catch(() => {/* list only */}); return;
  }
  await reload().catch(() => {/* list only */}); await renderDeleted().catch(() => {/* list only */});
  // An encrypted document is back in its folder even when the editor cannot show it.
  try {await open(restored);} catch (error) {throw new Error(`${restored.path} 복원 완료 · 편집기로 열지 못했습니다: ${error instanceof Error ? error.message : error}`);}
  message(`${restored.path} 복원 완료`);
}
function rememberOpened(doc: Doc) {
  try {localStorage.setItem(RECENT_KEY, JSON.stringify(rememberRecent(readRecent(), doc, Date.now())));} catch {/* convenience only */}
  renderRecent();
}
function showSaveDialog() {
  if (active?.locked) {message(LOCKED, true); return;}
  const doc = active?.doc ?? active?.lost;
  input('save-folder').value = doc?.path.includes('/') ? doc.path.slice(0,doc.path.lastIndexOf('/')) : folder;
  input('save-name').value = doc?.name.replace(/\.(hwp|hwpx)$/i,'') ?? '새 문서';
  element<HTMLSelectElement>('save-format').value = formatOf(doc?.name);
  element<HTMLDialogElement>('save-dialog').showModal();
}
async function persist(path: string, original: boolean) {
  const tab = active;
  if (!tab?.editor) throw new Error('편집기가 준비되지 않았습니다');
  const editor = tab.editor;
  const format = formatOf(path);
  const closeAfter = closeAfterSave; closeAfterSave = false;
  // The server refuses a path that has a file. When that file is gone but a tab still holds it, both tabs would share its id and draft key.
  const target = path.normalize('NFC').split('/').filter(part => part && part !== '.').join('/');  // a folder keeps its own spelling on the server, so both sides are compared in NFC
  if (!original && tabs.some(other => other !== tab && (other.doc ?? other.lost)?.path.normalize('NFC') === target))
    throw new Error('다른 탭에 열린 문서와 같은 이름입니다. 다른 이름으로 저장하거나 그 탭을 먼저 닫으세요');
  // Prevent editing during export/commit, so notifySaved cannot clear newer edits.
  tab.pane.inert = true;
  editor.element.blur();
  try {
    const plain = tab.locked ? null : await exportToStore(tab, editor, format);
    if (tab.locked && !original) throw new Error(LOCKED);
    // Also when the editor could not tell at load() (locked null) and says so now: the plain export above is dropped.
    const exported = tab.locked ? await exportLocked(editor, format) : plain!;
    if (lossy(exported)) {
      throw new Error(`내용 손실 ${exported.contentLoss.count}건: 원본 저장 차단. ${exported.contentLoss.losses.map(loss=>`${loss.code} (${loss.path})`).join(', ')}`);
    }
    const body = toBuffer(exported.bytes);
    const headers: Record<string,string> = {'Content-Type':'application/octet-stream','X-Export-Report':JSON.stringify(exported.contentLoss)};
    if (original) headers['If-Match']=tab.etag;
    const saved: Saved = await json(original ? `/api/documents/${tab.doc!.id}/content` : `/api/documents?path=${encodeURIComponent(path)}`, {method:original?'PUT':'POST',headers,body});
    if (!saved.saved) throw new Error('서버 저장을 확인할 수 없습니다');
    tab.doc=saved; tab.etag=`"${saved.hash}"`; tab.creating=false; tab.loaded=true; tab.restored=false; storeTabs();
    // Saved on the NAS: the device copy (and a new document's temporary key) is no longer needed. An unanswered draft moves to the list.
    await dropDraft(tab);
    const key = `doc:${saved.id}`, left = key === tab.draftKey ? tab.offered : await getDraft(key) ?? null;
    const aside = !!left && await setDraftAside(left);
    tab.draftKey = key; tab.offered = aside ? null : left;
    try {await editor.notifySaved(saved.name); tab.dirty=false;}
    catch {if (tabs.includes(tab)) throw new Error('NAS 저장 완료·편집기 미저장 표시 해제 실패. 다시 열기로 확인하세요');}  // else closed meanwhile
    element<HTMLDialogElement>('save-dialog').close();
    await reload().catch(() => {/* list only */});
    message((saved.warning ?? (saved.indexed ? 'NAS 저장 완료' : '파일 저장 완료·색인 갱신 실패. 새로고침하세요')) + (aside ? " · 답하지 않은 임시저장본은 '복구할 임시저장'으로 옮겼습니다" : ''));
    if (closeAfter && PHONE.matches && active === tab) {closing = true; history.back();}
  } finally {tab.pane.inert=false;}
}
async function save() {
  if (!active?.editor || isPdf(active.doc)) return;
  if (active.doc) await persist(active.doc.path,true); else showSaveDialog();
}
async function uploadFile(file: File) {
  if (file.size>100*1024*1024) throw new Error(`${file.name}: 파일당 100MiB까지 지원합니다`);
  const path=(folder==='.'?'':folder+'/')+file.name;
  return json(`/api/uploads?path=${encodeURIComponent(path)}`,{method:'POST',body:file,headers:{'Content-Type':'application/octet-stream'}});
}
async function uploadAll(files: File[]) {
  const accepted = files.filter(file => /\.(hwp|hwpx|pdf)$/i.test(file.name));  // not openable(): it also passes names without an extension
  const failed: string[] = []; let indexed = 0;
  for (const file of accepted) {
    try {if ((await uploadFile(file)).indexed) indexed++;}
    catch (error) {failed.push(`${file.name}: ${error instanceof Error ? error.message : error}`);}
  }
  await reload().catch(() => {/* list only */});
  const skipped = files.length - accepted.length;
  message([`업로드 ${accepted.length - failed.length}건(색인 ${indexed}건)`, skipped ? `HWP·HWPX·PDF가 아닌 ${skipped}건 건너뜀` : '',
    ...failed].filter(Boolean).join(' · '), failed.length + skipped > 0);
}

element('search-form').onsubmit = event => {event.preventDefault(); void action(search, '검색 중')();};
for (const id of [...OPTIONS.map(name => `opt-${name}`), 'sort', 'sort-dir', 'filter-ext', 'filter-period'])
  element(id).addEventListener('change', () => {storeSearchOptions(); queryHint(); void action(search, '검색 중')();});
element('save').onclick = action(save);
element('save-as').onclick = showSaveDialog;
element('save-cancel').onclick = () => element<HTMLDialogElement>('save-dialog').close();
element('save-dialog').addEventListener('cancel', () => {closeAfterSave = false;});
element('save-cancel').addEventListener('click', () => {closeAfterSave = false;});
element('save-form').onsubmit = event => {event.preventDefault(); void action(async () => {
  const name=input('save-name').value.trim();
  if (!name || /[\/\\]/.test(name)) throw new Error('파일 이름에는 경로 구분자를 사용할 수 없습니다');
  const directory=input('save-folder').value.trim();
  await persist((directory==='.'?'':directory.replace(/\/$/,'')+'/') + name + '.' + element<HTMLSelectElement>('save-format').value,false);
})();};
element('new').onclick=action(async () => {
  const tab = newTab(null);
  try {
    await activate(tab);
    await loading(tab, async () => (await ensureEditor(tab)).newDocument({skipUnsavedGuard:true}));
  } catch (error) {await closeTab(tab, true); throw error;}
  tab.creating=true; tab.dirty=true; tab.loaded=true; updateControls();
  message('새 문서 · 기본 저장 형식 HWPX');
}, '새 문서 준비 중');
element('close').onclick=action(async () => {if (active) await closeTab(active);});
element('delete').onclick=action(async () => {
  const tab = active;
  if (!tab?.doc) return;
  if (await refreshDirty(tab) && !confirm('미저장 변경이 있습니다. 버리고 진행할까요?')) return;
  if (!confirm(`${tab.doc.path}을(를) 삭제할까요? 지운 파일은 서버 백업에 남아 시작 화면 '최근 삭제한 문서'에서 되살릴 수 있습니다.`)) return;
  await json(`/api/documents/${tab.doc.id}`, {method: 'DELETE', headers: {'If-Match': tab.etag}});
  await dropDraft(tab);
  const path = tab.doc.path;
  await closeTab(tab, true); await reload().catch(() => {/* list only */}); await renderDeleted().catch(() => {/* list only */});
  message(`${path} 삭제 완료`);
}, '삭제 중');
element('reopen').onclick=action(async () => {
  const tab = active;
  if (!tab?.doc || (await refreshDirty(tab) && !confirm('미저장 변경을 버리고 다시 열까요?'))) return;
  await loading(tab, () => load(tab));
}, '문서 여는 중');
function download(url: string, name = active?.doc?.name ?? '') {const link=document.createElement('a');link.href=url;link.download=name;link.click();}
element('download').onclick=()=>{if(active?.doc) download(`/api/documents/${active.doc.id}/content`);};
input('upload').onchange=()=>{void action(() => uploadAll(Array.from(input('upload').files ?? [])))().finally(()=>{input('upload').value='';});};
const aside = document.querySelector('aside')!;
aside.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; aside.classList.add('dropping');
});
aside.addEventListener('dragleave', event => {if (!aside.contains(event.relatedTarget as Node)) aside.classList.remove('dropping');});
aside.addEventListener('drop', event => {
  event.preventDefault(); aside.classList.remove('dropping');
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length) void action(() => uploadAll(files))();
});
element('versions').onclick=action(async()=>{
  const tab = active;
  if(!tab?.doc)return;
  const versions=await json(`/api/documents/${tab.doc.id}/versions`);element('version-list').replaceChildren();element('history').hidden=false;
  for(const version of versions){
    const row=document.createElement('div');row.className='version';
    // A version with the content of the open original would only add a backup if restored: no restore button.
    const same=`"${version.hash}"`===tab.etag;
    const label=document.createElement('span');label.textContent=`${new Date(version.created_at*1000).toLocaleString('ko-KR')} · ${version.size}바이트${same?' · 지금 연 원본과 같음':''}`;row.append(label);
    const get=document.createElement('button');get.textContent='다운로드';get.onclick=()=>download(`/api/documents/${tab.doc!.id}/versions/${version.id}/content`);row.append(get);
    const restore=document.createElement('button');restore.textContent='복원';restore.hidden=same;restore.onclick=action(async()=>{
      if((await refreshDirty(tab) && !confirm('미저장 변경을 버리고 진행할까요?'))||!confirm('현재 원본을 백업하고 이 버전으로 복원할까요?'))return;
      const result=await json(`/api/documents/${tab.doc!.id}/versions/${version.id}/restore`,{method:'POST',headers:{'If-Match':tab.etag}});
      tab.doc=result;await load(tab);await activate(tab);await reload().catch(()=>{/* list only */});message(result.indexed?'복원 완료':'파일 복원 완료·색인 갱신 실패');
    });row.append(restore);element('version-list').append(row);
  }
  if(!versions.length)element('version-list').textContent='이전 버전 없음';
});
// Copies of one file kept in several folders: rows of a group come together, deleted one by one with a backup each.
element('duplicates').onclick = action(async () => {
  const data = await json('/api/index/duplicates');
  input('query').value = '';
  searchUrl = '';  // an earlier search's words must not become the jump target of these rows' contexts
  // The start of the hash on each row shows which rows are copies of one another.
  results(data.items.map((item: Doc & {hash: string}) => ({...item, contexts: [`같은 내용 ${item.hash.slice(0, 8)}`]})), true);
  element('list-count').textContent = `중복 ${data.groups}묶음 · 문서 ${data.total}건 · 마지막 색인 기준${data.total > data.items.length ? ` · 처음 ${data.items.length}건 표시` : ''}`;
});
// Between refreshes the status line sums up the index; documents not searchable by content are one tap away.
let indexReasons: {error: string; count: number}[] = [];
let autoIndex = '';  // the nightly window, "2-6"; empty when it is off
async function renderIndexSummary(statusLine = true) {
  const summary = await json('/api/index/summary');
  const missing = summary.total - (summary.counts.ready ?? 0);
  indexReasons = summary.reasons;
  if (statusLine) element('index-status').textContent = indexSummaryText(summary, autoIndex);
  element('index-problems').hidden = !missing;
}
element('index-problems').onclick = action(async () => {
  const data = await json('/api/index/problems');
  input('query').value = '';
  results(data.items, true);
  if (indexReasons.length) {
    const reasons = document.createElement('p'); reasons.className = 'hint';
    reasons.textContent = `읽기 오류 사유: ${indexReasons.map(reason => `${reason.error} ${reason.count}`).join(' · ')}`;
    element('results').prepend(reasons);
  }
  element('list-count').textContent = `미색인 ${data.total}건${data.total > data.items.length ? ` · 처음 ${data.items.length}건 표시` : ''}`;
});
async function watchIndex(id=job){
  if(!id||id!==job)return;  // the job finished, was left by logout or was replaced: another poll owns the new one
  try{const state=await json(`/api/index/${id}`);if(id!==job)return;const label: Record<string,string>={running:'갱신 중',completed:'완료',failed:'실패',cancelled:'중단',interrupted:'중단됨'};element('index-status').textContent=`${state.kind==='deferred'?'대용량 ':''}색인 ${label[state.state]??state.state} · 처리 ${state.processed} · 변경 ${state.updated} · 건너뜀 ${state.skipped} · 오류 ${state.errors}${state.deferred ? ` · 대기열 ${state.deferred}` : ''}${state.state==='failed'&&state.message ? ` · ${state.message}` : ''}${unreadableText(state)}`;
    if(state.state==='running'){setTimeout(()=>void watchIndex(id),1500);}else{element('cancel').hidden=true;job='';await reload();await renderIndexSummary(false).catch(() => {/* the job result stays on the status line */});}
  }catch(error){
    if(id!==job)return;
    // A server restart deletes finished jobs, so asking again would fail forever: show what the job left instead.
    if((error as {status?: number}).status===404){element('cancel').hidden=true;job='';await reload().catch(()=>{});await renderIndexSummary().catch(()=>{});return;}
    message(String(error));setTimeout(()=>void watchIndex(id),5000);  // a dropped connection or re-login resumes
  }
}
element('refresh').onclick=action(async()=>{job=(await json('/api/index',{method:'POST'})).id;element('cancel').hidden=false;void watchIndex();});
element('cancel').onclick=action(async()=>{if(job)await json(`/api/index/${job}/cancel`,{method:'POST'});});
element('logout').onclick=action(async()=>{
  await papersSaved();
  for (const tab of tabs) await refreshDirty(tab);
  if (tabs.some(tab => tab.dirty) && !confirm('미저장 탭이 있습니다. 변경을 버리고 로그아웃할까요?')) return;
  await json('/api/logout',{method:'POST'}); job=''; element('cancel').hidden=true;
  for (const tab of [...tabs]) await closeTab(tab, true);
  try {sessionStorage.removeItem(TABS_KEY); localStorage.removeItem(RECENT_KEY);} catch {/* ignore */}
  await clearDrafts(); renderRecent(); await renderDrafts();
  element('app').hidden=true;element('login').hidden=false;
});
element('login-form').onsubmit=event=>{event.preventDefault();element('login-error').textContent='';void (async()=>{
  try{const response=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:input('password').value})});
    const data=await response.json();if(!response.ok)throw new Error(data.detail);csrf=data.csrf;input('password').value='';await signedIn();
  }catch(error){element('login-error').textContent=error instanceof Error?error.message:String(error);}
})();};
async function restoreTabs() {
  let saved: {active: string; tabs: Doc[]} | null = null;
  try {saved = JSON.parse(sessionStorage.getItem(TABS_KEY) ?? 'null');} catch {return;}
  if (!saved?.tabs?.length || tabs.length) return;
  // Phones show one document at a time, so only the selected tab comes back there.
  const restore = PHONE.matches ? saved.tabs.filter(doc => doc.id === saved!.active).slice(0, 1) : saved.tabs.slice(0, MAX_TABS);
  for (const doc of restore.length ? restore : saved.tabs.slice(0, 1)) newTab(doc);
  // Only the selected tab loads now; the rest load when first selected.
  await activate(tabs.find(tab => tab.doc!.id === saved!.active) ?? tabs[0]);
}
async function signedIn(){
  element('login').hidden=true;element('app').hidden=false;
  // A link like /?doc=<id> (from a note or a search elsewhere) opens that document. The address is cleaned first, so a
  // later reload or a phone back step does not open it again; a phone keeps one document, so restored tabs wait.
  const linked = new URLSearchParams(location.search).get('doc');
  if (linked !== null) history.replaceState(history.state, '', location.pathname);
  try {
    const state = await json('/api/session');
    autoIndex = state.auto_index ?? '';
    element('mode-law').hidden = !state.law; element('mode-stats').hidden = !state.stats; element('mode-rnd').hidden = !state.ntis;
    for (const mode of ['law', 'stats', 'rnd']) document.querySelector<HTMLElement>(`#home-modes [data-mode=${mode}]`)!.hidden = element(`mode-${mode}`).hidden;
    await initResearch(state);
    if (state.law) await listWatchedLaws();
  } catch {/* optional tools stay hidden */}
  await browse();updateControls();renderRecent();
  await renderIndexSummary().catch(() => {/* status line only */});
  for (const key of expiredDraftKeys(await listDrafts(), Date.now())) await deleteDraft(key);
  await renderDrafts();
  if (!(linked && PHONE.matches)) await action(restoreTabs)();
  if (linked !== null) await action(async () => {
    if (!/^[0-9a-f]{64}$/.test(linked)) throw new Error('문서 주소가 올바르지 않습니다');
    const found = await json(`/api/documents/${linked}/text?limit=1`);
    const doc: Doc = {id: found.id, path: found.path, name: found.name};
    if (openable(doc.name)) await open(doc); else download(`/api/documents/${doc.id}/content`, doc.name);
  }, '문서 여는 중')();
  // After the tabs: the list reads every backup and took about 1 s for 1,000 documents x 20 backups.
  await renderDeleted().catch(() => {/* list only */});
}
void (async()=>{try{const state=await json('/api/session');csrf=state.csrf;await signedIn();
  if(state.job){job=state.job;element('cancel').hidden=false;void watchIndex();}}catch{element('login').hidden=false;}})();
let checkingDirty=false;
setInterval(async()=>{
  if(!active?.editor||busy||checkingDirty)return;
  checkingDirty=true;
  try{await refreshDirty(active);updateControls();}
  finally{checkingDirty=false;}
},2000);

// Sidebar width: drag the separator, arrow keys, double-click to reset.
const splitter = element('splitter'), workspace = document.querySelector<HTMLElement>('.workspace')!;
function setSidebar(width: number, remember = true) {
  const clamped = Math.round(Math.max(220, Math.min(width, window.innerWidth * 0.6)));
  workspace.style.setProperty('--sidebar', `${clamped}px`);
  splitter.setAttribute('aria-valuenow', String(clamped));
  if (remember) try {localStorage.setItem(SIDEBAR_KEY, String(clamped));} catch {/* ignore */}
}
try {const width = Number(localStorage.getItem(SIDEBAR_KEY)); if (width) setSidebar(width, false);} catch {/* ignore */}
splitter.addEventListener('pointerdown', event => {
  splitter.setPointerCapture(event.pointerId); document.body.classList.add('resizing');
});
splitter.addEventListener('pointermove', event => {
  if (splitter.hasPointerCapture(event.pointerId)) setSidebar(event.clientX - workspace.getBoundingClientRect().left);
});
splitter.addEventListener('pointerup', event => {
  splitter.releasePointerCapture(event.pointerId); document.body.classList.remove('resizing');
});
splitter.addEventListener('lostpointercapture', () => document.body.classList.remove('resizing'));
splitter.addEventListener('dblclick', () => setSidebar(330));
splitter.addEventListener('keydown', event => {
  const step = event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0;
  if (step) {event.preventDefault(); setSidebar(aside.getBoundingClientRect().width + step);}
});

// ---- Phone screens: menu → function → document, with the browser history so Safari back and edge swipes match the back buttons.
function screenOf() {return element('app').dataset.screen as Screen;}
function go(screen: Screen) {
  if (!PHONE.matches || screenOf() === screen) return;
  if (screen === 'doc') element('doc-back-label').textContent = screenOf() === 'list' ? '목록' : '메뉴';
  element('app').dataset.screen = screen; history.pushState({screen}, '');
}
history.replaceState({screen: 'menu'}, '');
for (const item of Array.from(document.querySelectorAll<HTMLButtonElement>('#home-modes [data-mode]'))) item.onclick = () => {
  element(`mode-${item.dataset.mode}`).click(); go('list');
};
function openCloseSheet(tab: Tab) {
  element('close-desc').textContent = `'${tabName(tab)}'을(를) 닫으면 변경 내용이 사라집니다.`;
  element('close-sheet').hidden = false;
  element('close-sheet').querySelector<HTMLButtonElement>('[data-close=cancel]')!.focus();
}
for (const back of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-back]'))) back.onclick = async () => {
  const tab = active;
  if (screenOf() === 'doc' && tab && await refreshDirty(tab)) openCloseSheet(tab);
  else history.back();
};
window.addEventListener('popstate', event => {
  if (!PHONE.matches) return;
  const next: Screen = event.state?.screen ?? 'menu';
  const tab = active;
  if (screenOf() === 'doc' && next !== 'doc' && tab) {
    // Closing a tab that is still opening or saving would leave that work waiting for a removed editor, and every button locked.
    if (busy) {history.pushState({screen: 'doc'}, ''); closing = false; message(`${busyText}입니다. 끝나면 다시 선택하세요`); return;}
    // A swipe has already moved the history back; put the document entry back and ask first.
    if (!closing && tab.dirty) {history.pushState({screen: 'doc'}, ''); openCloseSheet(tab); return;}
    closing = false;
    element('app').dataset.screen = next;
    void closeTab(tab, true).catch(error => message(String(error), true));
    return;
  }
  if (next === 'doc' && !active) {history.back(); return;}  // forward into a closed document
  element('app').dataset.screen = next;
});
element('close-sheet').onclick = event => {
  const target = event.target as HTMLElement;
  const choice = target.closest<HTMLElement>('[data-close]')?.dataset.close;
  if (!choice && target !== element('close-sheet')) return;
  element('close-sheet').hidden = true;
  // While a save runs the tab cannot close, so its device copy must stay too.
  if (choice === 'discard' && busy) message(`${busyText}입니다. 끝나면 다시 선택하세요`);
  else if (choice === 'discard') {closing = true; if (active) void dropDraft(active); history.back();}
  else if (choice === 'save') {closeAfterSave = true; void action(save)();}
};
// ---- Toolbar menu, search options, proxies for buttons that phones keep in the menu or the start card.
const more = element('more'), moreMenu = element('more-menu');
function setMenu(open: boolean) {moreMenu.hidden = !open; more.setAttribute('aria-expanded', String(open));}
more.onclick = () => setMenu(moreMenu.hidden);
moreMenu.addEventListener('click', event => {if ((event.target as HTMLElement).closest('button,label')) setMenu(false);});
document.addEventListener('click', event => {if (!moreMenu.hidden && !(event.target as HTMLElement).closest('.more-wrap')) setMenu(false);});
document.addEventListener('keydown', event => {if (event.key === 'Escape') {setMenu(false); element('close-sheet').hidden = true;}});
for (const proxy of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-proxy]'))) proxy.onclick = () => element(proxy.dataset.proxy!).click();
element('opt-toggle').onclick = () => {
  const open = element('search-options').classList.toggle('open');
  element('opt-toggle').setAttribute('aria-expanded', String(open));
};
element('start-search').onclick = () => {
  // The card promises a document-text search, which is not the default.
  const content = input('opt-content');
  if (!content.checked) {content.checked = true; content.dispatchEvent(new Event('change'));}
  input('query').focus();
};
element('message').onclick = () => message('');

// ---- Device drafts. Autosave runs 30 s after the last input and no later than 30 s after the first one not stored yet. A document
// that is slow to export freezes the page meanwhile, so for it that limit is 2 minutes. It also runs when the page is hidden (tab
// closed, address changed, app switched): iOS Safari does not reliably fire beforeunload, and a page may be frozen soon after it is
// hidden, so the timer is the main safeguard and the hidden-page save is extra. The NAS original is never written here.
const DRAFT_DELAY_MS = 30000;
function scheduleDraft(tab: Tab) {
  tab.draftSince ||= Date.now();
  clearTimeout(tab.draftTimer);
  tab.draftTimer = window.setTimeout(() => void refreshDirty(tab).then(() => saveDraft(tab)), Math.min(DRAFT_DELAY_MS, tab.draftSince + tab.draftWait - Date.now()));
}
async function saveDraft(tab: Tab) {
  clearTimeout(tab.draftTimer); tab.draftSince = 0;
  // While a draft is offered in the bar, the stored copy is that one: saving now would replace it unanswered.
  const {editor} = tab, wanted = () => tab.dirty && !tab.offered && !tab.locked && tabs.includes(tab);
  if (!editor || !wanted()) return;
  const doc = tab.doc ?? tab.lost, format = formatOf(doc?.name), started = Date.now();
  try {
    const exported = await exportToStore(tab, editor, format);
    tab.draftWait = Date.now() - started > 200 ? 4 * DRAFT_DELAY_MS : DRAFT_DELAY_MS;
    if (tab.locked) {if (tab === active) message(LOCKED, true); updateControls(); return;}
    if (!wanted()) return;  // saved, discarded or closed meanwhile
    // A lossy export must not become a way around the save block in persist().
    if (lossy(exported)) {tab.draftNote = '· 임시저장 불가(내용 손실 위험)'; updateControls(); return;}
    const saved = await putDraft({key: tab.draftKey, docId: tab.doc?.id ?? tab.lost?.docId ?? '', path: doc?.path ?? '', name: doc?.name ?? '새 문서.hwpx',
      etag: tab.etag, savedAt: Date.now(), bytes: toBuffer(exported.bytes)});
    if (saved) {tab.draftAt = Date.now(); tab.draftNote = '';} else tab.draftNote = '· 이 기기에 임시저장 실패';
  } catch {tab.draftNote = '· 이 기기에 임시저장 실패';}
  updateControls(); void renderDrafts();
}
/** The text on screen was saved or given up, so its device copy goes too. A draft still offered in the bar is other text and stays. */
async function dropDraft(tab: Tab) {
  clearTimeout(tab.draftTimer); tab.draftSince = 0; tab.draftAt = 0; tab.draftNote = ''; tab.dirty = false;
  if (!tab.offered) {await deleteDraft(tab.draftKey); void renderDrafts();}
}
/** Gives an unanswered draft a row of its own, opened as a new document: a save has moved the original on and needs its key.
 * Hiding the page stores several tabs in the same millisecond, so the time alone does not name one draft. */
async function setDraftAside(draft: Draft) {
  if (!await putDraft({...draft, key: `new:${draft.savedAt}:${draft.docId}`, docId: ''})) return false;
  await deleteDraft(draft.key); void renderDrafts();
  return true;
}
// An edit without an input event (Enter, pasting) may not have reached tab.dirty yet: ask the editor first.
const saveHiddenDrafts = () => {for (const tab of tabs) if (tab.dirty) void saveDraft(tab); else if (tab.draftSince) void refreshDirty(tab).then(() => saveDraft(tab));};
document.addEventListener('visibilitychange', () => {if (document.visibilityState === 'hidden') saveHiddenDrafts();});
window.addEventListener('pagehide', saveHiddenDrafts);
element('draft-restore').onclick = action(async () => {
  const tab = active, draft = tab?.offered;
  if (!tab?.editor || !draft) return;
  if (await refreshDirty(tab) && !confirm('미저장 변경을 버리고 진행할까요?')) return;
  tab.locked ??= await hasPassword(tab.editor);  // while the editor still holds the file
  await tab.editor.loadFile(draft.bytes, tab.doc?.name ?? draft.name, {skipUnsavedGuard: true, suppressDialogs: true});
  const changed = draft.etag !== tab.etag;
  // Keep the draft's version so saving over an original that changed since is refused (If-Match) instead of overwriting it.
  tab.etag = draft.etag; tab.restored = true; tab.dirty = true; tab.offered = null; tab.draftAt = draft.savedAt;
  message(tab.locked ? LOCKED : changed ? '임시저장본 복구 · 그 뒤 원본이 바뀌어 원본에 저장하면 충돌로 거절됩니다. 다른 이름으로 저장하세요' : '임시저장본을 복구했습니다', !!tab.locked);
}, '임시저장본 여는 중');
element('draft-drop').onclick = action(async () => {
  const tab = active;
  if (!tab) return;
  tab.offered = null; await deleteDraft(tab.draftKey); void renderDrafts();
  scheduleDraft(tab);  // changes made while the bar was open were not saved yet
  message('임시저장본을 버렸습니다');
});
async function openDraft(draft: Draft) {
  const opened = tabs.find(tab => tab.draftKey === draft.key);
  if (opened?.loaded) {await activate(opened); return;}
  // Asked before opening: on a phone a failed open steps the history back, which would then close the draft's own tab.
  const original = !!draft.docId && await api(`/api/documents/${draft.docId}/text?limit=1`).then(() => true, error => {
    if (error.status !== 404) throw error;
    return false;  // renamed, moved or deleted outside the app: the draft opens below as a new document
  });
  if (original) {await open({id: draft.docId, path: draft.path, name: draft.name}); return;}
  if (opened) await closeTab(opened, true);  // a reload brought it back, and it has not read the original that is now gone
  const tab = newTab(null); tab.draftKey = draft.key; tab.etag = draft.etag; tab.lost = draft.path ? draft : null;
  try {
    await activate(tab);
    await loading(tab, async () => (await ensureEditor(tab)).loadFile(draft.bytes, draft.name, {skipUnsavedGuard: true, suppressDialogs: true}));
  } catch (error) {await closeTab(tab, true); throw error;}
  tab.creating = true; tab.dirty = true; tab.loaded = true; tab.draftAt = draft.savedAt; updateControls();
  message(draft.docId ? '원본을 찾지 못해 임시저장본을 새 문서로 열었습니다. 폴더와 이름을 확인해 저장하세요' : '임시저장한 새 문서를 열었습니다');
}
async function renderDrafts() {
  const drafts = (await listDrafts()).sort((a, b) => b.savedAt - a.savedAt);
  for (const section of Array.from(document.querySelectorAll<HTMLElement>('.draft-sec'))) {
    section.hidden = !drafts.length;
    const box = section.querySelector('.draft-list')!; box.replaceChildren();
    for (const draft of drafts) {
      const button = docRow(badgeOf(draft.name), draft.path ? draft.name : '새 문서', [`임시저장 ${shortTime(draft.savedAt)}`]);
      button.onclick = action(async () => openDraft(draft), '문서 여는 중'); box.append(button);
    }
  }
}
