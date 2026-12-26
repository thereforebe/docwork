#!/usr/bin/env node
// PR을 병합해도 되는지 CI와 남은 리뷰 지적을 함께 본다. 남은 것이 있으면 1로 끝난다. Codex가 검토하지 못한 커밋이면 그것도 적는다.
// 리뷰는 병합한 뒤에도 오므로 최근 병합된 PR에 답 없이 남은 지적도 함께 알리고 1로 끝난다.
//   node tools/pr-review.mjs <PR 번호>
// GitHub ruleset은 줄에 단 지적(대화)만 막는다. Codex는 줄을 찾지 못한 지적을 리뷰 본문에 적으므로 그것도 센다.
// 본문 지적은 대화가 없으니, 그 제목을 적은 댓글로 답한다.
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Codex는 제목 앞에 배지 그림을, Claude Duet은 [Low]·[낮음] 같은 등급을 둔다. Duet 재리뷰의 '남음 — '은 세고 '해결 확인 — '은 세지 않는다.
// Duet이 등급만 굵게 적으면(**낮음:** 설명, **중간** — 설명) 제목이 없으므로 설명의 앞 40자를 제목으로 본다.
const titles = body => [...body.replace(/<[^>]*>/g, '').matchAll(/\*\*(?:(?:남음 — )?(?:!\[[^\]]*Badge\]\([^)]*\)|\[(?:[A-Z][a-z]+|높음|중간|낮음)\])\s*(.+?)\*\*|(?:높음|중간|낮음)(?::\*\*|\*\* —)\s*(.{1,40}))/g)].map(m => (m[1] ?? m[2]).trim());
const isDuet = ({body}) => body.startsWith('[Claude Duet 자동 리뷰]');

/** 아직 끝나지 않은 것의 목록. 비었으면 병합해도 된다. */
export function openItems({checks, threads, reviews, comments, truncated}) {
  const items = checks.length ? [] : ['CI: 아직 시작하지 않음'];
  // shortcut: 목록마다 100개까지만 본다, 넘는 PR이 생기면 cursor로 이어 읽는다(그때까지는 통과로 알리지 않는다)
  if (truncated) items.push('목록이 100개를 넘어 다 보지 못함: GitHub에서 직접 본다');
  for (const {name, conclusion, detailsUrl} of checks) if (!['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(conclusion)) items.push(`CI ${name}: ${conclusion || '진행 중'}${detailsUrl ? ' ' + detailsUrl : ''}`);
  for (const {isResolved, path, body, last = body} of threads) {
    if (!isResolved) items.push(`대화 ${path}: ${titles(body)[0] ?? body.slice(0, 80)}`);
    else if (last !== body && isDuet({body: last}) && !/해결 확인|^(?:#\d+의 )?[0-9a-f]{7,40}에서 해결된 것을 확인했습니다/m.test(last)) items.push(`대화 ${path}(닫은 뒤에 온 답): ${last.split('\n').filter(Boolean)[1]?.slice(0, 80)}`);
  }
  // Claude Duet은 재리뷰에 남은 지적을 다시 적으므로 마지막 것만 센다.
  const lastDuet = reviews.findLast(isDuet);
  for (const review of reviews.filter(review => !isDuet(review) || review === lastDuet)) for (const title of titles(review.body)) {
    if (!comments.some(comment => comment.createdAt > review.submittedAt && comment.body.includes(title))) items.push(`리뷰 본문: ${title}`);
  }
  return items;
}

/** 병합된 PR의 CI는 병합할 때 보았으므로 세지 않는다. */
export const lateItems = merged => merged.flatMap(pr => openItems({...pr, checks: [{conclusion: 'SUCCESS'}]}).map(item => `PR #${pr.number} ${item}`));

/** Codex가 최신 커밋을 검토하지 못했으면 그 사실. '지적 없음'과 '검토하지 못함'(한도 소진 등)은 다르다. */
export function codexNote({head, comments}) {
  const state = comments.filter(comment => comment.author?.login === 'chatgpt-codex-connector')
    .map(comment => comment.body.match(/<!-- codex-review-state:v1 (.+?) -->/)).filter(Boolean).at(-1);
  let review;
  try { review = state && JSON.parse(state[1]).code_review; } catch { review = null; } // 형식이 바뀌어도 CI·지적 보고는 낸다
  if (!review?.commit_sha) return 'Codex: 이 PR을 검토한 기록 없음';
  if (review.commit_sha === head && review.status === 'completed') return '';
  return `Codex: 최신 커밋 ${head.slice(0, 7)} 검토가 끝나지 않음(마지막 기록: ${review.commit_sha.slice(0, 7)} ${review.status})`;
}

/** 받아야 하는 검토 가운데 아직 없는 것. Duet은 PR 33개 중 32개를 몇 분에서 몇 시간 안에 검토했고, 넷은 그 전에 병합해 지적이 뒤늦게 왔다(#100·#101·#132·#135). */
export function missingReviews({head, reviews, body}) {
  const oid = reviews.findLast(isDuet)?.commit?.oid;
  return [
    oid !== head && `Claude Duet: 최신 커밋 ${head.slice(0, 7)} 검토 전(${oid ? '마지막 리뷰: ' + oid.slice(0, 7) : '이 PR의 리뷰 없음'}). 올 때까지 기다리고, 오지 않으면 병합할 사람에게 묻는다`,
    !body.includes(`독립 검토(${head.slice(0, 7)})`) && `독립 검토: 최신 커밋의 결과가 PR 본문에 없음. 읽기 전용 서브에이전트의 검토를 받고 Verification에 '독립 검토(${head.slice(0, 7)}): 결과'로 적는다`,
  ].filter(Boolean);
}

const FIELDS = `number body
  commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){pageInfo{hasNextPage} nodes{... on CheckRun{name conclusion detailsUrl} ... on StatusContext{name:context conclusion:state detailsUrl:targetUrl}}}}}}}
  reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved path comments(first:1){nodes{body}} last:comments(last:1){nodes{body}}}}
  reviews(first:100){pageInfo{hasNextPage} nodes{body submittedAt commit{oid}}}
  comments(first:100){pageInfo{hasNextPage} nodes{author{login} body createdAt}}`;
// shortcut: 마지막으로 바뀐(늦은 지적도 바꾼다) 30개만 본다, 답 없는 지적이 그보다 밀리면 쪽을 넘긴다.
const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){${FIELDS}}
  pullRequests(states:MERGED,first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${FIELDS}}}}}`;

function read(pr) {
  const {oid, statusCheckRollup} = pr.commits.nodes[0].commit, checks = statusCheckRollup?.contexts;
  return {
    number: pr.number, head: oid, body: pr.body,
    truncated: [checks, pr.reviewThreads, pr.reviews, pr.comments].some(list => list?.pageInfo.hasNextPage),
    checks: checks?.nodes ?? [],
    threads: pr.reviewThreads.nodes.map(({isResolved, path, comments, last}) => ({isResolved, path, body: comments.nodes[0]?.body ?? '', last: last.nodes[0]?.body})),
    reviews: pr.reviews.nodes,
    comments: pr.comments.nodes,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = spawnSync('gh', ['api', 'graphql', '-f', 'query=' + QUERY, '-F', 'owner={owner}', '-F', 'name={repo}', '-F', 'number=' + process.argv[2]], {encoding: 'utf8', maxBuffer: 1 << 26});
  if (result.status !== 0) { console.error(result.stderr || String(result.error)); process.exit(2); }
  const {pullRequest, pullRequests} = JSON.parse(result.stdout).data.repository;
  const pr = read(pullRequest), items = [...openItems(pr), ...missingReviews(pr)], late = lateItems(pullRequests.nodes.map(read).filter(({number}) => number !== pr.number));
  // 한도 소진은 여기서 풀 수 없어 실패로 세지 않고, 병합할 사람이 알도록 함께 적는다.
  console.log([...(items.length ? items : ['CI 통과, 남은 지적 없음']), codexNote(pr),
    late.length && `\n병합된 PR에 답 없는 지적 ${late.length}건(이 PR의 병합은 막지 않는다. 고치거나 까닭을 그 PR에 답한다):`, ...late].filter(Boolean).join('\n'));
  process.exitCode = items.length || late.length ? 1 : 0;
}
