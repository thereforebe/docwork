#!/usr/bin/env node
// PR을 묻지 않고 병합해도 되는지 CI와 남은 리뷰 지적을 함께 본다. 남은 것이 있으면 1로 끝난다. Codex가 검토하지 못한 커밋이면 그것도 적는다.
// 리뷰는 병합한 뒤에도 오므로 최근 병합된 PR에 답 없이 남은 지적도 함께 알린다. 이 PR의 결과는 바꾸지 않는다.
//   node tools/pr-review.mjs <PR 번호>
//   node tools/pr-review.mjs --text <PR 글 파일>   검토자가 읽은 글의 표식
// GitHub ruleset은 줄에 단 지적(대화)만 막는다. Codex는 줄을 찾지 못한 지적을 리뷰 본문에 적으므로 그것도 센다.
// 본문 지적은 대화가 없으니, 그 제목을 적은 댓글로 답한다.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Codex는 제목 앞에 배지 그림을, Claude Duet은 [Low]·[낮음] 같은 등급을 둔다. Duet 재리뷰의 '남음 — '은 세고 '해결 확인 — '은 세지 않는다.
// Duet이 등급만 적으면(**낮음:** 설명, **중간** — 설명, - 낮음, 시험: 설명) 제목이 없으므로 설명의 앞 40자를 제목으로 본다.
const SHAPES = /\*\*(?:(?:남음 — )?(?:!\[[^\]]*Badge\]\([^)]*\)|\[(?:[A-Z][a-z]+|높음|중간|낮음)\]|인라인 밖: (?:높음|중간|낮음),)\s*(.+?)\*\*|(?:높음|중간|낮음)(?::\*\*|\*\* —)\s*(.{1,40}))|^- (?:높음|중간|낮음)(?:, [^:\n]+)?: (.{1,40})/gm;
const titles = body => {
  // 태그만 지운다. 짝 없는 `<`부터 몇 단락 뒤의 `>`까지 지우면 그 사이의 지적이 사라진다.
  const text = body.replace(/<\/?[a-z][^<>\n]*>/gi, ''), found = [...text.matchAll(SHAPES)].map(m => (m[1] ?? m[2] ?? m[3]).trim());
  // 본문의 꼴이 바뀔 때마다 지적을 놓쳤다(#18·#79·#88·#134). 읽지 못한 꼴이면 그 줄을 지적으로 센다.
  return found.length ? found : (text.match(/인라인 밖.{0,40}/) ?? []);
};
// 공개 저장소라 누구나 PR에 리뷰와 댓글을 단다. 병합을 풀어 주는 글(Duet 리뷰, 지적에 단 답)은 저장소 주인 계정의 것만 센다.
// Claude 자동 리뷰는 claude-review.yml이 github-actions 봇으로 단다. 포크 PR의 실행에는 쓰기 권한이 없어 이 봇으로 달 수 없다.
const byOwner = ({authorAssociation}) => authorAssociation === 'OWNER';
const AUTO_PREFIXES = ['[Claude Duet 자동 리뷰]', '[Antigravity 자동 리뷰]'];
const autoPrefix = body => AUTO_PREFIXES.find(prefix => body.startsWith(prefix));
const byWorkflow = ({author, body}) => author?.__typename === 'Bot' && author.login === 'github-actions' && body.startsWith('[Claude 자동 리뷰]');
const isAutoReview = review => byWorkflow(review) || Boolean(byOwner(review) && autoPrefix(review.body));
const HOME_PATH = /(?:\/Users\/(?!runner\b)[^\s/`'"()]+|[A-Za-z]:[\\/]+Users[\\/]+(?!runneradmin\b)[^\s\\/`'"()]+)/g;

/** PR 글·댓글에 로컬 홈 경로나 설정된 비공개 저장소 이름이 섞였는지 본다. */
export function privateLeaks(text, names = '') {
  const found = [...text.matchAll(HOME_PATH)].map(m => m[0]);
  if (names) for (const m of text.matchAll(new RegExp(names, 'gm'))) found.push(m[0]);
  return [...new Set(found)];
}

/** 아직 끝나지 않은 것의 목록. 비었으면 병합해도 된다. */
export function openItems({checks, threads, reviews, comments, truncated}) {
  const items = checks.length ? [] : ['CI: 아직 시작하지 않음'];
  // shortcut: 목록마다 100개까지만 본다, 넘는 PR이 생기면 cursor로 이어 읽는다(그때까지는 통과로 알리지 않는다)
  if (truncated) items.push('목록이 100개를 넘어 다 보지 못함: GitHub에서 직접 본다');
  for (const {name, conclusion, detailsUrl} of checks) if (!['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(conclusion)) items.push(`CI ${name}: ${conclusion || '진행 중'}${detailsUrl ? ' ' + detailsUrl : ''}`);
  for (const {isResolved, path, body, last = body} of threads) {
    if (!isResolved) items.push(`대화 ${path}: ${titles(body)[0] ?? body.slice(0, 80)}`);
    else if (last !== body && autoPrefix(last) && !/해결 확인|^(?:#\d+의 )?[0-9a-f]{7,40}에서 해결된 것을 확인했습니다/m.test(last)) items.push(`대화 ${path}(닫은 뒤에 온 답): ${last.split('\n').filter(Boolean)[1]?.slice(0, 80)}`);
  }
  // 자동 리뷰어(Claude·Claude Duet·Antigravity)가 뒤의 리뷰에 다시 적은 지적은 같은 리뷰어의 마지막 것으로 센다(남음은 다시 세고, 해결 확인은 세지 않는다).
  for (const [at, review] of reviews.entries()) for (const title of titles(review.body)) {
    if (isAutoReview(review) && reviews.slice(at + 1).some(later => isAutoReview(later) && autoPrefix(later.body) === autoPrefix(review.body) && later.body.includes(title))) continue;
    if (!comments.some(comment => byOwner(comment) && comment.createdAt > review.submittedAt && comment.body.includes(title))) items.push(`리뷰 본문: ${title}`);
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

/** 검토자가 읽은 PR 글의 표식. 결과를 적는 '독립 검토(' 줄, 빈 줄, 표준 생성 표식 줄은 뺀다. */
const GENERATED_LINE = /^🤖 Generated with \[Claude Code\]\(https:\/\/[^\s)]+\)$/;
export const textMark = body => createHash('sha256').update(body.split(/\r?\n/).filter(line => line.trim() && !line.includes('독립 검토(') && !GENERATED_LINE.test(line.trim())).join('\n')).digest('hex').slice(0, 6);

/** 받아야 하는 검토 가운데 아직 없는 것. Duet은 PR 33개 중 32개를 몇 분에서 몇 시간 안에 검토했고, 넷은 그 전에 병합해 지적이 뒤늦게 왔다(#100·#101·#132·#135). */
export function missingReviews({head, reviews, body}) {
  const last = reviews.findLast(isAutoReview), oid = last?.commit?.oid;
  const review = body.split('\n').find(line => line.includes(`독립 검토(${head.slice(0, 7)})`));
  return [
    !reviews.some(review => isAutoReview(review) && review.commit?.oid === head) && `자동 리뷰(Claude·Claude Duet·Antigravity): 최신 커밋 ${head.slice(0, 7)} 검토 전(${oid ? '마지막 리뷰: ' + oid.slice(0, 7) : '이 PR의 리뷰 없음'}). 올 때까지 기다리고, 오지 않으면 사용자에게 묻는다`,
    !review ? `독립 검토: 최신 커밋의 결과가 PR 본문에 없음. 읽기 전용 서브에이전트에게 커밋과 PR 글을 보이고 Verification에 '독립 검토(${head.slice(0, 7)}): 글 <표식>. 결과'로 적는다`
      : !review.includes(`글 ${textMark(body)}`) && '독립 검토: 검토를 받은 뒤 PR 글이 바뀌었거나 글 표식이 없음. 바뀐 문장의 근거를 검토받고 검토자가 `node tools/pr-review.mjs --text <글 파일>`로 읽은 표식을 적는다',
  ].filter(Boolean);
}

/** 에이전트가 묻지 않고 병합하면 안 되는 PR. 시험 예외는 tools/unseen_changes.py가 받아들이므로 여기서 사람에게 넘긴다. */
export const askUser = ({external, diff}) => [
  external && '외부 기여자의 PR: 사용자가 병합한다',
  diff.split(/^diff --git /m).some(file => /^a\/(web\/src|src\/docanalyzer\/web|tools|editor(?!\/(tests|patches)))\//.test(file) && /^\+.*시험 없음\(\d/m.test(file)) && '새 시험 예외(`시험 없음(…)`)가 있음: 사용자에게 보이고 병합할지 묻는다',
].filter(Boolean);

/** 저장 코드를 고쳤는데 고친 엔진의 저장본을 한/글로 연 기록이 없는 것. diff는 패치 파일 전체를 문맥으로 담은 것이다(-U99999). 원본을 갱신하면 저장 코드가 패치 밖에서 바뀐다. */
export function unopenedSave({body, diff, upstream}) {
  const changed = new Set(upstream ? ['rhwp 원본 갱신'] : []);
  let path = '';
  for (const line of diff.split('\n')) {
    path = line.match(/^[ +-]diff --git a\/(\S+) /)?.[1] ?? path;
    // 바깥 부호(패치가 바뀜) 다음의 안쪽 부호(엔진이 바뀜)까지 있는 줄만 센다. 파일 머리줄과 주석·빈 줄은 뺀다.
    if (/^src\/serializer\/(?!.*tests?\b)/.test(path) && /^[+-][+-](?!\+\+ |-- |\s*(?:\/\/|$))/.test(line)) changed.add(path);
  }
  return changed.size && !/저장본 확인\(요청 [A-Z]+\)[^\S\n]*:[^\S\n]*\S/.test(body)
    ? [`저장 코드(${[...changed].join(', ')})를 고쳤는데 한/글로 연 기록이 없음. 고친 엔진이 쓴 파일을 한/글 2022에서 열고 Verification에 '저장본 확인(요청 <ID>): 결과'로 적는다. 열어 볼 수 없으면 사용자에게 병합할지 묻는다`] : [];
}

/** 패치의 제품 코드를 고쳤는데 수정 전 코드에서 시험·동작이 실패하는지 확인한 기록이 없는 것. 통째로 뺀 패치는 보지 않는다. */
export function untestedPatch({body, commits = '', diff}) {
  const changed = new Set();
  let path = '', deleted = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git a/editor/patches/')) { path = ''; deleted = false; }
    else if (line === '+++ /dev/null') deleted = true;
    if (deleted) continue;
    path = line.match(/^[ +-]diff --git a\/(\S+) /)?.[1] ?? path;
    if (/\.(?:rs|ts|js|mjs|cjs)$/.test(path) && !/(?:^|\/|[_.-])tests?(?:$|\/|[_.-])/.test(path) && /^[+-][+-](?!\+\+ |-- |\s*(?:\/\/|$))/.test(line)) changed.add(path);
  }
  return changed.size && !/(?:수정|고치기|바꾸기) 전/.test(`${body}\n${commits}`)
    ? [`패치(${[...changed].join(', ')})를 고쳤는데 수정 전 확인 기록이 없음. 수정 전 코드에서 시험이 실패하는 것을 확인하고 PR 본문이나 커밋 메시지에 '수정 전 실패: …'(해당 없으면 '수정 전 실패 없음: <까닭>')를 적는다`] : [];
}

/** Scope에 고치지 않는다고만 적고 추적할 곳이 없는 결함. PR #183·#185·#188의 것은 병합 뒤 작업노트에도 이슈에도 없었다. */
// shortcut: 정해 둔 말이 든 줄만 본다(PR 25개의 Scope에서 15줄, 헛짚은 것 0줄), 다른 말로 남긴 결함이 나오면 그 말을 더한다.
export const untrackedDefects = body => (body.match(/^## Scope\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1] ?? '').split('\n')
  .filter(line => /고치지 (?:않는다|않았다|않음|않은 (?!채))|따로 고친다|전부터 있던|마치지 않는다|main`?에서?도|앞에도 (?:같|그랬)/.test(line) && !/이슈 #\d|수정 대상에서 제외/.test(line))
  .map(line => `Scope에 남긴 결함을 추적할 이슈가 없음: 열린 이슈에 적고 그 줄에 '이슈 #번호'를 단다(새 이슈는 사용자에게 묻고 연다). 고칠 것이 아니면 근거와 '수정 대상에서 제외'를 적는다: ${line.trim().slice(0, 80)}`);

// shortcut: 대화마다 뒤 댓글 20개만 본다(지금까지 최대 5개), 남의 댓글이 그만큼 이어지면 닫은 뒤에 온 답을 놓치므로 그때 늘린다.
const FIELDS = `number body isCrossRepository
  commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){pageInfo{hasNextPage} nodes{... on CheckRun{name conclusion detailsUrl} ... on StatusContext{name:context conclusion:state detailsUrl:targetUrl}}}}}}}
  reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved path comments(first:1){nodes{body}} last:comments(last:20){nodes{authorAssociation body}}}}
  reviews(first:100){pageInfo{hasNextPage} nodes{author{__typename login} authorAssociation body submittedAt commit{oid}}}
  comments(first:100){pageInfo{hasNextPage} nodes{author{login} authorAssociation body createdAt}}`;
// shortcut: 마지막으로 바뀐(늦은 지적도 바꾼다) 30개만 본다, 답 없는 지적이 그보다 밀리면 쪽을 넘긴다.
const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){${FIELDS}}
  pullRequests(states:MERGED,first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{${FIELDS}}}}}`;

function read(pr) {
  const {oid, statusCheckRollup} = pr.commits.nodes[0].commit, checks = statusCheckRollup?.contexts;
  return {
    number: pr.number, head: oid, body: pr.body, external: pr.isCrossRepository,
    truncated: [checks, pr.reviewThreads, pr.reviews, pr.comments].some(list => list?.pageInfo.hasNextPage),
    checks: checks?.nodes ?? [],
    threads: pr.reviewThreads.nodes.map(({isResolved, path, comments, last}) => ({isResolved, path, body: comments.nodes[0]?.body ?? '', last: last.nodes.findLast(byOwner)?.body})),
    reviews: pr.reviews.nodes,
    comments: pr.comments.nodes,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [arg, file] = process.argv.slice(2);
  const privateNames = spawnSync('git', ['config', 'docwork.privateNames'], {encoding: 'utf8'}).stdout?.trim() || '';
  if (arg === '--text' && file) {
    const text = readFileSync(file, 'utf8'), leaks = privateLeaks(text, privateNames);
    if (leaks.length) { console.error(`PR 글에 비공개 경로나 이름이 있음: ${leaks.join(', ')}`); process.exit(1); }
    const untracked = untrackedDefects(text);
    if (untracked.length) { console.error(untracked.join('\n')); process.exit(1); }
    console.log(textMark(text)); process.exit();
  }
  if (!/^\d+$/.test(arg ?? '')) {
    console.error(arg?.startsWith('-')
      ? `알 수 없는 옵션 ${arg}: 이 체크아웃이 origin/main보다 뒤처졌을 수 있다\n사용법: node tools/pr-review.mjs <PR 번호> | --text <PR 글 파일>`
      : '사용법: node tools/pr-review.mjs <PR 번호> | --text <PR 글 파일>');
    process.exit(2);
  }
  const output = (command, ...args) => {
    const result = spawnSync(command, args, {encoding: 'utf8', maxBuffer: 1 << 28});
    if (result.status !== 0) { console.error(result.stderr || String(result.error)); process.exit(2); }
    return result.stdout;
  };
  const gh = (...args) => output('gh', ...args);
  const {pullRequest, pullRequests} = JSON.parse(gh('api', 'graphql', '-f', 'query=' + QUERY, '-F', 'owner={owner}', '-F', 'name={repo}', '-F', 'number=' + arg)).data.repository;
  const pr = read(pullRequest), leaks = privateLeaks([pr.body, ...pr.comments.filter(byOwner).map(c => c.body)].join('\n'), privateNames);
  const diff = gh('pr', 'diff', arg);
  let patches = '', commits = '';
  if (diff.includes('diff --git a/editor/patches/')) {
    output('git', 'fetch', '-q', 'origin', 'main', `refs/pull/${arg}/head`);
    patches = output('git', 'diff', '--no-color', '--no-ext-diff', '-U99999', `origin/main...${pr.head}`, '--', 'editor/patches');
    commits = output('git', 'log', '--format=%B', `origin/main..${pr.head}`);
  }
  const items = [...openItems(pr), ...missingReviews(pr), ...askUser({...pr, diff}), ...unopenedSave({...pr, diff: patches, upstream: /^\+\s*"rhwpCommit"/m.test(diff)}), ...untestedPatch({...pr, commits, diff: patches}), ...untrackedDefects(pr.body), ...(leaks.length ? [`PR 글·댓글에 비공개 경로나 이름이 있음: ${leaks.join(', ')}`] : [])];
  const late = lateItems(pullRequests.nodes.map(read).filter(({number}) => number !== pr.number));
  // 한도 소진은 여기서 풀 수 없어 실패로 세지 않고, 병합할 사람이 알도록 함께 적는다.
  console.log([...(items.length ? items : ['CI 통과, 남은 지적 없음']), codexNote(pr),
    late.length && `\n병합된 PR에 답 없는 지적 ${late.length}건(이 PR의 병합은 막지 않는다. 고치거나 까닭을 그 PR에 답한다):`, ...late].filter(Boolean).join('\n'));
  process.exitCode = items.length ? 1 : 0;
}
