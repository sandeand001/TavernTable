import { SPIRE_DOORS } from './HearthfoldSpirePlan.js';

const exterior = /:(alder|bailey|spire)-exterior$/;

export const isCastleExterior = (id) => exterior.test(id);
export const isSpireRoom = (id) => id.includes(':spire:');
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
