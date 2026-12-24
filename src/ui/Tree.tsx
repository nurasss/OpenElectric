import { useMemo, useState } from 'react';
import { natCmp } from '../core/model';
import { mainSymbol } from '../core/exchange';
import { useApp } from './ctx';

const PAGE = 100;
export function Tree({ onAddSheet }: { onAddSheet: () => void }) {
  const { doc, net, sel, select, goto, sheetId, setSheet, setView, t, issues } = useApp();
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const bad = useMemo(() => {
    const s = new Set<string>();
    const dev = new Map(doc.symbols.map((x) => [x.id, x.deviceId]));
    for (const i of issues) if (i.severity === 'critical') s.add(i.objectId).add(dev.get(i.objectId) ?? '');
    return s;
  }, [issues, doc.symbols]);
  const hit = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const devices = useMemo(() => [...doc.devices].sort((a, b) => natCmp(a.tag, b.tag)), [doc.devices]).filter(
    (d) => hit(`${d.tag} ${d.name}`),
  );
  const tag = useMemo(() => new Map(doc.devices.map((d) => [d.id, d.tag])), [doc.devices]);
  const mark = (id: string) =>
    bad.has(id) ? (
      <b className="crit" title={t('critical')}>
        {' '}
        !
      </b>
    ) : null;
  const nets = net.nets.filter((n) => n.pins.length > 1);
  const cur = (kind: string, id: string) => (sel?.kind === kind && sel.id === id ? true : undefined);
  return (
    <section className="tree">
      <h2>{t('tree')}</h2>
      <input
        type="search"
        aria-label={t('search')}
        placeholder={t('search')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <details open>
        <summary>
          {t('sheets')} ({doc.sheets.length})
        </summary>
        <ul>
          {[...doc.sheets]
            .sort((a, b) => a.no - b.no)
            .map((s) => (
              <li key={s.id}>
                <button
                  aria-current={s.id === sheetId || undefined}
                  onClick={() => {
                    setSheet(s.id);
                    setView('scheme');
                  }}
                >
                  {t('sheet')} {s.no} {s.title}
                </button>
              </li>
            ))}
        </ul>
        <button onClick={onAddSheet}>{t('addSheet')}</button>
      </details>
      <details open>
        <summary>
          {t('devices')} ({devices.length})
        </summary>
        <ul>
          {devices.slice(0, limit).map((d) => (
            <li key={d.id}>
              <button
                aria-current={cur('device', d.id)}
                onClick={() => {
                  const m = mainSymbol(doc, d.id);
                  goto(m?.sheetId ?? null, { kind: 'device', id: d.id });
                }}
              >
                <b>{d.tag}</b>
                {mark(d.id)} <small>{d.name}</small>
              </button>
            </li>
          ))}
        </ul>
        {devices.length > limit && <button onClick={() => setLimit(limit + PAGE)}>{t('more')}</button>}
      </details>
      <details open={doc.ports.length > 0 && doc.ports.length < 20}>
        <summary>
          {t('ports')} ({doc.ports.length})
        </summary>
        <ul>
          {doc.ports
            .filter((p) => hit(p.label))
            .slice(0, limit)
            .map((p) => (
              <li key={p.id}>
                <button
                  aria-current={cur('port', p.id)}
                  onClick={() => goto(p.sheetId, { kind: 'port', id: p.id })}
                >
                  {p.label}
                  {mark(p.id)}{' '}
                  <small>
                    {t('sheet')} {doc.sheets.find((s) => s.id === p.sheetId)?.no}
                  </small>
                </button>
              </li>
            ))}
        </ul>
      </details>
      <details open>
        <summary>
          {t('cables')} ({doc.cables.length})
        </summary>
        <ul>
          {doc.cables
            .filter((c) => hit(c.tag))
            .map((c) => (
              <li key={c.id}>
                <button aria-current={cur('cable', c.id)} onClick={() => select({ kind: 'cable', id: c.id })}>
                  <b>{c.tag}</b>
                  {mark(c.id)} <small>{c.name}</small>
                </button>
              </li>
            ))}
        </ul>
        <button onClick={() => select({ kind: 'cable', id: '' })}>{t('addCable')}</button>
      </details>
      <details>
        <summary>
          {t('nets')} ({nets.length})
        </summary>
        <ul>
          {nets.slice(0, limit).map((n) => (
            <li key={n.id}>
              <button aria-current={cur('net', n.id)} onClick={() => select({ kind: 'net', id: n.id })}>
                <b>{n.name}</b>{' '}
                <small>
                  {n.pins
                    .slice(0, 6)
                    .map((p) => `${tag.get(p.deviceId)}:${p.pinId}`)
                    .join(', ')}
                </small>
              </button>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
