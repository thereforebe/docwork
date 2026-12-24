// 열기·저장 점검(Electron, 실제 main.js): 앱이 파일 경로를 알아 문서마다 자기 파일에만 쓰는지 본다.
// 1) Studio 화면의 열기로 연 두 폴더의 같은 이름 문서가 창을 따로 쓰고, 저장이 각자의 파일에만 들어간다. 이미 연 파일은 그 창을 앞으로 가져온다.
// 2) 다른 이름으로 저장하면 그 뒤의 저장은 새 파일에 쓴다. 취소하거나 다른 창이 연 파일을 고르면 아무것도 쓰지 않고 미저장으로 남는다.
// 3) 같은 창에서 새 문서로 바꾸면 앞 파일의 창이 아니다.
// 4) 연 뒤 다른 곳에서 바뀐 파일은 저장 전에 묻는다. 다른 곳에 저장을 고르면 덮어쓰지 않고 저장 위치를 묻는다(다운로드 저장).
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
dialog.showMessageBox = async (_win, options) => { prompts.push(options.message); return { response: answer }; };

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
    session.defaultSession.once('will-download', (_e, item) => { item.cancel(); cancelled = true; });
    await type(first, '다섯째');
    await saveAs(first, 'file:save-as', F);
    await until('다운로드 취소', () => cancelled, 10000);
    assert.deepStrictEqual([failed, fs.existsSync(F), await dirty(first)], [true, false, true], '쓰기 실패 뒤 빈 파일 없음, 미저장 유지');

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
