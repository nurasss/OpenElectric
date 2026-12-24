import type { Doc } from './model';
import { natCmp } from './model';
import type { Netlist } from './netlist';
import { buildNetlist, pinKey } from './netlist';
import { reserveOf } from './ops';

export interface BomRow {
  article: string;
  name: string;
  category: string;
  qty: number;
  unit: 'pcs' | 'mm';
  tags: string[];
  deviceIds: string[];
}
/** Сначала группировка изображений по deviceId, затем агрегация по артикулу. */
export function bom(doc: Doc): BomRow[] {
  const known = new Map(doc.devices.map((d) => [d.id, d]));
  const physical = new Set([...doc.symbols.map((s) => s.deviceId), ...known.keys()]);
  const rows = new Map<string, BomRow>();
  for (const id of physical) {
    const d = known.get(id);
    if (!d) continue;
    const key = d.article || `?${d.typeId}`;
    const r = rows.get(key) ?? {
      article: d.article,
      name: d.name,
      category: d.category,
      qty: 0,
      unit: 'pcs' as const,
      tags: [],
      deviceIds: [],
    };
    r.qty++;
    r.tags.push(d.tag);
    r.deviceIds.push(d.id);
    rows.set(key, r);
  }
  for (const r of rows.values()) r.tags.sort(natCmp);
  return [...rows.values()].sort((a, b) => natCmp(a.category + a.article, b.category + b.article));
}
export function cableBom(doc: Doc): BomRow[] {
  const rows = new Map<string, BomRow>();
  for (const c of doc.cables) {
    const r = rows.get(c.article) ?? {
      article: c.article,
      name: c.name,
      category: 'Кабели',
      qty: 0,
      unit: 'mm' as const,
      tags: [],
      deviceIds: [],
    };
    r.qty += c.purchase?.mm ?? 0;
    r.tags.push(c.tag);
    r.deviceIds.push(c.id);
    rows.set(c.article, r);
  }
  return [...rows.values()].sort((a, b) => natCmp(a.article, b.article));
}
export interface PinConnection {
  deviceId: string;
  pinId: string;
  netId: string | null;
  sheetId: string | null;
  cableId: string | null;
  coreId: string | null;
  libraryRev: number;
}
/** Матрица выводов. Ключ строки — устройство и вывод. */
export function pinMatrix(doc: Doc, net: Netlist = buildNetlist(doc)): PinConnection[] {
  const asg = new Map(doc.assignments.map((a) => [pinKey(a.deviceId, a.pinId), a]));
  const rows = new Map<string, PinConnection>();
  const add = (deviceId: string, pinId: string, sheetId: string | null) => {
    const k = pinKey(deviceId, pinId);
    if (rows.has(k)) return;
    const a = asg.get(k);
    rows.set(k, {
      deviceId,
      pinId,
      netId: net.netOf.get(k) ?? null,
      sheetId,
      cableId: a?.cableId ?? null,
      coreId: a?.coreId ?? null,
      libraryRev: doc.libraryRev,
    });
  };
  for (const s of doc.symbols) for (const p of Object.values(s.pins)) add(s.deviceId, p, s.sheetId);
  for (const a of doc.assignments) add(a.deviceId, a.pinId, null);
  return [...rows.values()];
}
export interface CableRow {
  cable: string;
  article: string;
  from: string;
  to: string;
  core: string;
  color: string;
  pin: string;
  net: string;
  routeMm: number | null;
  routeStatus: string;
  purchaseMm: number | null;
  origin: string;
  reserve: number;
}
export function cableJournal(doc: Doc, net: Netlist = buildNetlist(doc)): CableRow[] {
  const tag = (id: string | null) => doc.devices.find((d) => d.id === id)?.tag ?? '';
  const names = new Map(net.nets.map((n) => [n.id, n.name]));
  return [...doc.cables]
    .sort((a, b) => natCmp(a.tag, b.tag))
    .flatMap((c) => {
      const reserve = reserveOf(doc, c).length;
      return c.cores.map((k) => {
        const a = doc.assignments.find((x) => x.cableId === c.id && x.coreId === k.id);
        return {
          cable: c.tag,
          article: c.article,
          from: tag(c.fromDeviceId),
          to: tag(c.toDeviceId),
          core: k.no,
          color: k.color,
          pin: a ? `${tag(a.deviceId)}:${a.pinId}` : '',
          net: a ? (names.get(net.netOf.get(pinKey(a.deviceId, a.pinId)) ?? '') ?? '') : '',
          routeMm: c.route?.mm ?? null,
          routeStatus: c.route?.status ?? '',
          purchaseMm: c.purchase?.mm ?? null,
          origin: c.purchase?.origin ?? '',
          reserve,
        };
      });
    });
}
/** Ячейки, начинающиеся с символов формул, экранируются: активное содержимое не исполняется. */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = v === null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
const m = (mm: number | null) => (mm === null ? '' : (mm / 1000).toFixed(3).replace('.', ','));
type Tr = (key: string) => string;
export type ReportKind = 'bom' | 'nets' | 'pins' | 'cables';
export function reportTable(
  doc: Doc,
  kind: ReportKind,
  t: Tr,
  net = buildNetlist(doc),
): (string | number)[][] {
  const tag = new Map(doc.devices.map((d) => [d.id, d.tag]));
  const sheet = new Map(doc.sheets.map((s) => [s.id, s.no]));
  const names = new Map(net.nets.map((n) => [n.id, n.name]));
  if (kind === 'bom')
    return [
      ['article', 'name', 'category', 'qty', 'unit', 'tags'].map((k) => t(`col.${k}`)),
      ...[...bom(doc), ...cableBom(doc)].map((r) => [
        r.article,
        r.name,
        r.category,
        r.unit === 'mm' ? m(r.qty) : r.qty,
        t(r.unit === 'mm' ? 'unit.m' : 'unit.pcs'),
        r.tags.join(', '),
      ]),
    ];
  if (kind === 'nets')
    return [
      ['net', 'pins'].map((k) => t(`col.${k}`)),
      ...net.nets
        .filter((n) => n.pins.length)
        .map((n) => [n.name, n.pins.map((p) => `${tag.get(p.deviceId)}:${p.pinId}`).join(', ')]),
    ];
  if (kind === 'pins') {
    const cables = new Map(doc.cables.map((c) => [c.id, c]));
    return [
      ['device', 'pin', 'net', 'sheet', 'cable', 'core', 'libraryRev'].map((k) => t(`col.${k}`)),
      ...pinMatrix(doc, net)
        .sort((a, b) => natCmp(tag.get(a.deviceId) + a.pinId, tag.get(b.deviceId) + b.pinId))
        .map((p) => {
          const c = p.cableId ? cables.get(p.cableId) : undefined;
          return [
            tag.get(p.deviceId) ?? '',
            p.pinId,
            names.get(p.netId ?? '') ?? '',
            sheet.get(p.sheetId ?? '') ?? '',
            c?.tag ?? '',
            c?.cores.find((k) => k.id === p.coreId)?.no ?? '',
            p.libraryRev,
          ];
        }),
    ];
  }
  return [
    [
      'cable',
      'article',
      'from',
      'to',
      'core',
      'color',
      'pin',
      'net',
      'route',
      'purchase',
      'origin',
      'reserve',
    ].map((k) => t(`col.${k}`)),
    ...cableJournal(doc, net).map((r) => [
      r.cable,
      r.article,
      r.from,
      r.to,
      r.core,
      r.color,
      r.pin || t('cable.reserve'),
      r.net,
      m(r.routeMm) + (r.routeStatus === 'review' ? ' *' : ''),
      m(r.purchaseMm),
      r.origin && t(`origin.${r.origin}`),
      r.reserve,
    ]),
  ];
}
