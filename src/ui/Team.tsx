import { useCallback, useEffect, useState } from 'react';
import { ElcError, uid } from '../core/model';
import type { AuditRow, Member, RemoteRemark } from '../platform/api';
import { saveFile } from '../platform/native';
import { Table, useApp } from './ctx';

const ROLES = ['reader', 'commenter', 'editor', 'reviewer', 'publisher', 'admin', 'auditor'];
/** Замечания, участники и журнал проекта на сервере — по ролям. */
export function Team({ project, roles, rev }: { project: string; roles: string[]; rev: number | null }) {
  const { api, doc, t, f, report, task, setMe } = useApp();
  const [remarks, setRemarks] = useState<RemoteRemark[]>([]);
  const [text, setText] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [form, setForm] = useState<Member>({ login: '', roles: ['reader'], canExport: false });
  const [log, setLog] = useState<AuditRow[]>([]);
  const has = (r: string) => roles.includes(r);
  const [admin, auditor] = [has('admin'), has('auditor')];
  const refresh = useCallback(async () => {
    if (rev) setRemarks(await api.remarks(doc.artifactId));
    if (admin) setMembers(await api.members(project));
    if (auditor) setLog(await api.audit(project));
  }, [api, project, doc.artifactId, rev, admin, auditor]);
  useEffect(() => void refresh().catch(report), [refresh, report]);
  const exportLog = () =>
    task(t('team.audit'), async (signal) => {
      const { operationId } = await api.exportAudit(project);
      // 202: итог запрашивается по ID операции.
      for (;;) {
        await new Promise((r) => setTimeout(r, 1000));
        signal.throwIfAborted();
        const op = await api.operation(operationId);
        if (op.status === 'failed') throw new ElcError('INTERNAL');
        if (op.status === 'done')
          return saveFile('audit.csv', await api.download(op.result.download), 'text/csv');
      }
    });
  return (
    <>
      {rev && (
        <section className="card">
          <h2>{t('remarks')}</h2>
          <ul>
            {remarks.map((r) => (
              <li key={r.id} className="row">
                <span>
                  {t('rev')} {r.rev} · {r.author} · {f.date(r.at)}: {r.body.text}{' '}
                  {r.status === 'closed' && <small>({r.closed_by})</small>}
                </span>
                {r.status === 'open' && has('reviewer') && (
                  <button onClick={() => void api.closeRemark(r.id).then(refresh).catch(report)}>
                    {t('remark.close')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {['commenter', 'editor', 'reviewer'].some(has) && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                void api
                  .addRemark(doc.artifactId, { id: uid('rem'), rev, text })
                  .then(() => setText(''))
                  .then(refresh)
                  .catch(report);
              }}
            >
              <label>
                {t('team.remark')}
                <input required maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
              <button>{t('add')}</button>
            </form>
          )}
        </section>
      )}
      {admin && (
        <section className="card">
          <h2>{t('team.members')}</h2>
          <ul>
            {members.map((m) => (
              <li key={m.login} className="row">
                <span>
                  <b>{m.login}</b> {m.roles.map((r) => t(`role.${r}`)).join(', ')}{' '}
                  {m.canExport && `· ${t('team.export')}`}
                </span>
                <button aria-label={`${t('team.edit')} ${m.login}`} onClick={() => setForm(m)}>
                  {t('team.edit')}
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void api
                .setMember(project, form)
                .then(refresh)
                // Собственные роли могли измениться.
                .then(async () => setMe(await api.me()))
                .catch(report);
            }}
          >
            <label>
              {t('srv.login')}
              <input
                required
                value={form.login}
                onChange={(e) => setForm({ ...form, login: e.target.value })}
              />
            </label>
            <fieldset className="row">
              <legend>{t('srv.roles')}</legend>
              {ROLES.map((r) => (
                <span key={r} className="chk">
                  <input
                    id={`role-${r}`}
                    type="checkbox"
                    checked={form.roles.includes(r)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        roles: e.target.checked ? [...form.roles, r] : form.roles.filter((x) => x !== r),
                      })
                    }
                  />
                  <label htmlFor={`role-${r}`}>{t(`role.${r}`)}</label>
                </span>
              ))}
              <span className="chk">
                <input
                  id="can-export"
                  type="checkbox"
                  checked={form.canExport}
                  onChange={(e) => setForm({ ...form, canExport: e.target.checked })}
                />
                <label htmlFor="can-export">{t('team.export')}</label>
              </span>
            </fieldset>
            <button>{t('apply')}</button>
          </form>
        </section>
      )}
      {auditor && (
        <section className="card">
          <h2>{t('team.audit')}</h2>
          <button onClick={() => void exportLog()}>{t('export.csv')}</button>
          <Table
            caption={t('team.audit')}
            rows={[
              [
                t('team.time'),
                t('team.actor'),
                t('team.action'),
                t('object'),
                t('rev'),
                t('team.outcome'),
                'traceId',
              ],
              ...log.map((r) => [
                f.date(r.at),
                r.actor,
                r.action,
                r.target,
                r.newRev ? `${r.prevRev ?? '—'} → ${r.newRev}` : '',
                r.outcome,
                r.traceId.slice(0, 8),
              ]),
            ]}
          />
        </section>
      )}
    </>
  );
}
