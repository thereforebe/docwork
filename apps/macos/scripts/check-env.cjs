// 점검의 실행 환경은 모두 여기서 만든다. 파일마다 따로 만들면 한 기기에서만 맞거나 한 기기에서만 통과하는 점검이 된다.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspect } = require('node:util');
const { app, BrowserWindow, ipcMain } = require('electron');
const root = path.join(__dirname, '../../..');

/**
 * 크기는 내용 영역이다. 화면이 작은 CI 기계에서도 줄지 않는다(생성 크기는 화면에 맞춰 줄어든다).
 */
function checkWindow({ width, height, webPreferences, ...options } = {}) {
  const win = new BrowserWindow({ enableLargerThanScreen: true, ...options, webPreferences });
  if (width) win.setContentSize(width, height);
  return win;
}

/**
 * 점검이 한 일을 <folder>/<점검 이름>.log에 시각(ms)과 함께 남긴다. 끊긴 점검도 볼 수 있게 한 줄씩 바로 쓴다.
 * ▶만 있고 ✔·✖가 없는 번호가 끝나지 않은 호출이다.
 */
function startLog(folder) {
  const file = path.join(folder, `${path.basename(process.argv[1], '.cjs')}.log`);
  const show = (value) => inspect(value, { depth: 2, breakLength: Infinity, maxArrayLength: 5, maxStringLength: 400 }).replace(/\s+/g, ' ');
  const line = (text) => fs.appendFileSync(file, `${performance.now().toFixed(0).padStart(7)} ${text}\n`);
  let calls = 0;
  // 돌려주는 약속은 새것이다. 원래 약속에 처리기를 붙이면 점검이 놓친 거절이 처리된 것으로 바뀐다.
  const follow = (name, args, run) => {
    const result = run();
    if (typeof result?.then !== 'function') { line(`· ${name} ${show(args)}`); return result; }
    const id = ++calls;
    line(`▶${id} ${name} ${show(args)}`);
    return result.then((value) => { line(`✔${id} ${show(value)}`); return value; }, (error) => { line(`✖${id} ${error}`); throw error; });
  };
  const trace = (target, label, ...names) => {
    for (const name of names) {
      const original = target[name];
      target[name] = function (...args) { return follow(`${label} ${name}`, args, () => original.apply(this, args)); };
    }
  };
  let frames = false;
  app.on('web-contents-created', (_e, wc) => {
    const label = `창${wc.id}`;
    trace(wc, label, 'executeJavaScript', 'sendInputEvent', 'insertText', 'loadURL', 'capturePage');
    trace(wc.debugger, label, 'sendCommand');
    if (!frames) trace(Object.getPrototypeOf(wc.mainFrame), '프레임', 'executeJavaScript');
    frames = true;
    wc.on('console-message', (e) => line(`${label} console ${e.level} ${e.message} (${e.sourceId}:${e.lineNumber})`));
    for (const name of ['did-navigate', 'did-finish-load', 'did-fail-load', 'preload-error', 'render-process-gone', 'unresponsive', 'responsive', 'destroyed']) {
      wc.on(name, (_event, ...args) => line(`${label} ${name} ${show(args)}`));
    }
  });
  const { handle, emit } = ipcMain;
  ipcMain.handle = (name, handler) => handle.call(ipcMain, name, (event, ...args) => follow(`ipc ${name}`, args, () => handler(event, ...args)));
  ipcMain.emit = (name, event, ...args) => { line(`· ipc ${String(name)} ${show(args)}`); return emit.call(ipcMain, name, event, ...args); };
  process.on('uncaughtExceptionMonitor', (error) => line(`예외 ${error.stack}`));
}

/**
 * 앱 데이터를 빈 임시 폴더로 시작한다. 앞 실행의 복구본·설정이 남으면 고장 난 자동 저장도 통과한다.
 * @param {string} [directory] 점검이 띄울 앱 자원(저장소 기준 경로). 지금 소스로 만든 것이 아니면 창을 띄우기 전에 끝낸다.
 * @param {{ override?: string }} [options] 일부러 골라 볼 다른 빌드의 폴더. 돌려주는 staticDir를 띄우지 않는 점검은 null을 넘긴다.
 */
module.exports = (directory, { override = process.env.HWP_STATIC } = {}) => {
  if (process.env.DOCWORK_CHECK_LOG) startLog(process.env.DOCWORK_CHECK_LOG); // --log를 준 editor/cli.mjs가 폴더를 만들고 넣는다
  // 쓰는 중인 폴더는 끝날 때 지울 수 없어, 손으로 돌린 점검이 남긴 것은 다음 실행이 지운다(app-checks는 TMPDIR째 지운다).
  for (const name of fs.readdirSync(os.tmpdir())) {
    const old = path.join(os.tmpdir(), name);
    if (name.startsWith('app-check-') && Date.now() - fs.statSync(old, { throwIfNoEntry: false })?.mtimeMs > 3600_000) fs.rmSync(old, { recursive: true, force: true });
  }
  // 점검 창은 숨기거나 가려진 채로 돈다. main.js가 만드는 창까지 타이머를 늦추지 않아야 자동 저장(10초)과 문서 열기가 점검 시간 안에 끝난다.
  app.on('browser-window-created', (_e, win) => win.webContents.setBackgroundThrottling(false));
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'app-check-')));
  if (directory && !override) {
    process.env.DOCWORK_ALLOW_FAST_WASM = '1'; // 되풀이 확인은 빠른 빌드로 한다. release인지는 check-native가 본다
    try {
      require('../../../editor/native.mjs').checkNativeDirectory(root, path.join(root, directory));
    } catch (error) {
      console.error(`${directory}가 지금 소스로 만든 것이 아니다(${error.message}). npm run editor:native:fast로 다시 만든다.`);
      process.exit(1);
    }
  }
  return { checkWindow, staticDir: directory && path.resolve(override || path.join(root, directory)), python: process.env.DOCWORK_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python') };
};
