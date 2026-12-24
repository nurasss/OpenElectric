import type { Doc } from './model';
import { fail } from './model';
import { same } from './canonical';
import { bom } from './reports';
import { buildNetlist } from './netlist';
import type { Issue } from './checks';
import { criticalOf } from './checks';

// ── REV-01 ───────────────────────────────────────────────────────────────
export type State = 'draft' | 'review' | 'approved' | 'published' | 'archived';
export type Role = 'reader' | 'commenter' | 'editor' | 'reviewer' | 'publisher' | 'admin' | 'auditor';
export type Action = 'submit' | 'approve' | 'reject' | 'publish' | 'withdraw' | 'archive';
export const TRANSITIONS: Record<Action, { from: State; to: State; role: Role; reason?: true }> = {
  submit: { from: 'draft', to: 'review', role: 'editor' },
  approve: { from: 'review', to: 'approved', role: 'reviewer' },
  reject: { from: 'review', to: 'draft', role: 'reviewer', reason: true },
  publish: { from: 'approved', to: 'published', role: 'publisher' },
  withdraw: { from: 'published', to: 'archived', role: 'publisher', reason: true },
  archive: { from: 'published', to: 'archived', role: 'publisher' },
};
export interface Decision {
  action: Action;
  by: string;
  at: string;
  reason: string;
}
export interface Release {
  id: string;
  artifactId: string;
  rev: number;
  state: State;
  sha256: string;
  decisions: Decision[];
}
export function transition(
  r: Release,
  action: Action,
  by: string,
  at: string,
  reason: string,
  issues: Issue[],
): Release {
  const t = TRANSITIONS[action];
  if (r.state !== t.from) fail('BAD_STATE', { state: r.state, action });
  if (t.reason && !reason.trim()) fail('REASON_REQUIRED');
  const critical = criticalOf(issues).length;
  if ((action === 'approve' || action === 'publish') && critical)
    fail('CRITICAL_ERRORS', { count: critical });
  return { ...r, state: t.to, decisions: [...r.decisions, { action, by, at, reason: reason.trim() }] };
}

// ── REV-03 ───────────────────────────────────────────────────────────────
export const COLLECTIONS = [
  'sheets',
  'devices',
  'symbols',
  'wires',
  'junctions',
  'ports',
  'cables',
  'assignments',
  'links',
  'remarks',
  'designValues',
] as const;
const SCALARS = ['name', 'library', 'libraryRev', 'underlay'] as const;
type Coll = (typeof COLLECTIONS)[number];
type Obj = { id: string } & Record<string, unknown>;
export interface Change {
  coll: string;
  id: string;
  kind: 'added' | 'removed' | 'changed';
  props: { prop: string; before: unknown; after: unknown }[];
}
const index = (d: Doc, c: Coll) => new Map((d[c] as unknown as Obj[]).map((o) => [o.id, o]));
export function diffDocs(a: Doc, b: Doc): Change[] {
  const out: Change[] = [];
  for (const c of COLLECTIONS) {
    if (a[c] === b[c]) continue;
    const A = index(a, c);
    const B = index(b, c);
    for (const [id, o] of B) {
      const p = A.get(id);
      if (!p) out.push({ coll: c, id, kind: 'added', props: [] });
      else if (!same(p, o))
        out.push({
          coll: c,
          id,
          kind: 'changed',
          props: [...new Set([...Object.keys(p), ...Object.keys(o)])]
            .filter((k) => !same(p[k], o[k]))
            .map((k) => ({ prop: k, before: p[k], after: o[k] })),
        });
    }
    for (const id of A.keys()) if (!B.has(id)) out.push({ coll: c, id, kind: 'removed', props: [] });
  }
  for (const k of SCALARS)
    if (!same(a[k], b[k]))
      out.push({ coll: 'document', id: k, kind: 'changed', props: [{ prop: k, before: a[k], after: b[k] }] });
  return out;
}
/** Затронутые результаты в порядке зависимостей: сети → ведомость → кабели → размещение. */
export interface Impact {
  stage: 'nets' | 'bom' | 'cables' | 'placement';
  target: string;
  before: string;
  after: string;
}
export function impactOf(a: Doc, b: Doc): Impact[] {
  const out: Impact[] = [];
  const cmp = (stage: Impact['stage'], A: Map<string, string>, B: Map<string, string>) => {
    for (const k of new Set([...A.keys(), ...B.keys()]))
      if (A.get(k) !== B.get(k))
        out.push({ stage, target: k, before: A.get(k) ?? '—', after: B.get(k) ?? '—' });
  };
  const nets = (d: Doc) => {
    const tag = new Map(d.devices.map((x) => [x.id, x.tag]));
    return new Map(
      buildNetlist(d).nets.map((n) => [
        n.id,
        n.pins.map((p) => `${tag.get(p.deviceId)}:${p.pinId}`).join(', ') || '—',
      ]),
    );
  };
  cmp('nets', nets(a), nets(b));
  const rows = (d: Doc) =>
    new Map(bom(d).map((r) => [r.article || r.name, `${r.qty} (${r.tags.join(', ')})`]));
  cmp('bom', rows(a), rows(b));
  const cab = (d: Doc) =>
    new Map(
      d.cables.map((c) => [
        c.tag,
        `${c.route?.mm ?? '—'} / ${c.purchase?.mm ?? '—'} mm${c.route?.status === 'review' ? ' *' : ''}`,
      ]),
    );
  cmp('cables', cab(a), cab(b));
  const place = (d: Doc) =>
    new Map(
      d.devices
        .filter((x) => x.place)
        .map((x) => [x.tag, `${x.place!.x}; ${x.place!.y}; ${x.place!.height}`]),
    );
  cmp('placement', place(a), place(b));
  return out;
}

// ── SYNC-13 ──────────────────────────────────────────────────────────────
export interface MergeConflict {
  key: string;
  coll: string;
  id: string;
  base: unknown;
  local: unknown;
  remote: unknown;
}
export function merge3(
  base: Doc,
  local: Doc,
  remote: Doc,
  choices: Record<string, 'local' | 'remote'> = {},
): { doc: Doc; conflicts: MergeConflict[] } {
  const conflicts: MergeConflict[] = [];
  const pick = (coll: string, id: string, b: unknown, l: unknown, r: unknown): unknown => {
    if (same(l, r) || same(r, b)) return l;
    if (same(l, b)) return r;
    const key = `${coll}:${id}`;
    if (choices[key]) return choices[key] === 'local' ? l : r;
    conflicts.push({ key, coll, id, base: b, local: l, remote: r });
    return l;
  };
  const doc = { ...local } as unknown as Record<string, unknown>;
  for (const c of COLLECTIONS) {
    const B = index(base, c);
    const L = index(local, c);
    const R = index(remote, c);
    doc[c] = [...new Set([...R.keys(), ...L.keys()])]
      .map((id) => pick(c, id, B.get(id) ?? null, L.get(id) ?? null, R.get(id) ?? null))
      .filter(Boolean);
  }
  for (const k of SCALARS) doc[k] = pick('document', k, base[k], local[k], remote[k]);
  const seen = new Set<string>();
  doc.journal = [...remote.journal, ...local.journal].filter((j) => {
    const k = JSON.stringify(j);
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return { doc: doc as unknown as Doc, conflicts };
}
