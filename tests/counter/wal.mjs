import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const [dir,root,phase] = process.argv.slice(2);
const {compile_durable_counter_image:compile} =
  await import(pathToFileURL(root+'/src/durable-counter-image.mjs'));
const images=[null];
for (const extra of ['', 'state limit: int = 1000;']) {
  const c=compile(`define durable actor Counter as
    state count: int = 0;
    ${extra}
    receive(ActorMail<int> mail) -> void { self.count = self.count + mail.value; }
  end`);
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
function turn(id,delta=1,fail='',override={}) {
  const result=tx(()=>{
    const seen=db.prepare('SELECT * FROM receipts WHERE id=?').get(id);
    if(seen){assert.equal(seen.delta,delta,'conflicting retry');return seen.reply;}
    const s=state();
    const next=s.guest.apply_counter(s.snap,BigInt(delta));
    const [value]=s.guest.atto_decode_state_v1(next);
    const fence=x=>[x.epoch,x.rev,x.gen,id].map(word);
    gate(Buffer.of(s.gen),s.digest,...fence(s),...fence({...s,...override}),next,word(value));
    const update=db.prepare('UPDATE state SET snap=?,rev=rev+1 WHERE id=1 AND epoch=? AND rev=? AND gen=? AND digest=?');
    assert.equal(update.run(next,s.epoch,s.rev,s.gen,s.digest).changes,1);
    db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(id,delta,value);
    db.prepare('INSERT INTO outbox VALUES(?,?)').run(id,value);
    if(fail==='before') crash();
    return Number(value);
  });
  if(fail==='after') crash();
  return result;
}
if(phase==='first') {
  db.exec(`CREATE TABLE state(id INTEGER PRIMARY KEY CHECK(id=1),epoch INTEGER,rev INTEGER,gen INTEGER,digest BLOB,snap BLOB) STRICT;
    CREATE TABLE receipts(id INTEGER PRIMARY KEY,delta INTEGER,reply INTEGER) STRICT;
    CREATE TABLE outbox(id INTEGER PRIMARY KEY,value INTEGER) STRICT;`);
  db.prepare('INSERT INTO state VALUES(1,1,0,1,?,?)').run(images[1].digest,images[1].guest.atto_initial_state_v1());
  for(let i=1;i<=100;i++) assert.equal(turn(i),i);
} else if(phase==='during-upgrade'||phase==='upgrade') {
  tx(()=>{
    const s=state();
    assert.equal(s.gen,1);
    assert.deepEqual(s.values,[100n]);
    const b=images[2];
    gate(Buffer.of(0),s.digest,b.digest);
    assert.throws(()=>b.guest.atto_decode_state_v1(s.snap));
    const defaults=b.guest.atto_decode_state_v1(b.guest.atto_initial_state_v1());
    const next=b.guest.atto_encode_state_v1(s.values[0],defaults[1]);
    assert.deepEqual(b.guest.atto_decode_state_v1(next),[100n,1000n]);
    assert.equal(db.prepare('UPDATE state SET epoch=2,gen=2,digest=?,snap=? WHERE id=1 AND gen=1 AND rev=100 AND epoch=1').run(b.digest,next).changes,1);
    if(phase==='during-upgrade') crash();
  });
  assert.equal(turn(1),1);
  assert.throws(()=>turn(1,2),/conflicting retry/);
  for(const bad of [{epoch:1},{gen:1},{rev:99}])
    assert.throws(()=>turn(101,1,'',bad),/ABI admission/);
  for(let i=101;i<=199;i++) assert.equal(turn(i),i);
} else if(phase==='before-commit'||phase==='after-commit'){
  assert.equal(state().rev,199);
  assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n,199);
  turn(200,1,phase==='before-commit'?'before':'after');
} else {
  assert.equal(phase,'recover');
  assert.equal(state().rev,200);
  assert.deepEqual(state().values,[200n,1000n]);
  for(let i=1;i<=200;i++) assert.equal(turn(i),i);
  assert.equal(state().rev,200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM receipts JOIN outbox USING(id) WHERE id=reply AND reply=value').get().n,200);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  writeFileSync(dir+'/snapshot',state().snap);
}
db.close();
