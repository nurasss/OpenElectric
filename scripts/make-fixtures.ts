/** Контрольные файлы: общие для тестов ядра, сервера и смежных команд. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { demoDoc, bigDoc } from '../src/core/demo';
import { canonical } from '../src/core/canonical';
import { makeEnvelope } from '../src/core/exchange';
import { newDoc, removePort } from '../src/core/ops';
import { criticalOf, runChecks } from '../src/core/checks';
import type { Doc } from '../src/core/model';
import { inbound } from '../tests/inbound';

/** Устойчивые ID, чтобы файлы воспроизводились побайтно. */
function stable(d: Doc): Doc {
  const map = new Map<string, string>();
  const s = canonical(d).replace(/\b(prj|art|sh|dev|sym|w|j|port|cab|asg)_[0-9a-f]{20}\b/g, (m, p) => {
    if (!map.has(m)) map.set(m, `${p}_demo_${map.size + 1}`);
    return map.get(m)!;
  });
  return JSON.parse(s.replace(/"at":"[^"]+"/g, '"at":"2026-12-24T00:00:00.000Z"'));
}
const dir = 'fixtures';
mkdirSync(`${dir}/exchange`, { recursive: true });
const save = (name: string, v: unknown) => writeFileSync(`${dir}/${name}.json`, canonical(v) + '\n');
const demo = stable(demoDoc());
const broken = removePort(demo, demo.ports[1].id);
const dup = { ...demo, devices: demo.devices.map((d) => ({ ...d, tag: 'K17' })) };
save('relay', demo);
save('relay-broken-port', broken);
save('minimal', stable(newDoc('Ә Ғ Қ Ң Ө Ұ Ү Һ І')));
save('large', stable(bigDoc()));
save('expected-critical', {
  relay: criticalOf(runChecks(demo))
    .map((i) => i.code)
    .sort(),
  'relay-broken-port': criticalOf(runChecks(broken))
    .map((i) => i.code)
    .sort(),
  'relay-duplicate-tags': criticalOf(runChecks(dup))
    .map((i) => i.code)
    .sort(),
});
save('relay-duplicate-tags', dup);
for (const id of ['X21', 'X28', 'X48']) save(`exchange/${id}`, inbound(demo, id));
for (const id of ['X22', 'X23', 'X24', 'X25', 'X49'])
  save(`exchange/${id}`, {
    ...makeEnvelope(demo, id, 1, `op_${id}_demo`),
    eventId: `evt_${id}_demo`,
    occurredAt: '2026-12-24T00:00:00Z',
  });
