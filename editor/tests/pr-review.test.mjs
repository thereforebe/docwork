import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {askUser, codexNote, lateItems, missingReviews, openItems, privateLeaks, textMark, unopenedSave, untestedPatch, untrackedDefects} from '../../tools/pr-review.mjs';

const finding = title => `**<sub><sub>![P2 Badge](https://img.shields.io/badge/P2-yellow?style=flat)</sub></sub>  ${title}**\n\n설명`;
const passed = {checks: [{name: 'test', conclusion: 'SUCCESS'}], threads: [], reviews: [], comments: []};

test('CI가 통과해도 남은 지적이 있으면 끝난 것이 아니다', () => {
  assert.deepEqual(openItems(passed), []);
  // PR #14: 해결하지 않은 대화를 두고 CI 통과만 알렸다
  assert.deepEqual(openItems({...passed, threads: [{isResolved: false, path: 'apps/macos/main.js', body: finding('Include HML')}]}), ['대화 apps/macos/main.js: Include HML']);
  assert.deepEqual(openItems({...passed, threads: [{isResolved: true, path: 'a', body: finding('x')}]}), []);
});

test('해결로 닫은 뒤에 리뷰어가 남은 것을 적으면 끝난 것이 아니다', () => {
  // PR #84: 답하면서 닫은 대화에 '부분 해결'이 달렸는데 '남은 지적 없음'으로 알렸다
  const thread = last => ({...passed, threads: [{isResolved: true, path: 'a', body: finding('x'), last: `[Claude Duet 자동 리뷰]\n\n${last}`}]});
  assert.deepEqual(openItems(thread('f340448로 **부분 해결**입니다.\n\n남는 경우')), ['대화 a(닫은 뒤에 온 답): f340448로 **부분 해결**입니다.']);
  assert.deepEqual(openItems(thread('**해결 확인** 고침')), []);
  // PR #102: 다 고친 대화를 문장으로 확인했는데 남은 지적으로 셌다
  assert.deepEqual(openItems(thread('ced79db에서 해결된 것을 확인했습니다. 설명')), []);
  assert.deepEqual(openItems(thread('#116의 faee1f0에서 해결된 것을 확인했습니다. 설명')), []); // 다른 PR에서 고침(#103)
  assert.equal(openItems(thread('일부는 해결된 것을 확인했습니다. 남는 경우')).length, 1);
});

test('리뷰 본문에만 적힌 지적은 제목을 적은 댓글로 답해야 끝난다', () => {
  // PR #18: 대화가 없어 GitHub ruleset이 막지 못한 지적
  const reviews = [{submittedAt: '2026-12-11T07:40:11Z', body: `### Codex Review\n${finding('First')}\n---\n${finding('Second')}`}];
  const at = (createdAt, body, authorAssociation = 'OWNER') => ({createdAt, body, authorAssociation});
  assert.deepEqual(openItems({...passed, reviews}), ['리뷰 본문: First', '리뷰 본문: Second']);
  assert.deepEqual(openItems({...passed, reviews, comments: [at('2026-12-11T07:50:00Z', 'First: 고침'), at('2026-12-11T07:00:00Z', 'Second')]}), ['리뷰 본문: Second']);
  // 공개 저장소라 누구나 댓글을 단다
  assert.deepEqual(openItems({...passed, reviews, comments: [at('2026-12-11T07:50:00Z', 'First, Second', 'NONE')]}), ['리뷰 본문: First', '리뷰 본문: Second']);
});

const duet = (oid, body) => ({authorAssociation: 'OWNER', submittedAt: '2026-12-22T04:13:33Z', commit: {oid}, body: `[Claude Duet 자동 리뷰]\n\n${body}`});
const antigravity = (oid, body) => ({authorAssociation: 'OWNER', submittedAt: '2026-12-29T01:30:00Z', commit: {oid}, body: `[Antigravity 자동 리뷰]\n\n${body}`});

test('Antigravity 자동 리뷰도 닫힌 대화 답글·본문 재리뷰·최신 커밋 검토 판정에 포함한다', () => {
  const thread = last => ({...passed, threads: [{isResolved: true, path: 'a', body: finding('x'), last: `[Antigravity 자동 리뷰]\n\n${last}`}]});
  assert.deepEqual(openItems(thread('f340448로 **부분 해결**입니다.\n\n남는 경우')), ['대화 a(닫은 뒤에 온 답): f340448로 **부분 해결**입니다.']);
  assert.deepEqual(openItems(thread('282a378에서 해결된 것을 확인했습니다. 설명')), []);
  const first = antigravity('a', '**[중간] First**\n설명\n\n**[낮음] Second**\n설명');
  const again = antigravity('b', '**해결 확인 — [중간] First**: 설명\n\n**남음 — [낮음] Second**: 설명');
  assert.deepEqual(openItems({...passed, reviews: [first, again]}), ['리뷰 본문: Second']);
  const [head, body] = ['9526428aaaa', `- 독립 검토(9526428): 글 ${textMark('')}. 지적 없음`];
  assert.deepEqual(missingReviews({head, body, reviews: [antigravity(head, '지적 사항 없음.')]}), []);
});

test('claude-review.yml이 봇 계정으로 단 리뷰도 자동 리뷰로 세고, 남이 흉내 낸 것은 세지 않는다', () => {
  const claude = (oid, body, author = {__typename: 'Bot', login: 'github-actions'}) => ({author, authorAssociation: 'NONE', submittedAt: '2027-01-01T00:00:00Z', commit: {oid}, body: `[Claude 자동 리뷰]\n${body}`});
  const [head, body] = ['9526428aaaa', `- 독립 검토(9526428): 글 ${textMark('')}. 지적 없음`];
  assert.deepEqual(missingReviews({head, body, reviews: [claude(head, '지적 사항 없음.')]}), []);
  for (const author of [{__typename: 'User', login: 'github-actions'}, {__typename: 'Bot', login: 'other-app'}, null]) assert.match(missingReviews({head, body, reviews: [claude(head, '지적 사항 없음.', author)]})[0], /^자동 리뷰\(Claude·.*이 PR의 리뷰 없음/);
  const first = claude('a', '**[중간] First**\n설명\n\n**[낮음] Second**\n설명');
  assert.deepEqual(openItems({...passed, reviews: [first, claude('b', '**해결 확인 — [중간] First**: 근거\n\n**남음 — [낮음] Second**: 근거')]}), ['리뷰 본문: Second']);
  assert.deepEqual(openItems({...passed, reviews: [first, duet('b', '**해결 확인 — [중간] First**: 근거\n\n**해결 확인 — [낮음] Second**: 근거')]}), ['리뷰 본문: First', '리뷰 본문: Second'], '다른 리뷰어의 확인은 세지 않는다');
  assert.deepEqual(openItems({...passed, reviews: [claude('a', '**[낮음] First**\n`i < n`이면 틀린다.\n\n**[높음] Second**\n`a -> b`가 깨진다.')]}), ['리뷰 본문: First', '리뷰 본문: Second'], '설명의 부등호 사이에 든 지적');
});

test('claude-review.yml은 정한 첫 줄부터 게시하고, 그 줄이 없으면 올리지 않는다', {skip: process.platform === 'win32'}, () => {
  const yml = readFileSync(new URL('../../.github/workflows/claude-review.yml', import.meta.url), 'utf8');
  const script = yml.match(/- name: Post the review\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n)+)/)[1].replaceAll(/^ {10}/gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'claude-review-'));
  try {
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\nfor a; do case "$a" in body=@*) cat "\${a#body=@}" > '${dir}/posted';; esac; done\n`, {mode: 0o755});
    const post = text => { writeFileSync(join(dir, 'review.md'), text); return spawnSync('bash', ['-e', '-c', script], {encoding: 'utf8', env: {...process.env, PATH: dir + delimiter + process.env.PATH, RUNNER_TEMP: dir}}); };
    const review = '[Claude 자동 리뷰]\n지적 사항 없음.\n';
    assert.equal(post('이제 리뷰 본문을 정리합니다.\n\n' + review).status, 0);
    assert.equal(readFileSync(join(dir, 'posted'), 'utf8'), review);
    rmSync(join(dir, 'posted'));
    const failed = post('Usage limit reached\n');
    assert.equal(failed.status, 1); assert.match(failed.stdout, /Usage limit/);
    assert.throws(() => readFileSync(join(dir, 'posted')), '오류 문구는 게시하지 않는다');
  } finally { rmSync(dir, {recursive: true}); }
});

test('PR 글·댓글의 홈 경로와 비공개 이름은 privateLeaks가 잡는다', () => {
  const macHome = '/' + 'Users/alice', winHome = 'C:\\' + 'Users\\alice';
  const ciMac = '/' + 'Users/runner/work/docwork', ciWin = 'C:\\' + 'Users\\runneradmin\\work';
  assert.deepEqual(privateLeaks(`일반 설명과 web/src/main.ts ${ciMac} ${ciWin}`, 'secret-repo'), []);
  assert.match(privateLeaks(`로그 ${macHome}/docwork/out.log`, '')[0], new RegExp(macHome));
  assert.equal(privateLeaks(`경로 ${winHome}\\docwork`, '')[0], winHome);
  assert.match(privateLeaks('참고 secret-repo 문서', 'secret-repo|other-private')[0], /secret-repo/);
});

test('알 수 없는 옵션과 비공개 경로가 든 --text는 gh를 부르기 전에 실패한다', () => {
  const script = fileURLToPath(new URL('../../tools/pr-review.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'pr-review-cli-'));
  try {
    const unknown = spawnSync(process.execPath, [script, '--bogus'], {encoding: 'utf8'});
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /origin\/main/);
    const clean = join(dir, 'clean.md'), leaky = join(dir, 'leaky.md');
    writeFileSync(clean, '## Why\n\n설명\n');
    writeFileSync(leaky, `## Verification\n\n${'/' + 'Users/alice'}/docwork/output/a.log\n`);
    const ok = spawnSync(process.execPath, [script, '--text', clean], {encoding: 'utf8'});
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout.trim(), /^[0-9a-f]{6}$/);
    const bad = spawnSync(process.execPath, [script, '--text', leaky], {encoding: 'utf8'});
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /비공개/);
    writeFileSync(leaky, '## Scope\n\n- 표 겹침은 고치지 않았다.\n');
    const left = spawnSync(process.execPath, [script, '--text', leaky], {encoding: 'utf8'});
    assert.equal(left.status, 1); // 표식이 나오면 이슈 없이 검토를 받고, 이슈 번호를 단 뒤 검토를 다시 받게 된다
    assert.match(left.stderr, /이슈 #번호/); assert.equal(left.stdout, '');
  } finally { rmSync(dir, {recursive: true}); }
});

test('Claude Duet이 본문에 적은 지적은 마지막 리뷰의 것을 센다', () => {
  // PR #79: 재리뷰 본문에 지적 2건이 남았는데 '남은 지적 없음'으로 알렸다
  const first = duet('a', '**[Medium] First**\n설명\n\n**[Low] Second**\n설명');
  const again = duet('b', '**해결 확인 — [Medium] First**: 설명\n\n**남음 — [Low] Second**: 설명\n\n**[Low] Third**\n설명');
  assert.deepEqual(openItems({...passed, reviews: [first]}), ['리뷰 본문: First', '리뷰 본문: Second']);
  assert.deepEqual(openItems({...passed, reviews: [first, again]}), ['리뷰 본문: Second', '리뷰 본문: Third']);
  // PR #88: 등급만 굵게 적은 재리뷰의 본문 지적을 세지 못했다. 제목이 없으므로 앞 40자를 제목으로 본다.
  const plain = duet('c', '재리뷰: 앞서 단 중간 지적 해결. 새 지적 1건(낮음).\n\n- **해결:** 설명\n- **낮음:** PR 제목이 첫 커밋 기준');
  assert.deepEqual(openItems({...passed, reviews: [plain]}), ['리뷰 본문: PR 제목이 첫 커밋 기준']);
  // PR #134: 플러그인마다 리뷰를 따로 올려 앞 리뷰의 본문 지적이 빠졌고, 그 꼴도 읽지 못했다. PR #131은 목록으로 적었다
  const outside = duet('d', '중간 1건(인라인 3, 아래 1).\n\n**인라인 밖: 낮음, 복구본 경로에서 글이 사라집니다.** (전부터)\n- 설명');
  const list = duet('d', '**앞선 지적 확인**\n- 중간(자동 저장): 해결.\n\n**새 지적(인라인 밖)**\n- 낮음, 시험: 조건을 지키는 시험이 없습니다.');
  assert.deepEqual(openItems({...passed, reviews: [outside, list, duet('d', '지적 사항 없음.')]}), ['리뷰 본문: 복구본 경로에서 글이 사라집니다.', '리뷰 본문: 조건을 지키는 시험이 없습니다.']);
  assert.deepEqual(openItems({...passed, reviews: [duet('e', '### 인라인 밖 1건\n> 처음 보는 꼴')]}), ['리뷰 본문: 인라인 밖 1건']);
});

test('Claude Duet의 최신 커밋 검토나 독립 검토가 없으면 끝난 것이 아니다', () => {
  const [head, old, body] = ['9526428aaaa', '40db7a9bbbb', `- 독립 검토(9526428): 글 ${textMark('')}. 지적 없음`];
  assert.match(missingReviews({head, body, reviews: [duet(old, '')]})[0], /9526428 검토 전.*40db7a9/);
  assert.deepEqual(missingReviews({head, body, reviews: [duet(old, ''), duet(head, '')]}), []);
  assert.deepEqual(missingReviews({head, body, reviews: [duet(head, ''), duet(old, '')]}), [], '옛 커밋의 리뷰가 늦게 와도 최신 커밋의 리뷰 한 번이면 된다');
  // PR #135: Duet이 한 번도 보지 않은 PR에는 아무 말도 하지 않아, 리뷰가 오기 15분 전에 병합했다
  assert.match(missingReviews({head, body, reviews: [{body: '### Codex Review', commit: {oid: head}}]})[0], /이 PR의 리뷰 없음/);
  for (const text of ['독립 검토는 아직 받지 않음', '독립 검토(40db7a9): 지적 없음']) assert.match(missingReviews({head, body: text, reviews: [duet(head, '')]})[0], /독립 검토\(9526428\)/);
});

test('검토를 받은 뒤 PR 글을 고치면 끝난 것이 아니다', () => {
  // PR #138: 검토를 맡긴 뒤 시험 문서 하나만 보고 '우리 편집기로 고쳐 저장한 HWPX에는 줄 정보가 없다'를 Scope 초안에 더했다. 표본 94개를 재니 92개에 남았다
  const text = '## Scope\n\n- 공개 표본 3,339번 가운데 156번\n', body = (scope, mark = textMark(text)) => `${scope}\n- 독립 검토(9526428): 글 ${mark}. 승인\n`;
  const left = body => missingReviews({head: '9526428aaaa', body, reviews: [duet('9526428aaaa', '')]});
  assert.deepEqual(left(body(text)), []);
  assert.deepEqual(left(body(text).replaceAll('\n', '\r\n')), []); // GitHub 화면에서 고친 글
  assert.equal(textMark('## A\n\n본문\n'), textMark('## A\n본문\n'));
  assert.deepEqual(left(`${text}\n\n- 독립 검토(9526428): 글 ${textMark(text)}. 승인\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n`), []);
  assert.match(left(`${text}\n- 독립 검토(9526428): 글 ${textMark(text)}. 승인\n🤖 Generated with [Claude Code](https://claude.com/claude-code) 추가\n`)[0], /PR 글이 바뀌었거나/);
  assert.match(left(`${text}\n- 독립 검토(9526428): 글 ${textMark(text)}. 승인\n🤖 Generated with [Claude Code](https://claude.com/claude-code — 추가)\n`)[0], /PR 글이 바뀌었거나/);
  assert.match(left(body(text + '- 우리 편집기로 고쳐 저장한 HWPX에는 줄 정보가 없다\n'))[0], /PR 글이 바뀌었거나/);
  assert.match(left(`${text}\n- 독립 검토(9526428): 승인`)[0], /글 표식이 없음/);
});

test('Scope에 남긴 결함에는 추적할 이슈나 고치지 않는 근거가 있어야 한다', () => {
  // PR #183: 이 결함은 병합 뒤 어디에도 남지 않았다. PR #186의 것은 사용자가 고치라고 해서야 고쳤다
  const left = '- 날짜·파일 경로 코드의 글자를 지우고 되돌리면 그 글자가 코드 밖에 놓이는 결함은 `main`에도 있어 고치지 않았다.';
  const scope = (...lines) => untrackedDefects(`## Why\n\n전부터 있던 결함\n\n## Scope\n\n${lines.join('\n')}\n\n## Verification\n\n- 따로 고친다\n`);
  assert.match(scope(left)[0], /이슈 #번호.*날짜·파일 경로/);
  assert.equal(scope(left, '- 한 문단에 표 둘이 걸린 저장본은 고치지 않는다(#186).', '- 고치지 않은 겹침: 표 둘', '- 겹침 허용 표는 이 PR에서 마치지 않는다.',
    '- 표식 자리는 PUA 글자 폭으로 잰다. main에서도 같아 회귀는 아니다.', '- 이 PR 밖(`main`에도 있음): 원본 블록을 둔다.', '- 글줄 수가 다르다. 이 변경 앞에도 그랬다.').length, 7, 'PR 번호는 이슈가 아니다');
  assert.deepEqual(scope(left + ' 이슈 #110', '- 임시 폴더는 쌓이지 않아 고치지 않았다(수정 대상에서 제외).', '- 암호를 풀고 고치지 않은 채 저장한 문서'), []);
  assert.equal(untrackedDefects(`## Scope\n${left}`).length, 1, 'Scope가 마지막 절');
  assert.deepEqual(untrackedDefects('글'), []);
});

test('외부 기여자의 PR과 새 시험 예외는 사용자에게 넘긴다', () => {
  const diff = (file, line) => `diff --git a/${file} b/${file}\n@@ -1 +1 @@\n${line}\n`, exempt = '// 시험 없음(2027-01-31까지): 브라우저만 봄';
  assert.deepEqual(askUser({external: false, diff: diff('web/src/a.ts', '+x') + diff('editor/tests/a.mjs', '+' + exempt) + diff('web/src/b.ts', '-' + exempt)}), []);
  assert.match(askUser({external: false, diff: diff('README.md', '+x') + diff('web/src/a.ts', '+' + exempt)})[0], /새 시험 예외/);
  assert.match(askUser({external: false, diff: diff('src/docanalyzer/web/app.py', '+# 시험 없음(2027-01-31까지): 까닭')})[0], /새 시험 예외/);
  assert.match(askUser({external: false, diff: diff('tools/a.mjs', '+' + exempt)})[0], /새 시험 예외/);
  assert.match(askUser({external: true, diff: ''})[0], /외부 기여자/);
});

// 패치 파일의 diff다. 앞 글자 하나는 패치가 바뀐 것, 그다음 글자는 패치가 엔진을 바꾸는 것이다.
const enginePatch = (path, ...rows) => ['diff --git a/editor/patches/wasm/x.patch b/editor/patches/wasm/x.patch', '--- a/editor/patches/wasm/x.patch', '+++ b/editor/patches/wasm/x.patch', '@@ -1,9 +1,9 @@',
  ` diff --git a/${path} b/${path}`, '-index 111..222', '+index 111..333', ` --- a/${path}`, ` +++ b/${path}`, '-@@ -1 +1 @@', '+@@ -2 +2 @@', ...rows, ''].join('\n');
const writer = 'src/serializer/cfb_writer.rs';

test('저장 코드를 고친 PR은 한/글로 저장본을 연 기록이 있어야 끝난다', () => {
  // 패치에서 저장 코드를 바꾼 PR 넷 가운데 셋(#134·#167·#179)이 '한/글로 열어 보지 않았다'고 적은 채 병합됐다. #179 뒤에야 한글 2024 암호 문서를 암호를 건 채 저장한 파일이 열리지 않는 것이 드러났다
  const changed = enginePatch(writer, '-+    old();', '++    new();');
  const left = (body, diff = changed) => unopenedSave({body, diff});
  assert.match(left('- 돌리지 않은 것: 고친 엔진이 쓴 파일의 한/글 열기.')[0], /src\/serializer\/cfb_writer\.rs.*저장본 확인\(요청/);
  assert.deepEqual(left('- 저장본 확인(요청 AZ): 파일 4개가 대화상자 없이 64쪽으로 열림'), []);
  assert.equal(left('- 저장본 확인(요청 AZ): ').length, 1);
  assert.match(unopenedSave({body: '', diff: '', upstream: true})[0], /원본 갱신/);
  for (const same of [enginePatch(writer), enginePatch(writer, '++    // 주석만'), enginePatch('src/serializer/cfb_writer/tests.rs', '++    new();'), enginePatch('src/layout.rs', '++    new();')]) assert.deepEqual(left('', same), []);
});

test('패치의 제품 코드를 고친 PR은 본문이나 커밋에 수정 전 확인이 있어야 끝난다', () => {
  // PR #134·#135·#137·#138·#183: 패치의 제품 코드를 고치면서 수정 전 코드에서 시험이 실패하는지 적지 않은 채 올렸다
  const studioPatch = (path, ...rows) => enginePatch(path, ...rows).replaceAll('wasm/x.patch', 'studio/x.patch');
  const changed = studioPatch('rhwp-studio/src/engine/command.ts', '-+  old();', '++  new();');
  assert.match(untestedPatch({body: '## Verification\n- 시험 통과', commits: 'fix(editor): 고침', diff: changed})[0], /command\.ts.*수정 전/);
  assert.deepEqual(untestedPatch({body: '- 수정 전 실패: 표시가 남음', commits: '', diff: changed}), []);
  assert.deepEqual(untestedPatch({body: '', commits: '고치기 전 코드에서 실패했다', diff: changed}), []);
  assert.deepEqual(untestedPatch({body: '바꾸기 전에는 돌지 않음', commits: '', diff: changed}), []);
  const deleted = 'diff --git a/editor/patches/wasm/old.patch b/editor/patches/wasm/old.patch\ndeleted file mode 100644\n--- a/editor/patches/wasm/old.patch\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-diff --git a/src/a.rs b/src/a.rs\n-+    old();\n';
  for (const exempt of [deleted, studioPatch('rhwp-studio/src/a.ts', '++  // 주석만'), enginePatch('src/a/tests.rs', '++    t();'),
    enginePatch('src/a/test_foo.rs', '++    t();'), studioPatch('rhwp-studio/tests/a.test.ts', '++  t();'),
    studioPatch('rhwp-studio/tests/support/find-wasm-modes/a.mjs', '++  t();'), enginePatch('Cargo.toml', '++name = "x"')]) assert.deepEqual(untestedPatch({body: '', commits: '', diff: exempt}), []);
});

test('병합한 뒤에 달린 지적도 답할 때까지 알린다', () => {
  // PR #52: 병합 6시간 뒤에 온 대화 4건을 아무도 보지 않았다.
  const merged = {number: 52, checks: [], reviews: [], comments: [], threads: [{isResolved: false, path: 'mcp/Dockerfile', body: '**[낮음] 하는 일이 없음**'}]};
  const answered = {number: 53, checks: [], threads: [{isResolved: true, path: 'a', body: finding('x')}], reviews: [], comments: []};
  assert.deepEqual(lateItems([merged, answered]), ['PR #52 대화 mcp/Dockerfile: 하는 일이 없음']);
  // PR #66: 병합 이튿날 본문에만 온 지적
  assert.deepEqual(lateItems([{...answered, number: 66, reviews: [duet('a', '**[Medium] First**')]}]), ['PR #66 리뷰 본문: First']);
});

test('다 읽지 못한 목록이 있으면 끝났다고 하지 않는다', () => {
  assert.match(openItems({...passed, truncated: true})[0], /100개를 넘어/);
});

test('CI가 없거나 끝나지 않았거나 실패하면 알린다', () => {
  assert.deepEqual(openItems({...passed, checks: []}), ['CI: 아직 시작하지 않음']);
  assert.deepEqual(openItems({...passed, checks: [{name: 'test', conclusion: null}, {name: 'app', conclusion: 'FAILURE'}]}), ['CI test: 진행 중', 'CI app: FAILURE']);
});

test('Codex가 최신 커밋을 검토하지 못했으면 지적 없음과 구분해 알린다', () => {
  const head = '42d7e3a8ec64a7dff7b7513a3a8e7aa1da4d3dd2';
  const state = (commit_sha, status, login = 'chatgpt-codex-connector') => ({author: {login}, body:
    `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${JSON.stringify({code_review: {commit_sha, has_any_findings: false, status}, security_review: {commit_sha: null, status: null}})} -->\n요약`});
  assert.equal(codexNote({head, comments: [state(head, 'completed')]}), '');
  // PR #28: 사용 한도가 소진돼 검토가 실패했는데 '남은 지적 없음'만 알렸다
  assert.match(codexNote({head, comments: [state(head, 'failed')]}), /42d7e3a 검토가 끝나지 않음.*failed/);
  // PR #25: 앞 커밋만 검토한 채 병합했다
  assert.match(codexNote({head, comments: [state('a6f42659ee49ccbcdb238e8a316fe3143aa401a7', 'completed')]}), /마지막 기록: a6f4265 completed/);
  assert.match(codexNote({head, comments: []}), /기록 없음/);
  assert.match(codexNote({head, comments: [state(head, 'completed', 'someone')]}), /기록 없음/);
  assert.match(codexNote({head, comments: [{author: {login: 'chatgpt-codex-connector'}, body: '<!-- codex-review-state:v1 {깨짐 -->'}]}), /기록 없음/);
});

test('실패한 CI는 로그 링크를 함께 알린다', () => {
  const url = 'https://github.com/o/r/actions/runs/1/job/2';
  assert.deepEqual(openItems({...passed, checks: [{name: 'app', conclusion: 'FAILURE', detailsUrl: url}]}), [`CI app: FAILURE ${url}`]);
});

test('남은 것이 하나라도 있으면 1로, 모두 끝났으면 0으로 끝난다', {skip: process.platform === 'win32'}, () => {
  // 에이전트가 이 종료 코드를 보고 묻지 않고 병합한다
  const dir = mkdtempSync(join(tmpdir(), 'pr-review-')), list = (...nodes) => ({pageInfo: {hasNextPage: false}, nodes});
  const review = {authorAssociation: 'OWNER', submittedAt: '2026-12-22T04:13:33Z', commit: {oid: 'abcdefg1'}, body: '[Claude Duet 자동 리뷰]\n\n지적 사항 없음.'};
  const pr = (conclusion = 'SUCCESS') => ({number: 1, body: `독립 검토(abcdefg): 글 ${textMark('')}. 지적 없음`, isCrossRepository: false, reviewThreads: list(), reviews: list(review), comments: list(),
    commits: {nodes: [{commit: {oid: 'abcdefg1', statusCheckRollup: {contexts: list({name: 'test', conclusion})}}}]}});
  const late = {...pr(), number: 2, reviewThreads: list({isResolved: false, path: 'a', comments: {nodes: [{body: '**[낮음] 늦은 지적**'}]}, last: {nodes: []}})};
  const run = (pullRequest, diff = '') => {
    writeFileSync(join(dir, 'graph'), JSON.stringify({data: {repository: {pullRequest, pullRequests: {nodes: [late]}}}}));
    writeFileSync(join(dir, 'diff'), diff);
    return spawnSync(process.execPath, [fileURLToPath(new URL('../../tools/pr-review.mjs', import.meta.url)), '1'], {encoding: 'utf8', env: {...process.env, PATH: dir + delimiter + process.env.PATH}});
  };
  try {
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ "$1" = api ] && echo "$@" > '${dir}/query' && exec cat '${dir}/graph'\nexec cat '${dir}/diff'\n`, {mode: 0o755});
    writeFileSync(join(dir, 'git'), `#!/bin/sh\ncase "$*" in diff*-U99999*--\\ editor/patches) exec cat '${dir}/patches';; log*--format=%B*) exec cat '${dir}/commits';; esac\nexit 0\n`, {mode: 0o755});
    writeFileSync(join(dir, 'patches'), enginePatch(writer, '++    new();'));
    writeFileSync(join(dir, 'commits'), 'fix: 암호 꼬리\n\n수정 전 실패: 꼬리 없음\n');
    const done = run(pr());
    assert.equal(done.status, 0, done.stdout + done.stderr);
    const studioDiff = 'diff --git a/editor/patches/studio/x.patch b/editor/patches/studio/x.patch\n';
    writeFileSync(join(dir, 'patches'), enginePatch('rhwp-studio/src/a.ts', '++  new();').replaceAll('wasm/x.patch', 'studio/x.patch'));
    assert.equal(run(pr(), studioDiff).status, 0, '커밋 메시지에만 수정 전 실패를 적어도 통과한다');
    writeFileSync(join(dir, 'patches'), enginePatch(writer, '++    new();'));
    assert.match(readFileSync(join(dir, 'query'), 'utf8'), /last:comments[^}]*authorAssociation/); // 빠지면 닫은 뒤에 온 답을 놓치고 0으로 끝난다
    assert.match(readFileSync(join(dir, 'query'), 'utf8'), / reviews\([^)]*\)\{pageInfo\{hasNextPage\} nodes\{author\{__typename login\}/); // 빠지면 봇이 단 자동 리뷰를 세지 못한다
    assert.match(done.stdout, /남은 지적 없음[^]*PR #2 대화 a: 늦은 지적/); // 다른 PR의 지적은 알리기만 한다
    for (const [name, change, diff] of [['CI', pr('FAILURE')], ['독립 검토', {...pr(), body: ''}], ['Claude Duet', {...pr(), reviews: list()}], ['Claude Duet', {...pr(), reviews: list({...review, authorAssociation: 'NONE'})}],
      ['닫은 뒤에 온 답', {...pr(), reviewThreads: list({isResolved: true, path: 'a', comments: {nodes: [{body: '지적'}]}, last: {nodes: [{authorAssociation: 'OWNER', body: '[Claude Duet 자동 리뷰]\n\n부분 해결'}, {authorAssociation: 'NONE', body: '남의 댓글'}]}})}], ['외부 기여자', {...pr(), isCrossRepository: true}], ['추적할 이슈가 없음', {...pr(), body: '## Scope\n\n- 표 겹침은 고치지 않았다.\n'}],
      ['비공개', {...pr(), comments: list({authorAssociation: 'OWNER', createdAt: '2026-12-22T05:00:00Z', body: `${'/' + 'Users/alice'}/docwork/x.log`})}],
      ['저장본 확인', pr(), 'diff --git a/editor/patches/wasm/x.patch b/editor/patches/wasm/x.patch\n'],
      ['저장본 확인', pr(), 'diff --git a/editor/upstream.lock.json b/editor/upstream.lock.json\n+  "rhwpCommit": "abc",\n'],
      ['새 시험 예외', pr(), 'diff --git a/web/src/a.ts b/web/src/a.ts\n+// 시험 없음(2027-01-31까지): 까닭\n']]) {
      const result = run(change, diff);
      assert.equal(result.status, 1, name); assert.match(result.stdout, new RegExp(name));
    }
    writeFileSync(join(dir, 'patches'), enginePatch('rhwp-studio/src/a.ts', '++  new();').replaceAll('wasm/x.patch', 'studio/x.patch'));
    writeFileSync(join(dir, 'commits'), 'fix(editor): 줄 나눔\n');
    const noPreFail = run(pr(), 'diff --git a/editor/patches/studio/x.patch b/editor/patches/studio/x.patch\n');
    assert.equal(noPreFail.status, 1); assert.match(noPreFail.stdout, /수정 전/);
  } finally { rmSync(dir, {recursive: true}); }
});
