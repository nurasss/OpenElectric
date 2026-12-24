import { useMemo, useState } from 'react';
import { reportTable, toCsv, type ReportKind } from '../core/reports';
import { canonical } from '../core/canonical';
import type { Doc } from '../core/model';
import { saveFile } from '../platform/native';
import { Table, useApp, type Ctx } from './ctx';

export const exportPdf = (app: Ctx, doc: Doc, stamp: string) =>
  app.task(app.t('export.pdf'), async (signal, progress) => {
    // Библиотека PDF загружается по требованию и не замедляет старт редактора.
    const { buildPdf } = await import('../core/pdf');
    const font = new Uint8Array(await (await fetch('/fonts/NotoSans-Regular.ttf')).arrayBuffer());
    const bytes = await buildPdf(doc, {
      t: app.t,
      font,
      stamp,
      signal,
      onProgress: (a, b) => progress(a / b),
    });
    await saveFile(`${doc.name}.pdf`, bytes, 'application/pdf');
  });
const KINDS: ReportKind[] = ['bom', 'nets', 'pins', 'cables'];
export function Reports() {
  const app = useApp();
  const { doc, net, t, rev, dirty } = app;
  const [kind, setKind] = useState<ReportKind>('bom');
  const [limit, setLimit] = useState(200);
  const rows = useMemo(() => reportTable(doc, kind, t, net), [doc, kind, t, net]);
  const stamp = `${t('rev')} ${rev}${dirty ? ` + ${t('draftStamp')}` : ''}`;
  return (
    <div className="page-view">
      <div className="bar">
        {KINDS.map((k) => (
          <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>
            {t(`report.${k}`)}
          </button>
        ))}
        <span className="grow" />
        <button
          onClick={() => void saveFile(`${doc.name} ${t(`report.${kind}`)}.csv`, toCsv(rows), 'text/csv')}
        >
          {t('export.csv')}
        </button>
        <button onClick={() => void exportPdf(app, doc, stamp)}>{t('export.pdf')}</button>
        <button onClick={() => void saveFile(`${doc.name}.json`, canonical(doc), 'application/json')}>
          {t('export.json')}
        </button>
      </div>
      <h2>
        {t(`report.${kind}`)} <small>{stamp}</small>
      </h2>
      <Table caption={t(`report.${kind}`)} rows={rows.slice(0, limit + 1)} />
      {rows.length > limit + 1 && <button onClick={() => setLimit(limit + 500)}>{t('more')}</button>}
    </div>
  );
}
