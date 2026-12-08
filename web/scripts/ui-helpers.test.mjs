import test from 'node:test';
import assert from 'node:assert/strict';
import {badgeOf, crumbParts, DRAFT_MAX_AGE_MS, expiredDraftKeys, rememberRecent} from '../src/ui-helpers.mjs';

test('crumbParts splits a folder into clickable cumulative paths', () => {
  assert.deepEqual(crumbParts('.'), [{name: '전체', path: '.'}]);
  assert.deepEqual(crumbParts('a/b c/d'), [
    {name: '전체', path: '.'}, {name: 'a', path: 'a'}, {name: 'b c', path: 'a/b c'}, {name: 'd', path: 'a/b c/d'}]);
});

test('badgeOf maps extensions case-insensitively and defaults to HWPX', () => {
  assert.equal(badgeOf('보고서.PDF'), 'PDF');
  assert.equal(badgeOf('a.hwp'), 'HWP');
  assert.equal(badgeOf('a.hwpx'), 'HWPX');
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
