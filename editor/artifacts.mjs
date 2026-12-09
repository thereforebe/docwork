import {readFileSync, writeFileSync, readdirSync, lstatSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const EDITOR_DIR=fileURLToPath(new URL('.',import.meta.url));
export const sha256=data=>createHash('sha256').update(data).digest('hex');
export const FAST_WASM_MARKER='DOCWORK-FAST-WASM.txt';
export const readLock=(editorDir=EDITOR_DIR)=>JSON.parse(readFileSync(join(editorDir,'upstream.lock.json'),'utf8'));

export function engineIdentity(editorDir=EDITOR_DIR){
  const lock=readLock(editorDir);
  const names=['upstream.lock.json','pipeline.mjs','artifacts.mjs',
    ...[...lock.wasmPatches,...lock.sdkPatches,...lock.studioPatches].map(n=>'patches/'+n)].sort();
  return sha256(JSON.stringify(names.map(name=>[name,sha256(readFileSync(join(editorDir,name)))])));
}

export function inventory(root){
  const result=[];
  function visit(dir,prefix=''){
    for(const name of readdirSync(dir).sort()){
      if(name==='.DS_Store'||name.startsWith('._'))continue;
      const relative=prefix+name, full=join(dir,name), st=lstatSync(full);
      if(st.isSymbolicLink())throw new Error(`symlink is not an artifact: ${relative} (링크 대신 복사본을 둔다. 용량을 아끼려면 macOS APFS에서 cp -c)`);
      if(st.isDirectory())visit(full,relative+'/');
      else if(st.isFile()&&relative!=='manifest.json')result.push({path:relative,size:st.size,sha256:sha256(readFileSync(full))});
      else if(!st.isFile())throw new Error(`unsupported artifact: ${relative}`);
    }
  }
  visit(resolve(root));return result;
}

function requireFiles(files,kind){
  const names=new Set(files.map(f=>f.path));
  for(const name of ['studio/index.html','sdk/index.js','pkg/rhwp.js','pkg/rhwp_bg.wasm',...(kind==='native'?['index.html','host.js']:[])]){
    if(!names.has(name))throw new Error(`artifact inventory missing ${name}`);
  }
  if(!files.some(f=>f.path.startsWith('studio/')&&f.path.endsWith('.wasm')))throw new Error('artifact inventory missing Studio WASM');
}

export function writeManifest(root,{profile,editorDir=EDITOR_DIR,kind='editor'}={}){
  const lock=readLock(editorDir);
  if(!Object.hasOwn(lock.profiles,profile))throw new Error('unknown profile');
  if(!['editor','native'].includes(kind))throw new Error('unknown artifact kind');
  const files=inventory(root);requireFiles(files,kind);
  const manifest={schemaVersion:1,engineCommit:lock.rhwpCommit,engineId:engineIdentity(editorDir),profile,kind,toolchain:lock.toolchain,files};
  writeFileSync(join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}

export function verifyArtifacts(root,{profile,editorDir=EDITOR_DIR,kind='editor'}={}){
  const lock=readLock(editorDir), manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
  if(manifest.schemaVersion!==1||manifest.engineCommit!==lock.rhwpCommit||manifest.engineId!==engineIdentity(editorDir))throw new Error('artifact engine identity mismatch');
  if(!Object.hasOwn(lock.profiles,profile)||manifest.profile!==profile||manifest.kind!==kind)throw new Error('artifact profile/kind mismatch');
  if(JSON.stringify(manifest.toolchain)!==JSON.stringify(lock.toolchain))throw new Error('artifact toolchain mismatch');
  if(!Array.isArray(manifest.files))throw new Error('invalid artifact inventory');
  const actual=inventory(root);requireFiles(actual,kind);
  if(actual.some(f=>f.path.endsWith('/'+FAST_WASM_MARKER))&&process.env.DOCWORK_ALLOW_FAST_WASM!=='1')throw new Error('fast WASM artifact: 화면 확인용 빌드는 --fast로만 준비. 검사·커밋·배포 전에는 npm run editor:native 뒤 npm run prepare:native로 release를 넣는다');
  if(JSON.stringify(actual.map(f=>f.path))!==JSON.stringify(manifest.files.map(f=>f.path)))throw new Error('artifact inventory mismatch');
  for(let i=0;i<actual.length;i++){
    if(actual[i].size!==manifest.files[i].size)throw new Error(`artifact size mismatch: ${actual[i].path}`);
    if(actual[i].sha256!==manifest.files[i].sha256)throw new Error(`artifact hash mismatch: ${actual[i].path}`);
  }
  return manifest;
}
