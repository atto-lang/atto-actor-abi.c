// Exact fixture bridge for old scalar emitters. Never accept user programs.
// The single writer in the broker owns the whole synchronous turn.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function adapt(counter,checkpoint){
  if(counter!==`define durable actor Counter as
  state {
    let int count: 0;
  }
  receive(ActorMail<int> mail): void using state.write {
    self.handle_state(critical-write |s| -> { s.count += mail.value; });
  }
end
` || checkpoint!==`define durable actor Counter as
  state {
    let int count: 0;
    let int limit: 1000;
  }
end
`)
    throw new Error('E_UNSUPPORTED_COUNTER_FIXTURE');
  const count='define durable actor Counter as state count: int = 0; ';
  const limit='state limit: int = 1000; ';
  const turn='receive(ActorMail<int> mail) -> void { self.count = self.count + mail.value; } end';
  return {transition:count+turn,codec:count+limit+'end',upgraded:count+limit+turn};
}

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
export const inputs=adapt(read('Counter.atto'),read('Checkpoint.atto'));
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  writeFileSync('scalar-counter.atto',inputs.transition);
  writeFileSync('scalar-checkpoint.atto',inputs.codec);
}
