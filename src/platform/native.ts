import { invoke as raw } from '@tauri-apps/api/core';
import { ElcError } from '../core/model';
import type { Db, Row, Stmt, Val } from './store';
import type { ParseJob } from './parse.worker';

export const isDesktop = '__TAURI_INTERNALS__' in globalThis;
/** Команды Rust возвращают код отказа строкой. */
const invoke = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> =>
  raw<T>(cmd, args).catch((e: unknown) => {
    const s = String(e);
    throw /^[A-Z_]+$/.test(s) ? new ElcError(s, { path: cmd }) : new Error(s);
  });

export async function openDb(): Promise<{ db: Db; durable: boolean }> {
  if (isDesktop)
    return {
      durable: true,
      db: {
        tx: (stmts) => invoke('db_tx', { stmts: stmts.map(([sql, args]) => ({ sql, args: args ?? [] })) }),
        query: (sql, args = []) => invoke<Row[]>('db_query', { sql, args }),
      },
    };
  // База открывается одной вкладкой: две вкладки не должны перезаписывать друг друга.
  const free = await new Promise<boolean>((resolve) => {
    if (!navigator.locks) return resolve(true);
    void navigator.locks.request('openelectric-db', { ifAvailable: true }, (l) => {
      resolve(!!l);
      return l ? new Promise(() => {}) : undefined;
    });
  });
  if (!free) throw new ElcError('LOCKED');
  const w = new Worker(new URL('./sqlite.worker.ts', import.meta.url), { type: 'module' });
  const wait = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  let n = 0;
  w.onmessage = (e: MessageEvent<{ id: number; result: never; error?: string }>) => {
    const p = wait.get(e.data.id);
    wait.delete(e.data.id);
    if (e.data.error) p?.no(new Error(e.data.error));
    else p?.ok(e.data.result);
  };
  w.onerror = (e) => {
    for (const p of wait.values()) p.no(new Error(e.message || 'worker'));
    wait.clear();
  };
  const call = <T>(m: object) =>
    new Promise<T>((ok, no) => {
      wait.set(++n, { ok, no });
      w.postMessage({ id: n, ...m });
    });
  const durable = await call<boolean>({ op: 'open' });
  void navigator.storage?.persist?.();
  return {
    durable,
    db: {
      tx: (stmts: Stmt[]) => call({ op: 'tx', stmts }),
      query: (sql: string, args: Val[] = []) => call({ op: 'query', sql, args }),
    },
  };
}

export function parseFile<T>(job: ParseJob, timeoutMs = 30_000): Promise<T> {
  return new Promise((ok, no) => {
    const w = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' });
    const end = (f: () => void) => {
      clearTimeout(timer);
      w.terminate();
      f();
    };
    const timer = setTimeout(() => end(() => no(new ElcError('TIMEOUT'))), timeoutMs);
    w.onerror = () => end(() => no(new ElcError('PKG_DAMAGED')));
    w.onmessage = (e: MessageEvent<{ result?: T; code?: string; info?: Record<string, string> }>) =>
      end(() => (e.data.code ? no(new ElcError(e.data.code, e.data.info)) : ok(e.data.result as T)));
    w.postMessage(job);
  });
}

export async function saveFile(name: string, data: Uint8Array | string, type = 'application/octet-stream') {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  if (isDesktop) return void (await invoke('save_file', { name, data: Array.from(bytes) }));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
export const saveFolder = (files: Record<string, Uint8Array>) =>
  invoke<boolean>('save_folder', {
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Array.from(v)])),
  });
export async function openFolder(): Promise<Record<string, Uint8Array> | null> {
  const r = await invoke<Record<string, number[]> | null>('open_folder');
  return r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, new Uint8Array(v)]));
}
/** Токен Desktop хранится в системном хранилище секретов; веб-клиент использует HttpOnly cookie. */
export const secret = {
  get: () => (isDesktop ? invoke<string | null>('secret_get') : Promise.resolve(null)),
  set: (value: string | null) => (isDesktop ? invoke<void>('secret_set', { value }) : Promise.resolve()),
};
