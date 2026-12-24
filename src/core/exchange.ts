import type { DesignValue, Doc, Link, Remark, Seg, Underlay } from './model';
import { APP, byId, fail, nowUtc, put, uid } from './model';
import { check } from './schema';
import { applyUnderlay, log, underlayImpact, type PlanImpact } from './ops';
import { bom, cableBom, cableJournal } from './reports';
import { project } from './geometry';
import { wallClashes } from './checks';
import { canonical, sha256 } from './canonical';

export const ENVELOPE_VERSION = 1;
export type RouteType = 'binding' | 'projection' | 'release' | 'request';
export interface Route {
  id: string;
  source: string;
  target: string;
  kind: string;
  type: RouteType;
}
const r = (id: string, source: string, target: string, kind: string, type: RouteType): Route => ({
  id,
  source,
  target,
  kind,
  type,
});
export const ROUTES: Route[] = [
  r('X21', 'OpenCad', APP, 'FloorUnderlay', 'binding'),
  r('X22', APP, 'OpenCad', 'ElectricalOverlay', 'projection'),
  r('X23', APP, 'OpenEstimate', 'CircuitBoQ', 'release'),
  r('X24', APP, 'OpenERP', 'ElectricalDemand', 'request'),
  r('X25', APP, 'OpenPDF', 'WiringBook', 'release'),
  r('X28', 'OpenMath', APP, 'DesignValues', 'request'),
  r('X48', 'OpenBuild', APP, 'StoreyModel', 'binding'),
  r('X49', APP, 'OpenBuild', 'DevicePlacement', 'projection'),
];
export interface Envelope<P = Record<string, unknown>> {
  schemaVersion: number;
  eventId: string;
  operationId: string;
  projectId: string;
  source: { app: string; artifactId: string; rev: number };
  target: string;
  kind: string;
  occurredAt: string;
  payload: P;
}
/** Ключ маршрута — тройка source.app, target и kind. */
export const routeOf = (e: Pick<Envelope, 'source' | 'target' | 'kind'>) =>
  ROUTES.find((x) => x.source === e.source.app && x.target === e.target && x.kind === e.kind);
export const fingerprint = (e: Envelope) =>
  sha256(
    canonical({
      projectId: e.projectId,
      source: e.source,
      target: e.target,
      kind: e.kind,
      payload: e.payload,
    }),
  );

/** Единица → размерность и множитель к базовой. */
export const UNITS: Record<string, { dim: string; k: number }> = {
  mm: { dim: 'length', k: 1 },
  cm: { dim: 'length', k: 10 },
  m: { dim: 'length', k: 1000 },
  mm2: { dim: 'area', k: 1 },
  A: { dim: 'current', k: 1 },
  mA: { dim: 'current', k: 0.001 },
  V: { dim: 'voltage', k: 1 },
  kV: { dim: 'voltage', k: 1000 },
  W: { dim: 'power', k: 1 },
  kW: { dim: 'power', k: 1000 },
  Ohm: { dim: 'resistance', k: 1 },
};
const BASE: Record<string, string> = {
  length: 'mm',
  area: 'mm2',
  current: 'A',
  voltage: 'V',
  power: 'W',
  resistance: 'Ohm',
};
const seg = { x1: 'n', y1: 'n', x2: 'n', y2: 'n', layer: 's' };
type Spec = Parameters<typeof check>[1];
const PAYLOADS: Record<string, Spec> = {
  FloorUnderlay: {
    unit: 's',
    name: 's',
    storey: 's',
    layer: 's',
    segs: [seg],
    walls: [seg],
    refPoints: [{ id: 's', x: 'n', y: 'n' }],
    transform: { scale: 'n', rotDeg: 'n', dx: 'n', dy: 'n', elevation: 'n' },
  },
  StoreyModel: {
    unit: 's',
    storey: { id: 's', name: 's', elevation: 'n' },
    rooms: [{ id: 's', name: 's', polygon: [{ x: 'n', y: 'n' }] }],
    axes: [seg],
    walls: [seg],
  },
  DesignValues: { values: [{ id: 's', name: 's', value: 'n', unit: 's', dimension: 's' }] },
  ElectricalOverlay: {
    unit: 's',
    readOnly: 'b',
    devices: [{ objectId: 's', tag: 's', x: 'n', y: 'n', z: 'n' }],
    routes: [{ objectId: 's', tag: 's', points: [{ x: 'n', y: 'n' }] }],
  },
  DevicePlacement: {
    unit: 's',
    readOnly: 'b',
    devices: [{ objectId: 's', tag: 's', x: 'n', y: 'n', z: 'n', access: 'n' }],
  },
  CircuitBoQ: {
    lines: [{ category: 's', article: 's', name: 's', qty: 'n', unit: 's', demandKey: 's' }],
  },
  ElectricalDemand: { lines: [{ article: 's', qty: 'n', unit: 's', demandKey: 's' }] },
  WiringBook: {
    sheets: [{ objectId: 's', no: 'n', title: 's' }],
    crossRefs: [{ fromSheetId: 's', toSheetId: 's', objectId: 's' }],
  },
};
const isLengthKind = (k: string) =>
  ['FloorUnderlay', 'StoreyModel', 'ElectricalOverlay', 'DevicePlacement'].includes(k);

/** Проверка пакета до применения; одинакова на обеих сторонах связи. */
export function validateEnvelope(input: unknown, projectId?: string): { env: Envelope; route: Route } {
  check(input, {
    schemaVersion: 'n',
    eventId: 's',
    operationId: 's',
    projectId: 's',
    source: { app: 's', artifactId: 's', rev: 'n' },
    target: 's',
    kind: 's',
    occurredAt: 's',
    payload: () => {},
  });
  const env = input as Envelope;
  if (env.schemaVersion !== ENVELOPE_VERSION) fail('PROFILE_UNKNOWN', { version: env.schemaVersion });
  const route = routeOf(env) ?? fail('PROFILE_UNKNOWN', { kind: env.kind });
  if (projectId && env.projectId !== projectId) fail('WRONG_PROJECT');
  if (!Number.isInteger(env.source.rev) || env.source.rev < 1) fail('BAD_FIELD', { path: 'source.rev' });
  if (!/Z$/.test(env.occurredAt) || Number.isNaN(Date.parse(env.occurredAt)))
    fail('BAD_FIELD', { path: 'occurredAt' });
  check(env.payload, PAYLOADS[env.kind], 'payload');
  const p = env.payload as { unit?: string; values?: { unit: string; dimension: string; name: string }[] };
  if (isLengthKind(env.kind) && UNITS[p.unit ?? '']?.dim !== 'length')
    fail('UNIT_MISMATCH', { unit: String(p.unit) });
  for (const v of p.values ?? [])
    if (!UNITS[v.unit] || UNITS[v.unit].dim !== v.dimension)
      fail('UNIT_MISMATCH', { unit: v.unit, name: v.name });
  if (env.kind === 'WiringBook') {
    const w = env.payload as {
      sheets: { objectId: string }[];
      crossRefs: { toSheetId: string; fromSheetId: string }[];
    };
    const ids = new Set(w.sheets.map((s) => s.objectId));
    for (const c of w.crossRefs)
      if (!ids.has(c.toSheetId) || !ids.has(c.fromSheetId)) fail('CROSSREF_BROKEN', { sheet: c.toSheetId });
  }
  return { env, route };
}

// ── Исходящие ────────────────────────────────────────────────────────────
/** Ключ потребности не зависит от ревизии и маршрута: повтор через смету находится сверкой. */
export const demandKey = (doc: Doc, article: string) => `${doc.projectId}/${doc.artifactId}/${article}`;
export function crossRefs(doc: Doc) {
  const ports = new Map(doc.ports.map((p) => [p.id, p]));
  const out = doc.ports.flatMap((p) => {
    const peer = p.peerId ? ports.get(p.peerId) : undefined;
    return [{ objectId: p.id, fromSheetId: p.sheetId, toSheetId: peer?.sheetId ?? '' }];
  });
  for (const s of doc.symbols) {
    const main = mainSymbol(doc, s.deviceId);
    if (main && main.id !== s.id)
      out.push({ objectId: s.id, fromSheetId: s.sheetId, toSheetId: main.sheetId });
  }
  return out;
}
/** Главное представление устройства: первая часть типа (катушка реле). */
export function mainSymbol(doc: Doc, deviceId: string) {
  const views = doc.symbols.filter((s) => s.deviceId === deviceId);
  const type = doc.library.types.find((t) => t.id === doc.devices.find((d) => d.id === deviceId)?.typeId);
  return views.find((s) => s.partId === type?.parts[0].id) ?? views[0];
}
function payloadFor(doc: Doc, kind: string): Record<string, unknown> {
  const u = doc.underlay;
  const placed = doc.devices
    .filter((d) => d.place && u)
    .map((d) => ({
      objectId: d.id,
      tag: d.tag,
      category: d.category,
      ...project(u!.transform, d.place!),
      z: u!.transform.elevation + d.place!.height,
      access: d.place!.access,
    }));
  const lines = [...bom(doc), ...cableBom(doc)].map((b) => ({
    category: b.category,
    article: b.article,
    name: b.name,
    qty: b.unit === 'mm' ? b.qty / 1000 : b.qty,
    unit: b.unit === 'mm' ? 'm' : 'pcs',
    demandKey: demandKey(doc, b.article),
    objectIds: b.deviceIds,
  }));
  switch (kind) {
    case 'ElectricalOverlay':
      return {
        unit: 'mm',
        readOnly: true,
        underlay: u?.source ?? null,
        transformRev: u?.transform.rev ?? null,
        devices: placed,
        routes: doc.cables.flatMap((c) => {
          const a = doc.devices.find((d) => d.id === c.fromDeviceId)?.place;
          const b = doc.devices.find((d) => d.id === c.toDeviceId)?.place;
          return u && a && b
            ? [
                {
                  objectId: c.id,
                  tag: c.tag,
                  points: [a, ...c.waypoints, b].map((p) => project(u.transform, p)),
                },
              ]
            : [];
        }),
      };
    case 'DevicePlacement':
      return { unit: 'mm', readOnly: true, devices: placed };
    case 'CircuitBoQ':
      return { lines };
    case 'ElectricalDemand':
      return {
        lines: lines.map(({ article, name, qty, unit, demandKey }) => ({
          article,
          name,
          qty,
          unit,
          demandKey,
        })),
      };
    case 'WiringBook':
      return {
        sheets: doc.sheets.map((s) => ({ objectId: s.id, no: s.no, title: s.title })),
        crossRefs: crossRefs(doc),
        cableJournal: cableJournal(doc),
      };
  }
  return fail('PROFILE_UNKNOWN', { kind });
}
export function makeEnvelope(doc: Doc, routeId: string, rev: number, operationId = uid('op')): Envelope {
  const route =
    ROUTES.find((x) => x.id === routeId && x.source === APP) ?? fail('PROFILE_UNKNOWN', { kind: routeId });
  const env: Envelope = {
    schemaVersion: ENVELOPE_VERSION,
    eventId: uid('evt'),
    operationId,
    projectId: doc.projectId,
    source: { app: APP, artifactId: doc.artifactId, rev },
    target: route.target,
    kind: route.kind,
    occurredAt: nowUtc(),
    payload: payloadFor(doc, route.kind),
  };
  return validateEnvelope(env).env;
}
/** X24: сверка потребностей со строками, уже полученными через смету. */
export function reconcileDemand<T extends { demandKey: string }>(known: Iterable<string>, lines: T[]) {
  const seen = new Set(known);
  return {
    fresh: lines.filter((l) => !seen.has(l.demandKey)),
    repeated: lines.filter((l) => seen.has(l.demandKey)),
  };
}

// ── Входящие ─────────────────────────────────────────────────────────────
interface UnderlayPayload {
  unit: string;
  name: string;
  storey: string;
  segs: Seg[];
  walls: Seg[];
  refPoints: Underlay['refPoints'];
  transform: Omit<Underlay['transform'], 'rev'>;
}
interface StoreyPayload {
  unit: string;
  storey: { name: string; elevation: number };
  rooms: { id: string; name: string; polygon: { x: number; y: number }[] }[];
  axes: Seg[];
  walls: Seg[];
}
const scaleSeg =
  (k: number) =>
  (s: Seg): Seg => ({
    x1: s.x1 * k,
    y1: s.y1 * k,
    x2: s.x2 * k,
    y2: s.y2 * k,
    layer: s.layer,
  });
function toUnderlay(doc: Doc, env: Envelope): Underlay {
  const cur = doc.underlay;
  const k = UNITS[(env.payload as { unit: string }).unit].k;
  const rev = (cur?.transform.rev ?? 0) + 1;
  if (env.kind === 'FloorUnderlay') {
    const p = env.payload as unknown as UnderlayPayload;
    if (p.transform.scale <= 0) fail('BAD_FIELD', { path: 'payload.transform.scale' });
    return {
      source: env.source,
      name: p.name,
      storey: p.storey,
      segs: p.segs.map(scaleSeg(k)),
      walls: p.walls.map(scaleSeg(k)),
      refPoints: p.refPoints.map((q) => ({ id: q.id, x: q.x * k, y: q.y * k })),
      transform: {
        ...p.transform,
        dx: p.transform.dx * k,
        dy: p.transform.dy * k,
        elevation: p.transform.elevation * k,
        rev,
      },
    };
  }
  const p = env.payload as unknown as StoreyPayload;
  const rooms = p.rooms.flatMap((room) =>
    room.polygon.map((a, i): Seg => {
      const b = room.polygon[(i + 1) % room.polygon.length];
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, layer: `ROOM ${room.name}` };
    }),
  );
  const base = cur?.transform ?? { scale: 1, rotDeg: 0, dx: 0, dy: 0 };
  return {
    source: env.source,
    name: p.storey.name,
    storey: p.storey.name,
    segs: [...p.walls, ...p.axes, ...rooms].map(scaleSeg(k)),
    walls: p.walls.map(scaleSeg(k)),
    refPoints: cur?.refPoints ?? [],
    transform: { ...base, elevation: p.storey.elevation * k, rev },
  };
}
export interface InboundPreview {
  route: Route;
  env: Envelope;
  replay: boolean;
  impact: PlanImpact | null;
  values: DesignValue[];
}
const linkOf = (doc: Doc, env: Envelope) =>
  doc.links.find((l) => l.app === env.source.app && l.artifactId === env.source.artifactId);
export function previewInbound(doc: Doc, input: unknown): InboundPreview {
  const { env, route } = validateEnvelope(input, doc.projectId);
  if (route.target !== APP) fail('PROFILE_UNKNOWN', { kind: env.kind });
  const l = linkOf(doc, env);
  if (l && l.status !== 'detached' && env.source.rev < l.rev)
    fail('LATE_REVISION', { have: l.rev, got: env.source.rev });
  const replay = !!l && env.source.rev === l.rev && l.status === 'current';
  if (route.kind !== 'DesignValues')
    return { route, env, replay, impact: underlayImpact(doc, toUnderlay(doc, env)), values: [] };
  const values = (env.payload.values as { id: string; name: string; value: number; unit: string }[]).map(
    (v) => ({
      id: v.id,
      name: v.name,
      value: v.value * UNITS[v.unit].k,
      unit: BASE[UNITS[v.unit].dim],
      source: env.source,
    }),
  );
  return { route, env, replay, impact: null, values };
}
function upsertLink(doc: Doc, env: Envelope, route: Route, patch: Partial<Link>): Doc {
  const old = linkOf(doc, env);
  const l: Link = {
    id: uid('lnk'),
    route: route.id,
    app: env.source.app,
    artifactId: env.source.artifactId,
    rev: env.source.rev,
    status: 'current',
    reason: '',
    objectMap: {},
    ...old,
    ...patch,
  };
  return { ...doc, links: old ? put(doc.links, l) : [...doc.links, l] };
}
/** Решение получателя: принять в черновик, отложить или закрепить прошлую версию с причиной. */
export function decideInbound(
  doc: Doc,
  input: unknown,
  decision: 'accept' | 'postpone' | 'pin',
  reason = '',
): Doc {
  const p = previewInbound(doc, input);
  if (p.replay) return doc;
  const { env, route } = p;
  if (decision === 'pin') {
    if (!reason.trim()) fail('REASON_REQUIRED');
    return log(
      upsertLink(doc, env, route, { status: 'pinned', reason, rev: linkOf(doc, env)?.rev ?? env.source.rev }),
      'link.pin',
      env.source.artifactId,
      reason,
    );
  }
  if (decision === 'postpone')
    return log(
      upsertLink(doc, env, route, { status: 'stale', rev: linkOf(doc, env)?.rev ?? env.source.rev }),
      'link.postpone',
      env.source.artifactId,
      `rev ${env.source.rev}`,
    );
  let next = doc;
  if (route.kind === 'DesignValues') {
    const ids = new Set(p.values.map((v) => v.id));
    next = { ...doc, designValues: [...doc.designValues.filter((v) => !ids.has(v.id)), ...p.values] };
  } else next = applyUnderlay(doc, toUnderlay(doc, env));
  return log(
    upsertLink(next, env, route, { status: 'current', rev: env.source.rev, reason: '' }),
    'link.accept',
    env.source.artifactId,
    `${route.id} rev ${env.source.rev}`,
  );
}
/** Источник недоступен: последний принятый снимок остаётся с предупреждением. */
export function breakLink(doc: Doc, id: string, reason: string): Doc {
  return log(
    { ...doc, links: put(doc.links, { ...byId(doc.links, id), status: 'broken', reason }) },
    'link.broken',
    id,
    reason,
  );
}
export function repairLink(
  doc: Doc,
  id: string,
  how: { restore: true } | { artifactId: string; objectMap: Record<string, string> } | { detach: true },
): Doc {
  const l = byId(doc.links, id);
  const next: Link =
    'restore' in how
      ? { ...l, status: 'current', reason: '' }
      : 'detach' in how
        ? { ...l, status: 'detached', reason: 'detached' }
        : how.artifactId.trim()
          ? {
              ...l,
              artifactId: how.artifactId.trim(),
              objectMap: how.objectMap,
              status: 'stale',
              reason: 'mapped',
            }
          : fail('BAD_FIELD', { path: 'artifactId' });
  return log(
    { ...doc, links: put(doc.links, next) },
    `link.${'restore' in how ? 'restore' : 'detach' in how ? 'detach' : 'map'}`,
    id,
    next.artifactId,
  );
}

// ── Замечания (X49, E03) ─────────────────────────────────────────────────
export function publishClashes(doc: Doc, author: string): Doc {
  const open = new Set(
    doc.remarks.filter((x) => x.kind === 'clash' && x.status === 'open').map((x) => x.deviceId),
  );
  const fresh = wallClashes(doc)
    .filter((c) => !open.has(c.deviceId))
    .map((c): Remark => ({
      id: uid('rem'),
      kind: 'clash',
      text: c.tag,
      deviceId: c.deviceId,
      viewpoint: { x: c.x, y: c.y, zoom: 1 },
      positionAt: { x: c.x, y: c.y },
      status: 'open',
      author,
      createdAt: nowUtc(),
      closedBy: null,
    }));
  return fresh.length ? { ...doc, remarks: [...doc.remarks, ...fresh] } : doc;
}
export function closeRemark(doc: Doc, id: string, by: string, roles: string[]): Doc {
  if (!roles.includes('reviewer')) fail('FORBIDDEN');
  return { ...doc, remarks: put(doc.remarks, { ...byId(doc.remarks, id), status: 'closed', closedBy: by }) };
}
