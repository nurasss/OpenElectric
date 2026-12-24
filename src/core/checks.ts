import type { Doc } from './model';
import type { Netlist } from './netlist';
import { buildNetlist, pinKey } from './netlist';
import { project, segCross } from './geometry';

export type Severity = 'critical' | 'warning';
export interface Issue {
  id: string;
  code: string;
  severity: Severity;
  args: Record<string, string | number>;
  sheetId: string | null;
  objectId: string;
}
/** Полная проверка графа. Ошибки связности критичны и запрещают утверждение ведомости. */
export function runChecks(doc: Doc, net: Netlist = buildNetlist(doc)): Issue[] {
  const out: Issue[] = [];
  const add = (
    code: string,
    severity: Severity,
    objectId: string,
    sheetId: string | null,
    args: Issue['args'] = {},
    sub = '',
  ) => out.push({ id: `${code}:${objectId}${sub && ':' + sub}`, code, severity, args, sheetId, objectId });
  const devices = new Map(doc.devices.map((d) => [d.id, d]));
  const defs = new Map(doc.library.symbols.map((s) => [s.id, s]));
  const symsOf = new Map<string, typeof doc.symbols>();
  for (const s of doc.symbols) symsOf.set(s.deviceId, [...(symsOf.get(s.deviceId) ?? []), s]);
  const wiredPins = new Set<string>();
  const symbols = new Map(doc.symbols.map((s) => [s.id, s]));
  const ports = new Map(doc.ports.map((p) => [p.id, p]));
  const joined = new Set(doc.junctions.flatMap((j) => j.wireIds));
  const wiredPorts = new Set<string>();

  if (doc.libraryRev !== doc.library.rev)
    add('LIBRARY_REV', 'critical', doc.artifactId, null, { want: doc.libraryRev, have: doc.library.rev });
  for (const w of doc.wires)
    for (const e of [w.a, w.b]) {
      if (e.k === 'free') {
        if (!joined.has(w.id)) add('WIRE_DANGLING', 'warning', w.id, w.sheetId);
      } else if (e.k === 'port') {
        if (ports.has(e.portId)) wiredPorts.add(e.portId);
        else add('WIRE_NO_PORT', 'critical', w.id, w.sheetId);
      } else {
        const s = symbols.get(e.symbolId);
        const pin = s?.pins[e.pin];
        if (!s || !pin || !defs.get(s.symbolId)?.pins.some((p) => p.id === e.pin))
          add('PIN_UNRESOLVED', 'critical', w.id, w.sheetId, { pin: e.pin });
        else wiredPins.add(pinKey(s.deviceId, pin));
      }
    }
  const tags = new Map<string, string>();
  for (const d of doc.devices) {
    const views = symsOf.get(d.id) ?? [];
    const sheet = views[0]?.sheetId ?? null;
    const key = d.tag.trim().toUpperCase();
    if (tags.has(key)) add('DUP_TAG', 'critical', d.id, sheet, { tag: d.tag });
    else tags.set(key, d.id);
    if (!views.length) add('DEVICE_NO_SYMBOL', 'warning', d.id, null, { tag: d.tag });
    if (!d.article) add('NO_ARTICLE', 'warning', d.id, sheet, { tag: d.tag });
  }
  for (const s of doc.symbols) {
    const d = devices.get(s.deviceId);
    const def = defs.get(s.symbolId);
    if (!d || !def) {
      add('SYMBOL_UNRESOLVED', 'critical', s.id, s.sheetId, { symbol: s.symbolId });
      continue;
    }
    for (const p of def.pins) {
      const pin = s.pins[p.id];
      if (!pin) add('PIN_UNRESOLVED', 'critical', s.id, s.sheetId, { pin: p.id }, p.id);
      else if (p.required && !wiredPins.has(pinKey(d.id, pin)) && !d.unusedPins.includes(pin))
        add('PIN_OPEN', 'critical', s.id, s.sheetId, { tag: d.tag, pin, purpose: p.purpose }, pin);
    }
  }
  for (const p of doc.ports) {
    const peer = p.peerId ? ports.get(p.peerId) : null;
    if (!p.peerId) add('PORT_UNPAIRED', 'critical', p.id, p.sheetId, { label: p.label });
    else if (peer?.peerId !== p.id) add('PORT_BROKEN', 'critical', p.id, p.sheetId, { label: p.label });
    if (!wiredPorts.has(p.id)) add('PORT_NO_WIRE', 'warning', p.id, p.sheetId, { label: p.label });
  }
  const cores = new Set<string>();
  const corePins = new Set<string>();
  const cables = new Map(doc.cables.map((c) => [c.id, c]));
  for (const a of doc.assignments) {
    const c = cables.get(a.cableId);
    const core = c?.cores.find((k) => k.id === a.coreId);
    const pk = pinKey(a.deviceId, a.pinId);
    const ck = `${a.cableId}:${a.coreId}`;
    if (!c || !core || !devices.has(a.deviceId)) add('CORE_UNRESOLVED', 'critical', a.id, null);
    else if (cores.has(ck))
      add('CORE_BUSY', 'critical', a.cableId, null, { cable: c.tag, core: core.no }, core.no);
    else if (corePins.has(pk)) add('PIN_HAS_CORE', 'critical', a.cableId, null, { pin: a.pinId }, pk);
    else if (!net.netOf.has(pk))
      add('CORE_NO_NET', 'warning', a.cableId, null, { cable: c.tag, core: core.no }, core.no);
    cores.add(ck);
    corePins.add(pk);
  }
  const cableTags = new Set<string>();
  for (const c of doc.cables) {
    const key = c.tag.trim().toUpperCase();
    if (cableTags.has(key)) add('DUP_TAG', 'critical', c.id, null, { tag: c.tag });
    cableTags.add(key);
    if (c.route?.status === 'review') add('LENGTH_REVIEW', 'warning', c.id, null, { cable: c.tag });
    if (!c.purchase) add('NO_PURCHASE_LENGTH', 'warning', c.id, null, { cable: c.tag });
  }
  for (const l of doc.links)
    if (l.status === 'stale' || l.status === 'broken')
      add(`LINK_${l.status.toUpperCase()}`, 'warning', l.id, null, { app: l.app, rev: l.rev });
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}
export const criticalOf = (issues: Issue[]) => issues.filter((i) => i.severity === 'critical');

/** Пересечение зоны доступа устройства со стеной: только замечания, схема не меняется (X49). */
export function wallClashes(doc: Doc): { deviceId: string; tag: string; x: number; y: number }[] {
  const u = doc.underlay;
  if (!u) return [];
  return doc.devices.flatMap((d) => {
    if (!d.place || !(d.place.access > 0)) return [];
    const { x, y, access } = d.place;
    const h = access / 2;
    const box = [
      { x: x - h, y: y - h },
      { x: x + h, y: y - h },
      { x: x + h, y: y + h },
      { x: x - h, y: y + h },
    ];
    const inside = (px: number, py: number) => Math.abs(px - x) < h && Math.abs(py - y) < h;
    const hit = u.walls.some(
      (w) =>
        inside(w.x1, w.y1) ||
        inside(w.x2, w.y2) ||
        box.some((p, i) => segCross(p, box[(i + 1) % 4], { x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 })),
    );
    return hit ? [{ deviceId: d.id, tag: d.tag, ...project(u.transform, d.place) }] : [];
  });
}
