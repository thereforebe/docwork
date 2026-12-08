import {readFileSync,chmodSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const {toolchain}=JSON.parse(readFileSync(new URL('./upstream.lock.json',import.meta.url),'utf8'));
function run(cmd,args){
  const result=spawnSync(cmd,args,{stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(`${cmd} failed (${result.status})`);
}
if(process.versions.node!==toolchain.node)throw new Error('Node toolchain mismatch');
const arch=process.arch==='x64'?'x86_64':process.arch==='arm64'?'aarch64':null;
if(!arch)throw new Error('unsupported build platform');
run('curl',['--proto','=https','--tlsv1.2','-sSfo','/tmp/rustup-init',`https://static.rust-lang.org/rustup/archive/${toolchain.rustup}/${arch}-unknown-linux-gnu/rustup-init`]);
if(createHash('sha256').update(readFileSync('/tmp/rustup-init')).digest('hex')!==toolchain.rustupSha256[arch])throw new Error('rustup checksum mismatch');
chmodSync('/tmp/rustup-init',0o755);
run('/tmp/rustup-init',['-y','--no-modify-path','--profile','minimal','--default-toolchain',toolchain.rust]);
rmSync('/tmp/rustup-init');
run('rustup',['target','add','wasm32-unknown-unknown']);
run('cargo',['install','wasm-pack','--version',toolchain.wasmPack,'--locked']);
