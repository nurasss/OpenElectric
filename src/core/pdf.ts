import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Doc, Prim, Pt } from './model';
import { rotate, SHEET, wirePath } from './geometry';
import { mainSymbol } from './exchange';
import { buildNetlist } from './netlist';
import { reportTable, type ReportKind } from './reports';

const K = 72 / 25.4;
const ink = rgb(0.08, 0.15, 0.22);
const blue = rgb(0.08, 0.32, 0.62);

export interface PdfOptions {
  t: (key: string) => string;
  font: Uint8Array;
  /** Подпись выпуска: ревизия и состояние. */
  stamp: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}
/** Книга схем: листы со ссылками, затем ведомость, сети, матрица выводов и кабельный журнал. */
export async function buildPdf(doc: Doc, o: PdfOptions): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(o.font, { subset: false });
  pdf.setTitle(doc.name);
  pdf.setProducer('OpenElectric');
  const sheets = [...doc.sheets].sort((a, b) => a.no - b.no);
  const pages = new Map(sheets.map((s) => [s.id, pdf.addPage([SHEET.w * K, SHEET.h * K])]));
  const tag = new Map(doc.devices.map((d) => [d.id, d.tag]));
  const defs = new Map(doc.library.symbols.map((s) => [s.id, s]));
  const ports = new Map(doc.ports.map((p) => [p.id, p]));
  const nos = new Map(sheets.map((s) => [s.id, s.no]));
  const total = sheets.length + 4;
  let done = 0;
  const step = async () => {
    o.onProgress?.(++done, total);
    await new Promise((r) => setTimeout(r));
    o.signal?.throwIfAborted();
  };
  for (const s of sheets) {
    const page = pages.get(s.id)!;
    const P = (p: Pt) => ({ x: p.x * K, y: (SHEET.h - p.y) * K });
    const line = (a: Pt, b: Pt, w = 0.8) =>
      page.drawLine({ start: P(a), end: P(b), thickness: w, color: ink });
    const text = (str: string, at: Pt, mm: number, color = ink, center = false) => {
      const size = mm * K;
      const p = P(at);
      const clean = printable(font, str);
      page.drawText(clean, {
        x: center ? p.x - font.widthOfTextAtSize(clean, size) / 2 : p.x,
        y: p.y,
        size,
        font,
        color,
      });
    };
    const link = (at: Pt, w: number, h: number, target: PDFPage) => {
      const p = P({ x: at.x, y: at.y + h });
      const ref = pdf.context.register(
        pdf.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Border: [0, 0, 0],
          Rect: [p.x, p.y, p.x + w * K, p.y + h * K],
          Dest: [target.ref, 'Fit'],
        }),
      );
      page.node.addAnnot(ref);
    };
    page.drawRectangle({
      x: 10 * K,
      y: 10 * K,
      width: (SHEET.w - 20) * K,
      height: (SHEET.h - 20) * K,
      borderColor: ink,
      borderWidth: 1,
    });
    text(
      `${doc.name} · ${t2(o, 'sheet')} ${s.no}${s.title ? ` · ${s.title}` : ''} · ${o.stamp}`,
      { x: 14, y: SHEET.h - 13 },
      4,
    );
    for (const w of doc.wires.filter((x) => x.sheetId === s.id)) {
      const path = wirePath(doc, w);
      for (let i = 1; i < path.length; i++) line(path[i - 1], path[i]);
    }
    for (const j of doc.junctions.filter((x) => x.sheetId === s.id))
      page.drawCircle({ ...P(j), size: 1.2 * K, color: ink });
    for (const p of doc.ports.filter((x) => x.sheetId === s.id)) {
      const peer = ports.get(p.peerId ?? '');
      page.drawCircle({ ...P(p), size: 1.5 * K, borderColor: blue, borderWidth: 1 });
      text(`${p.label} » ${peer ? nos.get(peer.sheetId) : '?'}`, { x: p.x + 3, y: p.y - 2 }, 3.5, blue);
      if (peer) link({ x: p.x - 3, y: p.y - 6 }, 26, 9, pages.get(peer.sheetId)!);
    }
    for (const i of doc.symbols.filter((x) => x.sheetId === s.id)) {
      const def = defs.get(i.symbolId);
      if (!def) continue;
      const at = (x: number, y: number) => {
        const r = rotate({ x, y }, i.rot);
        return { x: i.x + r.x, y: i.y + r.y };
      };
      for (const g of def.graphics)
        drawPrim(
          g,
          at,
          line,
          (c, r) => page.drawCircle({ ...P(c), size: r * K, borderColor: ink, borderWidth: 0.8 }),
          text,
        );
      const right = Math.max(...def.pins.map((p) => p.x), 5) + 7;
      text(tag.get(i.deviceId) ?? '?', { x: i.x + right, y: i.y }, 4);
      for (const p of def.pins) {
        const q = at(p.x, p.y);
        text(i.pins[p.id] ?? '?', { x: q.x + 1, y: q.y + (p.y < 0 ? 3.5 : -1.5) }, 2.6, blue);
      }
      const main = mainSymbol(doc, i.deviceId);
      if (main && main.id !== i.id) {
        text(`» ${nos.get(main.sheetId)}`, { x: i.x + right, y: i.y + 5 }, 3.2, blue);
        link({ x: i.x + right, y: i.y - 4 }, 18, 11, pages.get(main.sheetId)!);
      }
    }
    await step();
  }
  const net = buildNetlist(doc);
  for (const kind of ['bom', 'nets', 'pins', 'cables'] as ReportKind[]) {
    drawTable(pdf, font, `${t2(o, `report.${kind}`)} · ${o.stamp}`, reportTable(doc, kind, o.t, net));
    await step();
  }
  return pdf.save();
}
const t2 = (o: PdfOptions, k: string) => o.t(k);
function drawPrim(
  g: Prim,
  at: (x: number, y: number) => Pt,
  line: (a: Pt, b: Pt) => void,
  circle: (c: Pt, r: number) => void,
  text: (s: string, p: Pt, mm: number, c?: undefined, center?: boolean) => void,
) {
  if (g.t === 'line') line(at(g.x1, g.y1), at(g.x2, g.y2));
  else if (g.t === 'circle') circle(at(g.x, g.y), g.r);
  else if (g.t === 'text') text(g.s, at(g.x, g.y), g.size, undefined, true);
  else {
    const c = [at(g.x, g.y), at(g.x + g.w, g.y), at(g.x + g.w, g.y + g.h), at(g.x, g.y + g.h)];
    c.forEach((p, i) => line(p, c[(i + 1) % 4]));
  }
}
const sets = new WeakMap<PDFFont, Set<number>>();
/** Символы вне шрифта заменяются явно, а не обрывают выпуск. */
function printable(font: PDFFont, s: string): string {
  let set = sets.get(font);
  if (!set) sets.set(font, (set = new Set(font.getCharacterSet())));
  return [...s].map((c) => (set.has(c.codePointAt(0)!) ? c : '?')).join('');
}
function drawTable(pdf: PDFDocument, font: PDFFont, title: string, rows: (string | number)[][]) {
  const size = 9;
  const lh = 12;
  const W = SHEET.w * K - 60;
  const text = rows.map((r) => r.map((c) => printable(font, String(c))));
  const want = text[0].map((_, i) =>
    Math.min(420, Math.max(...text.slice(0, 500).map((r) => font.widthOfTextAtSize(r[i], size))) + 10),
  );
  const f = W / want.reduce((a, b) => a + b, 0);
  const cols = f < 1 ? want.map((w) => w * f) : want;
  const wrap = (s: string, w: number) => {
    const out: string[] = [];
    let cur = '';
    for (const word of s.split(/(?<=[ ,])/)) {
      if (font.widthOfTextAtSize(cur + word, size) <= w - 6) {
        cur += word;
        continue;
      }
      if (cur) out.push(cur);
      cur = '';
      for (const ch of word) {
        if (font.widthOfTextAtSize(cur + ch, size) > w - 6 && cur) {
          out.push(cur);
          cur = '';
        }
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  let page!: PDFPage;
  let y = 0;
  const start = () => {
    page = pdf.addPage([SHEET.w * K, SHEET.h * K]);
    page.drawText(printable(font, title), { x: 30, y: SHEET.h * K - 40, size: 14, font, color: blue });
    y = SHEET.h * K - 64;
  };
  const row = (r: string[], head = false) => {
    const cells = r.map((c, i) => wrap(c, cols[i]));
    // Очень длинная строка (сеть с тысячами выводов) продолжается на следующих страницах.
    const n = Math.max(...cells.map((c) => c.length));
    for (let l = 0; l < n; l++) {
      if (y < 40) {
        start();
        if (!head) row(text[0], true);
      }
      let x = 30;
      cells.forEach((c, i) => {
        if (c[l]) page.drawText(c[l], { x, y, size, font, color: head ? blue : ink });
        x += cols[i];
      });
      y -= lh;
    }
    page.drawLine({
      start: { x: 30, y: y + 8 },
      end: { x: 30 + cols.reduce((a, b) => a + b, 0), y: y + 8 },
      thickness: 0.3,
      color: ink,
    });
    y -= 3;
  };
  start();
  row(text[0], true);
  text.slice(1).forEach((r) => row(r));
}
