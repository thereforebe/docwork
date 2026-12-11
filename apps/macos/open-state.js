// 종료할 때 열려 있던 문서의 경로를 기억했다가 다음 실행에 다시 연다(main.js).
// 앱 설정은 두지 않고 macOS '앱 종료 시 윈도우 닫기'(NSQuitAlwaysKeepsWindows)를 따른다.
// Apple HIG Settings: 시스템 설정을 앱 안에 중복하지 않는다.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DOC_EXT } = require('./app-state');

const MAX_DOCUMENTS = 20;

// 저장 파일은 앱 데이터 폴더에 있지만 손상·수동 편집에 대비해 형식을 다시 거른다: 절대 경로의 문서만, 중복 없이, 최대 20개.
function cleanPaths(list) {
  if (!Array.isArray(list)) return [];
  const paths = list.filter((p) => typeof p === 'string' && path.isAbsolute(p) && DOC_EXT.test(p));
  return [...new Set(paths)].slice(0, MAX_DOCUMENTS);
}

// 화면에 끌어다 놓은 문서(preload openDroppedFile → main.js open-dropped-file): 절대 경로의 문서(DOC_EXT) 일반 파일만 연다.
// preload는 File 객체에서 경로를 얻지만 메인 프로세스는 받은 문자열만 보므로 여기서 다시 거른다(FIFO·장치·폴더·상대 경로 제외).
function droppedDocument(filePath, stat = fs.statSync) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !DOC_EXT.test(filePath)) return false;
  try {
    return stat(filePath).isFile();
  } catch {
    return false;
  }
}

// before-quit에서 부르므로 동기로 쓴다(비동기 쓰기는 종료에 끊길 수 있다). 실패해도 종료를 막지 않는다.
function saveOpenDocuments(file, paths) {
  try {
    fs.writeFileSync(file, JSON.stringify(cleanPaths(paths)));
  } catch (e) {
    console.error('열린 문서 목록을 저장하지 못했습니다:', e.message);
  }
}

// 없어진 파일은 건너뛴다. 저장 파일이 없거나 깨졌으면 빈 목록이다.
function loadOpenDocuments(file, exists = fs.existsSync) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  return cleanPaths(list).filter((p) => exists(p));
}

module.exports = { cleanPaths, droppedDocument, saveOpenDocuments, loadOpenDocuments, MAX_DOCUMENTS };
