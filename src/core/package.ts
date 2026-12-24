import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Doc } from './model';
import { APP, fail } from './model';
import { parseDoc } from './schema';
import { canonical, sha256 } from './canonical';
import type { Release } from './revisions';

/** PKG-01: переносимый пакет. Токены, локальные пути, очередь отправки и кэши сюда не попадают. */
export const PKG_VERSION = 1;
export const PKG_LIMITS = {
  bytes: 200 * 1024 * 1024,
  files: 5000,
  file: 100 * 1024 * 1024,
  total: 400 * 1024 * 1024,
  ratio: 200,
};
const PATH =
  /^(project\.json|documents\/[\w-]{1,80}\.json|blobs\/[0-9a-f]{64}|releases\/[\w-]{1,80}\.json|refs\/links\.json)$/;
interface FileEntry {
  path: string;
  bytes: number;
  type: string;
  sha256: string;
}
interface Manifest {
  schemaVersion: number;
  app: string;
  projectId: string;
  name: string;
  artifacts: { artifactId: string; kind: string; rev: number; path: string; owner: string }[];
  owners: string[];
  dependencies: { app: string; artifactId: string; rev: number }[];
  files: FileEntry[];
  /** Контрольная сумма самого манифеста (без этого поля). */
  digest: string;
}
export interface ProjectBundle {
  doc: Doc;
  rev: number;
  owner: string;
  releases: { release: Release; snapshot: Doc }[];
}
export async function bundleFiles(b: ProjectBundle): Promise<Record<string, Uint8Array>> {
  const files: Record<string, Uint8Array> = {};
  const docPath = `documents/${b.doc.artifactId}.json`;
  files[docPath] = strToU8(canonical(b.doc));
  for (const { release, snapshot } of b.releases) {
    const data = strToU8(canonical(snapshot));
    if ((await sha256(data)) !== release.sha256) fail('CHECKSUM', { path: release.id });
    files[`blobs/${release.sha256}`] = data;
    files[`releases/${release.id}.json`] = strToU8(canonical(release));
  }
  files['refs/links.json'] = strToU8(canonical(b.doc.links));
  const list: FileEntry[] = [];
  for (const [path, data] of Object.entries(files))
    list.push({ path, bytes: data.length, type: 'application/json', sha256: await sha256(data) });
  const manifest: Omit<Manifest, 'digest'> = {
    schemaVersion: PKG_VERSION,
    app: APP,
    projectId: b.doc.projectId,
    name: b.doc.name,
    artifacts: [
      {
        artifactId: b.doc.artifactId,
        kind: 'ElectricalSchematic',
        rev: b.rev,
        path: docPath,
        owner: b.owner,
      },
    ],
    owners: [b.owner],
    dependencies: b.doc.links.map((l) => ({ app: l.app, artifactId: l.artifactId, rev: l.rev })),
    files: list,
  };
  return {
    'project.json': strToU8(
      JSON.stringify({ ...manifest, digest: await sha256(canonical(manifest)) }, null, 1),
    ),
    ...files,
  };
}
export const writePackage = async (b: ProjectBundle) => zipSync(await bundleFiles(b), { level: 6 });

/** Лимиты и пути проверяются по оглавлению архива — до распаковки. */
export function unpack(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.length > PKG_LIMITS.bytes) fail('LIMIT', { path: 'package' });
  const seen = new Set<string>();
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        if (!PATH.test(f.name)) fail('PKG_PATH', { path: f.name.slice(0, 100) });
        if (seen.has(f.name)) fail('PKG_DUPLICATE', { path: f.name });
        seen.add(f.name);
        total += f.originalSize;
        if (seen.size > PKG_LIMITS.files || f.originalSize > PKG_LIMITS.file || total > PKG_LIMITS.total)
          fail('LIMIT', { path: f.name });
        if (f.originalSize > 1e6 && f.originalSize / Math.max(1, f.size) > PKG_LIMITS.ratio)
          fail('LIMIT', { path: f.name });
        return true;
      },
    });
  } catch (e) {
    if (e instanceof Error && 'code' in e && typeof e.code === 'string') throw e;
    return fail('PKG_DAMAGED');
  }
}
export async function readFiles(
  files: Record<string, Uint8Array>,
): Promise<ProjectBundle & { losses: string[]; migratedFrom: number | null }> {
  const json = (path: string): unknown => {
    if (!files[path]) fail('PKG_MISSING', { path });
    try {
      return JSON.parse(strFromU8(files[path]));
    } catch {
      return fail('PKG_DAMAGED', { path });
    }
  };
  const m = json('project.json') as Manifest;
  if (m?.schemaVersion !== PKG_VERSION) fail('SCHEMA_UNSUPPORTED', { version: String(m?.schemaVersion) });
  if (!Array.isArray(m.files) || !Array.isArray(m.artifacts) || !m.artifacts[0])
    fail('PKG_DAMAGED', { path: 'project.json' });
  const { digest, ...body } = m;
  if ((await sha256(canonical(body))) !== digest) fail('CHECKSUM', { path: 'project.json' });
  const listed = new Set<string>();
  for (const f of m.files) {
    if (!PATH.test(f.path)) fail('PKG_PATH', { path: String(f.path).slice(0, 100) });
    if (listed.has(f.path)) fail('PKG_DUPLICATE', { path: f.path });
    listed.add(f.path);
    const data = files[f.path] ?? fail('PKG_MISSING', { path: f.path });
    if (data.length !== f.bytes || (await sha256(data)) !== f.sha256) fail('CHECKSUM', { path: f.path });
  }
  for (const p of Object.keys(files))
    if (p !== 'project.json' && !listed.has(p)) fail('PKG_UNLISTED', { path: p });
  const art = m.artifacts[0];
  if (!listed.has(art.path)) fail('PKG_MISSING', { path: art.path });
  const { doc, losses, migratedFrom } = parseDoc(json(art.path));
  if (doc.projectId !== m.projectId || doc.artifactId !== art.artifactId)
    fail('PKG_DAMAGED', { path: 'project.json' });
  const releases: ProjectBundle['releases'] = [];
  for (const p of listed)
    if (p.startsWith('releases/')) {
      const release = json(p) as Release;
      if (!listed.has(`blobs/${release.sha256}`)) fail('PKG_MISSING', { path: `blobs/${release.sha256}` });
      releases.push({ release, snapshot: parseDoc(json(`blobs/${release.sha256}`)).doc });
    }
  releases.sort((a, b) => a.release.rev - b.release.rev);
  if (!Number.isInteger(art.rev) || art.rev < 0) fail('PKG_DAMAGED', { path: 'project.json' });
  return { doc, rev: art.rev, owner: String(art.owner ?? ''), releases, losses, migratedFrom };
}
export const readPackage = async (bytes: Uint8Array) => readFiles(unpack(bytes));
