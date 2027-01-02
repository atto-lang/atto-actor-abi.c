import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inputs} from './adapter.mjs';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');

test('both broker images have the same guarded handler and the upgrade adds only limit',()=>{
  assert.equal(inputs.upgraded,inputs.transition.replace('    receive(', '    state limit: int = 1000;\n    receive('));
  assert.equal(inputs.codec,inputs.upgraded.slice(0,inputs.upgraded.indexOf('    receive('))+'end\n');
  for(const src of [inputs.transition,inputs.upgraded,inputs.block]){
    assert.match(src,/^define durable actor Counter as/);
    assert.match(src,/self\.handle_state\(critical-write/);
    assert.doesNotMatch(src,/self\.count|load_state|save_state/);
  }
});

if(process.env.ATTO_CONTRACTS){
  const root=process.env.ATTO_CONTRACTS;
  const file=path=>readFileSync(root+'/'+path,'utf8');
  test('broker bytes and guarded block follow their respective pinned contracts',()=>{
    assert.equal(inputs.transition,file('atto-platform-conformance/fixtures/actors/persistence/durable_counter_broker_v1.atto'));
    const guard=/self\.handle_state\(critical-write \|s\| -> \{\s*set s\.count \+= mail\.value;\s*\}\);/;
    assert.match(inputs.block,guard);
    assert.match(inputs.block,/receive\(ActorMail<int> mail\): void using state\.write/);
    assert.match(file('atto-spec/language/actor-attached-state-and-lifecycle-v1.md'),guard);
    assert.match(file('atto-spec/spec/22-persistent-actors-and-storage.md'),/define durable actor Counter as/);
    const registry=JSON.parse(file('atto-platform-conformance/contracts/actor-attached-state-v1.json'));
    const cases=new Map(registry.required_cases.map(c=>[c.id,c]));
    for(const id of ['direct_field','read_guard_write','missing_write_effect','await_inside_guard','state_view_escape']){
      assert.equal(cases.get(id).expected,'COMPILE_REJECT_WITH_NO_GUEST_ARTIFACT');
    }
  });

  test('actor and hosted std are separate profiles over core and alloc',async()=>{
    const dir=root+'/atto-common-source';
    const {inspectAtto,validateLibraryLayers,readLibraryTree,planLibraryImports}=await import(dir+'/src/library-layers.mjs');
    const manifest=JSON.parse(file('atto-common-source/contracts/library-layers-v1.json'));
    const tree=readLibraryTree(dir);
    const result=validateLibraryLayers(manifest,tree);
    assert.equal(result.structuralAdmission,true);
    assert.deepEqual(result.profiles,{core:['core'],alloc:['core','alloc'],std:['core','alloc','std'],actor:['core','alloc','actor']});
    for(const src of [...Object.values(inputs),read('Checkpoint.atto')]){
      assert.deepEqual(inspectAtto(src,'actor'),[]);
      for(const layer of ['core','alloc','std'])
        assert.throws(()=>inspectAtto(src,layer),/E_LIBRARY_RUNTIME/);
    }
    assert.deepEqual(inspectAtto(read('Ledger.atto'),'core'),[]);
    assert.throws(()=>inspectAtto('new Box();','core'),/E_LIBRARY_ALLOCATION/);
    for(const layer of ['core','alloc','actor'])
      assert.throws(()=>inspectAtto('stdio.println(1);',layer),/E_LIBRARY_HOST/);
    const roots=['stdlib/actor/deployment.atto','stdlib/actor/code_lease.atto'];
    const plan=(profile,paths,grants=[])=>planLibraryImports(manifest,tree,profile,paths,grants);
    const admitted=plan('actor',roots,['allocator']);
    assert.deepEqual(admitted.ordered,['stdlib/core/deploy_route.atto',...roots]);
    assert.deepEqual(admitted.required,['allocator']);
    assert.equal(admitted.execution,'NOT_EXECUTED');
    assert.throws(()=>plan('actor',roots),/E_LIBRARY_CAPABILITY/);
    assert.throws(()=>plan('std',roots,['allocator']),/E_LIBRARY_LAYER/);
    assert.throws(()=>plan('actor',['stdlib/std/distributed/transaction.atto']),/E_LIBRARY_LAYER/);
    const noAllocator=structuredClone(manifest);
    noAllocator.sources.find(s=>s.path==='stdlib/alloc/box.atto').capabilities=[];
    assert.throws(()=>validateLibraryLayers(noAllocator,tree),/E_LIBRARY_CAPABILITY/);
  });
}
