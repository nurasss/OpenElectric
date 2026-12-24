import type { Doc, Pt } from './model';
import {
  addCable,
  addDevice,
  addPort,
  addSheet,
  addWire,
  applyUnderlay,
  assignCore,
  newDoc,
  pairPorts,
  placePart,
  setCable,
  setPlace,
  setPurchase,
} from './ops';
import { CABLE_TYPES } from './library';

/** Контрольная схема реле: катушка K17 на листе 1, два контакта на листе 2 (ELC-S01…S03, N01). */
export function demoDoc(name = 'Контрольная схема реле'): Doc {
  let doc = newDoc(name);
  const s1 = doc.sheets[0].id;
  const second = addSheet(doc, 'Контакты');
  doc = {
    ...second.doc,
    sheets: second.doc.sheets.map((s) => (s.id === s1 ? { ...s, title: 'Управление' } : s)),
  };
  const s2 = second.sheet.id;
  const dev = (type: string, sheet: string, at: Pt, tag?: string) => {
    const r = addDevice(doc, type, sheet, at, undefined, tag);
    doc = r.doc;
    return r;
  };
  const wire = (sheet: string, a: [string, string], b: [string, string], via: Pt[] = []) => {
    const end = ([id, pin]: [string, string]) =>
      pin === 'port' ? ({ k: 'port', portId: id } as const) : ({ k: 'pin', symbolId: id, pin } as const);
    doc = addWire(doc, sheet, end(a), end(b), via).doc;
  };
  const g = dev('psu-24', s1, { x: 60, y: 60 });
  const qf = dev('breaker-1p', s1, { x: 50, y: 110 });
  const sb = dev('button-no', s1, { x: 50, y: 150 });
  const k = dev('relay-2no', s1, { x: 50, y: 190 }, 'K17');
  const xt = dev('terminal-4', s1, { x: 130, y: 60 });
  wire(
    s1,
    [xt.symbol.id, '1'],
    [g.symbol.id, 'L'],
    [
      { x: 130, y: 30 },
      { x: 50, y: 30 },
    ],
  );
  wire(
    s1,
    [xt.symbol.id, '2'],
    [g.symbol.id, 'N'],
    [
      { x: 140, y: 36 },
      { x: 70, y: 36 },
    ],
  );
  wire(s1, [g.symbol.id, '+'], [qf.symbol.id, '1']);
  wire(s1, [qf.symbol.id, '2'], [sb.symbol.id, '1']);
  wire(s1, [sb.symbol.id, '2'], [k.symbol.id, '1']);
  wire(
    s1,
    [k.symbol.id, '2'],
    [g.symbol.id, '-'],
    [
      { x: 50, y: 215 },
      { x: 90, y: 215 },
      { x: 90, y: 85 },
    ],
  );
  doc = {
    ...doc,
    devices: doc.devices.map((d) => (d.id === xt.device.id ? { ...d, unusedPins: ['3', '4'] } : d)),
  };
  const c1 = placePart(doc, k.device.id, 'c1', s2, { x: 60, y: 80 });
  const c2 = placePart(c1.doc, k.device.id, 'c2', s2, { x: 120, y: 80 });
  doc = c2.doc;
  const h1 = dev('lamp-24', s2, { x: 60, y: 130 });
  const h2 = dev('lamp-24', s2, { x: 120, y: 130 });
  const port = (sheet: string, at: Pt, label: string) => {
    const r = addPort(doc, sheet, at, label);
    doc = r.doc;
    return r.port.id;
  };
  const p1 = port(s1, { x: 150, y: 90 }, '+24V');
  const p2 = port(s2, { x: 20, y: 50 }, '+24V');
  const m1 = port(s1, { x: 150, y: 215 }, '0V');
  const m2 = port(s2, { x: 20, y: 160 }, '0V');
  doc = pairPorts(pairPorts(doc, p1, p2), m1, m2);
  wire(s1, [g.symbol.id, '+'], [p1, 'port'], [{ x: 50, y: 90 }]);
  wire(s1, [k.symbol.id, '2'], [m1, 'port'], [{ x: 50, y: 215 }]);
  wire(s2, [p2, 'port'], [c1.symbol.id, '1']);
  wire(s2, [p2, 'port'], [c2.symbol.id, '1']);
  wire(s2, [c1.symbol.id, '2'], [h1.symbol.id, '1']);
  wire(s2, [c2.symbol.id, '2'], [h2.symbol.id, '1']);
  wire(s2, [m2, 'port'], [h1.symbol.id, '2']);
  wire(s2, [m2, 'port'], [h2.symbol.id, '2']);
  doc = applyUnderlay(doc, {
    source: { app: 'OpenCad', artifactId: 'art_plan_demo', rev: 1 },
    name: 'План этажа',
    storey: '1',
    segs: [
      { x1: 0, y1: 0, x2: 12000, y2: 0, layer: 'WALL' },
      { x1: 12000, y1: 0, x2: 12000, y2: 8000, layer: 'WALL' },
      { x1: 12000, y1: 8000, x2: 0, y2: 8000, layer: 'WALL' },
      { x1: 0, y1: 8000, x2: 0, y2: 0, layer: 'WALL' },
      { x1: 6000, y1: 0, x2: 6000, y2: 5000, layer: 'WALL' },
    ],
    walls: [{ x1: 6000, y1: 0, x2: 6000, y2: 5000, layer: 'WALL' }],
    refPoints: [{ id: 'P1', x: 1000, y: 1000 }],
    transform: { rev: 1, scale: 1, rotDeg: 0, dx: 0, dy: 0, elevation: 0 },
  });
  doc = setPlace(doc, k.device.id, { x: 1000, y: 1000, height: 1500, access: 600 });
  doc = setPlace(doc, h1.device.id, { x: 9000, y: 7000, height: 2000, access: 0 });
  const cab = addCable(doc, 'W1', CABLE_TYPES[1]);
  doc = setCable(cab.doc, cab.cable.id, { fromDeviceId: k.device.id, toDeviceId: h1.device.id });
  doc = assignCore(doc, cab.cable.id, 'c1', k.device.id, '14');
  doc = assignCore(doc, cab.cable.id, 'c2', k.device.id, '24');
  doc = assignCore(doc, cab.cable.id, 'c3', k.device.id, 'A2');
  return setPurchase(doc, cab.cable.id, 15000, 'manual');
}
/** Нагрузочная схема целевого профиля: 50 листов, 2000 устройств. */
export function bigDoc(sheets = 50, perSheet = 40): Doc {
  const doc = newDoc('Нагрузка');
  const lamp = doc.library.types.find((t) => t.id === 'lamp-24')!;
  const out: Doc = { ...doc, sheets: [], devices: [], symbols: [], wires: [], ports: [] };
  for (let s = 0; s < sheets; s++) {
    const sheetId = `sh${s}`;
    out.sheets.push({ id: sheetId, no: s + 1, title: '' });
    const pin = (i: number, p: string) => ({ k: 'pin' as const, symbolId: `s${s}_${i}`, pin: p });
    for (let i = 0; i < perSheet; i++) {
      out.devices.push({
        id: `d${s}_${i}`,
        typeId: lamp.id,
        tag: `HL${s + 1}.${i + 1}`,
        tagLocked: false,
        article: lamp.article,
        name: lamp.name,
        category: lamp.category,
        unusedPins: [],
        place: null,
      });
      out.symbols.push({
        id: `s${s}_${i}`,
        deviceId: `d${s}_${i}`,
        partId: 'main',
        symbolId: 'lamp',
        sheetId,
        x: 20 + (i % 10) * 26,
        y: 40 + Math.floor(i / 10) * 40,
        rot: 0,
        pins: { '1': 'X1', '2': 'X2' },
      });
      if (i) {
        out.wires.push({ id: `w${s}_${i}a`, sheetId, a: pin(i - 1, '1'), b: pin(i, '1'), via: [] });
        out.wires.push({ id: `w${s}_${i}b`, sheetId, a: pin(i - 1, '2'), b: pin(i, '2'), via: [] });
      }
    }
    out.ports.push({
      id: `pi${s}`,
      sheetId,
      x: 5,
      y: 30,
      label: 'L',
      peerId: `po${(s + sheets - 1) % sheets}`,
    });
    out.ports.push({ id: `po${s}`, sheetId, x: 290, y: 30, label: 'L', peerId: `pi${(s + 1) % sheets}` });
    out.wires.push({ id: `wi${s}`, sheetId, a: { k: 'port', portId: `pi${s}` }, b: pin(0, '1'), via: [] });
    out.wires.push({ id: `wo${s}`, sheetId, a: { k: 'port', portId: `po${s}` }, b: pin(9, '1'), via: [] });
  }
  return out;
}
