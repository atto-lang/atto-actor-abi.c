// Read literal fixtures. No rewriting or removal of the guarded receive.
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
export const inputs=Object.freeze({
  transition:read('Broker.atto'),
  upgraded:read('BrokerV2.atto'),
  codec:read('BrokerSchema.atto'),
  block:read('Counter.atto')
});
