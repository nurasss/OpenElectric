/** SQLite в OPFS: синхронные дескрипторы дают настоящие транзакции на устойчивом носителе. */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { Stmt, Val } from './store';

type Req =
  | { id: number; op: 'open' }
  | { id: number; op: 'tx'; stmts: Stmt[] }
  | { id: number; op: 'query'; sql: string; args: Val[] };
interface Conn {
  exec(o: { sql: string; bind?: Val[]; rowMode?: 'object'; resultRows?: unknown[] }): unknown;
}
let db: Conn;
async function open(): Promise<boolean> {
  const sqlite3 = await sqlite3InitModule();
  let durable = true;
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'openelectric' });
    db = new pool.OpfsSAHPoolDb('/openelectric.db') as unknown as Conn;
  } catch {
    durable = false;
    db = new sqlite3.oo1.DB(':memory:') as unknown as Conn;
  }
  db.exec({ sql: 'PRAGMA synchronous=FULL' });
  return durable;
}
let chain: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent<Req>) => {
  const m = e.data;
  chain = chain.then(async () => {
    try {
      let result: unknown = null;
      if (m.op === 'open') result = await open();
      else if (m.op === 'query') {
        const rows: unknown[] = [];
        db.exec({
          sql: m.sql,
          bind: m.args.length ? m.args : undefined,
          rowMode: 'object',
          resultRows: rows,
        });
        result = rows;
      } else {
        db.exec({ sql: 'BEGIN IMMEDIATE' });
        try {
          for (const [sql, args] of m.stmts) db.exec({ sql, bind: args?.length ? args : undefined });
          db.exec({ sql: 'COMMIT' });
        } catch (err) {
          try {
            db.exec({ sql: 'ROLLBACK' });
          } catch {
            // SQLite уже откатила транзакцию сама (например, при заполнении диска).
          }
          throw err;
        }
      }
      self.postMessage({ id: m.id, result });
    } catch (err) {
      self.postMessage({ id: m.id, error: String((err as Error)?.message ?? err) });
    }
  });
};
