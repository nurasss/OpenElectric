import { useCallback, useEffect, useState } from 'react';
import type { Action } from '../core/revisions';
import { merge3, TRANSITIONS } from '../core/revisions';
import { copyDoc } from '../core/ops';
import type { RemoteArtifact } from '../platform/api';
import type { Conflict, OpRow } from '../platform/store';
import { isDesktop } from '../platform/native';
import { Field, Table, useApp } from './ctx';
import { Team } from './Team';

export function Server() {
  const { doc, api, me, setMe, store, t, f, report, save, reload, task, dirty } = useApp();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState(api.base);
  const [queue, setQueue] = useState<OpRow[]>([]);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [choices, setChoices] = useState<Record<string, 'local' | 'remote'>>({});
  const [remote, setRemote] = useState<
    { artifactId: string; name: string; rev: number; projectId: string }[]
  >([]);
  const [head, setHead] = useState<RemoteArtifact | null>(null);
  const [reason, setReason] = useState('');
  const [linked, setLinked] = useState(false);
  const project = me?.projects.find((p) => p.projectId === doc.projectId);

  const local = useCallback(async () => {
    setQueue(await store.queue());
    setConflict(await store.conflict(doc.artifactId));
    setLinked(!!(await store.list()).find((a) => a.id === doc.artifactId)?.remote);
  }, [store, doc.artifactId]);
  const online = useCallback(async () => {
    if (!me) return;
    const lists = await Promise.all(
      me.projects.map(async (p) =>
        (await api.artifacts(p.projectId)).map((a) => ({ ...a, projectId: p.projectId })),
      ),
    );
    setRemote(lists.flat());
    setHead(
      lists.flat().some((a) => a.artifactId === doc.artifactId) ? await api.artifact(doc.artifactId) : null,
    );
  }, [api, me, doc.artifactId]);
  useEffect(() => {
    void local().catch(report);
    const timer = setInterval(() => void local().catch(report), 1500);
    return () => clearInterval(timer);
  }, [local, report]);
  useEffect(() => void online().catch(report), [online, report, queue.length]);
  useEffect(() => {
    // Действующий сеанс подхватывается молча.
    if (!me && (!isDesktop || api.base)) void api.me().then(setMe, () => {});
  }, [api, me, setMe]);

  const signIn = async () => {
    if (isDesktop) {
      const u = new URL(url);
      if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))
        throw new Error('https');
      api.base = u.origin;
      localStorage.setItem('server', api.base);
    }
    await api.signIn(login, password);
    setPassword('');
    setMe(await api.me());
  };
  const act = async (rev: number, a: Action) => {
    await api.state(doc.artifactId, rev, a, reason);
    setReason('');
    await online();
  };
  const merged = conflict && merge3(conflict.base, conflict.local, conflict.remote, choices);
  const label = (id: string) =>
    conflict?.local.devices.find((d) => d.id === id)?.tag ??
    conflict?.local.cables.find((c) => c.id === id)?.tag ??
    id;
  const short = (v: unknown) => (JSON.stringify(v) ?? '—').slice(0, 160);
  return (
    <div className="page-view">
      <section className="card">
        <p>{t('srv.offline')}</p>
        {me ? (
          <div className="row">
            <b>{me.login}</b>
            {project && (
              <span>
                {t('srv.roles')}: {project.roles.map((r) => t(`role.${r}`)).join(', ')}
              </span>
            )}
            <button
              onClick={() =>
                void api
                  .signOut()
                  .catch(report)
                  .finally(() => setMe(null))
              }
            >
              {t('srv.signOut')}
            </button>
          </div>
        ) : (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void signIn().catch(report);
            }}
          >
            {isDesktop && (
              <label>
                {t('srv.url')}
                <input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} />
              </label>
            )}
            <label>
              {t('srv.login')}
              <input
                autoComplete="username"
                required
                value={login}
                onChange={(e) => setLogin(e.target.value)}
              />
            </label>
            <label>
              {t('srv.password')}
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="primary">{t('srv.signIn')}</button>
          </form>
        )}
        {me && !project && me.isAdmin && (
          <button
            onClick={() =>
              void task(t('srv.create'), async () => {
                await api.createProject(doc.projectId, doc.name);
                setMe(await api.me());
              })
            }
          >
            {t('srv.create')}
          </button>
        )}
        {project && !linked && (
          <button className="primary" onClick={() => void save({ remote: true }).then(local)}>
            {t('srv.connect')}
          </button>
        )}
      </section>
      {conflict && merged && (
        <section className="card">
          <h2>{t('srv.conflict')}</h2>
          <p>{t('srv.conflictText')}</p>
          {merged.conflicts
            .concat(
              // Уже выбранные строки остаются на экране, чтобы решение можно было изменить.
              merge3(conflict.base, conflict.local, conflict.remote).conflicts.filter((c) => choices[c.key]),
            )
            .sort((a, b) => a.key.localeCompare(b.key))
            .map((c) => (
              <fieldset key={c.key}>
                <legend>
                  {c.coll}: {label(c.id)}
                </legend>
                <p>
                  <small>
                    {t('before')}: {short(c.base)}
                  </small>
                </p>
                {(['local', 'remote'] as const).map((k) => (
                  <label key={k} className="chk">
                    <input
                      type="radio"
                      name={c.key}
                      checked={choices[c.key] === k}
                      onChange={() => setChoices({ ...choices, [c.key]: k })}
                    />
                    {t(k === 'local' ? 'srv.mine' : 'srv.theirs')}: <small>{short(c[k])}</small>
                  </label>
                ))}
              </fieldset>
            ))}
          <div className="row">
            <button
              className="primary"
              disabled={merged.conflicts.length > 0}
              onClick={() =>
                void task(t('srv.merge'), async () => {
                  // Правки, сделанные уже после обнаружения конфликта, тоже входят в объединение.
                  if (dirty) await save();
                  const c = (await store.conflict(doc.artifactId))!;
                  const m = merge3(c.base, c.local, c.remote, choices);
                  if (m.conflicts.length) return setConflict(c);
                  await store.resolveConflict(doc.artifactId, m.doc);
                  await reload(doc.artifactId);
                })
              }
            >
              {t('srv.merge')}
            </button>
            <button
              onClick={() =>
                void task(t('srv.copy'), async () => {
                  if (dirty) await save();
                  const { local: mine } = (await store.conflict(doc.artifactId))!;
                  const c = copyDoc(mine, `${mine.name} (2)`);
                  await store.save(c, { remote: false });
                  await store.resolveConflict(doc.artifactId, conflict.remote);
                  await reload(c.artifactId);
                })
              }
            >
              {t('srv.copy')}
            </button>
          </div>
        </section>
      )}
      <section className="card">
        <h2>{t('srv.queue')}</h2>
        {!queue.length && <p>{t('srv.queueEmpty')}</p>}
        <ul>
          {queue.map((q) => (
            <li key={q.key} className="row">
              <span>
                {t('rev')} {q.rev} · {q.status === 'conflict' ? t('srv.conflict') : t(`srv.${q.status}`)}{' '}
                {q.error && `· ${q.error}`}{' '}
                {q.next_at > Date.now() && `· ${f.date(new Date(q.next_at).toISOString())}`}
              </span>
              {q.status === 'stopped' && (
                <button onClick={() => void store.retry(q.key).then(local)}>{t('srv.retry')}</button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {head && (
        <section className="card">
          <h2>{t('srv.states')}</h2>
          <Field label={t('reason')} value={reason} onCommit={setReason} />
          <Table
            caption={t('srv.states')}
            rows={[
              [t('rev'), t('lib.author'), '', ''],
              ...head.revisions.slice(0, 20).map((r) => [
                r.rev,
                r.author,
                t(`state.${r.state}`),
                <span className="row" key={r.rev}>
                  {(Object.keys(TRANSITIONS) as Action[])
                    .filter(
                      (a) => TRANSITIONS[a].from === r.state && project?.roles.includes(TRANSITIONS[a].role),
                    )
                    .map((a) => (
                      <button key={a} onClick={() => void act(r.rev, a).catch(report)}>
                        {t(`act.${a}`)}
                      </button>
                    ))}
                </span>,
              ]),
            ]}
          />
        </section>
      )}
      {project && (
        <Team
          key={project.projectId}
          project={project.projectId}
          roles={project.roles}
          rev={head?.rev ?? null}
        />
      )}
      {remote.length > 0 && (
        <section className="card">
          <h2>{t('srv.remote')}</h2>
          <ul>
            {remote.map((a) => (
              <li key={a.artifactId} className="row">
                <span>
                  {a.name} · {t('rev')} {a.rev}
                </span>
                {/* Загрузка не должна затирать несохранённую или неотправленную работу. */}
                <button
                  disabled={
                    (a.artifactId === doc.artifactId && dirty) ||
                    queue.some((q) => q.artifact === a.artifactId)
                  }
                  onClick={() =>
                    void task(t('srv.fetch'), async () => {
                      await store.adoptRemote(await api.revision(a.artifactId, a.rev), a.rev);
                      await reload(a.artifactId);
                    })
                  }
                >
                  {t('srv.fetch')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
