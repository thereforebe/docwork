import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

// main.ts runs the page when loaded, so only the poll and the request helpers it goes through are taken out of it.
const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const code = [/async function api\([\s\S]*?\n\}/, /async function json\(.*/, /async function watchIndex\([\s\S]*?\n\}/]
  .map(part => stripTypeScriptTypes(source.match(part)[0])).join('\n');

/** One poll of job j1. `next` is the job that is current when the answer arrives. */
async function poll(fetch, next = 'j1') {
  const calls = [];
  const run = new Function('fetch', 'element', 'message', 'reload', 'renderIndexSummary', 'setTimeout', 'next',
    `let csrf = '', job = 'j1'; ${code}; const done = watchIndex(); job = next; return done.then(() => job);`);
  const job = await run(fetch, () => ({}), text => calls.push(text),
    async () => calls.push('reload'), async () => calls.push('summary'), () => calls.push('again'), next);
  return {job, calls};
}
const answer = (status, detail) => async () => new Response(JSON.stringify({detail}), {status});

test('watchIndex stops when the server no longer has the job, and shows what the job left', async () => {
  assert.deepEqual(await poll(answer(404, '작업을 찾을 수 없습니다')), {job: '', calls: ['reload', 'summary']});
});

test('watchIndex asks again after a dropped connection or a login that ran out', async () => {
  assert.deepEqual(await poll(async () => {throw new Error('fetch failed');}), {job: 'j1', calls: ['Error: fetch failed', 'again']});
  assert.deepEqual(await poll(answer(401, '로그인이 필요합니다')), {job: 'j1', calls: ['Error: 로그인이 필요합니다', 'again']});
});

test('watchIndex leaves a newer job alone when the old one is gone or answers late', async () => {
  assert.deepEqual(await poll(answer(404, '작업을 찾을 수 없습니다'), 'j2'), {job: 'j2', calls: []});
  assert.deepEqual(await poll(async () => new Response(JSON.stringify({state: 'completed'})), 'j2'), {job: 'j2', calls: []});
});
