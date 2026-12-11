#!/usr/bin/env node
// 패치를 고치는 한 가지 길: 패치마다 커밋 하나인 원본 트리로 펼치고, 커밋을 고친 뒤 패치 파일로 되돌린다.
//   node tools/patch-stack.mjs checkout <새 폴더>   고정 원본 위에 lock 순서대로 커밋한다(커밋 제목 = lock의 패치 이름)
//   (폴더에서 고쳐 그 패치의 커밋에 합친다. 예: git commit --fixup=<커밋> 뒤 git rebase -i --autosquash)
//   node tools/patch-stack.mjs export <폴더>        내용이 바뀐 패치 파일만 다시 쓰고, 다시 적용한 트리가 폴더와 같은지 본다
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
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

// 앞 패치가 줄 수를 바꾸면 뒤 패치의 줄 번호와 blob 해시만 달라진다. 그런 패치는 다시 쓰지 않는다.
const content = patch => patch.toString('latin1').split('\n').filter(line => !/^(index |@@ )/.test(line)).join('\n');

/** 폴더의 커밋을 패치 파일로 내보내고 바뀐 이름을 돌려준다. 다시 적용한 트리가 다르면 파일을 되돌리고 던진다. */
export function exportStack(tree, base, patches, names) {
  if (text(tree, ['status', '--porcelain'])) throw new Error('커밋하지 않은 변경이나 새 파일이 있다: 고친 패치의 커밋에 합친 뒤 내보낸다');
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
  return names.filter(name => before.has(join(patches, name)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, folder] = process.argv.slice(2);
  try {
    if (!['checkout', 'export'].includes(command) || !folder) throw new Error('사용법: node tools/patch-stack.mjs checkout|export <폴더>');
    const lock = JSON.parse(readFileSync(join(repo, 'editor/upstream.lock.json'), 'utf8'));
    const names = [...lock.wasmPatches, ...lock.sdkPatches, ...lock.studioPatches];
    const patches = join(repo, 'editor/patches'), tree = resolve(folder);
    if (command === 'checkout') {
      if (existsSync(tree)) throw new Error('이미 있는 폴더: ' + tree);
      git(repo, ['init', '-q', tree]);
      git(tree, ['remote', 'add', 'origin', 'https://github.com/edwardkim/rhwp.git']);
      git(tree, ['sparse-checkout', 'set', '--no-cone', '/*', '!/mydocs/', '!/pdf/', '!/samples/']);
      git(tree, ['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', lock.rhwpCommit]);
      git(tree, ['checkout', '-q', '--detach', lock.rhwpCommit]); // 파일을 한 번에 받는다(패치를 적용하며 하나씩 받으면 수십 분)
      git(tree, ['update-ref', 'refs/heads/docwork', commitStack(tree, lock.rhwpCommit, patches, names)]);
      git(tree, ['checkout', '-q', 'docwork']);
      console.log(`${names.length}개 패치를 커밋으로 펼침: ${tree}`);
    } else {
      const changed = exportStack(tree, lock.rhwpCommit, patches, names);
      console.log(changed.length ? `다시 쓴 패치:\n${changed.join('\n')}` : '바뀐 패치 없음');
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
