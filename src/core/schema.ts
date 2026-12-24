import type { Doc } from './model';
import { SCHEMA_VERSION, fail } from './model';

/** Мини-схема: s строка, n число, b логическое, ?x допускает null, *x необязательно, [x] массив, {…} объект. */
type Spec = string | [Spec] | { [k: string]: Spec } | ((v: unknown, path: string) => void);
const pt = { x: 'n', y: 'n' };
const prim: Spec = (v, path) => {
  const o = v as Record<string, unknown>;
  const need: Record<string, Spec> = {
    line: { x1: 'n', y1: 'n', x2: 'n', y2: 'n' },
    rect: { x: 'n', y: 'n', w: 'n', h: 'n' },
    circle: { x: 'n', y: 'n', r: 'n' },
    text: { x: 'n', y: 'n', s: 's', size: 'n' },
  };
  const spec = need[String(o?.t)] ?? fail('BAD_FIELD', { path: `${path}.t` });
  check(v, spec, path);
};
const end: Spec = (v, path) => {
  const k = (v as { k?: string })?.k;
  const spec: Spec =
    k === 'pin'
      ? { symbolId: 's', pin: 's' }
      : k === 'port'
        ? { portId: 's' }
        : k === 'free'
          ? pt
          : fail('BAD_FIELD', { path: `${path}.k` });
  check(v, spec, path);
};
const dict: Spec = (v, path) => {
  if (!v || typeof v !== 'object' || Object.values(v).some((x) => typeof x !== 'string'))
    fail('BAD_FIELD', { path });
};
const seg = { x1: 'n', y1: 'n', x2: 'n', y2: 'n', layer: 's' };
const source = { app: 's', artifactId: 's', rev: 'n' };
const symbolDef = {
  id: 's',
  name: 's',
  author: 's',
  rev: 'n',
  article: 's',
  graphics: [prim] as [Spec],
  pins: [{ id: 's', purpose: 's', x: 'n', y: 'n', required: 'b' }] as [Spec],
};
export const underlaySpec: Spec = {
  source,
  name: 's',
  storey: 's',
  segs: [seg],
  walls: [seg],
  refPoints: [{ id: 's', ...pt }],
  transform: { rev: 'n', scale: 'n', rotDeg: 'n', dx: 'n', dy: 'n', elevation: 'n' },
};
const nullable =
  (spec: Spec): Spec =>
  (v, path) =>
    v === null ? undefined : check(v, spec, path);
const docSpec: { [k: string]: Spec } = {
  schemaVersion: 'n',
  projectId: 's',
  artifactId: 's',
  derivedFrom: '*s',
  name: 's',
  libraryRev: 'n',
  library: {
    id: 's',
    rev: 'n',
    designation: { template: 's' },
    symbols: [symbolDef],
    types: [
      {
        id: 's',
        name: 's',
        prefix: 's',
        article: 's',
        category: 's',
        parts: [{ id: 's', symbolId: 's', pins: dict }],
      },
    ],
  },
  sheets: [{ id: 's', no: 'n', title: 's' }],
  devices: [
    {
      id: 's',
      typeId: 's',
      tag: 's',
      tagLocked: 'b',
      article: 's',
      name: 's',
      category: 's',
      unusedPins: ['s'],
      place: nullable({ ...pt, height: 'n', access: 'n' }),
    },
  ],
  symbols: [
    {
      id: 's',
      deviceId: 's',
      partId: 's',
      symbolId: 's',
      sheetId: 's',
      ...pt,
      pins: dict,
      rot: (v, path) => ([0, 90, 180, 270].includes(v as number) ? undefined : fail('BAD_FIELD', { path })),
    },
  ],
  wires: [{ id: 's', sheetId: 's', a: end, b: end, via: [pt] }],
  junctions: [{ id: 's', sheetId: 's', ...pt, wireIds: ['s'] }],
  ports: [{ id: 's', sheetId: 's', ...pt, label: 's', peerId: '?s' }],
  cables: [
    {
      id: 's',
      tag: 's',
      article: 's',
      name: 's',
      cores: [{ id: 's', no: 's', color: 's', section: 'n' }],
      fromDeviceId: '?s',
      toDeviceId: '?s',
      waypoints: [pt],
      allowancePct: 'n',
      route: nullable({ mm: 'n', origin: 's', underlayRev: 'n', transformRev: 'n', status: 's' }),
      purchase: nullable({ mm: 'n', origin: 's', at: 's', transformRev: '?n' }),
    },
  ],
  assignments: [{ id: 's', cableId: 's', coreId: 's', deviceId: 's', pinId: 's' }],
  underlay: nullable(underlaySpec),
  links: [
    { id: 's', route: 's', app: 's', artifactId: 's', rev: 'n', status: 's', reason: 's', objectMap: dict },
  ],
  remarks: [
    {
      id: 's',
      kind: 's',
      text: 's',
      deviceId: '?s',
      viewpoint: nullable({ ...pt, zoom: 'n' }),
      positionAt: nullable(pt),
      status: 's',
      author: 's',
      createdAt: 's',
      closedBy: '?s',
    },
  ],
  designValues: [{ id: 's', name: 's', value: 'n', unit: 's', source }],
  journal: [{ at: 's', action: 's', target: 's', detail: 's' }],
};
export function check(v: unknown, spec: Spec, path = ''): void {
  if (typeof spec === 'function') return spec(v, path);
  if (typeof spec === 'string') {
    if (spec[0] === '?') return v === null ? undefined : check(v, spec.slice(1), path);
    if (spec[0] === '*') return v === undefined ? undefined : check(v, spec.slice(1), path);
    const ok =
      spec === 's'
        ? typeof v === 'string' && v.length <= 10000
        : spec === 'n'
          ? Number.isFinite(v)
          : typeof v === 'boolean';
    if (!ok) fail('BAD_FIELD', { path });
    return;
  }
  if (Array.isArray(spec)) {
    if (!Array.isArray(v)) return fail('BAD_FIELD', { path });
    if (v.length > 200000) fail('LIMIT', { path });
    v.forEach((x, i) => check(x, spec[0], `${path}[${i}]`));
    return;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fail('BAD_FIELD', { path });
  for (const k in spec) check((v as Record<string, unknown>)[k], spec[k], path ? `${path}.${k}` : k);
}
/** v1 хранила закупочную длину числом и не знала замечаний и расчётных величин. */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw.schemaVersion !== 1) return raw;
  const cables = (raw.cables as Record<string, unknown>[] | undefined)?.map(({ purchaseMm, ...c }) => ({
    ...c,
    purchase:
      typeof purchaseMm === 'number'
        ? { mm: purchaseMm, origin: 'manual', at: '1970-01-01T00:00:00.000Z', transformRev: null }
        : null,
  }));
  return {
    ...raw,
    schemaVersion: 2,
    cables,
    remarks: raw.remarks ?? [],
    designValues: raw.designValues ?? [],
  };
}
/** Проверяет и мигрирует документ. losses — поля, которые эта версия не поддерживает и не перенесёт. */
export function parseDoc(input: unknown): { doc: Doc; losses: string[]; migratedFrom: number | null } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('BAD_FIELD', { path: '' });
  const raw = input as Record<string, unknown>;
  const from = raw.schemaVersion;
  if (typeof from !== 'number') fail('BAD_FIELD', { path: 'schemaVersion' });
  if ((from as number) > SCHEMA_VERSION || (from as number) < 1)
    fail('SCHEMA_UNSUPPORTED', { version: String(from) });
  const m = migrate(raw);
  check(m, docSpec);
  const doc = Object.fromEntries(
    Object.keys(docSpec)
      .filter((k) => m[k] !== undefined)
      .map((k) => [k, m[k]]),
  );
  for (const k of [
    'sheets',
    'devices',
    'symbols',
    'wires',
    'junctions',
    'ports',
    'cables',
    'assignments',
  ] as const) {
    const ids = (doc[k] as { id: string }[]).map((o) => o.id);
    if (new Set(ids).size !== ids.length) fail('DUP_ID', { path: k });
  }
  if (!(doc.sheets as unknown[]).length) fail('BAD_FIELD', { path: 'sheets' });
  return {
    doc: doc as unknown as Doc,
    losses: Object.keys(m).filter((k) => !(k in docSpec)),
    migratedFrom: from === SCHEMA_VERSION ? null : (from as number),
  };
}
