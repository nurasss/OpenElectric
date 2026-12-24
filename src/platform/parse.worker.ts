/** Разбор недоверенных файлов: отдельный поток без сети, предел времени задаёт вызывающий. */
import { parseDxf } from '../core/dxf';
import { readFiles, readPackage } from '../core/package';
import { parseDoc } from '../core/schema';
import { ElcError, fail } from '../core/model';

for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB'])
  Object.defineProperty(self, k, { value: undefined, configurable: false });

export type ParseJob =
  | { kind: 'dxf'; bytes: Uint8Array }
  | { kind: 'package'; bytes: Uint8Array }
  | { kind: 'files'; files: Record<string, Uint8Array> }
  | { kind: 'doc'; bytes: Uint8Array };
self.onmessage = async (e: MessageEvent<ParseJob>) => {
  const j = e.data;
  const text = (b: Uint8Array) => {
    if (b.length > 100 * 1024 * 1024) fail('LIMIT', { path: 'file' });
    return new TextDecoder().decode(b);
  };
  try {
    let result: unknown;
    if (j.kind === 'dxf') result = parseDxf(text(j.bytes));
    else if (j.kind === 'package') result = await readPackage(j.bytes);
    else if (j.kind === 'files') result = await readFiles(j.files);
    else {
      let raw: unknown;
      try {
        raw = JSON.parse(text(j.bytes));
      } catch {
        fail('PKG_DAMAGED');
      }
      result = parseDoc(raw);
    }
    self.postMessage({ result });
  } catch (err) {
    self.postMessage(
      err instanceof ElcError ? { code: err.code, info: err.info } : { code: 'PKG_DAMAGED', info: {} },
    );
  }
};
