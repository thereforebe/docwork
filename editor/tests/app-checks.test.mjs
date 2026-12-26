import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { APP_CHECKS, runAppChecks } from '../app-checks.mjs';

// Electron 자리에 /bin/sh를 두고, 점검마다 다르게 끝나는 셸 스크립트를 점검 파일로 놓는다. 멈춘 점검이 32분 동안 CI를 붙잡고 뒤의 점검 6개를 가렸다(51302131991).
// 실행 파일을 새로 만들지 않는다: macOS가 새 실행 파일을 처음 돌릴 때 검사해, 바쁘면 1.2초씩 걸려 멀쩡한 점검이 제한에 걸렸다(2026-12-26).
test('화면 점검은 멈추면 끊기고, 하나가 실패해도 나머지를 모두 돈다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'app-checks-')), electron = join(root, 'apps/macos/node_modules/electron');
  mkdirSync(electron, { recursive: true }); mkdirSync(join(root, 'apps/macos/scripts'));
  writeFileSync(join(electron, 'index.js'), "module.exports = '/bin/sh';");
  const ends = { 'window-check': 'exec sleep 30', 'file-dialog-check': `echo '{"ok":false}'; exit 1` };
  for (const file of APP_CHECKS.app) writeFileSync(join(root, file), `echo "$0" >> ${root}/ran\n${ends[basename(file, '.cjs')] ?? `echo '{"ok":true}'`}\n`);
  process.env.DOCWORK_CHECK_LOG = root;
  const error = await runAppChecks(root, 'app', { limitMs: 5000 }).then(() => null, (e) => e);
  assert.match(error.message, /window-check\.cjs: .*끝나지 않아 끊었다/);
  assert.match(error.message, /file-dialog-check\.cjs: 종료 코드 1/);
  assert.match(readFileSync(join(root, 'window-check.log'), 'utf8'), /== 종료 SIGKILL/); // --log: 끊긴 점검도 로그가 남는다
  assert.match(readFileSync(join(root, 'file-dialog-check.log'), 'utf8'), /"ok":false/);
  assert.equal(readFileSync(join(root, 'ran'), 'utf8').trim().split('\n').length, APP_CHECKS.app.length);
});
