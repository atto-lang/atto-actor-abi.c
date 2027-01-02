import {direct,truffle} from './jvm-workers.mjs';
import {inputs} from './adapter.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const [dir,root,phase,profile] = process.argv.slice(2);
const {compile_durable_counter_image:compile} =
  await import(pathToFileURL(root+'/src/durable-counter-image.mjs'));
const images=[null];
for(const source of [inputs.transition,inputs.upgraded]) {
  const c=compile(source);
  const digest=createHash('sha256').update(c.module_source).digest();
  const guest=await import('data:text/javascript;base64,'+Buffer.from(c.module_source).toString('base64'));
  images.push({digest,guest});
}
const word=n=>{const b=Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b;};
function gate(...parts) {
  const r=spawnSync(dir+'/gate',[],{input:Buffer.concat(parts)});
  if(r.error) throw r.error;
  assert.equal(r.signal,null);
  assert.equal(r.status,0,'ABI admission');
  return r.stdout;
}
function crash(){process.kill(process.pid,'SIGKILL');}
if (!phase) {
  for(const step of ['first','during-upgrade','upgrade','before-commit','after-commit','recover']) {
    const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),dir,root,step],{encoding:'utf8'});
    if(r.error) throw r.error;
    if(['during-upgrade','before-commit','after-commit'].includes(step))
      assert.equal(r.signal,'SIGKILL',r.stderr);
    else assert.equal(r.status,0,r.stderr);
  }
  console.log('PASS compiled Counter 100 + 100, 3 SIGKILLs, 200 receipts and outbox rows, stale fences rejected');
  process.exit(0);
}
const db=new DatabaseSync(dir+'/state.db');
assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode,'wal');
db.exec('PRAGMA synchronous=FULL');
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {const result=fn(); db.exec('COMMIT'); return result;}
  catch(e){if(db.isTransaction) db.exec('ROLLBACK');throw e;}
}
function state(){
  const s=db.prepare('SELECT * FROM state WHERE id=1').get();
  const image=images[s.gen];
  assert.deepEqual(Buffer.from(s.digest),image.digest);
  return {...s,guest:image.guest,values:image.guest.atto_decode_state_v1(s.snap)};
}
function publish(s,next,id,delta,value) {
    const update=db.prepare('UPDATE state SET snap=?,rev=rev+1 WHERE id=1 AND epoch=? AND rev=? AND gen=? AND digest=?');
    assert.equal(update.run(next,s.epoch,s.rev,s.gen,s.digest).changes,1,'stale publication');
    db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(id,delta,value);
    db.prepare('INSERT INTO outbox VALUES(?,?)').run(id,value);
}
function owned(owner) {
  const s=state();
  assert(owner && s.gen===owner.gen && s.epoch===owner.epoch &&
    Buffer.from(s.digest).equals(owner.digest),'stale owner');
  return s;
}
function turn(id,delta=1,fail='',override={},owner) {
  const result=tx(()=>{
    const s=owned(owner);
    const seen=db.prepare('SELECT * FROM receipts WHERE id=?').get(id);
    if(seen){assert.equal(seen.delta,delta,'conflicting retry');return seen.reply;}
    const next=s.guest.apply_counter(s.snap,BigInt(delta));
    const [value]=s.guest.atto_decode_state_v1(next);
    const fence=x=>[x.epoch,x.rev,x.gen,id].map(word);
    gate(Buffer.of(s.gen),s.digest,...fence(s),...fence({...s,...override}),next,word(value));
    publish(s,next,id,delta,value);
    if(fail==='before') crash();
    return Number(value);
  });
  if(fail==='after') crash();
  return result;
}
// A generation is an activation slot, not a schema or an artifact ID.
// The broker selects the worker from a fixed table, never from guest data.
function worker(command,args,files) {
  const hash=createHash('sha256');
  for (const name of files) {
    const bytes=readFileSync(dir+'/'+name);
    hash.update(word(bytes.length)).update(bytes);
  }
  const run=(snap,delta)=>{
    const r=spawnSync(command,args,{input:Buffer.concat([snap,word(delta)]),timeout:15000});
    if(r.error) throw r.error;
    assert.equal(r.signal,null);
    assert.equal(r.status,0,'worker rejection');
    return new Uint8Array(r.stdout);
  };
  const codec=images[2].guest;
  return {digest:hash.digest(),preflight:snap=>run(snap,0),guest:{
    atto_decode_state_v1:codec.atto_decode_state_v1,
    apply_counter(snap,delta) {
      assert(delta>0n);
      const next=run(snap,delta);
      assert.deepEqual(next,codec.apply_counter(snap,delta));
      return next;
    }
  }};
}
function claim(prior,target,abort=false) {
  const candidate=images[target];
  const read=candidate.preflight ?? (snap=>candidate.guest.atto_encode_state_v1(
    ...candidate.guest.atto_decode_state_v1(snap)));
  const corrupt=prior.snap.slice();
  corrupt[20]^=1;
  assert.throws(()=>read(corrupt));
  assert.deepEqual(read(prior.snap),prior.snap);
  tx(()=>{
    const change=db.prepare('UPDATE state SET gen=?, epoch=epoch+1, digest=? WHERE id=1 AND gen=? AND epoch=? AND rev=? AND digest=? AND snap=?');
    const args=[target,candidate.digest,prior.gen,prior.epoch,prior.rev,prior.digest,prior.snap];
    assert.equal(change.run(...args).changes,1);
    assert.equal(change.run(...args).changes,0,'duplicate claim');
    if(abort) crash();
  });
}
function child(step,signal=null) {
  const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),dir,root,step,profile??'default'],{encoding:'utf8',timeout:180000});
  if(r.error) throw r.error;
  assert.equal(r.signal,signal,r.stderr);
  assert.equal(r.status,signal?null:0,r.stderr);
}
const staleID=9001;
if (phase==='handoff' || phase.startsWith('owner-')) {
  images[3]=worker(dir+'/native-turn',[],['native-turn']);
  images[4]=images[2];
  const jvm=spec=>worker(spec.command,spec.args,spec.files);
  images[5]=jvm(direct(dir));
  const split=process.env.ATTO_GRAAL_ROOT;
  if(split)images[14]=jvm(truffle(dir));
  images[6]=images[2];
  const extra=process.env.ATTO_NET_WORKER;
  if(extra) {
    images[7]=worker(dir+'/net-turn',[],['net-turn']);
    images[8]=images[2];
  }
  const wasm=profile==='wasm';
  if(wasm) {
    images[9]=worker(process.execPath,[dir+'/wasm-turn.mjs',dir+'/counter.wasm'],
      ['wasm-turn.mjs','counter.wasm']);
    images[10]=images[2];
  }
  const pair=process.env.ATTO_NATIVE_PAIR==='1';
  const extended=pair || process.env.ATTO_FORGE_ONLY==='1';
  if(extended) {
    images[11]=worker(dir+'/forge-turn',[],['forge-turn']);
    if(pair) images[12]=worker(dir+'/cl-turn',[],['cl-turn']);
    images[13]=images[2];
  }
  const activation=(gen,epoch)=>({gen,epoch,digest:images[gen].digest});
  const initial=activation(2,2);
  const native=activation(3,3);
  const restarted=activation(3,4);
  const returned=activation(4,5);
  const java=activation(5,6);
  const graal=split && activation(14,java.epoch+1);
  const priorJvm=graal||java;
  const final=activation(6,priorJvm.epoch+1);
  const net=extra && activation(7,final.epoch+1);
  const home=extra && activation(8,final.epoch+2);
  const last=extra?home:final;
  const wasmOwner=wasm && activation(9,last.epoch+1);
  const jsAgain=wasm && activation(10,last.epoch+2);
  const start=extra?403:401;
  const beforePair=wasm?jsAgain:last;
  const prefix=start+(wasm?2:0);
  const forge=extended && activation(11,beforePair.epoch+1);
  const cl=pair && activation(12,beforePair.epoch+2);
  const back=extended && activation(13,beforePair.epoch+(pair?3:2));
  if(phase==='owner-forge') {
    claim(owned(beforePair),11);
    assert.equal(turn(prefix,1,'',{},forge),prefix);
    turn(prefix+1,1,'after',{},forge);
  } else if(phase==='owner-cl') {
    claim(owned(forge),12);
    assert.equal(turn(prefix+1,1,'',{},cl),prefix+1);
    assert.equal(turn(prefix+2,1,'',{},cl),prefix+2);
  } else if(phase==='owner-back') {
    claim(owned(pair?cl:forge),13);
    const previous=prefix+(pair?2:1);
    assert.equal(turn(previous,1,'',{},back),previous);
    assert.equal(turn(previous+1,1,'',{},back),previous+1);
  } else if(phase==='owner-wasm') {
    assert(wasm);
    claim(owned(last),9);
    assert.equal(turn(start,1,'',{},wasmOwner),start);
    assert.equal(turn(start+1,1,'',{},wasmOwner),start+1);
  } else if(phase==='owner-wasm-return') {
    assert(wasm);
    claim(owned(wasmOwner),10);
    assert.equal(turn(start+1,1,'',{},jsAgain),start+1);
    assert.equal(turn(start+2,1,'',{},jsAgain),start+2);
  } else if(phase==='owner-claim') {
    claim(owned(initial),3);
  } else if(phase==='owner-commit') {
    assert.equal(owned(native).rev,200);
    turn(201,1,'after',{},native);
  } else if(phase==='owner-replay') {
    const prior=owned(native);
    assert.equal(prior.rev,201);
    claim(prior,3);
    assert.throws(()=>turn(201,1,'',{},native),/stale owner/);
    assert.throws(()=>turn(staleID,1,'',{},native),/stale owner/);
    for(let i=1;i<=201;i++) assert.equal(turn(i,1,'',{},restarted),i);
    assert.throws(()=>turn(201,2,'',{},restarted),/conflicting retry/);
    for(let i=202;i<=300;i++) assert.equal(turn(i,1,'',{},restarted),i);
  } else if(phase==='owner-abort'||phase==='owner-return') {
    claim(owned(restarted),4,phase==='owner-abort');
    crash();
  } else if(phase==='owner-java') {
    claim(owned(returned),5);
    for(let i=302;i<=(split?399:400);i++) assert.equal(turn(i,1,'',{},java),i);
  } else if(phase==='owner-graal') {
    assert(split);
    claim(owned(java),14);
    assert.equal(turn(399,1,'',{},graal),399);
    assert.throws(()=>turn(399,2,'',{},graal),/conflicting retry/);
    turn(400,1,'after',{},graal);
  } else if(phase==='owner-finish') {
    claim(owned(priorJvm),6);
    for(let i=1;i<=400;i++) assert.equal(turn(i,1,'',{},final),i);
    assert.equal(turn(401,1,'',{},final),401);
  } else if(phase==='owner-extra') {
    assert(extra);
    claim(owned(final),7);
    assert.equal(turn(402,1,'',{},net),402);
  } else if(phase==='owner-home') {
    assert(extra);
    claim(owned(net),8);
    assert.equal(turn(402,1,'',{},home),402);
    assert.equal(turn(403,1,'',{},home),403);
  } else {
    assert.equal(phase,'handoff');
    const prior=owned(initial);
    const pending=prior.guest.apply_counter(prior.snap,7n);
    const fence=s=>[s.epoch,s.rev,s.gen,staleID].map(word);
    gate(Buffer.of(2),prior.digest,...fence(prior),...fence(prior),pending,word(207));
    child('owner-claim');
    const current=owned(native);
    assert.equal(current.rev,prior.rev);
    assert.deepEqual(current.snap,prior.snap);
    const admit=s=>gate(Buffer.of(3),current.digest,...fence(current),...fence(s),pending,word(207));
    admit(current);
    assert.throws(()=>admit({...current,epoch:prior.epoch}),/ABI admission/);
    assert.throws(()=>admit(prior),/ABI admission/);
    const stale=(s=prior)=>tx(()=>publish(s,pending,staleID,7,207n));
    for (const key of ['epoch','gen','digest','rev']) {
      const bad={...current,[key]:key==='rev'?prior.rev-1:prior[key]};
      assert.throws(()=>stale(bad),/stale publication/);
    }
    assert.throws(stale,/stale publication/);
    child('owner-commit','SIGKILL');
    assert.throws(stale,/stale publication/);
    child('owner-replay');
    const before=owned(restarted);
    assert.equal(before.rev,300);
    child('owner-abort','SIGKILL');
    assert.deepEqual(owned(restarted).snap,before.snap);
    child('owner-return','SIGKILL');
    assert.deepEqual(owned(returned).snap,before.snap);
    for(const old of [initial,restarted]) assert.throws(()=>turn(staleID,1,'',{},old),/stale owner/);
    assert.equal(turn(301,1,'',{},returned),301);
    child('owner-java');
    if(split){
      assert.equal(owned(java).rev,399);
      child('owner-graal','SIGKILL');
      assert.throws(()=>turn(399,1,'',{},java),/stale owner/);
    }
    assert.equal(owned(priorJvm).rev,400);
    child('owner-finish');
    if(split)assert.throws(()=>turn(400,1,'',{},graal),/stale owner/);
    for(const old of [returned,java]) assert.throws(()=>turn(staleID,1,'',{},old),/stale owner/);
    if(extra) {
      child('owner-extra');
      assert.throws(()=>turn(staleID,1,'',{},final),/stale owner/);
      child('owner-home');
      assert.throws(()=>turn(staleID,1,'',{},net),/stale owner/);
    }
    if(wasm) {
      child('owner-wasm');
      assert.throws(()=>turn(start,1,'',{},last),/stale owner/);
      child('owner-wasm-return');
      assert.throws(()=>turn(start+1,1,'',{},wasmOwner),/stale owner/);
    }
    if(extended) {
      child('owner-forge','SIGKILL');
      assert.throws(()=>turn(prefix,1,'',{},beforePair),/stale owner/);
      if(pair)child('owner-cl');
      child('owner-back');
      assert.throws(()=>turn(prefix+1,1,'',{},forge),/stale owner/);
      if(pair)assert.throws(()=>turn(prefix+2,1,'',{},cl),/stale owner/);
    }
    const total=prefix+(pair?3:extended?2:0);
    if(process.env.ATTO_REQUIRE_FIVE_GUESTS==='1') {
      assert(extra && wasm,'both NativeAOT and Wasm are required');
      assert.equal(prefix,405);
    }
    if(process.env.ATTO_REQUIRE_SEVEN_GUESTS==='1') {
      assert(extra && wasm && pair);
      assert.equal(total,408);
    }
    if(process.env.ATTO_REQUIRE_EIGHT_GUESTS==='1'){
      assert(split && extra && wasm && pair);
      assert.equal(total,408);
    }
    const end=owned(extended?back:beforePair);
    assert.equal(end.rev,total);
    assert.deepEqual(end.values,[BigInt(total),1000n]);
    for(const table of ['receipts','outbox']) {
      const rows=db.prepare('SELECT id FROM '+table+' ORDER BY id').all();
      assert.deepEqual(rows.map(x=>x.id),Array.from({length:total},(_,i)=>i+1));
    }
    assert.equal(db.prepare('SELECT count(*) AS n FROM receipts JOIN outbox USING(id) WHERE id=reply AND reply=value AND delta=1').get().n,total);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    console.log('PASS JS → LLVM → JS → Java →',split?'Truffle → JS':'JS','fenced restart and two claim crashes;',total,'commits',extra?'(external worker enabled)':'',wasm?'(Rust/Wasm round trip)':'',pair?'(Forge → Cranelift → JS)':extended?'(Forge → JS)':'');
  }
} else {
  const gen=phase==='first'?1:2;
  const binding={gen,epoch:gen,digest:images[gen].digest};
  const local=(id,delta,fail,override)=>turn(id,delta,fail,override,binding);
  if(phase==='first') {
    db.exec(`CREATE TABLE state(id INTEGER PRIMARY KEY CHECK(id=1),epoch INTEGER,rev INTEGER,gen INTEGER,digest BLOB,snap BLOB) STRICT;
      CREATE TABLE receipts(id INTEGER PRIMARY KEY,delta INTEGER,reply INTEGER) STRICT;
      CREATE TABLE outbox(id INTEGER PRIMARY KEY,value INTEGER) STRICT;`);
    db.prepare('INSERT INTO state VALUES(1,1,0,1,?,?)').run(images[1].digest,images[1].guest.atto_initial_state_v1());
    for(let i=1;i<=100;i++) assert.equal(local(i),i);
  } else if(phase==='during-upgrade'||phase==='upgrade') {
    tx(()=>{
      const s=state();
      assert.equal(s.gen,1);
      assert.deepEqual(s.values,[100n]);
      const b=images[2];
      assert.throws(()=>b.guest.atto_decode_state_v1(s.snap));
      const defaults=b.guest.atto_decode_state_v1(b.guest.atto_initial_state_v1());
      const result=gate(Buffer.of(0),s.digest,b.digest,word(s.values[0]),word(defaults[1]));
      assert.equal(result.length,16);
      const next=b.guest.atto_encode_state_v1(result.readBigInt64LE(0),result.readBigInt64LE(8));
      assert.deepEqual(b.guest.atto_decode_state_v1(next),[100n,1000n]);
      assert.equal(db.prepare('UPDATE state SET epoch=2,gen=2,digest=?,snap=? WHERE id=1 AND gen=1 AND rev=100 AND epoch=1').run(b.digest,next).changes,1);
      if(phase==='during-upgrade') crash();
    });
    assert.equal(local(1),1);
    assert.throws(()=>local(1,2),/conflicting retry/);
    for(const bad of [{epoch:1},{gen:1},{rev:99}])
      assert.throws(()=>local(101,1,'',bad),/ABI admission/);
    for(let i=101;i<=199;i++) assert.equal(local(i),i);
  } else if(phase==='before-commit'||phase==='after-commit'){
    assert.equal(state().rev,199);
    assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n,199);
    local(200,1,phase==='before-commit'?'before':'after');
  } else {
    assert.equal(phase,'recover');
    assert.equal(state().rev,200);
    assert.deepEqual(state().values,[200n,1000n]);
    for(let i=1;i<=200;i++) assert.equal(local(i),i);
    assert.equal(state().rev,200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM receipts JOIN outbox USING(id) WHERE id=reply AND reply=value').get().n,200);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    writeFileSync(dir+'/snapshot',state().snap);
  }
}
db.close();
