import { HEARTHFOLD_CHAPEL_KIT } from '../config/assets/HearthfoldAssets.js';
import { lancetProfile } from '../config/assets/HearthfoldAlderHallAssets.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';

// Coordinates bind the separately authored native facade and enlarged hall.
export const ALDER_HALL_WINDOW_BAYS = Object.freeze([
  { inner: [0, 19.5], outer: [0, 8, 12], side: 'west', size: 'medium' },
  { inner: [0, 25.5], outer: [0, 8, 16], side: 'west', size: 'small' },
  { inner: [0, 31.5], outer: [0, 8, 20], side: 'west', size: 'small' },
  { inner: [18, 19.5], outer: [12, 8, 12], side: 'east', size: 'small' },
  { inner: [18, 25.5], outer: [12, 8, 16], side: 'east', size: 'small' },
  { inner: [18, 31.5], outer: [12, 8, 20], side: 'east', size: 'small' },
  { inner: [5, 39], outer: [2, 8, 26], side: 'south', size: 'small' },
  { inner: [13, 39], outer: [10, 8, 26], side: 'south', size: 'medium' },
]);

const feet = (metres) => metres / 0.3;
const midpoint = (bounds, axis) => (bounds.min[axis] + bounds.max[axis]) / 2;
const close = (x, y) => Math.abs(x - y) < 1e-6;
const opposite = { north: 'south', west: 'east', east: 'west', south: 'north' };
const MATERIAL = { layerId: 'ground', materialColor: 0x958772, materialStyle: 'stone' };
const LINING = { ...MATERIAL, materialColor: 0xb5a78c };
const HALL_SILL = 5.4;
const HALL_SPRING = 7.46;
const HALL_HALF_WIDTH = 0.65;
const HALL_ARCH_RISE = 0.58;

const wallAxis = (side) => (side === 'north' || side === 'south' ? 'z' : 'x');
const roomDirection = (side) => (side === 'north' || side === 'west' ? 1 : -1);
const hallBayId = (map, index) => `${map.id}:hall:window:${index + 1}`;

export function windowProfileShape(profile, first, last, point) {
  const ring = profile.map((_, index) => index);
  const count = ring.length;
  const vertices = [first, last].flatMap((depth) =>
    profile.map(([span, y]) => point(span, y, depth))
  );
  const faces = [
    ring,
    ring.map((index) => index + count),
    ...ring.map((index) => {
      const next = (index + 1) % count;
      return [index, next, next + count, index + count];
    }),
  ];
  return { kind: 'polyhedron', vertices, faces };
}

function archVolume(state, bay, id, first, last, lip) {
  const normal = wallAxis(bay.side);
  const along = normal === 'x' ? 'z' : 'x';
  const inward = roomDirection(bay.side);
  const center = { x: feet(bay.inner[0]) - state.frame.x, z: feet(bay.inner[1]) - state.frame.z };
  const radius = HALL_HALF_WIDTH + lip;
  const profile = lancetProfile(radius, HALL_SILL - lip, HALL_SPRING, HALL_ARCH_RISE + lip);
  return {
    id,
    bounds: {
      min: {
        [normal]: center[normal] + feet(Math.min(first * inward, last * inward)),
        [along]: center[along] - feet(radius),
        y: feet(HALL_SILL - lip),
      },
      max: {
        [normal]: center[normal] + feet(Math.max(first * inward, last * inward)),
        [along]: center[along] + feet(radius),
        y: feet(HALL_SPRING + HALL_ARCH_RISE + lip),
      },
    },
    shape: windowProfileShape(profile, first, last, (span, y, depth) => ({
      [normal]: center[normal] + feet(depth * inward),
      [along]: center[along] + feet(span),
      y: feet(y),
    })),
  };
}

export function installAlderHallWindows(state, throneX, backZ) {
  const { map, frame, geometry } = state;
  for (const [index, bay] of ALDER_HALL_WINDOW_BAYS.entries()) {
    const id = hallBayId(map, index);
    geometry.addSolid({
      ...archVolume(state, bay, `${id}:surround`, 0.125, 0.215, 0.17),
      ...LINING,
    });
    geometry.carve(archVolume(state, bay, `${id}:casement-opening`, -0.02, 0.24, 0));
    // The standalone hall is glazed; the linked ward replaces this pane with a real route.
    geometry.addSolid({
      ...archVolume(state, bay, `${id}:pane`, 0.002, 0.015, 0),
      layerId: 'ground',
      materialColor: 0x607a99,
    });
  }
  const x = feet(throneX) - frame.x;
  const y = feet(7.1);
  const wall = feet(backZ) - frame.z;
  const radius = feet(1.59);
  geometry.carve({
    id: `${map.id}:hall:rose-recess`,
    shape: { kind: 'cylinder', axis: 'z', segments: 32 },
    bounds: {
      min: { x: x - radius, y: y - radius, z: wall - feet(0.15) },
      max: { x: x + radius, y: y + radius, z: wall - feet(0.015) },
    },
  });
  const rose = hearthfoldAuthoredPlacement(
    map,
    HEARTHFOLD_CHAPEL_KIT.roseWindow,
    { x, y, z: wall - feet(0.125) },
    Math.PI,
    'path'
  );
  for (const axis of ['x', 'y', 'z']) rose.persistedScale[axis] *= 1.2;
  map.terrain.placeables.push(rose);
}

export function alderWindowBays(source) {
  const round = source.design.exteriorFootprints.find(({ id }) => id === 'round-library');
  if (!round) throw new Error('The original Alder library perimeter is missing');
  const xs = round.points.map(([x]) => x);
  const zs = round.points.map(([, z]) => z);
  const west = Math.min(...xs);
  const rear = Math.max(...zs);
  const front = Math.min(...zs);
  const centerX = (west + Math.max(...xs)) / 2;
  const centerZ = (front + rear) / 2;
  const roundBay = (room, elevation, x, z, side) => ({
    room,
    inner: [x * 1.5, z * 1.5],
    outer: [x, elevation, z],
    side,
    size: 'small',
    sill: 2.4,
  });
  return [
    ...ALDER_HALL_WINDOW_BAYS.map((bay) => ({ ...bay, room: 'hall' })),
    roundBay('library', 0, centerX, rear, 'south'),
    roundBay('manuscripts', 4, west, centerZ, 'west'),
    roundBay('manuscripts', 4, centerX, rear, 'south'),
    roundBay('manuscripts', 4, centerX, front, 'north'),
    // The outer bay carries the arcade ridge. The inner bay fronts the solar.
    { room: 'solar', inner: [22.2, 12], outer: [14, 4, 8], side: 'north', size: 'small' },
  ];
}

export function castleRoomFrame(minX, minZ) {
  return { x: Math.floor(feet(minX) / 5) * 5 - 10, z: Math.floor(feet(minZ) / 5) * 5 - 10 };
}

export function alderCasementFlightPoint({ window }, index) {
  return {
    ...(index === 0 ? window.exterior : window.interior),
    y: window.sillFeet + (index === 0 ? window.facade.y : 0) + 0.025,
  };
}

export function attachAlderWindows(scene, exterior, parts, bays, roomSource, ownerId) {
  const outside = exterior.terrain.geometry.volumes;
  const rooms = new Map(roomSource.rooms.map((room) => [room.id, room]));
  const portals = [];
  for (const [index, bay] of bays.entries()) {
    const room = rooms.get(bay.room);
    const group = roomSource.joins.find((join) => join.includes(room.id)) ?? [room.id];
    const map = scene.maps.find(({ id }) => id === `${ownerId}:alder:${group.at(-1)}`);
    if (!map?.castleRoom) throw new Error(`The Alder ${bay.room} is missing its window wall`);
    const footprint = group.flatMap((id) => rooms.get(id).points);
    const frame = castleRoomFrame(
      Math.min(...footprint.map(([x]) => x)),
      Math.min(...footprint.map(([, z]) => z))
    );
    const artIndex = parts.findIndex(({ casement }) => casement === index);
    const structureId = `${exterior.id}:alder-exterior-solid:${artIndex}`;
    const aperture = outside.find(({ id }) => id === `${structureId}:opening:0`);
    const center = {
      x: feet(bay.inner[0]) - frame.x,
      z: feet(bay.inner[1]) - frame.z,
    };
    const normal = wallAxis(bay.side);
    const along = normal === 'z' ? 'x' : 'z';
    const sign = roomDirection(bay.side);
    if (!aperture) throw new Error(`The ${bay.room} casement lost its native opening`);
    const { bounds } = aperture;
    const heightFeet = bounds.max.y - bounds.min.y;
    const innerFace = center[normal] + sign * feet(0.13);
    const niche =
      bay.room === 'hall'
        ? connectHallCasement(map, index)
        : fitRoomCasement(map, room, bay, center, bounds, heightFeet, innerFace);
    const sillFeet = niche.bounds.min.y;
    const exteriorFacingEdge = sign > 0 ? bounds.min[normal] : bounds.max[normal];
    const interiorFacingEdge = sign > 0 ? bounds.max[normal] : bounds.min[normal];
    const outsideAlong = midpoint(bounds, along);
    const insidePoint = { ...center, y: 0, [normal]: innerFace + sign * 2.5 };
    portals.push({
      version: 6,
      id: `${map.id}:native-casement:${index + 1}`,
      kind: 'window',
      building: {
        castleRoom: true,
        ownerMapId: exterior.id,
        structureId,
        floor: 0,
        apertureId: aperture.id,
        nicheId: niche.id,
      },
      ends: [
        {
          mapId: exterior.id,
          side: opposite[bay.side],
          offsetFeet: Math.floor(outsideAlong / 5) * 5,
          wallFeet: exteriorFacingEdge,
          heightFeet: 0,
        },
        {
          mapId: map.id,
          side: bay.side,
          offsetFeet: Math.floor(center[along] / 5) * 5,
          wallFeet: center[normal],
          heightFeet: 0,
        },
      ],
      window: {
        exterior: { [along]: outsideAlong, y: 0, [normal]: exteriorFacingEdge - sign * 0.8 },
        interior: insidePoint,
        facade: {
          [along]: outsideAlong,
          y: bounds.min.y - sillFeet,
          [normal]: interiorFacingEdge + sign * 2.5,
        },
        quarterTurns: 0,
        sillFeet,
        heightFeet,
        maxCreatureSize: bay.size,
      },
    });
  }
  for (const map of scene.maps.filter(
    ({ id, castleRoom }) => castleRoom && id.startsWith(`${ownerId}:alder:`)
  )) {
    const volumes = map.terrain.geometry.volumes;
    for (const [index, pane] of volumes.entries()) {
      if (!pane.id.endsWith(':glazing')) continue;
      const prefix = pane.id.slice(0, -':glazing'.length);
      const header = volumes.find(({ id }) => id === `${prefix}:header`);
      if (!header) throw new Error('An unused Alder window bay has no surrounding stonework');
      volumes[index] = {
        ...header,
        id: `${prefix}:casement-blind`,
        bounds: {
          min: { ...header.bounds.min, y: pane.bounds.min.y },
          max: { ...header.bounds.max, y: pane.bounds.max.y },
        },
      };
    }
  }
  scene.logicalPassages ??= [];
  scene.logicalPassages.push(...portals);
}

function connectHallCasement(map, index) {
  const inside = map.terrain.geometry.volumes;
  const id = hallBayId(map, index);
  const pane = inside.findIndex((volume) => volume.id === `${id}:pane`);
  const niche = inside.find((volume) => volume.id === `${id}:casement-opening`);
  if (pane < 0 || !niche) throw new Error('The Great Hall has no matching casement to connect');
  inside.splice(pane, 1);
  return niche;
}

function fitRoomCasement(map, room, bay, center, bounds, heightFeet, innerFace) {
  const inside = map.terrain.geometry.volumes;
  const normal = wallAxis(bay.side);
  const revealFace = innerFace + roomDirection(bay.side) * 0.19;
  const along = normal === 'z' ? 'x' : 'z';
  const a = along === 'x' ? 0 : 1;
  const wallIndex = room.walls.findIndex(
    ({ a: start, b: end }) =>
      close(start[1 - a], bay.inner[1 - a]) &&
      close(end[1 - a], bay.inner[1 - a]) &&
      bay.inner[a] > Math.min(start[a], end[a]) + 0.1 &&
      bay.inner[a] < Math.max(start[a], end[a]) - 0.1
  );
  const prefix = `${map.id}:${room.id}:wall:${wallIndex}`;
  const old = inside.find(
    ({ id, bounds }) =>
      id === `${prefix}:glazing` &&
      ['x', 'z'].every((axis) => close(center[axis], midpoint(bounds, axis)))
  );
  const solid = inside.find(({ id }) => id === prefix);
  if (!old && !solid) throw new Error(`The ${bay.room} casement lost its room-side opening`);
  const sillFeet = old?.bounds.min.y ?? feet(bay.sill);
  const halfWidth = Math.min(
    old ? (old.bounds.max[along] - old.bounds.min[along]) / 2 : Infinity,
    (bounds.max[along] - bounds.min[along]) / 2
  );
  const wallBox = (lo, hi, bottom, top, face = innerFace) => ({
    min: { [along]: lo, y: bottom, [normal]: Math.min(face, center[normal]) },
    max: { [along]: hi, y: top, [normal]: Math.max(face, center[normal]) },
  });
  const add = (name, lo, hi, bottom, top, material = MATERIAL) => {
    if (hi - lo > 1e-6 && top - bottom > 1e-6)
      inside.push({
        id: `${prefix}:casement-${name}`,
        operation: 'add',
        bounds: wallBox(lo, hi, bottom, top, material === LINING ? revealFace : innerFace),
        ...material,
      });
  };
  const top = sillFeet + heightFeet;
  const lo = center[along] - halfWidth;
  const hi = center[along] + halfWidth;
  if (old) {
    inside.splice(inside.indexOf(old), 1);
    add('header', old.bounds.min[along], old.bounds.max[along], top, old.bounds.max.y);
    add('left', old.bounds.min[along], lo, sillFeet, top);
    add('right', hi, old.bounds.max[along], sillFeet, top);
  }
  const lip = 0.14;
  add('lining-sill', lo - lip, hi + lip, sillFeet - lip, sillFeet, LINING);
  add('lining-left', lo - lip, lo, sillFeet, top, LINING);
  add('lining-right', hi, hi + lip, sillFeet, top, LINING);
  inside.push({
    id: `${prefix}:casement-lining-head`,
    operation: 'add',
    bounds: wallBox(lo - lip, hi + lip, top, top + 0.48, revealFace),
    shape: windowProfileShape(
      lancetProfile(halfWidth + lip, top, top + 0.12, 0.36),
      center[normal],
      revealFace,
      (span, y, depth) => ({ [along]: center[along] + span, y, [normal]: depth })
    ),
    ...LINING,
  });
  const niche = {
    id: `${prefix}:casement-opening`,
    operation: 'subtract',
    bounds: wallBox(lo, hi, sillFeet, top),
  };
  inside.push(niche);
  return niche;
}
