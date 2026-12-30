import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adapt,inputs} from './adapter.mjs';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const counter=read('Counter.atto'),checkpoint=read('Checkpoint.atto');
test('closed durable turn rejects unsafe or unsupported fixture changes',()=>{
  for(const [before,after] of [
    ['durable','persistent'],['using state.write',''],['critical-write','critical-read'],
    ['s.count','self.count'],['mail.value','await mail.value'],['let int','val int'],
    ['s.count += mail.value;', 'return s;'],['end','save_state(): void {} end']
  ]){
    assert.throws(()=>adapt(counter.replace(before,after),checkpoint),/E_UNSUPPORTED/);
  }
  assert.throws(()=>adapt(counter,checkpoint.replace('1000','0')),/E_UNSUPPORTED/);
  assert.throws(()=>adapt(inputs.transition,checkpoint),/E_UNSUPPORTED/);
});

if(process.env.ATTO_CONTRACTS){
  const root=process.env.ATTO_CONTRACTS;
  const file=path=>readFileSync(root+'/'+path,'utf8');
  test('guarded shape and persistence match the pinned targets',()=>{
    const registry=JSON.parse(file('atto-platform-conformance/contracts/actor-attached-state-v1.json'));
    const cases=new Map(registry.required_cases.map(c=>[c.id,c]));
    const inline=cases.get('inline_counter');
    assert.equal(inline.expected,'COMPILE_ACCEPT_THEN_EXECUTION_GATED');
    const source=file('atto-platform-conformance/'+inline.path);
    const guard=/self\.handle_state\(critical-write \|s\| -> \{\s*s\.count \+= mail\.value;\s*\}\);/;
    assert.match(source,guard);
    assert.match(counter,guard);
    for(const id of ['direct_field','read_guard_write','missing_write_effect','await_inside_guard','state_view_escape']){
      const c=cases.get(id);
      assert.equal(c.expected,'COMPILE_REJECT_WITH_NO_GUEST_ARTIFACT');
      assert.throws(()=>adapt(file('atto-platform-conformance/'+c.path),checkpoint),/E_UNSUPPORTED/);
    }
    assert.match(file('atto-spec/language/actor-persistence-v1.md'),/define durable actor Counter as/);
    assert.match(file('atto-spec/language/actor-attached-state-and-lifecycle-v1.md'),guard);
  });

  test('shared library inventory keeps actors outside core, alloc and std',async()=>{
    const dir=root+'/atto-common-source';
    const {inspectAtto,validateLibraryLayers,readLibraryTree}=await import(dir+'/src/library-layers.mjs');
    const manifest=JSON.parse(file('atto-common-source/contracts/library-layers-v1.json'));
    const result=validateLibraryLayers(manifest,readLibraryTree(dir));
    assert.equal(result.structuralAdmission,true);
    assert.deepEqual(result.profiles,{core:['core'],alloc:['core','alloc'],std:['core','alloc','std']});
    for(const layer of ['core','alloc','std']){
      for(const src of [counter,checkpoint,inputs.transition,inputs.codec,inputs.upgraded])
        assert.throws(()=>inspectAtto(src,layer),/E_LIBRARY_RUNTIME/);
    }
    assert.deepEqual(inspectAtto(read('Ledger.atto'),'core'),[]);
    assert.throws(()=>inspectAtto('new Box();','core'),/E_LIBRARY_ALLOCATION/);
    for(const layer of ['core','alloc'])
      assert.throws(()=>inspectAtto('stdio.println(1);',layer),/E_LIBRARY_HOST/);
    const noAllocator=structuredClone(manifest);
    const box=noAllocator.sources.find(s=>s.path==='stdlib/alloc/box.atto');
    box.capabilities=[];
    assert.throws(()=>validateLibraryLayers(noAllocator,readLibraryTree(dir)),/E_LIBRARY_CAPABILITY/);
  });
}
