// 점검의 실행 환경은 모두 여기서 만든다. 파일마다 따로 만들면 한 기기에서만 맞거나 한 기기에서만 통과하는 점검이 된다.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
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
 * 앱 데이터를 빈 임시 폴더로 시작한다. 앞 실행의 복구본·설정이 남으면 고장 난 자동 저장도 통과한다.
 * @param {string} [directory] 점검이 띄울 앱 자원(저장소 기준 경로). 지금 소스로 만든 것이 아니면 창을 띄우기 전에 끝낸다.
 * @param {{ override?: string }} [options] 일부러 골라 볼 다른 빌드의 폴더. 돌려주는 staticDir를 띄우지 않는 점검은 null을 넘긴다.
 */
module.exports = (directory, { override = process.env.HWP_STATIC } = {}) => {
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
