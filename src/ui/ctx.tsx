import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import type { Doc } from '../core/model';
import type { Netlist } from '../core/netlist';
import type { Issue } from '../core/checks';
import type { Store } from '../platform/store';
import type { Api, Me } from '../platform/api';
import type { Fmt, Lang, T } from './i18n';
import { parseNum } from './i18n';

export type Kind = 'device' | 'symbol' | 'wire' | 'junction' | 'port' | 'cable' | 'net';
export interface Sel {
  kind: Kind;
  id: string;
}
export type View = 'scheme' | 'plan' | 'reports' | 'library' | 'releases' | 'exchange' | 'server';
export interface Ctx {
  doc: Doc;
  rev: number;
  dirty: boolean;
  net: Netlist;
  issues: Issue[];
  sel: Sel | null;
  sheetId: string;
  store: Store;
  api: Api;
  me: Me | null;
  setMe: (m: Me | null) => void;
  t: T;
  f: Fmt;
  lang: Lang;
  /** Выполняет команду; отказ показывает причину и не меняет документ. */
  run: (fn: (d: Doc) => Doc) => boolean;
  /** Замена документа без записи в историю отмены (после импорта, объединения). */
  reload: (id: string) => Promise<void>;
  save: (opts?: { remote?: boolean }) => Promise<number | null>;
  /** Выполняет асинхронную работу, показывая её в строке задач. */
  task: <R>(
    name: string,
    fn: (signal: AbortSignal, progress: (p: number) => void) => Promise<R>,
  ) => Promise<R | null>;
  report: (e: unknown) => void;
  say: (text: string) => void;
  select: (s: Sel | null) => void;
  setSheet: (id: string) => void;
  goto: (sheetId: string | null, sel: Sel) => void;
  setView: (v: View) => void;
}
const C = createContext<Ctx | null>(null);
export const Provider = C.Provider;
export const useApp = () => useContext(C)!;

/** Поле применяет значение по Enter или при уходе; Esc возвращает прежнее. */
export function Field(p: {
  label: string;
  value: string | number;
  onCommit: (v: string) => boolean | void;
  hideLabel?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const cur = String(p.value);
  const [v, setV] = useState(cur);
  useEffect(() => setV(cur), [cur]);
  const commit = () => {
    if (v !== cur && p.onCommit(v) === false) setV(cur);
  };
  return (
    <div className="field">
      <label htmlFor={id} className={p.hideLabel ? 'sr' : ''}>
        {p.label}
      </label>
      <input
        id={id}
        value={v}
        disabled={p.disabled}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setV(cur);
          e.stopPropagation();
        }}
      />
    </div>
  );
}
export function NumField(p: {
  label: string;
  value: number;
  onCommit: (n: number) => boolean | void;
  hideLabel?: boolean;
}) {
  const { lang, report } = useApp();
  const text = String(p.value);
  return (
    <Field
      label={p.label}
      hideLabel={p.hideLabel}
      value={lang === 'en' ? text : text.replace('.', ',')}
      onCommit={(s) => {
        const n = parseNum(s);
        if (Number.isFinite(n)) return p.onCommit(n);
        report(Object.assign(new Error(), { code: 'BAD_NUMBER', info: {} }));
        return false;
      }}
    />
  );
}
export function Pick(p: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
  hideLabel?: boolean;
  empty?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={p.hideLabel ? 'sr' : ''}>
        {p.label}
      </label>
      <select id={id} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
        {p.empty !== undefined && <option value="">{p.empty}</option>}
        {p.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}
export function Table({ rows, caption }: { rows: ReactNode[][]; caption: string }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption className="sr">{caption}</caption>
        <thead>
          <tr>
            {rows[0].map((c, i) => (
              <th key={i} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(1).map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
