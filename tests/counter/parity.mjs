import {inputs} from './adapter.mjs';
// One independent binary oracle for every worker. No fallback on a missing worker.
import {direct,truffle} from './jvm-workers.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {coverage} from './coverage.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const [root,profile,variant]=process.argv.slice(2);
const guarded=variant==='guarded';
assert(variant===undefined || (guarded && profile==='all'));
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const checkpoint=readFileSync(new URL('Checkpoint.atto',import.meta.url),'utf8');
async function buildJs(){
  if(guarded){
    const compiler=await import(pathToFileURL(root+'/src/transpile-worker.mjs'));
    const transition=compiler.compile_durable_counter_actor_v1(inputs.block).module_source;
    const codec=compiler.compile_durable_scalar_codec_v1(checkpoint).module_source;
    return [{...await load(codec),...await load(transition)},JSON.stringify([transition,codec])];
  }
  const {compile_durable_counter_image}=await import(pathToFileURL(root+'/src/durable-counter-image.mjs'));
  const code=compile_durable_counter_image(inputs.upgraded).module_source;
  return [await load(code),code];
}
const [js,jsArtifact]=await buildJs();
const word=n=>{const b=Buffer.alloc(8);b.writeBigInt64LE(n);return b;};
function checksum(b) {
  let h=0xcbf29ce484222325n;
  for(const byte of b.subarray(0,37)) h=BigInt.asUintN(64,(h^BigInt(byte))*0x100000001b3n);
  b.writeBigUInt64LE(h,37);
  return b;
}
function snapshot(count,limit){
  return checksum(Buffer.concat([Buffer.from('ATTOST01'),Buffer.of(1),word(0x46fd449a4e6cedf0n),
    Buffer.of(2,0,1),word(count),Buffer.of(1),word(limit),Buffer.alloc(8)]));
}
function javascript(input) {
  if(input.length!==53)return null;
  try {
    const fields=js.atto_decode_state_v1(new Uint8Array(input.subarray(0,45)));
    const delta=input.readBigInt64LE(45);
    const next=js.atto_durable_transition_v1(fields[0],delta===0n?2n:1n,delta);
    if(next<0n)return null;
    return Buffer.from(js.atto_encode_state_v1(next,fields[1]));
  } catch(e) {
    if(e.message!=='E_DURABLE_SCALAR_CHECKPOINT_V1')throw e;
    return null;
  }
}
function external(command,...args){
  return input=>{
    const r=spawnSync(command,args,{input,timeout:15000,maxBuffer:65536});
    assert.ifError(r.error);
    assert.equal(r.signal,null);
    if(r.status===0)return r.stdout;
    assert.equal(r.stdout.length,0);
    const codes=command==='./net-turn'?[64,65]:
      command===process.execPath||command==='java'?[64,65]:[1,2,3,4];
    assert(codes.includes(r.status),'unexpected exit '+r.status+' from '+command);

    if(command===process.execPath)assert.equal(r.stderr.length,0);
    return null;
  };
}
const workers=new Map(), modes={},artifacts={};
const hash=b=>createHash('sha256').update(b).digest('hex');
function add(name,mode,fn,artifact){
  workers.set(name,fn);
  modes[name]=mode;
  artifacts[name]=hash(artifact);
}
function binary(name,mode,path){
  add(name,mode,external(path),readFileSync(path));
}
function jvm(name,spec){
  add(name,spec.mode,external(spec.command,...spec.args),readFileSync(spec.files[0]));
}
const full=profile==='all'||profile==='seven';
assert(['native','jvm','all','seven','forge','wasm','split'].includes(profile));
add('js','node-module',javascript,jsArtifact);
binary('forge','native-cpp','./forge-turn');
if(full||profile==='native'||profile==='jvm')binary('cranelift','native-object','./cl-turn');
if(profile!=='native'){
  binary('llvm','native-object','./native-turn');
  jvm('java',direct('.'));
}
if(profile==='all'||profile==='split')jvm('graal',truffle('.',guarded));
if(full)binary('net','nativeaot','./net-turn');
if(full||profile==='wasm'){
  add('rs','node-wasm',external(process.execPath,'wasm-turn.mjs','counter.wasm'),readFileSync('counter.wasm'));
}
const min=-(1n<<63n), max=(1n<<63n)-1n, cap=1000000000n;
const cases=[];
for(const [count,limit,delta] of [[0n,min,0n],[0n,max,1n],[100n,-400n,100n],
  [cap-1n,0n,1n],[cap,1000n,0n],[0n,10n,cap],[cap,1000n,1n],[-1n,0n,0n],
  [cap+1n,0n,0n],[1n,0n,min],[1n,0n,max],[1n,0n,-1n]]){
  const ok=count>=0n && delta>=0n && count+delta<=cap;
  cases.push([Buffer.concat([snapshot(count,limit),word(delta)]),ok?snapshot(count+delta,limit):null]);
}
const frame=Buffer.concat([snapshot(200n,1000n),word(1n)]);
for(let i=0;i<45;i++){const b=Buffer.from(frame);b[i]^=1;cases.push([b,null]);}
for(const i of [0,8,9,17,19,28]){const b=Buffer.from(frame);b[i]^=1;cases.push([checksum(b),null]);}
cases.push([frame.subarray(0,52),null],[Buffer.concat([frame,Buffer.of(0)]),null]);
const frames={},pairs=[];
for(const [name,turn] of workers){
  for(const [i,[input,want]] of cases.entries()){
    const got=turn(Buffer.from(input));
    assert.deepEqual(got,want,name+' case '+i);
    frames[name]=(frames[name]??0)+1;
  }
  console.log('PASS '+name+' '+cases.length+' shared frames');
}
for(const [from,produce] of workers)for(const [to,consume] of workers){
  const state=produce(Buffer.concat([snapshot(99n,-42n),word(1n)]));
  assert.deepEqual(state,snapshot(100n,-42n),from+' produced an invalid checkpoint');
  const next=consume(Buffer.concat([state,word(7n)]));
  assert.deepEqual(next,snapshot(107n,-42n),from+' -> '+to);
  pairs.push(from+'->'+to);
}
const sources=guarded ? {variant,actorSha256:hash(inputs.block),checkpointSha256:hash(checkpoint),
  rustCheckpointCodec:'host-adapter'} : {brokerSourceSha256:hash(inputs.transition)};
console.log(JSON.stringify({...coverage(profile,frames,pairs,modes),artifacts,...sources}));
console.log('PASS '+workers.size**2+' ordered checkpoint pairs');
