// 점검이 옛 빌드의 화면을 보지 않게 한다: 앱 자원이 지금 패치·호스트 페이지로 만든 것이 아니면 창을 띄우기 전에 끝낸다.
'use strict';
const path = require('node:path');
const root = path.join(__dirname, '../../..');

/** @param {string} directory 점검이 띄울 앱 자원(저장소 기준 경로) */
module.exports = (directory) => {
  if (process.env.HWP_STATIC) return; // 다른 빌드를 일부러 골라 본다
  process.env.DOCWORK_ALLOW_FAST_WASM = '1'; // 되풀이 확인은 빠른 빌드로 한다. release인지는 check-native가 본다
  try {
    require('../../../editor/native.mjs').checkNativeDirectory(root, path.join(root, directory));
  } catch (error) {
    console.error(`${directory}가 지금 소스로 만든 것이 아니다(${error.message}). npm run editor:native:fast로 다시 만든다.`);
    process.exit(1);
  }
};
