import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { bigDoc, demoDoc } from '../src/core/demo';
import { buildPdf } from '../src/core/pdf';
import { formatter, KEYS, LANGS, parseNum, translator, type Lang } from '../src/ui/i18n';

const font = new Uint8Array(readFileSync('public/fonts/NotoSans-Regular.ttf'));
describe('PDF', () => {
  test('листы, ведомости и рабочие перекрёстные ссылки', async () => {
    const d = { ...demoDoc(), name: 'Ә Ғ Қ Ң Ө Ұ Ү Һ І' };
    const pdf = await PDFDocument.load(await buildPdf(d, { t: translator('kk'), font, stamp: 'rev 1' }));
    expect(pdf.getTitle()).toBe(d.name);
    expect(pdf.getPageCount()).toBe(6);
    const refs = pdf.getPages().map((p) => p.ref.toString());
    const links = pdf.getPages().map((p) => {
      const a = p.node.Annots();
      return (a?.asArray() ?? []).map((r) => {
        const dest = pdf.context.lookup(r, PDFDict).lookup(PDFName.of('Dest'), PDFArray);
        return refs.indexOf(dest.get(0).toString());
      });
    });
    expect(links[0]).toEqual([1, 1]);
    expect(links[1].sort()).toEqual([0, 0, 0, 0]);
  });
  test('шрифт содержит буквы трёх языков', async () => {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit((await import('@pdf-lib/fontkit')).default);
    const set = new Set((await pdf.embedFont(font)).getCharacterSet());
    for (const c of 'ӘҒҚҢӨҰҮҺІәғқңөұүһіЁёЯ₸№»×−') expect([c, set.has(c.codePointAt(0)!)]).toEqual([c, true]);
  });
  test('выпуск крупной схемы отменяется безопасно', async () => {
    const stop = new AbortController();
    const p = buildPdf(bigDoc(), {
      t: translator('ru'),
      font,
      stamp: '',
      signal: stop.signal,
      onProgress: (n) => n === 3 && stop.abort(),
    });
    await expect(p).rejects.toThrow(/abort/i);
  });
});
describe('Языки', () => {
  test('каждая строка есть на трёх языках с теми же подстановками', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of KEYS) {
      const [ru, kk, en] = (Object.keys(LANGS) as Lang[]).map((l) =>
        translator(l)(k, new Proxy({}, { get: (_, p) => `{${String(p)}}` })),
      );
      for (const s of [ru, kk, en]) expect(s && s !== 'undefined', k).toBeTruthy();
      expect([vars(kk), vars(en)], k).toEqual([vars(ru), vars(ru)]);
    }
  });
  test('все ключи, упомянутые в коде, существуют', () => {
    const src = ['src/ui', 'src/core']
      .flatMap((d) =>
        readdirSync(d)
          .filter((f) => !f.startsWith('i18n'))
          .map((f) => readFileSync(`${d}/${f}`, 'utf8')),
      )
      .join('\n');
    const used = [...src.matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1]);
    const codes = [...readFileSync('src/core/checks.ts', 'utf8').matchAll(/add\('([A-Z_]+)'/g)].map(
      (m) => `i.${m[1]}`,
    );
    expect([...new Set([...used, ...codes])].filter((k) => !KEYS.includes(k))).toEqual([]);
  });
  test('десятичная запятая и даты Asia/Almaty', () => {
    expect([formatter('ru').m(11550), formatter('kk').m(11550), formatter('en').m(11550)]).toEqual([
      '11,55',
      '11,55',
      '11.55',
    ]);
    expect([parseNum('12,5'), parseNum('-0.5'), parseNum('1 000,25')]).toEqual([12.5, -0.5, 1000.25]);
    expect(parseNum('12abc')).toBeNaN();
    expect(formatter('ru').date('2026-12-24T20:30:00Z')).toContain('25.12.2026');
  });
});
