export function interiorConnectionLabel(connection, end = connection) {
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
