import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as PE } from 'react';
import type { End, Prim, Pt, SymbolDef, SymbolInst } from '../core/model';
import * as ops from '../core/ops';
import { pinPoint, SHEET, wirePath } from '../core/geometry';
import { mainSymbol } from '../core/exchange';
import { useApp, Pick, type Sel } from './ctx';

const GRID = 5;
const snap = (n: number) => Math.round(n / GRID) * GRID;
type Tool = 'select' | 'wire' | 'junction' | 'port' | 'place';
const near = (a: Pt, b: Pt, r: number) => Math.hypot(a.x - b.x, a.y - b.y) <= r;

export function Graphics({ prims }: { prims: Prim[] }) {
  return prims.map((g, i) =>
    g.t === 'line' ? (
      <line key={i} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} />
    ) : g.t === 'rect' ? (
      <rect key={i} x={g.x} y={g.y} width={g.w} height={g.h} />
    ) : g.t === 'circle' ? (
      <circle key={i} cx={g.x} cy={g.y} r={g.r} />
    ) : (
      <text key={i} x={g.x} y={g.y} fontSize={g.size} textAnchor="middle">
        {g.s}
      </text>
    ),
  );
}
function bounds(def: SymbolDef) {
  const xs = [-8, 8];
  const ys = [-8, 8];
  const add = (x: number, y: number) => {
    xs.push(x);
    ys.push(y);
  };
  for (const p of def.pins) add(p.x, p.y);
  for (const g of def.graphics)
    if (g.t === 'line') {
      add(g.x1, g.y1);
      add(g.x2, g.y2);
    } else if (g.t === 'rect') {
      add(g.x, g.y);
      add(g.x + g.w, g.y + g.h);
    } else if (g.t === 'circle') {
      add(g.x - g.r, g.y - g.r);
      add(g.x + g.r, g.y + g.r);
    }
  const [x, y] = [Math.min(...xs) - 1, Math.min(...ys) - 1];
  return { x, y, width: Math.max(...xs) + 1 - x, height: Math.max(...ys) + 1 - y };
}
export function Scheme() {
  const app = useApp();
  const { doc, net, sel, select, run, sheetId, setSheet, t, goto } = app;
  const [tool, setTool] = useState<Tool>('select');
  const [type, setType] = useState(doc.library.types[0]?.id ?? '');
  const [box, setBox] = useState({ x: 0, y: 0, w: SHEET.w, h: SHEET.h });
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; x: number; y: number } | null>(null);
  const [pan, setPan] = useState<Pt | null>(null);
  const [draft, setDraft] = useState<{ a: End; via: Pt[] } | null>(null);
  const [mouse, setMouse] = useState<Pt>({ x: 0, y: 0 });
  const svg = useRef<SVGSVGElement>(null);
  const view = useMemo(() => (drag ? ops.moveSymbol(doc, drag.id, drag.x, drag.y) : doc), [doc, drag]);
  const sheet = doc.sheets.find((s) => s.id === sheetId)!;
  const symbols = view.symbols.filter((s) => s.sheetId === sheetId);
  const wires = view.wires.filter((w) => w.sheetId === sheetId).map((w) => ({ w, path: wirePath(view, w) }));
  const ports = view.ports.filter((p) => p.sheetId === sheetId);
  const junctions = view.junctions.filter((j) => j.sheetId === sheetId);
  const crossings = useMemo(
    () =>
      tool === 'junction'
        ? ops
            .crossings(doc, sheetId)
            .filter((p) => !doc.junctions.some((j) => j.sheetId === sheetId && near(j, p, 0.1)))
        : [],
    [doc, sheetId, tool],
  );
  const tag = useMemo(() => new Map(doc.devices.map((d) => [d.id, d])), [doc.devices]);
  const defs = useMemo(() => new Map(doc.library.symbols.map((d) => [d.id, d])), [doc.library]);
  const sheetNo = (id: string) => doc.sheets.find((s) => s.id === id)?.no;

  const at = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  }, []);
  // Показать выбранный объект, если он вне видимой области.
  useEffect(() => {
    if (!sel) return;
    const o =
      sel.kind === 'symbol'
        ? doc.symbols.find((s) => s.id === sel.id)
        : sel.kind === 'port'
          ? doc.ports.find((s) => s.id === sel.id)
          : sel.kind === 'device'
            ? mainSymbol(doc, sel.id)
            : undefined;
    if (o)
      setBox((b) =>
        o.x > b.x && o.x < b.x + b.w && o.y > b.y && o.y < b.y + b.h
          ? b
          : { ...b, x: o.x - b.w / 2, y: o.y - b.h / 2 },
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);
  const zoom = useCallback((k: number, c?: Pt) => {
    setBox((b) => {
      const w = Math.min(2000, Math.max(40, b.w * k));
      const r = w / b.w;
      const p = c ?? { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      return { x: p.x - (p.x - b.x) * r, y: p.y - (p.y - b.y) * r, w, h: b.h * r };
    });
  }, []);
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, at(e));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoom, at]);
  useEffect(() => {
    setDraft(null);
    setBox({ x: 0, y: 0, w: SHEET.w, h: SHEET.h });
  }, [sheetId]);

  const place = (p: Pt) => {
    let id = '';
    const ok = run((d) => {
      const r = ops.addDevice(d, type, sheetId, { x: snap(p.x), y: snap(p.y) });
      id = r.symbol.id;
      return r.doc;
    });
    if (ok) {
      select({ kind: 'symbol', id });
      setTool('select');
    }
  };
  const finish = (b: End) => {
    if (draft && run((d) => ops.addWire(d, sheetId, draft.a, b, draft.via).doc)) setDraft(null);
  };
  const endAt = (p: Pt): End | null => {
    for (const s of symbols)
      for (const pin of Object.keys(s.pins)) {
        const q = pinPoint(doc, s, pin);
        if (q && near(p, q, 3.5)) return { k: 'pin', symbolId: s.id, pin };
      }
    const port = ports.find((x) => near(p, x, 3.5));
    return port ? { k: 'port', portId: port.id } : null;
  };
  const down = (e: PE) => {
    if (e.button === 1) {
      setPan(at(e));
      return;
    }
    if (e.button !== 0) return;
    const p = at(e);
    const g = { x: snap(p.x), y: snap(p.y) };
    if (tool === 'place') return place(p);
    if (tool === 'port') {
      let id = '';
      if (
        run((d) => {
          const r = ops.addPort(d, sheetId, g, `P${d.ports.length + 1}`);
          id = r.port.id;
          return r.doc;
        })
      )
        select({ kind: 'port', id });
      setTool('select');
      return;
    }
    if (tool === 'junction') {
      const c = crossings.find((q) => near(p, q, 5));
      if (c) run((d) => ops.addJunction(d, sheetId, c).doc);
      return;
    }
    if (tool === 'wire') {
      const end = endAt(p);
      if (!draft) setDraft({ a: end ?? { k: 'free', ...g }, via: [] });
      else if (end) finish(end);
      else setDraft({ ...draft, via: [...draft.via, g] });
      return;
    }
    select(null);
    setPan(p);
    svg.current!.setPointerCapture(e.pointerId);
  };
  const grab = (e: PE, s: SymbolInst) => {
    if (tool !== 'select' || e.button !== 0) return;
    e.stopPropagation();
    const p = at(e);
    select({ kind: 'symbol', id: s.id });
    setDrag({ id: s.id, dx: s.x - p.x, dy: s.y - p.y, x: s.x, y: s.y });
    svg.current!.setPointerCapture(e.pointerId);
    svg.current!.focus();
  };
  const move = (e: PE) => {
    const p = at(e);
    if (drag) setDrag({ ...drag, x: snap(p.x + drag.dx), y: snap(p.y + drag.dy) });
    else if (pan) setBox((b) => ({ ...b, x: b.x + pan.x - p.x, y: b.y + pan.y - p.y }));
    else if (draft) setMouse({ x: snap(p.x), y: snap(p.y) });
  };
  const up = () => {
    if (drag) {
      const s = doc.symbols.find((x) => x.id === drag.id);
      if (s && (s.x !== drag.x || s.y !== drag.y)) run((d) => ops.moveSymbol(d, drag.id, drag.x, drag.y));
    }
    setDrag(null);
    setPan(null);
  };
  const pick = (kind: Sel['kind'], id: string) => (e: PE) => {
    if (tool !== 'select') return;
    e.stopPropagation();
    select({ kind, id });
  };
  const remove = () => {
    if (!sel) return;
    const f = {
      symbol: (d: typeof doc) => ops.removeSymbol(d, sel.id),
      device: (d: typeof doc) => ops.removeDevice(d, sel.id),
      wire: (d: typeof doc) => ops.removeWires(d, [sel.id]),
      junction: (d: typeof doc) => ops.removeJunction(d, sel.id),
      port: (d: typeof doc) => ops.removePort(d, sel.id),
      cable: (d: typeof doc) => ops.removeCable(d, sel.id),
      net: null,
    }[sel.kind];
    if (f && run(f)) select(null);
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const s =
      sel?.kind === 'symbol'
        ? doc.symbols.find((x) => x.id === sel.id)
        : sel?.kind === 'device'
          ? mainSymbol(doc, sel.id)
          : undefined;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Escape') {
      setDraft(null);
      setTool('select');
      select(null);
    } else if (e.key === 'Enter' && draft) {
      const last = draft.via.at(-1);
      if (last) finish({ k: 'free', ...last });
    } else if (e.key === 'Enter' && tool === 'place') place({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
    else if (e.key === 'Delete') remove();
    else if (e.key === '+' || e.key === '=') zoom(1 / 1.25);
    else if (e.key === '-') zoom(1.25);
    else if (d && s) run((x) => ops.moveSymbol(x, s.id, s.x + d[0] * GRID, s.y + d[1] * GRID));
    else if (d) setBox((b) => ({ ...b, x: b.x + d[0] * 20, y: b.y + d[1] * 20 }));
    else if (e.code === 'KeyR' && s)
      run((x) => ops.moveSymbol(x, s.id, s.x, s.y, ((s.rot + 90) % 360) as SymbolInst['rot']));
    else return;
    e.preventDefault();
  };
  const selNet = sel?.kind === 'net' ? new Set(net.nets.find((n) => n.id === sel.id)?.keys) : null;
  const start =
    draft && wirePath(doc, { id: '', sheetId, a: draft.a, b: { k: 'free', ...mouse }, via: draft.via });
  const pts = (p: Pt[]) => p.map((q) => `${q.x},${q.y}`).join(' ');
  return (
    <div className="scheme">
      <div className="bar" role="toolbar" aria-label={t('tool')}>
        {(['select', 'wire', 'junction', 'port'] as Tool[]).map((k) => (
          <button
            key={k}
            aria-pressed={tool === k}
            onClick={() => {
              setTool(k);
              setDraft(null);
            }}
          >
            {t(`tool.${k}`)}
          </button>
        ))}
        <Pick
          label={t('catalog')}
          hideLabel
          value={type}
          onChange={setType}
          options={doc.library.types.map((x) => [x.id, `${x.prefix} · ${x.name}`])}
        />
        <button
          aria-pressed={tool === 'place'}
          onClick={() => {
            setTool('place');
            svg.current!.focus();
          }}
        >
          {t('add')}
        </button>
        <button onClick={() => run(ops.renumber)}>{t('renumber')}</button>
        <span className="grow" />
        <button aria-label={`${t('st.zoom')} −`} onClick={() => zoom(1.25)}>
          −
        </button>
        <span className="num">{Math.round((SHEET.w / box.w) * 100)}%</span>
        <button aria-label={`${t('st.zoom')} +`} onClick={() => zoom(1 / 1.25)}>
          +
        </button>
      </div>
      {tool !== 'select' && <p className="hint">{t(`hint.${tool}`)}</p>}
      <div className="paper">
        <svg
          ref={svg}
          tabIndex={0}
          role="application"
          aria-label={`${t('canvas')} ${t('sheet')} ${sheet.no}`}
          viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
          className={`tool-${tool}`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
        >
          <defs>
            <pattern id="grid" width={GRID * 2} height={GRID * 2} patternUnits="userSpaceOnUse">
              <circle cx="0" cy="0" r="0.35" className="dot" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={SHEET.w} height={SHEET.h} className="page" />
          <rect x="0" y="0" width={SHEET.w} height={SHEET.h} fill="url(#grid)" />
          <rect x="10" y="10" width={SHEET.w - 20} height={SHEET.h - 20} className="frame" />
          {wires.map(({ w, path }) => (
            <g
              key={w.id}
              data-wire={w.id}
              className={`wire ${sel?.id === w.id || selNet?.has(`w:${w.id}`) ? 'on' : ''}`}
              onPointerDown={pick('wire', w.id)}
            >
              <polyline points={pts(path)} className="fat" />
              <polyline points={pts(path)} />
            </g>
          ))}
          {start && <polyline points={pts(start)} className="draft" />}
          {junctions.map((j) => (
            <circle
              key={j.id}
              data-junction={j.id}
              cx={j.x}
              cy={j.y}
              r="1.6"
              className={`junction ${sel?.id === j.id ? 'on' : ''}`}
              onPointerDown={pick('junction', j.id)}
            />
          ))}
          {crossings.map((c, i) => (
            <circle key={i} data-crossing cx={c.x} cy={c.y} r="3" className="crossing" />
          ))}
          {ports.map((p) => {
            const peer = doc.ports.find((x) => x.id === p.peerId);
            return (
              <g
                key={p.id}
                data-port={p.id}
                className={`port ${sel?.id === p.id ? 'on' : ''} ${peer?.peerId === p.id ? '' : 'broken'}`}
                onPointerDown={pick('port', p.id)}
                onDoubleClick={() => peer && goto(peer.sheetId, { kind: 'port', id: peer.id })}
              >
                <circle cx={p.x} cy={p.y} r="2" />
                <text x={p.x + 3} y={p.y - 2} fontSize="4">
                  {p.label} → {peer ? sheetNo(peer.sheetId) : '?'}
                </text>
              </g>
            );
          })}
          {symbols.map((s) => {
            const def = defs.get(s.symbolId);
            const d = tag.get(s.deviceId);
            if (!def || !d) return null;
            const right = Math.max(...def.pins.map((p) => p.x), 5) + 7;
            const main = mainSymbol(doc, s.deviceId);
            const on = sel?.id === s.id || sel?.id === s.deviceId;
            return (
              <g
                key={s.id}
                data-symbol={s.id}
                transform={`translate(${s.x} ${s.y})`}
                className={`symbol ${on ? 'on' : ''}`}
                onPointerDown={(e) => grab(e, s)}
                onDoubleClick={() => main && goto(main.sheetId, { kind: 'symbol', id: main.id })}
              >
                <g transform={`rotate(${s.rot})`}>
                  <rect {...bounds(def)} className="hit" />
                  <Graphics prims={def.graphics} />
                </g>
                <text x={right} y="0" fontSize="4.5" className="tag">
                  {d.tag}
                </text>
                {main && main.id !== s.id && (
                  <text x={right} y="5" fontSize="3.4" className="ref">
                    → {sheetNo(main.sheetId)}
                  </text>
                )}
                {def.pins.map((p) => {
                  const q = pinPoint(view, s, p.id)!;
                  const unused = d.unusedPins.includes(s.pins[p.id]);
                  return (
                    <g
                      key={p.id}
                      transform={`translate(${q.x - s.x} ${q.y - s.y})`}
                      data-pin={`${d.tag}:${s.pins[p.id]}`}
                    >
                      <circle r="1.2" className={`pin ${unused ? 'unused' : ''}`} />
                      <text x="1.5" y={p.y < 0 ? 4 : -1.8} fontSize="2.8" className="pinno">
                        {s.pins[p.id]}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
        {!doc.devices.length && tool === 'select' && (
          <div className="empty">
            <h2>{t('empty.title')}</h2>
            <p>{t('empty.text')}</p>
            <button
              className="primary"
              onClick={() => {
                setTool('place');
                svg.current!.focus();
              }}
            >
              {t('empty.title')}
            </button>
          </div>
        )}
      </div>
      <div className="tabs" role="group" aria-label={t('sheets')}>
        {[...doc.sheets]
          .sort((a, b) => a.no - b.no)
          .map((s) => (
            <button key={s.id} aria-pressed={s.id === sheetId} onClick={() => setSheet(s.id)}>
              {s.no} {s.title}
            </button>
          ))}
      </div>
    </div>
  );
}
