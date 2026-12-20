// 앱 화면 점검(Electron)의 목록과 실행기. verify-local과 CI가 같은 목록을 이 실행기로 돈다.
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';

// CI는 묶음마다 작업 하나를 동시에 돈다.
export const APP_CHECKS={
  app:[
    'apps/macos/scripts/window-check.cjs','apps/macos/scripts/menu-save-check.cjs','apps/macos/scripts/file-dialog-check.cjs',
    'apps/macos/scripts/memo-check.cjs','apps/macos/scripts/error-panel-check.cjs','apps/macos/scripts/edit-check.cjs',
    'apps/macos/scripts/compose-check.cjs',
    'apps/ipad/Checks/harness-electron.cjs','apps/ipad/Checks/save-contract-electron.cjs',
  ],
  long:['apps/ipad/Checks/ios-input-electron.cjs','apps/macos/scripts/hwpx-text.cjs','apps/macos/scripts/hancom2022-check.cjs'],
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
export function checkFailure({status,stdout,stderr}){
  // 점검은 시작 화면 없이 빈 문서로 시작하므로 start-screen에는 답하지 않는다.
  const unanswered=stderr.match(/No handler registered for '(?!start-screen')[^']+'/);
  if(unanswered)return `앱이 부르는 IPC에 점검이 답하지 않는다(${unanswered[0]}): apps/macos/preload.cjs가 부르는 이름으로 ipcMain.handle을 둔다`;
  if(status!==0)return `종료 코드 ${status}`;
  if(!/"ok": ?true/.test(stdout))return '결과 없이 끝났다: 판정을 마친 뒤 {"ok":true}를 출력하고 app.exit(0)으로 끝낸다';
  return null;
}

async function runCheck(root,file){
  console.log(`\n▶ ${file}`);
  const temp=mkdtempSync(join(tmpdir(),'c-')); // 점검의 임시 파일(앱 데이터 약 150MB)은 프로세스가 끝난 뒤에야 지울 수 있다
  const child=spawn(join(root,'apps/macos/node_modules/.bin/electron'),[join(basename(dirname(file)),basename(file))],{cwd:join(root,dirname(dirname(file))),stdio:['ignore','pipe','pipe'],env:{...process.env,TMPDIR:temp}});
  const out={stdout:'',stderr:''};
  for(const name of ['stdout','stderr'])child[name].setEncoding('utf8').on('data',text=>{out[name]+=text;process[name].write(text);});
  const status=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',(code,signal)=>resolve(code??signal));});
  rmSync(temp,{recursive:true,force:true});
  const failure=checkFailure({status,...out});
  if(failure)throw new Error(`${file}: ${failure}`);
}

export async function runAppChecks(root,group){
  if(group!==undefined&&!APP_CHECKS[group])throw new Error(`점검 묶음은 ${Object.keys(APP_CHECKS).join(', ')} 중 하나`);
  for(const file of group===undefined?Object.values(APP_CHECKS).flat():APP_CHECKS[group])await runCheck(root,file);
}
