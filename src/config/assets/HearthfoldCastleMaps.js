import { SPIRE_DOORS } from './HearthfoldSpirePlan.js';
import { MINSTER_HUB_DOORS, MINSTER_OPENINGS } from './HearthfoldMinsterPlan.js';

const exterior = /:(alder|bailey|spire|minster)-exterior$/;

export const isCastleExterior = (id) => exterior.test(id);
export const isSpireRoom = (id) => id.includes(':spire:');
export const isMinsterRoom = (id) => id.includes(':minster:');
export const isSpireReceivingGallery = (id) => id?.endsWith(':spire:receive');

export const castleSolidPrefix = (id) =>
  isSpireRoom(id)
    ? `${id}:native-stair:`
    : `${id}:${exterior.exec(id)?.[1] ?? 'alder'}-exterior-solid:`;

export const isBaileyStairRoom = (id) =>
  /:bailey:(household-stair|linen-gallery|watch-base)$/.test(id);

const entries = SPIRE_DOORS.filter((d) => !d.from);
export function spireEntrance(mapId, end) {
  if (mapId.endsWith(':spire-exterior'))
    return entries.find(
      (d) => (d.dx ? (d.dx > 0 ? 'east' : 'west') : d.dz > 0 ? 'south' : 'north') === end.side
    );
  if (isSpireRoom(mapId)) return entries.find((d) => mapId.endsWith(`:spire:${d.to}`));
  return undefined;
}

export function validSpireEntrance(outside, room, grand) {
  const door = spireEntrance(outside.mapId, outside);
  return (
    !!door &&
    outside.mapId.endsWith(':spire-exterior') &&
    room.mapId === `${outside.mapId.slice(0, -':spire-exterior'.length)}:spire:${door.to}` &&
    grand === (door.kind === 'pair')
  );
}

// A single walkable board can have several doors on the same face. Pair
// the two cuts by bay, not by side or by their nearest grid square.
const minsterEntries = new Map(
  [...MINSTER_OPENINGS.filter((bay) => !bay.window), ...MINSTER_HUB_DOORS].map((bay) => [
    bay.tag,
    bay,
  ])
);

export function minsterEntrance(mapId, end) {
  if (!end?.apertureId) return undefined;
  if (mapId.endsWith(':minster-exterior')) {
    const prefix = castleSolidPrefix(mapId);
    if (end.apertureId.startsWith(prefix) && end.apertureId.endsWith(':opening:0'))
      return minsterEntries.get(end.apertureId.slice(prefix.length, -':opening:0'.length));
  } else if (isMinsterRoom(mapId) && end.apertureId.startsWith(`${mapId}:door:`))
    return minsterEntries.get(end.apertureId.slice(mapId.length + ':door:'.length));
  return undefined;
}

export function validMinsterEntrance(outside, room, grand) {
  const door = minsterEntrance(outside.mapId, outside);
  return (
    !!door &&
    outside.mapId.endsWith(':minster-exterior') &&
    room.mapId === `${outside.mapId.slice(0, -':minster-exterior'.length)}:minster:${door.floor}` &&
    minsterEntrance(room.mapId, room) === door &&
    room.side === door.side &&
    grand === door.grand
  );
}
