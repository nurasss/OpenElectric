import { bigDoc } from '../src/core/demo';
import { runChecks } from '../src/core/checks';
import { buildNetlist } from '../src/core/netlist';

const doc = bigDoc();
const out: number[] = [];
for (let i = 0; i < 33; i++) {
  const t = performance.now();
  runChecks(doc, buildNetlist(doc));
  if (i >= 3) out.push(performance.now() - t);
}
console.log(JSON.stringify(out));
