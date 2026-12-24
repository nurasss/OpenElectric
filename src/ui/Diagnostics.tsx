import { useState } from 'react';
import type { Issue } from '../core/checks';
import { useApp, type Kind } from './ctx';

export function Diagnostics() {
  const { doc, issues, t, goto, setView } = useApp();
  const [limit, setLimit] = useState(50);
  const kindOf = (i: Issue): Kind | null => {
    const has = (l: { id: string }[]) => l.some((o) => o.id === i.objectId);
    if (has(doc.symbols)) return 'symbol';
    if (has(doc.devices)) return 'device';
    if (has(doc.ports)) return 'port';
    if (has(doc.wires)) return 'wire';
    return has(doc.cables) ? 'cable' : null;
  };
  const no = (id: string | null) => doc.sheets.find((s) => s.id === id)?.no;
  return (
    <section className="diag">
      <h2>
        {t('diag')} ({issues.length})
      </h2>
      {!issues.length && <p>{t('diag.ok')}</p>}
      <ul>
        {issues.slice(0, limit).map((i) => {
          const kind = kindOf(i);
          return (
            <li key={i.id} className={i.severity}>
              <button
                onClick={() => (kind ? goto(i.sheetId, { kind, id: i.objectId }) : setView('exchange'))}
              >
                <b>{t(i.severity)}.</b> {t(`i.${i.code}`, i.args)}
                {i.sheetId && (
                  <small>
                    {' '}
                    {t('sheet')} {no(i.sheetId)}
                  </small>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {issues.length > limit && <button onClick={() => setLimit(limit + 200)}>{t('more')}</button>}
    </section>
  );
}
