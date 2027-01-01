import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
function frame(n,delta) {
 const a=Buffer.alloc(53);a.write('ATTOST01');a[8]=1;a.writeBigUInt64LE(0x46fd449a4e6cedf0n,9);
 a[17]=2;a[19]=1;a[28]=1;a.writeBigInt64LE(BigInt(n),20);a.writeBigInt64LE(1000n,29);
 let h=14695981039346656037n;
 for (const x of a.subarray(0,37)) h=((h^BigInt(x))*1099511628211n)&0xffffffffffffffffn;
 a.writeBigUInt64LE(h,37);a.writeBigInt64LE(BigInt(delta),45);
 return a;
}
function run(input,out,status=64) {
 const r=spawnSync(process.execPath,['wasm-turn.mjs','counter.wasm'],{input});
 if(out){assert.equal(r.status,0,r.stderr.toString());assert.deepEqual(r.stdout,out.subarray(0,45));}
 else{assert.equal(r.status,status,r.stderr.toString());assert.equal(r.stderr.length,0);assert.equal(r.stdout.length,0);}
}
run(frame(200,0),frame(200,0));
run(frame(200,1),frame(201,0));
run(frame(999999999,1),frame(1000000000,0));
run(frame(1000000000,1),null,65);run(frame(1,-1),null,65);
const x=frame(200,1);x[20]^=1;
run(x);run(frame(1,1).subarray(0,52));run(Buffer.alloc(54));
// A guest with a corrupt descriptor must fail even for malformed input.
const dir=mkdtempSync(join(tmpdir(),'atto-bad-guest-'));
try {
 const bytes=readFileSync('counter.wasm');
 const section=Buffer.from(WebAssembly.Module.customSections(
   new WebAssembly.Module(bytes),'atto.durable.state.v1')[0]);
 const offset=bytes.indexOf(section);
 assert(offset>=0);
 bytes[offset]^=1;
 const path=join(dir,'invalid.wasm');
 writeFileSync(path,bytes);
 const r=spawnSync(process.execPath,['wasm-turn.mjs',path],{input:x});
 assert.equal(r.status,1);
 assert.match(r.stderr.toString(),/ERR_ASSERTION/);
 assert.equal(r.stdout.length,0);
} finally {
 rmSync(dir,{recursive:true,force:true});
}
console.log('3 positive, 5 negative and 1 corrupt guest Rust/Wasm checks passed');
