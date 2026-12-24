import type {
  Cable,
  Device,
  Doc,
  End,
  Junction,
  Port,
  Pt,
  PurchaseLength,
  Sheet,
  SymbolDef,
  SymbolInst,
  Transform,
  Underlay,
  Wire,
} from './model';
import { SCHEMA_VERSION, byId, fail, nowUtc, put, uid } from './model';
import { defaultLibrary } from './library';
import { EPS, endPoint, hitPath, project, segCross, wirePath } from './geometry';

export function newDoc(name: string, projectId = uid('prj')): Doc {
  const library = defaultLibrary();
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId,
    artifactId: uid('art'),
    name,
    libraryRev: library.rev,
    library,
    sheets: [{ id: uid('sh'), no: 1, title: '' }],
    devices: [],
    symbols: [],
    wires: [],
    junctions: [],
    ports: [],
    cables: [],
    assignments: [],
    underlay: null,
    links: [],
    remarks: [],
    designValues: [],
    journal: [],
  };
}
/** Копия получает новый ID и ссылку derivedFrom. */
export const copyDoc = (doc: Doc, name: string): Doc => ({
  ...structuredClone(doc),
  artifactId: uid('art'),
  derivedFrom: doc.artifactId,
  name,
});
export const log = (doc: Doc, action: string, target: string, detail = ''): Doc => ({
  ...doc,
  journal: [...doc.journal, { at: nowUtc(), action, target, detail }],
});

// ── Листы ────────────────────────────────────────────────────────────────
export function addSheet(doc: Doc, title = ''): { doc: Doc; sheet: Sheet } {
  const sheet = { id: uid('sh'), no: Math.max(0, ...doc.sheets.map((s) => s.no)) + 1, title };
  return { doc: { ...doc, sheets: [...doc.sheets, sheet] }, sheet };
}
export function removeSheet(doc: Doc, id: string): Doc {
  if (doc.sheets.length === 1) fail('LAST_SHEET');
  if ([...doc.symbols, ...doc.wires, ...doc.ports].some((o) => o.sheetId === id)) fail('SHEET_NOT_EMPTY');
  return { ...doc, sheets: doc.sheets.filter((s) => s.id !== id) };
}

// ── Маркировка (F03) ─────────────────────────────────────────────────────
const normTag = (t: string) => t.trim().toUpperCase();
const tagSet = (doc: Doc, except?: string) =>
  new Set(doc.devices.filter((d) => d.id !== except).map((d) => normTag(d.tag)));
export function nextTag(doc: Doc, prefix: string, sheetNo: number, taken = tagSet(doc)): string {
  for (let n = 1; ; n++) {
    const t = doc.library.designation.template
      .replace('{prefix}', prefix)
      .replace('{sheet}', String(sheetNo))
      .replace('{n}', String(n));
    if (!taken.has(normTag(t))) return t;
  }
}
/** Ручной номер закрепляется; повтор отклоняется. */
export function setTag(doc: Doc, deviceId: string, tag: string): Doc {
  const d = byId(doc.devices, deviceId);
  if (!normTag(tag)) fail('TAG_EMPTY');
  if (tagSet(doc, deviceId).has(normTag(tag))) fail('DUP_TAG', { tag: tag.trim() });
  return { ...doc, devices: put(doc.devices, { ...d, tag: tag.trim(), tagLocked: true }) };
}
export function renumber(doc: Doc): Doc {
  const taken = new Set(doc.devices.filter((d) => d.tagLocked).map((d) => normTag(d.tag)));
  const sheetNo = new Map(doc.sheets.map((s) => [s.id, s.no]));
  const first = new Map<string, number>();
  for (const s of doc.symbols) {
    const n = sheetNo.get(s.sheetId) ?? 1;
    first.set(s.deviceId, Math.min(first.get(s.deviceId) ?? Infinity, n));
  }
  const devices = doc.devices.map((d) => {
    if (d.tagLocked) return d;
    const prefix = doc.library.types.find((t) => t.id === d.typeId)?.prefix ?? 'X';
    const tag = nextTag(doc, prefix, first.get(d.id) ?? 1, taken);
    taken.add(normTag(tag));
    return { ...d, tag };
  });
  return { ...doc, devices };
}

// ── Устройства и символы ─────────────────────────────────────────────────
export function addDevice(
  doc: Doc,
  typeId: string,
  sheetId: string,
  at: Pt,
  partId?: string,
  tag?: string,
): { doc: Doc; device: Device; symbol: SymbolInst } {
  const type = byId(doc.library.types, typeId);
  const sheet = byId(doc.sheets, sheetId);
  const device: Device = {
    id: uid('dev'),
    typeId,
    tag: nextTag(doc, type.prefix, sheet.no),
    tagLocked: false,
    article: type.article,
    name: type.name,
    category: type.category,
    unusedPins: [],
    place: null,
  };
  let next: Doc = { ...doc, devices: [...doc.devices, device] };
  if (tag) next = setTag(next, device.id, tag);
  const r = placePart(next, device.id, partId ?? type.parts[0].id, sheetId, at);
  return { doc: r.doc, device: byId(r.doc.devices, device.id), symbol: r.symbol };
}
/** Ещё одно графическое представление того же физического устройства. */
export function placePart(
  doc: Doc,
  deviceId: string,
  partId: string,
  sheetId: string,
  at: Pt,
): { doc: Doc; symbol: SymbolInst } {
  const d = byId(doc.devices, deviceId);
  byId(doc.sheets, sheetId);
  const part = byId(byId(doc.library.types, d.typeId).parts, partId);
  if (doc.symbols.some((s) => s.deviceId === deviceId && s.partId === partId))
    fail('PART_PLACED', { tag: d.tag, part: partId });
  const symbol: SymbolInst = {
    id: uid('sym'),
    deviceId,
    partId,
    symbolId: part.symbolId,
    sheetId,
    x: at.x,
    y: at.y,
    rot: 0,
    pins: { ...part.pins },
  };
  return { doc: { ...doc, symbols: [...doc.symbols, symbol] }, symbol };
}
/** Перемещение не трогает граф: провод следует за выводом, закреплённые точки и узлы остаются. */
export function moveSymbol(doc: Doc, id: string, x: number, y: number, rot?: SymbolInst['rot']): Doc {
  const s = byId(doc.symbols, id);
  if (![x, y].every(Number.isFinite)) fail('BAD_NUMBER');
  return { ...doc, symbols: put(doc.symbols, { ...s, x, y, rot: rot ?? s.rot }) };
}
const usesSymbol = (e: End, id: string) => e.k === 'pin' && e.symbolId === id;
export function removeSymbol(doc: Doc, id: string): Doc {
  const s = byId(doc.symbols, id);
  let next = removeWires(
    doc,
    doc.wires.filter((w) => usesSymbol(w.a, id) || usesSymbol(w.b, id)).map((w) => w.id),
  );
  next = { ...next, symbols: next.symbols.filter((x) => x.id !== id) };
  return next.symbols.some((x) => x.deviceId === s.deviceId) ? next : removeDevice(next, s.deviceId);
}
export function removeDevice(doc: Doc, id: string): Doc {
  byId(doc.devices, id);
  const syms = new Set(doc.symbols.filter((s) => s.deviceId === id).map((s) => s.id));
  const hit = (e: End) => e.k === 'pin' && syms.has(e.symbolId);
  const next = removeWires(
    doc,
    doc.wires.filter((w) => hit(w.a) || hit(w.b)).map((w) => w.id),
  );
  return {
    ...next,
    symbols: next.symbols.filter((s) => s.deviceId !== id),
    devices: next.devices.filter((d) => d.id !== id),
    assignments: next.assignments.filter((a) => a.deviceId !== id),
    cables: next.cables.map((c) =>
      c.fromDeviceId === id || c.toDeviceId === id
        ? {
            ...c,
            fromDeviceId: c.fromDeviceId === id ? null : c.fromDeviceId,
            toDeviceId: c.toDeviceId === id ? null : c.toDeviceId,
            route: c.route && { ...c.route, status: 'review' as const },
          }
        : c,
    ),
  };
}
export function setPinUnused(doc: Doc, deviceId: string, pinId: string, unused: boolean): Doc {
  const d = byId(doc.devices, deviceId);
  const rest = d.unusedPins.filter((p) => p !== pinId);
  return {
    ...doc,
    devices: put(doc.devices, { ...d, unusedPins: unused ? [...rest, pinId] : rest }),
  };
}

// ── Замена символа (F01) ─────────────────────────────────────────────────
export interface PinLoss {
  pin: string;
  devicePin: string;
  purpose: string;
  connected: boolean;
}
export function symbolLoss(doc: Doc, instId: string, next: SymbolDef): PinLoss[] {
  const s = byId(doc.symbols, instId);
  const old = byId(doc.library.symbols, s.symbolId);
  const has = new Set(next.pins.map((p) => p.id));
  return old.pins
    .filter((p) => !has.has(p.id))
    .map((p) => ({
      pin: p.id,
      devicePin: s.pins[p.id],
      purpose: p.purpose,
      connected:
        doc.wires.some((w) =>
          [w.a, w.b].some((e) => e.k === 'pin' && e.symbolId === instId && e.pin === p.id),
        ) || doc.assignments.some((a) => a.deviceId === s.deviceId && a.pinId === s.pins[p.id]),
    }));
}
/** mapping: потерянный вывод → вывод нового символа либо null (явное отключение). */
export function replaceSymbol(
  doc: Doc,
  instId: string,
  symbolId: string,
  mapping: Record<string, string | null> = {},
): Doc {
  const s = byId(doc.symbols, instId);
  const next = byId(doc.library.symbols, symbolId);
  const lost = symbolLoss(doc, instId, next);
  const missing = lost.filter((l) => !(l.pin in mapping));
  if (missing.length) fail('PIN_MAPPING_REQUIRED', { pins: missing.map((m) => m.pin).join(', ') });
  const old = byId(doc.library.symbols, s.symbolId);
  const target = new Map<string, string | null>();
  for (const p of old.pins) target.set(p.id, p.id in mapping ? mapping[p.id] : p.id);
  const used = new Set<string>();
  const pins: Record<string, string> = {};
  for (const [from, to] of target) {
    if (to === null) continue;
    if (!next.pins.some((p) => p.id === to)) fail('UNKNOWN_PIN', { pin: to });
    if (used.has(to)) fail('PIN_MAPPING_SHORT', { pin: to });
    used.add(to);
    pins[to] = s.pins[from];
  }
  for (const p of next.pins) pins[p.id] ??= p.id;
  const gone = [...target].filter(([, to]) => to === null).map(([p]) => s.pins[p]);
  const free: Record<string, Pt> = {};
  for (const [p, to] of target)
    if (to === null) free[p] = endPoint(doc, { k: 'pin', symbolId: instId, pin: p }) ?? { x: s.x, y: s.y };
  const re = (e: End): End => {
    if (e.k !== 'pin' || e.symbolId !== instId) return e;
    const to = target.get(e.pin);
    return to ? { ...e, pin: to } : { k: 'free', ...free[e.pin] };
  };
  return log(
    {
      ...doc,
      symbols: put(doc.symbols, { ...s, symbolId, pins }),
      wires: doc.wires.map((w) =>
        usesSymbol(w.a, instId) || usesSymbol(w.b, instId) ? { ...w, a: re(w.a), b: re(w.b) } : w,
      ),
      assignments: doc.assignments.filter((a) => a.deviceId !== s.deviceId || !gone.includes(a.pinId)),
    },
    'symbol.replace',
    instId,
    JSON.stringify(mapping),
  );
}
/** Новая ревизия символа повышает ревизию библиотеки проекта. */
export function saveSymbolDef(doc: Doc, def: SymbolDef): Doc {
  if (!def.id.trim() || !def.name.trim() || !def.author.trim() || !def.pins.length) fail('SYMBOL_INCOMPLETE');
  if (new Set(def.pins.map((p) => p.id)).size !== def.pins.length) fail('DUP_PIN');
  const old = doc.library.symbols.find((s) => s.id === def.id);
  if (old) {
    const ids = new Set(def.pins.map((p) => p.id));
    if (old.pins.some((p) => !ids.has(p.id)) && doc.symbols.some((s) => s.symbolId === def.id))
      fail('PIN_MAPPING_REQUIRED', {
        pins: old.pins
          .filter((p) => !ids.has(p.id))
          .map((p) => p.id)
          .join(', '),
      });
  }
  const s = { ...def, rev: (old?.rev ?? 0) + 1 };
  const rev = doc.library.rev + 1;
  const symbols = old ? put(doc.library.symbols, s) : [...doc.library.symbols, s];
  return log(
    {
      ...doc,
      libraryRev: rev,
      library: { ...doc.library, rev, symbols },
      symbols: doc.symbols.map((i) =>
        i.symbolId === def.id
          ? { ...i, pins: Object.fromEntries(def.pins.map((p) => [p.id, i.pins[p.id] ?? p.id])) }
          : i,
      ),
    },
    'library.symbol',
    def.id,
    `rev ${s.rev}`,
  );
}

// ── Провода и узлы (F02) ─────────────────────────────────────────────────
function checkEnd(doc: Doc, sheetId: string, e: End) {
  if (e.k === 'free') return;
  const o = e.k === 'port' ? byId(doc.ports, e.portId) : byId(doc.symbols, e.symbolId);
  if (o.sheetId !== sheetId) fail('OTHER_SHEET');
  if (e.k === 'pin' && !(e.pin in (o as SymbolInst).pins)) fail('UNKNOWN_PIN', { pin: e.pin });
}
export function addWire(doc: Doc, sheetId: string, a: End, b: End, via: Pt[] = []): { doc: Doc; wire: Wire } {
  checkEnd(doc, sheetId, a);
  checkEnd(doc, sheetId, b);
  if (JSON.stringify(a) === JSON.stringify(b)) fail('WIRE_LOOP');
  const wire: Wire = { id: uid('w'), sheetId, a, b, via };
  // Подключённый вывод больше не может оставаться «неиспользуемым».
  let next: Doc = { ...doc, wires: [...doc.wires, wire] };
  for (const e of [a, b])
    if (e.k === 'pin') {
      const s = byId(doc.symbols, e.symbolId);
      if (byId(next.devices, s.deviceId).unusedPins.includes(s.pins[e.pin]))
        next = setPinUnused(next, s.deviceId, s.pins[e.pin], false);
    }
  return { doc: next, wire };
}
export function removeWires(doc: Doc, ids: string[]): Doc {
  if (!ids.length) return doc;
  const gone = new Set(ids);
  return {
    ...doc,
    wires: doc.wires.filter((w) => !gone.has(w.id)),
    junctions: doc.junctions
      .map((j) =>
        j.wireIds.some((id) => gone.has(id)) ? { ...j, wireIds: j.wireIds.filter((id) => !gone.has(id)) } : j,
      )
      .filter((j) => j.wireIds.length > 1),
  };
}
export function crossings(doc: Doc, sheetId: string): Pt[] {
  const paths = doc.wires.filter((w) => w.sheetId === sheetId).map((w) => wirePath(doc, w));
  const out: Pt[] = [];
  for (let i = 0; i < paths.length; i++)
    for (let j = i + 1; j < paths.length; j++)
      for (let a = 1; a < paths[i].length; a++)
        for (let b = 1; b < paths[j].length; b++) {
          const p = segCross(paths[i][a - 1], paths[i][a], paths[j][b - 1], paths[j][b]);
          if (p && !out.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < EPS)) out.push(p);
        }
  return out;
}
export function addJunction(doc: Doc, sheetId: string, at: Pt): { doc: Doc; junction: Junction } {
  if (doc.junctions.some((j) => j.sheetId === sheetId && Math.hypot(j.x - at.x, j.y - at.y) < EPS))
    fail('JUNCTION_EXISTS');
  const hit = doc.wires
    .filter((w) => w.sheetId === sheetId)
    .map((w) => ({ w, path: wirePath(doc, w) }))
    .filter(({ path }) => hitPath(path, at) >= 0);
  if (hit.length < 2) fail('JUNCTION_NEEDS_TWO');
  const junction: Junction = { id: uid('j'), sheetId, x: at.x, y: at.y, wireIds: hit.map((h) => h.w.id) };
  // Точка узла закрепляется в трассе, чтобы провод не ушёл из-под узла при перемещении символа.
  const pinned = new Map(
    hit.map(({ w, path }) => {
      const same = (p: Pt) => Math.hypot(p.x - at.x, p.y - at.y) < EPS;
      if (same(path[0]) || same(path[path.length - 1])) return [w.id, w];
      const i = hitPath(path, at);
      return [w.id, { ...w, via: [...path.slice(1, i + 1), { ...at }, ...path.slice(i + 1, -1)] }];
    }),
  );
  return {
    doc: {
      ...doc,
      wires: doc.wires.map((w) => pinned.get(w.id) ?? w),
      junctions: [...doc.junctions, junction],
    },
    junction,
  };
}
export const removeJunction = (doc: Doc, id: string): Doc => {
  byId(doc.junctions, id);
  return { ...doc, junctions: doc.junctions.filter((j) => j.id !== id) };
};

// ── Межлистовые порты (F04) ──────────────────────────────────────────────
export function addPort(doc: Doc, sheetId: string, at: Pt, label: string): { doc: Doc; port: Port } {
  byId(doc.sheets, sheetId);
  const port: Port = { id: uid('port'), sheetId, x: at.x, y: at.y, label, peerId: null };
  return { doc: { ...doc, ports: [...doc.ports, port] }, port };
}
export function pairPorts(doc: Doc, aId: string, bId: string): Doc {
  const a = byId(doc.ports, aId);
  const b = byId(doc.ports, bId);
  if (a.id === b.id) fail('PORT_SELF');
  for (const [p, other] of [
    [a, b],
    [b, a],
  ])
    if (p.peerId && p.peerId !== other.id && doc.ports.some((x) => x.id === p.peerId && x.peerId === p.id))
      fail('PORT_BUSY', { label: p.label });
  return {
    ...doc,
    ports: put(put(doc.ports, { ...a, peerId: b.id }), { ...b, peerId: a.id }),
  };
}
/** Ссылка парного порта остаётся и диагностируется на исходном листе. */
export function removePort(doc: Doc, id: string): Doc {
  byId(doc.ports, id);
  const hit = (e: End) => e.k === 'port' && e.portId === id;
  const next = removeWires(
    doc,
    doc.wires.filter((w) => hit(w.a) || hit(w.b)).map((w) => w.id),
  );
  return { ...next, ports: next.ports.filter((p) => p.id !== id) };
}

// ── Кабели (F05) ─────────────────────────────────────────────────────────
export function addCable(
  doc: Doc,
  tag: string,
  t: { article: string; name: string; section: number; colors: string[] },
): { doc: Doc; cable: Cable } {
  if (!tag.trim()) fail('TAG_EMPTY');
  if (doc.cables.some((c) => normTag(c.tag) === normTag(tag))) fail('DUP_TAG', { tag });
  const cable: Cable = {
    id: uid('cab'),
    tag: tag.trim(),
    article: t.article,
    name: t.name,
    cores: t.colors.map((color, i) => ({ id: `c${i + 1}`, no: String(i + 1), color, section: t.section })),
    fromDeviceId: null,
    toDeviceId: null,
    waypoints: [],
    allowancePct: 10,
    route: null,
    purchase: null,
  };
  return { doc: { ...doc, cables: [...doc.cables, cable] }, cable };
}
export const removeCable = (doc: Doc, id: string): Doc => ({
  ...doc,
  cables: doc.cables.filter((c) => c.id !== id),
  assignments: doc.assignments.filter((a) => a.cableId !== id),
});
export function devicePins(doc: Doc, deviceId: string): string[] {
  const d = byId(doc.devices, deviceId);
  const out = new Set(
    doc.library.types.find((t) => t.id === d.typeId)?.parts.flatMap((p) => Object.values(p.pins)) ?? [],
  );
  for (const s of doc.symbols) if (s.deviceId === deviceId) Object.values(s.pins).forEach((p) => out.add(p));
  return [...out];
}
export function assignCore(doc: Doc, cableId: string, coreId: string, deviceId: string, pinId: string): Doc {
  const c = byId(doc.cables, cableId);
  const core = byId(c.cores, coreId);
  if (!devicePins(doc, deviceId).includes(pinId)) fail('UNKNOWN_PIN', { pin: pinId });
  if (doc.assignments.some((a) => a.cableId === cableId && a.coreId === coreId))
    fail('CORE_BUSY', { cable: c.tag, core: core.no });
  if (doc.assignments.some((a) => a.deviceId === deviceId && a.pinId === pinId))
    fail('PIN_HAS_CORE', { pin: pinId });
  return {
    ...doc,
    assignments: [...doc.assignments, { id: uid('asg'), cableId, coreId, deviceId, pinId }],
  };
}
export const releaseCore = (doc: Doc, assignmentId: string): Doc => ({
  ...doc,
  assignments: doc.assignments.filter((a) => a.id !== assignmentId),
});
export const reserveOf = (doc: Doc, c: Cable) =>
  c.cores.filter((k) => !doc.assignments.some((a) => a.cableId === c.id && a.coreId === k.id));

// ── План и длины (F08) ───────────────────────────────────────────────────
/** Длина трассы по этажу: ортогональность не предполагается, высота и запас учитываются отдельно. */
export function routeLength(doc: Doc, c: Cable): number | null {
  const u = doc.underlay;
  const a = doc.devices.find((d) => d.id === c.fromDeviceId)?.place;
  const b = doc.devices.find((d) => d.id === c.toDeviceId)?.place;
  if (!u || !a || !b) return null;
  const pts = [a, ...c.waypoints, b].map((p) => project(u.transform, p));
  let mm = Math.abs(a.height - b.height);
  for (let i = 1; i < pts.length; i++) mm += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return Math.round(mm * (1 + c.allowancePct / 100));
}
/** Явный пересчёт снимает пометку пересмотра; закупочная длина не меняется. */
export function recalcRoute(doc: Doc, cableId: string): Doc {
  const c = byId(doc.cables, cableId);
  const mm = routeLength(doc, c) ?? fail('ROUTE_NO_POINTS', { cable: c.tag });
  const u = doc.underlay!;
  return {
    ...doc,
    cables: put(doc.cables, {
      ...c,
      route: {
        mm,
        origin: 'route',
        underlayRev: u.source.rev,
        transformRev: u.transform.rev,
        status: 'ok',
      },
    }),
  };
}
export function setCable(
  doc: Doc,
  id: string,
  patch: Partial<Pick<Cable, 'fromDeviceId' | 'toDeviceId' | 'waypoints' | 'allowancePct'>>,
): Doc {
  const c = byId(doc.cables, id);
  if (patch.allowancePct !== undefined && !(patch.allowancePct >= 0 && patch.allowancePct <= 1000))
    fail('BAD_NUMBER');
  const next = { ...doc, cables: put(doc.cables, { ...c, ...patch }) };
  return routeLength(next, byId(next.cables, id)) === null ? next : recalcRoute(next, id);
}
export function setPurchase(
  doc: Doc,
  cableId: string,
  mm: number | null,
  origin: PurchaseLength['origin'],
): Doc {
  const c = byId(doc.cables, cableId);
  if (mm !== null && !(Number.isFinite(mm) && mm > 0)) fail('BAD_NUMBER');
  const purchase =
    mm === null
      ? null
      : {
          mm: Math.round(mm),
          origin,
          at: nowUtc(),
          transformRev: origin === 'accepted' ? c.route!.transformRev : null,
        };
  return { ...doc, cables: put(doc.cables, { ...c, purchase }) };
}
export function acceptProposal(doc: Doc, cableId: string): Doc {
  const c = byId(doc.cables, cableId);
  if (!c.route) fail('ROUTE_NO_POINTS', { cable: c.tag });
  if (c.route!.status === 'review') fail('LENGTH_REVIEW', { cable: c.tag });
  return setPurchase(doc, cableId, c.route!.mm, 'accepted');
}
export function setPlace(doc: Doc, deviceId: string, place: Device['place']): Doc {
  const d = byId(doc.devices, deviceId);
  if (place && !Object.values(place).every(Number.isFinite)) fail('BAD_NUMBER');
  let next: Doc = { ...doc, devices: put(doc.devices, { ...d, place }) };
  for (const c of doc.cables)
    if ((c.fromDeviceId === deviceId || c.toDeviceId === deviceId) && routeLength(next, c) !== null)
      next = recalcRoute(next, c.id);
  return next;
}
export interface PlanImpact {
  devices: { deviceId: string; tag: string; before: Pt; after: Pt; dz: number }[];
  cables: {
    cableId: string;
    tag: string;
    beforeMm: number | null;
    proposalMm: number | null;
    purchaseMm: number | null;
  }[];
}
export function underlayImpact(doc: Doc, next: Underlay): PlanImpact {
  const cur = doc.underlay;
  const after = { ...doc, underlay: next };
  return {
    devices: doc.devices.flatMap((d) => {
      if (!d.place || !cur) return [];
      const a = project(cur.transform, d.place);
      const b = project(next.transform, d.place);
      const dz = next.transform.elevation - cur.transform.elevation;
      return Math.hypot(a.x - b.x, a.y - b.y) > EPS || dz
        ? [{ deviceId: d.id, tag: d.tag, before: a, after: b, dz }]
        : [];
    }),
    cables: doc.cables
      .filter((c) => c.route)
      .map((c) => ({
        cableId: c.id,
        tag: c.tag,
        beforeMm: c.route!.mm,
        proposalMm: routeLength(after, c),
        purchaseMm: c.purchase?.mm ?? null,
      })),
  };
}
/** Новая подложка меняет только предложение по длине: закупочная длина и выпуски нетронуты. */
export function applyUnderlay(doc: Doc, next: Underlay): Doc {
  const cur = doc.underlay;
  const same =
    cur && JSON.stringify([cur.transform, cur.source]) === JSON.stringify([next.transform, next.source]);
  const after: Doc = { ...doc, underlay: next };
  if (same) return after;
  return log(
    {
      ...after,
      cables: doc.cables.map((c) =>
        c.route
          ? {
              ...c,
              route: {
                mm: routeLength(after, c) ?? c.route.mm,
                origin: 'route' as const,
                underlayRev: next.source.rev,
                transformRev: next.transform.rev,
                status: 'review' as const,
              },
            }
          : c,
      ),
    },
    'underlay.apply',
    next.source.artifactId,
    `rev ${next.source.rev}, transform ${next.transform.rev}`,
  );
}
export function setTransform(doc: Doc, t: Omit<Transform, 'rev'>): Doc {
  const u = doc.underlay ?? fail('NO_UNDERLAY');
  if (!Object.values(t).every(Number.isFinite) || t.scale <= 0) fail('BAD_NUMBER');
  return applyUnderlay(doc, { ...u, transform: { ...t, rev: u.transform.rev + 1 } });
}
