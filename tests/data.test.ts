import { DatabaseSync } from 'node:sqlite';
import { zipSync, strToU8, unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { bigDoc, demoDoc } from '../src/core/demo';
import * as ops from '../src/core/ops';
import { canonical, sha256 } from '../src/core/canonical';
import { bundleFiles, readPackage, writePackage } from '../src/core/package';
import { parseDoc } from '../src/core/schema';
import { parseDxf, writeDxf } from '../src/core/dxf';
import { diffDocs, impactOf, merge3, transition, type Release } from '../src/core/revisions';
import { runChecks } from '../src/core/checks';
import { bom } from '../src/core/reports';
import { ElcError, type Doc } from '../src/core/model';
import { Store, backoff, syncOnce, type Db, type PushRequest, type Transport } from '../src/platform/store';

const memDb = (): Db => {
  const d = new DatabaseSync(':memory:');
  return {
    tx: async (s) => {
      d.exec('BEGIN');
      try {
        for (const [sql, args] of s) d.prepare(sql).run(...(args ?? []));
        d.exec('COMMIT');
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    },
    query: async (sql, args) => d.prepare(sql).all(...(args ?? [])) as never,
  };
};
const release = async (d: Doc, rev = 1): Promise<Release> => ({
  id: `rel_${rev}`,
  artifactId: d.artifactId,
  rev,
  state: 'draft',
  sha256: await sha256(canonical(d)),
  decisions: [],
});

describe('QA-12 JSON', () => {
  test('минимальный и крупный документ читаются без потерь', () => {
    for (const d of [ops.newDoc('Ә Ғ Қ Ң Ө Ұ Ү Һ І'), demoDoc(), bigDoc()]) {
      const r = parseDoc(JSON.parse(canonical(d)));
      expect(canonical(r.doc)).toBe(canonical(d));
      expect(r.losses).toEqual([]);
    }
  });
  test('старый формат мигрирует, неизвестное поле попадает в отчёт потерь', () => {
    const { remarks: _r, designValues: _v, ...d } = demoDoc();
    const v1 = {
      ...d,
      schemaVersion: 1,
      future: 1,
      cables: d.cables.map(({ purchase, ...c }) => ({ ...c, purchaseMm: purchase!.mm })),
    };
    const r = parseDoc(v1);
    expect(r.migratedFrom).toBe(1);
    expect(r.losses).toEqual(['future']);
    expect(r.doc.cables[0].purchase).toMatchObject({ mm: 15000, origin: 'manual' });
  });
  test('повреждённый и более новый документ отклонены с адресом поля', () => {
    const d = demoDoc();
    expect(() => parseDoc({ ...d, schemaVersion: 99 })).toThrow('SCHEMA_UNSUPPORTED');
    expect(() => parseDoc({ ...d, wires: [{ id: 'x' }] })).toThrow('wires[0].sheetId');
    expect(() => parseDoc({ ...d, devices: [d.devices[0], d.devices[0]] })).toThrow('DUP_ID');
    expect(() => parseDoc(null)).toThrow('BAD_FIELD');
  });
});

describe('PKG-01 пакет, учебная авария', () => {
  test('резервная копия открывается без кэша: ID и результаты совпадают', async () => {
    const d = demoDoc();
    const bytes = await writePackage({
      doc: d,
      rev: 3,
      owner: 'local',
      releases: [{ release: await release(d), snapshot: d }],
    });
    const r = await readPackage(bytes);
    expect(r.doc.artifactId).toBe(d.artifactId);
    expect(bom(r.doc)).toEqual(bom(d));
    expect(r.releases).toHaveLength(1);
    expect(Object.keys(unzipSync(bytes)).sort()[0]).toMatch(/^blobs\//);
  });
  test('повреждённое вложение, чужой путь, лишний файл и дубль отклонены', async () => {
    const d = demoDoc();
    const files = await bundleFiles({
      doc: d,
      rev: 1,
      owner: 'x',
      releases: [{ release: await release(d), snapshot: d }],
    });
    const blob = Object.keys(files).find((f) => f.startsWith('blobs/'))!;
    const bad = files[blob].slice();
    bad[100] ^= 1;
    await expect(readPackage(zipSync({ ...files, [blob]: bad }))).rejects.toThrow('CHECKSUM');
    await expect(readPackage(zipSync({ ...files, '../evil.json': strToU8('{}') }))).rejects.toThrow(
      'PKG_PATH',
    );
    await expect(readPackage(zipSync({ ...files, 'releases/x.json': strToU8('{}') }))).rejects.toThrow(
      'PKG_UNLISTED',
    );
    const { [blob]: _, ...without } = files;
    await expect(readPackage(zipSync(without))).rejects.toThrow('PKG_MISSING');
    const a = zipSync({ 'releases/aaaaa.json': strToU8('{}'), 'releases/bbbbb.json': strToU8('{}') });
    const dup = Buffer.from(Buffer.from(a).toString('latin1').replaceAll('bbbbb', 'aaaaa'), 'latin1');
    await expect(readPackage(new Uint8Array(dup))).rejects.toThrow('PKG_DUPLICATE');
    await expect(readPackage(new Uint8Array([1, 2, 3]))).rejects.toThrow('PKG_DAMAGED');
    await expect(readPackage(zipSync({ 'project.json': new Uint8Array(50e6) }))).rejects.toThrow('LIMIT');
  });
});

test('любой повреждённый байт пакета либо отклонён, либо не влияет на данные', async () => {
  const d = demoDoc();
  const pkg = await writePackage({ doc: d, rev: 1, owner: 'x', releases: [] });
  let rejected = 0;
  for (let i = 0; i < 80; i++) {
    const b = pkg.slice();
    b[Math.floor((pkg.length * i) / 80)] ^= 0x55;
    const r = await readPackage(b).catch(() => null);
    if (r) expect(canonical(r.doc)).toBe(canonical(d));
    else rejected++;
  }
  expect(rejected).toBeGreaterThan(50);
});

describe('QA-12 DXF', () => {
  const dxf = (ents: string, units = 6) =>
    `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${units}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;
  test('единицы, структура, отчёт потерь, повторное чтение', () => {
    const r = parseDxf(
      dxf('0\nLINE\n8\nWALL\n10\n0\n20\n0\n11\n5\n21\n0\n0\nPOINT\n8\nR\n10\n1\n20\n2\n0\nHATCH\n8\n0\n'),
    );
    expect(r.segs).toEqual([{ x1: 0, y1: 0, x2: 5000, y2: 0, layer: 'WALL' }]);
    expect(r.walls).toHaveLength(1);
    expect(r.refPoints[0]).toMatchObject({ x: 1000, y: 2000 });
    expect(r.losses).toEqual({ HATCH: 1 });
    expect(parseDxf(writeDxf(r))).toMatchObject({
      segs: r.segs,
      refPoints: r.refPoints,
      unit: 'declared',
      losses: {},
    });
  });
  test('повреждённый файл и неизвестная единица отклонены', () => {
    expect(() => parseDxf('0\nSECTION\n2\nENT')).toThrow('DXF_DAMAGED');
    expect(() => parseDxf(dxf('0\nLINE\n10\nx\n'))).toThrow('DXF_DAMAGED');
    expect(() => parseDxf(dxf('', 13))).toThrow('UNIT_MISMATCH');
  });
});

describe('REV-01, REV-03, SYNC-13', () => {
  test('утверждение с критической ошибкой запрещено, отклонение требует причины', async () => {
    const d = demoDoc();
    const bad = ops.removePort(d, d.ports[1].id);
    const at = '2026-01-01T00:00:00Z';
    const r = transition(await release(d), 'submit', 'a', at, '', runChecks(bad));
    expect(() => transition(r, 'approve', 'b', at, '', runChecks(bad))).toThrow('CRITICAL_ERRORS');
    expect(() => transition(r, 'reject', 'b', at, ' ', [])).toThrow('REASON_REQUIRED');
    expect(() => transition(r, 'publish', 'b', at, '', [])).toThrow('BAD_STATE');
    const ok = transition(
      transition(r, 'approve', 'b', at, '', runChecks(d)),
      'publish',
      'c',
      at,
      '',
      runChecks(d),
    );
    const w = transition(ok, 'withdraw', 'c', at, 'ошибка', []);
    expect(w).toMatchObject({ state: 'archived', sha256: r.sha256 });
    expect(w.decisions.at(-1)!.reason).toBe('ошибка');
  });
  test('разница по ID и свойствам, влияние по порядку зависимостей', () => {
    const d = demoDoc();
    const e = ops.removeWires(ops.setTag(d, d.devices[0].id, 'G5'), [d.wires[3].id]);
    const diff = diffDocs(d, e);
    expect(diff.find((c) => c.coll === 'devices')!.props.map((p) => p.prop)).toEqual(['tag', 'tagLocked']);
    const stages = impactOf(d, e).map((i) => i.stage);
    expect(stages).toEqual(
      [...stages].sort(
        (a, b) =>
          ['nets', 'bom', 'cables', 'placement'].indexOf(a) -
          ['nets', 'bom', 'cables', 'placement'].indexOf(b),
      ),
    );
    expect(stages).toContain('bom');
  });
  test('несовместимые правки не решаются последней записью', () => {
    const b = demoDoc();
    const l = ops.setTag(b, b.devices[1].id, 'QF7');
    const r = ops.setTag(ops.moveSymbol(b, b.symbols[0].id, 1, 2), b.devices[1].id, 'QF8');
    const m = merge3(b, l, r);
    expect(m.conflicts.map((c) => c.key)).toEqual([`devices:${b.devices[1].id}`]);
    expect(m.doc.symbols[0].x).toBe(1);
    const done = merge3(b, l, r, { [m.conflicts[0].key]: 'remote' });
    expect(done.conflicts).toEqual([]);
    expect(done.doc.devices[1].tag).toBe('QF8');
  });
});

describe('OPS-11, SYNC-11…13 локальное хранилище', () => {
  const server = () => {
    const seen = new Map<string, { fp: string; rev: number; sha256: string }>();
    const s = {
      rev: 0,
      doc: null as Doc | null,
      mode: 'ok' as 'ok' | 'offline' | 'lost' | 'forbidden',
      calls: [] as PushRequest[],
      async push(r: PushRequest) {
        s.calls.push(r);
        if (s.mode === 'offline') throw new TypeError('fetch failed');
        if (s.mode === 'forbidden') throw new ElcError('FORBIDDEN', { status: 403 });
        let hit = seen.get(r.key);
        if (hit && hit.fp !== r.fingerprint) throw new ElcError('OP_MISMATCH', { status: 409 });
        if (!hit) {
          if (r.baseRev !== s.rev) throw new ElcError('BASE_CHANGED', { status: 412 });
          s.doc = JSON.parse(JSON.parse(r.body).snapshot);
          hit = { fp: r.fingerprint, rev: ++s.rev, sha256: await sha256(canonical(s.doc)) };
          seen.set(r.key, hit);
        }
        if (s.mode === 'lost') throw new TypeError('connection reset');
        return hit;
      },
      head: async () => ({ rev: s.rev, doc: s.doc! }),
    };
    return s satisfies Transport;
  };
  test('автовосстановление после сбоя и целая ревизия при повреждённом автосохранении', async () => {
    const st = await Store.open(memDb());
    const d = demoDoc();
    await st.save(d);
    await st.autosave({ ...d, name: 'правка' }, 1);
    expect(await st.load(d.artifactId)).toMatchObject({ recovered: true, doc: { name: 'правка' } });
    await st.db.tx([[`UPDATE autosave SET doc='{'`]]);
    expect(await st.load(d.artifactId)).toMatchObject({ recovered: false, doc: { name: d.name } });
  });
  test('ни разу не сохранённый проект находится после сбоя', async () => {
    const st = await Store.open(memDb());
    const d = demoDoc();
    await st.autosave(d, 0);
    expect((await st.list())[0]).toMatchObject({ id: d.artifactId, rev: 0 });
    expect(await st.load(d.artifactId)).toMatchObject({ recovered: true, rev: 0 });
    expect((await st.save(d)).rev).toBe(1);
  });
  test('сбой транзакции (диск заполнен) сохраняет последнюю целую ревизию', async () => {
    const db = memDb();
    const st = await Store.open(db);
    const d = demoDoc();
    await st.save(d);
    const tx = db.tx;
    db.tx = (s) => tx([...s, ['INSERT INTO нет_места VALUES(1)']]);
    await expect(st.save({ ...d, name: 'x' })).rejects.toThrow();
    db.tx = tx;
    expect(await st.load(d.artifactId)).toMatchObject({ rev: 1, doc: { name: d.name } });
  });
  test('потерянный ответ: повтор с тем же ключом, одна ревизия на сервере', async () => {
    const st = await Store.open(memDb());
    const s = server();
    const d = demoDoc();
    await st.save(d, { remote: true });
    s.mode = 'lost';
    await syncOnce(st, s, 0);
    expect((await st.queue())[0]).toMatchObject({ status: 'pending', attempts: 1, error: 'NETWORK' });
    await st.save({ ...d, name: 'вторая' });
    s.mode = 'ok';
    await syncOnce(st, s, 1e9);
    await syncOnce(st, s, 1e9);
    expect(s.calls[0].key).toBe(s.calls[1].key);
    expect(s.calls[0].fingerprint).toBe(s.calls[1].fingerprint);
    expect(s.rev).toBe(2);
    expect(s.doc!.name).toBe('вторая');
    expect(await st.queue()).toEqual([]);
  });
  test('вне сети интервал растёт до 5 минут, отказ прав останавливает передачу', async () => {
    expect([0, 1, 20].map(backoff)).toEqual([2000, 4000, 300000]);
    const st = await Store.open(memDb());
    const s = server();
    await st.save(demoDoc(), { remote: true });
    s.mode = 'forbidden';
    await syncOnce(st, s, 0);
    await syncOnce(st, s, 1e12);
    expect(s.calls).toHaveLength(1);
    expect((await st.queue())[0].status).toBe('stopped');
  });
  test('конфликт хранит базу, местное и серверное состояние; объединение отправляется заново', async () => {
    const st = await Store.open(memDb());
    const s = server();
    const d = demoDoc();
    await st.save(d, { remote: true });
    await syncOnce(st, s, 0);
    s.rev = 2;
    s.doc = { ...d, name: 'сервер' };
    await st.save(ops.setTag(d, d.devices[1].id, 'QF9'));
    await syncOnce(st, s, 0);
    const c = (await st.conflict(d.artifactId))!;
    expect([c.base.name, c.remote.name, c.local.devices[1].tag]).toEqual([d.name, 'сервер', 'QF9']);
    expect(merge3(c.base, c.local, c.remote).conflicts).toEqual([]);
    // Правка после обнаружения конфликта не теряется.
    await st.save({ ...c.local, sheets: [{ ...c.local.sheets[0], title: 'позже' }, c.local.sheets[1]] });
    const late = (await st.conflict(d.artifactId))!;
    await st.resolveConflict(d.artifactId, merge3(late.base, late.local, late.remote).doc);
    await syncOnce(st, s, 0);
    expect(s.rev).toBe(3);
    expect([s.doc!.name, s.doc!.devices[1].tag, s.doc!.sheets[0].title]).toEqual(['сервер', 'QF9', 'позже']);
  });
  test('повреждённый пакет не заменяет рабочую версию, целый заменяет', async () => {
    const st = await Store.open(memDb());
    const d = demoDoc();
    await st.save(d);
    await st.putRelease(await release(d));
    const pkg = await writePackage(await st.bundle(d, 1, 'local'));
    const broken = pkg.slice();
    broken[200] ^= 255;
    await expect(readPackage(broken).then((b) => st.importBundle(b))).rejects.toThrow();
    expect((await st.list())[0].rev).toBe(1);
    await st.importBundle(await readPackage(pkg));
    expect((await st.list())[0].rev).toBe(2);
    const other = await Store.open(memDb());
    await other.importBundle(await readPackage(pkg));
    expect(await other.releases(d.artifactId)).toHaveLength(1);
  });
});
