/** PERF-02/03: 3 разогрева, 30 измерений, p95. Нужен запущенный интерфейс: node scripts/perf.mjs URL */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:5181';
const stat = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return {
    n: s.length,
    median: Math.round(s[Math.floor(s.length / 2)]),
    p95: Math.round(s[Math.ceil(s.length * 0.95) - 1]),
  };
};
const browser = await chromium.launch({ channel: process.env.OEL_CHANNEL ?? 'chrome' });
const out = {};
const fresh = () => browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'ru-RU' });

const cold = [];
for (let i = 0; i < 10; i++) {
  const c = await fresh();
  const p = await c.newPage();
  const t = performance.now();
  await p.goto(url);
  await p.getByTestId('save-state').waitFor();
  cold.push(performance.now() - t);
  await c.close();
}
out['Холодный старт пустого редактора, мс (предел 5000)'] = stat(cold);

const ctx = await fresh();
const page = await ctx.newPage();
await page.goto(url);
await page.getByTestId('save-state').waitFor();
const load = (file) =>
  page
    .locator('header input[type=file]')
    .setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: readFileSync(file) });
await load('fixtures/large.json');
await page.getByText('Устройства (2000)').waitFor();
// Команда → кадр с видимым подтверждением, на схеме 50 листов и 2000 устройств.
const ack = await page.evaluate(async () => {
  const svg = document.querySelector('.paper svg');
  document.querySelectorAll('.tree details')[1].querySelector('li button').click();
  await new Promise((r) => setTimeout(r, 500));
  const res = [];
  for (let i = 0; i < 33; i++) {
    const before = document.querySelector('.symbol.on').getAttribute('transform');
    const t = performance.now();
    svg.dispatchEvent(
      new KeyboardEvent('keydown', { key: i % 2 ? 'ArrowLeft' : 'ArrowRight', bubbles: true }),
    );
    while (document.querySelector('.symbol.on').getAttribute('transform') === before)
      await new Promise(requestAnimationFrame);
    res.push(performance.now() - t);
    await new Promise((r) => setTimeout(r, 60));
  }
  return res.slice(3);
});
out['Видимое подтверждение команды, мс (предел 150)'] = stat(ack);

const cdp = await ctx.newCDPSession(page);
const heap = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6;
};
const mem = [];
for (let i = 1; i <= 50; i++) {
  for (const f of ['fixtures/minimal.json', 'fixtures/relay.json']) {
    await load(f);
    await page.getByText(f.includes('relay') ? 'Устройства (7)' : 'Устройства (0)').waitFor();
  }
  if (i % 10 === 0) mem.push(Math.round((await heap()) * 10) / 10);
}
out['Память после 10…50 циклов открытия, МБ (рост ≤ 10% к 10-му)'] = {
  series: mem,
  growthPct: Math.round((mem[4] / mem[0] - 1) * 1000) / 10,
};
await browser.close();

const graph = JSON.parse(execFileSync('npx', ['vite-node', 'scripts/perf-graph.ts'], { encoding: 'utf8' }));
out['Полная проверка графа 50 листов / 2000 устройств, мс (предел 5000)'] = stat(graph);
const env = {
  date: new Date().toISOString(),
  cpu: cpus()[0].model,
  threads: cpus().length,
  ramGB: Math.round(totalmem() / 2 ** 30),
  os: release(),
  browser: browser.version(),
  viewport: '1920×1080',
};
writeFileSync('docs/qa/perf.json', JSON.stringify({ env, results: out }, null, 2) + '\n');
console.log(JSON.stringify(out, null, 1));
const g = Object.values(out);
if (g[0].p95 > 5000 || g[1].p95 > 150 || g[2].growthPct > 10 || g[3].p95 > 5000) process.exit(1);
