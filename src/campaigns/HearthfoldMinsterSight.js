import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import {
  clipInteriorFootprint,
  interiorOpeningFootprint,
  subtractInteriorFootprintLine,
} from '../scene/terrain/InteriorFootprint.js';
import { volumeCell } from '../terrain/TerrainVolumeShape.js';

const axes = ['x', 'z'];
const EXIT_FEET = 10;
const halfway = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const middle = ({ min, max }) => halfway(min, max);
const inside = (part, p) =>
  part.planes.every(({ x, z, distance }) => p.x * x + p.z * z <= distance + 1e-6);
const footprint = (volume) => interiorOpeningFootprint(volume).parts[0];
const outline = (cell) => cell.faces.find((f) => f.plane.normal.y > 0.999999).vertices;

// A diagonal slab can run deep into a room, even past its side wall. End
// the gallery where its centreline enters the earlier (chamber) footprint.
function passageSpan(volume, parts) {
  const points = outline(volumeCell(volume));
  if (points.length !== 4) return points;
  const length = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  if (length(points[0], points[1]) < length(points[1], points[2])) points.push(points.shift());
  const [a, b, c, d] = points;
  const start = halfway(a, d);
  const end = halfway(b, c);
  const span = subtractInteriorFootprintLine({ parts }, start, end).flat();
  if (!span.length) return points;
  return span.flatMap((p) =>
    [a, d].map((q) => ({ x: p.x + q.x - start.x, z: p.z + q.z - start.z }))
  );
}

function sightLimits(floors, observer) {
  const parts = [];
  let points = [observer];
  for (const v of floors) {
    const part = footprint(v);
    if (inside(part, observer)) {
      points = passageSpan(v, parts);
      break;
    }
    parts.push(part);
  }
  const limits = { min: {}, max: {} };
  for (const k of axes) {
    const values = points.map((p) => p[k]);
    limits.min[k] = Math.min(Math.min(...values) - EXIT_FEET, observer[k] - 2.5);
    limits.max[k] = Math.max(Math.max(...values) + EXIT_FEET, observer[k] + 2.5);
  }
  return limits;
}

function clipAtDoors(connections, volumes, limits, observer) {
  const masonry = { min: { ...limits.min }, max: { ...limits.max } };
  const barriers = [];
  for (const door of connections) {
    if (door.kind !== 'door') continue;
    const cut = volumes.find((v) => v.id === door.feature.volumeIds[0]);
    if (!trim(cut, limits)) continue;
    const centre = middle(cut.bounds);
    barriers.push({ id: door.id, centre });
    if (door.open) continue;
    const { min, max } = cut.bounds;
    const axis = max.x - min.x < max.z - min.z ? 'x' : 'z';
    // The crypt and guild walls start at the door plane. Stop walkable
    // space there, but keep the stone and its opening to the far jamb.
    if (observer[axis] < centre[axis]) {
      limits.max[axis] = Math.min(limits.max[axis], centre[axis]);
      masonry.max[axis] = Math.min(masonry.max[axis], max[axis]);
    } else {
      limits.min[axis] = Math.max(limits.min[axis], centre[axis]);
      masonry.min[axis] = Math.max(masonry.min[axis], min[axis]);
    }
  }
  return { barriers, masonry };
}

// Clip the actual prism, not just its bounding box. The public board must not
// carry the original far end of a gallery, even in its navigation geometry.
function trim(volume, limits) {
  const { min, max } = volume.bounds;
  if (axes.some((k) => min[k] >= limits.max[k] - 1e-6 || max[k] <= limits.min[k] + 1e-6))
    return null;
  if (axes.every((k) => min[k] >= limits.min[k] && max[k] <= limits.max[k])) return volume;
  const bounds = { min: { ...min }, max: { ...max } };
  for (const k of axes) {
    bounds.min[k] = Math.max(min[k], limits.min[k]);
    bounds.max[k] = Math.min(max[k], limits.max[k]);
  }
  if (volume.shape?.kind !== 'prism') return { ...volume, bounds };
  const cell = volumeCell({ ...volume, bounds });
  if (!cell) return null;
  const points = outline(cell).map(({ x, z }) => ({ x, z }));
  return { ...volume, bounds: cell.bounds, shape: { kind: 'prism', points } };
}

// Only follow real joins *inside* the window. Nearby parallel runs can have
// overlapping bounds while the stone between them remains intact.
function connectedFloor(floors, limits, observer) {
  const nearby = floors
    .map((v) => trim(v, limits))
    .filter(Boolean)
    .map((v) => ({
      slot: v.id.split(':').at(-1),
      part: footprint(v),
      points: outline(volumeCell(v)),
    }));
  const reached = new Set(nearby.filter(({ part }) => inside(part, observer)));
  for (const current of reached) {
    for (const other of nearby) {
      if (reached.has(other)) continue;
      if (clipInteriorFootprint({ parts: [current.part] }, other.points).length) reached.add(other);
    }
  }
  return nearby.filter((v) => reached.has(v));
}

export function isMinsterUnderground(world, id) {
  if (!/:minster:b[123]$/.test(id)) return false;
  const map = world.getMapSnapshot(id);
  return map.castleRoom && map.base === 'floor';
}

export function minsterArrivalSight(world, { mapId, gridX, gridY, area }) {
  if (!isMinsterUnderground(world, mapId)) return null;
  // A general placement grant starts at the public way down, not with a
  // preview of every locked room. An explicit cell keeps the DM's location.
  const at = area
    ? (world.getLogicalPassages(mapId).find((p) => p.castleStair === 'D')?.ends[0].landingFeet ??
      world.getConnections(mapId).find((c) => c.kind === 'stairs' && c.ends[0].mapId === mapId)
        ?.ends[0].positionFeet)
    : { x: (gridX + 0.5) * 5, z: (gridY + 0.5) * 5 };
  if (!at) throw new Error('This underground level has no arrival landing');
  return minsterSight(world, mapId, at);
}

export function minsterPlayerSight(world, { mapId, pose }) {
  if (!isMinsterUnderground(world, mapId)) return null;
  const scale = 5 / world.getMapSnapshot(mapId).grid.tileWorldSize;
  return minsterSight(world, mapId, { x: pose.world.x * scale, z: pose.world.z * scale });
}

function minsterSight(world, mapId, observer) {
  const map = world.getMapSnapshot(mapId);
  const { volumes } = map.terrain.geometry;
  const floors = volumes.filter((v) => v.id.startsWith(`${mapId}:floor:`));
  const limits = sightLimits(floors, observer);
  const connections = world.getConnections(mapId);
  const { barriers, masonry } = clipAtDoors(connections, volumes, limits, observer);
  const visible = connectedFloor(floors, limits, observer);
  const contains = (p) => visible.some(({ part }) => inside(part, p));
  const slots = new Set(visible.map((v) => v.slot));
  const doors = new Set(barriers.filter(({ centre }) => contains(centre)).map(({ id }) => id));
  const flights = new Set();
  // Treat each well, its guards, and its usable landing as a single feature.
  // The upper guards use the stair ID of the floor below.
  const landings = new Map();
  for (const c of [...connections, ...world.getLogicalPassages(mapId)]) {
    if (!c.castleStair && c.kind !== 'stairs') continue;
    const end = c.ends.find((e) => e.mapId === mapId);
    landings.set(c.id.split(':').at(-1), end.positionFeet ?? end.landingFeet);
  }
  for (const v of volumes) {
    const marker = /:stair:([^:]+):column$|:well:([^:]+)$/.exec(v.id);
    if (!marker) continue;
    const flight = marker[1] ?? marker[2];
    const landing = landings.get(flight);
    if (!landing || !contains(landing)) continue;
    const p = middle(v.bounds);
    const radius = COMPACT_SPIRAL_STAIR.radiusFeet;
    if (
      contains(p) &&
      axes.every((k) => p[k] >= limits.min[k] + radius && p[k] <= limits.max[k] - radius)
    )
      flights.add(flight);
  }
  const scale = 5 / map.grid.tileWorldSize;
  return {
    key: [limits, masonry, [...slots]],
    seesWorld: ({ x, z }) => contains({ x: x * scale, z: z * scale }),
    seesPlacement: (p) =>
      contains({
        x: (p.gridX + 0.5 + (p.gridOffsetX ?? 0)) * 5,
        z: (p.gridY + 0.5 + (p.gridOffsetY ?? 0)) * 5,
      }),
    seesLink: ({ id }) =>
      doors.has(id) || (id.includes(':stair:') && flights.has(id.split(':').at(-1))),
    volume(v) {
      if (v.id === `${mapId}:clear-default`) return v;
      const slot = /:(wall|void|floor):(\d+)$/.exec(v.id);
      if (slot) return slots.has(slot[2]) ? trim(v, slot[1] === 'floor' ? limits : masonry) : null;
      if (v.id.startsWith(`${mapId}:door:`))
        return doors.has(v.id.replace(/:wall$/, '')) ? v : null;
      const flight = /:(?:stair|well):([^:]+)/.exec(v.id);
      if (flight) return flights.has(flight[1]) ? v : null;
      const local = trim(v, limits);
      return local && contains(middle(local.bounds)) ? local : null;
    },
  };
}

export function scopeMinsterAssets(world, assets, area) {
  const [map] = assets.maps;
  const { terrain } = map;
  terrain.geometry.volumes = terrain.geometry.volumes.map(area.volume).filter(Boolean);
  terrain.placeables = terrain.placeables.filter(area.seesPlacement);
  for (const field of ['coverBounds', 'sightBounds'])
    if (terrain[field]) terrain[field] = terrain[field].filter((b) => area.seesWorld(middle(b)));
  assets.connections = assets.connections.filter(area.seesLink);
  assets.doorPanels = assets.doorPanels.filter(area.seesLink);
  if (assets.logicalPassages) assets.logicalPassages = assets.logicalPassages.filter(area.seesLink);
  if (map.stairNavigationPoints)
    map.stairNavigationPoints = assets.logicalPassages
      .filter((p) => p.landingFeet && p.direction === 'up')
      .flatMap((p) => world.getPlannedStairLayout(p.id).lowerPath.slice(0, -1));
  return assets;
}
