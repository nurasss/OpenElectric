/** Модель документа OpenElectric. Длины хранятся в миллиметрах, координаты листа — в мм листа. */
export const SCHEMA_VERSION = 2;
export const APP = 'OpenElectric';

export interface Pt {
  x: number;
  y: number;
}
export type Prim =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number }
  | { t: 'circle'; x: number; y: number; r: number }
  | { t: 'text'; x: number; y: number; s: string; size: number };

export interface PinDef {
  id: string;
  /** Назначение вывода: питание катушки, общий, выход и т. п. */
  purpose: string;
  x: number;
  y: number;
  required: boolean;
}
export interface SymbolDef {
  id: string;
  name: string;
  author: string;
  rev: number;
  article: string;
  graphics: Prim[];
  pins: PinDef[];
}
export interface PartDef {
  id: string;
  symbolId: string;
  /** Вывод символа → номер вывода физического устройства. */
  pins: Record<string, string>;
}
export interface DeviceType {
  id: string;
  name: string;
  prefix: string;
  article: string;
  category: string;
  parts: PartDef[];
}
export interface Library {
  id: string;
  rev: number;
  /** Профиль обозначений закреплён версией библиотеки. */
  designation: { template: string };
  symbols: SymbolDef[];
  types: DeviceType[];
}

export interface Sheet {
  id: string;
  no: number;
  title: string;
}
export interface Device {
  id: string;
  typeId: string;
  tag: string;
  tagLocked: boolean;
  article: string;
  name: string;
  category: string;
  unusedPins: string[];
  place: Placement | null;
  derivedFrom?: string;
}
/** Точка подключения в координатах подложки; на этаж проецируется версией трансформации. */
export interface Placement {
  x: number;
  y: number;
  height: number;
  access: number;
}
export interface SymbolInst {
  id: string;
  deviceId: string;
  partId: string;
  symbolId: string;
  sheetId: string;
  x: number;
  y: number;
  rot: 0 | 90 | 180 | 270;
  /** Вывод символа → вывод устройства. */
  pins: Record<string, string>;
}
export type End =
  | { k: 'pin'; symbolId: string; pin: string }
  | { k: 'port'; portId: string }
  | { k: 'free'; x: number; y: number };
export interface Wire {
  id: string;
  sheetId: string;
  a: End;
  b: End;
  via: Pt[];
}
/** Явный узел: только он объединяет провода, пересечение графики сетей не соединяет. */
export interface Junction {
  id: string;
  sheetId: string;
  x: number;
  y: number;
  wireIds: string[];
}
export interface Port {
  id: string;
  sheetId: string;
  x: number;
  y: number;
  label: string;
  peerId: string | null;
}
export interface Core {
  id: string;
  no: string;
  color: string;
  section: number;
}
export interface PurchaseLength {
  mm: number;
  origin: 'manual' | 'accepted';
  at: string;
  /** Версия трансформации, по которой принята расчётная длина. */
  transformRev: number | null;
}
export interface RouteLength {
  mm: number;
  origin: 'route';
  underlayRev: number;
  transformRev: number;
  status: 'ok' | 'review';
}
export interface Cable {
  id: string;
  tag: string;
  article: string;
  name: string;
  cores: Core[];
  fromDeviceId: string | null;
  toDeviceId: string | null;
  waypoints: Pt[];
  allowancePct: number;
  route: RouteLength | null;
  purchase: PurchaseLength | null;
}
export interface CoreAssignment {
  id: string;
  cableId: string;
  coreId: string;
  deviceId: string;
  pinId: string;
}
export interface Transform {
  rev: number;
  scale: number;
  rotDeg: number;
  dx: number;
  dy: number;
  elevation: number;
}
export interface Seg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: string;
}
export interface Underlay {
  source: { app: string; artifactId: string; rev: number };
  name: string;
  storey: string;
  segs: Seg[];
  walls: Seg[];
  refPoints: { id: string; x: number; y: number }[];
  transform: Transform;
}
export type LinkStatus = 'current' | 'stale' | 'broken' | 'pinned' | 'detached';
export interface Link {
  id: string;
  route: string;
  app: string;
  artifactId: string;
  rev: number;
  status: LinkStatus;
  reason: string;
  objectMap: Record<string, string>;
}
export interface Remark {
  id: string;
  kind: 'clash' | 'comment';
  text: string;
  deviceId: string | null;
  viewpoint: { x: number; y: number; zoom: number } | null;
  positionAt: Pt | null;
  status: 'open' | 'closed';
  author: string;
  createdAt: string;
  closedBy: string | null;
}
export interface DesignValue {
  id: string;
  name: string;
  value: number;
  unit: string;
  source: { app: string; artifactId: string; rev: number };
}
export interface JournalEntry {
  at: string;
  action: string;
  target: string;
  detail: string;
}
export interface Doc {
  schemaVersion: number;
  projectId: string;
  artifactId: string;
  derivedFrom?: string;
  name: string;
  libraryRev: number;
  library: Library;
  sheets: Sheet[];
  devices: Device[];
  symbols: SymbolInst[];
  wires: Wire[];
  junctions: Junction[];
  ports: Port[];
  cables: Cable[];
  assignments: CoreAssignment[];
  underlay: Underlay | null;
  links: Link[];
  remarks: Remark[];
  designValues: DesignValue[];
  journal: JournalEntry[];
}

export class ElcError extends Error {
  constructor(
    public code: string,
    public info: Record<string, string | number> = {},
  ) {
    super(code + (Object.keys(info).length ? ' ' + JSON.stringify(info) : ''));
  }
}
export const fail = (code: string, info?: Record<string, string | number>): never => {
  throw new ElcError(code, info);
};

export const uid = (p: string) => `${p}_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
export const byId = <T extends { id: string }>(list: T[], id: string, code = 'NOT_FOUND'): T =>
  list.find((o) => o.id === id) ?? fail(code, { id });
export const put = <T extends { id: string }>(list: T[], o: T): T[] =>
  list.map((x) => (x.id === o.id ? o : x));
export const nowUtc = () => new Date().toISOString();
/** Порядок без учёта регистра и с числами: K2 раньше K17. */
const collator = new Intl.Collator('ru', { numeric: true });
export const natCmp = (a: string, b: string) => collator.compare(a, b);
