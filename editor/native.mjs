import {existsSync,mkdirSync,cpSync,readFileSync,renameSync,readdirSync,statSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {EDITOR_DIR,inventory,sha256,writeManifest,verifyArtifacts} from './artifacts.mjs';

const HOST_FILES=['index.html','host.js'];
export const KEEP_BACKUPS=2;
export function pruneBackups(root){
  const dir=join(root,'.generated/backups');
  if(!existsSync(dir))return;
  const tasks=readdirSync(dir).map(name=>({path:join(dir,name),time:statSync(join(dir,name)).mtimeMs})).sort((a,b)=>b.time-a.time);
  for(const old of tasks.slice(KEEP_BACKUPS))rmSync(old.path,{recursive:true,force:true});
}
export function checkNativeDirectory(root,directory,{editorDir=EDITOR_DIR}={}){
  for(const file of HOST_FILES){
    if(existsSync(join(directory,file))&&sha256(readFileSync(join(root,'packages/native-host',file)))!==sha256(readFileSync(join(directory,file))))
      throw new Error(`${file}이 packages/native-host/${file}과 다르다: 원본을 고치고 npm run prepare:native로 넣는다(앱 폴더의 사본은 생성물이다)`);
  }
  const manifest=verifyArtifacts(directory,{profile:'native',kind:'native',editorDir});
  const fontDir=join(root,'local/hancom-fonts');
  if(existsSync(fontDir)){
    const sourceFonts=[...inventory(fontDir),...(existsSync(join(fontDir,'manifest.json'))?[{path:'manifest.json',sha256:sha256(readFileSync(join(fontDir,'manifest.json')))}]:[])];
    if(sourceFonts.length!==manifest.files.filter(f=>f.path.startsWith('hancom-fonts/')).length)throw new Error('로컬 글꼴 목록 변경: prepare:native 필요');
    for(const f of sourceFonts){
      const match=manifest.files.find(x=>x.path==='hancom-fonts/'+f.path);
      if(!match||match.sha256!==f.sha256)throw new Error('로컬 글꼴 변경: prepare:native 필요');
    }
  }else if(manifest.files.some(f=>f.path.startsWith('hancom-fonts/')))throw new Error('로컬 글꼴 원본 없음: prepare:native 필요');
  return manifest;
}

export function prepareNative({root,artifactsDir=join(root,'.generated/editor/native'),editorDir=EDITOR_DIR}={}){
  const core=verifyArtifacts(artifactsDir,{profile:'native',editorDir});
  for(const file of HOST_FILES)readFileSync(join(root,'packages/native-host',file));
  const task=randomUUID(), staging=join(root,'.generated/staging',task), assembled=join(staging,'native');
  mkdirSync(assembled,{recursive:true});
  for(const file of inventory(artifactsDir)){
    const dest=join(assembled,file.path);mkdirSync(dirname(dest),{recursive:true});cpSync(join(artifactsDir,file.path),dest);
  }
  if(JSON.stringify(inventory(assembled))!==JSON.stringify(core.files))throw new Error('복사 중 편집기 자원이 변경됨');
  for(const file of HOST_FILES)cpSync(join(root,'packages/native-host',file),join(assembled,file));
  const fonts=join(root,'local/hancom-fonts');
  if(existsSync(fonts))cpSync(fonts,join(assembled,'hancom-fonts'),{recursive:true});
  writeManifest(assembled,{profile:'native',kind:'native',editorDir});
  checkNativeDirectory(root,assembled,{editorDir});
  const targets=[join(root,'.generated/native'),join(root,'apps/macos/static'),join(root,'apps/ipad/web')];
  const stages=targets.map((target,i)=>{
    const source=join(staging,'target-'+i);cpSync(assembled,source,{recursive:true});
    return {target,source,backup:join(root,'.generated/backups',task,String(i)),installed:false,moved:false};
  });
  try{
    for(const item of stages){
      mkdirSync(dirname(item.target),{recursive:true});
      if(existsSync(item.target)){mkdirSync(dirname(item.backup),{recursive:true});renameSync(item.target,item.backup);item.moved=true;}
      renameSync(item.source,item.target);item.installed=true;
    }
  }catch(error){
    for(const [i,item] of [...stages.entries()].reverse()){
      if(item.installed)renameSync(item.target,join(staging,'failed-'+i));
      if(item.moved)renameSync(item.backup,item.target);
    }
    throw error;
  }
  rmSync(staging,{recursive:true,force:true});
  pruneBackups(root);
  return checkNativeDirectory(root,join(root,'.generated/native'),{editorDir});
}
