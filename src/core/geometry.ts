import type { Doc, End, Pt, SymbolInst, Transform, Wire } from './model';

export const EPS = 0.01;
/** Лист A3, мм. */
export const SHEET = { w: 420, h: 297 };
export const rotate = (p: Pt, rot: number): Pt =>
  rot === 90
    ? { x: -p.y, y: p.x }
    : rot === 180
      ? { x: -p.x, y: -p.y }
      : rot === 270
        ? { x: p.y, y: -p.x }
        : p;

export function pinPoint(doc: Doc, s: SymbolInst, pin: string): Pt | null {
  const d = doc.library.symbols.find((x) => x.id === s.symbolId)?.pins.find((p) => p.id === pin);
  if (!d) return null;
  const r = rotate(d, s.rot);
  return { x: s.x + r.x, y: s.y + r.y };
}
export function endPoint(doc: Doc, e: End): Pt | null {
  if (e.k === 'free') return { x: e.x, y: e.y };
  if (e.k === 'port') {
    const p = doc.ports.find((x) => x.id === e.portId);
    return p ? { x: p.x, y: p.y } : null;
  }
  const s = doc.symbols.find((x) => x.id === e.symbolId);
  return s ? pinPoint(doc, s, e.pin) : null;
}
/** Ортогональная трасса через закреплённые точки. */
export function wirePath(doc: Doc, w: Wire): Pt[] {
  const a = endPoint(doc, w.a);
  const b = endPoint(doc, w.b);
  if (!a || !b) return [];
  const pts = [a, ...w.via, b];
  const out: Pt[] = [a];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    if (Math.abs(p.x - q.x) > EPS && Math.abs(p.y - q.y) > EPS) out.push({ x: q.x, y: p.y });
    out.push(q);
  }
  return out;
}
export function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** Индекс участка пути, на котором лежит точка, или -1. */
export function hitPath(path: Pt[], p: Pt, tol = EPS): number {
  for (let i = 1; i < path.length; i++) if (distToSeg(p, path[i - 1], path[i]) <= tol) return i - 1;
  return -1;
}
export function segCross(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + t * r.x, y: a.y + t * r.y } : null;
}
export function project(t: Transform, p: Pt): Pt {
  const a = (t.rotDeg * Math.PI) / 180;
  const x = p.x * t.scale;
  const y = p.y * t.scale;
  return { x: x * Math.cos(a) - y * Math.sin(a) + t.dx, y: x * Math.sin(a) + y * Math.cos(a) + t.dy };
}
