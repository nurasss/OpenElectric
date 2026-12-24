import type { Doc } from '../src/core/model';
import type { Envelope } from '../src/core/exchange';

/** Контрольные входящие пакеты вместо смежных приложений в разработке. */
const at = '2026-12-24T10:00:00Z';
const seg = (x1: number, y1: number, x2: number, y2: number) => ({ x1, y1, x2, y2, layer: 'WALL' });
export const inbound = (d: Doc, id: string, rev = 2): Envelope => {
  const base = {
    schemaVersion: 1,
    eventId: `evt_${id}_${rev}`,
    operationId: `op_${id}_${rev}`,
    projectId: d.projectId,
    target: 'OpenElectric',
    occurredAt: at,
  };
  if (id === 'X21')
    return {
      ...base,
      kind: 'FloorUnderlay',
      source: { app: 'OpenCad', artifactId: 'plan', rev },
      payload: {
        unit: 'm',
        name: 'План',
        storey: '1',
        layer: 'WALL',
        segs: [seg(0, 0, 12, 0)],
        walls: [seg(0, 0, 12, 0)],
        refPoints: [{ id: 'P1', x: 1, y: 1 }],
        transform: { scale: 1, rotDeg: 0, dx: 0.5, dy: 0, elevation: 0 },
      },
    };
  if (id === 'X48')
    return {
      ...base,
      kind: 'StoreyModel',
      source: { app: 'OpenBuild', artifactId: 'model', rev },
      payload: {
        unit: 'mm',
        storey: { id: 's1', name: 'Этаж 1', elevation: 300 * rev },
        axes: [seg(0, 0, 0, 9000)],
        rooms: [
          {
            id: 'r1',
            name: '101',
            polygon: [
              { x: 0, y: 0 },
              { x: 5, y: 0 },
              { x: 5, y: 5 },
            ],
          },
        ],
        walls: [seg(6000, 0, 6000, 5000)],
      },
    };
  return {
    ...base,
    kind: 'DesignValues',
    source: { app: 'OpenMath', artifactId: 'calc', rev },
    payload: { values: [{ id: 'v1', name: 'Ток', value: 250, unit: 'mA', dimension: 'current' }] },
  };
};
