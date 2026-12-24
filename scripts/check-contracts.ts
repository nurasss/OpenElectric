/** Контракты предыдущего выпуска читаются текущей версией. */
import { readdirSync, readFileSync } from 'node:fs';
import { validateEnvelope } from '../src/core/exchange';
import { parseDoc } from '../src/core/schema';

const dir = process.argv[2] ?? 'fixtures';
const read = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
for (const f of readdirSync(dir))
  if (f.endsWith('.json') && f !== 'expected-critical.json') parseDoc(read(f));
for (const f of readdirSync(`${dir}/exchange`)) validateEnvelope(read(`exchange/${f}`));
console.log(`Контракты прочитаны: ${dir}`);
