import type { Doc } from '../core/model';
import { ElcError, fail, nowUtc, uid } from '../core/model';
import { canonical, sha256 } from '../core/canonical';
import { parseDoc } from '../core/schema';
import type { Release } from '../core/revisions';
import type { ProjectBundle } from '../core/package';

export type Val = string | number | null;
export type Stmt = [sql: string, args?: Val[]];
export type Row = Record<string, Val>;
/** Минимальный контракт SQLite: пакет операторов выполняется одной транзакцией. */
export interface Db {
  tx(stmts: Stmt[]): Promise<void>;
  query(sql: string, args?: Val[]): Promise<Row[]>;
}
export const DB_VERSION = 1;
const DDL = [
  `CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE artifacts(id TEXT PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL, rev INTEGER NOT NULL,
    server_rev INTEGER NOT NULL DEFAULT 0, remote INTEGER NOT NULL DEFAULT 0, saved_at TEXT NOT NULL)`,
  `CREATE TABLE revisions(artifact TEXT NOT NULL, rev INTEGER NOT NULL, sha TEXT NOT NULL, doc TEXT NOT NULL,
    at TEXT NOT NULL, PRIMARY KEY(artifact, rev))`,
  `CREATE TABLE synced(artifact TEXT PRIMARY KEY, rev INTEGER NOT NULL, doc TEXT NOT NULL)`,
  `CREATE TABLE autosave(artifact TEXT PRIMARY KEY, base_rev INTEGER NOT NULL, doc TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE TABLE releases(id TEXT PRIMARY KEY, artifact TEXT NOT NULL, rev INTEGER NOT NULL, body TEXT NOT NULL,
    UNIQUE(artifact, rev))`,
  `CREATE TABLE ops(seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, artifact TEXT NOT NULL, rev INTEGER NOT NULL,
    sha TEXT NOT NULL, base_rev INTEGER, fingerprint TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE conflicts(artifact TEXT PRIMARY KEY, remote_rev INTEGER NOT NULL, base TEXT NOT NULL, local TEXT NOT NULL,
    remote TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE TABLE inbox(id TEXT PRIMARY KEY, body TEXT NOT NULL, status TEXT NOT NULL, error TEXT NOT NULL, at TEXT NOT NULL)`,
];
export interface ArtifactRow {
  id: string;
  project: string;
  name: string;
  rev: number;
  server_rev: number;
  remote: number;
  saved_at: string;
}
export interface OpRow {
  seq: number;
  key: string;
  artifact: string;
  rev: number;
  sha: string;
  base_rev: number | null;
  fingerprint: string | null;
  status: 'pending' | 'stopped' | 'conflict' | 'done';
  attempts: number;
  next_at: number;
  error: string;
}
export interface Conflict {
  remoteRev: number;
  base: Doc;
  local: Doc;
  remote: Doc;
}
const parse = (s: Val) => parseDoc(JSON.parse(String(s))).doc;

export class Store {
  private constructor(readonly db: Db) {}
  static async open(db: Db): Promise<Store> {
    const v = Number((await db.query('PRAGMA user_version'))[0]?.user_version ?? 0);
    if (v > DB_VERSION) fail('SCHEMA_UNSUPPORTED', { version: v });
    if (v === 0) await db.tx([...DDL.map((s): Stmt => [s]), [`PRAGMA user_version = ${DB_VERSION}`]]);
    return new Store(db);
  }
  async list(): Promise<ArtifactRow[]> {
    return (await this.db.query(
      'SELECT * FROM artifacts ORDER BY saved_at DESC',
    )) as unknown as ArtifactRow[];
  }
  async getMeta(k: string): Promise<string | null> {
    return ((await this.db.query('SELECT v FROM meta WHERE k=?', [k]))[0]?.v as string) ?? null;
  }
  setMeta(k: string, v: string) {
    return this.db.tx([['INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', [k, v]]]);
  }
  private async row(id: string): Promise<ArtifactRow | null> {
    return (
      ((await this.db.query('SELECT * FROM artifacts WHERE id=?', [id]))[0] as unknown as ArtifactRow) ?? null
    );
  }
  /** Последняя работа: автосохранение, если оно новее целой ревизии. */
  async load(id: string): Promise<{ doc: Doc; rev: number; recovered: boolean; row: ArtifactRow }> {
    const row = (await this.row(id)) ?? fail('NOT_FOUND', { id });
    const auto = (
      await this.db.query('SELECT doc FROM autosave WHERE artifact=? AND base_rev=?', [id, row.rev])
    )[0];
    const last = (
      await this.db.query('SELECT doc FROM revisions WHERE artifact=? AND rev=?', [id, row.rev])
    )[0];
    if (auto)
      try {
        return { doc: parse(auto.doc), rev: row.rev, recovered: !last || auto.doc !== last.doc, row };
      } catch {
        // Повреждённое автосохранение не должно закрывать доступ к последней целой ревизии.
      }
    return { doc: parse((last ?? fail('NOT_FOUND', { id })).doc), rev: row.rev, recovered: false, row };
  }
  async revision(id: string, rev: number): Promise<Doc> {
    const r = (await this.db.query('SELECT doc FROM revisions WHERE artifact=? AND rev=?', [id, rev]))[0];
    return parse((r ?? fail('NOT_FOUND', { id, rev })).doc);
  }
  async revisions(id: string): Promise<{ rev: number; at: string; sha: string }[]> {
    return (await this.db.query('SELECT rev, at, sha FROM revisions WHERE artifact=? ORDER BY rev DESC', [
      id,
    ])) as unknown as { rev: number; at: string; sha: string }[];
  }
  autosave(doc: Doc, baseRev: number) {
    const at = nowUtc();
    return this.db.tx([
      // Ещё ни разу не сохранённый проект тоже должен находиться после сбоя.
      [
        'INSERT OR IGNORE INTO artifacts(id,project,name,rev,saved_at) VALUES(?,?,?,0,?)',
        [doc.artifactId, doc.projectId, doc.name, at],
      ],
      [
        `INSERT INTO autosave VALUES(?,?,?,?) ON CONFLICT(artifact) DO UPDATE SET base_rev=excluded.base_rev, doc=excluded.doc, at=excluded.at`,
        [doc.artifactId, baseRev, canonical(doc), at],
      ],
    ]);
  }
  /** SYNC-11: снимок, базовая ревизия, ключ операции и запись очереди — одной транзакцией. */
  async save(doc: Doc, opts: { remote?: boolean } = {}): Promise<{ rev: number; sha: string }> {
    const cur = await this.row(doc.artifactId);
    const body = canonical(doc);
    const sha = await sha256(body);
    const remote = opts.remote ?? !!cur?.remote;
    const rev = (cur?.rev ?? 0) + 1;
    const at = nowUtc();
    const st: Stmt[] = [
      [
        `INSERT INTO artifacts(id,project,name,rev,server_rev,remote,saved_at) VALUES(?,?,?,?,0,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, rev=excluded.rev, remote=excluded.remote, saved_at=excluded.saved_at`,
        [doc.artifactId, doc.projectId, doc.name, rev, remote ? 1 : 0, at],
      ],
      ['INSERT INTO revisions VALUES(?,?,?,?,?)', [doc.artifactId, rev, sha, body, at]],
      ['DELETE FROM autosave WHERE artifact=?', [doc.artifactId]],
    ];
    if (remote) {
      // Ещё не отправлявшийся снимок заменяется новым; начатая отправка остаётся с прежним ключом.
      st.push([
        `DELETE FROM ops WHERE artifact=? AND status='pending' AND fingerprint IS NULL`,
        [doc.artifactId],
      ]);
      st.push([
        `INSERT INTO ops(key,artifact,rev,sha,status) VALUES(?,?,?,?,'pending')`,
        [uid('op'), doc.artifactId, rev, sha],
      ]);
    }
    await this.db.tx(st);
    return { rev, sha };
  }
  async remove(id: string) {
    const t = ['revisions', 'synced', 'autosave', 'releases', 'ops', 'conflicts'];
    await this.db.tx([
      ...t.map((x): Stmt => [`DELETE FROM ${x} WHERE artifact=?`, [id]]),
      ['DELETE FROM artifacts WHERE id=?', [id]],
    ]);
  }
  // ── Выпуски ──
  async releases(id: string): Promise<Release[]> {
    return (await this.db.query('SELECT body FROM releases WHERE artifact=? ORDER BY rev DESC', [id])).map(
      (r) => JSON.parse(String(r.body)),
    );
  }
  putRelease(r: Release) {
    return this.db.tx([
      [
        'INSERT INTO releases VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',
        [r.id, r.artifactId, r.rev, canonical(r)],
      ],
    ]);
  }
  async bundle(doc: Doc, rev: number, owner: string): Promise<ProjectBundle> {
    const releases = [];
    for (const release of await this.releases(doc.artifactId))
      releases.push({ release, snapshot: await this.revision(doc.artifactId, release.rev) });
    return { doc, rev, owner, releases: releases.reverse() };
  }
  /** Проверенный пакет заменяет рабочую версию одной транзакцией; прежние ревизии остаются. */
  async importBundle(b: ProjectBundle): Promise<void> {
    const cur = await this.row(b.doc.artifactId);
    const body = canonical(b.doc);
    const rev = Math.max(cur?.rev ?? 0, b.rev, ...b.releases.map((r) => r.release.rev)) + 1;
    const at = nowUtc();
    const st: Stmt[] = [
      [
        `INSERT INTO artifacts(id,project,name,rev,saved_at) VALUES(?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, rev=excluded.rev, saved_at=excluded.saved_at`,
        [b.doc.artifactId, b.doc.projectId, b.doc.name, rev, at],
      ],
      ['DELETE FROM autosave WHERE artifact=?', [b.doc.artifactId]],
      ['INSERT INTO revisions VALUES(?,?,?,?,?)', [b.doc.artifactId, rev, await sha256(body), body, at]],
    ];
    for (const { release: r, snapshot } of b.releases) {
      const s = canonical(snapshot);
      const have = (
        await this.db.query('SELECT sha FROM revisions WHERE artifact=? AND rev=?', [r.artifactId, r.rev])
      )[0];
      if (have && have.sha !== r.sha256) fail('RELEASE_CONFLICT', { rev: r.rev });
      if (!have) st.push(['INSERT INTO revisions VALUES(?,?,?,?,?)', [r.artifactId, r.rev, r.sha256, s, at]]);
      st.push(['INSERT OR IGNORE INTO releases VALUES(?,?,?,?)', [r.id, r.artifactId, r.rev, canonical(r)]]);
    }
    await this.db.tx(st);
  }
  // ── Входящие ──
  putInbox(id: string, body: string, status: string, error = '') {
    return this.db.tx([
      [
        `INSERT INTO inbox VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, error=excluded.error`,
        [id, body, status, error, nowUtc()],
      ],
    ]);
  }
  async inbox(): Promise<{ id: string; body: string; status: string; error: string; at: string }[]> {
    return (await this.db.query('SELECT * FROM inbox ORDER BY at DESC LIMIT 100')) as never;
  }
  // ── Очередь ──
  async queue(): Promise<OpRow[]> {
    return (await this.db.query(`SELECT * FROM ops WHERE status<>'done' ORDER BY seq`)) as unknown as OpRow[];
  }
  retry(key: string) {
    return this.db.tx([
      [`UPDATE ops SET status='pending', next_at=0, error='' WHERE key=? AND status='stopped'`, [key]],
    ]);
  }
  async conflict(id: string): Promise<Conflict | null> {
    const c = (await this.db.query('SELECT * FROM conflicts WHERE artifact=?', [id]))[0];
    if (!c) return null;
    // Местное состояние — текущая работа, включая правки после обнаружения конфликта.
    const local = (await this.load(id)).doc;
    return { remoteRev: Number(c.remote_rev), base: parse(c.base), local, remote: parse(c.remote) };
  }
  /** Явное объединение: результат строится на серверной ревизии и отправляется новой операцией. */
  async resolveConflict(id: string, merged: Doc): Promise<void> {
    const c = (await this.conflict(id)) ?? fail('NOT_FOUND', { id });
    await this.db.tx([
      [`UPDATE ops SET status='done' WHERE artifact=? AND status='conflict'`, [id]],
      [`DELETE FROM ops WHERE artifact=? AND status='pending'`, [id]],
      ['UPDATE artifacts SET server_rev=? WHERE id=?', [c.remoteRev, id]],
      [
        'INSERT INTO synced VALUES(?,?,?) ON CONFLICT(artifact) DO UPDATE SET rev=excluded.rev, doc=excluded.doc',
        [id, c.remoteRev, canonical(c.remote)],
      ],
      ['DELETE FROM conflicts WHERE artifact=?', [id]],
    ]);
    await this.save(merged, { remote: true });
  }
  /** Принять серверную версию как новую локальную ревизию (несохранённых местных правок нет). */
  async adoptRemote(doc: Doc, serverRev: number): Promise<void> {
    await this.save(doc, { remote: false });
    await this.db.tx([
      ['UPDATE artifacts SET server_rev=?, remote=1 WHERE id=?', [serverRev, doc.artifactId]],
      [
        'INSERT INTO synced VALUES(?,?,?) ON CONFLICT(artifact) DO UPDATE SET rev=excluded.rev, doc=excluded.doc',
        [doc.artifactId, serverRev, canonical(doc)],
      ],
    ]);
  }
}

export interface PushRequest {
  artifact: string;
  key: string;
  baseRev: number;
  fingerprint: string;
  body: string;
}
/** Транспорт бросает ElcError с кодом HTTP в info.status; сетевой сбой — код NETWORK. */
export interface Transport {
  push(r: PushRequest): Promise<{ rev: number; sha256: string }>;
  head(artifact: string): Promise<{ rev: number; doc: Doc }>;
}
export const backoff = (attempts: number) => Math.min(300_000, 2000 * 2 ** Math.min(attempts, 12));

/** Один проход отправителя. Возвращает число изменившихся записей очереди. */
export async function syncOnce(store: Store, net: Transport, now = Date.now()): Promise<number> {
  let changed = 0;
  const blocked = new Set<string>();
  for (const op of await store.queue()) {
    if (blocked.has(op.artifact)) continue;
    blocked.add(op.artifact);
    if (op.status !== 'pending' || op.next_at > now) continue;
    const doc = await store.revision(op.artifact, op.rev);
    let { base_rev: baseRev, fingerprint } = op;
    if (baseRev === null || !fingerprint) {
      const row = (await store.list()).find((a) => a.id === op.artifact)!;
      baseRev = row.server_rev;
      fingerprint = await sha256(
        canonical({ artifact: op.artifact, projectId: doc.projectId, baseRev, sha256: op.sha }),
      );
      await store.db.tx([
        ['UPDATE ops SET base_rev=?, fingerprint=? WHERE key=?', [baseRev, fingerprint, op.key]],
      ]);
    }
    changed++;
    try {
      const r = await net.push({
        artifact: op.artifact,
        key: op.key,
        baseRev,
        fingerprint,
        body: JSON.stringify({ projectId: doc.projectId, snapshot: canonical(doc) }),
      });
      // Отложенный ответ очищает только совпадающий снимок.
      if (r.sha256 !== op.sha) throw new ElcError('RESPONSE_MISMATCH', { status: 409 });
      await store.db.tx([
        [`UPDATE ops SET status='done', error='' WHERE key=? AND sha=?`, [op.key, r.sha256]],
        ['UPDATE artifacts SET server_rev=? WHERE id=?', [r.rev, op.artifact]],
        [
          'INSERT INTO synced VALUES(?,?,?) ON CONFLICT(artifact) DO UPDATE SET rev=excluded.rev, doc=excluded.doc',
          [op.artifact, r.rev, canonical(doc)],
        ],
      ]);
      blocked.delete(op.artifact);
    } catch (e) {
      const code = e instanceof ElcError ? e.code : 'NETWORK';
      const status = e instanceof ElcError ? Number(e.info.status ?? 0) : 0;
      if (status === 412) {
        try {
          const remote = await net.head(op.artifact);
          const base = (await store.db.query('SELECT doc FROM synced WHERE artifact=?', [op.artifact]))[0];
          const latest = (await store.load(op.artifact)).doc;
          await store.db.tx([
            [
              'INSERT INTO conflicts VALUES(?,?,?,?,?,?) ON CONFLICT(artifact) DO UPDATE SET remote_rev=excluded.remote_rev, base=excluded.base, local=excluded.local, remote=excluded.remote',
              [
                op.artifact,
                remote.rev,
                String(base?.doc ?? canonical(remote.doc)),
                canonical(latest),
                canonical(remote.doc),
                nowUtc(),
              ],
            ],
            [`UPDATE ops SET status='conflict', error=? WHERE key=?`, [code, op.key]],
          ]);
          continue;
        } catch {
          // Серверное состояние не получено — повторим позже тем же ключом.
        }
      }
      const stop = status >= 400 && status < 500 && ![408, 412, 429].includes(status);
      await store.db.tx([
        [
          'UPDATE ops SET status=?, attempts=attempts+1, next_at=?, error=? WHERE key=?',
          [stop ? 'stopped' : 'pending', now + backoff(op.attempts), code, op.key],
        ],
      ]);
    }
  }
  return changed;
}
