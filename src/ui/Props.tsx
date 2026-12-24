import { useState } from 'react';
import { natCmp, type Cable, type Device, type End, type Port, type SymbolInst } from '../core/model';
import * as ops from '../core/ops';
import { CABLE_TYPES } from '../core/library';
import { mainSymbol } from '../core/exchange';
import { pinKey } from '../core/netlist';
import { Field, NumField, Pick, useApp } from './ctx';

export function Props() {
  const { doc, sel, net, t, sheetId, goto, run } = useApp();
  const symbol = sel?.kind === 'symbol' ? doc.symbols.find((s) => s.id === sel.id) : undefined;
  const device = doc.devices.find((d) => d.id === (symbol?.deviceId ?? sel?.id));
  let body = <SheetProps />;
  if (device) {
    const s = symbol ?? mainSymbol(doc, device.id);
    body = <DeviceProps key={device.id + (s?.id ?? '')} d={device} s={s} />;
  } else if (sel?.kind === 'cable') {
    const c = doc.cables.find((x) => x.id === sel.id);
    body = c ? <CableProps key={c.id} c={c} /> : <NewCable />;
  } else if (sel?.kind === 'port') {
    const p = doc.ports.find((x) => x.id === sel.id);
    if (p) body = <PortProps key={p.id} p={p} />;
  } else if (sel?.kind === 'wire' && doc.wires.some((w) => w.id === sel.id)) {
    const n = net.nets.find((x) => x.id === net.netOf.get(`w:${sel.id}`));
    body = (
      <>
        <h3>
          {t('wire')} · {t('net')} {n?.name}
        </h3>
        <button onClick={() => run((d) => ops.removeWires(d, [sel.id]))}>{t('delete')}</button>
      </>
    );
  } else if (sel?.kind === 'junction' && doc.junctions.some((j) => j.id === sel.id)) {
    body = (
      <>
        <h3>{t('junction')}</h3>
        <button onClick={() => run((d) => ops.removeJunction(d, sel.id))}>{t('delete')}</button>
      </>
    );
  } else if (sel?.kind === 'net') {
    const n = net.nets.find((x) => x.id === sel.id);
    if (n)
      body = (
        <>
          <h3>
            {t('net')} {n.name}
          </h3>
          <ul>
            {n.pins.slice(0, 200).map((p) => {
              const s = doc.symbols.find(
                (x) => x.deviceId === p.deviceId && Object.values(x.pins).includes(p.pinId),
              );
              return (
                <li key={p.deviceId + p.pinId}>
                  <button onClick={() => s && goto(s.sheetId, { kind: 'symbol', id: s.id })}>
                    {doc.devices.find((d) => d.id === p.deviceId)?.tag}:{p.pinId}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      );
  }
  return (
    <section className="props" key={sheetId}>
      <h2>{t('props')}</h2>
      {body}
    </section>
  );
}

function SheetProps() {
  const { doc, sheetId, run, t, f } = useApp();
  const s = doc.sheets.find((x) => x.id === sheetId)!;
  const cross = ops
    .crossings(doc, sheetId)
    .filter(
      (p) => !doc.junctions.some((j) => j.sheetId === sheetId && Math.hypot(j.x - p.x, j.y - p.y) < 0.1),
    );
  return (
    <>
      <h3>
        {t('sheet')} {s.no}
      </h3>
      <Field
        label={t('title')}
        value={s.title}
        onCommit={(title) =>
          run((d) => ({ ...d, sheets: d.sheets.map((x) => (x.id === s.id ? { ...x, title } : x)) }))
        }
      />
      <button onClick={() => run((d) => ops.removeSheet(d, s.id))}>{t('delete')}</button>
      {cross.length > 0 && (
        <>
          <h4>{t('crossings')}</h4>
          <ul>
            {cross.map((p) => (
              <li key={`${p.x};${p.y}`} className="row">
                <span className="num">
                  {f.num(p.x)}; {f.num(p.y)}
                </span>
                <button onClick={() => run((d) => ops.addJunction(d, sheetId, p).doc)}>{t('join')}</button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted">{t('empty.select')}</p>
    </>
  );
}

function DeviceProps({ d, s }: { d: Device; s?: SymbolInst }) {
  const { doc, net, run, t, sheetId, goto, select } = useApp();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const type = doc.library.types.find((x) => x.id === d.typeId);
  const views = doc.symbols.filter((x) => x.deviceId === d.id);
  const main = mainSymbol(doc, d.id);
  const def = s && doc.library.symbols.find((x) => x.id === s.symbolId);
  const no = (id: string) => doc.sheets.find((x) => x.id === id)?.no;
  const partName = (id: string) => doc.library.symbols.find((x) => x.id === id)?.name ?? id;
  const targets: [string, string][] = s
    ? [
        ...doc.symbols
          .filter((x) => x.sheetId === s.sheetId)
          .flatMap((x) =>
            Object.entries(x.pins).map(([p, no]): [string, string] => [
              JSON.stringify({ k: 'pin', symbolId: x.id, pin: p } satisfies End),
              `${doc.devices.find((y) => y.id === x.deviceId)?.tag}:${no}`,
            ]),
          ),
        ...doc.ports
          .filter((x) => x.sheetId === s.sheetId)
          .map((x): [string, string] => [
            JSON.stringify({ k: 'port', portId: x.id } satisfies End),
            `${t('port')} ${x.label}`,
          ]),
      ].sort((a, b) => natCmp(a[1], b[1]))
    : [];
  return (
    <>
      <h3>
        {d.tag} <small>{d.name}</small>
      </h3>
      <Field label={t('tag')} value={d.tag} onCommit={(v) => run((x) => ops.setTag(x, d.id, v))} />
      {d.tagLocked && (
        <p className="row">
          <small>{t('tagLocked')}</small>
          <button
            onClick={() =>
              run((x) => ({
                ...x,
                devices: x.devices.map((y) => (y.id === d.id ? { ...y, tagLocked: false } : y)),
              }))
            }
          >
            {t('unlock')}
          </button>
        </p>
      )}
      <Field
        label={t('article')}
        value={d.article}
        onCommit={(v) =>
          run((x) => ({
            ...x,
            devices: x.devices.map((y) => (y.id === d.id ? { ...y, article: v.trim() } : y)),
          }))
        }
      />
      <h4>{t('views')}</h4>
      <ul>
        {type?.parts.map((p) => {
          const v = views.find((x) => x.partId === p.id);
          return (
            <li key={p.id} className="row">
              <span>
                {partName(p.symbolId)} {Object.values(p.pins).join('/')}
              </span>
              {v ? (
                <button onClick={() => goto(v.sheetId, { kind: 'symbol', id: v.id })}>
                  {t('sheet')} {no(v.sheetId)}
                </button>
              ) : (
                <button
                  aria-label={`${t('placeHere')}: ${Object.values(p.pins).join('/')}`}
                  onClick={() => {
                    let id = '';
                    const n = doc.symbols.filter((x) => x.sheetId === sheetId).length;
                    if (
                      run((x) => {
                        const r = ops.placePart(x, d.id, p.id, sheetId, {
                          x: 60 + (n % 8) * 40,
                          y: 80 + Math.floor(n / 8) * 40,
                        });
                        id = r.symbol.id;
                        return r.doc;
                      })
                    )
                      select({ kind: 'symbol', id });
                  }}
                >
                  {t('placeHere')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {s && main && main.id !== s.id && (
        <button className="primary" onClick={() => goto(main.sheetId, { kind: 'symbol', id: main.id })}>
          {t('gotoMain')} {d.tag}
        </button>
      )}
      {s && def && (
        <>
          <h4>{t('position')}</h4>
          <div className="row">
            <NumField label="X" value={s.x} onCommit={(v) => run((x) => ops.moveSymbol(x, s.id, v, s.y))} />
            <NumField label="Y" value={s.y} onCommit={(v) => run((x) => ops.moveSymbol(x, s.id, s.x, v))} />
            <button
              onClick={() =>
                run((x) => ops.moveSymbol(x, s.id, s.x, s.y, ((s.rot + 90) % 360) as SymbolInst['rot']))
              }
            >
              {t('rotate')}
            </button>
          </div>
          <h4>{t('pins')}</h4>
          <ul className="pins">
            {def.pins.map((p) => {
              const pin = s.pins[p.id];
              const n = net.nets.find((x) => x.id === net.netOf.get(pinKey(d.id, pin)));
              const a = doc.assignments.find((x) => x.deviceId === d.id && x.pinId === pin);
              const c = doc.cables.find((x) => x.id === a?.cableId);
              const free = doc.cables.flatMap((x) =>
                ops
                  .reserveOf(doc, x)
                  .map((k): [string, string] => [`${x.id} ${k.id}`, `${x.tag}: ${k.no} ${k.color}`]),
              );
              return (
                <li key={p.id}>
                  <b>{pin}</b> <small>{p.purpose}</small>
                  <div className="row">
                    <span>{n ? `${t('net')} ${n.name}` : t('free')}</span>
                    {!n && (
                      <label className="chk">
                        <input
                          type="checkbox"
                          checked={d.unusedPins.includes(pin)}
                          onChange={(e) => run((x) => ops.setPinUnused(x, d.id, pin, e.target.checked))}
                        />
                        {t('unused')}
                      </label>
                    )}
                    {a && c ? (
                      <button onClick={() => run((x) => ops.releaseCore(x, a.id))}>
                        {c.tag}: {c.cores.find((k) => k.id === a.coreId)?.no} · {t('release')}
                      </button>
                    ) : (
                      free.length > 0 && (
                        <Pick
                          label={`${t('assign')} ${pin}`}
                          hideLabel
                          empty={t('assign')}
                          value=""
                          options={free}
                          onChange={(v) => {
                            const [cable, core] = v.split(' ');
                            if (v) run((x) => ops.assignCore(x, cable, core, d.id, pin));
                          }}
                        />
                      )
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <h4>{t('connect')}</h4>
          <div className="row">
            <Pick
              label={t('pin')}
              value={from}
              empty="—"
              options={def.pins.map((p) => [p.id, s.pins[p.id]])}
              onChange={setFrom}
            />
            <Pick label={t('connectTo')} value={to} empty="—" options={targets} onChange={setTo} />
            <button
              disabled={!from || !to}
              onClick={() => {
                if (
                  run(
                    (x) =>
                      ops.addWire(
                        x,
                        s.sheetId,
                        { k: 'pin', symbolId: s.id, pin: from },
                        JSON.parse(to) as End,
                      ).doc,
                  )
                )
                  setTo('');
              }}
            >
              {t('connect')}
            </button>
          </div>
          <Replace s={s} />
          <div className="row">
            <button onClick={() => run((x) => ops.removeSymbol(x, s.id))}>{t('removeSymbol')}</button>
            <button onClick={() => run((x) => ops.removeDevice(x, d.id))}>{t('removeDevice')}</button>
          </div>
        </>
      )}
    </>
  );
}

function Replace({ s }: { s: SymbolInst }) {
  const { doc, run, t } = useApp();
  const [id, setId] = useState('');
  const [map, setMap] = useState<Record<string, string>>({});
  const next = doc.library.symbols.find((x) => x.id === id);
  const lost = next ? ops.symbolLoss(doc, s.id, next) : [];
  return (
    <details>
      <summary>{t('replaceSymbol')}</summary>
      <Pick
        label={t('replaceSymbol')}
        hideLabel
        empty="—"
        value={id}
        options={doc.library.symbols.filter((x) => x.id !== s.symbolId).map((x) => [x.id, x.name])}
        onChange={(v) => {
          setId(v);
          setMap({});
        }}
      />
      {lost.map((l) => (
        <Pick
          key={l.pin}
          label={`${t('mapPin')} ${l.devicePin} (${l.purpose})`}
          value={map[l.pin] ?? ''}
          empty="—"
          options={[
            ['!', t('disconnect')],
            ...next!.pins.map((p): [string, string] => [p.id, `${p.id} · ${p.purpose}`]),
          ]}
          onChange={(v) => setMap({ ...map, [l.pin]: v })}
        />
      ))}
      <button
        disabled={!next}
        onClick={() => {
          const m = Object.fromEntries(
            Object.entries(map)
              .filter(([, v]) => v)
              .map(([k, v]) => [k, v === '!' ? null : v]),
          );
          if (run((x) => ops.replaceSymbol(x, s.id, id, m))) setId('');
        }}
      >
        {t('apply')}
      </button>
    </details>
  );
}

function PortProps({ p }: { p: Port }) {
  const { doc, run, t, goto } = useApp();
  const no = (id: string) => doc.sheets.find((x) => x.id === id)?.no;
  const peer = doc.ports.find((x) => x.id === p.peerId);
  const free = doc.ports.filter(
    (x) => x.id !== p.id && !doc.ports.some((y) => y.id === x.peerId && y.peerId === x.id),
  );
  const upd = (patch: Partial<Port>) =>
    run((d) => ({ ...d, ports: d.ports.map((x) => (x.id === p.id ? { ...x, ...patch } : x)) }));
  return (
    <>
      <h3>
        {t('port')} {p.label}
      </h3>
      <Field label={t('label')} value={p.label} onCommit={(label) => upd({ label })} />
      <div className="row">
        <NumField label="X" value={p.x} onCommit={(x) => upd({ x })} />
        <NumField label="Y" value={p.y} onCommit={(y) => upd({ y })} />
      </div>
      {peer?.peerId === p.id ? (
        <button className="primary" onClick={() => goto(peer.sheetId, { kind: 'port', id: peer.id })}>
          {t('goto')}: {t('sheet')} {no(peer.sheetId)}
        </button>
      ) : (
        <Pick
          label={t('peer')}
          value=""
          empty="—"
          options={free.map((x) => [x.id, `${x.label}, ${t('sheet')} ${no(x.sheetId)}`])}
          onChange={(v) => v && run((d) => ops.pairPorts(d, p.id, v))}
        />
      )}
      <button onClick={() => run((d) => ops.removePort(d, p.id))}>{t('delete')}</button>
    </>
  );
}

function NewCable() {
  const { doc, run, t, select } = useApp();
  const [type, setType] = useState(CABLE_TYPES[1].article);
  const [tag, setTag] = useState(`W${doc.cables.length + 1}`);
  return (
    <>
      <h3>{t('addCable')}</h3>
      <Field label={t('tag')} value={tag} onCommit={setTag} />
      <Pick
        label={t('cable')}
        value={type}
        options={CABLE_TYPES.map((c) => [c.article, `${c.name} (${c.colors.length})`])}
        onChange={setType}
      />
      <button
        className="primary"
        onClick={() => {
          let id = '';
          if (
            run((d) => {
              const r = ops.addCable(
                d,
                tag,
                CABLE_TYPES.find((c) => c.article === type)!,
              );
              id = r.cable.id;
              return r.doc;
            })
          )
            select({ kind: 'cable', id });
        }}
      >
        {t('addCable')}
      </button>
    </>
  );
}

function CableProps({ c }: { c: Cable }) {
  const { doc, run, t, f } = useApp();
  const devices = [...doc.devices]
    .sort((a, b) => natCmp(a.tag, b.tag))
    .map((d): [string, string] => [d.id, d.tag]);
  return (
    <>
      <h3>
        {c.tag} <small>{c.name}</small>
      </h3>
      <div className="row">
        <Pick
          label={t('from')}
          empty="—"
          value={c.fromDeviceId ?? ''}
          options={devices}
          onChange={(v) => run((d) => ops.setCable(d, c.id, { fromDeviceId: v || null }))}
        />
        <Pick
          label={t('to')}
          empty="—"
          value={c.toDeviceId ?? ''}
          options={devices}
          onChange={(v) => run((d) => ops.setCable(d, c.id, { toDeviceId: v || null }))}
        />
      </div>
      <p>
        {t('reserve')}: <b data-testid="reserve">{ops.reserveOf(doc, c).length}</b> / {c.cores.length}
      </p>
      <ul>
        {c.cores.map((k) => {
          const a = doc.assignments.find((x) => x.cableId === c.id && x.coreId === k.id);
          return (
            <li key={k.id} className="row">
              <span>
                {k.no} {k.color}
              </span>
              {a ? (
                <>
                  <span>
                    {doc.devices.find((d) => d.id === a.deviceId)?.tag}:{a.pinId}
                  </span>
                  <button onClick={() => run((d) => ops.releaseCore(d, a.id))}>{t('release')}</button>
                </>
              ) : (
                <span className="muted">{t('cable.reserve')}</span>
              )}
            </li>
          );
        })}
      </ul>
      <NumField
        label={t('allowance')}
        value={c.allowancePct}
        onCommit={(n) => run((d) => ops.setCable(d, c.id, { allowancePct: n }))}
      />
      <p>
        {t('route')}: <b>{f.m(c.route?.mm)}</b>{' '}
        {c.route?.status === 'review' && <span className="crit">({t('route.review')})</span>}
      </p>
      <button disabled={!c.route} onClick={() => run((d) => ops.recalcRoute(d, c.id))}>
        {t('route.recalc')}
      </button>
      <NumField
        label={t('purchase')}
        value={(c.purchase?.mm ?? 0) / 1000}
        onCommit={(n) => run((d) => ops.setPurchase(d, c.id, n * 1000, 'manual'))}
      />
      <p>
        {t('col.origin')}:{' '}
        {c.purchase ? `${t(`origin.${c.purchase.origin}`)}, ${f.date(c.purchase.at)}` : '—'}
      </p>
      <button disabled={!c.route} onClick={() => run((d) => ops.acceptProposal(d, c.id))}>
        {t('purchase.accept')}
      </button>
      <button onClick={() => run((d) => ops.removeCable(d, c.id))}>{t('delete')}</button>
    </>
  );
}
