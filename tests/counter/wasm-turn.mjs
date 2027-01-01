// Adapter for the restricted single-field Rust-emitted Counter guest.
// The two-field broker envelope preserves the second scalar unchanged.
import {readFileSync, readSync, writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

function checksum(bytes) {
  let hash=0xcbf29ce484222325n;
  for(const byte of bytes) hash=BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n);
  return hash;
}

const module=new WebAssembly.Module(readFileSync(process.argv[2]));
assert.deepEqual(WebAssembly.Module.imports(module),[]);
assert.deepEqual(WebAssembly.Module.exports(module).map(x=>x.name).sort(),
  ['atto_durable_transition_v1','main','panic_code']);
const sections=WebAssembly.Module.customSections(module,'atto.durable.state.v1');
assert.equal(sections.length,1);
const initial=Buffer.alloc(36);
initial.write('ATTOST01');
initial[8]=1;
initial.writeBigUInt64LE(0x46ec970556cc8237n,9);
initial.writeUInt16LE(1,17);
initial[19]=1;
initial.writeBigUInt64LE(checksum(initial.subarray(0,28)),28);
const descriptor=Buffer.concat([Buffer.of(1,7),Buffer.from('Counter'),Buffer.of(5),
  Buffer.from('count'),Buffer.of(1,36),initial]);
assert.deepEqual(Buffer.from(sections[0]),descriptor);
const guest=new WebAssembly.Instance(module,{}).exports;
const frame=Buffer.alloc(54);
let n=0;
while(n<frame.length){
  const k=readSync(0,frame,n,frame.length-n,null);
  if(k===0)break;
  n+=k;
}
// Reserve 64 for malformed input and 65 for an explicit Counter refusal.
// Guest traps, schema failures and unexpected results must fail the test.
if(n!==53 || !frame.subarray(0,9).equals(initial.subarray(0,9)) ||
    frame.readBigUInt64LE(9)!==0x46fd449a4e6cedf0n ||
    frame.readUInt16LE(17)!==2 || frame[19]!==1 || frame[28]!==1 ||
    frame.readBigUInt64LE(37)!==checksum(frame.subarray(0,37))) process.exit(64);
const delta=frame.readBigInt64LE(45);
const next=guest.atto_durable_transition_v1(frame.readBigInt64LE(20),delta===0n?2n:1n,delta);
assert.equal(guest.panic_code.value,0);
if(next===-1n)process.exit(65);
assert(next>=0n && next<=1000000000n);
frame.writeBigInt64LE(next,20);
frame.writeBigUInt64LE(checksum(frame.subarray(0,37)),37);
writeFileSync(1,frame.subarray(0,45));
