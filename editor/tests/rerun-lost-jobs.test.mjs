import test from 'node:test';
import assert from 'node:assert/strict';
import {lostOnly} from '../../tools/rerun-lost-jobs.mjs';

const job = (conclusion, message, ...steps) => ({conclusion, messages: message ? [message] : [], steps: steps.map(step => step === 'failure' ? {status: 'completed', conclusion: step} : {status: step})});
const passed = job('success', '', 'completed'), skipped = job('skipped', '');
// GitHub가 실제로 남긴 문구와 단계 상태다
const unassigned = job('cancelled', 'The job was not acquired by Runner of type hosted even after multiple attempts'); // 52127718998
const silent = job('cancelled', 'The job has exceeded the maximum execution time of 25m0s', 'completed', 'in_progress', 'pending'); // 52104432750
const cut = job('failure', 'The hosted runner lost communication with the server. Anything in your workflow that terminates the runner process, …'); // 47990026302

test('실행기 문제로 끝난 작업뿐일 때만 다시 돌린다', () => {
  assert.equal(lostOnly([passed, unassigned, skipped]), true);
  assert.equal(lostOnly([passed, silent, unassigned]), true);
  assert.equal(lostOnly([passed, cut]), true);
  assert.equal(lostOnly([passed, skipped]), false);
  assert.equal(lostOnly([unassigned, job('failure', 'Process completed with exit code 1.', 'completed')]), false, '시험 실패가 섞임');
  assert.equal(lostOnly([job('cancelled', 'The job has exceeded the maximum execution time of 25m0s', 'completed', 'completed')]), false, '실행기는 답했고 작업이 오래 걸림');
  assert.equal(lostOnly([job('cancelled', 'The job has exceeded the maximum execution time of 25m0s', 'completed', 'failure', 'in_progress')]), false, '점검이 실패한 뒤 로그를 올리다 실행기가 멈춤');
  assert.equal(lostOnly([job('cancelled', 'Canceling since a higher priority waiting request for ci-refs/pull/136/merge exists', 'completed', 'in_progress')]), false, '새 push가 취소함');
  assert.equal(lostOnly([job('cancelled', 'The run was canceled by @thereforebe.', 'completed', 'in_progress')]), false, '사람이 취소함');
});
