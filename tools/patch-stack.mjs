#!/usr/bin/env node
// 패치를 고치는 한 가지 길: 패치마다 커밋 하나인 원본 트리로 펼치고, 커밋을 고친 뒤 패치 파일로 되돌린다.
//   node tools/patch-stack.mjs checkout <새 폴더>   고정 원본 위에 lock 순서대로 커밋한다(커밋 제목 = lock의 패치 이름)
//   (폴더에서 고치고, 한 패치에 넣을 파일만 git add 한다)
//   node tools/patch-stack.mjs fold <폴더> <패치>   스테이징한 변경을 그 패치의 커밋에 합친다. 작업 트리의 파일은 건드리지 않는다
//   node tools/patch-stack.mjs export <폴더>        내용이 바뀐 패치 파일만 다시 쓰고, 다시 적용한 트리가 폴더와 같은지 본다
import {existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {isolatedGit} from '../editor/git-env.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));

function git(cwd, args, {env, input} = {}) {
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.fileMode=true', '-c', 'core.abbrev=8', ...args],
    {cwd, input, env: {...isolatedGit, ...env}, maxBuffer: 1 << 30});
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} 실패: ${result.stderr || result.error}`);
  return result.stdout;
}
const text = (...args) => git(...args).toString().trim();
// 펼친 폴더의 주인. git config는 worktree끼리 함께 쓰므로 폴더마다 있는 git 폴더에 적는다.
const ownerFile = tree => join(text(tree, ['rev-parse', '--absolute-git-dir']), 'docwork-repo');
// 펼치거나 내보낼 때 저장소의 패치 파일 해시. 그 뒤 바뀐 패치(병합된 PR 등)를 이 폴더가 옛 내용으로 되돌려 쓰지 않게 한다.
const recordFile = tree => join(text(tree, ['rev-parse', '--absolute-git-dir']), 'docwork-patches.json');
const hashes = (patches, names) => Object.fromEntries(names.map(name => [name, existsSync(join(patches, name)) ? createHash('sha256').update(readFileSync(join(patches, name))).digest('hex') : null]));
// head는 그때의 커밋: 막힌 폴더에서 고친 것을 git diff로 꺼내 새 폴더로 옮길 때 쓴다.
const recordPatches = (tree, patches, names) => writeFileSync(recordFile(tree), JSON.stringify({head: text(tree, ['rev-parse', 'HEAD']), patches: hashes(patches, names)}, null, 1));

/** base 위에 패치를 순서대로 커밋하고 마지막 커밋을 돌려준다. 작업 트리는 건드리지 않는다. */
export function commitStack(tree, base, patches, names) {
  const dir = mkdtempSync(join(tmpdir(), 'patch-stack-'));
  const env = {GIT_INDEX_FILE: join(dir, 'index')};
  for (const who of ['AUTHOR', 'COMMITTER']) Object.assign(env, {[`GIT_${who}_NAME`]: 'patch-stack', [`GIT_${who}_EMAIL`]: 'patch-stack@example.invalid'});
  try {
    git(tree, ['read-tree', base], {env});
    let parent = base;
    for (const name of names) {
      git(tree, ['apply', '--cached', join(patches, name)], {env});
      parent = text(tree, ['commit-tree', text(tree, ['write-tree', '--missing-ok'], {env}), '-p', parent, '-m', name], {env});
    }
    return parent;
  } finally { rmSync(dir, {recursive: true}); }
}

/** before의 pub 함수 가운데 after에서 달라진 것의 이름. */
function changedFunctions(tree, before, after) {
  const names = new Set(); let functions;
  for (const row of text(tree, ['diff', '-U0', '--no-renames', '--diff-filter=MD', '-I', '^[[:space:]]*//', before, after, '--', 'src/*.rs']).split('\n')) {
    if (row.startsWith('--- a/')) {
      const lines = git(tree, ['show', `${before}:${row.slice(6)}`]).toString().split('\n');
      functions = lines.flatMap((line, start) => {
        const [, indent, name] = /^(\s*)pub(?:\([^)]*\))? (?:const |async |unsafe )*fn (\w+)/.exec(line) ?? [];
        return name ? [{name, start, end: /[;}]$/.test(line) ? start : lines.indexOf(indent + '}', start)}] : [];
      });
    }
    const [, at, count = '1'] = /^@@ -(\d+)(?:,(\d+))?/.exec(row) ?? [];
    const from = at - (count === '0' ? 0 : 1); // 0줄이면 at번째 줄 뒤에 끼워 넣은 것이다
    if (at) for (const {name, start, end} of functions) if (start < from + Number(count) && end >= from) names.add(name);
  }
  return names;
}

/** 이 브랜치로 이미 올린 패치인가. 그런 패치를 다시 고치는 때만 공용 함수를 본다. 리뷰 지적을 고치며 remove_control(7개 파일이 부름)을 바꿔 새 지적이 9건 나왔다(2026-12-26 #133). */
export const isPushed = (repo, patch) => spawnSync('git', ['diff', '--quiet', `origin/main...origin/${text(repo, ['branch', '--show-current'])}`, '--', 'editor/patches/' + patch], {cwd: repo, env: isolatedGit}).status === 1;

/** 스테이징한 변경이 공용 함수(손대지 않은 파일 둘 이상이 부르는 pub 함수)를 바꾸면 멈춘다. new처럼 정의가 여럿인 이름은 누구를 부르는지 알 수 없어 보지 않는다. */
function refuseShared(tree, staged, allowed) {
  const names = [...changedFunctions(tree, 'HEAD', staged)].filter(name => !allowed.includes(name));
  if (!names.length) return;
  const touched = text(tree, ['diff', '--no-renames', '--name-only', 'HEAD', staged]).split('\n');
  const uses = spawnSync('grep', ['-rnoE', `\\b(fn )?(${names.join('|')})(\\(|::<|<)`, 'src', '--include=*.rs'], {cwd: tree, encoding: 'utf8', maxBuffer: 1 << 28}).stdout;
  const found = names.flatMap(name => {
    const own = [...uses.matchAll(/^(.+?):\d+:(fn )?(\w+)/gm)].filter(use => use[3] === name);
    const files = new Set(own.filter(([, file, fn]) => !fn && !touched.includes(file) && !/^src\/(wasm_api|cli)\b/.test(file)).map(use => use[1])); // wasm_api·cli는 넘겨 주기만 한다
    return own.filter(use => use[2]).length === 1 && files.size > 1 ? [[name, files]] : [];
  });
  if (found.length) throw new Error(`리뷰 지적을 고치면서 여러 기능이 쓰는 공용 함수를 바꾼다:
${found.map(([name, files]) => `  ${name}: ${[...files].sort().join(', ')}`).join('\n')}
main에도 있는 결함이면 되돌리고 PR의 Scope에 남겨 따로 고친다. 이 PR이 만든 결함이면 부르는 쪽에서 좁게 고친다.
그래도 바꿔야 하면 위 파일이 부르는 자리를 모두 확인하고 사용자 승인을 받아 --shared ${found.map(([name]) => name).join(',')}를 붙인다.`);
}

/** 스테이징한 변경을 제목이 name인 커밋에 합친다. 작업 트리의 파일은 건드리지 않는다. allowed를 주면 거기 없는 공용 함수의 변경을 막는다.
 *  실패하면 스테이징을 푼다: 남겨 두면 다른 패치 이름으로 부른 다음 fold가 그 파일을 엉뚱한 패치에 넣는다(2026-12-28 두 번). */
export function foldStack(tree, name, allowed) {
  try { foldStaged(tree, name, allowed); } catch (error) {
    if (text(tree, ['write-tree']) !== text(tree, ['rev-parse', 'HEAD^{tree}'])) {
      git(tree, ['reset', '-q']); // read-tree HEAD와 달리 받지 않은 파일의 skip-worktree 표시를 지키고, 작업 트리는 건드리지 않는다
      error.message += '\n스테이징을 풀었다(작업 트리는 그대로다): 맞는 패치에 넣을 파일만 다시 git add 한 뒤 fold 한다';
    }
    throw error;
  }
}

function foldStaged(tree, name, allowed) {
  const history = text(tree, ['log', '--format=%H %s']).split('\n').map(line => ({commit: line.slice(0, 40), subject: line.slice(41)}));
  const at = history.findIndex(({subject}) => subject === name);
  if (at < 0) throw new Error(`제목이 ${name}인 커밋이 없다`);
  const head = text(tree, ['rev-parse', 'HEAD^{tree}']), staged = text(tree, ['write-tree']);
  if (staged === head) throw new Error('스테이징한 변경이 없다: 그 패치에 넣을 파일만 git add 한 뒤 부른다');
  if (allowed) refuseShared(tree, staged, allowed);
  const env = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap(who => [[`GIT_${who}_NAME`, 'patch-stack'], [`GIT_${who}_EMAIL`, 'patch-stack@example.invalid']]));
  let parent = text(tree, ['rev-parse', history[at].commit + '^']), previous;
  for (const {commit, subject} of history.slice(0, at + 1).reverse()) {
    const [base, ours, theirs] = previous ? [previous, parent, commit] : [head, commit, staged];
    const merge = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', '--merge-base=' + base, ours, theirs], {cwd: tree, env: isolatedGit, encoding: 'utf8'});
    const [merged, ...conflicts] = merge.stdout.split('\n').filter(Boolean);
    if (merge.status !== 0) throw new Error(`${subject}에서 부딪친다(${conflicts.join(', ') || merge.stderr}): 뒤 패치가 만든 줄은 그 패치에 합친다`);
    parent = text(tree, ['commit-tree', merged, '-p', parent, '-m', subject], {env});
    previous = commit;
  }
  if (text(tree, ['rev-parse', parent + '^{tree}']) !== staged) throw new Error('합친 결과가 스테이징한 내용과 다르다');
  git(tree, ['update-ref', '-m', 'fold: ' + name, 'HEAD', parent, history[0].commit]); // 도는 사이에 생긴 커밋을 잃지 않는다
}

// 앞 패치가 줄 수를 바꾸면 뒤 패치의 줄 번호와 blob 해시만 달라진다. 그런 패치는 다시 쓰지 않는다.
const content = patch => patch.toString('latin1').split('\n').filter(line => !/^(index |@@ )/.test(line)).join('\n');

/** 폴더의 커밋을 패치 파일로 내보내고 바뀐 이름을 돌려준다. 다시 적용한 트리가 다르면 파일을 되돌리고 던진다. */
export function exportStack(tree, base, patches, names) {
  if (text(tree, ['status', '--porcelain'])) throw new Error('커밋하지 않은 변경이나 새 파일이 있다: 고친 패치의 커밋에 합친 뒤 내보낸다');
  const record = existsSync(recordFile(tree)) ? JSON.parse(readFileSync(recordFile(tree), 'utf8')) : null, now = hashes(patches, names);
  // 2026-12-28: main이 고친 패치 셋을 옛 폴더의 export가 옛 내용으로 되돌렸다. 새 폴더로 펼쳐 다시 fold 하게 한다.
  const stale = record ? names.filter(name => (record.patches[name] ?? null) !== now[name]) : [];
  if (stale.length) throw new Error(`이 폴더를 펼치거나 내보낸 뒤 저장소의 패치가 바뀌었다(${stale.join(', ')}): 내보내면 그 변경을 되돌린다.
이 폴더에서 고친 것을 꺼내고(git -C ${tree} diff ${record.head} HEAD > ${join(dirname(recordFile(tree)), 'fixes.diff')}), 새 폴더로 펼친 뒤(node tools/patch-stack.mjs checkout <새 폴더>) 거기서 git apply ${join(dirname(recordFile(tree)), 'fixes.diff')} 하고 패치마다 그 파일만 git add 해 fold 한다`);
  if (!record) console.warn('펼칠 때 적은 패치 기록이 없는 옛 폴더라 펼친 뒤 바뀐 패치를 보지 못했다. 이번 내보내기부터 기록한다.\n다시 쓴 패치가 이 폴더에서 고친 것뿐인지 저장소에서 git status로 보고, 아니면 저장소에서 git show HEAD:<파일> > <파일>로 되돌린 뒤 새 폴더로 펼친다');
  const commits = text(tree, ['log', '--reverse', '--format=%H %s', `${base}..HEAD`]).split('\n').map(line => [line.slice(0, 40), line.slice(41)]);
  const subjects = commits.map(([, subject]) => subject);
  if (subjects.join('\n') !== names.join('\n')) {
    const odd = subjects.find((subject, i) => subject !== names[i]) ?? names[subjects.length];
    throw new Error(`커밋 제목이 editor/upstream.lock.json의 패치 순서와 다르다(${odd}): 커밋 하나가 패치 하나다. 새 패치는 lock 목록과 docs/patch-stack.md 표에 먼저 적는다`);
  }
  const before = new Map();
  for (const [commit, name] of commits) {
    const file = join(patches, name);
    const next = git(tree, ['show', '--format=', '--binary', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', commit]);
    const old = existsSync(file) ? readFileSync(file) : null;
    if (old && content(old) === content(next)) continue;
    before.set(file, old);
    writeFileSync(file, next);
  }
  try {
    const applied = commitStack(tree, base, patches, names);
    if (text(tree, ['rev-parse', `${applied}^{tree}`]) !== text(tree, ['rev-parse', 'HEAD^{tree}'])) throw new Error('내보낸 패치를 다시 적용한 트리가 폴더와 다르다');
  } catch (error) {
    for (const [file, old] of before) if (old) writeFileSync(file, old); else rmSync(file);
    throw error;
  }
  recordPatches(tree, patches, names);
  return names.filter(name => before.has(join(patches, name)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, folder, patch, option, shared] = process.argv.slice(2);
  try {
    if (!['checkout', 'fold', 'export'].includes(command) || !folder || (command === 'fold') !== !!patch || (option && !(option === '--shared' && shared))) throw new Error('사용법: node tools/patch-stack.mjs checkout|export <폴더>, fold <폴더> <패치 이름> [--shared <함수,...>]');
    const lock = JSON.parse(readFileSync(join(repo, 'editor/upstream.lock.json'), 'utf8'));
    const names = [...lock.wasmPatches, ...lock.sdkPatches, ...lock.studioPatches];
    const patches = join(repo, 'editor/patches'), tree = resolve(folder);
    // 다른 작업 폴더의 도구로 내보내면 그 폴더의 패치를 고쳐 쓴다(2026-12-26). 펼칠 때 적어 둔 폴더의 도구만 받는다.
    if (command !== 'checkout') {
      const file = ownerFile(tree), owner = existsSync(file) && readFileSync(file, 'utf8').trim();
      if (!owner) throw new Error(`어느 작업 폴더의 패치를 펼친 것인지 적혀 있지 않다. docwork 작업 폴더의 경로를 적는다: ${file}`);
      if (!existsSync(owner) || realpathSync(owner) !== realpathSync(repo)) throw new Error(`이 폴더는 ${owner}의 패치를 펼친 것이다: node ${join(owner, 'tools/patch-stack.mjs')} ${process.argv.slice(2).join(' ')}\n주인이 바뀌었으면 ${file}을 고친다`);
    }
    // 부분 복제는 블롭을 받을 때마다 묶음 파일이 는다. 8천 개일 때 git 명령 하나가 2.5초였고, 색인 하나로 0.25초가 된다.
    if (command !== 'checkout') spawnSync('git', ['multi-pack-index', 'write', '--no-progress'], {cwd: tree, env: isolatedGit}); // 묶음이 없으면 실패하지만 속도만 다르다
    if (command === 'checkout') {
      if (existsSync(tree)) throw new Error('이미 있는 폴더: ' + tree);
      git(repo, ['init', '-q', tree]);
      writeFileSync(ownerFile(tree), repo);
      git(tree, ['remote', 'add', 'origin', 'https://github.com/edwardkim/rhwp.git']);
      git(tree, ['sparse-checkout', 'set', '--no-cone', '/*', '!/mydocs/', '!/pdf/', '!/samples/']);
      git(tree, ['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', lock.rhwpCommit]);
      git(tree, ['checkout', '-q', '--detach', lock.rhwpCommit]); // 파일을 한 번에 받는다(패치를 적용하며 하나씩 받으면 수십 분)
      git(tree, ['update-ref', 'refs/heads/docwork', commitStack(tree, lock.rhwpCommit, patches, names)]);
      git(tree, ['checkout', '-q', 'docwork']);
      recordPatches(tree, patches, names); // 펼친 스택의 커밋을 head로 적는다
      console.log(`${names.length}개 패치를 커밋으로 펼침: ${tree}`);
    } else if (command === 'fold') {
      const pushed = isPushed(repo, patch);
      foldStack(tree, patch, pushed ? shared?.split(',') ?? [] : undefined);
      console.log('합침: ' + patch + (pushed ? '' : ' (이 브랜치로 올린 적이 없는 패치라 공용 함수를 바꿨는지는 보지 않음)'));
    } else {
      const changed = exportStack(tree, lock.rhwpCommit, patches, names);
      console.log(changed.length ? `다시 쓴 패치(${patches}):\n${changed.join('\n')}` : '바뀐 패치 없음');
      const engine = changed.filter(name => lock.wasmPatches.includes(name));
      if (engine.length) console.log(`저장이나 글 삭제를 고쳤으면 시험이 모두 보는지 확인한다: python3 tools/patch_mutants.py ${folder} ${engine.length > 1 ? '<패치>' : engine[0]} -- <cargo test 인자>`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
