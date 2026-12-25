import test from 'node:test';
import assert from 'node:assert/strict';
import {badgeOf, openable, crumbParts, DRAFT_MAX_AGE_MS, expiredDraftKeys, indexSummaryText, jumpTerms, lawWatchLine, markPieces, parentFolder, periodStart, rangeLabel, rememberRecent, shortTime} from '../src/ui-helpers.mjs';

test('crumbParts splits a folder into clickable cumulative paths', () => {
  assert.deepEqual(crumbParts('.'), [{name: '전체', path: '.'}]);
  assert.deepEqual(crumbParts('a/b c/d'), [
    {name: '전체', path: '.'}, {name: 'a', path: 'a'}, {name: 'b c', path: 'a/b c'}, {name: 'd', path: 'a/b c/d'}]);
});

test('badgeOf maps extensions case-insensitively and defaults to HWPX', () => {
  assert.equal(badgeOf('보고서.PDF'), 'PDF');
  assert.equal(badgeOf('a.hwp'), 'HWP');
  assert.equal(badgeOf('a.hwpx'), 'HWPX');
  assert.equal(badgeOf('표.xlsx'), 'XLSX');
});

test('openable keeps search-only formats out of the editor', () => {
  assert.ok(openable('a.HWP') && openable('a.hwpx') && openable('a.pdf'));
  assert.ok(!openable('a.xlsx') && !openable('a.md') && !openable('a.hwp.txt'));
});

test('expiredDraftKeys drops drafts older than seven days and ones without a time', () => {
  const now = 10 * DRAFT_MAX_AGE_MS;
  const drafts = [{key: 'fresh', savedAt: now - 1000}, {key: 'old', savedAt: now - DRAFT_MAX_AGE_MS - 1}, {key: 'broken'}];
  assert.deepEqual(expiredDraftKeys(drafts, now), ['old', 'broken']);
});

test('rememberRecent puts the newest first without duplicates and caps the list', () => {
  let list = [];
  for (const id of ['1', '2', '3', '4', '5', '6']) list = rememberRecent(list, {id, path: id, name: id}, Number(id));
  assert.deepEqual(list.map(item => item.id), ['6', '5', '4', '3', '2']);
  list = rememberRecent(list, {id: '3', path: '3', name: '3'}, 9);
  assert.deepEqual(list.map(item => item.id), ['3', '6', '5', '4', '2']);
});

test('periodStart counts months back from the Korean date and clamps the day', () => {
  assert.equal(periodStart(0, new Date('2026-12-12T00:00:00Z')), '');
  assert.equal(periodStart(1, new Date('2026-03-31T03:00:00Z')), '2026-02-28');
  assert.equal(periodStart(1, new Date('2028-03-31T03:00:00Z')), '2028-02-29');  // leap year
  assert.equal(periodStart(12, new Date('2026-01-15T03:00:00Z')), '2025-01-15');
  assert.equal(periodStart(3, new Date('2026-12-31T16:00:00Z')), '2026-10-01');  // already 1 January in Korea
});

test('rangeLabel shows the range only while more results remain', () => {
  assert.equal(rangeLabel(5, 5, false), '5건');
  assert.equal(rangeLabel(450, 400, true), '450건 · 1–400 표시');
});

test('indexSummaryText counts searchable documents and names the last full refresh', () => {
  const counts = {ready: 2, error: 1, pending: 1};
  assert.equal(indexSummaryText({counts, total: 4, last_full: null}), '색인 2 · 미색인 2 · 마지막 전체 갱신 기록 없음');
  const done = {state: 'completed', started_at: 100, finished_at: 200};
  assert.equal(indexSummaryText({counts, total: 4, last_full: done}), `색인 2 · 미색인 2 · 마지막 전체 갱신 ${shortTime(200000)}`);
  assert.equal(indexSummaryText({counts: {}, total: 0, last_full: {...done, state: 'failed'}}), `색인 0 · 미색인 0 · 마지막 전체 갱신 ${shortTime(200000)} 실패`);
  assert.equal(indexSummaryText({counts, total: 4, last_full: {state: 'running', started_at: 100}}), `색인 2 · 미색인 2 · 마지막 전체 갱신 ${shortTime(100000)} 진행 중`);
  assert.equal(indexSummaryText({counts, total: 4, last_full: {...done, trigger: 'scheduled'}}, '2-6'),
    `색인 2 · 미색인 2 · 마지막 전체 갱신 ${shortTime(200000)}(자동) · 자동 색인 2~6시`);
  assert.match(indexSummaryText({counts, total: 4, last_full: {...done, state: 'failed', message: '문서 폴더가 비었습니다'}}), / 실패: 문서 폴더가 비었습니다$/);
  const unreadable = {...done, unreadable: ['가', '나', '다', '라'], unreadable_count: 25};
  assert.match(indexSummaryText({counts, total: 4, last_full: unreadable}), / · 읽지 못한 폴더·파일 25개: 가, 나, 다 외 22개$/);
});

test('lawWatchLine names promulgation, enforcement and a missing law', () => {
  const news = {mst: '1002', state: '시행예정', effective: '20270101', promulgated: '20260601'};
  assert.equal(lawWatchLine({changed: 1, missing: 0, news}), '개정 공포 2026.06.01 · 2027.01.01 시행 예정');
  assert.equal(lawWatchLine({changed: 1, missing: 0, news: {...news, state: '현행'}}), '새 판 시행 2027.01.01');
  assert.match(lawWatchLine({changed: 0, missing: 1, news: {}}), /찾지 못함/);
  assert.equal(lawWatchLine({changed: 0, missing: 0, news: {}, kind: '법률', ministry: '가상부'}), '법률 · 가상부');
});

test('jumpTerms tries the longest words of a body-text search and skips regex and file-name hits', () => {
  assert.deepEqual(jumpTerms('연구 의사과학자  연구', {regex: false, case: false}, ['…의사과학자 연구…']),
    {terms: ['의사과학자', '연구'], caseSensitive: false});
  assert.deepEqual(jumpTerms('ABC', {regex: false, case: true}, ['…ABC…']), {terms: ['ABC'], caseSensitive: true});
  assert.equal(jumpTerms('a.c', {regex: true, case: false}, ['…abc…']), null);
  assert.equal(jumpTerms('보고서', {regex: false, case: false}, []), null);
  assert.equal(jumpTerms('   ', {regex: false, case: false}, ['…']), null);
  assert.deepEqual(jumpTerms('\u1100\u1161', {regex: false, case: false}, ['…'])?.terms, ['\uac00']);  // NFD 가 → NFC
});

test('markPieces marks every search word in a context line, the longer word winning where both start', () => {
  assert.deepEqual(markPieces('…연구 의사과학자 연구…', ['의사과학자', '연구']), ['…', '연구', ' ', '의사과학자', ' ', '연구', '…']);
  assert.deepEqual(markPieces('ab abc', ['ab', 'abc']), ['', 'ab', ' ', 'abc', '']);
  assert.deepEqual(markPieces('Budget budget', ['budget']), ['', 'Budget', ' ', 'budget', '']);
  assert.deepEqual(markPieces('Budget budget', ['budget'], true), ['Budget ', 'budget', '']);
  assert.deepEqual(markPieces('없음', ['연구']), ['없음']);
  assert.deepEqual(markPieces('İstanbul', ['istanbul']), ['İstanbul']);  // lowercasing changes the length: no marks
});

test('parentFolder is the folder that holds a document', () => {
  assert.equal(parentFolder('정책/2026/예산.hwpx'), '정책/2026');
  assert.equal(parentFolder('예산.hwpx'), '.');
});
