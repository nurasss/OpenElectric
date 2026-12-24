import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ElcError, type Doc } from '../core/model';
import { newDoc, addSheet } from '../core/ops';
import { buildNetlist, updateNetlist, type Netlist } from '../core/netlist';
import { runChecks } from '../core/checks';
import { bundleFiles, writePackage, type ProjectBundle } from '../core/package';
import { demoDoc } from '../core/demo';
import { Store, syncOnce, type ArtifactRow } from '../platform/store';
import { isDesktop, openDb, openFolder, parseFile, saveFile, saveFolder } from '../platform/native';
import { Api, type Me } from '../platform/api';
import { formatter, hasKey, LANGS, translator, type Lang } from './i18n';
import { Provider, type Ctx, type Sel, type View } from './ctx';
import { Tree } from './Tree';
import { Props } from './Props';
import { Diagnostics } from './Diagnostics';
import { Scheme } from './Scheme';
import { Plan } from './Plan';
import { Reports } from './Reports';
import { LibraryView } from './LibraryView';
import { Releases } from './Releases';
import { Exchange } from './Exchange';
import { Server } from './Server';

interface Work {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  net: Netlist;
}
const HISTORY = 100;
const isBlank = (d: Doc) =>
  !(d.devices.length || d.ports.length || d.wires.length || d.cables.length || d.underlay || d.links.length);
const VIEWS: View[] = ['scheme', 'plan', 'reports', 'library', 'releases', 'exchange', 'server'];
interface Task {
  id: number;
  name: string;
  progress: number;
  abort: AbortController;
}

export function App() {
  const [lang, setLangState] = useState<Lang>(() => {
    const l = localStorage.getItem('lang') ?? navigator.language.slice(0, 2);
    return l === 'kk' || l === 'en' ? l : 'ru';
  });
  const t = useMemo(() => translator(lang), [lang]);
  const f = useMemo(() => formatter(lang), [lang]);
  const [store, setStore] = useState<Store | null>(null);
  const [durable, setDurable] = useState(true);
  const [work, setWork] = useState<Work | null>(null);
  const [rev, setRev] = useState(0);
  const [savedDoc, setSavedDoc] = useState<Doc | null>(null);
  const [autoDoc, setAutoDoc] = useState<Doc | null>(null);
  const [failed, setFailed] = useState(false);
  const [sel, select] = useState<Sel | null>(null);
  const [sheetId, setSheetId] = useState('');
  const [view, setView] = useState<View>('scheme');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [list, setList] = useState<ArtifactRow[]>([]);
  const [queue, setQueue] = useState(0);
  const [me, setMe] = useState<Me | null>(null);
  const [api] = useState(() => new Api(isDesktop ? (localStorage.getItem('server') ?? '') : ''));
  const fileInput = useRef<HTMLInputElement>(null);
  const revRef = useRef(0);
  revRef.current = rev;

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem('lang', lang);
  }, [lang]);
  const report = useCallback(
    (e: unknown) => {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      const { code = 'INTERNAL', info = {} } = e as Partial<ElcError>;
      if (code === 'INTERNAL') console.error(e);
      setNote('');
      setError(hasKey(`e.${code}`) ? t(`e.${code}`, info) : t('e.default', { code }));
    },
    [t],
  );
  const say = useCallback((s: string) => {
    setError('');
    setNote(s);
  }, []);

  const show = useCallback((doc: Doc, r: number) => {
    setWork({ doc, past: [], future: [], net: buildNetlist(doc) });
    setRev(r);
    setSheetId(doc.sheets[0].id);
    select(null);
  }, []);
  const reload = useCallback(
    async (id: string) => {
      const r = await store!.load(id);
      show(r.doc, r.rev);
      setSavedDoc(r.recovered ? null : r.doc);
      setAutoDoc(r.recovered ? r.doc : null);
      if (r.recovered) say(t('st.recovered'));
      await store!.setMeta('last', id);
      setList(await store!.list());
    },
    [store, show, say, t],
  );
  // StrictMode повторяет эффекты, а база открывается один раз.
  const booting = useRef(false);
  useEffect(() => {
    if (booting.current) return;
    booting.current = true;
    void (async () => {
      try {
        const { db, durable: ok } = await openDb();
        setDurable(ok);
        const s = await Store.open(db);
        setStore(s);
      } catch (e) {
        report(e);
      }
    })();
  }, [report]);
  const opened = useRef(false);
  useEffect(() => {
    if (!store || opened.current) return;
    opened.current = true;
    void (async () => {
      const rows = await store.list();
      const last = await store.getMeta('last');
      const id = rows.find((r) => r.id === last)?.id ?? rows[0]?.id;
      try {
        if (id) return await reload(id);
      } catch (e) {
        report(e);
      }
      setList(rows);
      show(newDoc(t('new')), 0);
    })();
  }, [store, reload, report, show, t]);

  const run = useCallback(
    (fn: (d: Doc) => Doc) => {
      if (!work) return false;
      try {
        const doc = fn(work.doc);
        if (doc !== work.doc)
          setWork({
            doc,
            past: [...work.past.slice(-HISTORY + 1), work.doc],
            future: [],
            net: updateNetlist(work.net, work.doc, doc),
          });
        setError('');
        return true;
      } catch (e) {
        report(e);
        return false;
      }
    },
    [work, report],
  );
  const step = useCallback((back: boolean) => {
    setWork((w) => {
      const from = back ? w?.past : w?.future;
      if (!w || !from?.length) return w;
      const doc = from[from.length - 1];
      const rest = from.slice(0, -1);
      return {
        doc,
        past: back ? rest : [...w.past, w.doc],
        future: back ? [...w.future, w.doc] : rest,
        net: updateNetlist(w.net, w.doc, doc),
      };
    });
  }, []);

  const doc = work?.doc;
  const dirty = !!doc && doc !== savedDoc;
  const save = useCallback(
    async (opts: { remote?: boolean } = {}) => {
      if (!store || !doc) return null;
      try {
        const r = await store.save(doc, opts);
        setRev(r.rev);
        setSavedDoc(doc);
        setFailed(false);
        await store.setMeta('last', doc.artifactId);
        setList(await store.list());
        return r.rev;
      } catch (e) {
        console.error(e);
        setFailed(true);
        return null;
      }
    },
    [store, doc],
  );
  // Автосохранение каждые 3 с при наличии правок (предел ТЗ — 30 с).
  const latest = useRef<Doc | null>(null);
  latest.current = dirty && doc ? doc : null;
  const autoRef = useRef<Doc | null>(null);
  useEffect(() => {
    if (!store) return;
    const flush = async () => {
      const d = latest.current;
      if (!d || d === autoRef.current || (revRef.current === 0 && isBlank(d))) return;
      try {
        await store.autosave(d, revRef.current);
        autoRef.current = d;
        setAutoDoc(d);
        setFailed(false);
      } catch (e) {
        console.error(e);
        setFailed(true);
      }
    };
    const timer = setInterval(() => void flush(), 3000);
    const hide = () => void flush();
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [store]);
  // Отправитель очереди работает, только пока пользователь вошёл на сервер.
  useEffect(() => {
    if (!store) return;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        if (me) await syncOnce(store, api);
        setQueue((await store.queue()).length);
      } catch (e) {
        console.error(e);
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 2000);
    return () => clearInterval(timer);
  }, [store, me, api]);

  const checked = useDeferredValue(work);
  const issues = useMemo(() => (checked ? runChecks(checked.doc, checked.net) : []), [checked]);
  const taskId = useRef(0);
  const task: Ctx['task'] = useCallback(
    async (name, fn) => {
      const id = ++taskId.current;
      const abort = new AbortController();
      setTasks((x) => [...x, { id, name, progress: 0, abort }]);
      try {
        return await fn(abort.signal, (p) =>
          setTasks((x) => x.map((k) => (k.id === id ? { ...k, progress: p } : k))),
        );
      } catch (e) {
        report(e);
        return null;
      } finally {
        setTasks((x) => x.filter((k) => k.id !== id));
      }
    },
    [report],
  );
  const setSheet = useCallback((id: string) => {
    setSheetId(id);
    select(null);
  }, []);
  const goto = useCallback((s: string | null, o: Sel) => {
    if (s) setSheetId(s);
    select(o);
    setView('scheme');
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.code;
      const editing = /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName);
      if (k === 'KeyS') void save();
      else if (k === 'KeyZ' && !editing) step(!e.shiftKey);
      else if (k === 'KeyY' && !editing) step(false);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [save, step]);

  if (!work || !doc || !store)
    return (
      <main className="boot">
        <h1>OpenElectric</h1>
        <p role={error ? 'alert' : 'status'}>{error || '…'}</p>
      </main>
    );
  const sheet = doc.sheets.some((s) => s.id === sheetId) ? sheetId : doc.sheets[0].id;
  const guard = async () => {
    // Прежняя работа сохраняется автосохранением до переключения проекта.
    if (dirty && (rev > 0 || !isBlank(doc))) await store.autosave(doc, rev);
  };
  const start = async (d: Doc) => {
    await guard();
    show(d, 0);
    setSavedDoc(null);
    setView('scheme');
  };
  const importBundle = async (
    b: (ProjectBundle & { losses: string[]; migratedFrom: number | null }) | null,
  ) => {
    if (!b) return;
    await guard();
    await store.importBundle(b);
    await reload(b.doc.artifactId);
    say(
      [
        t(b.migratedFrom ? 'migrated' : 'imported'),
        b.losses.length ? `${t('plan.losses')}: ${b.losses.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('. '),
    );
  };
  const openFile = (file: File) =>
    task(t('import.pkg'), async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes[0] === 0x50 && bytes[1] === 0x4b)
        return importBundle(await parseFile({ kind: 'package', bytes }));
      const r = await parseFile<{ doc: Doc; losses: string[]; migratedFrom: number | null }>({
        kind: 'doc',
        bytes,
      });
      return importBundle({ ...r, rev: 0, owner: 'local', releases: [] });
    });
  const exportBundle = async () => store.bundle(doc, rev, me?.login ?? 'local');
  const ctx: Ctx = {
    doc,
    rev,
    dirty,
    net: work.net,
    issues,
    sel,
    sheetId: sheet,
    store,
    api,
    me,
    setMe,
    t,
    f,
    lang,
    run,
    reload,
    save,
    task,
    report,
    say,
    select,
    setSheet,
    goto,
    setView,
  };
  const critical = issues.filter((i) => i.severity === 'critical').length;
  return (
    <Provider value={ctx}>
      <a className="skip" href="#work">
        {t('skip')}
      </a>
      <header>
        <div className="brand">
          <h1>OpenElectric</h1>
          <span>{t('app.sub')}</span>
        </div>
        <input
          className="docname"
          aria-label={t('name')}
          value={doc.name}
          maxLength={200}
          onChange={(e) => run((d) => ({ ...d, name: e.target.value }))}
        />
        <button className="primary" onClick={() => void save()}>
          {t('save')}
        </button>
        <button disabled={!work.past.length} onClick={() => step(true)}>
          {t('undo')}
        </button>
        <button disabled={!work.future.length} onClick={() => step(false)}>
          {t('redo')}
        </button>
        <details className="menu">
          <summary>{t('projects')}</summary>
          <div className="pop">
            <button onClick={() => void start(newDoc(t('new')))}>{t('new')}</button>
            <button onClick={() => void start(demoDoc(t('demo')))}>{t('demo')}</button>
            <button onClick={() => fileInput.current!.click()}>{t('import.pkg')}</button>
            <button
              onClick={() =>
                void task(t('export.pkg'), async () =>
                  saveFile(`${doc.name}.oelz`, await writePackage(await exportBundle())),
                )
              }
            >
              {t('export.pkg')}
            </button>
            {isDesktop && (
              <>
                <button
                  onClick={() =>
                    void task(t('import.folder'), async () => {
                      const files = await openFolder();
                      if (files) await importBundle(await parseFile({ kind: 'files', files }));
                    })
                  }
                >
                  {t('import.folder')}
                </button>
                <button
                  onClick={() =>
                    void task(t('export.folder'), async () =>
                      saveFolder(await bundleFiles(await exportBundle())),
                    )
                  }
                >
                  {t('export.folder')}
                </button>
              </>
            )}
            <ul>
              {list.map((a) => (
                <li key={a.id}>
                  <button
                    aria-current={a.id === doc.artifactId || undefined}
                    onClick={() =>
                      void guard()
                        .then(() => reload(a.id))
                        .catch(report)
                    }
                  >
                    {a.name}{' '}
                    <small>
                      {t('rev')} {a.rev}, {f.date(a.saved_at)}
                    </small>
                  </button>
                  {a.id !== doc.artifactId && (
                    <button
                      aria-label={`${t('delete')}: ${a.name}`}
                      onClick={() => {
                        if (confirm(t('deleteAsk')))
                          void store.remove(a.id).then(async () => setList(await store.list()));
                      }}
                    >
                      ✕
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </details>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".oelz,.json"
          aria-label={t('import.pkg')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void openFile(file);
          }}
        />
        <select aria-label={t('lang')} value={lang} onChange={(e) => setLangState(e.target.value as Lang)}>
          {Object.entries(LANGS).map(([k, v]) => (
            <option key={k} value={k} lang={k}>
              {v}
            </option>
          ))}
        </select>
      </header>
      <nav aria-label="OpenElectric">
        {VIEWS.map((v) => (
          <button key={v} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>
            {t(`view.${v}`)}
          </button>
        ))}
      </nav>
      <div className="messages">
        <div role="alert">
          {error && (
            <p className="msg bad">
              {error} <button onClick={() => setError('')}>{t('close')}</button>
            </p>
          )}
          {(failed || !durable) && (
            <p className="msg bad">
              {t(failed ? 'st.failed' : 'st.memory')}{' '}
              <button
                onClick={() =>
                  void task(t('export.pkg'), async () =>
                    saveFile(
                      `${doc.name}.oelz`,
                      await writePackage({ doc, rev, owner: 'local', releases: [] }),
                    ),
                  )
                }
              >
                {t('export.pkg')}
              </button>
            </p>
          )}
        </div>
        <div role="status">
          {note && (
            <p className="msg">
              {note} <button onClick={() => setNote('')}>{t('close')}</button>
            </p>
          )}
        </div>
      </div>
      <div className="cols">
        <aside aria-label={t('tree')}>
          <Tree onAddSheet={() => run((d) => addSheet(d).doc)} />
        </aside>
        <main id="work" tabIndex={-1}>
          {view === 'scheme' && <Scheme />}
          {view === 'plan' && <Plan />}
          {view === 'reports' && <Reports />}
          {view === 'library' && <LibraryView />}
          {view === 'releases' && <Releases />}
          {view === 'exchange' && <Exchange />}
          {view === 'server' && <Server />}
        </main>
        <aside aria-label={`${t('props')}, ${t('diag')}`}>
          <Props />
          <Diagnostics />
        </aside>
      </div>
      <footer>
        <span data-testid="save-state">
          {!dirty ? `${t('st.saved')} ${rev}` : autoDoc === doc ? t('st.auto') : t('st.dirty')}
        </span>
        <span>{t('st.units')}</span>
        <button className="link" onClick={() => setView('server')}>
          {t('srv.queue')}: {queue}
        </button>
        <span className={critical ? 'crit' : ''}>
          {t('critical')}: {critical}
        </span>
        <span className="tasks" role="status">
          {t('st.tasks')}: {tasks.length || t('none').toLowerCase()}
          {tasks.map((k) => (
            <span key={k.id}>
              {k.name} <progress value={k.progress || undefined} max={1} aria-label={k.name} />
              <button onClick={() => k.abort.abort()}>{t('cancel')}</button>
            </span>
          ))}
        </span>
      </footer>
    </Provider>
  );
}
