import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

// main.ts runs the page when loaded, so only the functions a draft goes through are taken out of it.
const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const take = name => stripTypeScriptTypes(source.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}`))[0]);
const code = ['api', 'openDraft', 'saveDraft'].map(take).join('\n');
const draft = {key: 'doc:d1', docId: 'd1', path: '보고서.hwpx', name: '보고서.hwpx', etag: '"e"', savedAt: 5, bytes: 'unsaved work'};

/** Opens the draft from the list while the server answers `status` for its original. Returns what is on screen after. */
async function choose(status, tabs = []) {
  const shown = {originals: [], active: null};
  const response = () => new Response(JSON.stringify({detail: '서버 답'}), {status});
  const open = async doc => {if (status !== 200) throw Object.assign(new Error('서버 답'), {status}); shown.originals.push(doc.id);};
  const run = new Function('fetch', 'element', 'open', 'tabs', 'newTab', 'activate', 'loading', 'ensureEditor', 'closeTab', 'updateControls', 'message',
    `let csrf = ''; ${code}; return openDraft;`);
  const openDraft = run(async () => response(), () => ({}), open, tabs, () => {const tab = {}; tabs.push(tab); return tab;},
    async tab => {shown.active = tab;}, async (tab, work) => work(),
    async tab => ({loadFile: async bytes => {tab.text = bytes;}}), async tab => {tabs.splice(tabs.indexOf(tab), 1);}, () => {}, () => {});
  const error = await openDraft(draft).then(() => null, reason => reason.message);
  return {...shown, tabs, error};
}

test('a draft whose original was renamed or deleted opens as an unsaved new document', async () => {
  const {tabs, error, originals} = await choose(404);
  assert.equal(error, null);
  assert.deepEqual(originals, []);
  // The key stays, so saving the new document clears this draft from the list.
  assert.deepEqual(tabs.map(({text, dirty, creating, draftKey}) => ({text, dirty, creating, draftKey})),
    [{text: 'unsaved work', dirty: true, creating: true, draftKey: 'doc:d1'}]);
});

test('a draft whose original is still there opens the original, which then offers the draft', async () => {
  assert.deepEqual(await choose(200), {originals: ['d1'], active: null, tabs: [], error: null});
});

test('a server that cannot answer is not taken for a missing original', async () => {
  assert.deepEqual(await choose(503), {originals: [], active: null, tabs: [], error: '서버 답'});
});

test('a draft already open in a tab is shown again, not opened twice', async () => {
  const tab = {draftKey: 'doc:d1', text: 'edited since'};
  assert.deepEqual(await choose(404, [tab]), {originals: [], active: tab, tabs: [tab], error: null});
});

/** The functions with a server that no longer has the original until `server.status` says so, and what they stored on the device. */
function device() {
  const server = {status: 404}, stored = [], recent = [], tabs = [], editor = {loadFile: async () => {}, exportWithReport: async format => ({bytes: `edited ${format}`})};
  const run = new Function('fetch', 'element', 'tabs', 'newTab', 'activate', 'loading', 'ensureEditor', 'updateControls', 'message', 'renderDrafts',
    'formatOf', 'lossy', 'toBuffer', 'putDraft', 'rememberOpened', `let csrf = ''; ${code}; ${take('open')}; return {open, openDraft, saveDraft};`);
  return {server, stored, recent, tabs, editor, ...run(async () => new Response('{}', {status: server.status}), () => ({}), tabs,
    doc => {const tab = {doc, etag: '', draftKey: `doc:${doc?.id}`}; tabs.push(tab); return tab;}, async () => {}, async (tab, work) => work(),
    async tab => (tab.editor = editor), () => {}, () => {}, async () => {},
    name => name?.endsWith('.hwp') ? 'hwp' : 'hwpx', () => false, bytes => bytes, async record => {stored.push(record); return true;}, doc => {recent.push(doc);})};
}

test('autosave after opening keeps the name, format and original of a draft whose original is gone', async () => {
  const {openDraft, saveDraft, stored, tabs} = device();
  await openDraft({...draft, path: '사업/보고서.hwp', name: '보고서.hwp'});
  await saveDraft(tabs[0]);
  assert.deepEqual(stored.map(({savedAt, ...record}) => record),
    [{key: 'doc:d1', docId: 'd1', path: '사업/보고서.hwp', name: '보고서.hwp', etag: '"e"', bytes: 'edited hwp'}]);
});

test('autosave leaves an offered draft alone until the user restores or discards it', async () => {
  const {saveDraft, stored, tabs, editor} = device();
  const tab = {doc: {id: 'd1', path: '보고서.hwpx', name: '보고서.hwpx'}, draftKey: 'doc:d1', etag: '"e"', editor, dirty: true, offered: draft};
  tabs.push(tab);
  await saveDraft(tab);
  assert.deepEqual(stored, []);
  tab.offered = null;
  await saveDraft(tab);
  assert.deepEqual(stored.map(({key, bytes}) => ({key, bytes})), [{key: 'doc:d1', bytes: 'edited hwpx'}]);
});

const original = {id: 'd1', path: '보고서.hwpx', name: '보고서.hwpx'};
test('opening the original once it is back joins it to the tab that already holds its draft', async () => {
  const {server, open, openDraft, saveDraft, stored, recent, tabs} = device();
  await openDraft(draft);
  server.status = 200;
  await open(original);
  // One tab, still unsaved and still on the draft's version, so saving over an original that changed since is refused.
  assert.deepEqual(tabs.map(({doc, etag, dirty, creating, restored}) => ({doc, etag, dirty, creating, restored})),
    [{doc: original, etag: '"e"', dirty: true, creating: false, restored: true}]);
  assert.deepEqual(recent, [original]);  // listed under recent documents like any other open
  await saveDraft(tabs[0]);
  assert.deepEqual(stored.map(({key, docId}) => ({key, docId})), [{key: 'doc:d1', docId: 'd1'}]);
});

test('a list from before the rename does not join a draft to an original that is still missing', async () => {
  const {open, openDraft, tabs} = device();
  await openDraft(draft);
  await assert.rejects(open(original));
  assert.deepEqual(tabs.map(({doc, creating}) => ({doc, creating})), [{doc: null, creating: true}]);
});

test('discarding the offered draft saves what was typed while the bar was open', async () => {
  const click = source.match(/element\('draft-drop'\)\.onclick = action\(([\s\S]*?\n\})\);/)[1];
  const stored = [], timers = [], editor = {exportWithReport: async () => ({bytes: 'typed since'})};
  const tab = {doc: original, draftKey: 'doc:d1', etag: '"e"', editor, dirty: true, offered: draft};
  const names = ['saveDraft', 'scheduleDraft', 'dropDraft'].map(take).join('\n');
  await new Function('active', 'tabs', 'window', 'clearTimeout', 'deleteDraft', 'putDraft', 'formatOf', 'lossy', 'toBuffer', 'updateControls', 'renderDrafts',
    'message', `const DRAFT_DELAY_MS = 30000; ${names}; return (${click})();`)(tab, [tab], {setTimeout: work => timers.push(work)}, () => {}, async () => {},
    async record => {stored.push(record.bytes); return true;}, () => 'hwpx', () => false, bytes => bytes, () => {}, async () => {}, () => {});
  for (const work of timers) work();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(stored, ['typed since']);
});

test('a new file is not saved at the path of a document another tab holds', async () => {
  const requests = [], tab = {doc: null, pane: {}, editor: {element: {blur() {}}, exportWithReport: async () => ({bytes: '', contentLoss: {}}), notifySaved: async () => {}}};
  // The original is gone, so the server would accept the path and both tabs would then use one draft key.
  const persist = path => new Function('active', 'tabs', 'json', 'formatOf', 'lossy', 'toBuffer', 'storeTabs', 'dropDraft', 'element', 'reload', 'message', 'PHONE',
    `let closeAfterSave = false; ${take('persist')}; return persist(${JSON.stringify(path)}, false);`)(tab, [{doc: null, lost: draft}, tab],
    async url => {requests.push(decodeURIComponent(url)); return {saved: true, id: 'd2', hash: 'h', name: path};}, () => 'hwpx', () => false, bytes => bytes, () => {},
    async () => {}, () => ({close() {}}), async () => {}, () => {}, {});
  // The server rewrites these to the same path, so they are the same document.
  for (const path of ['보고서.hwpx', './보고서.hwpx', './/보고서.hwpx', '보고서.hwpx'.normalize('NFD')]) await assert.rejects(persist(path), /다른 탭/, path);
  assert.deepEqual(requests, []);
  await persist('다른 보고서.hwpx');
  assert.deepEqual(requests, ['/api/documents?path=다른 보고서.hwpx']);
});
