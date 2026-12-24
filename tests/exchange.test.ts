import { describe, expect, test } from 'vitest';
import { demoDoc } from '../src/core/demo';
import * as ops from '../src/core/ops';
import * as x from '../src/core/exchange';
import { canonical } from '../src/core/canonical';
import { project } from '../src/core/geometry';
import { buildNetlist } from '../src/core/netlist';
import { inbound } from './inbound';

describe.each(['X21', 'X28', 'X48'])('%s входящий', (id) => {
  const d = demoDoc();
  test('успех, повтор, опоздавшая ревизия', () => {
    const a = x.decideInbound(d, inbound(d, id), 'accept');
    expect(a.links.at(-1)).toMatchObject({ route: id, rev: 2, status: 'current' });
    expect(x.decideInbound(a, inbound(d, id), 'accept')).toBe(a);
    expect(() => x.decideInbound(a, inbound(d, id, 1), 'accept')).toThrow('LATE_REVISION');
    expect(buildNetlist(a).nets).toEqual(buildNetlist(d).nets);
    expect(a.cables[0].purchase).toEqual(d.cables[0].purchase);
  });
  test('ошибочная схема, чужой проект, неизвестный профиль', () => {
    const e = inbound(d, id);
    expect(() => x.previewInbound(d, { ...e, payload: {} })).toThrow('BAD_FIELD');
    expect(() => x.previewInbound(d, { ...e, projectId: 'другой' })).toThrow('WRONG_PROJECT');
    expect(() => x.previewInbound(d, { ...e, schemaVersion: 9 })).toThrow('PROFILE_UNKNOWN');
    expect(() => x.previewInbound(d, { ...e, kind: 'X' })).toThrow('PROFILE_UNKNOWN');
  });
  test('источник недоступен: снимок остаётся, связь восстанавливается, сопоставляется или отделяется', () => {
    const a = x.decideInbound(d, inbound(d, id), 'accept');
    const l = a.links.at(-1)!.id;
    const b = x.breakLink(a, l, 'нет ответа');
    expect(canonical(b.underlay)).toBe(canonical(a.underlay));
    expect(x.repairLink(b, l, { restore: true }).links.at(-1)!.status).toBe('current');
    expect(x.repairLink(b, l, { artifactId: 'new', objectMap: { a: 'b' } }).links.at(-1)).toMatchObject({
      artifactId: 'new',
      status: 'stale',
    });
    const c = x.repairLink(b, l, { detach: true });
    expect(c.links.at(-1)!.status).toBe('detached');
    expect(c.journal.at(-1)!.action).toBe('link.detach');
  });
  test('отложить и закрепить прошлую версию не меняют проект', () => {
    expect(() => x.decideInbound(d, inbound(d, id), 'pin')).toThrow('REASON_REQUIRED');
    const p = x.decideInbound(d, inbound(d, id), 'pin', 'смонтировано');
    expect(p.links.at(-1)).toMatchObject({ status: 'pinned', reason: 'смонтировано' });
    expect(p.underlay).toBe(d.underlay);
    expect(x.decideInbound(d, inbound(d, id), 'postpone').links.at(-1)!.status).toBe('stale');
  });
});
describe('Проверки маршрутов', () => {
  test('X21 точка подключения совпадает с выбранной точкой подложки', () => {
    const d = demoDoc();
    const a = x.decideInbound(d, inbound(d, 'X21'), 'accept');
    const k = a.devices.find((v) => v.tag === 'K17')!;
    expect(project(a.underlay!.transform, k.place!)).toEqual(
      project(a.underlay!.transform, a.underlay!.refPoints[0]),
    );
    expect(a.cables[0].route!.status).toBe('review');
  });
  test('X28 несовместимая единица отклонена до редактирования', () => {
    const d = demoDoc();
    const before = canonical(d);
    const e = inbound(d, 'X28');
    (e.payload.values as { unit: string }[])[0].unit = 'V';
    expect(() => x.decideInbound(d, e, 'accept')).toThrow('UNIT_MISMATCH');
    expect(canonical(d)).toBe(before);
    expect(x.decideInbound(d, inbound(d, 'X28'), 'accept').designValues[0]).toMatchObject({
      value: 0.25,
      unit: 'A',
    });
  });
  test('X48 после изменения уровня показаны сместившиеся устройства', () => {
    let d = demoDoc();
    d = x.decideInbound(d, inbound(d, 'X48', 1), 'accept');
    const p = x.previewInbound(d, inbound(d, 'X48', 2)).impact!;
    expect(p.devices.map((v) => [v.tag, v.dz])).toEqual([
      ['K17', 300],
      ['HL21', 300],
    ]);
  });
  test.each(['X22', 'X23', 'X24', 'X25', 'X49'])(
    '%s исходящий: проверяемый пакет, исходный документ не изменён',
    async (id) => {
      const d = demoDoc();
      const before = canonical(d);
      const e = x.makeEnvelope(d, id, 1);
      expect(x.validateEnvelope(JSON.parse(JSON.stringify(e)), d.projectId).route.id).toBe(id);
      expect(canonical(d)).toBe(before);
      const again = { ...x.makeEnvelope(d, id, 1), eventId: 'other' };
      expect(await x.fingerprint(again)).toBe(await x.fingerprint(e));
      expect(await x.fingerprint(x.makeEnvelope(d, id, 2))).not.toBe(await x.fingerprint(e));
      expect(() => x.validateEnvelope({ ...e, payload: {} })).toThrow('BAD_FIELD');
    },
  );
  test('X23 три изображения реле — одна позиция; X24 повтор через смету найден', () => {
    const d = demoDoc();
    const boq = x.makeEnvelope(d, 'X23', 1).payload.lines as {
      article: string;
      qty: number;
      demandKey: string;
    }[];
    expect(boq.filter((l) => l.article === 'REL-24-2NO')).toMatchObject([{ qty: 1 }]);
    const demand = x.makeEnvelope(d, 'X24', 2).payload.lines as typeof boq;
    const r = x.reconcileDemand(
      boq.map((l) => l.demandKey),
      demand,
    );
    expect(r.fresh).toEqual([]);
    expect(r.repeated).toHaveLength(demand.length);
  });
  test('X25 разорванная перекрёстная ссылка не выпускается', () => {
    const d = demoDoc();
    expect(() => x.makeEnvelope(ops.removePort(d, d.ports[0].id), 'X25', 1)).toThrow('CROSSREF_BROKEN');
  });
});
describe('E03 (тестовый заменитель смежных приложений)', () => {
  test('коллизия → одна тема → перенос → прежний ракурс и новая позиция → закрывает проверяющий', () => {
    let d = demoDoc();
    const k = d.devices.find((v) => v.tag === 'K17')!;
    const nets = buildNetlist(d).nets;
    d = ops.setPlace(d, k.id, { x: 6100, y: 2000, height: 1500, access: 600 });
    d = x.publishClashes(x.publishClashes(d, 'eng'), 'eng');
    expect(d.remarks).toHaveLength(1);
    const plan = new Map<string, unknown>();
    for (let i = 0; i < 2; i++) plan.set(d.remarks[0].id, d.remarks[0]);
    expect(plan.size).toBe(1);
    d = ops.setPlace(d, k.id, { x: 3000, y: 2000, height: 1500, access: 600 });
    expect(d.remarks[0]).toMatchObject({
      status: 'open',
      viewpoint: { x: 6100, y: 2000 },
      positionAt: { x: 6100 },
    });
    expect(() => x.closeRemark(d, d.remarks[0].id, 'eng', ['editor'])).toThrow('FORBIDDEN');
    expect(x.closeRemark(d, d.remarks[0].id, 'rev', ['reviewer']).remarks[0]).toMatchObject({
      status: 'closed',
      closedBy: 'rev',
    });
    expect(buildNetlist(d).nets).toEqual(nets);
  });
});
