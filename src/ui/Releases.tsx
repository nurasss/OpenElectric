import { useCallback, useEffect, useState } from 'react';
import { nowUtc, uid, type Doc } from '../core/model';
import { runChecks } from '../core/checks';
import { diffDocs, impactOf, transition, TRANSITIONS, type Action, type Release } from '../core/revisions';
import { Field, Table, useApp } from './ctx';
import { exportPdf } from './Reports';

const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : (JSON.stringify(v) ?? '—');
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
};
export function Diff({ a, b }: { a: Doc; b: Doc }) {
  const { t } = useApp();
  const diff = diffDocs(a, b);
  const impact = impactOf(a, b);
  const name = (coll: string, id: string) => {
    const find = (d: Doc) =>
      (d as unknown as Record<string, { id: string; tag?: string; label?: string; no?: number }[]>)[
        coll
      ]?.find?.((o) => o.id === id);
    const o = find(b) ?? find(a);
    return `${coll} ${o?.tag ?? o?.label ?? o?.no ?? id}`;
  };
  if (!diff.length) return <p>{t('diff.none')}</p>;
  return (
    <>
      <h3>{t('diff.changes')}</h3>
      <Table
        caption={t('diff.changes')}
        rows={[
          [t('object'), t('property'), t('before'), t('after')],
          ...diff
            .slice(0, 300)
            .flatMap((c) =>
              c.props.length
                ? c.props.map((p) => [name(c.coll, c.id), p.prop, short(p.before), short(p.after)])
                : [[name(c.coll, c.id), t(`kind.${c.kind}`), '', '']],
            ),
        ]}
      />
      <h3>{t('diff.impact')}</h3>
      <Table
        caption={t('diff.impact')}
        rows={[
          [t('object'), t('before'), t('after')],
          ...impact
            .slice(0, 300)
            .map((i) => [
              `${t(`stage.${i.stage}`)}: ${i.stage === 'nets' ? '' : i.target}`,
              short(i.before),
              short(i.after),
            ]),
        ]}
      />
    </>
  );
}
export function Releases() {
  const app = useApp();
  const { doc, rev, store, t, f, save, report, me, dirty } = app;
  const [list, setList] = useState<Release[]>([]);
  const [revs, setRevs] = useState<{ rev: number; at: string; sha: string }[]>([]);
  const [reason, setReason] = useState('');
  const [old, setOld] = useState<{ rev: number; doc: Doc } | null>(null);
  const refresh = useCallback(async () => {
    setList(await store.releases(doc.artifactId));
    setRevs(await store.revisions(doc.artifactId));
  }, [store, doc.artifactId]);
  useEffect(() => void refresh().catch(report), [refresh, rev, report]);
  const create = async () => {
    const r = dirty || !rev ? await save() : rev;
    if (!r) return;
    const all = await store.revisions(doc.artifactId);
    if ((await store.releases(doc.artifactId)).some((x) => x.rev === r)) return;
    await store.putRelease({
      id: uid('rel'),
      artifactId: doc.artifactId,
      rev: r,
      state: 'draft',
      sha256: all.find((x) => x.rev === r)!.sha,
      decisions: [],
    });
    await refresh();
  };
  const act = async (r: Release, a: Action) => {
    try {
      const snap = await store.revision(r.artifactId, r.rev);
      await store.putRelease(transition(r, a, me?.login ?? 'local', nowUtc(), reason, runChecks(snap)));
      setReason('');
      await refresh();
    } catch (e) {
      report(e);
    }
  };
  return (
    <div className="page-view">
      <div className="bar">
        <button className="primary" onClick={() => void create().catch(report)}>
          {t('rel.create')}
        </button>
        <Field label={t('reason')} value={reason} onCommit={setReason} />
      </div>
      <p className="muted">{t('rel.local')}</p>
      {list.map((r) => (
        <section className="card" key={r.id}>
          <h2>
            {t('rev')} {r.rev} · <span className={`state ${r.state}`}>{t(`state.${r.state}`)}</span>
          </h2>
          <ul>
            {r.decisions.map((d, i) => (
              <li key={i}>
                {f.date(d.at)} · {t(`act.${d.action}`)} · {d.by} {d.reason && `· ${t('reason')}: ${d.reason}`}
              </li>
            ))}
          </ul>
          <div className="row">
            {(Object.keys(TRANSITIONS) as Action[])
              .filter((a) => TRANSITIONS[a].from === r.state)
              .map((a) => (
                <button key={a} onClick={() => void act(r, a)}>
                  {t(`act.${a}`)}
                </button>
              ))}
            <button
              onClick={() =>
                void store
                  .revision(r.artifactId, r.rev)
                  .then((d) => exportPdf(app, d, `${t('rev')} ${r.rev}, ${t(`state.${r.state}`)}`))
                  .catch(report)
              }
            >
              {t('export.pdf')}
            </button>
          </div>
        </section>
      ))}
      {old && (
        <section className="card">
          <h2>
            {t('rev')} {old.rev} → {t('draftStamp')}
          </h2>
          <Diff a={old.doc} b={doc} />
          <button onClick={() => setOld(null)}>{t('close')}</button>
        </section>
      )}
      <Table
        caption={t('rev')}
        rows={[
          [t('rev'), t('st.saved'), ''],
          ...revs.slice(0, 100).map((r) => [
            r.rev,
            f.date(r.at),
            <button
              key={r.rev}
              onClick={() =>
                void store
                  .revision(doc.artifactId, r.rev)
                  .then((d) => setOld({ rev: r.rev, doc: d }))
                  .catch(report)
              }
            >
              {t('compare')}
            </button>,
          ]),
        ]}
      />
    </div>
  );
}
