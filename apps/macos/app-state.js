// 앱 설정과 최근 문서 목록(사용자 자료 폴더의 settings.json·recent-documents.json, main.js).
// 파일은 앱만 쓰지만 손상·수동 편집에 대비해 읽을 때마다 허용 값으로 다시 거른다.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DOC_EXT = /\.(hwp|hwpx)$/i;
const STARTUP = ['start', 'new']; // 시작 화면 보이기 / 빈 새 문서 열기
const RECENT_LIMITS = [5, 10, 20];
const DEFAULT_SETTINGS = Object.freeze({ startup: 'start', recentLimit: 10 });

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  try {
    fs.writeFileSync(file, JSON.stringify(value));
    return true;
  } catch (e) {
    console.error('설정을 저장하지 못했습니다:', file, e.message);
    return false;
  }
}

function cleanSettings(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    startup: STARTUP.includes(v.startup) ? v.startup : DEFAULT_SETTINGS.startup,
    recentLimit: RECENT_LIMITS.includes(v.recentLimit) ? v.recentLimit : DEFAULT_SETTINGS.recentLimit,
  };
}

// 최근 문서: 절대 경로의 HWP·HWPX와 연 시각(ms). 같은 경로는 최근 것 하나만, 새것부터, 최대 limit개.
function cleanRecent(list, limit = DEFAULT_SETTINGS.recentLimit) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const p = item && item.path;
    if (typeof p !== 'string' || !path.isAbsolute(p) || !DOC_EXT.test(p) || seen.has(p)) continue;
    seen.add(p);
    out.push({ path: p, at: Number.isFinite(item.at) ? item.at : 0 });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

function addRecent(list, filePath, at, limit) {
  return cleanRecent([{ path: filePath, at }, ...list.filter((x) => x.path !== filePath)], limit);
}

// 파일을 열 창 고르기: 이미 그 파일을 보여 주는 창이 있으면 그 창(두 창에서 고치면 나중 저장이 앞 수정을 지운다),
// 없으면 다시 쓸 빈 창(앞 순서가 우선), 둘 다 없으면 새 창. Studio 안에서 다른 문서로 바꾼 창은 __file이 남아도
// 문서 이름(__docName)이 달라 고르지 않는다. 아직 이름을 받지 못한(여는 중인) 창은 그 파일의 창으로 본다.
// shortcut: 다른 폴더의 같은 이름 파일을 Studio 안에서 열면 구별하지 못한다(Studio가 경로를 알리지 않음, main.js 열기 지름길과 같은 한계), Studio 열기를 호스트로 넘기는 패치가 생기면 경로로 비교한다.
const DOC_NAME_MAX = 200; // main.js가 Studio의 문서 이름을 이 길이로 잘라 __docName에 둔다

function windowForOpen(filePath, windows) {
  const name = path.basename(filePath).slice(0, DOC_NAME_MAX);
  const open = windows.find((w) => w.__file === filePath && (w.__docName == null || w.__docName === name));
  if (open) return { open };
  const blank = windows.find((w) => w.__blank && w.__loaded);
  return blank ? { blank } : {};
}

module.exports = { DEFAULT_SETTINGS, readJson, writeJson, cleanSettings, cleanRecent, addRecent, windowForOpen, DOC_NAME_MAX };
