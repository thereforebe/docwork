#!/usr/bin/env node
// GitHub 실행기 문제로 실패한 CI 실행에서 그 작업만 다시 돌린다. 시험이 실패했거나 사람·새 push가 취소한 실행은 그대로 둔다.
//   node tools/rerun-lost-jobs.mjs <실행 번호>   (.github/workflows/rerun-lost-jobs.yml이 부른다)
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// 배정받지 못했거나, 연결이 끊겼거나, 답하지 않아 시간 제한 뒤에도 끝나지 않은 단계가 남은 작업. 그 전에 실패한 단계가 있으면 진짜 실패다.
const lost = ({messages, steps}) => !steps.some(({conclusion}) => conclusion === 'failure') && messages.some(message => message.includes('was not acquired by Runner')
  || message.includes('lost communication with the server')
  || message.includes('exceeded the maximum execution time') && steps.some(({status}) => status !== 'completed'));

export function lostOnly(jobs) {
  const failed = jobs.filter(({conclusion}) => !['success', 'skipped'].includes(conclusion));
  return failed.length > 0 && failed.every(lost);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const api = (path, ...args) => {
    const result = spawnSync('gh', ['api', 'repos/{owner}/{repo}/' + path, ...args], {encoding: 'utf8', maxBuffer: 1 << 26});
    if (result.status !== 0) { console.error(result.stderr || String(result.error)); process.exit(2); }
    return result.stdout && JSON.parse(result.stdout);
  };
  const id = process.argv[2], run = api('actions/runs/' + id);
  const jobs = api(`actions/runs/${id}/jobs?per_page=100`).jobs.map(job => ({...job,
    messages: ['success', 'skipped'].includes(job.conclusion) ? [] : api(`check-runs/${job.id}/annotations`).map(({message}) => message)}));
  // 옛 실행을 다시 돌리면 ci.yml의 concurrency가 같은 브랜치의 새 실행을 취소한다.
  const [latest] = api(`actions/workflows/${run.workflow_id}/runs`, '--method', 'GET', '-f', 'branch=' + run.head_branch, '-F', 'per_page=1').workflow_runs;
  if (!lostOnly(jobs)) console.log('실행기 문제가 아닌 실패나 취소가 있어 두었다');
  else if (latest.id !== run.id) console.log(`같은 브랜치에 새 실행 ${latest.id}이 있어 두었다`);
  else { api(`actions/runs/${id}/rerun-failed-jobs`, '--method', 'POST'); console.log('실행기 문제로 실패한 작업을 다시 돌렸다'); }
}
