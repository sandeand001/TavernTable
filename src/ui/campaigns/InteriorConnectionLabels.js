import { COMPACT_STAIR_PROFILE } from '../../campaigns/CampaignConnectionGeometry.js';

export function interiorConnectionLabel(connection, end = connection) {
  if (connection.openingFeet) return connection.open ? 'Enter doorway' : 'Use door (closed)';
  if (connection.stairProfile === COMPACT_STAIR_PROFILE && connection.pointFeet) {
    const { x, z } = connection.pointFeet;
    return `Use spiral stairs (${x.toFixed(1)}, ${z.toFixed(1)} ft)`;
  }
  const closed =
    ['door', 'trap-door'].includes(connection.kind) && !connection.open ? ' (closed)' : '';
  if (end.side) {
    const type = connection.kind === 'door' ? 'door' : 'passage';
    const offset = end.offsetFeet === undefined ? '' : ` (${end.offsetFeet} ft)`;
    return `Use ${end.side} ${type}${offset}${closed}`;
  }
  const direction = ['up', 'down'].includes(connection.direction) ? ` ${connection.direction}` : '';
  return `Use ${connection.kind.replaceAll('-', ' ')}${direction} (${end.xFeet}, ${end.zFeet} ft)${closed}`;
}
