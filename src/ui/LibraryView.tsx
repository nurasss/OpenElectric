import { useState } from 'react';
import { ElcError, type SymbolDef } from '../core/model';
import { check } from '../core/schema';
import { saveSymbolDef } from '../core/ops';
import { Field, NumField, useApp } from './ctx';
import { Graphics } from './Scheme';

const blank: SymbolDef = {
  id: '',
  name: '',
  author: '',
  rev: 0,
  article: '',
  graphics: [{ t: 'rect', x: -10, y: -5, w: 20, h: 10 }],
  pins: [{ id: '1', purpose: '', x: 0, y: -10, required: true }],
};
export function LibraryView() {
  const { doc, t, run, report } = useApp();
  const [s, setS] = useState<SymbolDef>(doc.library.symbols[0] ?? blank);
  const isNew = !doc.library.symbols.some((x) => x.id === s.id);
  const pin = (i: number, patch: Partial<SymbolDef['pins'][0]>) =>
    setS({ ...s, pins: s.pins.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  return (
    <div className="page-view">
      <p>
        {t('lib.pinned')}: <b>{doc.libraryRev}</b>. {t('lib.template')}:{' '}
        <code>{doc.library.designation.template}</code>
      </p>
      <div className="lib">
        <ul>
          {doc.library.symbols.map((x) => (
            <li key={x.id}>
              <button aria-current={x.id === s.id || undefined} onClick={() => setS(x)}>
                {x.name}{' '}
                <small>
                  {t('rev')} {x.rev}
                </small>
              </button>
            </li>
          ))}
          <li>
            <button onClick={() => setS(blank)}>{t('lib.new')}</button>
          </li>
        </ul>
        <section className="card" key={s.id || 'new'}>
          <svg viewBox="-30 -25 80 50" className="preview" role="img" aria-label={s.name || t('lib.new')}>
            <g className="symbol">
              <Graphics prims={s.graphics} />
              {s.pins.map((p) => (
                <circle key={p.id} cx={p.x} cy={p.y} r="1.2" className="pin" />
              ))}
            </g>
          </svg>
          <Field
            label={t('lib.id')}
            value={s.id}
            onCommit={(id) => setS({ ...s, id: id.trim() })}
            disabled={!isNew}
          />
          <Field label={t('name')} value={s.name} onCommit={(name) => setS({ ...s, name })} />
          <Field label={t('lib.author')} value={s.author} onCommit={(author) => setS({ ...s, author })} />
          <Field label={t('article')} value={s.article} onCommit={(article) => setS({ ...s, article })} />
          <Field
            label={t('lib.graphics')}
            value={JSON.stringify(s.graphics)}
            onCommit={(v) => {
              try {
                const graphics = JSON.parse(v) as SymbolDef['graphics'];
                check(graphics, [
                  (g, path) => {
                    const kinds: Record<string, string[]> = {
                      line: ['x1', 'y1', 'x2', 'y2'],
                      rect: ['x', 'y', 'w', 'h'],
                      circle: ['x', 'y', 'r'],
                      text: ['x', 'y', 'size'],
                    };
                    const o = g as Record<string, unknown>;
                    const need = kinds[String(o?.t)];
                    if (
                      !need ||
                      need.some((k) => !Number.isFinite(o[k])) ||
                      (o.t === 'text' && typeof o.s !== 'string')
                    )
                      throw new ElcError('BAD_FIELD', { path });
                  },
                ]);
                setS({ ...s, graphics });
              } catch (e) {
                report(e instanceof ElcError ? e : new ElcError('BAD_FIELD', { path: 'graphics' }));
                return false;
              }
            }}
          />
          <h3>{t('pins')}</h3>
          {s.pins.map((p, i) => (
            <fieldset key={i} className="row">
              <legend>
                {t('pin')} {i + 1}
              </legend>
              <Field label={t('pin')} value={p.id} onCommit={(id) => pin(i, { id: id.trim() })} />
              <Field label={t('lib.purpose')} value={p.purpose} onCommit={(purpose) => pin(i, { purpose })} />
              <NumField label="X" value={p.x} onCommit={(x) => pin(i, { x })} />
              <NumField label="Y" value={p.y} onCommit={(y) => pin(i, { y })} />
              <label className="chk">
                <input
                  type="checkbox"
                  checked={p.required}
                  onChange={(e) => pin(i, { required: e.target.checked })}
                />
                {t('lib.required')}
              </label>
              <button onClick={() => setS({ ...s, pins: s.pins.filter((_, j) => j !== i) })}>
                {t('delete')}
              </button>
            </fieldset>
          ))}
          <button
            onClick={() =>
              setS({
                ...s,
                pins: [
                  ...s.pins,
                  { id: String(s.pins.length + 1), purpose: '', x: 0, y: 10, required: true },
                ],
              })
            }
          >
            {t('lib.addPin')}
          </button>
          <button
            className="primary"
            onClick={() =>
              run((d) => {
                let n = saveSymbolDef(d, s);
                // Новый символ сразу доступен в каталоге как устройство из одной части.
                if (isNew) {
                  const type = {
                    id: s.id,
                    name: s.name,
                    prefix: 'X',
                    article: s.article,
                    category: s.name,
                    parts: [
                      {
                        id: 'main',
                        symbolId: s.id,
                        pins: Object.fromEntries(s.pins.map((p) => [p.id, p.id])),
                      },
                    ],
                  };
                  n = { ...n, library: { ...n.library, types: [...n.library.types, type] } };
                }
                setS(n.library.symbols.find((x) => x.id === s.id)!);
                return n;
              })
            }
          >
            {t('lib.save')}
          </button>
        </section>
      </div>
    </div>
  );
}
