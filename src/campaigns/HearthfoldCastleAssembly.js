import { getHearthfoldAsset } from '../config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_ALDER_COURT_REVISION } from '../config/assets/HearthfoldAlderCourtRevision.js';
import { HEARTHFOLD_INTERIORS_KIT } from '../config/assets/HearthfoldInteriorsAssets.js';
import { GRID_CONFIG } from '../config/GameConstants.js';
import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import { ALDER_TURRET_ROOF } from '../config/assets/HearthfoldAlderTurretAssets.js';
import {
  alderGrandDoorProfile,
  alderIronDoorProfile,
} from '../config/assets/HearthfoldAlderHallAssets.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { prepareBiomePlacements } from '../scene/terrain/PrepareBiomePlacements.js';
import { COMPACT_STAIR_PROFILE, ConnectionUnavailableError } from './CampaignConnectionGeometry.js';
import { ALDER_KEEP_DOORS, ALDER_TURRET_DOOR } from './HearthfoldAlderFittings.js';
import { installAlderNativeFurnishings } from './HearthfoldAlderFurnishings.js';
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
  windowProfileShape,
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
  addAlderServingHall,
  alderTurretCircle,
  alderTurretDoorCutId,
  alderTurretDoorFootprint,
  alderTurretDoorPoint,
  alderTurretReferenceMap,
  alderTurretRoofWellId,
  alderTurretSites,
  ALDER_TURRET_INSIDE_RADIUS,
  ALDER_SERVICE_EAVES,
  prepareAlderExteriorLayout,
  finishAlderWardEnvelope,
  sealAlderArchiveBayMasonry,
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

export function scaleCastlePlacement(part, factor) {
  for (const axis of ['x', 'y', 'z']) part.persistedScale[axis] *= factor;
}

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

function area(owner, id, name, elevation, points, castleRoom = true, castle = 'alder') {
  const { minX, maxX, minZ, maxZ } = bounds(points);
  const { x, z } = castleRoomFrame(minX, minZ);
  const cols = Math.max(GRID_CONFIG.MIN_COLS, Math.ceil((feet(maxX) - x) / 5) + 2);
  const rows = Math.max(GRID_CONFIG.MIN_ROWS, Math.ceil((feet(maxZ) - z) / 5) + 2);
  if (cols > GRID_CONFIG.MAX_COLS || rows > GRID_CONFIG.MAX_ROWS)
    throw new Error(`${name} exceeds the campaign grid limit`);
  const map = {
    id: id === 'courtyard' ? owner.id : `${owner.id}:${castle}:${id}`,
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

function furnishingPlacement(state, part, original) {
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
  return {
    placement: hearthfoldAuthoredPlacement(
      state.map,
      key,
      pointOnMap(state, [x - dx * c - dz * s, z + dx * s - dz * c], y - dy),
      yaw - (asset.meshRotationY ?? 0),
      part.solid ? 'structure' : 'path'
    ),
    c,
    s,
  };
}

function addFurnishing(state, part, original) {
  const { placement, c, s } = furnishingPlacement(state, part, original);
  state.map.terrain.placeables.push(placement);
  if (!part.solid) return;
  const [x, y, z] = part.position;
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
  const serviceLink = room.id === 'covered-service' && state.map.castleRoom;
  if (!OUTDOOR.has(room.id) || serviceLink) {
    volume(state, `${prefix}:floor`, room.points, y - FLOOR_DEPTH, y, {
      ...STONE,
      materialColor: FLOOR_COLORS[room.use] ?? STONE.materialColor,
      ...(room.use === 'private' ? { materialStyle: 'timber' } : {}),
    });
  }
  for (const [index, points] of room.holes.entries())
    volume(state, `${prefix}:well:${index}`, points, y - FLOOR_DEPTH - 0.01, y + 0.002, {}, true);
  const height =
    room.id === 'hall' ? source.hall.clearHeight + 0.18 : serviceLink ? ALDER_SERVICE_EAVES : 3.82;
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
  if (serviceLink) encloseServingHall(state, room, prefix);
}

function encloseServingHall(state, room, prefix) {
  const { minX, maxX, minZ, maxZ } = bounds(room.points);
  addAlderServingHall(
    [minX, minZ, maxX, maxZ],
    (part, points, bottom, top, attributes) =>
      volume(
        state,
        `${prefix}:${part}`,
        points,
        bottom,
        top,
        part.startsWith('wall:') ? STONE : attributes
      ),
    room.walls.length
  );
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
    const role = [
      'porch',
      'receiving',
      'east-entry',
      'east-gallery',
      'council',
      'clerks',
      'guarded-stair',
    ].includes(door.b)
      ? 'guarded'
      : feature.room.use === 'private'
        ? 'private'
        : 'service';
    const doorProfile =
      door.a === 'receiving' && door.b === 'hall'
        ? HEARTHFOLD_HALL_DOOR_PROFILE
        : ALDER_KEEP_DOORS[role];
    return {
      id,
      name: `${(byRoom.get(door.b) ?? feature).room.name} door`,
      kind: 'door',
      ...(groups.every(({ room }) => room) ? { doorProfile } : {}),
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

function guardCastleWell(state, link, id, well, template) {
  const rim = feet(Math.max(...well.map((point) => distance(point, link.point))));
  const rimScale = (rim + 0.12) / (template.hole.max.x + 0.08);
  for (const guard of template.upperGuards) {
    if (guard.id === 'center-post') continue;
    if (link.nextYaw !== undefined) {
      const { min, max } = guard.bounds;
      const [x, z] = stairPoint(link, (min.x + max.x) / 2, (min.z + max.z) / 2);
      const dx = x - link.point[0];
      const dz = z - link.point[1];
      const towardsNextFlight = -dx * Math.cos(link.nextYaw) + dz * Math.sin(link.nextYaw);
      if (towardsNextFlight > Math.hypot(dx, dz) * Math.cos(Math.PI / 7)) continue;
    }
    addStairGuard(state, link, `${id}:well-guard:${guard.id}`, guard, rimScale);
  }
}

function addStair(link, byRoom) {
  const { state: lower, room: lowerRoom } = byRoom.get(link.lower);
  const { state: upper, room: upperRoom } = byRoom.get(link.upper);
  const top = upperRoom.deck ?? upper.elevation;
  const rise = feet(top - lower.elevation);
  // Seat only the final tread under the lid; retain the pitch of the rest of the flight.
  const underLid = link.roof || link.hatchedCellar;
  const stairTop = underLid ? top - 0.12 : top;
  const treadTopFeet = feet(stairTop - lower.elevation);
  const railCeiling = underLid ? rise - HEARTHFOLD_HATCH_THICKNESS_FEET - 0.04 : Infinity;
  const template = compactSpiralTemplate(
    rise,
    link.gateTurn ? Math.PI / 16 : 0,
    railCeiling,
    link.sharedLanding
  );
  const id = `${lower.map.id}:stair:${link.id}`;
  const exit = link.exitPoint ? { ...link, point: link.exitPoint } : link;
  if (link.landingAbove) {
    // Make the last turn from the back third of the tread, before the
    // traveller's shoulders would intersect the overhanging upper wedge.
    const step = template.path.at(-2);
    const back = template.path.at(-3);
    for (const axis of ['x', 'z']) step[axis] += (back[axis] - step[axis]) / 3;
  }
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
    for (const offset of link.landingFeet ? [link.landingFeet] : [6.4, 5.2, 4.64, 4.15, 3.95]) {
      const p = stairOnMap(state, sign > 0 ? exit : link, lower.elevation, {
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
    .map((step, index, steps) => {
      const drop = Math.max(0, step.bounds.max.y - treadTopFeet);
      return volume(
        link.landingAbove && index === steps.length - 1 ? upper : lower,
        `${id}:${step.id}`,
        step.shape.points.map(({ x, z }) => stairPoint(link, x, z)),
        lower.elevation + 0.3 * (step.bounds.min.y - drop),
        lower.elevation + 0.3 * (step.bounds.max.y - drop),
        link.roof ? { ...TREAD, materialRole: 'paving' } : TREAD
      );
    });
  // A flight continuing into a mapped hatch has to start on its own
  // board's landing. Give that floor the level wedge, not a duplicate.
  if (link.landingAbove) volumeIds.pop();
  const landingId = volume(
    link.landingAbove ? upper : lower,
    `${id}:landing`,
    rect(2.42, -0.91, link.roof ? 4.9 : 4.0, 0.91).map(([x, z]) => stairPoint(link, x, z)),
    stairTop - 0.12,
    stairTop,
    TREAD
  );
  if (!link.landingAbove) volumeIds.push(landingId);
  const column = Array.from({ length: 12 }, (_, i) =>
    stairPoint(link, 0.25 * Math.cos((i * Math.PI) / 6), 0.25 * Math.sin((i * Math.PI) / 6))
  );
  volume(lower, `${id}:column`, column, lower.elevation, stairTop, TIMBER);
  if (link.id === 'cellar-stair' || link.guarded) {
    const well = upperRoom.holes.find((points) => contains(points, exit.point));
    if (!well && !link.roof) throw new Error(`The ${link.id} stair is missing its upper well`);
    for (const guard of template.lowerGuards)
      volumeIds.push(addStairGuard(lower, link, `${id}:lower-guard:${guard.id}`, guard));
    if (well && !link.hatchedCellar) guardCastleWell(upper, link, id, well, template);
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

// Give the last stretch of the lower gallery to the stair room before fitting
// either board. The upstairs landing and the two ends of the spiral stay put.
export function alderNativeRoomPlan(source) {
  const gallery = source.rooms.find(({ id }) => id === 'east-gallery');
  const stair = source.rooms.find(({ id }) => id === 'guarded-stair');
  const threshold = source.doors.find(({ a, b }) => a === gallery.id && b === stair.id);
  const aisle = bounds(gallery.points);
  const corner = bounds(stair.points);
  if (!threshold || aisle.minX !== corner.maxX || aisle.maxZ !== corner.maxZ)
    throw new Error('The Alder stair and gallery must share the rear corner of the wing');
  const join = corner.minZ;
  const doors = source.doors.map((door) =>
    door === threshold ? { ...door, point: [(aisle.minX + aisle.maxX) / 2, join], axis: 'x' } : door
  );
  const fit = (room, points) => {
    const entrances = doors.filter(({ a, b }) => a === room.id || b === room.id);
    const walls = [];
    for (const [i, a] of points.entries()) {
      const b = points[(i + 1) % points.length];
      const span = distance(a, b);
      const along = (offset) => a.map((v, j) => v + ((b[j] - v) * offset) / span);
      let start = a;
      for (const { point, width } of entrances
        .filter(({ point }) => onEdge(a, b, point))
        .sort((u, v) => distance(a, u.point) - distance(a, v.point))) {
        const from = along(distance(a, point) - width / 2);
        const to = along(distance(a, point) + width / 2);
        walls.push({ a: start, b: from }, { a: from, b: to, aperture: { bottom: 0, top: 2.48 } });
        start = to;
      }
      walls.push({ a: start, b });
    }
    return { ...room, points, walls };
  };
  const rooms = source.rooms.map((room) => {
    if (room === gallery) return fit(room, rect(aisle.minX, aisle.minZ, aisle.maxX, join));
    if (room === stair) return fit(room, rect(corner.minX, join, aisle.maxX, corner.maxZ));
    return room;
  });
  const parts = source.parts.map((part) =>
    part.room === gallery.id && part.position[2] > join ? { ...part, room: stair.id } : part
  );
  return { ...source, rooms, doors, parts };
}

export function prepareHearthfoldCastleLayout(
  input,
  context,
  source,
  { hatchedCellar = false, separateServiceLink = false } = {}
) {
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
    const sharedGrounds =
      OUTDOOR.has(room.id) && !(separateServiceLink && room.id === 'covered-service');
    const state = sharedGrounds
      ? courtyard
      : area(
          owner,
          primary.id,
          joined
            ? 'Round library and archive intake'
            : primary.id === 'covered-service'
              ? 'Serving hall'
              : primary.name,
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
    ...source.stairs.map((link) =>
      addStair(
        hatchedCellar && link.id === 'cellar-stair' ? { ...link, hatchedCellar } : link,
        byRoom
      )
    ),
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

export {
  area as castleArea,
  volume as castleVolume,
  wallRect as castleWall,
  rect as castleRect,
  pointOnMap as castlePoint,
  addStair as addCastleStair,
  contains as castleContains,
};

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
  attachCastleTurrets(scene, owner, roofState, alderTurretSites(source), 'alder');
  return validateScene(scene, context);
}

// Individual radial paving stones give navigation a continuous ring of
// selectable footing even where no grid centre falls between wall and rail.
export function castleStairLanding(state, prefix, outer, inner, thickness, material = TREAD) {
  for (const [slot, point] of outer.entries()) {
    const next = (slot + 1) % outer.length;
    volume(
      state,
      `${prefix}:landing:${slot}:floor`,
      [inner[slot], point, outer[next], inner[next]],
      state.elevation - thickness,
      state.elevation,
      { ...material, layerId: 'stairs', materialRole: 'paving' }
    );
  }
}

export function attachCastleTurrets(scene, owner, roofState, sites, castle) {
  const outside = roofState.map;
  for (const site of sites) {
    const levels = [...new Set(site.doors.map(({ sill }) => sill))].sort((a, b) => a - b);
    const rooms = levels.map((elevation, index) => {
      const doors = site.doors.filter(({ sill }) => sill === elevation);
      const level = index === 0 ? 'guardroom' : index === 1 ? 'wall landing' : 'gate landing';
      const id = `turret-${site.id}-${index}`;
      const name = `${site.name} - ${level}`;
      const points = alderTurretCircle(site, ALDER_TURRET_INSIDE_RADIUS);
      const inner = alderTurretCircle(site, COMPACT_SPIRAL_STAIR.radiusFeet * 0.3);
      const holes = index ? [inner] : [];
      const state = area(owner, id, name, elevation, points, true, castle);
      const { map } = state;
      const prefix = `${map.id}:room`;
      const thickness = index === 2 ? 0.12 : FLOOR_DEPTH;
      const head = Math.min(
        elevation + 3.78,
        (levels[index + 1] ?? site.coneBase ?? 8) - FLOOR_DEPTH
      );
      if (!holes.length)
        volume(state, `${prefix}:floor`, inner, elevation - FLOOR_DEPTH, elevation, STONE);
      else volume(state, `${prefix}:well:0`, inner, elevation - thickness, elevation, {}, true);
      castleStairLanding(state, prefix, points, inner, thickness);
      volume(
        state,
        `${prefix}:wall:0`,
        alderTurretCircle(site, index === 0 ? 2.52 : ALDER_TURRET_INSIDE_RADIUS + 0.25),
        elevation,
        head,
        STONE
      );
      volume(state, `${prefix}:interior`, points, elevation, head + 0.01, {}, true);
      for (const door of doors) {
        volume(
          state,
          `${prefix}:${door.id}`,
          alderTurretDoorFootprint(site, door, 1.4, door.kind === 'ward' ? 2.61 : 2.2),
          door.sill,
          door.head,
          {},
          true
        );
        if (door.kind === 'ward')
          volume(
            state,
            `${prefix}:${door.id}:sill`,
            alderTurretDoorFootprint(site, door, 1.46, 2.52),
            door.sill - FLOOR_DEPTH,
            door.sill,
            STONE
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
          locked: site.guarded === true && door.kind === 'ward',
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
    const gateYaw = site.gateYaw ?? Math.cos(yaw) * (Math.PI / 2);
    const roofYaw = site.roofYaw ?? (rooms.length > 2 ? gateYaw : yaw) + Math.PI / 2;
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
            nextYaw:
              index === 1 && rooms.length > 2 ? gateYaw : site.coneBase ? undefined : roofYaw,
            guarded: true,
            gateTurn: index > 1,
          },
          byRoom
        )
      );
    if (site.coneBase) {
      for (const { state } of rooms) state.map.terrain.geometry = state.geometry.save();
      continue;
    }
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
}

export function refitAlderNativeCirculation(scene, context, rooms, native, ownerId) {
  const world = CampaignWorld.fromScene(scene, context);
  const outside = scene.maps.find(({ id }) => id === `${ownerId}:alder-exterior`);
  const roomState = (id, members) => {
    const map = scene.maps.find((candidate) => candidate.id === `${ownerId}:alder:${id}`);
    const points = rooms.rooms
      .filter((room) => members.includes(room.id))
      .flatMap((room) => room.points);
    if (!map || !points.length) throw new Error(`The Alder ${id} plan is missing`);
    const { minX, minZ } = bounds(points);
    return {
      map,
      frame: castleRoomFrame(minX, minZ),
      elevation: 0,
      geometry: world.getMapGeometry(map.id),
    };
  };
  const hall = roomState('hall', ['hall']);
  const archive = roomState('library', ['intake', 'library']);
  if (!outside) throw new Error('The Alder archive refit needs its native ward');
  const external = scene.logicalPassages.filter(
    ({ kind, ends }) =>
      kind === 'door' && ends[0].mapId === outside.id && ends[1].mapId === archive.map.id
  );
  if (external.length !== 2)
    throw new Error('The Alder archive should have its two original outdoor thresholds');
  const seals = external.map(({ ends }) => {
    const end = ends[1];
    const aperture = archive.geometry.getVolume(end.apertureId);
    if (aperture?.operation !== 'subtract')
      throw new Error('An old archive threshold is missing its opening');
    return { end, aperture };
  });
  const saved = archive.geometry.save();
  archive.geometry.load({
    ...saved,
    volumes: saved.volumes.filter(({ id }) => seals.every(({ aperture }) => aperture.id !== id)),
  });
  for (const { end, aperture } of seals)
    archive.geometry.addSolid({
      ...STONE,
      id: `${aperture.id}:sealed`,
      bounds: {
        min: { ...aperture.bounds.min, z: end.wallFeet },
        max: { ...aperture.bounds.max, z: end.wallFeet + feet(WALL_DEPTH / 2) },
      },
    });
  scene.logicalPassages = scene.logicalPassages.filter((door) => !external.includes(door));

  const placementsToMove = rooms.parts.filter(
    ({ room, name, position }) =>
      room === 'intake' &&
      (['HF_Int_Cabinet_Glazed_01', 'HF_Fur_Bench_Settle_01'].includes(name) ||
        Math.abs(position[2] - 32.8) < 0.02)
  );
  if (placementsToMove.length !== 6)
    throw new Error('The Alder intake must retain its original sorting station and seats');
  for (const part of placementsToMove) {
    const model = rooms.models.find(({ source }) => source === part.name);
    const { placement: expected } = furnishingPlacement(archive, part, model);
    const placements = archive.map.terrain.placeables;
    const slot = placements.findIndex(
      (entry) =>
        entry.modelKey === expected.modelKey &&
        ['gridX', 'gridY', 'gridOffsetX', 'gridOffsetY'].every(
          (key) => Math.abs(entry[key] - expected[key]) < EPS
        )
    );
    if (slot < 0) throw new Error('An intake furnishing no longer matches its authored position');
    let updated = {
      ...part,
      position: [part.position[0], part.position[1], part.position[2] - 2.2],
    };
    if (part.name === 'HF_Int_Cabinet_Glazed_01')
      updated =
        part.position[0] > -1
          ? {
              ...part,
              position: [-0.65, 0, 25.04],
              quaternion: [0, -Math.SQRT1_2, 0, Math.SQRT1_2],
            }
          : { ...part, position: [-2.84, 0, 24.49], quaternion: [0, 0, 0, 1] };
    if (part.name === 'HF_Fur_Bench_Settle_01')
      updated = { ...part, position: [-0.95, 0, 35.43], quaternion: [0, 1, 0, 0] };
    placements[slot] = furnishingPlacement(archive, updated, model).placement;
  }

  const doorId = `${ownerId}:alder-archive-door`;
  const z = 33.13;
  const opening = rect(-0.22, z - 0.925, 0.22, z + 0.925);
  volume(hall, doorId, opening, 0, 2.48, {}, true);
  volume(archive, `${doorId}:intake`, opening, 0, 2.48, {}, true);
  scene.connections.push({
    id: doorId,
    name: 'Guarded archive door',
    kind: 'door',
    doorProfile: ALDER_KEEP_DOORS.guarded,
    open: false,
    locked: false,
    feature: { mapId: hall.map.id, volumeIds: [doorId] },
    ends: [hall, archive].map((state, index) => ({
      mapId: state.map.id,
      positionFeet: pointOnMap(state, [index ? -0.74 : 0.74, z], 0),
    })),
    pathFeet: [],
  });
  for (const { map, geometry } of [hall, archive]) map.terrain.geometry = geometry.save();
  sealAlderArchiveBayMasonry(outside, native);
  return [outside, hall.map, archive.map];
}

function fitAlderHallEntrance(scene, rooms, state, courtyardEnd, ownerId) {
  const entry = scene.logicalPassages.find(({ id }) => id === `${ownerId}:alder-door:0`);
  const former = scene.connections.find(({ id }) => id === `${ownerId}:alder-door:2`);
  const facade = rooms.doors.find(({ a, b }) => a === 'receiving' && b === 'hall');
  const { map, geometry } = state;
  const landing = former?.ends.find(({ mapId }) => mapId === map.id);
  if (!entry || !landing || !facade)
    throw new Error('The Alder grand door needs the original courtyard and Hall approaches');

  const [x, z] = facade.point;
  const wall = pointOnMap(state, [x, z], 0);
  const height = 2.85;
  const { width } = facade;
  volume(
    state,
    `${entry.id}:masonry`,
    rect(x - width / 2, z, x + width / 2, z + WALL_DEPTH / 2),
    0,
    height,
    STONE
  );
  const opening = {
    min: pointOnMap(state, [x - width / 2, z - 0.04], 0),
    max: pointOnMap(state, [x + width / 2, z + 0.17], height),
  };
  geometry.carve({
    id: entry.id,
    bounds: opening,
    shape: windowProfileShape(alderGrandDoorProfile(width, height), -0.04, 0.17, (span, y, depth) =>
      pointOnMap(state, [x + span, z + depth], y)
    ),
  });
  map.terrain.geometry = geometry.save();
  Object.assign(entry, {
    doorProfile: HEARTHFOLD_HALL_DOOR_PROFILE,
    ends: [
      courtyardEnd,
      {
        mapId: map.id,
        side: 'north',
        wallFeet: wall.z,
        offsetFeet: Math.floor(wall.x / 5) * 5,
        apertureId: entry.id,
        heightFeet: landing.positionFeet.y,
      },
    ],
  });
}

function fitAlderHouseholdDoor(scene, rooms, hall, stair, ownerId) {
  const id = `${ownerId}:alder-household-door`;
  const { maxX: x, maxZ } = bounds(hall.room.points);
  const z = (rooms.hall.trusses.at(-1) + maxZ) / 2;
  const width = 1.75;
  const depth = WALL_DEPTH / 2 + 0.08;
  const sharedEdge = bounds(stair.room.points);
  if (
    Math.abs(sharedEdge.minX - x) > EPS ||
    z - width / 2 <= sharedEdge.minZ ||
    z + width / 2 >= sharedEdge.maxZ
  )
    throw new Error('The throne bay must share its wall with the guarded stair');
  const opening = rect(x - depth, z - width / 2, x + depth, z + width / 2);
  volume(hall.state, id, opening, 0, 2.48, {}, true);
  volume(stair.state, `${id}:stair`, opening, 0, 2.48, {}, true);
  for (const { map, geometry } of [hall.state, stair.state]) map.terrain.geometry = geometry.save();
  scene.connections.push({
    id,
    name: 'Private stair door',
    kind: 'door',
    doorProfile: ALDER_KEEP_DOORS.guarded,
    open: false,
    locked: true,
    feature: { mapId: hall.state.map.id, volumeIds: [id] },
    ends: [hall.state, stair.state].map((state, index) => ({
      mapId: state.map.id,
      positionFeet: pointOnMap(state, [x + (index ? 0.64 : -0.64), z], 0),
    })),
    pathFeet: [],
  });

  const hunt = rooms.models.find(({ source }) => source === HALL_HUNT);
  const bay = pointOnMap(hall.state, [x, z], 0);
  const hangings = hall.state.map.terrain.placeables.filter(
    ({ modelKey, gridY, gridOffsetY }) =>
      modelKey === hunt?.modelKey && Math.abs((gridY + 0.5 + gridOffsetY) * 5 - bay.z) < EPS
  );
  if (hangings.length !== 2) throw new Error('The household door needs the matched Hall hangings');
  // Lift both tapestries in this bay above the new lintel so the pair stays matched.
  for (const part of hangings)
    part.heightOffset += (feet(0.65) * hall.state.map.grid.tileWorldSize) / 5;
}

function qualifyAlderRoomGraph(scene, outside, interiorLocationId) {
  const adjacent = new Map(
    scene.maps
      .filter(
        ({ locationId }) => locationId === outside.locationId || locationId === interiorLocationId
      )
      .map(({ id }) => [id, []])
  );
  for (const {
    ends: [a, b],
    kind,
    enabled,
  } of [...scene.connections, ...scene.logicalPassages]) {
    if (kind === 'window' || enabled === false || !adjacent.has(a.mapId) || !adjacent.has(b.mapId))
      continue;
    adjacent.get(a.mapId).push(b.mapId);
    adjacent.get(b.mapId).push(a.mapId);
  }
  const reached = new Set([outside.id]);
  for (const id of reached) for (const next of adjacent.get(id)) reached.add(next);
  const missing = scene.maps.filter(({ id }) => adjacent.has(id) && !reached.has(id));
  if (missing.length)
    throw new Error(
      `The Alder courtyard has no walking route to ${missing.map(({ name }) => name).join(', ')}`
    );
}

export function completeAlderNativeLayout(scene, context, rooms, native, ownerId) {
  const world = CampaignWorld.fromScene(scene, context);
  const find = (id) => {
    const map = scene.maps.find((candidate) => candidate.id === id);
    if (!map) throw new Error(`Alder is missing its ${id} map`);
    return map;
  };
  const outside = find(`${ownerId}:alder-exterior`);
  const serving = find(`${ownerId}:alder:covered-service`);
  const antechamber = find(`${ownerId}:alder:east-entry`);
  const retired = new Set([ownerId, `${ownerId}:alder:porch`, `${ownerId}:alder:receiving`]);
  if (scene.creatures.some(({ mapId }) => retired.has(mapId)))
    throw new Error(
      'Move the creatures out of the old courts and entry rooms before fitting Alder’s public route'
    );
  const geometryFor = (id, map) => {
    const room = rooms.rooms.find((entry) => entry.id === id);
    if (!room) throw new Error(`The Alder ${id} footprint is missing`);
    const { minX, minZ } = bounds(room.points);
    return {
      room,
      state: {
        map,
        frame: castleRoomFrame(minX, minZ),
        elevation: room.elevation,
        geometry: world.getMapGeometry(map.id),
      },
    };
  };
  const service = geometryFor('covered-service', serving);
  const saved = service.state.geometry.save();
  const prefix = `${serving.id}:covered-service`;
  const firstSide = service.room.walls.length;
  const replaced = new Set(['roof', `wall:${firstSide}`, `wall:${firstSide + 1}`]);
  service.state.geometry.load({
    ...saved,
    volumes: saved.volumes.filter(({ id }) => {
      if (!id.startsWith(`${prefix}:`)) return true;
      const suffix = id.slice(prefix.length + 1);
      return !replaced.has(suffix) && !suffix.startsWith('tie:') && !suffix.startsWith('pier:');
    }),
  });
  encloseServingHall(service.state, service.room, prefix);
  serving.terrain.geometry = service.state.geometry.save();
  serving.name = 'Serving hall';
  const stock = [
    [HEARTHFOLD_INTERIORS_KIT.dresser, -6.25, 7.38, 0, 'structure'],
    ['hearthfold-village-shop-counter', -3.72, 7.35, 0, 'structure'],
    ['hearthfold-decor-bowls', -3.97, 7.35, 0.76, 'path'],
    ['hearthfold-commerce-jug-stoneware-01', -3.4, 7.35, 0.76, 'path'],
    ['hearthfold-hospitality-lantern-wall-bracket-01', -3.75, 7.806, 1.76, 'structure'],
  ];
  for (const [model, x, z, y, type] of stock)
    serving.terrain.placeables.push(
      hearthfoldAuthoredPlacement(
        serving,
        model,
        pointOnMap(service.state, [x, z], y),
        Math.PI,
        type
      )
    );

  const oldEastId = `${ownerId}:alder-door:10`;
  const oldEast = scene.connections.find(({ id }) => id === oldEastId);
  const opening = world.getMapGeometry(antechamber.id).getVolume(oldEastId);
  if (!oldEast || opening?.operation !== 'subtract' || oldEast.feature.mapId !== antechamber.id)
    throw new Error('The antechamber is missing its original courtyard-facing threshold');
  const { min, max } = opening.bounds;
  const serviceDoor = rooms.doors.find(({ a, b }) => a === 'kitchen' && b === 'covered-service');
  if (!serviceDoor) throw new Error('The serving hall has no kitchen threshold');
  const { east: outerEnd, grand } = finishAlderWardEnvelope(
    outside,
    native,
    serviceDoor.point[1] / rooms.expansion
  );
  scene.logicalPassages.push({
    version: 2,
    id: oldEastId,
    kind: 'door',
    open: oldEast.open,
    locked: oldEast.locked,
    ends: [
      outerEnd,
      {
        mapId: antechamber.id,
        side: 'north',
        wallFeet: (min.z + max.z) / 2,
        offsetFeet: Math.floor((min.x + max.x) / 10) * 5,
        apertureId: oldEastId,
        heightFeet: min.y,
      },
    ],
  });

  const archive = find(`${ownerId}:alder:library`);
  const hall = find(`${ownerId}:alder:hall`);
  const hallBay = geometryFor('hall', hall);
  const stairRoom = find(`${ownerId}:alder:guarded-stair`);
  fitAlderHallEntrance(scene, rooms, hallBay.state, grand, ownerId);
  fitAlderHouseholdDoor(scene, rooms, hallBay, geometryFor('guarded-stair', stairRoom), ownerId);
  // The source tour enters the landing from the stair. Like the four bedroom-floor
  // leaves beside it, that door must be hung from the landing into the room.
  const landing = find(`${ownerId}:alder:upper-gallery`);
  for (const { kind, ends } of scene.connections)
    if (kind === 'door' && ends[1].mapId === landing.id) ends.reverse();
  for (const link of rooms.stairs.filter(({ id }) =>
    ['archive-stair', 'household-stair'].includes(id)
  )) {
    const { state, room } = geometryFor(link.upper, find(`${ownerId}:alder:${link.upper}`));
    const stair = scene.connections.find(({ id }) => id.endsWith(`:stair:${link.id}`));
    const lower = rooms.rooms.find(({ id }) => id === link.lower);
    const well = room.holes.find((points) => contains(points, link.point));
    if (!stair || !well || !lower) throw new Error(`The ${link.id} needs a fitted upper well`);
    if (link.id === 'household-stair') stair.name = 'Stairs to the sleeping quarters';
    guardCastleWell(
      state,
      link,
      stair.id,
      well,
      compactSpiralTemplate(feet(room.elevation - lower.elevation))
    );
    state.map.terrain.geometry = state.geometry.save();
  }
  for (const [index, banner] of rooms.banners.entries()) {
    if (!['east-entry', 'east-gallery', 'guarded-stair', 'upper-stair'].includes(banner.room))
      continue;
    const { state, room } = geometryFor(banner.room, find(`${ownerId}:alder:${banner.room}`));
    const old = state.geometry.save();
    const id = `${state.map.id}:livery:${index}`;
    state.geometry.load({
      ...old,
      volumes: old.volumes.filter((part) => part.id !== id && part.id !== `${id}:gilt`),
    });
    const [, y, z] = banner.position;
    const { maxX, maxZ } = bounds(room.points);
    const mount = WALL_DEPTH / 2 + 0.014;
    const fitted =
      banner.room === 'east-entry'
        ? { position: [22.65, y, maxZ - mount], quaternion: [0, 1, 0, 0] }
        : { position: [maxX - mount, y, z] };
    addBanner(state, { ...banner, ...fitted }, index);
    state.map.terrain.geometry = state.geometry.save();
  }
  const archiveDoor = scene.connections.find(({ id }) => id === `${ownerId}:alder-archive-door`);
  const pantryDoor = scene.connections.find(({ id }) => id === `${ownerId}:alder-door:7`);
  if (!archiveDoor || !pantryDoor) throw new Error('The archive or pantry threshold is missing');
  Object.assign(archiveDoor, { doorProfile: ALDER_KEEP_DOORS.archive, open: false, locked: true });
  Object.assign(pantryDoor, { open: false, locked: true });
  for (const [map, id] of [
    [hall, archiveDoor.id],
    [archive, `${archiveDoor.id}:intake`],
  ]) {
    const cut = map.terrain.geometry.volumes.find((part) => part.id === id);
    if (cut?.operation !== 'subtract')
      throw new Error('The iron archive leaf has no measured opening');
    const { min, max } = cut.bounds;
    const profile = alderIronDoorProfile(max.z - min.z, max.y - min.y, min.y);
    cut.shape = windowProfileShape(profile, min.x, max.x, (offset, y, x) => ({
      x,
      y,
      z: (min.z + max.z) / 2 + offset,
    }));
  }

  scene.view.cameras = (scene.view.cameras ?? []).filter(({ mapId }) => !retired.has(mapId));
  if (retired.has(scene.view.mapId)) {
    scene.view.mapId = outside.id;
    scene.view.camera = scene.view.cameras.find(({ mapId }) => mapId === outside.id)?.camera ?? {
      ...scene.view.camera,
      target: logicalPassageEndpoint(outside, grand).world,
    };
  }
  scene.connections = scene.connections.filter(
    ({ id, ends }) => id !== oldEastId && !ends.some(({ mapId }) => retired.has(mapId))
  );
  scene.maps = scene.maps.filter(({ id }) => !retired.has(id));
  qualifyAlderRoomGraph(scene, outside, hall.locationId);
  return [outside, serving, antechamber, hall, stairRoom, archive];
}

function qualifyPhysicalConnections(world, connections) {
  for (const connection of connections) {
    if (isHearthfoldCastleHatch(connection)) continue;
    const window = connection.kind === 'window';
    for (const end of connection.ends) {
      const map = world.getMapSnapshot(end.mapId);
      try {
        const position = { ...end.positionFeet };
        if (window) {
          const { mapId, volumeIds } = connection.feature;
          const sill = world.getMapGeometry(mapId).getVolume(volumeIds[0]).bounds.min.y;
          position.y = world.getMapSnapshot(mapId).originFeet.y + sill - map.originFeet.y + 0.025;
        }
        world.planConnection(
          connection.id,
          map.id,
          mapFeetToLocalWorld(map, position),
          window ? { travelMode: 'fly', creatureSize: 'small' } : {}
        );
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        throw new Error(`${connection.name} could not be used from ${map.name}: ${error.message}`, {
          cause: error,
        });
      }
    }
  }
}

export function prepareCastleReviewLayout(
  input,
  context,
  source,
  { castle, sourceId, name, court, buildExterior, buildRooms, sites }
) {
  if (source?.id !== sourceId || source.version !== 1)
    throw new Error(`${name} requires its original design packet`);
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
    scene.maps.some((m) => m !== owner && m.locationId === owner.locationId)
  )
    throw new Error(`${name} needs an independent blank location`);
  scene.connections ??= [];
  scene.logicalPassages ??= [];
  const outside = buildExterior(scene, owner, source);
  const { map } = outside;
  scene.locations.find((l) => l.id === owner.locationId).name = `${name} - Rooms`;
  scene.locations.push({ id: map.locationId, name: `${name} - ${court}` });
  scene.maps.splice(scene.maps.indexOf(owner), 1, map);
  scene.view.mapId = map.id;
  scene.view.cameras = (scene.view.cameras ?? []).filter((c) => c.mapId !== owner.id);
  const ward = { ...owner, locationId: map.locationId };
  map.terrain.geometry = outside.geometry.save();
  const rooms = buildRooms(scene, owner, ward, outside);
  attachCastleTurrets(scene, ward, outside, sites, castle);
  validateScene(scene, context);
  return { scene, rooms, outside, ownerId: owner.id };
}

export async function stageCastleReview({ scene, ownerId }, context, gameManager, castle) {
  const owner = await stageCastleRooms(scene, gameManager, ownerId, castle);
  await stageAlderExteriorReview(scene, context, gameManager);
  return qualifyCastleRoutes(scene, context, owner);
}

export async function stageCastleRooms(scene, gameManager, ownerId, castle = 'alder') {
  const owner = scene.maps.find(
    (map) => map.id === ownerId || map.id === `${ownerId}:${castle}:hall`
  );
  if (!owner) throw new Error('The castle review is missing its interior location');
  const cache = nativePilotModelCache(gameManager, owner);
  if (
    scene.connections.some(isHearthfoldCastleHatch) &&
    !(await cache.getModel(HEARTHFOLD_CELLAR_HATCH_MODEL))
  )
    throw new Error('The original iron cellar hatch did not stage');
  for (const key of Object.values(HEARTHFOLD_HALL_DOOR_MODELS))
    if (!(await cache.getModel(key)))
      throw new Error(`The Great Hall door original is missing: ${key}`);
  const ward = scene.maps.find(({ id }) => id === `${ownerId}:${castle}-exterior`);
  const members = castleReviewMaps(scene, owner, ward);
  for (const map of members.filter(
    (map) => map.locationId === owner.locationId || map.castleRoom
  )) {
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
    });
    if (scenery.coverBounds.length) terrain.coverBounds = scenery.coverBounds;
    else delete terrain.coverBounds;
    if (scenery.visibilityModels.length)
      terrain.sceneryVisibility = {
        version: 2,
        models: scenery.visibilityModels,
        sightOwners: scenery.visibilityOwners,
      };
    else delete terrain.sceneryVisibility;
  }
  return owner;
}

export async function prepareAlderCourtReview(input, context, gameManager) {
  const source = await loadRevisedAlderCourt();
  const scene = prepareHearthfoldCastleLayout(input, context, source);
  const owner = await stageCastleRooms(scene, gameManager, scene.view.mapId);
  return qualifyCastleRoutes(scene, context, owner);
}

export async function prepareAlderNativeCastleReview(input, context, gameManager) {
  const [source, native] = await Promise.all([
    loadRevisedAlderCourt(),
    loadHearthfoldCastleSource('court'),
  ]);
  const rooms = alderNativeRoomPlan(source);
  const interior = prepareHearthfoldCastleLayout(input, context, rooms, {
    hatchedCellar: true,
    separateServiceLink: true,
  });
  const ownerId = interior.view.mapId;
  const exterior = prepareAlderExteriorLayout(input, context, native);
  const scene = attachAlderExterior(interior, exterior, native, rooms, context);
  attachAlderTurretRooms(scene, native, context);
  installAlderCellarHatch(scene);
  refitAlderNativeCirculation(scene, context, rooms, native, ownerId);
  completeAlderNativeLayout(scene, context, rooms, native, ownerId);
  installAlderNativeFurnishings(scene, ownerId);
  const owner = await stageCastleRooms(scene, gameManager, ownerId);
  await stageAlderExteriorReview(scene, context, gameManager);
  return qualifyCastleRoutes(scene, context, owner);
}

function castleReviewMaps(scene, owner, ward) {
  const locations = new Set([owner.locationId, ward?.locationId]);
  for (const passage of scene.logicalPassages ?? []) {
    if (!passage.castleStair || passage.ends[1].mapId !== ward?.id) continue;
    const lower = scene.maps.find((map) => map.id === passage.ends[0].mapId);
    locations.add(lower.locationId);
  }
  return scene.maps.filter((map) => locations.has(map.locationId));
}

export function qualifyCastleRoutes(scene, context, owner) {
  // One disposable all-open checkpoint exercises adjacent swings together and
  // reuses the same solid geometry for all flights. Never unlock the saved scene.
  const ward = scene.maps.find(({ id }) => id === scene.view.mapId);
  const maps = new Set(castleReviewMaps(scene, owner, ward).map(({ id }) => id));
  const belongs = (entry) => entry.ends.some(({ mapId }) => maps.has(mapId));
  const open = (entry) =>
    (entry.kind === 'door' || entry.castleStair) && belongs(entry)
      ? { ...entry, open: true, locked: false }
      : entry;
  const connections = scene.connections.map(open);
  const logicalPassages = (scene.logicalPassages ?? []).map(open);
  const world = CampaignWorld.fromScene({ ...scene, connections, logicalPassages }, context);
  qualifyPhysicalConnections(world, connections.filter(belongs));
  for (const passage of logicalPassages.filter(belongs)) {
    const window = passage.kind === 'window';
    for (const [index, end] of passage.ends.entries()) {
      const map = world.getMapSnapshot(end.mapId);
      try {
        const start = window
          ? mapFeetToLocalWorld(map, alderCasementFlightPoint(passage, index))
          : logicalPassageEndpoint(map, end).world;
        world.planLogicalPassage(
          passage.id,
          map.id,
          start,
          window ? { travelMode: 'fly', creatureSize: passage.window.maxCreatureSize } : {}
        );
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        throw new Error(
          `The native threshold ${passage.id} from ${map.name} is not usable: ${error.message}`,
          {
            cause: error,
          }
        );
      }
    }
  }
  return scene;
}
