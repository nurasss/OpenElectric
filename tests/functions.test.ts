import { describe, expect, test } from 'vitest';
import * as ops from '../src/core/ops';
import { bom, cableJournal, pinMatrix, toCsv } from '../src/core/reports';
import { buildNetlist, pinKey, updateNetlist } from '../src/core/netlist';
import { criticalOf, runChecks } from '../src/core/checks';
import { wirePath } from '../src/core/geometry';
import { bigDoc, demoDoc } from '../src/core/demo';
import type { Doc } from '../src/core/model';

const k17 = (d: Doc) => d.devices.find((x) => x.tag === 'K17')!;
const cross = () => {
  const d = ops.newDoc('x');
  const s = d.sheets[0].id;
  const a = ops.addWire(d, s, { k: 'free', x: 0, y: 50 }, { k: 'free', x: 100, y: 50 });
  const b = ops.addWire(a.doc, s, { k: 'free', x: 50, y: 0 }, { k: 'free', x: 50, y: 100 });
  return { doc: b.doc, s };
};

describe('ELC-F01 Библиотека', () => {
  test('замена символа с 4 выводов на 3 требует сопоставить потерянный вывод', () => {
    const d = demoDoc();
    const g = d.symbols.find((s) => s.symbolId === 'supply-4')!;
    expect(() => ops.replaceSymbol(d, g.id, 'supply-3')).toThrow('PIN_MAPPING_REQUIRED');
    expect(() => ops.replaceSymbol(d, g.id, 'supply-3', { '-': '+' })).toThrow('PIN_MAPPING_SHORT');
    const r = ops.replaceSymbol(d, g.id, 'supply-3', { '-': null });
    expect(r.symbols.find((s) => s.id === g.id)!.symbolId).toBe('supply-3');
    expect(buildNetlist(r).netOf.has(pinKey(g.deviceId, '-'))).toBe(false);
    expect(buildNetlist(r).netOf.has(pinKey(g.deviceId, '+'))).toBe(true);
  });
  test('новая ревизия символа хранит автора, артикул и повышает ревизию библиотеки', () => {
    const d = demoDoc();
    const def = d.library.symbols[0];
    const r = ops.saveSymbolDef(d, { ...def, author: 'Инженер', article: 'A-1' });
    expect(r.library.symbols[0]).toMatchObject({ rev: 2, author: 'Инженер', article: 'A-1' });
    expect(r.libraryRev).toBe(d.libraryRev + 1);
    expect(() => ops.saveSymbolDef(d, { ...def, pins: def.pins.slice(1) })).toThrow('PIN_MAPPING_REQUIRED');
  });
});

describe('ELC-F02 Подключение, ELC-S02', () => {
  test('пересечение: две сети, с узлом одна, после удаления снова две', () => {
    const { doc, s } = cross();
    expect(buildNetlist(doc).nets).toHaveLength(2);
    expect(ops.crossings(doc, s)).toEqual([{ x: 50, y: 50 }]);
    const j = ops.addJunction(doc, s, { x: 50, y: 50 });
    expect(buildNetlist(j.doc).nets).toHaveLength(1);
    expect(buildNetlist(ops.removeJunction(j.doc, j.junction.id)).nets).toHaveLength(2);
  });
  test('перемещение символа сохраняет сети, номера выводов и положение узла на проводе', () => {
    let d = demoDoc();
    const s1 = d.sheets[0].id;
    d = ops.addJunction(d, s1, { x: 50, y: 215 }).doc;
    const before = buildNetlist(d);
    const matrix = pinMatrix(d);
    for (const s of d.symbols) d = ops.moveSymbol(d, s.id, s.x + 7, s.y + 13, 90);
    expect(buildNetlist(d).nets).toEqual(before.nets);
    expect(pinMatrix(d)).toEqual(matrix);
    for (const j of d.junctions)
      for (const id of j.wireIds)
        expect(
          wirePath(
            d,
            d.wires.find((w) => w.id === id)!,
          ).some((p) => p.x === j.x && p.y === j.y),
        ).toBe(true);
  });
  test('пересобирается только затронутый подграф, итог равен полной сборке', () => {
    const d = bigDoc();
    const full = buildNetlist(d);
    const d2 = ops.removeWires(d, ['w3_5b']);
    const inc = updateNetlist(full, d, d2);
    expect(inc.nets).toEqual(buildNetlist(d2).nets);
    expect(inc.visited).toBeLessThan(60);
    expect(updateNetlist(inc, d2, ops.moveSymbol(d2, 's0_0', 1, 1))).toBe(inc);
  });
  test('случайные правки: инкрементальная и полная сборки совпадают', () => {
    let d = bigDoc(4, 12);
    let net = buildNetlist(d);
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 300; i++) {
      const w = d.wires[rnd(d.wires.length)];
      const op = rnd(4);
      const s = d.symbols.filter((x) => x.sheetId === w.sheetId);
      let n = d;
      if (op === 0) n = ops.removeWires(d, [w.id]);
      else if (op === 1) {
        const a = s[rnd(s.length)].id;
        const b = s[rnd(s.length)].id;
        if (a !== b)
          n = ops.addWire(
            d,
            w.sheetId,
            { k: 'pin', symbolId: a, pin: '1' },
            { k: 'pin', symbolId: b, pin: '2' },
          ).doc;
      } else if (op === 2 && d.junctions.length > 3) n = ops.removeJunction(d, d.junctions[0].id);
      else if (op === 3) {
        const c = ops
          .crossings(d, w.sheetId)
          .filter((p) => !d.junctions.some((j) => j.x === p.x && j.y === p.y));
        if (c.length) n = ops.addJunction(d, w.sheetId, c[rnd(c.length)]).doc;
      }
      net = updateNetlist(net, d, n);
      d = n;
      expect(net.nets).toEqual(buildNetlist(d).nets);
    }
  });
});

describe('ELC-F03 Маркировка', () => {
  test('закреплённый K17 не меняется после трёх устройств, повтор отклонён', () => {
    let d = demoDoc();
    const s = d.sheets[0].id;
    for (let i = 0; i < 3; i++) d = ops.addDevice(d, 'relay-2no', s, { x: 200, y: 50 * i }).doc;
    d = ops.renumber(d);
    const tags = d.devices.map((x) => x.tag);
    expect(k17(d).tagLocked).toBe(true);
    expect(new Set(tags).size).toBe(tags.length);
    expect(tags).toEqual(expect.arrayContaining(['K11', 'K12', 'K13', 'K17']));
    const other = d.devices.find((x) => x.tag === 'K11')!;
    expect(() => ops.setTag(d, other.id, 'k17 ')).toThrow('DUP_TAG');
  });
  test('счётчик обходит занятый ручной номер', () => {
    let d = demoDoc();
    for (let i = 0; i < 8; i++) d = ops.addDevice(d, 'relay-2no', d.sheets[0].id, { x: 0, y: 0 }).doc;
    expect(d.devices.filter((x) => x.tag === 'K17')).toHaveLength(1);
    expect(d.devices.some((x) => x.tag === 'K18')).toBe(true);
  });
});

describe('ELC-F04 Межлистовые связи, ELC-N01', () => {
  test('удаление принимающего порта оставляет диагностируемую ссылку, восстановление сохраняет K17', () => {
    const d = demoDoc();
    expect(criticalOf(runChecks(d))).toEqual([]);
    const [src, dst] = d.ports;
    const nets = buildNetlist(d).nets.length;
    let r = ops.removePort(d, dst.id);
    const issue = runChecks(r).find((i) => i.code === 'PORT_BROKEN')!;
    expect(issue).toMatchObject({ severity: 'critical', sheetId: d.sheets[0].id, objectId: src.id });
    const p = ops.addPort(r, dst.sheetId, dst, dst.label);
    r = ops.pairPorts(p.doc, src.id, p.port.id);
    for (const s of r.symbols.filter((x) => x.symbolId === 'contact-no'))
      r = ops.addWire(
        r,
        dst.sheetId,
        { k: 'port', portId: p.port.id },
        { k: 'pin', symbolId: s.id, pin: '1' },
      ).doc;
    expect(criticalOf(runChecks(r))).toEqual([]);
    expect(buildNetlist(r).nets).toHaveLength(nets);
    expect(k17(r).id).toBe(k17(d).id);
  });
  test('занятый порт нельзя увести в другую пару', () => {
    const d = demoDoc();
    expect(() => ops.pairPorts(d, d.ports[0].id, d.ports[2].id)).toThrow('PORT_BUSY');
  });
});

describe('ELC-F05 Клеммы и кабели, ELC-S03', () => {
  test('из четырёх жил три заняты, повторное назначение заблокировано', () => {
    const d = demoDoc();
    const c = d.cables[0];
    expect(ops.reserveOf(d, c).map((k) => k.no)).toEqual(['4']);
    expect(() => ops.assignCore(d, c.id, 'c1', k17(d).id, '13')).toThrow('CORE_BUSY');
    expect(() => ops.assignCore(d, c.id, 'c4', k17(d).id, '14')).toThrow('PIN_HAS_CORE');
    expect(cableJournal(d)).toHaveLength(4);
    expect(cableJournal(d)[3]).toMatchObject({ pin: '', reserve: 1 });
  });
});

describe('ELC-F06 Проверки', () => {
  test('из двух свободных контактов после исключения одного осталась одна ошибка с адресом', () => {
    let d = ops.newDoc('x');
    const a = ops.addDevice(d, 'lamp-24', d.sheets[0].id, { x: 10, y: 10 });
    d = a.doc;
    expect(runChecks(d).filter((i) => i.code === 'PIN_OPEN')).toHaveLength(2);
    d = ops.setPinUnused(d, a.device.id, 'X1', true);
    const left = runChecks(d).filter((i) => i.code === 'PIN_OPEN');
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ objectId: a.symbol.id, sheetId: d.sheets[0].id, args: { pin: 'X2' } });
  });
  test('повторный тег из внешнего файла критичен', () => {
    const d = demoDoc();
    const bad = { ...d, devices: d.devices.map((x) => ({ ...x, tag: 'K17' })) };
    expect(criticalOf(runChecks(bad)).some((i) => i.code === 'DUP_TAG')).toBe(true);
  });
});

describe('ELC-F07 Комплектация, ELC-S01', () => {
  test('катушка и два контакта на разных листах дают одну позицию', () => {
    const d = demoDoc();
    const views = d.symbols.filter((s) => s.deviceId === k17(d).id);
    expect(views).toHaveLength(3);
    expect(new Set(views.map((v) => v.sheetId)).size).toBe(2);
    expect(bom(d).find((r) => r.article === 'REL-24-2NO')).toMatchObject({ qty: 1, tags: ['K17'] });
    expect(bom(d).find((r) => r.article === 'LMP-24-G')!.qty).toBe(2);
  });
  test('CSV не исполняет формулы', () => {
    expect(toCsv([['=1+1', 'a;b', 2]])).toBe('\ufeff\'=1+1;"a;b";2\r\n');
  });
});

describe('ELC-F08 Привязка к плану', () => {
  test('после сдвига ручная длина сохранена, расчётная помечена для пересмотра', () => {
    const d = demoDoc();
    expect(d.cables[0].route).toMatchObject({ mm: 11550, status: 'ok', transformRev: 1 });
    const t = { scale: 1, rotDeg: 0, dx: 500, dy: 0, elevation: 0 };
    const r = ops.setTransform(d, t);
    expect(r.cables[0].purchase).toEqual(d.cables[0].purchase);
    expect(r.cables[0].route).toMatchObject({ status: 'review', transformRev: 2, mm: 11550 });
    expect(() => ops.acceptProposal(r, r.cables[0].id)).toThrow('LENGTH_REVIEW');
    expect(ops.underlayImpact(d, r.underlay!).devices).toHaveLength(2);
    const big = ops.setTransform(d, { ...t, scale: 2 });
    expect(big.cables[0].route!.mm).toBe(22550);
    expect(bom(big)).toEqual(bom(d));
    const ok = ops.acceptProposal(ops.recalcRoute(big, big.cables[0].id), big.cables[0].id);
    expect(ok.cables[0].purchase).toMatchObject({ mm: 22550, origin: 'accepted', transformRev: 2 });
  });
});
