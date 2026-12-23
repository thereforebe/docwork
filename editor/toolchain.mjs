import {readFileSync,chmodSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const {toolchain}=JSON.parse(readFileSync(new URL('./upstream.lock.json',import.meta.url),'utf8'));
function run(cmd,args){
  const result=spawnSync(cmd,args,{stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(`${cmd} failed (${result.status})`);
}
function download(url,path,sha256){
  run('curl',['--proto','=https','--tlsv1.2','-sSfLo',path,url]);
  if(createHash('sha256').update(readFileSync(path)).digest('hex')!==sha256)throw new Error(`checksum mismatch: ${url}`);
}
if(process.versions.node!==toolchain.node)throw new Error('Node toolchain mismatch');
const arch=process.arch==='x64'?'x86_64':process.arch==='arm64'?'aarch64':null;
if(!arch)throw new Error('unsupported build platform');
download(`https://static.rust-lang.org/rustup/archive/${toolchain.rustup}/${arch}-unknown-linux-gnu/rustup-init`,'/tmp/rustup-init',toolchain.rustupSha256[arch]);
chmodSync('/tmp/rustup-init',0o755);
run('/tmp/rustup-init',['-y','--no-modify-path','--profile','minimal','--default-toolchain',toolchain.rust]);
rmSync('/tmp/rustup-init');
run('rustup',['target','add','wasm32-unknown-unknown']);
run('cargo',['install','wasm-pack','--version',toolchain.wasmPack,'--locked']);
// wasm-pack은 PATH의 wasm-opt를 쓰고, 없으면 v117을 받는다. v117은 같은 WASM에 2배 넘게 걸린다(2026-12-23 Mac: 820~999초, v133 188~360초).
const binaryen=`binaryen-version_${toolchain.binaryen}`;
download(`https://github.com/WebAssembly/binaryen/releases/download/version_${toolchain.binaryen}/${binaryen}-${arch}-linux.tar.gz`,'/tmp/binaryen.tar.gz',toolchain.binaryenSha256[arch]);
run('tar',['-xzf','/tmp/binaryen.tar.gz','-C','/usr/local','--strip-components=1',`${binaryen}/bin/wasm-opt`]);
rmSync('/tmp/binaryen.tar.gz');
