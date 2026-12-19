#!/usr/bin/env node
// 고정 rhwp 원본에 패치 스택 전체를 적용한 소스 트리의 파일 목록(SHA-256·실행 권한·경로)을 낸다.
// 패치 스택을 재구성할 때 변경 전후 목록을 diff로 비교해 최종 트리가 같은지 판정한다(docs/editor-refactor-design.md R0).
// 사용법: node tools/patch-tree-digest.mjs [--editor <editor 폴더>] [--out <목록 파일>] [--keep <폴더>] [--until <패치 이름>]
// 적용 순서는 editor/pipeline.mjs와 같다: wasmPatches → sdkPatches → studioPatches.
// (sdkPatches가 없는 옛 editor 폴더는 그 자리에서 patch-rhwp.mjs를 실행한다. 재구성 전 기준선 비교용.)
// --keep은 패치를 적용한 트리를 지정한 새 폴더에 남긴다. --until은 그 패치까지만 적용한다(그 패치 포함).
import {readFileSync, writeFileSync, readdirSync, lstatSync, readlinkSync, existsSync, mkdirSync, mkdtempSync, cpSync, rmSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {isolatedGit} from '../editor/git-env.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const editor = resolve(option('--editor') ?? join(repo, 'editor'));
const out = option('--out'), keep = option('--keep'), until = option('--until');
const lock = JSON.parse(readFileSync(join(editor, 'upstream.lock.json'), 'utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');

function git(cwd, ...gitArgs) {
  // 사용자 Git 설정(autocrlf 등)이 결과를 바꾸지 않게 한다.
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.fileMode=true', ...gitArgs], {cwd, encoding: 'utf8', env: isolatedGit});
  if (result.status !== 0) throw new Error(`git ${gitArgs.join(' ')} 실패: ${result.stderr || result.error}`);
  return result.stdout;
}

// 원본은 커밋별로 한 번만 받아 output/patch-tree/에 둔다(Git 제외 폴더). pipeline.mjs와 같이 mydocs·pdf·samples를 빼되, 표본은 hml/aligns.hml 하나만 받는다.
const cache = join(repo, 'output', 'patch-tree', 'source-' + lock.rhwpCommit.slice(0, 12));
if (!existsSync(join(cache, '.git'))) {
  mkdirSync(cache, {recursive: true});
  git(cache, 'init', '-q');
  git(cache, 'remote', 'add', 'origin', 'https://github.com/edwardkim/rhwp.git');
  git(cache, 'config', 'core.sparseCheckout', 'true');
  writeFileSync(join(cache, '.git/info/sparse-checkout'), '/*\n!/mydocs/\n!/pdf/\n!/samples/\n/samples/hml/aligns.hml\n');
  git(cache, 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', lock.rhwpCommit);
  git(cache, 'checkout', '-q', '--detach', 'FETCH_HEAD');
}
if (git(cache, 'rev-parse', 'HEAD').trim() !== lock.rhwpCommit) throw new Error('rhwp 원본 커밋 불일치');
if (git(cache, 'status', '--porcelain').trim()) throw new Error('원본 캐시가 바뀌어 있다: ' + cache);

if (keep && existsSync(keep)) throw new Error('--keep 폴더가 이미 있다: ' + keep);
const work = keep ? (mkdirSync(resolve(keep), {recursive: true}), resolve(keep)) : mkdtempSync(join(tmpdir(), 'patch-tree-'));
try {
  cpSync(cache, work, {recursive: true, verbatimSymlinks: true});
  let stopped = false;
  const apply = names => { for (const name of names) { if (stopped) return; const patch = join(editor, 'patches', name); git(work, 'apply', '--check', patch); git(work, 'apply', patch); stopped = name === until; } };
  apply(lock.wasmPatches);
  const legacySdk = join(editor, 'patch-rhwp.mjs');
  if (lock.sdkPatches) apply(lock.sdkPatches);
  else if (!stopped && existsSync(legacySdk)) (await import(pathToFileURL(legacySdk).href)).patchRhwp(work);
  apply(lock.studioPatches);
  if (until && !stopped) throw new Error('--until 패치가 lock에 없다: ' + until);
  if (!git(work, 'status', '--porcelain').trim()) throw new Error('패치 적용 뒤에도 트리가 원본과 같다');

  const lines = [];
  (function visit(dir, prefix) {
    for (const name of readdirSync(dir).sort()) {
      if (prefix === '' && name === '.git') continue;
      const full = join(dir, name), relative = prefix + name, st = lstatSync(full);
      if (st.isSymbolicLink()) lines.push(`link:${readlinkSync(full)} l ${relative}`);
      else if (st.isDirectory()) visit(full, relative + '/');
      else lines.push(`${sha256(readFileSync(full))} ${st.mode & 0o111 ? 'x' : '-'} ${relative}`);
    }
  })(work, '');
  const text = lines.join('\n') + '\n';
  if (out) { mkdirSync(dirname(resolve(out)), {recursive: true}); writeFileSync(out, text); } else process.stdout.write(text);
  console.error(`파일 ${lines.length}개, 트리 해시 ${sha256(text)}`);
} finally {
  if (!keep) rmSync(work, {recursive: true, force: true});
}
