// NAS 웹앱 문서 작성 점검(Electron이 브라우저 대신): 로그인 → '새 문서' → 10쪽 내외의 공공문서를 실사용 순서로 쓴다(compose-doc.cjs).
// ⌘S → 'NAS에 새 문서 저장' 창으로 첫 저장(POST), 이어 쓴 뒤 ⌘S가 묻지 않고 같은 문서에 쓰는지(PUT),
// 서버에 저장된 내용을 내려받아 문단·표·각주를 본다.
// 실행 이미지를 띄우는 checks/nas-smoke.py <이미지> --compose가 부른다: npx electron scripts/nas-compose-check.cjs <주소>
// 비밀번호는 환경 변수 DOCWORK_TEST_PASSWORD(스모크가 만든 가상 비밀번호)로 받는다.
'use strict';
const { checkWindow } = require('./check-env.cjs')();
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { hwpxTexts } = require('./hwpx-text.cjs');
const { composer, verify } = require('./compose-doc.cjs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (name) => process.stderr.write(`NAS 작성: ${name}\n`);
const [url] = process.argv.slice(-1);

app.whenReady().then(async () => {
  const win = checkWindow({ show: false, width: 1400, height: 1000 });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  const page = (js) => win.webContents.executeJavaScript(js, true);
  const until = async (js, ms = 60000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(300)) if (await page(js).catch(() => false)) return true;
    return false;
  };
  const studio = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/rhwp/'));
  // 새 문서의 첫 저장(POST) 응답에서 문서 번호를 얻는다.
  const created = [];
  dbg.on('message', (_e, method, params) => {
    if (method === 'Network.responseReceived' && params.response.url.includes('/api/documents?path=')) created.push(params.requestId);
  });
  const out = {};
  // 웹앱의 확인 창(confirm·alert)은 페이지를 멈춘다. 뜨면 문구를 남기고 점검을 실패로 끝낸다.
  dbg.on('message', (_e, method, params) => {
    if (method !== 'Page.javascriptDialogOpening') return;
    console.log(JSON.stringify({ ...out, ok: false, error: `확인 창: ${params.message}` }));
    app.exit(1);
  });
  try {
    step('열기'); await win.loadURL(url);
    // 빈 창에서는 CDP 명령이 답하지 않아 페이지를 연 뒤에 켠다.
    await dbg.sendCommand('Network.enable'); await dbg.sendCommand('Page.enable');
    await until(`!!document.getElementById('password')`);
    await page(`document.getElementById('password').value = ${JSON.stringify(process.env.DOCWORK_TEST_PASSWORD)};
      document.getElementById('login-form').requestSubmit(); true`);
    if (!await until(`document.getElementById('login').hidden || getComputedStyle(document.getElementById('login')).display === 'none'`)) throw new Error('로그인되지 않음');
    step('새 문서'); await page(`document.getElementById('new').click(), true`);
    if (!await until(`!!document.querySelector('iframe[src*="/rhwp/"]')?.contentDocument?.getElementById('sb-page')`, 90000)) throw new Error('편집기가 뜨지 않음');
    await wait(2000);
    step('쓰기'); const doc = composer(dbg, studio);
    out.failed = await doc.compose();
    out.pagesWritten = await doc.pages();

    step('첫 저장');
    // 첫 저장: ⌘S → 'NAS에 새 문서 저장' 창(이름만 바꿈) → 저장
    await doc.key('Meta+s');
    out.saveDialog = await until(`document.getElementById('save-dialog').open`, 10000);
    await page(`document.getElementById('save-name').value = 'compose-check'; document.getElementById('save-form').requestSubmit(); true`);
    await until(`!document.getElementById('save-dialog').open`, 60000);
    for (let i = 0; i < 60 && !created.length; i++) await wait(500);
    const id = created.length && JSON.parse((await dbg.sendCommand('Network.getResponseBody', { requestId: created[0] })).body).id;
    out.created = Boolean(id);
    const content = async () => Buffer.from(await page(`fetch('/api/documents/${id}/content').then((r) => r.arrayBuffer())
      .then((b) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); })`), 'base64');
    const first = id ? await content() : Buffer.alloc(0);

    // 이어 쓰기 뒤 ⌘S: 묻지 않고 같은 문서에 쓴다.
    await doc.focus();
    await doc.key('Control+End'); await doc.key('Enter'); await doc.type('※ 문의: 정보통신담당관 데이터정책팀(내선 1234)');
    await doc.key('Meta+s');
    await wait(1000);
    out.dialogOnSecondSave = await page(`document.getElementById('save-dialog').open`);
    let second = first;
    for (let i = 0; i < 60 && id && second.equals(first); i++) { await wait(500); second = await content(); }
    out.secondWriteChanged = !second.equals(first);
    out.picks = created.length;

    const file = path.join(os.tmpdir(), `nas-compose-${process.pid}.hwpx`);
    fs.writeFileSync(file, second);
    let xml;
    try { xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml'], { maxBuffer: 1 << 28 }).toString(); } finally { fs.rmSync(file); }
    const paras = await hwpxTexts(win.webContents, xml);
    Object.assign(out, verify(xml, paras), { appended: paras.some((p) => p.includes('※ 문의')) });
    out.ok = out.ok && out.failed.length === 0 && out.pagesWritten >= 9 && out.saveDialog && out.created && out.picks === 1
      && !out.dialogOnSecondSave && out.secondWriteChanged && out.appended;
  } catch (e) { out.error = String(e && e.stack || e); out.ok = false; }
  console.log(JSON.stringify(out));
  app.exit(out.ok ? 0 : 1);
});
