import type { Pt, Seg, Underlay } from './model';
import { fail } from './model';

export const DXF_LIMITS = { bytes: 20 * 1024 * 1024, segs: 200_000 };
/** $INSUNITS → миллиметры. */
const INSUNITS: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };
export interface DxfResult {
  segs: Seg[];
  walls: Seg[];
  refPoints: Underlay['refPoints'];
  unit: 'declared' | 'assumed-mm';
  losses: Record<string, number>;
}
interface Ent {
  type: string;
  codes: [number, string][];
}
export function parseDxf(text: string): DxfResult {
  if (text.length > DXF_LIMITS.bytes) fail('LIMIT', { path: 'dxf' });
  if (text.startsWith('AutoCAD Binary DXF')) fail('DXF_BINARY');
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code) || !lines[i].trim()) fail('DXF_DAMAGED', { line: i + 1 });
    pairs.push([code, lines[i + 1].trim()]);
  }
  if (pairs.at(-1)?.[0] !== 0 || pairs.at(-1)?.[1] !== 'EOF') fail('DXF_DAMAGED', { line: lines.length });
  let k = 1;
  let unit: DxfResult['unit'] = 'assumed-mm';
  const u = pairs.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
  if (u >= 0 && Number(pairs[u + 1]?.[1]) !== 0) {
    k = INSUNITS[Number(pairs[u + 1]?.[1])] ?? fail('UNIT_MISMATCH', { unit: pairs[u + 1]?.[1] ?? '' });
    unit = 'declared';
  }
  const start = pairs.findIndex(
    ([c, v], i) => c === 2 && v === 'ENTITIES' && pairs[i - 1]?.[1] === 'SECTION',
  );
  if (start < 0) fail('DXF_DAMAGED', { line: 0 });
  const ents: Ent[] = [];
  for (let i = start + 1; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0 && v === 'ENDSEC') break;
    if (c === 0) ents.push({ type: v, codes: [] });
    else ents.at(-1)?.codes.push(pairs[i]);
  }
  const out: DxfResult = { segs: [], walls: [], refPoints: [], unit, losses: {} };
  const lose = (t: string) => (out.losses[t] = (out.losses[t] ?? 0) + 1);
  const num = (e: Ent, code: number, def?: number) => {
    const v = e.codes.find(([c]) => c === code)?.[1];
    const n = v === undefined ? def : Number(v);
    return n !== undefined && Number.isFinite(n) ? n : fail('DXF_DAMAGED', { entity: e.type, code });
  };
  const path = (pts: Pt[], layer: string, closed = false) => {
    if (closed && pts.length > 2) pts = [...pts, pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (out.segs.length >= DXF_LIMITS.segs) fail('LIMIT', { path: 'dxf' });
      const s = { x1: pts[i - 1].x * k, y1: pts[i - 1].y * k, x2: pts[i].x * k, y2: pts[i].y * k, layer };
      out.segs.push(s);
      if (/WALL|СТЕН|ҚАБЫРҒА/i.test(layer)) out.walls.push(s);
    }
  };
  let poly: { pts: Pt[]; layer: string; closed: boolean } | null = null;
  for (const e of ents) {
    const layer = e.codes.find(([c]) => c === 8)?.[1] ?? '0';
    switch (e.type) {
      case 'LINE':
        path(
          [
            { x: num(e, 10), y: num(e, 20) },
            { x: num(e, 11), y: num(e, 21) },
          ],
          layer,
        );
        break;
      case 'LWPOLYLINE': {
        const xs = e.codes.filter(([c]) => c === 10).map(([, v]) => Number(v));
        const ys = e.codes.filter(([c]) => c === 20).map(([, v]) => Number(v));
        if (xs.length !== ys.length || [...xs, ...ys].some((n) => !Number.isFinite(n)))
          fail('DXF_DAMAGED', { entity: e.type });
        if (e.codes.some(([c, v]) => c === 42 && Number(v))) lose('LWPOLYLINE bulge');
        path(
          xs.map((x, i) => ({ x, y: ys[i] })),
          layer,
          !!(num(e, 70, 0) & 1),
        );
        break;
      }
      case 'POLYLINE':
        poly = { pts: [], layer, closed: !!(num(e, 70, 0) & 1) };
        break;
      case 'VERTEX':
        poly?.pts.push({ x: num(e, 10), y: num(e, 20) });
        break;
      case 'SEQEND':
        if (poly) path(poly.pts, poly.layer, poly.closed);
        poly = null;
        break;
      case 'CIRCLE':
      case 'ARC': {
        const [cx, cy, rad] = [num(e, 10), num(e, 20), num(e, 40)];
        const a0 = e.type === 'ARC' ? num(e, 50) : 0;
        let a1 = e.type === 'ARC' ? num(e, 51) : 360;
        if (a1 <= a0) a1 += 360;
        const n = Math.max(2, Math.ceil((a1 - a0) / 10));
        path(
          Array.from({ length: n + 1 }, (_, i) => {
            const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
            return { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) };
          }),
          layer,
        );
        break;
      }
      case 'POINT':
        out.refPoints.push({ id: `P${out.refPoints.length + 1}`, x: num(e, 10) * k, y: num(e, 20) * k });
        break;
      default:
        lose(e.type);
    }
  }
  return out;
}
export function writeDxf(d: Pick<DxfResult, 'segs' | 'refPoints'>): string {
  const o: (string | number)[] = [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$INSUNITS',
    70,
    4,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
  ];
  for (const s of d.segs)
    o.push(0, 'LINE', 8, s.layer.replace(/[\r\n]/g, ' '), 10, s.x1, 20, s.y1, 11, s.x2, 21, s.y2);
  for (const p of d.refPoints) o.push(0, 'POINT', 8, 'REF', 10, p.x, 20, p.y);
  o.push(0, 'ENDSEC', 0, 'EOF');
  return o.join('\n') + '\n';
}
