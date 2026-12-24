import { ElcError, uid, type Doc } from '../core/model';
import { parseDoc } from '../core/schema';
import type { Envelope } from '../core/exchange';
import type { Action, State } from '../core/revisions';
import { isDesktop, secret } from './native';
import type { Transport } from './store';

export interface Me {
  login: string;
  isAdmin: boolean;
  projects: { projectId: string; name: string; roles: string[]; canExport: boolean }[];
}
export interface RemoteArtifact {
  artifactId: string;
  projectId: string;
  rev: number;
  revisions: { rev: number; state: State; author: string; at: string }[];
}
export interface TransferRow {
  transferId: string;
  route: string | null;
  sourceApp: string;
  sourceRev: number;
  status: string;
}
export interface RemoteRemark {
  id: string;
  rev: number;
  author: string;
  at: string;
  status: 'open' | 'closed';
  closed_by: string | null;
  body: { text: string };
}
export interface Member {
  login: string;
  roles: string[];
  canExport: boolean;
}
export interface AuditRow {
  at: string;
  actor: string;
  action: string;
  target: string;
  prevRev: number | null;
  newRev: number | null;
  outcome: string;
  traceId: string;
}
export class Api implements Transport {
  constructor(public base = '') {}
  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const token = await secret.get();
    let r: Response;
    try {
      r = await fetch(`${this.base}/v1${path}`, {
        method,
        credentials: isDesktop ? 'omit' : 'same-origin',
        headers: {
          'X-OEL-Client': '1',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ElcError('NETWORK');
    }
    if (r.status === 204) return undefined as T;
    if (r.ok && r.headers.get('Content-Type') === 'application/octet-stream')
      return new Uint8Array(await r.arrayBuffer()) as T;
    const data = await r.json().catch(() => null);
    if (!r.ok || data === null) {
      const { code = 'NETWORK', count, path: p, unit } = (data ?? {}) as Record<string, string>;
      throw new ElcError(code, { status: r.status, count: count ?? '', path: p ?? '', unit: unit ?? '' });
    }
    return data as T;
  }
  async signIn(login: string, password: string) {
    const r = await this.call<{ token?: string }>('POST', '/session', {
      login,
      password,
      cookie: !isDesktop,
    });
    if (r.token) await secret.set(r.token);
  }
  async signOut() {
    try {
      await this.call('DELETE', '/session');
    } finally {
      await secret.set(null);
    }
  }
  me = () => this.call<Me>('GET', '/me');
  createProject = (projectId: string, name: string) => this.call('POST', '/projects', { projectId, name });
  artifacts = (project: string) =>
    this.call<{ artifactId: string; name: string; rev: number }[]>('GET', `/projects/${project}/artifacts`);
  artifact = (id: string) => this.call<RemoteArtifact>('GET', `/artifacts/${id}`);
  async revision(id: string, rev: number): Promise<Doc> {
    return parseDoc(await this.call('GET', `/artifacts/${id}/revisions/${rev}`)).doc;
  }
  push: Transport['push'] = (r) =>
    this.call('POST', `/artifacts/${r.artifact}/revisions`, r.body, {
      'If-Match': `"${r.baseRev}"`,
      'Idempotency-Key': r.key,
    });
  async head(id: string) {
    const { rev } = await this.artifact(id);
    return { rev, doc: await this.revision(id, rev) };
  }
  state = (id: string, rev: number, action: Action, reason: string) =>
    this.call('POST', `/artifacts/${id}/state`, { rev, action, reason });
  remarks = (id: string) => this.call<RemoteRemark[]>('GET', `/artifacts/${id}/remarks`);
  addRemark = (id: string, body: { id: string; rev: number; text: string }) =>
    this.call('POST', `/artifacts/${id}/remarks`, body);
  closeRemark = (id: string) => this.call('POST', `/remarks/${id}/close`);
  members = (project: string) => this.call<Member[]>('GET', `/projects/${project}/members`);
  setMember = (project: string, m: Member) =>
    this.call('PUT', `/projects/${project}/members/${encodeURIComponent(m.login)}`, {
      roles: m.roles,
      canExport: m.canExport,
    });
  audit = (project: string) => this.call<AuditRow[]>('GET', `/projects/${project}/audit`);
  exportAudit = (project: string) =>
    this.call<{ operationId: string }>(
      'POST',
      `/projects/${project}/jobs`,
      { kind: 'audit_csv' },
      {
        'Idempotency-Key': uid('job'),
      },
    );
  operation = (id: string) =>
    this.call<{ status: string; result: { download: string } }>('GET', `/operations/${id}`);
  download = (url: string) => this.call<Uint8Array>('GET', url.replace(/^\/v1/, ''));
  send = (env: Envelope) => this.call<{ transferId: string }>('POST', '/transfers', env);
  transfers = (project: string) => this.call<TransferRow[]>('GET', `/projects/${project}/transfers`);
  transfer = (id: string) => this.call<{ envelope: Envelope }>('GET', `/transfers/${id}`);
  decide = (id: string, decision: string, reason: string) =>
    this.call('POST', `/transfers/${id}/accept`, { decision, reason });
}
