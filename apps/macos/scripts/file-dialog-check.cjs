// 열기·저장 점검(Electron, 실제 main.js): 앱이 파일 경로를 알아 문서마다 자기 파일에만 쓰는지 본다.
// 1) Studio 화면의 열기로 연 두 폴더의 같은 이름 문서가 창을 따로 쓰고, 저장이 각자의 파일에만 들어간다. 이미 연 파일은 그 창을 앞으로 가져온다.
// 2) 다른 이름으로 저장하면 그 뒤의 저장은 새 파일에 쓴다. 취소하거나 다른 창이 연 파일을 고르면 아무것도 쓰지 않고 미저장으로 남는다.
// 3) 같은 창에서 새 문서로 바꾸면 앞 파일의 창이 아니다.
// 4) 연 뒤 다른 곳에서 바뀐 파일은 저장 전에 묻는다. 다른 곳에 저장을 고르면 덮어쓰지 않고 저장 위치를 묻는다(다운로드 저장).
// 5) 저장하지 못하면 까닭을 알린 뒤에 저장 위치를 묻고, 그 저장(다운로드)까지 실패해도 알린다.
// 6) 편집 화면에 끌어다 놓은 문서는 새 창에 연다. 지금 문서와 그 파일은 그대로다.
// 7) 비정상 종료 뒤 파일을 열며 시작한 창에서도 '문서 복구'가 된다. 다른 창이 고치고 있는 문서는 복구 후보가 아니고 '삭제'로도 지워지지 않는다.
// macOS 대화상자와 제목 막대의 파일 아이콘만 대역으로 바꾼다(실제 조작·표시는 사용자 확인). 실행: npx electron scripts/file-dialog-check.cjs
'use strict';
require('./check-env.cjs')('apps/macos/static', { override: null }); // main.js가 자기 자원을 띄운다
const { app, BrowserWindow, dialog, session } = require('electron');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { hwpxTexts } = require('./hwpx-text.cjs');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-dialog-check-')));
app.setPath('appData', dir); // main.js의 설정·최근 문서·단일 인스턴스 잠금을 사용 중인 앱과 나눈다
const file = (...p) => { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
const A = file('a', '같은 이름.hwpx'), B = file('b', '같은 이름.hwpx'), C = file('c', '새 이름.hwpx'), D = file('c', '형식.hwp');
const R = file('c', '잠긴 파일.hwpx'), Z = file('z', '내려받은 파일.hwpx'), E = file('c', '마지막.hwpx');

let toOpen = null, toSave = null; // null이면 대화상자에서 취소한 것
const saveDialogs = [], errors = [], prompts = [];
let answer = 0; // 변경 확인 창에서 고를 단추 번호
dialog.showOpenDialog = async () => ({ canceled: !toOpen, filePaths: toOpen ? [toOpen] : [] });
dialog.showSaveDialog = async (_win, options) => { saveDialogs.push(options.defaultPath); return { canceled: !toSave, filePath: toSave || '' }; };
dialog.showErrorBox = (title) => errors.push(title);
const failures = []; // 저장하지 못했다고 알린 까닭
dialog.showMessageBox = async (_win, options) => { (options.message.endsWith('저장하지 못했습니다.') ? failures : prompts).push(options.buttons ? options.message : options.detail); return { response: answer }; };

// GitHub Intel 실행기는 아이콘 서비스가 답하지 않아 setRepresentedFilename이 주 프로세스를 몇 분씩 막는다(진단 실행 51327767072). 값만 기억한다.
const represented = new WeakMap();
BrowserWindow.prototype.setRepresentedFilename = function (file) { represented.set(this, file); };

require(process.env.HWP_MAIN || '../main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, test, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) { const v = await test(); if (v) return v; }
  throw new Error(`시간 초과: ${what}`);
}
const shown = (win) => represented.get(win) ?? '';
const js = (win, code) => win.webContents.executeJavaScript(code);
const ready = (win) => until('Studio 준비', () => js(win, 'Boolean(window.__hwpStudio)').catch(() => false), 90000);
const command = (win, id) => { js(win, `void window.__hwpStudio.commands.execute(${JSON.stringify(id)}, undefined, { allowDialog: true })`); };
const attached = (win) => js(win, 'window.__hwpStudio.element.contentWindow.rhwpStudio.files.getHandle()?.name'); // 문서에 붙은 파일
const dirty = (win) => js(win, 'window.__hwpStudio.commands.context().then((c) => c.isDirty)');
const text = async (win, f) => (await hwpxTexts(win.webContents, execFileSync('unzip', ['-p', f, 'Contents/section0.xml'], { encoding: 'utf8' }), { unit: null }))[0];
async function type(win, value) {
  await js(win, `(() => { const d = window.__hwpStudio.element.contentDocument; d.querySelector('textarea').focus(); d.execCommand('insertText', false, ${JSON.stringify(value)}); })()`);
  await until('입력 반영', () => dirty(win));
}
// Studio의 이름 대화상자에서 확인을 누른다.
const confirmName = (win) => until('이름 대화상자', () => js(win, `(() => {
  const b = window.__hwpStudio.element.contentDocument.querySelector('button.dialog-btn-primary'); b?.click(); return Boolean(b); })()`));
async function saveAs(win, id, target) {
  const before = saveDialogs.length;
  toSave = target;
  command(win, id);
  await confirmName(win);
  await until('저장 대화상자', () => saveDialogs.length > before, 10000);
}
const save = async (win) => { command(win, 'file:save'); await until('저장 완료', async () => !(await dirty(win)), 15000); };

app.whenReady().then(async () => {
  try {
    const first = await until('첫 창', () => BrowserWindow.getAllWindows()[0]);
    await ready(first);
    const blank = Buffer.from(await until('빈 문서', () => js(first, 'window.__hwpStudio.exportHwpx().then((b) => Array.from(b), () => null)')));
    fs.writeFileSync(A, blank);
    fs.writeFileSync(B, blank);

    // 1. 같은 이름의 두 파일
    toOpen = A;
    command(first, 'file:open');
    await until('첫 문서', () => js(first, 'Boolean(window.__hwpLoaded)'));
    toOpen = B;
    command(first, 'file:open');
    const second = await until('둘째 창', () => BrowserWindow.getAllWindows().find((w) => w !== first));
    await ready(second);
    await until('둘째 문서', () => js(second, 'Boolean(window.__hwpLoaded)'));
    await type(first, '첫째');
    await type(second, '둘째');
    await save(first);
    await save(second);
    assert.deepStrictEqual([await text(first, A), await text(first, B)], ['첫째', '둘째'], '각자의 파일에만 저장');
    assert.deepStrictEqual(saveDialogs, [], '연 파일은 위치를 다시 묻지 않는다');
    assert.deepStrictEqual(prompts, [], '자기 저장 뒤에는 묻지 않는다');

    // 4. 다른 앱이 A를 고쳤다(시각은 같은 ms를 피해 앞으로 옮긴다).
    const changed = fs.readFileSync(B), later = new Date(Date.now() + 5000);
    fs.writeFileSync(A, changed);
    fs.utimesSync(A, later, later);
    let downloads = 0;
    session.defaultSession.once('will-download', (_e, item) => { downloads += 1; item.cancel(); }); // 저장 위치 창에서 취소한 것
    answer = 1;
    await type(first, '바뀐 뒤');
    command(first, 'file:save');
    await until('변경 확인', () => prompts.length === 1, 15000);
    await until('다른 곳에 저장(다운로드)', () => downloads === 1, 15000);
    assert.ok(changed.equals(fs.readFileSync(A)), '다른 곳에 저장을 고르면 덮어쓰지 않는다');
    assert.strictEqual(await dirty(first), true, '미저장 유지');
    answer = 0;
    await save(first);
    assert.ok((await text(first, A)).includes('바뀐 뒤'), '덮어쓰기');
    await type(first, '다시');
    await save(first);
    assert.strictEqual(prompts.length, 2, '덮어쓴 뒤의 저장은 묻지 않는다');
    assert.deepStrictEqual([shown(first), shown(second)], [A, B]);
    toOpen = A.normalize('NFD');
    command(second, 'file:open');
    await wait(2000);
    assert.strictEqual(BrowserWindow.getAllWindows().length, 2, '이미 연 파일은 새 창에 열지 않는다');

    // 2. 다른 이름으로 저장.
    // 저장한 파일은 1초마다 보는 확인(host.js)을 기다리지 않고 알려야, 저장하고 바로 종료해도 새 파일을 기억한다.
    // 그 확인을 멈춰 두면 저장할 때 알리지 않는 한 아래의 '새 파일의 창'이 오지 않는다.
    // 이 창의 호스트 타이머가 모두 멈춘다(편집 상태 알림 followEdited 포함). 앱이 아는 편집 상태에 기대는 단계는 다른 창에 둔다.
    await js(first, 'for (let id = setInterval(() => {}, 1e9); id > 0; id--) clearInterval(id)');
    await saveAs(first, 'file:save-as', C);
    await until('새 파일의 창', () => shown(first) === C, 10000);
    assert.strictEqual(saveDialogs[0], A, '지금 문서의 폴더에서 시작한다');
    await type(first, '셋째');
    await save(first);
    assert.deepStrictEqual([(await text(first, A)).includes('셋째'), (await text(first, C)).includes('셋째')], [false, true], '그 뒤의 저장은 새 파일에');
    await type(first, '넷째');
    await saveAs(first, 'file:save-as', null);
    await wait(1500);
    assert.deepStrictEqual([await dirty(first), await attached(first)], [true, path.basename(C)], '취소');
    // 고른 파일에 쓰지 못하면 다운로드로 저장한다. 그 뒤의 저장은 앞 파일을 덮어쓰지 않고 위치를 다시 묻는다.
    fs.writeFileSync(R, blank, { mode: 0o444 });
    session.defaultSession.once('will-download', (_e, item) => item.setSavePath(Z));
    const kept = fs.readFileSync(C);
    await saveAs(first, 'file:save-as', R);
    await until('다운로드 저장', async () => fs.existsSync(Z) && !(await dirty(first)), 15000);
    await type(first, '덧붙임');
    toSave = E;
    await save(first);
    assert.ok(kept.equals(fs.readFileSync(C)), '앞 파일은 그대로');
    assert.ok((await text(first, E)).includes('덧붙임'), '새로 고른 파일에 저장');
    await until('새 파일의 창', () => shown(first) === E, 5000);
    await type(first, '넷째');
    const other = fs.readFileSync(B);
    await saveAs(first, 'file:save-as', B);
    await wait(1500);
    assert.deepStrictEqual([await dirty(first), await attached(first), errors.length], [true, path.basename(E), 1], '다른 창이 연 파일');
    assert.ok(other.equals(fs.readFileSync(B)), '다른 창의 파일은 그대로');
    const wrong = file('w', '틀린 확장자.hwp');
    await saveAs(first, 'file:save-as', wrong);
    await wait(1500);
    assert.deepStrictEqual([await dirty(first), await attached(first), errors.length, fs.existsSync(wrong)], [true, path.basename(E), 2, false], '확장자가 다른 이름');
    await saveAs(first, 'file:save-as-hwp', D);
    await until('HWP 저장', () => shown(first) === D, 10000);
    assert.strictEqual(fs.readFileSync(D).subarray(0, 4).toString('hex'), 'd0cf11e0');
    assert.strictEqual(await dirty(first), false);
    const hwp = fs.readFileSync(D);
    const asked = saveDialogs.length;
    await type(first, '여섯째');
    await save(first);
    assert.ok(!hwp.equals(fs.readFileSync(D)), '그 뒤의 저장은 HWP 파일에');
    assert.strictEqual(fs.readFileSync(D).subarray(0, 4).toString('hex'), 'd0cf11e0');
    assert.strictEqual(saveDialogs.length, asked, '위치를 다시 묻지 않는다');
    const recent = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'recent-documents.json'), 'utf8'));
    assert.deepStrictEqual(recent.map((r) => r.path), [D, E, C, B, A]);
    assert.strictEqual(await js(first, `window.hwpHost.reopenRecent('같은 이름.hwpx')`), false, '이름이 같은 파일이 둘이면 사용자가 고른다');

    // 새로 고른 파일에 쓰다 실패하면 빈 파일을 남기지 않는다(다운로드로 넘어간 저장도 취소).
    const fsp = require('node:fs/promises'), rename = fsp.rename, F = file('c', '실패.hwp');
    let failed = false;
    fsp.rename = async () => { fsp.rename = rename; failed = true; throw new Error('쓰기 실패(점검)'); };
    let cancelled = false;
    failures.length = 0;
    session.defaultSession.once('will-download', (_e, item) => { item.cancel(); cancelled = failures.length === 1; });
    await type(first, '다섯째');
    await saveAs(first, 'file:save-as', F);
    await until('까닭을 알린 뒤 다운로드 취소', () => cancelled, 10000);
    assert.match(failures[0], /쓰기 실패\(점검\)/);
    assert.deepStrictEqual([failed, fs.existsSync(F), await dirty(first)], [true, false, true], '쓰기 실패 뒤 빈 파일 없음, 미저장 유지');

    // 5. 쓸 수 없는 폴더: 까닭을 알리고, 다운로드로 넘어간 저장도 같은 폴더라 실패하면 그것도 알린다.
    const G = file('잠긴 폴더', '문서.hwpx');
    fs.writeFileSync(G, blank);
    toOpen = G;
    command(second, 'file:open');
    const third = await until('셋째 창', () => BrowserWindow.getAllWindows().find((w) => w !== first && w !== second));
    await ready(third);
    await until('셋째 문서', () => js(third, 'Boolean(window.__hwpLoaded)'));
    await type(third, '못 쓰는 글');
    fs.chmodSync(path.dirname(G), 0o555);
    failures.length = 0;
    session.defaultSession.once('will-download', (_e, item) => item.setSavePath(path.join(path.dirname(G), '다른 이름.hwpx')));
    command(third, 'file:save');
    await until('저장 실패 두 번 알림', () => failures.length === 2, 15000).finally(() => fs.chmodSync(path.dirname(G), 0o755));
    assert.match(failures[0], /쓸 권한이 없습니다/);
    assert.match(failures[1], /끝까지 쓰지 못했습니다/);
    assert.strictEqual(await dirty(third), true, '미저장 유지');

    // 6. 편집 화면에 끌어다 놓기(실제 파일 경로가 담긴 끌기).
    const H = file('h', '놓은 문서.hwpx');
    fs.writeFileSync(H, blank);
    const point = await js(third, `(() => { const f = window.__hwpStudio.element.getBoundingClientRect();
      const r = window.__hwpStudio.element.contentDocument.getElementById('scroll-container').getBoundingClientRect();
      return { x: Math.round(f.x + r.x + r.width / 2), y: Math.round(f.y + r.y + r.height / 2) }; })()`);
    const before = BrowserWindow.getAllWindows();
    third.webContents.debugger.attach('1.3');
    for (const step of ['dragEnter', 'dragOver', 'drop']) {
      await third.webContents.debugger.sendCommand('Input.dispatchDragEvent', { type: step, ...point, data: { items: [], files: [H], dragOperationsMask: 1 } });
    }
    third.webContents.debugger.detach();
    const dropped = await until('놓은 문서의 새 창', () => BrowserWindow.getAllWindows().find((w) => !before.includes(w)), 15000);
    await ready(dropped);
    await until('놓은 문서', () => shown(dropped) === H, 15000);
    assert.deepStrictEqual([await attached(third), await dirty(third)], [path.basename(G), true], '지금 문서는 그대로');

    // 7. 셋째 창의 글이 자동 저장된 뒤 새 창을 열면 후보에 없고, 셋째 창이 비정상 종료한 뒤에는 있다.
    const offered = (w) => js(w, `[...window.__hwpStudio.element.contentDocument.querySelectorAll('.recovery-draft-title')].map((e) => e.textContent)`);
    // 복구본의 문서 이름들. copyAs를 주면 맨 앞 복구본을 그 이름의 새 복구본으로도 넣는다(비정상 종료로 남은 것처럼).
    const drafts = (w, copyAs) => js(w, `new Promise((done) => { const r = indexedDB.open('rhwpStudioAutosave');
      r.onsuccess = () => { const store = r.result.transaction('drafts', 'readwrite').objectStore('drafts'), q = store.getAll(), copyAs = ${JSON.stringify(copyAs ?? null)};
        q.onsuccess = () => { if (copyAs) store.put({ ...q.result[0], id: copyAs, fileName: copyAs, ...(copyAs === '빈 글.hwp' && { data: new ArrayBuffer(0) }) }); r.result.close(); done(q.result.map((d) => d.fileName)); }; }; })`);
    await until('자동 저장', async () => (await drafts(third)).includes(path.basename(G)), 30000);
    const reopen = async (name) => {
      const f = file('i', name), open = BrowserWindow.getAllWindows();
      fs.writeFileSync(f, blank);
      app.emit('open-file', { preventDefault() {} }, f);
      const w = await until(name, () => BrowserWindow.getAllWindows().find((x) => !open.includes(x)));
      await ready(w);
      await until(name, () => shown(w) === f);
      await wait(1000);
      return w;
    };
    assert.ok(!(await offered(await reopen('고치는 중.hwpx'))).includes(path.basename(G)), '다른 창이 고치고 있는 문서');
    third.destroy();
    // 복구본을 읽는 것보다 파일이 먼저 열려도 묻는다: 다른 창이 복구본 저장소를 쥐고 있다가 파일이 열린 뒤에 놓는다.
    await js(second, `new Promise((held) => { const r = indexedDB.open('rhwpStudioAutosave');
      r.onsuccess = () => { const store = r.result.transaction('drafts', 'readwrite').objectStore('drafts');
        const hold = () => { if (window.__letGo) r.result.close(); else store.count().onsuccess = hold; }; hold(); held(); }; })`);
    const last = await reopen('종료 뒤.hwpx');
    await js(second, 'void (window.__letGo = true)');
    await until('비정상 종료한 창의 문서', async () => (await offered(last)).includes(path.basename(G)), 10000);
    // 두 창이 같은 후보를 물으면 먼저 고른 창만 복구한다. 복구한 문서는 그 복구본을 이어 써서, 다음 자동 저장 전에 창이 또 죽어도 글이 남는다.
    const restore = (w) => js(w, `(() => { const d = window.__hwpStudio.element.contentDocument;
      [...d.querySelectorAll('.recovery-dialog label')].find((l) => l.textContent.includes(${JSON.stringify(path.basename(G))})).click();
      d.querySelector('.recovery-dialog .dialog-btn-primary').click(); })()`);
    const late = await reopen('같이 물은 창.hwpx');
    await until('같은 후보', async () => (await offered(late)).includes(path.basename(G)), 10000);
    await restore(last);
    // 쉰 뒤의 자동 저장(10초)을 기다리지 않고 이어 쓴다. 앱에 없는 글꼴을 쓰는 문서면 Studio가 글꼴 목록을 볼지 먼저 묻는다.
    await until('이어 쓴 복구본', async () => { await js(last, `window.__hwpStudio.element.contentDocument.querySelector('.modal-overlay .dialog-close')?.click()`); const names = await drafts(last); return names.includes('문서 복구본.hwp') && !names.includes(path.basename(G)); }, 10000);
    await until('복구한 글', async () => { const f = file('i', '확인.hwpx');
      fs.writeFileSync(f, Buffer.from(await js(last, 'window.__hwpStudio.exportHwpx().then((b) => Array.from(b), () => [])')));
      return (await text(last, f).catch(() => ''))?.includes('못 쓰는 글'); }, 15000);
    await until('파일에서 떨어짐', () => shown(last) === '', 5000);
    await restore(late);
    await until('다른 창에서 복구한다는 알림', () => js(late, `window.__hwpStudio.element.contentDocument.body.textContent.includes('다른 창에서 복구하고 있습니다')`), 5000);
    assert.strictEqual(path.basename(shown(late)), '같이 물은 창.hwpx', '늦게 고른 창의 문서는 그대로');
    // '삭제'는 후보와 빈 복구본을 지운다. 다른 창이 고치고 있는 문서의 복구본은 남고, 묻는 사이 다른 창이 잡은 후보는 지우지 못했다고 알린다.
    for (const name of ['남은 글.hwp', '잡힌 글.hwp', '빈 글.hwp']) await drafts(last, name);
    const cleared = await reopen('삭제.hwpx');
    const shownDrafts = await until('남은 글의 복구 창', async () => { const names = await offered(cleared); return names.includes('남은 글.hwp') && names; }, 10000);
    assert.ok(!shownDrafts.includes('문서 복구본.hwp'), '고치고 있는 문서는 후보가 아니다');
    assert.ok(!shownDrafts.includes('빈 글.hwp'), '빈 복구본은 후보가 아니다');
    await js(last, `new Promise((held) => { navigator.locks.request('rhwp-autosave-draft:잡힌 글.hwp', () => { held(); return new Promise(() => {}); }); })`);
    await js(cleared, `[...window.__hwpStudio.element.contentDocument.querySelectorAll('.recovery-dialog .dialog-btn')].find((b) => b.textContent === '삭제').click()`);
    await until('지우지 못한 후보 알림', () => js(cleared, `window.__hwpStudio.element.contentDocument.body.textContent.includes('복구 후보 1개를 지우지 못했습니다')`), 5000);
    assert.deepStrictEqual((await drafts(cleared)).filter((n) => / 글.hwp$/.test(n)), ['잡힌 글.hwp'], '지운 뒤 남은 복구본');
    assert.ok((await drafts(cleared)).includes('문서 복구본.hwp'), '고치고 있는 창의 복구본');

    // 3. 같은 창에서 새 문서로 바꿈. 창이 모두 숨으면 화면의 타이머가 크게 늦춰지므로, 그때도 제한 시간(60초) 안에 끝나는지 본다.
    const windows = BrowserWindow.getAllWindows();
    for (const w of windows) { w.webContents.setBackgroundThrottling(true); w.hide(); }
    await js(second, 'window.__hwpStudio.newDocument({ skipUnsavedGuard: true })');
    for (const w of windows) w.webContents.setBackgroundThrottling(false);
    await until('파일에서 떨어짐', () => shown(second) === '', 5000);
    assert.strictEqual(prompts.length, 2, '다른 이름으로 저장한 파일은 묻지 않는다');
    console.log(JSON.stringify({ ok: true, saveDialogs: saveDialogs.length }));
    process.exitCode = 0;
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e && e.stack || e), errors, saveDialogs: saveDialogs.map((p) => path.basename(p)) }));
    process.exitCode = 1;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(process.exitCode);
});
