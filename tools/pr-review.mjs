#!/usr/bin/env node
// PR을 병합해도 되는지 CI와 남은 리뷰 지적을 함께 본다. 남은 것이 있으면 1로 끝난다.
//   node tools/pr-review.mjs <PR 번호>
// GitHub ruleset은 줄에 단 지적(대화)만 막는다. Codex는 줄을 찾지 못한 지적을 리뷰 본문에 적으므로 그것도 센다.
// 본문 지적은 대화가 없으니, 그 제목을 적은 댓글로 답한다.
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const titles = body => [...body.replace(/<[^>]*>/g, '').matchAll(/\*\*!\[[^\]]*Badge\]\([^)]*\)\s*(.+?)\*\*/g)].map(m => m[1].trim());

/** 아직 끝나지 않은 것의 목록. 비었으면 병합해도 된다. */
export function openItems({checks, threads, reviews, comments, truncated}) {
  const items = checks.length ? [] : ['CI: 아직 시작하지 않음'];
  // shortcut: 목록마다 100개까지만 본다, 넘는 PR이 생기면 cursor로 이어 읽는다(그때까지는 통과로 알리지 않는다)
  if (truncated) items.push('목록이 100개를 넘어 다 보지 못함: GitHub에서 직접 본다');
  for (const {name, conclusion} of checks) if (!['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(conclusion)) items.push(`CI ${name}: ${conclusion || '진행 중'}`);
  for (const {isResolved, path, body} of threads) if (!isResolved) items.push(`대화 ${path}: ${titles(body)[0] ?? body.slice(0, 80)}`);
  for (const review of reviews) for (const title of titles(review.body)) {
    if (!comments.some(comment => comment.createdAt > review.submittedAt && comment.body.includes(title))) items.push(`리뷰 본문: ${title}`);
  }
  return items;
}

const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
  commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){pageInfo{hasNextPage} nodes{... on CheckRun{name conclusion} ... on StatusContext{name:context conclusion:state}}}}}}}
  reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved path comments(first:1){nodes{body}}}}
  reviews(first:100){pageInfo{hasNextPage} nodes{body submittedAt}}
  comments(first:100){pageInfo{hasNextPage} nodes{body createdAt}}}}}`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = spawnSync('gh', ['api', 'graphql', '-f', 'query=' + QUERY, '-F', 'owner={owner}', '-F', 'name={repo}', '-F', 'number=' + process.argv[2]], {encoding: 'utf8'});
  if (result.status !== 0) { console.error(result.stderr || String(result.error)); process.exit(2); }
  const pr = JSON.parse(result.stdout).data.repository.pullRequest;
  const checks = pr.commits.nodes[0].commit.statusCheckRollup?.contexts;
  const items = openItems({
    truncated: [checks, pr.reviewThreads, pr.reviews, pr.comments].some(list => list?.pageInfo.hasNextPage),
    checks: checks?.nodes ?? [],
    threads: pr.reviewThreads.nodes.map(({isResolved, path, comments}) => ({isResolved, path, body: comments.nodes[0]?.body ?? ''})),
    reviews: pr.reviews.nodes,
    comments: pr.comments.nodes,
  });
  console.log(items.length ? items.join('\n') : 'CI 통과, 남은 지적 없음');
  process.exitCode = items.length ? 1 : 0;
}
