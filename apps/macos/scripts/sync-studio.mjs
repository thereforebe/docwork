// 기존 sync 명령은 검증된 공통 자원을 준비한다. 임의 rhwp 작업 사본을 직접 복사하지 않는다.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
if(process.argv.length!==2)throw new Error('저장소 루트에서 npm run editor:native 후 npm run prepare:native를 실행하세요.');
const result=spawnSync(process.execPath,[fileURLToPath(new URL('../../../editor/cli.mjs',import.meta.url)),'prepare'],{stdio:'inherit'});
if(result.error)throw result.error;process.exitCode=result.status??1;
