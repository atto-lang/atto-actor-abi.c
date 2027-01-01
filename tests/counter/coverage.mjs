import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

export const registry=JSON.parse(readFileSync(new URL('compilers.json',import.meta.url)));
const required=['cranelift','forge','java','js','llvm','net','rs'];
const profiles={
  native:['cranelift','forge','js'],
  forge:['forge','java','js','llvm'],
  jvm:['cranelift','forge','java','js','llvm'],
  wasm:['forge','java','js','llvm','rs'],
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
  for(const row of rows){
    assert(Object.hasOwn(groups,row.status));
    const pinned=row.status==='required';
    assert.deepEqual(Object.keys(row).sort(),pinned?['commit','name','status']:['name','status']);
    if(pinned)assert.match(row.commit,/^[0-9a-f]{40}$/);
  }
}

export function coverage(profile,frames,pairs){
  validateRegistry(registry);
  assert(Object.hasOwn(profiles,profile));
  const names=profiles[profile];
  assert.deepEqual(Object.keys(frames).sort(),names);
  for(const name of names)assert.equal(frames[name],65,name);
  const expected=names.flatMap(from=>names.map(to=>from+'->'+to));
  assert.deepEqual([...pairs].sort(),expected.sort());
  return {suite:'durable-counter-v1',profile,frames,pairs};
}
