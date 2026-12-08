// 메뉴 저장 점검(Electron, 실제 앱 페이지, main.js와 같은 host-save.js): 리뷰 R07·R03(macOS).
// 1) 파일 핸들 없는 문서를 편집하고 7초 넘게 기다린 뒤 메뉴로 저장해도 파일 선택기(showSaveFilePicker)가 사용자 활성화와 함께 열리고,
//    저장이 끝나면 미저장 표시가 사라진다. 대조: 옛 IPC 전달은 활성화가 없었다.
// 2) 파일 시스템 API를 쓸 수 없어 다운로드로 나가면, 앱 창의 다운로드가 실제로 끝났을 때만 저장 완료로 처리한다.
//    저장 뒤 더 친 글자가 있으면 미저장 표시를 남기고, 저장 대화상자를 취소하면 그대로 둔다.
// 3) PDF로 내보내기는 macOS 인쇄 창 대신 preload.cjs → exportPdf로 가며, 가로 쪽은 가로 PDF 쪽(842×595pt)이 된다.
// 선택기·저장 대화상자는 사람 손이 필요하므로 같은 호출을 가로채는 대역으로 대신한다(실제 대화상자 조작은 사용자 확인).
// 실행: npx electron scripts/menu-save-check.cjs   (hwp-mac 폴더에서)
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listen } = require('../server.js');
const { runCommandInWindow, attachDownloadSave, exportPdf } = require('../host-save.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'menu-save-check-')));

app.whenReady().then(async () => {
  const { server, origin } = await listen(process.env.HWP_STATIC || path.join(__dirname, '..', 'static'), 47974);
  const win = new BrowserWindow({ show: false, width: 1200, height: 900,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const isAppUrl = (url) => url === origin || url.startsWith(origin + '/');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-save-out-'));
  let savePath = null; // 다운로드 저장 위치(null이면 사용자가 저장 대화상자에서 취소한 것)
  let beforeNotify = null;
  attachDownloadSave(win.webContents.session, {
    isAppContents: (wc) => isAppUrl(wc.getURL()),
    savePathFor: () => savePath,
    beforeNotify: (saved) => (beforeNotify ? beforeNotify(saved) : undefined),
  });
  const studio = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  const host = (js, gesture) => win.webContents.executeJavaScript(js, gesture);
  const isDirty = () => host('window.__hwpStudio.commands.context().then((c) => c.isDirty)');
  const type = async (text) => {
    await host(`(function () { const d = window.__hwpStudio.element.contentDocument; d.querySelector('textarea').focus(); d.execCommand('insertText', false, ${JSON.stringify(text)}); return true; })()`);
    await wait(500);
  };
  // 저장 위치·이름 대화상자의 확인 단추를 누른다(사람 손 대신). 파일 시스템 API가 없으면 이름을 한 번 더 묻는다.
  const confirmName = (gesture) => host(`(async () => {
    const d = window.__hwpStudio.element.contentDocument;
    for (let i = 0; i < 30; i++) {
      const b = [...d.querySelectorAll('button')].find((x) => x.classList.contains('dialog-btn-primary'));
      if (b) { b.click(); return true; }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  })()`, gesture);
  const fresh = async () => {
    await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`);
    await wait(1000);
  };
  const run = (id, gesture) => { const p = gesture ? runCommandInWindow(win, id) : host(`window.hwpHost.__command(${JSON.stringify(id)})`); p.catch(() => {}); };
  const out = { };
  try {
    await win.loadURL(`${origin}/index.html`);
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500)); await window.__hwpStudio.newDocument(); })()`);
    await wait(1000);

    // 파일 선택기 대역: 사용자 활성화 상태를 기록하고, 쓴 바이트를 모은다.
    await studio().executeJavaScript(`
      window.__picker = { calls: [], written: [] };
      window.showSaveFilePicker = async (options) => {
        window.__picker.calls.push({ active: navigator.userActivation.isActive, suggestedName: options && options.suggestedName });
        const chunks = [];
        const handle = {
          kind: 'file', name: (options && options.suggestedName) || 'saved.hwpx',
          queryPermission: async () => 'granted', requestPermission: async () => 'granted',
          isSameEntry: async () => false,
          createWritable: async () => ({
            write: async (data) => { chunks.push(data instanceof Blob ? data : new Blob([data])); },
            close: async () => { window.__picker.written.push(await new Blob(chunks).arrayBuffer().then((b) => b.byteLength)); },
            abort: async () => {},
          }),
        };
        return handle;
      };
      true`);

    // ── 1. 7초 넘게 기다린 뒤 메뉴 저장 ──
    // 대조: 옛 방식(IPC 전달)은 사용자 활성화가 없다.
    await fresh();
    await type('메뉴저장');
    out.dirtyBeforeMenuSave = await isDirty();
    await wait(7500);
    out.activationExpired = await studio().executeJavaScript('navigator.userActivation.isActive === false');
    await studio().executeJavaScript('window.__picker.calls.length = 0; true');
    run('file:save', false);
    await confirmName(false);
    await wait(1500);
    out.withoutGesture = await studio().executeJavaScript('window.__picker.calls.slice()');
    // 실제 경로: 메뉴 클릭을 화면에 이어 주는 runCommandInWindow
    await fresh();
    await type('메뉴저장');
    await wait(7500);
    await studio().executeJavaScript('window.__picker.calls.length = 0; window.__picker.written.length = 0; true');
    run('file:save', true);
    await confirmName(true);
    await wait(2500);
    out.withMenu = await studio().executeJavaScript('({ calls: window.__picker.calls.slice(), written: window.__picker.written.slice() })');
    out.dirtyAfterMenuSave = await isDirty();

    // ── 2. 다운로드 저장: 끝나야 저장 완료, 저장 뒤 친 글자는 미저장으로 남김, 취소는 그대로 ──
    await fresh();
    await studio().executeJavaScript('delete window.showSaveFilePicker; window.showSaveFilePicker = undefined; true');
    // 다운로드가 끝나고 Studio에 알리기 전에 글자를 더 친다(저장 대화상자가 떠 있는 동안의 입력을 흉내).
    await type('저장전');
    out.dirtyBeforeDownload = await isDirty();
    savePath = path.join(outDir, 'plain.hwpx');
    run('file:save', true);
    await confirmName(true); await confirmName(true);
    await wait(2500);
    out.downloadFile = fs.existsSync(savePath) ? fs.statSync(savePath).size : 0;
    out.dirtyAfterDownload = await isDirty();

    await type('다음');
    beforeNotify = async () => { await type('늦은입력'); };
    savePath = path.join(outDir, 'raced.hwpx');
    run('file:save', true);
    await confirmName(true); await confirmName(true);
    await wait(3500);
    beforeNotify = null;
    out.dirtyAfterRacedDownload = await isDirty(); // 저장 뒤 입력이 있으므로 미저장이 남아야 한다

    await type('취소');
    savePath = null; // 저장 대화상자 취소
    run('file:save', true);
    await confirmName(true); await confirmName(true);
    await wait(2000);
    out.dirtyAfterCancelledDownload = await isDirty();

    // ── 3. PDF로 내보내기: 가로 쪽 방향 유지 ──
    await fresh();
    run('file:page-setup', true);
    await wait(800);
    await studio().executeJavaScript(`document.querySelector('input[name="orient"][value="true"]').click(); true`);
    await confirmName(true);
    await wait(1000);
    await type('가로 쪽');
    const pdfPath = path.join(outDir, 'landscape.pdf');
    const exported = new Promise((resolve, reject) => ipcMain.once('print-pdf', (e, html, title) => {
      out.pdfSender = new URL(e.senderFrame.url).pathname;
      exportPdf({ origin, html, title, parent: win, savePathFor: () => pdfPath }).then(resolve, reject);
    }));
    run('file:print-to-pdf', true);
    await confirmName(true);
    await Promise.race([exported, wait(20000)]);
    const pdf = fs.existsSync(pdfPath) ? fs.readFileSync(pdfPath, 'latin1') : '';
    out.pdfFonts = [...new Set([...pdf.matchAll(/\/BaseFont\s*\/[A-Z]{6}\+([^\s/]+)/g)].map((m) => m[1]))];
    out.pdfBoxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map((m) => [Math.round(m[1]), Math.round(m[2])]);

    out.ok = out.dirtyBeforeMenuSave === true && out.activationExpired === true
      && out.withoutGesture.length === 1 && out.withoutGesture[0].active === false
      && out.withMenu.calls.length === 1 && out.withMenu.calls[0].active === true
      && out.withMenu.written.length === 1 && out.withMenu.written[0] > 0
      && out.dirtyAfterMenuSave === false
      && out.dirtyBeforeDownload === true && out.downloadFile > 0 && out.dirtyAfterDownload === false
      && out.dirtyAfterRacedDownload === true && out.dirtyAfterCancelledDownload === true
      && out.pdfSender === '/studio/print.html' && out.pdfBoxes.length > 0
      && out.pdfBoxes.every(([w, h]) => w === 842 && h === 595);
  } catch (e) { out.error = String(e && e.stack || e); }
  console.log(JSON.stringify(out));
  fs.rmSync(outDir, { recursive: true, force: true });
  server.close();
  app.exit(out.ok ? 0 : 1);
});
