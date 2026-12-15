import { getHearthfoldAsset } from '../config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_ALDER_COURT_REVISION } from '../config/assets/HearthfoldAlderCourtRevision.js';
import { GRID_CONFIG } from '../config/GameConstants.js';
import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import { ALDER_TURRET_ROOF } from '../config/assets/HearthfoldAlderTurretAssets.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { prepareBiomePlacements } from '../scene/terrain/PrepareBiomePlacements.js';
import { COMPACT_STAIR_PROFILE, ConnectionUnavailableError } from './CampaignConnectionGeometry.js';
import { ALDER_TURRET_DOOR } from './HearthfoldAlderFittings.js';
import {
  campaignToMapFeet,
  mapFeetToCampaign,
  mapFeetToLocalWorld,
} from './CampaignCoordinates.js';
import { ensureCampaignLocations } from './CampaignLocations.js';
import { validateScene } from './CampaignScene.js';
import CampaignWorld from './CampaignWorld.js';
import { loadHearthfoldCastleSource, loadRevisedAlderCourt } from './HearthfoldCastleSources.js';
import { blankPilot, nativePilotModelCache } from './HearthfoldCottagePilot.js';
import { compactSpiralTemplate } from './InteriorStairGeometry.js';
import { HEARTHFOLD_HALL_DOOR_MODELS, HEARTHFOLD_HALL_DOOR_PROFILE } from './HearthfoldHallDoor.js';
import { logicalPassageEndpoint } from './CampaignLogicalPassageTravel.js';
import {
  ALDER_HALL_WINDOW_BAYS,
  alderCasementFlightPoint,
  castleRoomFrame,
  installAlderHallWindows,
} from './HearthfoldAlderWindows.js';
import {
  HEARTHFOLD_CELLAR_HATCH_MODEL,
  HEARTHFOLD_HATCH_THICKNESS_FEET,
  installAlderCellarHatch,
  installAlderRoofHatch,
  isHearthfoldCastleHatch,
} from './HearthfoldCellarHatch.js';
import {
  attachAlderExterior,
  alderTurretCircle,
  alderTurretDoorCutId,
  alderTurretDoorFootprint,
  alderTurretDoorPoint,
  alderTurretReferenceMap,
  alderTurretRoofWellId,
  alderTurretSites,
  ALDER_TURRET_INSIDE_RADIUS,
  prepareAlderExteriorLayout,
  stageAlderExteriorReview,
} from './HearthfoldAlderExterior.js';

const feet = (metres) => metres / 0.3;
const EPS = 1e-7;
const WALL_DEPTH = 0.26;
const FLOOR_DEPTH = 0.18;
const STONE = { layerId: 'ground', materialColor: 0x9b8c76, materialStyle: 'stone' };
const TIMBER = { layerId: 'castle', materialColor: 0x674832, materialStyle: 'timber' };
const TREAD = { ...STONE, layerId: 'stairs', materialColor: 0x9f907c };
const FLOOR_COLORS = {
  public: 0x9e967f,
  service: 0x938776,
  records: 0xa39a81,
  control: 0x9b947f,
  private: 0xa78a6a,
};
const OUTDOOR = new Set(['cloister', 'covered-service']);
const SITE_APPROACHES = new Set(['arrival', 'service-yard', 'records-court']);
const HALL_HERALDRY = 'HF_Cas_Tapestry_Heraldic_01';
const HALL_HUNT = 'HF_Cas_Tapestry_Hunt_01';
const HALL_CREST = 'HF_Cas_Heraldic_Crest_Wall_01';
const HALL_WALL_ART = new Set([HALL_HERALDRY, HALL_HUNT, HALL_CREST]);
const bounds = (points) => ({
  minX: Math.min(...points.map(([x]) => x)),
  maxX: Math.max(...points.map(([x]) => x)),
  minZ: Math.min(...points.map(([, z]) => z)),
  maxZ: Math.max(...points.map(([, z]) => z)),
});
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const onEdge = (a, b, p) =>
  Math.abs(cross(a, b, p)) < EPS && distance(a, p) + distance(p, b) <= distance(a, b) + EPS;

function contains(points, point) {
  const [x, z] = point;
  let inside = false;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (onEdge(a, b, point)) return true;
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
      inside = !inside;
  }
  return inside;
}

const rect = (minX, minZ, maxX, maxZ) => [
  [minX, minZ],
  [maxX, minZ],
  [maxX, maxZ],
  [minX, maxZ],
];

function wallRect(a, b, depth, inside = null) {
  const span = distance(a, b);
  if (span < EPS) throw new Error('A castle wall requires distinct ends');
  const nx = (-(b[1] - a[1]) * depth) / (2 * span);
  const nz = ((b[0] - a[0]) * depth) / (2 * span);
  const offset = inside
    ? contains(inside, [(a[0] + b[0]) / 2 + nx, (a[1] + b[1]) / 2 + nz])
      ? 1
      : -1
    : 0;
  return [
    [a[0] + (offset - 1) * nx, a[1] + (offset - 1) * nz],
    [b[0] + (offset - 1) * nx, b[1] + (offset - 1) * nz],
    [b[0] + (offset + 1) * nx, b[1] + (offset + 1) * nz],
    [a[0] + (offset + 1) * nx, a[1] + (offset + 1) * nz],
  ];
}

function pointOnMap({ frame, elevation }, [x, z], y) {
  return { x: feet(x) - frame.x, y: feet(y - elevation), z: feet(z) - frame.z };
}

function volume(state, id, points, bottom, top, attributes = {}, cut = false) {
  const positions = points.map((point) => pointOnMap(state, point, bottom));
  const horizontal = bounds(positions.map(({ x, z }) => [x, z]));
  const { minX, maxX, minZ, maxZ } = horizontal;
  const volume = {
    id,
    bounds: {
      min: { x: minX, y: positions[0].y, z: minZ },
      max: { x: maxX, y: feet(top - state.elevation), z: maxZ },
    },
    ...attributes,
  };
  if (
    positions.length !== 4 ||
    !positions.every(({ x, z }) => (x === minX || x === maxX) && (z === minZ || z === maxZ))
  )
    volume.shape = { kind: 'prism', points: positions.map(({ x, z }) => ({ x, z })) };
  state.geometry[cut ? 'carve' : 'addSolid'](volume);
  return id;
}

function area(owner, id, name, elevation, points, castleRoom = true) {
  const { minX, maxX, minZ, maxZ } = bounds(points);
  const { x, z } = castleRoomFrame(minX, minZ);
  const cols = Math.max(GRID_CONFIG.MIN_COLS, Math.ceil((feet(maxX) - x) / 5) + 2);
  const rows = Math.max(GRID_CONFIG.MIN_ROWS, Math.ceil((feet(maxZ) - z) / 5) + 2);
  if (cols > GRID_CONFIG.MAX_COLS || rows > GRID_CONFIG.MAX_ROWS)
    throw new Error(`${name} exceeds the campaign grid limit`);
  const map = {
    id: id === 'courtyard' ? owner.id : `${owner.id}:alder:${id}`,
    name,
    locationId: owner.locationId,
    originFeet: mapFeetToCampaign(owner, { x, y: feet(elevation), z }),
    quarterTurns: owner.quarterTurns,
    base: 'floor',
    ...(castleRoom ? { castleRoom: true } : {}),
    grid: { ...owner.grid, cols, rows },
    terrain: {
      heights: Array.from({ length: rows }, () => Array(cols).fill(0)),
      biome: 'castle',
      seed: owner.terrain.seed,
      elevationScale: owner.terrain.elevationScale,
      worldElevationUnit: owner.terrain.worldElevationUnit,
      treeDensity: 0,
      richShading: castleRoom ? { castleFixtureLighting: true } : {},
      placeables: [],
      coverBounds: [],
    },
  };
  const geometry = new TerrainGeometry({
    widthFeet: cols * 5,
    depthFeet: rows * 5,
    terrainThicknessFeet: 0.5,
    getTerrainHeightFeet: () => 0,
  });
  geometry.carve({
    id: `${map.id}:clear-default`,
    bounds: { min: { x: 0, y: -1, z: 0 }, max: { x: cols * 5, y: 0.01, z: rows * 5 } },
    throughTerrain: true,
  });
  return { map, geometry, frame: { x, z }, elevation };
}

function addFurnishing(state, part, original) {
  const key = original?.modelKey;
  const asset = getHearthfoldAsset(key);
  if (
    !asset?.groundPivot ||
    asset.unitScale !== 0.5 ||
    Math.abs(part.quaternion[0]) + Math.abs(part.quaternion[2]) > EPS ||
    ['X', 'Y', 'Z'].some((axis) => (asset[`meshScale${axis}`] ?? 1) !== 1)
  )
    throw new Error(`The castle furnishing does not retain its exact original pose: ${part.name}`);
  const yaw = 2 * Math.atan2(part.quaternion[1], part.quaternion[3]);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const [x, y, z] = part.position;
  const dx = (asset.meshOffsetX ?? 0) / asset.unitScale;
  const dy = (asset.meshOffsetY ?? 0) / asset.unitScale;
  const dz = (asset.meshOffsetZ ?? 0) / asset.unitScale;
  state.map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(
      state.map,
      key,
      pointOnMap(state, [x - dx * c - dz * s, z + dx * s - dz * c], y - dy),
      yaw - (asset.meshRotationY ?? 0),
      part.solid ? 'structure' : 'path'
    )
  );
  if (!part.solid) return;
  const points = [original.min[0], original.max[0]].flatMap((u) =>
    [original.min[2], original.max[2]].map((v) => [x + u * c + v * s, z - u * s + v * c])
  );
  const { minX, maxX, minZ, maxZ } = bounds(points);
  state.map.terrain.coverBounds.push({
    min: mapFeetToLocalWorld(state.map, pointOnMap(state, [minX, minZ], y + original.min[1])),
    max: mapFeetToLocalWorld(state.map, pointOnMap(state, [maxX, maxZ], y + original.max[1])),
  });
}

function addRoom(state, room, source) {
  const y = room.elevation;
  const prefix = `${state.map.id}:${room.id}`;
  if (!OUTDOOR.has(room.id)) {
    volume(state, `${prefix}:floor`, room.points, y - FLOOR_DEPTH, y, {
      ...STONE,
      materialColor: FLOOR_COLORS[room.use] ?? STONE.materialColor,
      ...(room.use === 'private' ? { materialStyle: 'timber' } : {}),
    });
  }
  for (const [index, points] of room.holes.entries())
    volume(state, `${prefix}:well:${index}`, points, y - FLOOR_DEPTH - 0.01, y + 0.002, {}, true);
  const height = room.id === 'hall' ? source.hall.clearHeight + 0.18 : 3.82;
  for (const [index, { a, b, aperture }] of room.walls.entries()) {
    const wall = wallRect(a, b, WALL_DEPTH / 2, room.points);
    const id = `${prefix}:wall:${index}`;
    if (!aperture || (room.id === 'hall' && aperture.bottom > 0)) {
      volume(state, id, wall, y, y + height, STONE);
      continue;
    }
    volume(state, `${id}:header`, wall, y + aperture.top, y + height, STONE);
    if (aperture.bottom > 0) {
      volume(state, `${id}:sill`, wall, y, y + aperture.bottom, STONE);
      volume(state, `${id}:glazing`, wallRect(a, b, 0.024), y + aperture.bottom, y + aperture.top, {
        layerId: 'ground',
        materialColor: 0xb4bdaf,
      });
    }
  }
}

function addHallArchitecture(state, hall, spec) {
  const { minX, maxX, maxZ } = bounds(hall.points);
  const middle = (minX + maxX) / 2;
  for (const z of spec.trusses) {
    volume(
      state,
      `${state.map.id}:tie:${z}`,
      rect(minX, z - 0.23, maxX, z + 0.23),
      spec.clearHeight,
      spec.clearHeight + 0.44,
      TIMBER
    );
    for (const x of [minX + 0.42, maxX - 0.42])
      volume(
        state,
        `${state.map.id}:pier:${x}:${z}`,
        rect(x - 0.27, z - 0.28, x + 0.27, z + 0.28),
        0,
        spec.clearHeight,
        STONE
      );
  }
  for (const z of spec.lights)
    volume(
      state,
      `${state.map.id}:suspension:${z}`,
      rect(middle - 0.018, z - 0.018, middle + 0.018, z + 0.018),
      spec.lowerRing + 1.98,
      spec.clearHeight,
      { layerId: 'castle', materialColor: 0x433d31 }
    );
  volume(state, `${state.map.id}:roof`, hall.points, spec.ridgeHeight - 0.23, spec.ridgeHeight, {
    ...TIMBER,
    layerId: 'roof',
  });
  installAlderHallWindows(state, spec.dais[0], maxZ);
}

function dressHallWalls(state, hall, spec, models) {
  const { minX, maxX, maxZ } = bounds(hall.points);
  const facing = { west: Math.PI / 2, east: -Math.PI / 2, south: Math.PI };
  const mount = (name, [x, z], side, center) => {
    const model = models.get(name);
    if (!model) throw new Error(`The Great Hall is missing its native wall art: ${name}`);
    const yaw = facing[side];
    const inset = WALL_DEPTH / 2 + 0.006 - model.min[2];
    addFurnishing(
      state,
      {
        name,
        position: [
          x + Math.sin(yaw) * inset,
          center - (model.min[1] + model.max[1]) / 2,
          z + Math.cos(yaw) * inset,
        ],
        quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      },
      model
    );
  };
  for (const { inner, side } of ALDER_HALL_WINDOW_BAYS) mount(HALL_HERALDRY, inner, side, 3.15);
  for (const z of [(spec.trusses[0] + spec.trusses[1]) / 2, (spec.trusses.at(-1) + maxZ) / 2]) {
    mount(HALL_HUNT, [minX, z], 'west', 3.15);
    mount(HALL_HUNT, [maxX, z], 'east', 3.15);
  }
  mount(HALL_CREST, [spec.dais[0], maxZ], 'south', 4.18);
}

function addBanner(state, { position: [x, y, z], quaternion, width, height }, index) {
  const angle = 2 * Math.atan2(quaternion[1], quaternion[3]);
  const span = (w) =>
    [-w / 2, w / 2].map((s) => [x + s * Math.cos(angle), z - s * Math.sin(angle)]);
  const id = `${state.map.id}:livery:${index}`;
  volume(state, id, wallRect(...span(width), 0.039), y, y + height, {
    layerId: 'castle',
    materialColor: 0x872f36,
  });
  volume(
    state,
    `${id}:gilt`,
    wallRect(...span(width + 0.29), 0.082),
    y + height,
    y + height + 0.066,
    { layerId: 'castle', materialColor: 0xc3a05c }
  );
}

function floorConnections(source, byRoom, courtyard) {
  return source.doors.map((door, index) => {
    const groups = [door.a, door.b].map(
      (id) => byRoom.get(id) ?? (SITE_APPROACHES.has(id) ? { state: courtyard, room: null } : null)
    );
    if (groups.some((entry) => !entry) || groups[0].state === groups[1].state)
      throw new Error(`The reviewed ${door.a}/${door.b} threshold is missing its separate areas`);
    const feature = groups.find(({ room }) => !OUTDOOR.has(room?.id) && room);
    const y = feature.room.elevation;
    const across = door.axis === 'x' ? 1 : 0;
    const on = (along, normal) =>
      door.point.map((value, i) => value + (i === across ? normal : along));
    const inward = contains(feature.room.points, on(0, 0.04)) ? 1 : -1;
    const access = groups.map(({ state, room }) => {
      const direction = room ? (contains(room.points, on(0, 0.04)) ? 1 : -1) : -inward;
      const positionFeet = pointOnMap(state, on(0, direction * 0.63), y);
      if (room && !contains(room.points, on(0, direction * 0.63)))
        throw new Error(`The ${room.name} door lost its room-side landing`);
      const supported = state.geometry.findSupport(positionFeet.x, positionFeet.z, {
        belowFeet: positionFeet.y + EPS,
        clearanceFeet: 5,
      });
      if (!supported || Math.abs(supported.heightFeet - positionFeet.y) > 0.5)
        throw new Error(`The ${door.a}/${door.b} door has no supported landing`);
      return { mapId: state.map.id, positionFeet: { ...positionFeet, y: supported.heightFeet } };
    });
    const { state } = feature;
    const id = `${courtyard.map.id}:alder-door:${index}`;
    const aperture = wallRect(on(-door.width / 2, 0), on(door.width / 2, 0), WALL_DEPTH + 0.16);
    const height = door.b === 'hall' && door.width > 2.5 ? 2.85 : 2.48;
    const volumeIds = [volume(state, id, aperture, y, y + height, {}, true)];
    return {
      id,
      name: `${(byRoom.get(door.b) ?? feature).room.name} door`,
      kind: 'door',
      ...(door.a === 'receiving' && door.b === 'hall'
        ? { doorProfile: HEARTHFOLD_HALL_DOOR_PROFILE }
        : {}),
      open: false,
      locked: false,
      feature: { mapId: state.map.id, volumeIds },
      ends: access,
      pathFeet: [],
    };
  });
}

function stairOnMap(state, link, bottom, { x, y, z }) {
  return pointOnMap(state, stairPoint(link, x, z), bottom + y * 0.3);
}

function stairPoint({ point, yaw }, x, z) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [point[0] + 0.3 * (x * c + z * s), point[1] + 0.3 * (z * c - x * s)];
}

function addStairGuard(state, link, id, guard, horizontalScale = 1) {
  const place = ({ x, y, z }) =>
    stairOnMap(state, link, state.elevation, { x: x * horizontalScale, y, z: z * horizontalScale });
  let shape;
  let min;
  let max;
  if (guard.shape.kind === 'polyhedron') {
    const vertices = guard.shape.vertices.map(place);
    min = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, Math.min(...vertices.map((p) => p[axis]))])
    );
    max = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, Math.max(...vertices.map((p) => p[axis]))])
    );
    shape = { ...guard.shape, vertices };
  } else {
    const source = guard.bounds;
    const center = place({
      x: (source.min.x + source.max.x) / 2,
      y: source.min.y,
      z: (source.min.z + source.max.z) / 2,
    });
    const radius = ((source.max.x - source.min.x) / 2) * horizontalScale;
    min = { x: center.x - radius, y: center.y, z: center.z - radius };
    max = { x: center.x + radius, y: center.y + source.max.y - source.min.y, z: center.z + radius };
    shape = guard.shape;
  }
  state.geometry.addSolid({
    id,
    bounds: { min, max },
    shape,
    layerId: 'stairs',
    materialColor: 0x514138,
  });
  return id;
}

function addStair(link, byRoom) {
  const { state: lower, room: lowerRoom } = byRoom.get(link.lower);
  const { state: upper, room: upperRoom } = byRoom.get(link.upper);
  const top = upperRoom.deck ?? upper.elevation;
  const rise = feet(top - lower.elevation);
  // Seat the final roof tread below the lid; the last step is onto the stone deck.
  const stairTop = link.roof ? top - 0.12 : top;
  const treadTopFeet = feet(stairTop - lower.elevation);
  const railCeiling = link.roof ? rise - HEARTHFOLD_HATCH_THICKNESS_FEET - 0.04 : Infinity;
  const template = compactSpiralTemplate(rise, link.gateTurn ? Math.PI / 16 : 0, railCeiling);
  const id = `${lower.map.id}:stair:${link.id}`;
  const route = template.path.slice(1).map((point) =>
    mapFeetToCampaign(
      lower.map,
      stairOnMap(lower, link, lower.elevation, {
        ...point,
        y: Math.min(point.y, treadTopFeet),
      })
    )
  );
  const landing = (state, room, sign, y) => {
    for (const offset of [6.4, 5.2, 4.64, 4.15, 3.95]) {
      const p = stairOnMap(state, link, lower.elevation, {
        x: offset * sign,
        y,
        z: sign < 0 && link.gateTurn ? 0.95 : 0,
      });
      if (
        [-0.51, 0, 0.51].every((dx) =>
          [-0.51, 0, 0.51].every((dz) => {
            const x = p.x + dx;
            const z = p.z + dz;
            if (!contains(room.points, [(x + state.frame.x) * 0.3, (z + state.frame.z) * 0.3]))
              return false;
            const support = state.geometry.findSupport(x, z, {
              belowFeet: p.y + EPS,
              clearanceFeet: 5,
            });
            return support && Math.abs(support.heightFeet - p.y) < EPS;
          })
        )
      )
        return { mapId: state.map.id, positionFeet: p };
    }
    throw new Error(`${link.id} has no supported floor landing in ${room.name}`);
  };
  const ends = [landing(lower, lowerRoom, -1, 0), landing(upper, upperRoom, 1, rise)];
  const volumeIds = template.steps
    .filter((step) => step.shape.kind === 'prism')
    .map((step) => {
      const drop = Math.max(0, step.bounds.max.y - treadTopFeet);
      return volume(
        lower,
        `${id}:${step.id}`,
        step.shape.points.map(({ x, z }) => stairPoint(link, x, z)),
        lower.elevation + 0.3 * (step.bounds.min.y - drop),
        lower.elevation + 0.3 * (step.bounds.max.y - drop),
        link.roof ? { ...TREAD, materialRole: 'paving' } : TREAD
      );
    });
  volumeIds.push(
    volume(
      lower,
      `${id}:landing`,
      rect(2.42, -0.91, link.roof ? 4.9 : 4.0, 0.91).map(([x, z]) => stairPoint(link, x, z)),
      stairTop - 0.12,
      stairTop,
      TREAD
    )
  );
  const column = Array.from({ length: 12 }, (_, i) =>
    stairPoint(link, 0.25 * Math.cos((i * Math.PI) / 6), 0.25 * Math.sin((i * Math.PI) / 6))
  );
  volume(lower, `${id}:column`, column, lower.elevation, stairTop, TIMBER);
  if (link.id === 'cellar-stair' || link.guarded) {
    const well = upperRoom.holes.find((points) => contains(points, link.point));
    if (!well && !link.roof) throw new Error(`The ${link.id} stair is missing its upper well`);
    for (const guard of template.lowerGuards)
      volumeIds.push(addStairGuard(lower, link, `${id}:lower-guard:${guard.id}`, guard));
    const rim = well ? feet(Math.max(...well.map((point) => distance(point, link.point)))) : 0;
    const rimScale = (rim + 0.12) / (template.hole.max.x + 0.08);
    for (const guard of well ? template.upperGuards : []) {
      if (guard.id === 'center-post') continue;
      if (link.nextYaw !== undefined) {
        const { min, max } = guard.bounds;
        const [x, z] = stairPoint(link, (min.x + max.x) / 2, (min.z + max.z) / 2);
        const dx = x - link.point[0],
          dz = z - link.point[1];
        const towardsNextFlight = -dx * Math.cos(link.nextYaw) + dz * Math.sin(link.nextYaw);
        if (towardsNextFlight > Math.hypot(dx, dz) * Math.cos(Math.PI / 7)) continue;
      }
      addStairGuard(upper, link, `${id}:well-guard:${guard.id}`, guard, rimScale);
    }
  }
  return {
    id,
    name: link.roof ? `${upperRoom.name} stairs` : `${lowerRoom.name} stairs`,
    kind: 'stairs',
    stairProfile: COMPACT_STAIR_PROFILE,
    feature: { mapId: lower.map.id, volumeIds },
    ends,
    pathFeet: route,
  };
}

export function prepareHearthfoldCastleLayout(input, context, source) {
  if (
    source?.id !== 'court' ||
    (source.version !== 2 && source.version !== HEARTHFOLD_ALDER_COURT_REVISION.version)
  )
    throw new Error('The playable review requires the revised Alder Court source');
  const { scene, owner } = blankPilot(
    input,
    context,
    {},
    {
      cols: GRID_CONFIG.MIN_COLS,
      rows: GRID_CONFIG.MIN_ROWS,
      subject: source.name,
    }
  );
  ensureCampaignLocations(scene);
  if (
    owner.terrain.biome !== null ||
    owner.terrain.generationRecipe ||
    scene.maps.some((map) => map !== owner && map.locationId === owner.locationId)
  )
    throw new Error('The castle review requires an independent blank location');

  const { minX, maxX, minZ, maxZ } = bounds([
    ...source.rooms.filter(({ elevation }) => elevation === 0).flatMap(({ points }) => points),
    ...source.garden,
  ]);
  const grounds = rect(minX - 4, minZ - 8, maxX + 3, maxZ + 3);
  const courtyard = area(owner, 'courtyard', 'Alder Court - Grounds', 0, grounds, false);
  volume(courtyard, `${courtyard.map.id}:courtyard`, grounds, -FLOOR_DEPTH, 0, {
    ...STONE,
    materialColor: 0xaa9b82,
  });
  volume(courtyard, `${courtyard.map.id}:garden`, source.garden, -0.05, 0.014, {
    ...STONE,
    materialColor: 0x77905e,
  });
  const sourceRooms = new Map(source.rooms.map((room) => [room.id, room]));
  const byRoom = new Map();
  for (const room of source.rooms) {
    if (byRoom.has(room.id)) continue;
    const joined = source.joins.find((pair) => pair.includes(room.id));
    const group = joined ? joined.map((id) => sourceRooms.get(id)) : [room];
    const primary = group.at(-1);
    const state = OUTDOOR.has(room.id)
      ? courtyard
      : area(
          owner,
          primary.id,
          joined ? 'Round library and archive intake' : primary.name,
          room.elevation,
          group.flatMap(({ points }) => points)
        );
    for (const member of group) {
      byRoom.set(member.id, { state, room: member });
      if (member.elevation === 0 && state !== courtyard)
        volume(
          courtyard,
          `${courtyard.map.id}:footprint:${member.id}`,
          member.points,
          -FLOOR_DEPTH - 0.01,
          0.002,
          {},
          true
        );
      addRoom(state, member, source);
    }
  }
  const { state: hall, room: hallRoom } = byRoom.get('hall');
  addHallArchitecture(hall, hallRoom, source.hall);
  for (const [index, banner] of source.banners.entries())
    if (banner.room !== 'hall') addBanner(byRoom.get(banner.room).state, banner, index);
  const models = new Map(source.models.map((model) => [model.source, model]));
  dressHallWalls(hall, hallRoom, source.hall, models);
  for (const part of source.parts)
    if (part.room !== 'hall' || !HALL_WALL_ART.has(part.name))
      addFurnishing(
        part.room === 'courtyard' ? courtyard : byRoom.get(part.room).state,
        part,
        models.get(part.name)
      );
  const connections = [
    ...floorConnections(source, byRoom, courtyard),
    ...source.stairs.map((link) => addStair(link, byRoom)),
  ];
  const states = [courtyard, ...new Set([...byRoom.values()].map(({ state }) => state))].filter(
    (state, index) => index === 0 || state !== courtyard
  );
  if (scene.maps.length + states.length - 1 > 128)
    throw new Error('The castle exceeds the campaign map limit');
  for (const state of states) state.map.terrain.geometry = state.geometry.save();
  scene.maps.splice(scene.maps.indexOf(owner), 1, ...states.map((state) => state.map));
  scene.locations.find(({ id }) => id === owner.locationId).name = source.name;
  scene.connections = [...(scene.connections ?? []), ...connections];
  scene.view.cameras = (scene.view.cameras ?? []).filter(({ mapId }) => mapId !== owner.id);
  return validateScene(scene, context);
}

export function attachAlderTurretRooms(scene, source, context, outsideId = scene.view.mapId) {
  const outside = scene.maps.find(({ id }) => id === outsideId);
  if (!outside || !outside.id.endsWith(':alder-exterior'))
    throw new Error('Alder turret rooms need the native ward map');
  const owner = alderTurretReferenceMap(outside, source);
  const roofState = {
    map: outside,
    frame: campaignToMapFeet(owner, outside.originFeet),
    elevation: 0,
    geometry: CampaignWorld.fromScene(scene, context).getMapGeometry(outside.id),
  };
  for (const site of alderTurretSites(source)) {
    const levels = [...new Set(site.doors.map(({ sill }) => sill))].sort((a, b) => a - b);
    const rooms = levels.map((elevation, index) => {
      const doors = site.doors.filter(({ sill }) => sill === elevation);
      const level = index === 0 ? 'guardroom' : index === 1 ? 'wall landing' : 'gate landing';
      const id = `turret-${site.id}-${index}`;
      const name = `${site.name} - ${level}`;
      const points = alderTurretCircle(site, ALDER_TURRET_INSIDE_RADIUS);
      const inner = alderTurretCircle(site, COMPACT_SPIRAL_STAIR.radiusFeet * 0.3);
      const holes = index ? [inner] : [];
      const state = area(owner, id, name, elevation, points);
      const { map } = state;
      const prefix = `${map.id}:room`;
      const thickness = index === 2 ? 0.12 : FLOOR_DEPTH;
      const head = Math.min(elevation + 3.78, (levels[index + 1] ?? 8) - FLOOR_DEPTH);
      if (!holes.length)
        volume(state, `${prefix}:floor`, inner, elevation - FLOOR_DEPTH, elevation, STONE);
      for (const [slot, point] of points.entries()) {
        const next = (slot + 1) % points.length;
        volume(
          state,
          `${prefix}:landing:${slot}:floor`,
          [inner[slot], point, points[next], inner[next]],
          elevation - thickness,
          elevation,
          { ...TREAD, materialRole: 'paving' }
        );
      }
      volume(
        state,
        `${prefix}:wall:0`,
        alderTurretCircle(site, ALDER_TURRET_INSIDE_RADIUS + 0.25),
        elevation,
        head,
        STONE
      );
      volume(state, `${prefix}:interior`, points, elevation, head + 0.01, {}, true);
      for (const door of doors) {
        volume(
          state,
          `${prefix}:${door.id}`,
          alderTurretDoorFootprint(site, door, 1.4, 2.2),
          door.sill,
          door.head,
          {},
          true
        );
        const cut = alderTurretDoorCutId(outside.id, site, door);
        const end = (distance) => {
          const [x, z] = alderTurretDoorPoint(site, door, distance);
          return mapFeetToCampaign(owner, { x: feet(x), y: feet(door.sill), z: feet(z) });
        };
        scene.connections.push({
          id: `${map.id}:door:${door.id}`,
          name: `${site.name} ${door.kind === 'ward' ? 'courtyard' : door.kind === 'gate' ? 'gate deck' : `${door.id} wall`} door`,
          kind: 'door',
          doorProfile: ALDER_TURRET_DOOR,
          open: false,
          locked: false,
          feature: { mapId: outside.id, volumeIds: [cut] },
          ends: [
            { mapId: outside.id, positionFeet: campaignToMapFeet(outside, end(door.approach)) },
            { mapId: map.id, positionFeet: campaignToMapFeet(map, end(1.43)) },
          ],
          pathFeet: [],
        });
      }
      scene.maps.push(map);
      return { id, room: { id, name, points, holes }, state };
    });
    const byRoom = new Map(rooms.map((room) => [room.id, room]));
    const walks = site.doors.filter(({ kind }) => kind === 'wall');
    const yaw = Math.atan2(
      -walks.reduce((sum, { dz }) => sum + dz, 0),
      walks.reduce((sum, { dx }) => sum + dx, 0)
    );
    const gateYaw = Math.cos(yaw) * (Math.PI / 2);
    const roofYaw = (rooms.length > 2 ? gateYaw : yaw) + Math.PI / 2;
    for (let index = 1; index < rooms.length; index++)
      scene.connections.push(
        addStair(
          {
            id: `turret-${site.id}-${index}`,
            lower: rooms[index - 1].id,
            upper: rooms[index].id,
            point: [site.x, site.z],
            // The gate flight turns off the first landing, rather than starting over its exit.
            yaw: index === 1 ? yaw : gateYaw,
            nextYaw: index === 1 && rooms.length > 2 ? gateYaw : roofYaw,
            guarded: true,
            gateTurn: index > 1,
          },
          byRoom
        )
      );
    const roofId = `turret-${site.id}-roof`;
    const roofName = `${site.name} roof`;
    byRoom.set(roofId, {
      state: roofState,
      room: {
        name: roofName,
        deck: ALDER_TURRET_ROOF.deck,
        points: alderTurretCircle(site, ALDER_TURRET_ROOF.clearRadius),
        holes: [],
      },
    });
    const roofFlight = addStair(
      {
        id: roofId,
        lower: rooms.at(-1).id,
        upper: roofId,
        point: [site.x, site.z],
        yaw: roofYaw,
        guarded: true,
        gateTurn: true,
        roof: true,
      },
      byRoom
    );
    scene.connections.push(roofFlight);
    installAlderRoofHatch(
      scene,
      roofFlight,
      alderTurretRoofWellId(outside.id, site),
      `${roofName} hatch`
    );
    for (const { state } of rooms) state.map.terrain.geometry = state.geometry.save();
  }
  return validateScene(scene, context);
}

function qualifyPhysicalConnections(world, mapId) {
  const connections = world
    .getConnections()
    .filter(
      ({ feature, mappedWindow }) => world.sharesLocation(feature.mapId, mapId) && !mappedWindow
    );
  for (const connection of connections.filter(isHearthfoldCastleHatch))
    world.setDoorState(connection.id, { open: true });
  for (const connection of connections) {
    if (isHearthfoldCastleHatch(connection)) continue;
    if (connection.kind === 'door') world.setDoorState(connection.id, { open: true });
    for (const end of connection.ends) {
      const map = world.getMapSnapshot(end.mapId);
      try {
        world.planConnection(connection.id, map.id, mapFeetToLocalWorld(map, end.positionFeet));
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        throw new Error(`${connection.name} could not be used from ${map.name}: ${error.message}`, {
          cause: error,
        });
      }
    }
    if (connection.kind === 'door') world.setDoorState(connection.id, { open: false });
  }
}

async function stageAlderRooms(scene, context, gameManager, ownerId) {
  const owner = scene.maps.find((map) => map.id === ownerId);
  const cache = nativePilotModelCache(gameManager, owner);
  if (
    scene.connections.some(isHearthfoldCastleHatch) &&
    !(await cache.getModel(HEARTHFOLD_CELLAR_HATCH_MODEL))
  )
    throw new Error('The original iron cellar hatch did not stage');
  for (const key of Object.values(HEARTHFOLD_HALL_DOOR_MODELS))
    if (!(await cache.getModel(key)))
      throw new Error(`The Great Hall door original is missing: ${key}`);
  for (const map of scene.maps.filter((map) => map.locationId === owner.locationId)) {
    const { terrain } = map;
    const scenery = await prepareBiomePlacements(
      gameManager,
      {
        biomeKey: terrain.biome,
        seed: terrain.seed,
        heights: terrain.heights,
        placements: terrain.placeables,
      },
      { modelAssetCache: cache, elevationUnit: terrain.worldElevationUnit, captureVisibility: true }
    );
    if (scenery.placements.length !== terrain.placeables.length)
      throw new Error(`The original furnishings did not all stage in ${map.name}`);
    Object.assign(terrain, {
      placeables: scenery.placements,
      sightBounds: scenery.sightBounds,
      coverBounds: scenery.coverBounds,
      sceneryVisibility: {
        version: 2,
        models: scenery.visibilityModels,
        sightOwners: scenery.visibilityOwners,
      },
    });
  }
  const world = CampaignWorld.fromScene(scene, context);
  qualifyPhysicalConnections(world, ownerId);
  return scene;
}

export async function prepareAlderCourtReview(input, context, gameManager) {
  const source = await loadRevisedAlderCourt();
  const scene = prepareHearthfoldCastleLayout(input, context, source);
  return stageAlderRooms(scene, context, gameManager, scene.view.mapId);
}

export async function prepareAlderNativeCastleReview(input, context, gameManager) {
  const [rooms, native] = await Promise.all([
    loadRevisedAlderCourt(),
    loadHearthfoldCastleSource('court'),
  ]);
  const interior = prepareHearthfoldCastleLayout(input, context, rooms);
  const ownerId = interior.view.mapId;
  const exterior = prepareAlderExteriorLayout(input, context, native);
  const scene = attachAlderExterior(interior, exterior, native, rooms, context);
  attachAlderTurretRooms(scene, native, context);
  installAlderCellarHatch(scene);
  await stageAlderRooms(scene, context, gameManager, ownerId);
  await stageAlderExteriorReview(scene, context, gameManager);
  const world = CampaignWorld.fromScene(scene, context);
  qualifyPhysicalConnections(world, scene.view.mapId);
  for (const passage of world.getLogicalPassages(scene.view.mapId)) {
    const door = passage.kind === 'door';
    if (door) world.setDoorState(passage.id, { open: true });
    for (const [index, end] of passage.ends.entries()) {
      const map = world.getMapSnapshot(end.mapId);
      try {
        const start = door
          ? logicalPassageEndpoint(map, end).world
          : mapFeetToLocalWorld(map, alderCasementFlightPoint(passage, index));
        world.planLogicalPassage(
          passage.id,
          map.id,
          start,
          door ? {} : { travelMode: 'fly', creatureSize: passage.window.maxCreatureSize }
        );
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        throw new Error(`The native threshold to ${map.name} is not usable: ${error.message}`, {
          cause: error,
        });
      }
    }
    if (door) world.setDoorState(passage.id, { open: false });
  }
  return scene;
}
