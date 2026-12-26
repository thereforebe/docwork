import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { APP_CHECKS, runAppChecks } from '../app-checks.mjs';

// Electron 자리에 점검 이름마다 다르게 끝나는 셸을 둔다. 멈춘 점검이 32분 동안 CI를 붙잡고 뒤의 점검 6개를 가렸다(51302131991).
test('화면 점검은 멈추면 끊기고, 하나가 실패해도 나머지를 모두 돈다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'app-checks-')), electron = join(root, 'apps/macos/node_modules/electron');
  mkdirSync(electron, { recursive: true }); mkdirSync(join(root, 'apps/ipad'), { recursive: true });
  const stub = join(root, 'electron.sh');
  writeFileSync(stub, `#!/bin/sh\necho "$1" >> ${root}/ran\ncase $1 in *window-check*) exec sleep 30;; *file-dialog*) echo '{"ok":false}'; exit 1;; esac\necho '{"ok":true}'\n`, { mode: 0o755 });
  writeFileSync(join(electron, 'index.js'), `module.exports = ${JSON.stringify(stub)};`);
  // macOS는 새 실행 파일을 처음 돌릴 때 검사한다. 바쁠 때는 이것만 1.2초가 걸려, 제한이 1.5초면 멀쩡한 점검도 끊겼다(2026-12-26).
  process.env.DOCWORK_CHECK_LOG = root;
  const error = await runAppChecks(root, 'app', { limitMs: 5000 }).then(() => null, (e) => e);
  assert.match(error.message, /window-check\.cjs: .*끝나지 않아 끊었다/);
  assert.match(error.message, /file-dialog-check\.cjs: 종료 코드 1/);
  assert.match(readFileSync(join(root, 'window-check.log'), 'utf8'), /== 종료 SIGKILL/); // --log: 끊긴 점검도 로그가 남는다
  assert.match(readFileSync(join(root, 'file-dialog-check.log'), 'utf8'), /"ok":false/);
  assert.equal(readFileSync(join(root, 'ran'), 'utf8').trim().split('\n').length, APP_CHECKS.app.length);
});
