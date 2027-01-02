import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

export const registry=JSON.parse(readFileSync(new URL('compilers.json',import.meta.url)));
const required=['cranelift','forge','graal','java','js','llvm','net','rs'];
const profiles={
  native:['cranelift','forge','js'],
  forge:['forge','java','js','llvm'],
  jvm:['cranelift','forge','java','js','llvm'],
  wasm:['forge','java','js','llvm','rs'],
  seven:['cranelift','forge','java','js','llvm','net','rs'],
  split:['forge','graal','java','js','llvm'],
  all:required
};

export function validateRegistry(rows){
  const groups={
    required,
    unqualified:['atto','c','hdl','realtime','rust','wasmtime'],
    scaffold:['compcert','gcc','haskell','lean','mlir','ocaml','qbe','zig'],
    excluded:['mini']
  };
  for(const [status,names] of Object.entries(groups)){
    assert.deepEqual(rows.filter(r=>r.status===status).map(r=>r.name).sort(),names,status);
  }
  const java=rows.find(r=>r.name==='java'),graal=rows.find(r=>r.name==='graal');
  assert.notEqual(java.commit,graal.commit,'Java and Graal need distinct revisions');
  for(const row of rows){
    assert(Object.hasOwn(groups,row.status));
    const pinned=row.status==='required';
    assert.deepEqual(Object.keys(row).sort(),pinned?['commit','name','status']:['name','status']);
    if(pinned)assert.match(row.commit,/^[0-9a-f]{40}$/);
  }
}

export function coverage(profile,frames,pairs,modes){

  validateRegistry(registry);
  assert(Object.hasOwn(profiles,profile));
  const names=profiles[profile];
  assert.deepEqual(Object.keys(frames).sort(),names);
  for(const name of names)assert.equal(frames[name],65,name);
  assert.deepEqual(Object.keys(modes).sort(),names);
  for(const name of names){
    const allowed={
      js:['node-module'], llvm:['native-object'], forge:['native-cpp'], cranelift:['native-object'],
      net:['nativeaot'], rs:['node-wasm'], java:['direct-jvm-jar','direct-native-image'],
      graal:['truffle-jvm-interpreter-only','truffle-jvm-optimizing','truffle-native-image-interpreter-only','truffle-native-image-optimizing']
    };
    assert(allowed[name].includes(modes[name]),name+' mode');
  }
  const expected=names.flatMap(from=>names.map(to=>from+'->'+to));
  assert.deepEqual([...pairs].sort(),expected.sort());
  return {suite:'durable-counter-v1',profile,frames,pairs,modes,fullGuestAOT:'NOT_EXECUTED'};
}
