import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

// main.ts runs the page when loaded, so only the functions a draft goes through are taken out of it.
const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const code = [/async function api\([\s\S]*?\n\}/, /async function openDraft\([\s\S]*?\n\}/, /async function saveDraft\([\s\S]*?\n\}/]
  .map(part => stripTypeScriptTypes(source.match(part)[0])).join('\n');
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

test('autosave after opening keeps the name, format and original of a draft whose original is gone', async () => {
  const old = {...draft, path: '사업/보고서.hwp', name: '보고서.hwp'}, stored = [], tabs = [];
  const editor = {loadFile: async () => {}, exportWithReport: async format => ({bytes: `edited ${format}`})};
  const run = new Function('fetch', 'element', 'tabs', 'newTab', 'activate', 'loading', 'ensureEditor', 'updateControls', 'message', 'renderDrafts',
    'formatOf', 'lossy', 'toBuffer', 'putDraft', `let csrf = ''; ${code}; return {openDraft, saveDraft};`);
  const {openDraft, saveDraft} = run(async () => new Response('{}', {status: 404}), () => ({}), tabs,
    () => {const tab = {doc: null, etag: ''}; tabs.push(tab); return tab;}, async () => {}, async (tab, work) => work(),
    async tab => (tab.editor = editor), () => {}, () => {}, async () => {},
    name => name?.endsWith('.hwp') ? 'hwp' : 'hwpx', () => false, bytes => bytes, async record => {stored.push(record); return true;});
  await openDraft(old);
  await saveDraft(tabs[0]);
  assert.deepEqual(stored.map(({savedAt, ...record}) => record),
    [{key: 'doc:d1', docId: 'd1', path: '사업/보고서.hwp', name: '보고서.hwp', etag: '"e"', bytes: 'edited hwp'}]);
});
