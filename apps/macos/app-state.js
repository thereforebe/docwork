// 앱 설정과 최근 문서 목록(사용자 자료 폴더의 settings.json·recent-documents.json, main.js).
// 파일은 앱만 쓰지만 손상·수동 편집에 대비해 읽을 때마다 허용 값으로 다시 거른다.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DOC_EXTENSIONS = ['hwp', 'hwpx', 'hml']; // 앱이 열고 저장하는 문서. 다른 파일은 이것을 가져다 쓴다
const DOC_EXT = new RegExp(`\\.(${DOC_EXTENSIONS.join('|')})$`, 'i');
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

// 같은 폴더의 임시 파일에 다 쓴 뒤 바꿔 넣는다. 제자리에 쓰다 끊기면 깨진 파일이 남아 설정·최근 문서가 기본값으로 돌아갔다.
function writeJson(file, value) {
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value));
    fs.renameSync(temp, file);
    return true;
  } catch (e) {
    try { fs.rmSync(temp, { force: true }); } catch {}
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

// 최근 문서: 절대 경로의 문서(DOC_EXT)와 연 시각(ms). 같은 경로는 최근 것 하나만, 새것부터, 최대 limit개.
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

// 창이 다루는 파일의 번호(Map 번호 → 경로). 웹에는 경로 대신 번호만 준다. 같은 경로는 같은 번호다(Studio isSameEntry).
function fileIdFor(files, filePath) {
  for (const [id, p] of files) if (p === filePath) return id;
  files.set(files.size + 1, filePath);
  return files.size;
}

// Studio 최근 문서는 이름만 안다. 그 이름의 파일이 하나뿐일 때만 고른다(둘이면 사용자가 열기 대화상자에서 고른다).
function recentByName(list, name) {
  const found = list.filter((r) => path.basename(r.path) === name);
  return found.length === 1 ? found[0].path : null;
}

// 파일을 열 창 고르기: 이미 그 파일을 보여 주는 창이 있으면 그 창(두 창에서 고치면 나중 저장이 앞 수정을 지운다),
// 없으면 다시 쓸 빈 창(앞 순서가 우선), 둘 다 없으면 새 창. __file은 그 창의 지금 문서(또는 여는 중인) 파일이다(main.js set-file).
function windowForOpen(filePath, windows) {
  const open = windows.find((w) => w.__file === filePath);
  if (open) return { open };
  const blank = windows.find((w) => w.__blank && w.__loaded);
  return blank ? { blank } : {};
}

module.exports = { DOC_EXTENSIONS, DOC_EXT, DEFAULT_SETTINGS, readJson, writeJson, cleanSettings, cleanRecent, addRecent, fileIdFor, recentByName, windowForOpen };
