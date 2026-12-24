import type { Doc, End, SymbolInst, Wire } from './model';
import { natCmp } from './model';

/** Граф соединений. Ключи: p:<deviceId>:<вывод>, w:<провод>, o:<порт>. Координаты не участвуют. */
export interface Net {
  id: string;
  name: string;
  keys: string[];
  pins: { deviceId: string; pinId: string }[];
}
export interface Netlist {
  nets: Net[];
  netOf: Map<string, string>;
  /** Число заново обойдённых элементов — для проверки, что пересобран только затронутый подграф. */
  visited: number;
}
export const pinKey = (deviceId: string, pinId: string) => `p:${deviceId}:${pinId}`;

function endKey(syms: Map<string, SymbolInst>, e: End): string | null {
  if (e.k === 'free') return null;
  if (e.k === 'port') return `o:${e.portId}`;
  const s = syms.get(e.symbolId);
  const pin = s?.pins[e.pin];
  return s && pin ? pinKey(s.deviceId, pin) : null;
}
/** Каждая гиперсвязь объединяет перечисленные ключи; идентичность объектов позволяет искать разницу. */
function links(doc: Doc): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const syms = new Map(doc.symbols.map((s) => [s.id, s]));
  const wires = new Set(doc.wires.map((w: Wire) => w.id));
  for (const w of doc.wires)
    out.set(`w:${w.id}`, [
      `w:${w.id}`,
      ...[endKey(syms, w.a), endKey(syms, w.b)].filter((k): k is string => !!k),
    ]);
  for (const j of doc.junctions)
    out.set(
      `j:${j.id}`,
      j.wireIds.filter((id) => wires.has(id)).map((id) => `w:${id}`),
    );
  const ports = new Map(doc.ports.map((p) => [p.id, p]));
  for (const p of doc.ports) {
    const peer = p.peerId ? ports.get(p.peerId) : undefined;
    // Связь действует, только если порты указывают друг на друга.
    out.set(`o:${p.id}`, peer?.peerId === p.id ? [`o:${p.id}`, `o:${peer.id}`] : [`o:${p.id}`]);
  }
  return out;
}
function components(ls: Iterable<string[]>): string[][] {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(k) !== r) {
      const n = parent.get(k)!;
      parent.set(k, r);
      k = n;
    }
    return r;
  };
  for (const l of ls) {
    for (const k of l) if (!parent.has(k)) parent.set(k, k);
    for (let i = 1; i < l.length; i++) parent.set(find(l[i]), find(l[0]));
  }
  const groups = new Map<string, string[]>();
  for (const k of parent.keys()) {
    const r = find(k);
    const g = groups.get(r);
    if (g) g.push(k);
    else groups.set(r, [k]);
  }
  return [...groups.values()];
}
function toNet(keys: string[]): Net {
  keys.sort();
  const pins = keys
    .filter((k) => k[0] === 'p')
    .map((k) => {
      const i = k.indexOf(':', 2);
      return { deviceId: k.slice(2, i), pinId: k.slice(i + 1) };
    });
  // Устойчивый ID: наименьший ключ провода, иначе порта или вывода.
  const id = `net_${(keys.find((k) => k[0] === 'w') ?? keys[0]).slice(2)}`;
  return { id, name: '', keys, pins };
}
function finish(nets: Net[], visited: number): Netlist {
  nets.sort((a, b) => natCmp(a.id, b.id));
  const netOf = new Map<string, string>();
  const named = nets.map((n, i) => (n.name === String(i + 1) ? n : { ...n, name: String(i + 1) }));
  for (const n of named) for (const k of n.keys) netOf.set(k, n.id);
  return { nets: named, netOf, visited };
}
export function buildNetlist(doc: Doc): Netlist {
  const ls = links(doc);
  return finish(components(ls.values()).map(toNet), ls.size);
}
/** Пересобирает только сети, которых коснулось изменение проводов, узлов, портов или выводов. */
export function updateNetlist(prev: Netlist, before: Doc, after: Doc): Netlist {
  if (
    before.wires === after.wires &&
    before.junctions === after.junctions &&
    before.ports === after.ports &&
    before.symbols === after.symbols
  )
    return prev;
  const a = links(before);
  const b = links(after);
  const touched = new Set<string>();
  const changed: string[][] = [];
  for (const [id, l] of b) {
    const old = a.get(id);
    if (!old || old.length !== l.length || old.some((k, i) => k !== l[i])) {
      changed.push(l);
      l.forEach((k) => touched.add(k));
      old?.forEach((k) => touched.add(k));
    }
  }
  for (const [id, l] of a) if (!b.has(id)) l.forEach((k) => touched.add(k));
  if (!touched.size) return prev;
  const dirtyNets = new Set([...touched].map((k) => prev.netOf.get(k)).filter(Boolean));
  const dirty = new Set(touched);
  const keep: Net[] = [];
  for (const n of prev.nets) {
    if (dirtyNets.has(n.id)) n.keys.forEach((k) => dirty.add(k));
    else keep.push(n);
  }
  const sub: string[][] = [];
  for (const l of b.values()) if (l.some((k) => dirty.has(k))) sub.push(l);
  return finish([...keep, ...components(sub).map(toNet)], sub.length);
}
