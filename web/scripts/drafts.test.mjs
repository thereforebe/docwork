import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {makeEvent, readPage} from './page/page.mjs';
import {DOC, HML, LOCK, World, hashOf} from './page/world.mjs';

// The real page (index.html, main.ts, drafts.ts) with a stand-in server, device storage, editor and clock: page/world.mjs.
const boot = await readPage(fileURLToPath(new URL('..', import.meta.url)));

/** What a person does on the page. `typed` names each edit 글1, 글2, ... in order. */
async function visit(options) {
  const world = new World(boot, boot.source, options), asked = [];
  world.confirm = text => {asked.push(text); return user.answer;};
  world.start(); await world.settle();
  const user = {world, asked, answer: true, tab: () => world.page.app.active, bar: () => !!world.page.app.active?.offered,
    async act(work) {work(); await world.settle();},
    click: id => user.act(() => world.page.element(id).click()),
    open: (list = '#results', row = 0) => user.act(() => world.page.document.querySelectorAll(`${list} .doc-row`)[row].click()),
    fromList: row => user.open('.m-home .draft-list', row),
    type: (how = '글') => user.act(() => world.type(how)),
    wait: ms => world.pass(ms),
    hide() {const {document} = world.page; document.visibilityState = 'hidden'; document.dispatchEvent(makeEvent('visibilitychange')); document.visibilityState = 'visible';},
    leave: () => world.page.window.dispatchEvent(makeEvent('pagehide')),
    async crash() {world.kill(false); await world.settle();},
    fillSaveAs(name, folder = '.') {
      const {element} = world.page;
      element('save-folder').value = folder; element('save-name').value = name; element('save-format').value = 'hwpx';
      element('save-form').dispatchEvent(makeEvent('submit'));
    },
    async saveAs(name) {await user.click('save-as'); await user.act(() => user.fillSaveAs(name));},
    has: word => world.onDevice().has(word), shows: word => world.onScreen().has(word),
  };
  return user;
}
/** 글1 is on the device only, the document is open again, the bar asks, and 글2 was typed without answering. */
async function unanswered({how, ...options} = {}) {
  const user = await visit(options);
  await user.open(); await user.type(); await user.wait(33000); await user.crash();
  await user.open(); assert.ok(user.bar()); await user.type(how);
  return user;
}
/** 글1 is the draft of a document renamed since, listed on the start card. */
async function renamed(name = DOC) {
  const user = await visit(), {files} = user.world;
  files.delete(DOC); files.set(name, ['원본']); await user.crash();
  await user.open(); await user.type(); await user.wait(33000); await user.crash();
  files.delete(name);
  return user;
}
/** The same, and a new document with 글2 is about to be saved. */
async function renamedAndNew() {
  const user = await renamed();
  await user.click('new'); await user.type(); await user.click('save-as');
  return user;
}

test('a draft whose original was renamed or deleted opens as an unsaved new document', async () => {
  const user = await renamed(); await user.fromList();
  const {dirty, creating, doc, draftKey} = user.tab();
  // The key stays, so saving the new document clears this draft from the list.
  assert.deepEqual({dirty, creating, doc, draftKey}, {dirty: true, creating: true, doc: null, draftKey: [...user.world.drafts.keys()][0]});
  assert.ok(user.shows('글1'));
});

test('a draft whose original is still there opens the original, which then offers the draft', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(33000); await user.crash(); await user.fromList();
  assert.equal(user.tab().doc.path, DOC); assert.ok(user.bar()); assert.ok(!user.shows('글1'));
});

test('a server that cannot answer is not taken for a missing original', async () => {
  const user = await renamed(); user.world.serve = () => ({status: 503}); await user.fromList();
  assert.equal(user.tab(), null); assert.match(user.world.page.element('message').textContent, /503/);
});

test('a draft already open in a tab is shown again, not opened twice', async () => {
  const user = await renamed(); await user.fromList(); const [first] = user.world.page.app.tabs;
  await user.type(); await user.click('new'); await user.fromList();
  assert.equal(user.tab(), first); assert.equal(user.world.page.app.tabs.length, 2); assert.ok(user.shows('글2'));
});

test('a draft opens at once when a reload brought back its tab but its original is gone', async () => {
  const user = await visit(), {world} = user; world.files.set('다른 문서.hwpx', ['다른 원본']); await user.crash();
  await user.open(); await user.type(); await user.wait(33000); await user.open('#results', 1);
  world.kill(true); await world.settle();
  assert.deepEqual(world.page.app.tabs.map(tab => tab.loaded), [false, true]);
  world.files.delete(DOC); await user.fromList();
  assert.ok(user.shows('글1')); assert.equal(world.page.app.tabs.length, 2);
});

test('autosave after opening keeps the name, format and original of a draft whose original is gone', async () => {
  const user = await renamed('보고서.hwp'); const [before] = [...user.world.drafts.values()];
  await user.fromList(); await user.type(); user.world.exports = []; await user.wait(33000);
  const kept = ({key, docId, path, name, etag}) => ({key, docId, path, name, etag});
  assert.deepEqual([...user.world.drafts.values()].map(kept), [kept(before)]);
  assert.deepEqual(user.world.exports, ['hwp']); assert.ok(user.has('글2'));
});

test('opening the original once it is back joins it to the tab that already holds its draft', async () => {
  const user = await visit(), {files} = user.world;
  await user.open(); await user.type(); await user.wait(33000); await user.crash();
  files.delete(DOC); await user.fromList(); files.set(DOC, ['원본']); await user.open();
  // One tab, still unsaved and still on the draft's version, so saving over an original that changed since is refused.
  assert.equal(user.world.page.app.tabs.length, 1);
  const {doc, dirty, creating, restored} = user.tab(); assert.deepEqual({path: doc.path, dirty, creating, restored}, {path: DOC, dirty: true, creating: false, restored: true});
  assert.ok(user.shows('글1')); await user.type(); await user.wait(33000); assert.equal(user.world.drafts.size, 1); assert.ok(user.has('글2'));
});

test('a list from before the rename does not join a draft to an original that is still missing', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(33000); await user.crash();
  user.world.files.delete(DOC); await user.fromList(); await user.open();
  assert.equal(user.world.page.app.tabs.length, 1); assert.equal(user.tab().doc, null); assert.ok(user.tab().creating);
});

test('a new file is not saved at the path of a document another tab holds', async () => {
  const user = await renamed(); await user.fromList(); await user.click('new'); await user.type(); await user.click('save-as');
  // The original is gone, so the server would accept the path and both tabs would then use one draft key. It rewrites these to the same path.
  for (const [name, folder] of [['보고서'], ['보고서', './'], ['보고서', './/'], ['보고서'.normalize('NFD')]]) {
    await user.act(() => user.fillSaveAs(name, folder));
    assert.match(user.world.page.element('message').textContent, /다른 탭/, folder ?? name); assert.equal(user.world.files.size, 0);
  }
  await user.act(() => user.fillSaveAs('다른 보고서')); assert.equal(user.world.files.size, 1);
});

test('autosave leaves an offered draft alone until the user answers', async () => {
  const user = await unanswered(); await user.wait(60000); await user.act(user.hide);
  assert.ok(user.has('글1')); assert.ok(!user.has('글2'));
});

test('restoring asks before it replaces what was typed while the bar was open', async () => {
  const user = await unanswered();
  user.answer = false; await user.click('draft-restore');
  assert.equal(user.asked.length, 1); assert.ok(user.shows('글2')); assert.ok(user.bar());
  user.answer = true; await user.click('draft-restore');
  assert.ok(user.shows('글1')); assert.ok(!user.shows('글2'));
});

for (const [name, leave] of Object.entries({
  'saving': user => user.click('save'),
  'saving under another name': user => user.saveAs('새 이름'),
  'closing without saving': user => user.act(() => user.tab().button.querySelector('.close').click()),
  'deleting the document': user => user.click('delete'),
})) test(`${name} keeps a draft the user has not answered about, and it opens again`, async () => {
  const user = await unanswered();
  await leave(user);
  assert.ok(user.has('글1'));
  await user.crash(); await user.fromList();
  if (user.bar()) await user.click('draft-restore');  // the original is still there and offers it
  assert.ok(user.shows('글1'));
});

test('discarding the offered draft removes it and saves what was typed while the bar was open', async () => {
  for (const how of ['글', 'Enter']) {
    const user = await unanswered({how});
    await user.wait(33000); await user.click('draft-drop');
    assert.ok(!user.has('글1'));
    await user.wait(33000);
    assert.ok(user.has('글2'), how);
  }
});

test('deleting a document the server refuses to delete keeps its draft', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(33000);
  user.world.files.set(DOC, ['원본', '밖에서 고침']); await user.click('delete');
  assert.ok(user.world.files.has(DOC)); assert.ok(user.has('글1')); assert.ok(user.shows('글1'));
});

test('two drafts stored in the same moment are both kept when saves set them aside', async () => {
  const user = await visit(); user.world.files.set('다른 문서.hwpx', ['다른 원본']); await user.crash();
  await user.open('#results', 0); await user.type(); await user.open('#results', 1); await user.type(); await user.act(user.hide); await user.crash();
  for (const row of [0, 1]) {await user.open('#results', row); assert.ok(user.bar()); await user.type(); await user.click('save');}
  assert.ok(user.has('글1')); assert.ok(user.has('글2'));
});

test('swiping back on a phone while a document opens keeps it, and nothing stays locked', async () => {
  const user = await visit({phone: true}), {page} = user.world;
  page.document.querySelectorAll('#results .doc-row')[0].click();  // not settled: the document is on its way
  while (!page.app.active) await Promise.resolve();
  assert.ok(page.app.busy);
  page.history.back(); await user.world.settle();
  assert.equal(page.app.busy, false);
  assert.ok(user.tab().loaded && page.app.tabs.length === 1);
  await user.type(); assert.ok(user.shows('글1'), 'the document can be edited');
  page.history.back(); await user.world.settle();
  assert.equal(page.element('close-sheet').hidden, false, 'the next swipe asks as usual');
});

test('discarding from the phone sheet while a save runs keeps the device copy, as the tab stays open', async () => {
  const user = await visit({phone: true}), {page} = user.world;
  await user.open(); await user.type(); await user.wait(33000); assert.ok(user.has('글1'));
  page.history.back(); await user.world.settle(); assert.equal(page.element('close-sheet').hidden, false);
  page.element('save').click();  // not settled: the save is running
  assert.ok(page.app.busy);
  page.document.querySelectorAll('#close-sheet [data-close=discard]')[0].click();
  assert.ok(user.has('글1')); await user.world.settle();
  assert.equal(page.app.tabs.length, 1);
});

test('swiping back on a phone while a save finishes reports no error', async () => {
  for (let at = 0, used = true; used; at++) {
    const user = await visit({phone: true}); await user.open(); await user.type(); await user.click('save-as');
    user.fillSaveAs('새 이름'); used = await user.world.settle(() => user.world.page.window.userBack(), at);
    const {element} = user.world.page;
    assert.doesNotMatch(element('message').textContent, /실패/, `step ${at}`); assert.ok(user.shows('글1') || user.world.onServer().has('글1'), `step ${at}`);
  }
});

test('a draft that cannot be set aside when the device is full stays in the bar', async () => {
  const user = await unanswered(); user.world.full = true; await user.click('save');
  assert.ok(user.world.onServer().has('글2')); assert.ok(user.bar()); assert.ok(user.has('글1'));
});

test('after a save with the bar open, later edits are drafted again', async () => {
  for (const phone of [false, true]) for (const leave of [user => user.wait(33000), user => user.act(user.hide)]) {
    const user = await unanswered({phone});
    await user.click('save'); await user.type(); await leave(user);
    assert.ok(user.has('글3')); assert.ok(user.has('글1'));
  }
});

test('a draft set aside by a save keeps its name when it is opened and drafted again', async () => {
  const user = await unanswered();
  await user.click('save'); await user.crash(); await user.fromList();
  assert.ok(user.shows('글1')); await user.type(); await user.wait(33000);
  assert.deepEqual([...user.world.drafts.values()].map(draft => draft.name), [DOC]);
  // Saving it over the original, which has moved on, is refused; under a new name it is saved and leaves the list.
  await user.saveAs('보고서'); assert.ok(!user.world.onServer().has('글1'));
  await user.act(() => user.fillSaveAs('새 이름')); assert.ok(user.world.onServer().has('글1')); assert.equal(user.world.drafts.size, 0);
});

test('a new document saved at the old name of a renamed one keeps the draft of the renamed one', async () => {
  const user = await renamedAndNew();
  await user.act(() => user.fillSaveAs('보고서'));
  assert.ok(user.world.onServer().has('글2')); await user.type(); await user.wait(33000);
  assert.ok(user.has('글1')); assert.ok(user.has('글3'));
  await user.crash(); await user.fromList(1);  // newest first: 글3 is the draft of the new document
  assert.ok(user.shows('글1'));
});

test('an autosave that runs during a save neither replaces a listed draft nor offers the saved text', async () => {
  const autosave = ({world}) => {const timer = world.timers.find(timer => timer.delay > 5000); if (timer) world.ring(timer);};
  for (const during of [user => user.hide(), autosave]) for (let at = 0, used = true; used; at++) {
    const user = await renamedAndNew();
    user.fillSaveAs('보고서');
    used = await user.world.settle(() => during(user), at);
    assert.ok(user.has('글1'), `step ${at}`); assert.ok(!user.bar(), `step ${at}`); assert.ok(!user.has('글2'), `step ${at}, ${during.name}`);
  }
});

test('an autosave that runs while a tab closes does not bring back what was discarded', async () => {
  for (let at = 0, used = true; used; at++) {
    const user = await visit(); await user.open(); await user.type(); await user.wait(33000); await user.type();
    user.tab().button.querySelector('.close').click();
    used = await user.world.settle(user.hide, at);
    assert.equal(user.world.drafts.size, 0, `step ${at}`);
  }
});

test('typing without a pause is drafted all the same', async () => {
  const user = await visit(); await user.open();
  for (let count = 0; count < 30; count++) {await user.type(); await user.wait(20000);}
  const late = [...user.world.words].filter(([word, {at}]) => !user.has(word) && user.world.clock - at > 33000);
  assert.deepEqual(late, []);
});

test('edits that send no input event (Enter, menus, pasting) are drafted, also in a tab left at once', async () => {
  for (const how of ['Enter', '메뉴', '붙여넣기']) for (const next of [() => {}, user => user.click('new')]) {
    const user = await visit(); await user.open(); await user.type(how); await next(user); await user.wait(33000);
    assert.ok(user.has('글1'), how);
  }
});

test('a document that is slow to export is exported every two minutes while typing, and 30 s after a pause', async () => {
  const user = await visit(); await user.open(); user.world.exportMs = 900;
  await user.type(); await user.wait(33000);
  assert.ok(user.has('글1')); user.world.exports = [];
  for (let count = 0; count < 30; count++) {await user.type(); await user.wait(20000);}
  const {length} = user.world.exports; assert.ok(length >= 4 && length <= 5, `${length} exports in 10 minutes`);
  await user.wait(13000); assert.ok(user.has('글31'));
});

test('an unsaved document that is left alone is exported once', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(600000);
  assert.equal(user.world.exports.length, 1);
});

test('hiding or leaving the page drafts the last seconds at once, whatever the edit was', async () => {
  for (const how of ['글', 'Enter', '붙여넣기']) for (const go of ['hide', 'leave']) {
    const user = await visit(); await user.open(); await user.type(how); await user.act(user[go]);
    assert.ok(user.has('글1'), `${how}, ${go}`);
  }
});

test('a restored draft does not overwrite an original that changed since', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(33000); await user.crash();
  user.world.files.set(DOC, ['원본', '밖에서 고침']);
  await user.open(); await user.click('draft-restore'); await user.click('save');
  assert.deepEqual(user.world.files.get(DOC), ['원본', '밖에서 고침']); assert.ok(user.shows('글1'));
});

test('a save the server refuses keeps the draft', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(33000); assert.ok(user.has('글1'));
  user.world.files.set(DOC, ['원본', '밖에서 고침']); await user.click('save');
  assert.deepEqual(user.world.files.get(DOC), ['원본', '밖에서 고침']); assert.ok(user.has('글1')); assert.ok(user.shows('글1'));
});

test('an export that loses content is stored nowhere, and the earlier draft stays', async () => {
  const user = await visit(); await user.open(); await user.type(); await user.wait(33000); await user.type();
  user.world.losses = [{code: 'metadataReduced', path: 'section[0]'}];
  await user.click('save'); assert.match(user.world.page.element('message').textContent, /내용 손실 1건/);
  await user.saveAs('새 이름'); await user.wait(33000);
  assert.deepEqual([...user.world.files], [[DOC, ['원본']]]); assert.ok(user.has('글1') && !user.has('글2')); assert.ok(user.shows('글2'));
  user.world.losses = []; await user.click('save');
  assert.ok(user.world.onServer().has('글2'), 'saved once nothing is lost');
});

test('a new document drafts under its file once it is saved', async () => {
  const user = await visit(); await user.click('new'); await user.type(); await user.saveAs('새 이름');
  await user.type(); await user.wait(33000); await user.crash();
  await user.fromList();
  assert.ok(user.bar()); await user.click('draft-restore'); assert.ok(user.shows('글2'));
});

test('a document with a password is saved to its original with that password and never stored without it', async () => {
  const user = await visit(), {files, backups, drafts, page: {element}} = user.world, said = () => element('message').textContent;
  files.set(DOC, [LOCK, '원본']); await user.open();
  const opened = said(), note = element('autosave'); assert.ok(!note.hidden); assert.match(note.textContent, /암호/);  // stays when another notice replaces the first
  await user.type(); await user.wait(33000); await user.act(user.hide); assert.equal(drafts.size, 0);
  await user.click('save-as'); assert.ok(!element('save-dialog').open); assert.match(said(), /원본에 저장하면 연 암호를 그대로 걸어/);
  assert.equal(note.textContent, '· 암호 문서라 임시저장 안 됨');  // saving to the original is not blocked any more
  assert.ok(user.shows('글1') && user.tab().dirty);
  await user.click('save'); assert.deepEqual([...files], [[DOC, [LOCK, '원본', '글1']]]); assert.deepEqual(backups.get(DOC), [[LOCK, '원본']]);
  assert.ok(!user.tab().dirty); assert.match(said(), /NAS 저장 완료/);
  assert.match(opened, /암호/);  // said before the first edit, not at the first save
});

test('a save whose locked copy the editor refuses leaves the original and the text on screen', async () => {
  const user = await visit(), {files, page: {element}} = user.world;
  files.set(DOC, [LOCK, '원본']); await user.open(); await user.type();
  user.tab().editor.exportWithOpenPassword = async () => {throw Object.assign(new Error('The password-save operation failed.'), {code: 'PASSWORD_SAVE_FAILED'});};
  await user.click('save'); assert.deepEqual([...files], [[DOC, [LOCK, '원본']]]);
  assert.match(element('message').textContent, /다시 열어 암호를 넣은/); assert.ok(user.shows('글1') && user.tab().dirty);
  // A timeout is not a lost password: reopening would drop the edits, so it says to save again.
  user.tab().editor.exportWithOpenPassword = async () => {throw Object.assign(new Error('timed out'), {code: 'TIMEOUT'});};
  await user.click('save'); assert.deepEqual([...files], [[DOC, [LOCK, '원본']]]);
  assert.match(element('message').textContent, /이 탭에 남아 있으니 다시 저장/); assert.ok(user.shows('글1') && user.tab().dirty);
});

test('a draft kept from an earlier version of the page does not open a way around that', async () => {
  const user = await visit(), {files, drafts} = user.world;
  await user.open(); await user.type(); await user.wait(33000); await user.crash();
  files.set(DOC, [LOCK, '원본']); [...drafts.values()][0].etag = `"${hashOf([LOCK, '원본'])}"`;
  await user.open(); await user.click('draft-restore'); assert.ok(user.shows('글1'));
  await user.type(); await user.wait(33000); assert.ok(!user.has('글2'));
  await user.click('save'); await user.saveAs('새 이름');
  assert.deepEqual([...files], [[DOC, [LOCK, '원본']]]);
});

test('an autosave that falls while the page reads such a file does not store it either', async () => {
  for (let at = 0, reached = true; reached; at++) {
    const user = await visit(), {world} = user;
    await user.open(); await user.type();
    world.files.set(DOC, [LOCK, '비밀']); world.page.element('reopen').click();
    reached = await world.settle(user.hide, at);
    assert.ok(!user.has('비밀'), `자동 저장이 ${at}번째 일 앞에 옴`);
  }
});

test('a password typed after the page gave up waiting does not open a way around that', async () => {
  const user = await visit(), {world} = user, {files} = world; await user.open();
  const {editor} = user.tab(), {loadFile} = editor; let late;
  editor.loadFile = async (...given) => {late = () => loadFile(...given); throw new Error('Request timeout: loadFile');};
  files.set(DOC, [LOCK, '비밀']); await user.click('reopen'); await user.act(late); assert.ok(user.shows('비밀'));
  await user.type(); await user.wait(33000); assert.ok(!user.has('비밀'));
  for (const id of ['message', 'autosave']) assert.match(world.page.element(id).textContent, /암호 문서/);  // not the time of an older draft
  await user.saveAs('새 이름'); assert.deepEqual([...files], [[DOC, [LOCK, '비밀']]]);
  assert.match(world.page.element('message').textContent, /암호 문서입니다/);  // refused here, not by the server
});

test('a password typed late is noticed by a save that comes before any autosave', async () => {
  const user = await visit(), {files} = user.world; await user.open();
  const {editor} = user.tab(), {loadFile} = editor; let late;
  editor.loadFile = async (...given) => {late = () => loadFile(...given); throw new Error('Request timeout: loadFile');};
  files.set(DOC, [LOCK, '비밀']); await user.click('reopen'); await user.act(late);
  await user.type(); await user.saveAs('새 이름'); assert.deepEqual([...files], [[DOC, [LOCK, '비밀']]]);
});

/** The editor fails to say whether the file has a password until the returned function is called. */
const silence = editor => {
  const {getSaveProtectionState} = editor;
  editor.getSaveProtectionState = async () => {throw Object.assign(new Error('The password-save operation failed.'), {code: 'PASSWORD_SAVE_FAILED'});};
  return () => {editor.getSaveProtectionState = getSaveProtectionState;};
};

test('a file opens although the editor cannot say whether it has a password, and nothing is stored until it can', async () => {
  const user = await visit(), {files, page: {element}} = user.world;
  await user.open(); const answer = silence(user.tab().editor);
  files.set(DOC, ['밖에서 고침']); await user.click('reopen'); assert.ok(user.shows('밖에서 고침'));
  await user.type(); await user.wait(33000); assert.ok(!user.has('글1')); assert.match(element('autosave').textContent, /임시저장 실패/);
  await user.click('save'); assert.match(element('message').textContent, /확인하지 못해.*다시 시도/); assert.deepEqual(files.get(DOC), ['밖에서 고침']);
  answer(); await user.click('save'); assert.deepEqual(files.get(DOC), ['밖에서 고침', '글1']);
});

test('a file whose password the editor could not tell of at first is saved locked with it', async () => {
  const user = await visit(), {files} = user.world;
  await user.open(); const answer = silence(user.tab().editor);
  files.set(DOC, [LOCK, '원본']); await user.click('reopen'); assert.equal(user.tab().locked, null);
  answer(); await user.type(); await user.click('save'); assert.deepEqual(files.get(DOC), [LOCK, '원본', '글1']);
});

test('restoring a draft does not hide a password the editor could not tell of', async () => {
  const user = await visit(), {files, drafts} = user.world;
  await user.open(); await user.type(); await user.wait(33000);
  files.set(DOC, [LOCK, '원본']); [...drafts.values()][0].etag = `"${hashOf([LOCK, '원본'])}"`;
  await user.crash(); await user.open(); const answer = silence(user.tab().editor); await user.click('reopen');
  await user.click('draft-restore'); assert.ok(!user.shows('글1') && user.bar());
  answer(); await user.click('draft-restore'); assert.ok(user.shows('글1')); assert.match(user.world.page.element('message').textContent, /암호 문서입니다/);
  await user.click('save'); assert.deepEqual([...files], [[DOC, [LOCK, '원본']]]);
});

test('a document known to have a password is exported only with it', async () => {
  const user = await visit(), {files, exports} = user.world;
  files.set(DOC, [LOCK, '원본']); await user.open(); await user.type(); await user.click('save');
  assert.deepEqual(exports, ['sealed hwpx']);
});

test('a document can be saved again once its file has no password', async () => {
  const user = await visit(), {files} = user.world;
  files.set(DOC, [LOCK, '원본']); await user.open();
  files.set(DOC, ['원본']); await user.click('reopen'); await user.type(); await user.click('save');
  assert.deepEqual(files.get(DOC), ['원본', '글1']);
});

test('content the editor cannot be asked about, HML named .hwp, is saved as before', async () => {
  const user = await visit(), {files} = user.world;
  files.set(DOC, [HML, '원본']); await user.open(); await user.type(); await user.click('save');
  assert.deepEqual(files.get(DOC), [HML, '원본', '글1']);
});

test('opening a document unlocks panes and clears the loading overlay while loadFile runs', async () => {
  const user = await visit(), {files, page: {element}} = user.world;
  files.set(DOC, [LOCK, '원본']);
  let during = null, after = null;
  await user.open();
  const tab = user.tab(), origLoad = tab.editor.loadFile.bind(tab.editor), origProt = tab.editor.getSaveProtectionState.bind(tab.editor);
  tab.editor.loadFile = async (...args) => {
    during = {inert: element('panes').inert, loading: tab.pane.dataset.loading};
    return origLoad(...args);
  };
  tab.editor.getSaveProtectionState = async (...args) => {
    after = {inert: element('panes').inert, loading: tab.pane.dataset.loading};
    return origProt(...args);
  };
  await user.click('reopen');
  assert.deepEqual(during, {inert: false, loading: undefined});
  assert.deepEqual(after, {inert: true, loading: '편집기 준비 중…'});
  assert.equal(element('panes').inert, false);
});
