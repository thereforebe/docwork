// 앱 화면 점검(Electron)의 목록과 실행기. verify-local과 CI가 같은 목록을 이 실행기로 돈다.
import {spawn} from 'node:child_process';
import {appendFileSync,mkdtempSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';

// CI는 묶음마다 작업 하나를 동시에 돈다.
export const APP_CHECKS={
  app:[
    'apps/macos/scripts/window-check.cjs','apps/macos/scripts/menu-save-check.cjs','apps/macos/scripts/file-dialog-check.cjs',
    'apps/macos/scripts/memo-check.cjs','apps/macos/scripts/hwpx-text.cjs','apps/macos/scripts/hancom2022-check.cjs',
  ],
  edit:['apps/macos/scripts/error-panel-check.cjs','apps/macos/scripts/edit-check.cjs','apps/macos/scripts/compose-check.cjs'],
  ipad:['apps/ipad/Checks/harness-electron.cjs','apps/ipad/Checks/save-contract-electron.cjs','apps/ipad/Checks/ios-input-electron.cjs'],
};

// 사람이 입력을 주어야 해서 자동으로 돌지 않는 점검과 그 까닭.
export const MANUAL_CHECKS={
  'apps/macos/scripts/autotext-check.cjs':'개인 상용구 파일이 필요하다',
  'apps/macos/scripts/hancom-check.cjs':'개인 상용구 파일이 필요하다',
  'apps/macos/scripts/font-check.cjs':'시험 줄을 둔 문서가 필요하다',
  'apps/macos/scripts/samples-check.cjs':'실물 문서 폴더가 필요하다',
  'apps/macos/scripts/nas-fonts-check.cjs':'NAS 편집기 빌드가 필요하다',
  'apps/macos/scripts/hancom2022-fixtures.cjs':'Windows 한/글 검증용 표본을 새로 만들 때만 돈다',
  'apps/macos/scripts/ime-check.cjs':'실제 입력기를 쓰므로 실행 중 키보드·마우스를 쓸 수 없다',
  'apps/macos/scripts/typing-check.cjs':'기기 속도를 재므로 통과 기준이 없다',
  'apps/macos/scripts/nas-compose-check.cjs':'NAS 실행 이미지가 필요하다(checks/nas-smoke.py <이미지> --compose)',
};

/** 점검이 통과했다고 볼 수 없는 까닭. 통과면 null. */
export function checkFailure({status,stdout,stderr,timedOut}){
  if(timedOut)return '제한 시간 안에 끝나지 않아 끊었다. 마지막 출력 다음에 기다리는 자리를 본다: executeJavaScript는 페이지가 멈추면 끝나지 않는다. --log로 돌리면 끝나지 않은 호출이 상세 로그에 ▶만 있는 줄로 남는다';
  // 점검은 시작 화면 없이 빈 문서로 시작하므로 start-screen에는 답하지 않는다.
  const unanswered=stderr.match(/No handler registered for '(?!start-screen')[^']+'/);
  if(unanswered)return `앱이 부르는 IPC에 점검이 답하지 않는다(${unanswered[0]}): apps/macos/preload.cjs가 부르는 이름으로 ipcMain.handle을 둔다`;
  if(status!==0)return `종료 코드 ${status}`;
  if(!/"ok": ?true/.test(stdout))return '결과 없이 끝났다: 판정을 마친 뒤 {"ok":true}를 출력하고 app.exit(0)으로 끝낸다';
  return null;
}

// 가장 긴 점검(compose-check)이 CI에서 8분까지 걸린다. 멈춘 점검이 작업 제한까지 실행기를 붙잡지 않게 한다.
const CHECK_LIMIT_MS=600_000;

async function runCheck(root,file,limitMs){
  console.log(`\n▶ ${file}`);
  const temp=mkdtempSync(join(tmpdir(),'c-')); // 점검의 임시 파일(앱 데이터 약 150MB)은 프로세스가 끝난 뒤에야 지울 수 있다
  // .bin/electron은 Electron을 자식으로 띄우는 node라, 그것을 끊으면 Electron이 남는다. 실행 파일을 바로 부른다.
  const child=spawn(createRequire(import.meta.url)(join(root,'apps/macos/node_modules/electron')),[join(basename(dirname(file)),basename(file))],{cwd:join(root,dirname(dirname(file))),stdio:['ignore','pipe','pipe'],env:{...process.env,TMPDIR:temp},timeout:limitMs,killSignal:'SIGKILL'});
  const out={stdout:'',stderr:''};
  for(const name of ['stdout','stderr'])child[name].setEncoding('utf8').on('data',text=>{out[name]+=text;process[name].write(text);});
  const status=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',(code,signal)=>resolve(code??signal));});
  rmSync(temp,{recursive:true,force:true});
  // 상세 로그(점검이 한 일)는 check-env.cjs가 쓴다. 점검과 Electron이 찍은 글을 그 뒤에 붙인다.
  if(process.env.DOCWORK_CHECK_LOG)appendFileSync(join(process.env.DOCWORK_CHECK_LOG,basename(file,'.cjs')+'.log'),`\n== 종료 ${status}, 출력\n${out.stdout}${out.stderr}`);
  const failure=checkFailure({status,...out,timedOut:child.killed});
  if(failure)throw new Error(`${file}: ${failure}`);
}

export async function runAppChecks(root,group,{limitMs=CHECK_LIMIT_MS}={}){
  if(group!==undefined&&!APP_CHECKS[group])throw new Error(`점검 묶음은 ${Object.keys(APP_CHECKS).join(', ')} 중 하나`);
  const failed=[];
  for(const file of group===undefined?Object.values(APP_CHECKS).flat():APP_CHECKS[group])await runCheck(root,file,limitMs).catch(error=>failed.push(error.message));
  if(failed.length)throw new Error(`화면 점검 ${failed.length}개 실패\n${failed.join('\n')}`);
}
