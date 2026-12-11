import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openItems} from '../../tools/pr-review.mjs';

const finding = title => `**<sub><sub>![P2 Badge](https://img.shields.io/badge/P2-yellow?style=flat)</sub></sub>  ${title}**\n\n설명`;
const passed = {checks: [{name: 'test', conclusion: 'SUCCESS'}], threads: [], reviews: [], comments: []};

test('CI가 통과해도 남은 지적이 있으면 끝난 것이 아니다', () => {
  assert.deepEqual(openItems(passed), []);
  // PR #14: 해결하지 않은 대화를 두고 CI 통과만 알렸다
  assert.deepEqual(openItems({...passed, threads: [{isResolved: false, path: 'apps/macos/main.js', body: finding('Include HML')}]}), ['대화 apps/macos/main.js: Include HML']);
  assert.deepEqual(openItems({...passed, threads: [{isResolved: true, path: 'a', body: finding('x')}]}), []);
});

test('리뷰 본문에만 적힌 지적은 제목을 적은 댓글로 답해야 끝난다', () => {
  // PR #18: 대화가 없어 GitHub ruleset이 막지 못한 지적
  const reviews = [{submittedAt: '2026-12-11T07:40:11Z', body: `### Codex Review\n${finding('First')}\n---\n${finding('Second')}`}];
  const at = (createdAt, body) => ({createdAt, body});
  assert.deepEqual(openItems({...passed, reviews}), ['리뷰 본문: First', '리뷰 본문: Second']);
  assert.deepEqual(openItems({...passed, reviews, comments: [at('2026-12-11T07:50:00Z', 'First: 고침'), at('2026-12-11T07:00:00Z', 'Second')]}), ['리뷰 본문: Second']);
});

test('다 읽지 못한 목록이 있으면 끝났다고 하지 않는다', () => {
  assert.match(openItems({...passed, truncated: true})[0], /100개를 넘어/);
});

test('CI가 없거나 끝나지 않았거나 실패하면 알린다', () => {
  assert.deepEqual(openItems({...passed, checks: []}), ['CI: 아직 시작하지 않음']);
  assert.deepEqual(openItems({...passed, checks: [{name: 'test', conclusion: null}, {name: 'app', conclusion: 'FAILURE'}]}), ['CI test: 진행 중', 'CI app: FAILURE']);
});
