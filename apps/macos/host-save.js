// macOS 메뉴 명령과 다운로드 저장의 호스트 쪽 처리. main.js와 scripts/menu-save-check.cjs가 같이 쓴다.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { DOC_EXT } = require('./app-state');
const execFile = require('node:util').promisify(require('node:child_process').execFile);

// 메뉴에서 고른 명령을 창 화면에서 실행한다. 메뉴 클릭은 실제 사용자 동작이므로 그 활성화를 화면에 이어 준다(userGesture=true).
// IPC로 보내면 Studio가 받을 때 사용자 활성화가 없어, 입력 뒤 몇 초 기다린 다음 고른 메뉴 명령 가운데 활성화가 필요한 브라우저 기능
// (인쇄 미리보기 창 등)이 "Must be handling a user gesture"로 실패한다. 활성화 검사를 끄거나 CSP·IPC 보호를 풀지 않는다.
// id는 앱 메뉴의 고정 문자열이다. 앱 호스트 페이지가 아니면(인쇄 창 등) 실행하지 않는다. Studio가 아직 명령을 받을 준비 전이면
// (`__command`가 false) 준비될 때까지 잠깐 다시 시도하고, 끝내 안 되면 오류로 알린다(명령이 조용히 사라지지 않게).
async function runCommandInWindow(win, id, { isAppUrl = null, waitMs = 15000 } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (win.isDestroyed()) throw new Error('창이 닫혔습니다');
    const url = win.webContents.getURL();
    if (isAppUrl && !(isAppUrl(url) && new URL(url).pathname === '/index.html')) throw new Error('앱 화면이 아닙니다');
    const ran = await win.webContents.executeJavaScript(`window.hwpHost.__command(${JSON.stringify(id)})`, true);
    if (ran === true) return;
    if (Date.now() >= deadline) throw new Error('편집 화면이 아직 준비되지 않았습니다');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const SAVE_ERRORS = {
  ENOSPC: '디스크에 빈 공간이 없습니다.', EDQUOT: '쓸 수 있는 용량을 넘었습니다.',
  EACCES: '이 위치에 쓸 권한이 없습니다.', EPERM: '파일이 잠겨 있거나 쓸 권한이 없습니다.', EROFS: '읽기 전용 디스크입니다.',
  ENOENT: '파일이나 그 폴더를 찾을 수 없습니다. 이름이 바뀌었거나 옮겨졌거나 디스크 연결이 끊겼을 수 있습니다.',
  EIO: '디스크에 쓰지 못했습니다. 디스크 연결이 끊겼거나 고장 났을 수 있습니다.', ENXIO: '디스크 연결이 끊겼습니다.',
  ETIMEDOUT: '디스크가 응답하지 않습니다. 네트워크 연결을 확인하세요.', EBUSY: '다른 프로그램이 이 파일이나 디스크를 쓰고 있습니다.',
  ENAMETOOLONG: '파일 이름이 너무 깁니다.',
};
const saveErrorText = (err) => SAVE_ERRORS[err.code] ?? (err.code ? `알 수 없는 오류입니다(${err.code}).` : err.message);

// Studio가 파일 시스템 API를 못 쓸 때 문서를 다운로드로 내보낸다(?hostSave=confirm이라 Studio는 저장 바이트의 크기·SHA-256만 기억하고
// 미저장 표시는 그대로 둔다). 앱 창의 문서 다운로드가 실제로 끝났을 때만 저장된 파일의 바이트를 Studio에 알린다.
// 저장 대화상자는 Electron 기본(사용자가 위치를 고른다). 취소·중단이면 알리지 않아 미저장 상태와 복구본이 남는다.
// onFailed(contents, 이름): 쓰다 끊겼다(취소는 아님). Electron은 까닭을 주지 않는다.
// savePathFor·beforeNotify는 점검용: 대화상자 대신 경로를 정하고(null이면 취소), 알리기 전에 끼어든다.
function attachDownloadSave(ses, { isAppContents, onFailed, savePathFor, beforeNotify } = {}) {
  ses.on('will-download', (_event, item, contents) => {
    if (!isAppContents(contents) || !DOC_EXT.test(item.getFilename())) return;
    if (savePathFor) {
      const target = savePathFor(item);
      if (target) item.setSavePath(target);
      else item.cancel();
    }
    item.once('done', async (_e, state) => {
      if (state === 'interrupted') onFailed?.(contents, path.basename(item.getSavePath()));
      if (state !== 'completed') return;
      try {
        const saved = item.getSavePath();
        const data = await fs.readFile(saved);
        const sha256 = crypto.createHash('sha256').update(data).digest('hex');
        if (beforeNotify) await beforeNotify(saved);
        if (contents.isDestroyed()) return;
        const reply = await contents.executeJavaScript(
          `window.__hwpNotifySaved(${JSON.stringify(path.basename(saved))}, ${data.length}, ${JSON.stringify(sha256)})`);
        if (!reply || reply.matched !== true) console.warn('저장을 문서에 반영하지 않음:', reply && reply.reason);
      } catch (e) {
        console.error('저장 확인 실패:', e);
      }
    });
  });
}

const writeQueues = new Map();
function serializeByPath(key, work) {
  const prev = writeQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(work);
  writeQueues.set(key, next);
  return next.finally(() => { if (writeQueues.get(key) === next) writeQueues.delete(key); });
}

// 앱이 경로를 아는 파일(열기·저장 대화상자, Finder)에 저장한다. 같은 폴더의 임시 파일에 다 쓴 뒤 바꿔 넣어, 쓰다 실패해도 원본이 반쯤 덮이지 않는다.
// 링크로 열었으면 링크가 가리키는 실제 파일을 바꾸고, 원본의 권한(예: 나만 읽기 600)을 그대로 둔다.
async function writeOpenedFile(target, bytes) {
  if (!target || !(bytes instanceof Uint8Array) || bytes.length === 0) return false;
  // 실제 경로도 차례로 묻는다. 답이 온 순서로 줄을 서면 앞 저장이 뒤 저장을 덮는다.
  const real = await serializeByPath(`path:${path.resolve(target)}`, () => fs.realpath(target));
  return serializeByPath(real, async () => {
    const { mode } = await fs.stat(real);
    // 임시 이름에 원래 이름을 넣지 않는다: 한도(APFS 255자)에 가까운 이름은 덧붙인 만큼 한도를 넘어 저장이 실패했다.
    // pid·시각만 쓰면 같은 폴더의 두 창이 같은 ms에 저장할 때 임시 이름이 겹쳐 한쪽이 실패했다. 임의 값을 붙인다.
    const temp = path.join(path.dirname(real), `.hwp-save-${process.pid}-${Date.now()}-${crypto.randomUUID()}.tmp`);
    try {
      // 원본을 먼저 복사해 Finder 태그 같은 확장 속성을 임시 파일로 옮긴다. Node의 copyFile은 속성을 옮기지 않아 cp -p를 쓴다. 실패해도 저장은 계속한다.
      await execFile('/bin/cp', ['-p', real, temp]).then(() => fs.chmod(temp, 0o600)).catch(() => {});
      const handle = await fs.open(temp, 'w', mode);
      try {
        await handle.writeFile(bytes);
        await handle.chmod(mode); // open의 mode는 umask에 깎인다
        await handle.sync(); // 바꿔 넣기 전에 디스크에 내려, 직후 전원이 나가도 빈 파일이 남지 않게 한다
      } finally { await handle.close(); }
      await fs.rename(temp, real);
      return true;
    } catch (e) {
      await fs.rm(temp, { force: true }).catch(() => {});
      throw e;
    }
  });
}

// PDF로 내보내기(preload.cjs가 인쇄 화면 iframe의 HTML을 넘김): 보이지 않는 창에 같은 origin의 print.html을 열어 HTML을 다시 그리고
// 쪽마다 @page 크기(가로·세로)대로 PDF를 만든다. macOS 인쇄 창은 쪽 방향을 따르지 않고 기본 용지(A4 세로)에 돌려 찍는다.
// iPad(PrintPDF.swift)와 같이 Studio 인쇄 화면 내용을 그대로 쓴다. savePathFor는 점검용: 대화상자 대신 저장 경로를 정한다(null이면 취소).
async function exportPdf({ origin, html, title, parent, savePathFor }) {
  const { BrowserWindow, dialog } = require('electron');
  const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    await pdfWin.loadURL(`${origin}/studio/print.html`);
    await pdfWin.webContents.executeJavaScript(`(async () => {
      document.documentElement.innerHTML = ${JSON.stringify(html)};
      // Studio가 인쇄 화면 머리(head)를 새로 써서 preload가 붙인 앱 글꼴이 빠지므로 다시 붙인다(iPad PrintPDF.swift와 같음).
      const fonts = document.createElement('link');
      fonts.rel = 'stylesheet';
      fonts.href = new URL('../hancom-fonts/fonts.css', location.href).href;
      document.head.append(fonts);
      await Promise.all([...document.querySelectorAll('link[rel=stylesheet]')]
        .map((l) => l.sheet || new Promise((done) => { l.onload = l.onerror = done; })));
      document.body.getBoundingClientRect();
      await document.fonts.ready;
    })()`);
    const pdf = await pdfWin.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
    const name = `${String(title || '').trim().replace(/[/:]/g, '_') || '문서'}.pdf`;
    const target = savePathFor ? savePathFor(name)
      : (await dialog.showSaveDialog(parent, { defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] })).filePath;
    if (target) await fs.writeFile(target, pdf);
    return target || null;
  } finally {
    pdfWin.destroy();
  }
}

module.exports = { runCommandInWindow, attachDownloadSave, writeOpenedFile, exportPdf, saveErrorText, serializeByPath };
