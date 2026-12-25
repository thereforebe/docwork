// 저장 계약 점검(Chromium/Electron, iPad 사용자 에이전트). 네이티브 앱이 하는 일을 이 스크립트가 대신한다.
//   저장 명령 → Studio가 암호·손실 확인을 거쳐 다운로드로 내보냄 → (네이티브) 선택기에서 저장 → 파일 바이트(크기·SHA-256)를 Studio에 알림.
// 1) 오래된 저장 통지: 저장 바이트를 만든 뒤 친 글자는 저장 완료 통지로 미저장 표시가 지워지지 않는다. 다른 문서를 연 뒤 도착한
//    통지, 알 수 없는 파일의 통지도 현재 문서를 바꾸지 않는다. 저장을 취소(통지 안 함)하면 그대로 미저장.
// 2) 암호 문서: 암호로 연 문서를 ⌘S(file:save)로 저장해도 암호 보호가 유지되고(평문 저장 불가), 암호 입력을 취소하면 아무것도 바뀌지 않는다.
// 3) 원래 파일에 저장: 파일 앱에서 제자리로 연 문서(id 있음)의 ⌘S는 선택기 없이 hwpSave로 원래 형식 바이트를 보낸다. 네이티브가 거부하면
//    다운로드(내보내기 창)로 넘어가고 미저장으로 남는다. 다른 이름으로 저장한 뒤의 ⌘S는 원래 파일에 쓰지 않는다.
// 실행: npx --prefix ../macos electron Checks/save-contract-electron.cjs   (apps/ipad 폴더에서, HWP_STATIC=<정적 폴더>로 바꿀 수 있음)
// 한계: WebKit·WKWebView·UIDocumentPicker가 아니다. 다운로드 가로채기와 이 스크립트의 통지 호출이 네이티브를 대신한다.
'use strict';
const { checkWindow, staticDir, python } = require('../../macos/scripts/check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { resolveRequest } = require('../../macos/server.js');

const EXTRA = {
  '/harness.html': path.join(__dirname, 'harness.html'),
  '/host-adapter.js': path.join(__dirname, '../HwpEditor/host-adapter.js'),
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.woff2': 'font/woff2', '.css': 'text/css' };
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  const file = EXTRA[req.url.split('?')[0]] || resolveRequest(staticDir, req.url);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

app.whenReady().then(() => server.listen(0, '127.0.0.1', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const win = checkWindow({ show: false, width: 1376, height: 1032 });
  win.webContents.setUserAgent(IPAD_UA);
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const out = { };
  const host = (js) => { out.last = js.replace(/\s+/g, ' ').slice(0, 90); return win.webContents.executeJavaScript(js); }; // 실패하면 어느 단계인지 out.last에 남는다
  const fail = (e) => { out.error = String(e && e.stack || e); };
  try {
    await win.loadURL(`${origin}/harness.html`);
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500)); })()`);
    // 헬퍼는 호스트 페이지에 둔다. Studio 프레임에서는 WebKit처럼 파일 선택기를 없애고 다운로드를 가로챈다.
    await host(`(() => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const studio = window.__hwpStudio;
      const win = () => studio.element.contentWindow, doc = () => studio.element.contentDocument;
      win().showSaveFilePicker = undefined;
      win().__downloads = [];
      const blobs = new Map();
      const W = win();
      const create = W.URL.createObjectURL.bind(W.URL);
      W.URL.createObjectURL = (b) => { const u = create(b); blobs.set(u, b); return u; };
      W.HTMLAnchorElement.prototype.click = function () { if (this.download) W.__downloads.push({ name: this.download, blob: blobs.get(this.href) }); };
      const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
      const find = async (pred, ms = 6000) => { for (let t = 0; t < ms; t += 100) { const el = pred(); if (el) return el; await wait(100); } return null; };
      const buttons = () => [...doc().querySelectorAll('button')].filter((b) => b.offsetParent !== null);
      // iOS에서 Studio 입력 요소는 textarea가 아니라 contentEditable div다.
      window.__t = {
        wait, find, buttons,
        type: async (text) => { const ta = await find(() => doc().querySelector('[aria-label="문서 편집 입력"], textarea'), 8000); ta.focus(); doc().execCommand('insertText', false, text); await wait(500); },
        dirty: async () => (await studio.commands.context()).isDirty,
        download: async (before) => { for (let t = 0; t < 6000 && win().__downloads.length <= before; t += 100) await wait(100); return win().__downloads[before]; },
        // 저장 창(이름) 대화상자: 확인(기본 이름) 또는 암호 단추
        confirmName: async () => { const b = await find(() => buttons().find((x) => x.classList.contains('dialog-btn-primary'))); b && b.click(); return !!b; },
        passwordButton: async () => { const b = await find(() => buttons().find((x) => /암호/.test(x.textContent) && !x.classList.contains('dialog-btn-primary'))); b && b.click(); return !!b; },
        fillSavePassword: async (pw) => {
          const a = await find(() => doc().getElementById('hwp-save-password-input')); if (!a) return false;
          const c = doc().getElementById('hwp-save-password-confirmation');
          a.value = pw; c.value = pw;
          buttons().find((x) => x.classList.contains('dialog-btn-primary')).click(); return true;
        },
        cancelDialog: async () => { const b = await find(() => buttons().find((x) => !x.classList.contains('dialog-btn-primary') && /취소/.test(x.textContent))); b && b.click(); return !!b; },
        // 네이티브가 저장 선택기에서 저장한 파일 바이트를 Studio에 알린다.
        notify: async (dl, name) => {
          const buf = await dl.blob.arrayBuffer();
          const sha = hex(await crypto.subtle.digest('SHA-256', buf));
          return window.hwpHost.__notifySaved(name || dl.name, buf.byteLength, sha);
        },
        bytes: async (dl) => Array.from(new Uint8Array(await dl.blob.arrayBuffer())),
        count: () => win().__downloads.length,
        passwordDialogShown: async (ms = 3000) => !!(await find(() => doc().getElementById('hwp-password-input'), ms)),
      };
      return true;
    })()`);

    // ── 1. 오래된 저장 통지 ──
    await host(`window.__hwpStudio.newDocument()`);
    await wait(1500);
    await host(`window.__t.type('SAVED')`);
    let before = await host(`window.__t.count()`);
    await host(`window.hwpHost.__command('file:save')`);
    // 새 문서는 이름 대화상자 → 확인
    await host(`window.__t.confirmName()`);
    const dl1 = await host(`window.__t.download(${before}).then((d) => !!d)`);
    out.firstDownload = dl1;
    // 저장 바이트를 만든 뒤(선택기가 떠 있는 동안) 글자를 더 친다
    await host(`window.__t.type('UNSAVED')`);
    const stale = await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${before}], 'saved.hwp')`);
    out.staleNotify = stale;
    out.dirtyAfterStale = await host(`window.__t.dirty()`);

    // 알 수 없는 파일: 바꾸지 않는다
    out.unknownNotify = await host(`window.hwpHost.__notifySaved('x.hwp', 123, '${'0'.repeat(64)}')`);
    out.dirtyAfterUnknown = await host(`window.__t.dirty()`);

    // 취소: 통지를 하지 않으면 그대로 미저장(저장 직후 상태로 확인)
    before = await host(`window.__t.count()`);
    await host(`window.hwpHost.__command('file:save')`);
    await host(`window.__t.download(${before}).then((d) => !!d)`);
    out.dirtyWhenPickerCancelled = await host(`window.__t.dirty()`);

    // 같은 세대의 통지는 지운다
    out.okNotify = await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${before}])`);
    out.dirtyAfterOk = await host(`window.__t.dirty()`);

    // 다른 문서를 연 뒤 도착한 옛 통지
    await host(`window.__t.type('OLD')`);
    before = await host(`window.__t.count()`);
    await host(`window.hwpHost.__command('file:save')`);
    await host(`window.__t.download(${before}).then((d) => !!d)`);
    const oldDownload = before;
    await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`); // 다른 문서
    await wait(1500);
    out.otherDirtyBefore = await host(`window.__t.dirty()`);
    out.lateNotify = await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${oldDownload}], 'old-name.hwp')`);
    out.otherDirtyAfter = await host(`window.__t.dirty()`);
    out.titleAfter = await host(`window.__posted.filter((m) => m.type === 'title').map((m) => m.name).at(-1)`);

    // ── 2. 암호 문서(HWPX·HWP 모두) ──
    const openBytes = (name, bytes, id) => host(`window.hwpHost.__deliver(${JSON.stringify(name)}, '${Buffer.from(bytes).toString('base64')}'${id === undefined ? '' : `, ${id}`})`);
    const clickCancel = () => host(`(() => { const d = window.__hwpStudio.element.contentDocument; [...d.querySelectorAll('button')].find((b) => b.offsetParent && /취소/.test(b.textContent)).click(); })()`);
    // TEST-IPAD-ROUNDTRIP: 실제 저장 명령·어댑터 재열기·독립 파서를 함께 사용한다.
    // 선택기만 __downloads/notify로 대신한다. UIDocumentPicker 동작은 WebKit UI 검사에서 별도로 본다.
    out.roundtrip = {};
    const root = path.resolve(__dirname, '../../..');
    fs.mkdirSync(path.join(root, 'output/ipad-roundtrip'), { recursive: true });
    const evidenceDir = fs.mkdtempSync(path.join(root, 'output/ipad-roundtrip/run-'));
    const parsedText = (name, bytes) => {
      const file = path.join(evidenceDir, name);
      fs.writeFileSync(file, Buffer.from(bytes));
      return execFileSync(python, ['-X', 'utf8', '-c', 'from pathlib import Path; import sys; from docanalyzer.parsers.registry import parse_document; print(parse_document(Path(sys.argv[1])).text.strip())', file], { cwd: root, encoding: 'utf8' }).trim();
    };
    for (const format of ['hwpx', 'hwp']) {
      await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`);
      await host(`window.__t.type('왕복 roundtrip')`);
      const n = await host(`window.__t.count()`);
      await host(`window.hwpHost.__command('file:save-as-${format}')`);
      // 저장 창 확인은 한 번이다. 다운로드로 저장할 때 이름을 다시 묻지 않는다(rhwp-save-as-once-studio.patch).
      if (!await host(`window.__t.confirmName()`)) {
        throw new Error(`저장 확인 창 누락: ${format}`);
      }
      if (!await host(`window.__t.download(${n}).then((d) => !!d)`)) throw new Error(`다운로드 누락: ${format}`);
      const bytes = await host(`window.__t.bytes(window.__hwpStudio.element.contentWindow.__downloads[${n}])`);
      const savedText = parsedText(`saved.${format}`, bytes);
      const notify = await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${n}], 'roundtrip.${format}')`);
      await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`);
      const reopened = await openBytes(`roundtrip.${format}`, bytes);
      const clean = !await host(`window.__t.dirty()`);
      const exported = await host(`window.__hwpStudio.exportHwpx().then((b) => Array.from(b))`);
      const reopenedText = parsedText(`reopened-${format}.hwpx`, exported);
      out.roundtrip[format] = { savedText, reopenedText, clean, reopened, notify,
        ok: savedText === '왕복 roundtrip' && reopenedText === savedText && reopened.ok === true && clean && notify.clean === true };
    }
    // HWPX 문서를 HWP로 저장한 뒤의 저장은 HWP다(이름만 .hwp인 HWPX가 되지 않는다).
    await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`);
    await openBytes('변환.hwpx', await host(`window.__hwpStudio.exportHwpx().then((b) => Array.from(b))`));
    await host(`window.__t.type('변환')`);
    const head = async (n) => Buffer.from(await host(`window.__t.bytes(window.__hwpStudio.element.contentWindow.__downloads[${n}])`)).subarray(0, 4).toString('hex');
    const saveAsHwp = async () => {
      const n = await host(`window.__t.count()`);
      await host(`window.hwpHost.__command('file:save-as-hwp')`);
      await host(`window.__t.confirmName()`);
      await host(`window.__t.download(${n}).then((d) => !!d)`);
      return n;
    };
    // 저장 창에서 취소하면(알림 없음) 다음 저장은 그대로 HWPX다.
    let c = await saveAsHwp() + 1;
    await host(`window.hwpHost.__command('file:save')`);
    await host(`window.__t.download(${c}).then((d) => !!d)`);
    out.cancelledConversion = await head(c);
    c = await saveAsHwp();
    await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${c}], '변환.hwp')`);
    await host(`window.__t.type('다시')`);
    c = await host(`window.__t.count()`);
    await host(`window.hwpHost.__command('file:save')`);
    await host(`window.__t.download(${c}).then((d) => !!d)`);
    out.converted = {
      name: await host(`window.__hwpStudio.element.contentWindow.__downloads[${c}]?.name`),
      head: await head(c),
    };
    out.protected = {};
    for (const format of ['hwpx', 'hwp']) {
      const r = (out.protected[format] = {});
      await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`);
      await wait(1500);
      await host(`window.__t.type('PROTECTED')`);
      let n = await host(`window.__t.count()`);
      await host(`window.hwpHost.__command('file:save-as-${format}')`);
      r.passwordButtonClicked = await host(`window.__t.passwordButton()`);
      r.passwordEntered = await host(`window.__t.fillSavePassword('pw-12345')`);
      r.downloaded = await host(`window.__t.download(${n}).then((d) => !!d)`);
      const first = await host(`window.__t.bytes(window.__hwpStudio.element.contentWindow.__downloads[${n}])`);
      r.hasPlainText = Buffer.from(first).includes(Buffer.from('PROTECTED'));
      r.firstNotify = await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${n}])`); // 네이티브가 선택기에서 저장함
      // 암호 없이는 열리지 않는다: 암호 대화상자가 뜨고 취소하면 열리지 않는다. 문서를 닫은 뒤의 시작 화면에서 열어도 암호 창이 보이고, 취소하면 시작 화면으로 돌아온다
      const startShown = () => host(`getComputedStyle(document.getElementById('empty')).display === 'flex'`);
      await host(`window.hwpHost.__command('file:close')`);
      for (let i = 0; i < 100 && !(await startShown()); i++) await wait(100);
      r.closedToStart = await startShown();
      const noPassword = openBytes(`prot.${format}`, first);
      r.askedPassword = await host(`window.__t.passwordDialogShown()`);
      r.passwordOnTop = await host(`(() => { const f = window.__hwpStudio.element, o = f.getBoundingClientRect(), b = f.contentDocument.getElementById('hwp-password-input').getBoundingClientRect();
        return document.elementFromPoint(o.x + b.x + b.width / 2, o.y + b.y + b.height / 2) === f; })()`);
      await clickCancel();
      r.openWithoutPassword = await noPassword;
      r.backToStart = await startShown();
      // 올바른 암호로 열린다
      const withPassword = openBytes(`prot.${format}`, first);
      await host(`window.__t.passwordDialogShown()`);
      await host(`(() => { const d = window.__hwpStudio.element.contentDocument; d.getElementById('hwp-password-input').value = 'pw-12345'; [...d.querySelectorAll('button.dialog-btn-primary')].find((b) => b.offsetParent).click(); })()`);
      r.openWithPassword = await withPassword;
      // 암호 문서를 ⌘S(file:save)로 저장: 암호를 다시 묻고, 취소하면 아무 일도 없다
      await host(`window.__t.type('EDIT')`);
      n = await host(`window.__t.count()`);
      await host(`window.hwpHost.__command('file:save')`);
      r.savePasswordAsked = await host(`window.__t.find(() => window.__hwpStudio.element.contentDocument.getElementById('hwp-save-password-input'), 4000).then((e) => !!e)`);
      await host(`window.__t.cancelDialog()`);
      await wait(500);
      r.cancelNoDownload = (await host(`window.__t.count()`)) === n;
      r.cancelStillDirty = await host(`window.__t.dirty()`);
      // 암호를 넣고 저장하면 결과도 암호 문서(평문으로 풀리지 않음)
      await host(`window.hwpHost.__command('file:save')`);
      await host(`window.__t.fillSavePassword('pw-12345')`);
      r.resaved = await host(`window.__t.download(${n}).then((d) => !!d)`);
      await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${n}])`);
      const resaved = await host(`window.__t.bytes(window.__hwpStudio.element.contentWindow.__downloads[${n}])`);
      r.resavedHasPlainText = Buffer.from(resaved).includes(Buffer.from('EDIT'));
      const reopen = openBytes(`prot2.${format}`, resaved);
      r.resavedAsksPassword = await host(`window.__t.passwordDialogShown()`);
      await clickCancel();
      await reopen;
      r.ok = r.passwordButtonClicked && r.passwordEntered && r.downloaded && r.hasPlainText === false && r.firstNotify.clean === true
        && r.closedToStart && r.askedPassword === true && r.passwordOnTop && r.backToStart && r.openWithoutPassword.ok === false && r.openWithPassword.ok === true
        && r.savePasswordAsked === true && r.cancelNoDownload === true && r.cancelStillDirty === true
        && r.resaved === true && r.resavedHasPlainText === false && r.resavedAsksPassword === true;
    }

    // ── 3. 원래 파일에 저장(제자리로 연 문서) ──
    out.inPlace = {};
    const savedCount = () => host(`window.__saved.length`);
    // n번째 저장 요청의 id와 바이트 앞 4바이트(16진수)
    const savedAt = (n) => host(`window.__t.find(() => window.__saved[${n}]).then((m) => m && { id: m.id,
      head: Array.from(atob(m.b64.slice(0, 8)), (ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, 8) })`);
    for (const [format, id] of [['hwpx', 7], ['hwp', 8]]) {
      await host(`window.__hwpStudio.newDocument({ skipUnsavedGuard: true })`);
      const bytes = await host(`window.__hwpStudio.export${format === 'hwp' ? 'Hwp' : 'Hwpx'}().then((b) => Array.from(b))`);
      const opened = await openBytes(`제자리.${format}`, bytes, id);
      await host(`window.__t.type('제자리')`);
      const n = await host(`window.__t.count()`), s = await savedCount();
      await host(`window.hwpHost.__command('file:save')`);
      const saved = await savedAt(s);
      await wait(1000);
      out.inPlace[format] = { opened: opened.ok, saved, downloads: (await host(`window.__t.count()`)) - n, dirty: await host(`window.__t.dirty()`) };
    }
    // 네이티브가 거부(쓰기 실패·바뀐 파일에서 다른 곳에 저장 선택): 다운로드로 넘어가고 미저장
    await host(`window.__saveReply = false`);
    await host(`window.__t.type('거부')`);
    let n5 = await host(`window.__t.count()`), s5 = await savedCount();
    await host(`window.hwpHost.__command('file:save')`);
    out.inPlace.refused = { asked: !!(await savedAt(s5)), downloaded: await host(`window.__t.download(${n5}).then((d) => !!d)`), dirty: await host(`window.__t.dirty()`) };
    await host(`window.__saveReply = true`);
    // 다른 이름으로 저장(다운로드 → 선택기에서 저장)한 뒤의 ⌘S는 원래 파일이 아니라 다시 다운로드
    n5 = await host(`window.__t.count()`);
    await host(`window.hwpHost.__command('file:save-as')`);
    await host(`window.__t.confirmName()`);
    const savedAs = await host(`window.__t.download(${n5}).then((d) => !!d)`);
    await host(`window.__t.notify(window.__hwpStudio.element.contentWindow.__downloads[${n5}], '사본.hwp')`);
    await host(`window.__t.type('사본')`);
    n5 = await host(`window.__t.count()`); s5 = await savedCount();
    await host(`window.hwpHost.__command('file:save')`);
    out.inPlace.afterSaveAs = { savedAs, downloaded: await host(`window.__t.download(${n5}).then((d) => !!d)`), inPlace: (await savedCount()) - s5 };

    const ip = out.inPlace;
    const inPlaceOk = (r, id, head) => r.opened === true && r.saved?.id === id && r.saved.head === head && r.downloads === 0 && r.dirty === false;
    out.ok = inPlaceOk(ip.hwpx, 7, '504b0304') && inPlaceOk(ip.hwp, 8, 'd0cf11e0')
      && ip.refused.asked === true && ip.refused.downloaded === true && ip.refused.dirty === true
      && ip.afterSaveAs.savedAs === true && ip.afterSaveAs.downloaded === true && ip.afterSaveAs.inPlace === 0
      && out.firstDownload === true
      && out.cancelledConversion === '504b0304'
      && out.converted.name === '변환.hwp' && out.converted.head === 'd0cf11e0'
      && out.staleNotify.matched === true && out.staleNotify.clean === false && out.dirtyAfterStale === true
      && out.unknownNotify.matched === false && out.dirtyAfterUnknown === true
      && out.dirtyWhenPickerCancelled === true
      && out.okNotify.matched === true && out.okNotify.clean === true && out.dirtyAfterOk === false
      && out.otherDirtyBefore === false && out.lateNotify.matched === false && out.otherDirtyAfter === false && out.titleAfter !== 'old-name.hwp'
      && out.protected.hwpx.ok === true && out.protected.hwp.ok === true
      && out.roundtrip.hwpx.ok === true && out.roundtrip.hwp.ok === true;
  } catch (e) { fail(e); }
  console.log(JSON.stringify(out));
  app.exit(out.ok ? 0 : 1);
}));
