import { useCallback, useEffect, useRef, useState } from 'react';
import { ElcError, uid } from '../core/model';
import * as x from '../core/exchange';
import type { TransferRow } from '../platform/api';
import { saveFile } from '../platform/native';
import { Field, Table, useApp } from './ctx';
import { ImpactTable } from './Plan';

export function Exchange() {
  const { doc, rev, store, api, me, t, f, run, report, task, save, dirty, say } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [inb, setInb] = useState<{ p: x.InboundPreview; transfer?: string } | null>(null);
  const [reason, setReason] = useState('');
  const [box, setBox] = useState<Awaited<ReturnType<typeof store.inbox>>>([]);
  const [remote, setRemote] = useState<TransferRow[]>([]);
  const [map, setMap] = useState('');
  const refresh = useCallback(async () => {
    setBox(await store.inbox());
    if (me?.projects.some((p) => p.projectId === doc.projectId))
      setRemote(await api.transfers(doc.projectId));
  }, [store, api, me, doc.projectId]);
  useEffect(() => void refresh().catch(report), [refresh, report]);

  /** Выпуски и заявки берутся из опубликованной ревизии, проекции — из сохранённой. */
  const build = async (r: x.Route) => {
    if (r.type === 'projection') {
      const n = dirty || !rev ? await save() : rev;
      return n ? x.makeEnvelope(doc, r.id, n) : null;
    }
    const rel = (await store.releases(doc.artifactId)).find((q) => q.state === 'published');
    if (!rel) {
      say(t('ex.needRelease'));
      return null;
    }
    return x.makeEnvelope(await store.revision(doc.artifactId, rel.rev), r.id, rel.rev);
  };
  const send = async (r: x.Route) => {
    const head = await api.artifact(doc.artifactId);
    const at = head.revisions.find((q) => r.type === 'projection' || q.state === 'published');
    if (!at) throw new ElcError('NOT_RELEASED');
    const res = await api.send(x.makeEnvelope(await api.revision(doc.artifactId, at.rev), r.id, at.rev));
    say(`${r.id}: ${res.transferId}`);
    await refresh();
  };
  const receive = async (raw: string, transfer?: string) => {
    let id = uid('in');
    try {
      let env: unknown;
      try {
        env = JSON.parse(raw);
      } catch {
        throw new ElcError('BAD_FIELD', { path: 'JSON' });
      }
      const e = env as { eventId?: string };
      if (typeof e?.eventId === 'string') id = e.eventId;
      const p = x.previewInbound(doc, env);
      if (p.replay) {
        say(t('ex.replay'));
        // Решение уже есть в проекте, но могло не дойти до сервера.
        if (transfer) await api.decide(transfer, 'accept', '');
      } else setInb({ p, transfer });
      await store.putInbox(id, raw, 'received');
    } catch (e) {
      // Незнакомый или ошибочный пакет сохраняется для диагностики без применения.
      if (raw.length < 5e6)
        await store.putInbox(id, raw, 'quarantined', e instanceof ElcError ? e.code : 'BAD_FIELD');
      report(e);
    }
    await refresh();
  };
  const decide = async (d: 'accept' | 'postpone' | 'pin') => {
    if (!inb || !run((q) => x.decideInbound(q, inb.p.env, d, reason))) return;
    await store.putInbox(inb.p.env.eventId, '', d);
    if (inb.transfer) await api.decide(inb.transfer, d, reason);
    setInb(null);
    setReason('');
    await refresh();
  };
  return (
    <div className="page-view">
      <section className="card">
        <h2>{t('ex.out')}</h2>
        <Table
          caption={t('ex.out')}
          rows={[
            ['ID', t('to'), t('name'), t('col.category'), ''],
            ...x.ROUTES.filter((r) => r.source === 'OpenElectric').map((r) => [
              r.id,
              r.target,
              r.kind,
              t(`type.${r.type}`),
              <span className="row" key={r.id}>
                <button
                  aria-label={`${t('ex.file')} ${r.id}`}
                  onClick={() =>
                    void task(r.id, async () => {
                      const e = await build(r);
                      if (e)
                        await saveFile(
                          `${r.id}-${r.kind}.json`,
                          JSON.stringify(e, null, 1),
                          'application/json',
                        );
                    })
                  }
                >
                  {t('ex.file')}
                </button>
                {me && (
                  <button
                    aria-label={`${t('ex.send')} ${r.id}`}
                    onClick={() => void task(r.id, () => send(r))}
                  >
                    {t('ex.send')}
                  </button>
                )}
              </span>,
            ]),
          ]}
        />
      </section>
      <section className="card">
        <h2>{t('ex.in')}</h2>
        <button onClick={() => file.current!.click()}>{t('ex.open')}</button>
        <input
          ref={file}
          hidden
          type="file"
          accept=".json"
          aria-label={t('ex.open')}
          onChange={(e) => {
            const q = e.target.files?.[0];
            e.target.value = '';
            if (q) void task(t('ex.open'), async () => receive(await q.text()));
          }}
        />
        {inb && (
          <div className="card">
            <h3>
              {inb.p.route.id} · {inb.p.env.source.app} · {t('rev')} {inb.p.env.source.rev}
            </h3>
            {inb.p.impact && <ImpactTable impact={inb.p.impact} />}
            {inb.p.values.length > 0 && (
              <Table
                caption={t('values')}
                rows={[
                  [t('name'), t('before'), t('after')],
                  ...inb.p.values.map((v) => {
                    const o = doc.designValues.find((q) => q.id === v.id);
                    return [v.name, o ? `${f.num(o.value)} ${o.unit}` : '—', `${f.num(v.value)} ${v.unit}`];
                  }),
                ]}
              />
            )}
            <Field label={t('reason')} value={reason} onCommit={setReason} />
            <div className="row">
              <button className="primary" onClick={() => void decide('accept').catch(report)}>
                {t('dec.accept')}
              </button>
              <button onClick={() => void decide('postpone').catch(report)}>{t('dec.postpone')}</button>
              <button onClick={() => void decide('pin').catch(report)}>{t('dec.pin')}</button>
            </div>
          </div>
        )}
        <ul>
          {remote
            .filter((r) => r.sourceApp !== 'OpenElectric' && ['proposed', 'postponed'].includes(r.status))
            .map((r) => (
              <li key={r.transferId}>
                <button
                  onClick={() =>
                    void task(r.transferId, async () =>
                      receive(JSON.stringify((await api.transfer(r.transferId)).envelope), r.transferId),
                    )
                  }
                >
                  {r.route} · {r.sourceApp} · {t('rev')} {r.sourceRev}
                </button>
              </li>
            ))}
        </ul>
      </section>
      <section className="card">
        <h2>{t('ex.links')}</h2>
        {!doc.links.length && <p>{t('none')}</p>}
        {doc.links.map((l) => (
          <div key={l.id} className="row">
            <span>
              {l.route} · {l.app} · {l.artifactId} · {t('rev')} {l.rev} · <b>{t(`link.${l.status}`)}</b>{' '}
              {l.status === 'pinned' && l.reason}
            </span>
            {l.status !== 'broken' && l.status !== 'detached' && (
              <button onClick={() => run((d) => x.breakLink(d, l.id, 'manual'))}>{t('link.break')}</button>
            )}
            {(l.status === 'broken' || l.status === 'stale') && (
              <>
                <button onClick={() => run((d) => x.repairLink(d, l.id, { restore: true }))}>
                  {t('link.restore')}
                </button>
                <Field label="artifactId" value={map} onCommit={setMap} />
                <button onClick={() => run((d) => x.repairLink(d, l.id, { artifactId: map, objectMap: {} }))}>
                  {t('link.map')}
                </button>
                <button onClick={() => run((d) => x.repairLink(d, l.id, { detach: true }))}>
                  {t('link.detach')}
                </button>
              </>
            )}
          </div>
        ))}
        {doc.journal.length > 0 && (
          <details>
            <summary>{t('journal')}</summary>
            <ul>
              {doc.journal
                .slice(-50)
                .reverse()
                .map((j, i) => (
                  <li key={i}>
                    {f.date(j.at)} · {j.action} · {j.target} {j.detail}
                  </li>
                ))}
            </ul>
          </details>
        )}
        {doc.designValues.length > 0 && (
          <Table
            caption={t('values')}
            rows={[
              [t('values'), '', ''],
              ...doc.designValues.map((v) => [
                v.name,
                `${f.num(v.value)} ${v.unit}`,
                `${v.source.app} ${v.source.rev}`,
              ]),
            ]}
          />
        )}
      </section>
      {box.some((b) => b.status === 'quarantined') && (
        <section className="card">
          <h2>{t('ex.quarantine')}</h2>
          <ul>
            {box
              .filter((b) => b.status === 'quarantined')
              .map((b) => (
                <li key={b.id} className="row">
                  <span>
                    {f.date(b.at)} · {b.id} · {b.error}
                  </span>
                  <button onClick={() => void saveFile(`${b.id}.json`, b.body)}>{t('open')}</button>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
