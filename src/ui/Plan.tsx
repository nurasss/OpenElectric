import { useRef, useState } from 'react';
import type { Placement, Transform, Underlay } from '../core/model';
import * as ops from '../core/ops';
import { project } from '../core/geometry';
import { parseDxf, writeDxf } from '../core/dxf';
import { closeRemark, publishClashes } from '../core/exchange';
import { parseFile, saveFile } from '../platform/native';
import { NumField, Pick, Table, useApp } from './ctx';

export function ImpactTable({ impact }: { impact: ops.PlanImpact }) {
  const { t, f } = useApp();
  const xy = (p: { x: number; y: number }) => `${f.num(p.x, 0)}; ${f.num(p.y, 0)}`;
  if (!impact.devices.length && !impact.cables.length) return <p>{t('impact.none')}</p>;
  return (
    <>
      <Table
        caption={t('impact.title')}
        rows={[
          [t('object'), t('before'), t('after')],
          ...impact.devices.map((d) => [
            d.tag,
            xy(d.before),
            `${xy(d.after)}${d.dz ? ` (Z ${f.num(d.dz)})` : ''}`,
          ]),
          ...impact.cables.map((c) => [`${c.tag}, ${t('route')}`, f.m(c.beforeMm), f.m(c.proposalMm)]),
        ]}
      />
      <p>{t('impact.keep')}</p>
    </>
  );
}
export function Plan() {
  const { doc, run, t, f, task, say, me } = useApp();
  const u = doc.underlay;
  const file = useRef<HTMLInputElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [dev, setDev] = useState('');
  const [next, setNext] = useState<Underlay | null>(null);
  const [form, setForm] = useState<Omit<Transform, 'rev'> | null>(null);
  const [shot, setShot] = useState<{ x: number; y: number } | null>(null);
  const load = (x: File) =>
    task(t('plan.dxf'), async () => {
      const r = await parseFile<ReturnType<typeof parseDxf>>({
        kind: 'dxf',
        bytes: new Uint8Array(await x.arrayBuffer()),
      });
      const same = u?.source.app === 'DXF' && u.source.artifactId === x.name;
      setNext({
        source: { app: 'DXF', artifactId: x.name, rev: same ? u.source.rev + 1 : 1 },
        name: x.name,
        storey: u?.storey ?? '',
        segs: r.segs,
        walls: r.walls,
        refPoints: r.refPoints,
        transform: {
          ...(u?.transform ?? { scale: 1, rotDeg: 0, dx: 0, dy: 0, elevation: 0 }),
          rev: (u?.transform.rev ?? 0) + 1,
        },
      });
      const lost = Object.entries(r.losses).map(([k, n]) => `${k} × ${n}`);
      const notes = [
        r.unit === 'assumed-mm' ? t('plan.assumed') : '',
        lost.length ? `${t('plan.losses')}: ${lost.join(', ')}` : '',
      ].filter(Boolean);
      if (notes.length) say(notes.join(' '));
    });
  const d = doc.devices.find((x) => x.id === dev);
  const setPlace = (p: Partial<Placement>) =>
    d && run((x) => ops.setPlace(x, d.id, { x: 0, y: 0, height: 1000, access: 0, ...d.place, ...p }));
  const placed = doc.devices.filter((x) => x.place);
  const P = (p: { x: number; y: number }) => project(u!.transform, p);
  const segs =
    u?.segs.map((s) => ({ a: P({ x: s.x1, y: s.y1 }), b: P({ x: s.x2, y: s.y2 }), layer: s.layer })) ?? [];
  const all = [...segs.flatMap((s) => [s.a, s.b]), ...placed.map((x) => P(x.place!))];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of all) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const size = Math.max(x1 - x0, y1 - y0, 1000);
  const m = size * 0.05;
  const click = (e: React.MouseEvent) => {
    if (!d || !u) return;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    // Обратная проекция в координаты подложки, привязка к опорной точке.
    const tr = u.transform;
    const a = (-tr.rotDeg * Math.PI) / 180;
    const [dx, dy] = [q.x - tr.dx, -q.y - tr.dy];
    const p = {
      x: (dx * Math.cos(a) - dy * Math.sin(a)) / tr.scale,
      y: (dx * Math.sin(a) + dy * Math.cos(a)) / tr.scale,
    };
    const r = size * 0.015;
    const ref = u.refPoints.find((k) => Math.hypot(k.x - p.x, k.y - p.y) * tr.scale < r);
    setPlace(ref ? { x: ref.x, y: ref.y } : { x: Math.round(p.x), y: Math.round(p.y) });
  };
  const tf = form ?? u?.transform;
  const num = (k: keyof Omit<Transform, 'rev'>, label: string) =>
    tf && (
      <NumField
        label={label}
        value={tf[k]}
        onCommit={(v) =>
          setForm({
            scale: tf.scale,
            rotDeg: tf.rotDeg,
            dx: tf.dx,
            dy: tf.dy,
            elevation: tf.elevation,
            [k]: v,
          })
        }
      />
    );
  return (
    <div className="page-view">
      <div className="bar">
        <button onClick={() => file.current!.click()}>{t('plan.dxf')}</button>
        <input
          ref={file}
          hidden
          type="file"
          accept=".dxf"
          aria-label={t('plan.dxf')}
          onChange={(e) => {
            const x = e.target.files?.[0];
            e.target.value = '';
            if (x) void load(x);
          }}
        />
        {u && <button onClick={() => void saveFile(`${u.name}.dxf`, writeDxf(u))}>{t('plan.export')}</button>}
        {u && (
          <button onClick={() => run((x) => publishClashes(x, me?.login ?? 'local'))}>
            {t('plan.clash')}
          </button>
        )}
      </div>
      {next && (
        <section className="card">
          <h2>{t('impact.title')}</h2>
          <ImpactTable impact={ops.underlayImpact(doc, next)} />
          <button
            className="primary"
            onClick={() => {
              if (run((x) => ops.applyUnderlay(x, next))) setNext(null);
            }}
          >
            {t('dec.accept')}
          </button>
          <button onClick={() => setNext(null)}>{t('cancel')}</button>
        </section>
      )}
      {!u && <p className="card">{t('plan.empty')}</p>}
      {u && (
        <>
          <svg
            ref={svg}
            className="plan"
            role="img"
            aria-label={t('plan.canvas')}
            viewBox={`${x0 - m} ${-y1 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`}
            onClick={click}
          >
            {segs.map((s, i) => (
              <line
                key={i}
                x1={s.a.x}
                y1={-s.a.y}
                x2={s.b.x}
                y2={-s.b.y}
                className={/WALL|СТЕН|ҚАБЫРҒА/i.test(s.layer) ? 'wall' : ''}
              />
            ))}
            {u.refPoints.map((p) => {
              const q = P(p);
              return <circle key={p.id} cx={q.x} cy={-q.y} r={size * 0.006} className="ref" />;
            })}
            {doc.cables.map((c) => {
              const a = doc.devices.find((x) => x.id === c.fromDeviceId)?.place;
              const b = doc.devices.find((x) => x.id === c.toDeviceId)?.place;
              if (!a || !b) return null;
              const pts = [a, ...c.waypoints, b].map(P);
              return (
                <polyline key={c.id} points={pts.map((p) => `${p.x},${-p.y}`).join(' ')} className="route" />
              );
            })}
            {placed.map((x) => {
              const q = P(x.place!);
              const h = (x.place!.access * u.transform.scale) / 2;
              return (
                <g key={x.id} className={x.id === dev ? 'on' : ''}>
                  {h > 0 && <rect x={q.x - h} y={-q.y - h} width={2 * h} height={2 * h} className="access" />}
                  <circle cx={q.x} cy={-q.y} r={size * 0.01} className="dev" />
                  <text x={q.x + size * 0.015} y={-q.y} fontSize={size * 0.03}>
                    {x.tag}
                  </text>
                </g>
              );
            })}
            {shot && <circle cx={shot.x} cy={-shot.y} r={size * 0.04} className="shot" />}
          </svg>
          <section className="card">
            <h2>{t('plan.place')}</h2>
            <p>{t('plan.pick')}</p>
            <div className="row">
              <Pick
                label={t('col.device')}
                empty="—"
                value={dev}
                options={doc.devices.map((x) => [x.id, x.tag])}
                onChange={setDev}
              />
              {d && (
                <>
                  <NumField
                    label={`X, ${t('mm')}`}
                    value={d.place?.x ?? 0}
                    onCommit={(x) => setPlace({ x })}
                  />
                  <NumField
                    label={`Y, ${t('mm')}`}
                    value={d.place?.y ?? 0}
                    onCommit={(y) => setPlace({ y })}
                  />
                  <NumField
                    label={t('plan.height')}
                    value={d.place?.height ?? 1000}
                    onCommit={(height) => setPlace({ height })}
                  />
                  <NumField
                    label={t('plan.access')}
                    value={d.place?.access ?? 0}
                    onCommit={(access) => setPlace({ access })}
                  />
                  {d.place && (
                    <button onClick={() => run((x) => ops.setPlace(x, d.id, null))}>{t('delete')}</button>
                  )}
                </>
              )}
            </div>
          </section>
          <section className="card">
            <h2>
              {t('plan.transform')} {u.transform.rev}
            </h2>
            <div className="row">
              {num('dx', t('plan.dx'))}
              {num('dy', t('plan.dy'))}
              {num('rotDeg', t('plan.rot'))}
              {num('scale', t('plan.scale'))}
              {num('elevation', t('plan.elev'))}
            </div>
            {form && (
              <>
                <ImpactTable
                  impact={ops.underlayImpact(doc, { ...u, transform: { ...form, rev: u.transform.rev + 1 } })}
                />
                <button
                  className="primary"
                  onClick={() => {
                    if (run((x) => ops.setTransform(x, form))) setForm(null);
                  }}
                >
                  {t('dec.accept')}
                </button>
                <button onClick={() => setForm(null)}>{t('cancel')}</button>
              </>
            )}
          </section>
        </>
      )}
      {doc.remarks.length > 0 && (
        <section className="card">
          <h2>{t('remarks')}</h2>
          <ul>
            {doc.remarks.map((r) => {
              const now = doc.devices.find((x) => x.id === r.deviceId);
              const q = now?.place && u ? P(now.place) : null;
              const xy = (p: { x: number; y: number } | null) =>
                p ? `${f.num(p.x, 0)}; ${f.num(p.y, 0)}` : '—';
              return (
                <li key={r.id} className="row">
                  <span>
                    <b>{now?.tag ?? r.text}</b> {t('remark.clash')}. {t('remark.was')}: {xy(r.positionAt)}.{' '}
                    {t('remark.now')}: {xy(q)}
                  </span>
                  <button onClick={() => setShot(r.viewpoint)}>{t('remark.view')}</button>
                  {r.status === 'open' ? (
                    <button
                      onClick={() => run((x) => closeRemark(x, r.id, me?.login ?? 'local', ['reviewer']))}
                    >
                      {t('remark.close')}
                    </button>
                  ) : (
                    <small>
                      {t('state.archived')}: {r.closedBy}
                    </small>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
