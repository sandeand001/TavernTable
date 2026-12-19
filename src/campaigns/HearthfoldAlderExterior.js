import { getHearthfoldAsset, HEARTHFOLD_CHAPEL_KIT } from '../config/assets/HearthfoldAssets.js';
import {
  ALDER_HALL_LANCET,
  ALDER_HALL_ROSE,
  ALDER_HALL_ROSE_WALL,
  ALDER_GRAND_DOOR,
  ALDER_GRAND_DOOR_WALL,
  ALDER_LANCET_PARAPETS,
  ALDER_STOCK_CASEMENT,
  ALDER_STOCK_CASEMENT_SLOTS,
  alderGrandDoorProfile,
  alderHallLancetModel,
  alderHallRoseProfile,
  lancetProfile,
} from '../config/assets/HearthfoldAlderHallAssets.js';
import {
  ALDER_INTAKE_RELIEF,
  ALDER_INTAKE_WALLS,
  ALDER_POSTERN,
} from '../config/assets/HearthfoldAlderEntryAssets.js';
import {
  ALDER_GRATE_FIT,
  ALDER_TURRET_DOORWAYS,
  ALDER_TURRET_MODELS,
  ALDER_TURRET_ROOF,
  ALDER_TURRET_WARD_REVEALS,
} from '../config/assets/HearthfoldAlderTurretAssets.js';
import { GRID_CONFIG } from '../config/GameConstants.js';
import { castleSolidPrefix } from '../config/assets/HearthfoldCastleMaps.js';
import {
  createHearthfoldCityWall,
  hearthfoldCityWallVolumes,
} from '../terrain/HearthfoldCityWalls.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { prepareBiomePlacements } from '../scene/terrain/PrepareBiomePlacements.js';
import {
  campaignToMapFeet,
  mapFeetToCampaign,
  mapFeetToLocalWorld,
} from './CampaignCoordinates.js';
import { ensureCampaignLocations } from './CampaignLocations.js';
import { validateScene } from './CampaignScene.js';
import CampaignWorld from './CampaignWorld.js';
import { blankPilot, nativePilotModelCache } from './HearthfoldCottagePilot.js';
import {
  alderWindowBays,
  attachAlderWindows,
  windowProfileShape,
} from './HearthfoldAlderWindows.js';
import { ALDER_GATE, ALDER_GATE_LEVER, alderMappedDoorView } from './HearthfoldAlderFittings.js';

const feet = (metres) => metres / 0.3;
const EPS = 1e-6;
const BODY = 'HF_Cas_Body_Straight_01';
const BUTTRESS = 'HF_Cas_Body_Buttress_01';
const POSTERN = 'HF_Cas_Body_Postern_01';
const WINDOW = 'HF_Cas_Body_Window_Arched_01';
const GATE = 'HF_Cas_Gate_Passage_Vault_01';
const PORTCULLIS = 'HF_Cas_Portcullis_Large_01';
const TOP = 'HF_Cas_Top_Straight_01';
const STONE_DOOR = 'HF_Mod_Wall_Stone_Door_2m_01';
const STOCK_LEAF = 'HF_Mod_Door_LedgedBraced_01';
const ENTRANCE_GUARD = 'HF_Cas_Statue_Knight_01';
const TURRET_BASE = 'HF_Cas_Tower_Round_Base_01';
const TURRET_MID = 'HF_Cas_Tower_Round_Mid_01';
const TURRET_ROOF = 'HF_Cas_Tower_Round_Top_Battlement_01';
const TURRET_FLOOR = 'HF_Cas_Tower_Floor_Round_01';
const ROUND_TURRET = /^HF_Cas_Tower_Round_(?:Base|Mid|Top_Battlement)_01$/;
const MASONRY = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x9b8c76 };
export const ALDER_SERVICE_EAVES = 2.92;
const GATE_DECK_METRES = ALDER_GRATE_FIT.roof;
const CURTAIN_DECK_METRES = ALDER_TURRET_DOORWAYS.wall.sill;
export const ALDER_TURRET_INSIDE_RADIUS = 1.9;
const STRUCTURE_PROPS = /_(?:Fountain|Planter|Pillar|Statue)_/;
const APERTURES = {
  [POSTERN]: [
    [-0.88, 0.88, 0, 2.4],
    [-0.56, 0.56, 2.4, 2.8],
  ],
  [WINDOW]: ALDER_STOCK_CASEMENT_SLOTS,
  [STONE_DOOR]: [[0.52, 1.48, 0, 2.11]],
};

const rect = (minX, minZ, maxX, maxZ) => [
  [minX, minZ],
  [maxX, minZ],
  [maxX, maxZ],
  [minX, maxZ],
];
const planarBounds = (points) => [
  Math.min(...points.map(([x]) => x)),
  Math.min(...points.map(([, z]) => z)),
  Math.max(...points.map(([x]) => x)),
  Math.max(...points.map(([, z]) => z)),
];
const yawOf = ({ quaternion: [, y, , w] }) => 2 * Math.atan2(y, w);

function posed(part, x, z) {
  const [px, , pz] = part.position;
  const angle = yawOf(part);
  return [
    px + x * Math.cos(angle) + z * Math.sin(angle),
    pz - x * Math.sin(angle) + z * Math.cos(angle),
  ];
}

function courtyardBounds(source) {
  const ward = source.recipe.site.wards.find(({ id }) => id === 'alder-court');
  if (!ward) throw new Error('The native Alder exterior is missing its curtain boundary');
  return planarBounds(ward.points);
}

export function alderTurretSites(source) {
  const [minX, minZ, maxX, maxZ] = courtyardBounds(source);
  const gate = source.recipe.exterior.find(({ name }) => name === GATE);
  if (!gate) throw new Error('The native Alder ward lost its gate deck');
  const centerX = gate.position[0];
  const towardWard = (value, low, high) =>
    Math.abs(value - low) < EPS ? 1 : Math.abs(value - high) < EPS ? -1 : 0;
  const sites = source.recipe.exterior
    .filter(({ name }) => name === TURRET_BASE)
    .map(({ position: [x, y, z] }) => {
      const dx = towardWard(x, minX, maxX);
      const dz = towardWard(z, minZ, maxZ);
      const length = Math.hypot(dx, dz);
      if (y !== 0 || !dz || (!dx && (z !== minZ || x === centerX)))
        throw new Error('An Alder curtain turret no longer fits its wall routes');
      const gateSide = Math.sign(x - centerX);
      const side = gateSide < 0 ? 'west' : 'east';
      const end = z === minZ ? 'front' : 'rear';
      const id = dx ? `${end}-${side}` : `gate-${side}`;
      const name = dx
        ? `${end === 'front' ? 'Front' : 'Rear'} ${side} turret`
        : `Gate ${side} turret`;
      const wall = (id, x, z) => ({
        id,
        kind: 'wall',
        dx: x,
        dz: z,
        ...ALDER_TURRET_DOORWAYS.wall,
      });
      return {
        id,
        name,
        x,
        z,
        baseYaw: Math.atan2(-dx, -dz),
        midYaw: dx ? Math.atan2((dx - dz) / 2, (dx + dz) / 2) : gateSide < 0 ? Math.PI : 0,
        midModel: dx ? ALDER_TURRET_MODELS.corner : ALDER_TURRET_MODELS.gateTower,
        doors: [
          {
            id: 'ward',
            kind: 'ward',
            dx: dx / length,
            dz: dz / length,
            ...ALDER_TURRET_DOORWAYS.ward,
          },
          ...(dx
            ? [wall(end, dx, 0), wall(side, 0, dz)]
            : [
                wall('front', gateSide, 0),
                { id: 'gate', kind: 'gate', dx: -gateSide, dz: 0, ...ALDER_TURRET_DOORWAYS.gate },
              ]),
        ],
      };
    });
  if (new Set(sites.map(({ id }) => id)).size !== 6 || sites.length !== 6)
    throw new Error('The Alder curtain requires four corner and two gate turrets');
  return sites;
}

export function alderTurretCircle({ x, z }, radius, segments = 24) {
  return Array.from({ length: segments }, (_, i) => [
    x + radius * Math.cos((i * Math.PI * 2) / segments),
    z + radius * Math.sin((i * Math.PI * 2) / segments),
  ]);
}

export function alderTurretDoorPoint(site, door, distance, offset = 0) {
  return [
    site.x + door.dx * distance - door.dz * offset,
    site.z + door.dz * distance + door.dx * offset,
  ];
}

export function alderTurretDoorCutId(mapId, site, door) {
  return `${castleSolidPrefix(mapId)}turret:${site.id}:${door.id}`;
}

export function alderTurretRoofWellId(mapId, site) {
  return `${castleSolidPrefix(mapId)}turret:${site.id}:roof-well`;
}

export function alderTurretDoorFootprint(site, door, inner, outer) {
  return rect(inner, -door.halfWidth, outer, door.halfWidth).map(([distance, offset]) =>
    alderTurretDoorPoint(site, door, distance, offset)
  );
}

function exteriorFrame(parts, models) {
  const [minX, minZ, maxX, maxZ] = planarBounds(
    parts.flatMap((part) => {
      const { min, max } = models.get(part.name);
      return rect(min[0], min[2], max[0], max[2]).map(([u, v]) => posed(part, u, v));
    })
  );
  const anchor = {
    x: Math.floor(feet(minX) / 5) * 5 - 7.5,
    y: 0,
    z: Math.floor(feet(minZ) / 5) * 5 - 10,
  };
  return {
    anchor,
    cols: Math.ceil((feet(maxX) - anchor.x) / 5) + 2,
    rows: Math.ceil((feet(maxZ) - anchor.z) / 5) + 2,
  };
}

export function alderTurretReferenceMap(map, source) {
  const { anchor } = exteriorFrame(
    alderExteriorParts(source),
    new Map(source.models.map((model) => [model.source, model]))
  );
  return { ...map, originFeet: mapFeetToCampaign(map, { x: -anchor.x, y: 0, z: -anchor.z }) };
}

function alderEntrances(source) {
  const footprints = source.design.exteriorFootprints;
  const footprint = (id) => {
    const match = footprints.find((room) => room.id === id);
    if (!match) throw new Error(`The approved exterior has no ${id} footprint`);
    return match;
  };
  const entrance = (id) => {
    const [point] = footprint(id).entrances;
    if (!point) throw new Error(`The approved exterior has no ${id} threshold`);
    return point;
  };
  const [left, near, right] = planarBounds(footprint('alder-library-intake').points);
  return new Map([
    ['porch', entrance('court-front-door')],
    ['kitchen', entrance('kitchen-service-door')],
    ['library', entrance('round-library')],
    ['intake', [(left + right) / 2, near]],
  ]);
}

export function alderExteriorParts(source) {
  if (source?.id !== 'court' || source.version !== 1)
    throw new Error('The Alder exterior requires its pinned native source');
  const { exteriorFootprints } = source.design;
  const entrances = alderEntrances(source);
  const porch = exteriorFootprints.find(({ id }) => id === 'court-front-door');
  if (!porch?.entrances.length)
    throw new Error('The Alder guard statues need the native porch approach');
  const [left, near, right, far] = planarBounds(porch.points);
  const [[entryX, entryZ]] = porch.entrances;
  // The knight's visor and sword face +Z in the source model.
  const guardYaw = Math.atan2(entryX - (left + right) / 2, entryZ - (near + far) / 2);
  const guardRotation = [0, Math.sin(guardYaw / 2), 0, Math.cos(guardYaw / 2)];
  const bays = alderWindowBays(source);
  let casements = 0;
  const parts = source.recipe.exterior.map((part) => {
    if (part.name === ENTRANCE_GUARD) return { ...part, quaternion: guardRotation };
    const [x, y, z] = part.position;
    for (const [entry, [ex, ez]] of entrances) {
      const sourceName = entry === 'kitchen' ? STONE_DOOR : entry === 'intake' ? BODY : POSTERN;
      if (
        part.name === sourceName &&
        Math.abs(y) < EPS &&
        Math.abs(z - ez) < EPS &&
        Math.abs(x - ex) < (entry === 'kitchen' ? 1.1 : EPS)
      )
        return { ...part, name: entry === 'intake' ? POSTERN : part.name, entry };
      if (part.name === STOCK_LEAF && y < 0.2 && Math.hypot(x - ex, z - ez) < 1.2)
        return { ...part, displacedLeaf: true };
    }
    const relief = ALDER_INTAKE_WALLS.find(
      ({ position, yaw }) =>
        part.position.every((value, axis) => Math.abs(value - position[axis]) < EPS) &&
        Math.abs(Math.sin((yawOf(part) - yaw) / 2)) < EPS
    );
    if (relief && [BODY, WINDOW].includes(part.name))
      return { ...part, name: BODY, intakeRelief: relief.modelKey };
    const bay = bays.findIndex(({ outer }) =>
      outer.every((value, axis) => Math.abs(value - part.position[axis]) < EPS)
    );
    if (bay >= 0) {
      const { room, side, size } = bays[bay];
      if (room === 'hall' && [BODY, WINDOW, BUTTRESS].includes(part.name)) {
        casements++;
        const right = side === 'west' || (side === 'south' && x < ALDER_HALL_ROSE.module[0]);
        return {
          ...part,
          name: part.name === WINDOW ? BODY : part.name,
          casement: bay,
          hallOffset: right ? ALDER_HALL_LANCET.offset : -ALDER_HALL_LANCET.offset,
          hallSize: size,
        };
      }
      if (room !== 'hall' && [BODY, WINDOW].includes(part.name)) {
        casements++;
        return { ...part, name: WINDOW, casement: bay };
      }
    }
    if (
      ALDER_HALL_ROSE.module.every((value, axis) => value === part.position[axis]) &&
      [BODY, WINDOW].includes(part.name)
    )
      return { ...part, name: BODY, hallRose: true };
    if (part.name === WINDOW) return { ...part, name: BODY };
    if (part.name === 'HF_Mod_Wall_Stone_Window_2m_01')
      return { ...part, name: 'HF_Mod_Wall_Stone_2m_01' };
    return part;
  });
  if (
    new Set(parts.filter(({ entry }) => entry).map(({ entry }) => entry)).size !== entrances.size ||
    parts.filter(({ displacedLeaf }) => displacedLeaf).length !== 3 ||
    parts.filter(({ intakeRelief }) => intakeRelief).length !== ALDER_INTAKE_WALLS.length ||
    casements !== bays.length ||
    parts.filter(({ hallRose }) => hallRose).length !== 1
  )
    throw new Error('The approved entrance and casement bays no longer fit the native facade');
  return parts;
}

function horizontalVolume(state, id, points, bottom, top, attributes = {}, cut = false) {
  const transformed = points.map(([x, z]) => {
    const p = state.point(x, bottom, z);
    return { x: p.x, z: p.z };
  });
  const [minX, minZ, maxX, maxZ] = planarBounds(transformed.map(({ x, z }) => [x, z]));
  const axisBox =
    transformed.length === 4 &&
    transformed.every(
      ({ x, z }) =>
        (Math.abs(x - minX) < EPS || Math.abs(x - maxX) < EPS) &&
        (Math.abs(z - minZ) < EPS || Math.abs(z - maxZ) < EPS)
    );
  state.geometry[cut ? 'carve' : 'addSolid']({
    id,
    bounds: {
      min: { x: minX, y: feet(bottom), z: minZ },
      max: { x: maxX, y: feet(top), z: maxZ },
    },
    ...(axisBox ? {} : { shape: { kind: 'prism', points: transformed } }),
    ...attributes,
  });
}

export function addAlderServingHall([minX, minZ, maxX, maxZ], add, wallCount = 0) {
  for (const [index, [from, to]] of [
    [minZ, minZ + 0.2],
    [maxZ - 0.2, maxZ],
  ].entries())
    add(`wall:${wallCount + index}`, rect(minX, from, maxX, to), 0, ALDER_SERVICE_EAVES, MASONRY);
  add(
    'roof',
    rect(minX, minZ - 0.08, maxX, maxZ + 0.08),
    ALDER_SERVICE_EAVES,
    ALDER_SERVICE_EAVES + 0.18,
    {
      ...MASONRY,
      materialColor: 0x534b47,
      layerId: 'roof',
    }
  );
}

function exteriorBuilder(map, source) {
  const parts = alderExteriorParts(source);
  const models = new Map(source.models.map((part) => [part.source, part]));
  const { anchor } = exteriorFrame(parts, models);
  const point = (x, y, z) => ({ x: feet(x) - anchor.x, y: feet(y), z: feet(z) - anchor.z });
  const geometry = new TerrainGeometry({
    widthFeet: map.grid.cols * 5,
    depthFeet: map.grid.rows * 5,
    getTerrainHeightFeet: (x, z) =>
      (map.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] *
        map.terrain.worldElevationUnit *
        5) /
      map.grid.tileWorldSize,
  });
  return { map, point, geometry, parts, models };
}

function authoredExteriorPlacement(state, part, modelKey) {
  const staged = {
    ...state,
    map: { ...state.map, terrain: { ...state.map.terrain, placeables: [], coverBounds: [] } },
  };
  nativePlacement(staged, part, state.models.get(part.name), modelKey);
  return staged.map.terrain.placeables[0];
}

function exteriorPlacementIndex(map, before) {
  return map.terrain.placeables.findIndex(
    (entry) =>
      entry.modelKey === before.modelKey &&
      ['gridX', 'gridY', 'gridOffsetX', 'gridOffsetY', 'angleRadians'].every(
        (key) => Math.abs(entry[key] - before[key]) < EPS
      )
  );
}

function replaceAlderExteriorPart(state, before, after, key) {
  const { map } = state;
  const index = exteriorPlacementIndex(map, authoredExteriorPlacement(state, before));
  if (index < 0)
    throw new Error(`The original Alder ${before.name} could not be located for fitting`);
  if (after) map.terrain.placeables[index] = authoredExteriorPlacement(state, after, key);
  else map.terrain.placeables.splice(index, 1);
}

function fitAlderCloister(state, cloister, facade) {
  const { map, parts, models, geometry, point } = state;
  const [left, near, right, far] = planarBounds(cloister.points);
  const axis = facade.position[0];
  const shift = axis - (left + right) / 2;
  const face = facade.position[2] - 1.43;
  const courseEnd = near + Math.floor((face - near) / 2) * 2;
  const roofJoin = courseEnd + 0.52;
  if (courseEnd <= near || roofJoin >= far)
    throw new Error('The original Alder arcade does not meet the private wing');
  const ridge = 'HF_Mod_Roof_Slate_Ridge_2m_01';
  const eave = 'HF_Mod_Roof_Slate_Slope_Eave_2m_01';
  const verge = 'HF_Mod_Roof_Slate_Verge_Eave_01';
  const pillar = 'HF_Cas_Pillar_Marble_01';
  const gable = 'HF_Mod_Wall_Stone_Gable_4m_01';
  const originalVolume = geometry.save();
  const remove = new Set();
  const gables = [];
  // The slate slopes down across the outer half of each marble capital. Deepen
  // the bearing above the columns and seat the whole roof on it, not just the tiles.
  const rise = 0.2;
  const aligned = (a, b) => Math.abs(a - b) < EPS;
  for (const [index, part] of parts.entries()) {
    const {
      name,
      position: [x, y, z],
    } = part;
    if (x < left - EPS || x > right + EPS || z < near - EPS || z > far + EPS) continue;
    if (name === pillar) {
      replaceAlderExteriorPart(state, part, null);
      const original = models.get(pillar);
      const [x0, z0] = posed(part, original.min[0], original.min[2]);
      const min = mapFeetToLocalWorld(map, point(x0, 0, z0));
      const slot = map.terrain.coverBounds.findIndex(
        ({ min: lower }) => Math.hypot(lower.x - min.x, lower.y - min.y, lower.z - min.z) < EPS
      );
      if (slot < 0) throw new Error('The original arcade column lost its physical footing');
      map.terrain.coverBounds.splice(slot, 1);
      if (z <= courseEnd)
        nativePlacement(state, { ...part, position: [x + shift, y, z] }, original);
    } else if (name === eave && (aligned(x, right) ? z > courseEnd + EPS : z >= courseEnd - EPS)) {
      replaceAlderExteriorPart(state, part, null);
    } else if (name === ridge && z > courseEnd + EPS) {
      replaceAlderExteriorPart(state, part, null);
    } else if ([ridge, eave, verge, gable].includes(name)) {
      const terminal =
        (name === ridge && aligned(z, courseEnd)) ||
        ((name === gable || name === verge) && aligned(z, far));
      const fitted = { ...part, position: [x + shift, y + rise, terminal ? roofJoin : z] };
      replaceAlderExteriorPart(state, part, fitted);
      if (name === gable) {
        const id = `${map.id}:alder-exterior-solid:${index}`;
        gables.push({ id, fitted });
        remove.add(id);
      }
    }
  }
  if (gables.length !== 2) throw new Error('The original arcade needs both gable ends');

  const [walk, soffit, approach, path] = [17, 18, 22, 23].map((index) => {
    const prefix = `${map.id}:alder-deck:${index}:`;
    const cells = originalVolume.volumes.filter(({ id }) => id.startsWith(prefix));
    if (cells.length !== 2) throw new Error('The original arcade needs its paving and soffit');
    for (const { id } of cells) remove.add(id);
    const [{ bounds, layerId, materialStyle, materialColor }] = cells;
    return {
      prefix,
      bounds,
      bottom: bounds.min.y * 0.3,
      top: bounds.max.y * 0.3,
      material: { layerId, materialStyle, materialColor },
    };
  });
  geometry.load({
    ...originalVolume,
    volumes: originalVolume.volumes.filter(({ id }) => !remove.has(id)),
  });
  const origin = point(0, 0, 0);
  const half = ((path.bounds.max.x - path.bounds.min.x) * 0.3) / 2;
  const turn = (approach.bounds.max.z - origin.z) * 0.3;
  const sill = facade.position[2] - 0.94;
  horizontalVolume(
    state,
    `${walk.prefix}floor`,
    rect(left + shift, near, right + shift, sill),
    walk.bottom,
    walk.top,
    walk.material
  );
  horizontalVolume(
    state,
    `${approach.prefix}turn`,
    rect(
      (approach.bounds.min.x - origin.x) * 0.3,
      (approach.bounds.min.z - origin.z) * 0.3,
      axis + half,
      turn
    ),
    walk.bottom,
    approach.top,
    approach.material
  );
  horizontalVolume(
    state,
    `${path.prefix}path`,
    rect(axis - half, turn, axis + half, sill),
    walk.bottom,
    path.top,
    path.material
  );
  horizontalVolume(
    state,
    `${soffit.prefix}cap`,
    rect(left + shift - 0.075, near - 0.1, right + shift + 0.075, roofJoin + 0.1),
    soffit.bottom,
    soffit.top + rise,
    soffit.material
  );

  const { min, max } = models.get(gable);
  for (const { id, fitted } of gables) {
    const [x0, z0, x1, z1] = planarBounds([
      posed(fitted, min[0], min[2]),
      posed(fitted, max[0], max[2]),
    ]);
    const base = fitted.position[1] + min[1];
    const peak = fitted.position[1] + max[1];
    const pitch = [
      [x0, base],
      [x1, base],
      [axis, peak],
    ];
    geometry.addSolid({
      id,
      bounds: { min: point(x0, base, z0), max: point(x1, peak, z1) },
      shape: windowProfileShape(pitch, z0, z1, point),
      ...MASONRY,
    });
  }
  return path.top;
}

function fitAlderWingEntry(state, wing) {
  const { map, parts, models } = state;
  const [, front, east] = planarBounds(wing.points);
  const axis = east - models.get(POSTERN).max[0];
  const entrance = parts.findIndex(
    (part) =>
      part.name === BODY &&
      Math.abs(part.position[0] - axis) < EPS &&
      part.position[1] === 0 &&
      part.position[2] === front &&
      Math.abs(yawOf(part) - Math.PI) < EPS
  );
  if (entrance < 0) throw new Error('The Alder private wing is missing its outermost front bay');
  // The postern and straight bay have the same footprint. Cut the existing
  // wall, leaving both storeys and the adjoining side wall on their original line.
  const facade = { ...parts[entrance], name: POSTERN };
  replaceAlderExteriorPart(state, parts[entrance], facade);
  return { facade, bay: `${map.id}:alder-exterior-solid:${entrance}` };
}

export function sealAlderArchiveBayMasonry(map, source) {
  const state = exteriorBuilder(map, source);
  const { parts, models, geometry } = state;
  const solids = new Set();
  for (const [index, part] of parts.entries()) {
    if (!['library', 'intake'].includes(part.entry) && !part.intakeRelief) continue;
    const slot = exteriorPlacementIndex(
      map,
      authoredExteriorPlacement(state, part, part.intakeRelief)
    );
    if (slot < 0) throw new Error('The old library entrance or fitted masonry has changed');
    const replacement = { ...part, name: BODY, entry: undefined, intakeRelief: undefined };
    map.terrain.placeables[slot] = authoredExteriorPlacement(state, replacement);
    const id = `${map.id}:alder-exterior-solid:${index}`;
    solids.add(id);
    if (part.entry) solids.add(`${id}:opening:0`);
  }
  const old = map.terrain.geometry;
  geometry.load({ ...old, volumes: old.volumes.filter(({ id }) => !solids.has(id)) });
  for (const [index, part] of parts.entries())
    if (solids.has(`${map.id}:alder-exterior-solid:${index}`))
      addMasonry(state, { ...part, name: BODY, entry: undefined }, models.get(BODY), index, []);
  map.terrain.geometry = geometry.save();
}

export function finishAlderWardEnvelope(map, source, serviceEntranceMetres) {
  const state = exteriorBuilder(map, source);
  const { parts, point, geometry } = state;
  const postern = alderEntrances(source).get('library');
  const cues = parts.filter(
    ({ name, position: [x, y, z] }) =>
      (name === 'HF_Cas_Heraldic_Crest_Wall_01' || name === 'HF_Vil_Part_Lantern_Wall_01') &&
      Math.abs(x - postern[0]) < 1.4 &&
      y > 2 &&
      y < 3.5 &&
      Math.abs(z - (postern[1] - 1.45)) < 0.02
  );
  if (cues.length !== 3)
    throw new Error('The old library postern must have three identifiable door dressings');
  for (const cue of cues) {
    const slot = exteriorPlacementIndex(map, authoredExteriorPlacement(state, cue));
    if (slot < 0) throw new Error(`The old library postern dressing changed: ${cue.name}`);
    map.terrain.placeables.splice(slot, 1);
  }

  const cloister = source.design.exteriorFootprints.find(({ id }) => id === 'alder-cloister');
  const wing = source.design.exteriorFootprints.find(
    ({ id, purpose }) => id === 'hall' && purpose === 'private'
  );
  if (!cloister || !wing) throw new Error('The private wing needs its original covered arcade');
  const serviceId = `${map.id}:covered-service`;
  const old = map.terrain.geometry;
  geometry.load({
    ...old,
    volumes: old.volumes.filter(({ id }) => !id.startsWith(`${serviceId}:`)),
  });
  const { facade, bay } = fitAlderWingEntry(state, wing);
  const sillHeight = fitAlderCloister(state, cloister, facade);
  const { halfWidth, arch } = ALDER_POSTERN;
  const profile = [
    [-halfWidth, sillHeight],
    [halfWidth, sillHeight],
    ...arch
      .slice()
      .reverse()
      .map(([span, y]) => [span * halfWidth, y]),
  ];
  const shape = windowProfileShape(profile, -1.3, 1.43, (span, y, depth) => {
    const [x, z] = posed(facade, span, depth);
    return point(x, y, z);
  });
  const apertureId = `${bay}:opening:0`;
  const extent = (which) =>
    Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [
        axis,
        Math[which](...shape.vertices.map((vertex) => vertex[axis])),
      ])
    );
  geometry.carve({ id: apertureId, bounds: { min: extent('min'), max: extent('max') }, shape });
  const [x, z] = posed(facade, 0, 0.94);
  const leaf = point(x, 0, z);
  const eastEnd = {
    mapId: map.id,
    side: 'south',
    wallFeet: leaf.z,
    offsetFeet: Math.floor(leaf.x / 5) * 5,
    apertureId,
    heightFeet: 0,
  };
  for (const side of [-1, 1])
    map.terrain.placeables.push(
      hearthfoldAuthoredPlacement(
        map,
        'hearthfold-hospitality-lantern-wall-bracket-01',
        point(x + side * (halfWidth + 0.28), 1.99, facade.position[2] - 1.29),
        Math.PI,
        'path'
      )
    );

  const kitchen = source.design.exteriorFootprints.find(({ id }) => id === 'kitchen-service-door');
  const hall = source.design.exteriorFootprints.find(
    ({ id, entrances }) => id === 'hall' && entrances.length
  );
  if (!kitchen || !hall)
    throw new Error('The enclosed serving hall needs its kitchen and keep walls');
  const [, , eastKitchen] = planarBounds(kitchen.points);
  const [westHall] = planarBounds(hall.points);
  const west = eastKitchen - 0.08;
  const east = westHall + 0.08;
  const corridor = [west, serviceEntranceMetres - 1, east, serviceEntranceMetres + 1];
  horizontalVolume(state, `${serviceId}:floor`, rect(...corridor), -0.12, 0.08, MASONRY);
  addAlderServingHall(corridor, (part, points, bottom, top, attributes) =>
    horizontalVolume(
      state,
      part === 'roof' ? `${serviceId}:${part}` : `${map.id}:alder-exterior-solid:service:${part}`,
      points,
      bottom,
      top,
      attributes
    )
  );
  const grand = fitAlderCourtyardArchitecture(state);
  map.terrain.geometry = geometry.save();
  return {
    east: supportedWardDoor(map, geometry, eastEnd),
    grand: supportedWardDoor(map, geometry, grand),
  };
}

function supportedWardDoor(map, geometry, end) {
  const { approachFeet } = alderMappedDoorView(map, end, false);
  const support = geometry.findSupport(approachFeet.x, approachFeet.z, {
    belowFeet: 0.7,
    clearanceFeet: 5,
  });
  if (!support)
    throw new Error(`The Alder threshold ${end.apertureId} has no courtyard-side landing`);
  return { ...end, heightFeet: support.heightFeet };
}

function fitAlderCourtyardArchitecture(state) {
  const { map, parts, models, point, geometry } = state;
  const replace = (before, after, key) => replaceAlderExteriorPart(state, before, after, key);
  const add = (name, x, y, z, angle = 0, modelKey) => {
    const part = {
      name,
      position: [x, y, z],
      quaternion: [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)],
    };
    nativePlacement(state, part, models.get(name), modelKey);
  };
  const chamberIndex = parts.findIndex(({ entry }) => entry === 'porch');
  const front = parts[chamberIndex];
  if (!front) throw new Error('The grand entrance needs the original courtyard-facing stone bay');
  const frontId = `${map.id}:alder-exterior-solid:${chamberIndex}`;
  const apertureId = `${frontId}:opening:0`;
  const art = { ...front, name: BODY };
  replace(front, art, ALDER_GRAND_DOOR_WALL);
  const old = geometry.save();
  const removed = new Set([frontId, apertureId]);
  // The farther doorway belonged to the old porch display, not the playable Hall threshold.
  const rearIndex = parts.findIndex(
    ({ name, position: [x, y, z] }) =>
      name === POSTERN && x === front.position[0] && y === 0 && z === front.position[2] + 4
  );
  if (rearIndex >= 0) {
    const rear = parts[rearIndex];
    replace(rear, { ...rear, name: BODY });
    const id = `${map.id}:alder-exterior-solid:${rearIndex}`;
    removed.add(id);
    for (const { id: volumeId } of old.volumes)
      if (volumeId.startsWith(`${id}:opening:`)) removed.add(volumeId);
  }
  let wardReveals = 0;
  for (const part of parts) {
    if (part.casement !== undefined && part.name === WINDOW)
      replace(part, part, ALDER_STOCK_CASEMENT);
    const wardReveal =
      part.name === BODY &&
      ALDER_TURRET_WARD_REVEALS.find(
        ({ position, yaw }) =>
          Math.abs(Math.sin((yaw - yawOf(part)) / 2)) < EPS &&
          position.every((value, axis) => Math.abs(part.position[axis] - value) < EPS)
      );
    if (wardReveal) {
      replace(part, part, wardReveal.modelKey);
      wardReveals++;
    }
  }
  if (wardReveals !== ALDER_TURRET_WARD_REVEALS.length)
    throw new Error('The native corner stairs do not have their fitted courtyard reveals');
  const parapets = [];
  for (const [index, part] of parts.entries()) {
    if (part.name !== TOP) continue;
    const fit = ALDER_LANCET_PARAPETS.find(({ positions }) =>
      positions.some((position) =>
        position.every((value, axis) => Math.abs(part.position[axis] - value) < EPS)
      )
    );
    if (!fit) continue;
    replace(part, part, fit.modelKey);
    parapets.push({ index, part, fit });
  }
  if (
    parapets.length !==
    ALDER_LANCET_PARAPETS.reduce((count, fit) => count + fit.positions.length, 0)
  )
    throw new Error('The measured Alder casement parapets are missing');
  geometry.load({ ...old, volumes: old.volumes.filter(({ id }) => !removed.has(id)) });
  addMasonry(state, { ...art, entry: 'grand' }, models.get(BODY), chamberIndex, []);
  if (rearIndex >= 0)
    addMasonry(state, { ...parts[rearIndex], name: BODY }, models.get(BODY), rearIndex, []);
  const arch = alderGrandDoorProfile(ALDER_GRAND_DOOR.width, ALDER_GRAND_DOOR.height);
  const shape = windowProfileShape(arch, -1.43, 1.45, (span, y, depth) => {
    const [x, z] = posed(front, span, depth);
    return point(x, y, z);
  });
  const edge = (which) =>
    Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [
        axis,
        Math[which](...shape.vertices.map((vertex) => vertex[axis])),
      ])
    );
  geometry.carve({ id: apertureId, bounds: { min: edge('min'), max: edge('max') }, shape });
  for (const { part, index, fit } of parapets) {
    const polygon = rect(fit.offset - 0.49, -1.35, fit.offset + 0.49, 1.35).map(([x, z]) =>
      posed(part, x, z)
    );
    horizontalVolume(
      state,
      `${map.id}:alder-lancet-relief:${index}`,
      polygon,
      9.46,
      10.36,
      {},
      true
    );
  }

  const roof = old.volumes.find(({ id }) => id === `${map.id}:covered-service:roof`);
  if (!roof) throw new Error('The serving wing has no fitted native roof');
  const origin = point(0, 0, 0);
  const west = (roof.bounds.min.x - origin.x) * 0.3 + 0.08;
  const east = (roof.bounds.max.x - origin.x) * 0.3 - 0.08;
  const near = (roof.bounds.min.z - origin.z) * 0.3 + 0.08;
  const far = (roof.bounds.max.z - origin.z) * 0.3 - 0.08;
  if (Math.abs((east - west) / 2 - Math.round((east - west) / 2)) > EPS)
    throw new Error('The enclosed serving wing must fit full native stone wall modules');
  for (let at = west; at < east - EPS; at += 2) {
    add('HF_Mod_Wall_Stone_2m_01', at + 2, 0, near + 0.04, Math.PI);
    add('HF_Mod_Wall_Stone_2m_01', at, 0, far - 0.04, 0);
  }
  const [fx, , fz] = front.position;
  const crest = parts.find(
    ({ name, position: [x, , z] }) =>
      name === 'HF_Cas_Heraldic_Crest_Wall_01' &&
      Math.abs(x - fx) < EPS &&
      Math.abs(z - fz + 1.47) < EPS
  );
  if (crest) {
    const index = exteriorPlacementIndex(map, authoredExteriorPlacement(state, crest));
    if (index < 0)
      throw new Error('The original entrance crest could not be moved to the grand surround');
    map.terrain.placeables.splice(index, 1);
  }
  const post = (key, x, z, height, angle, type) =>
    map.terrain.placeables.push(
      hearthfoldAuthoredPlacement(map, key, point(x, height, z), angle, type)
    );
  post('hearthfold-outdoor-plank-bench', fx + 4.6, fz + 1.02, 0, Math.PI, 'structure');
  post('hearthfold-commerce-table-side-01', fx + 4.6, fz - 0.85, 0, Math.PI, 'structure');
  post('hearthfold-crafts-journal-explorer-01', fx + 4.6, fz - 0.85, 0.644, Math.PI, 'path');

  const sill = point(fx, 0, fz - 1.31);
  return {
    mapId: map.id,
    side: 'south',
    wallFeet: sill.z,
    offsetFeet: Math.floor(sill.x / 5) * 5,
    apertureId,
    heightFeet: 0,
  };
}

export function carveAlderGateArch(state, id, gate, z0, z1) {
  const sill = ALDER_GRATE_FIT.sill;
  const half = [
    [1.7, 3.31],
    [1.6, 3.6],
    [1.2, 4.13],
    [0.8, 4.395],
    [0.4, 4.52],
  ];
  const profile = [
    [-1.7, sill],
    [1.7, sill],
    ...half,
    [0, 4.589],
    ...[...half].reverse().map(([x, y]) => [-x, y]),
  ];
  const vertices = [z0, z1].flatMap((depth) =>
    profile.map(([along, height]) => {
      const [x, z] = posed(gate, along, depth);
      return state.point(x, gate.position[1] + height, z);
    })
  );
  const cap = profile.map((_, index) => index);
  const n = cap.length;
  const bounds = Object.fromEntries(
    [
      ['min', Math.min],
      ['max', Math.max],
    ].map(([name, select]) => [
      name,
      Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, select(...vertices.map((p) => p[axis]))])
      ),
    ])
  );
  state.geometry.carve({
    id,
    bounds,
    ...MASONRY,
    shape: {
      kind: 'polyhedron',
      vertices,
      faces: [
        [...cap].reverse(),
        cap.map((i) => n + i),
        ...cap.map((i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i]),
      ],
    },
  });
}

function addCurtainWalkSupports(state, parts, [minX, minZ, maxX, maxZ]) {
  const sides = [
    { axis: 2, at: minZ, name: 'front' },
    { axis: 0, at: maxX, name: 'east' },
    { axis: 2, at: maxZ, name: 'rear' },
    { axis: 0, at: minX, name: 'west' },
  ];
  for (const { axis, at, name } of sides) {
    const along = 2 - axis;
    const onSide = parts
      .filter(
        ({ name, position }) =>
          name === TOP && position[1] === 4 && Math.abs(position[axis] - at) < EPS
      )
      .sort((a, b) => a.position[along] - b.position[along]);
    const runs = [];
    for (const part of onSide) {
      const current = runs.at(-1);
      if (!current || part.position[along] - current.at(-1).position[along] > 4 + EPS)
        runs.push([part]);
      else current.push(part);
    }
    if (!runs.length) throw new Error(`The Alder ${name} curtain is missing its wall walk`);
    for (const [index, run] of runs.entries()) {
      const first = run[0];
      const last = run.at(-1);
      const position = first.position.map((value, dimension) =>
        dimension === 1 ? 0 : (value + last.position[dimension]) / 2
      );
      const part = { ...first, position };
      const label = `${name}:${index + 1}`;
      horizontalVolume(
        state,
        `${state.map.id}:alder-exterior-solid:walk:${label}`,
        rect(-2 * run.length, -1.2, 2 * run.length, 0).map(([x, z]) => posed(part, x, z)),
        CURTAIN_DECK_METRES - 0.02,
        CURTAIN_DECK_METRES,
        MASONRY
      );
    }
  }
}

export function openTurretShell(state, site) {
  const prefix = `${castleSolidPrefix(state.map.id)}turret:${site.id}`;
  const floor = ALDER_TURRET_DOORWAYS.ward.sill;
  horizontalVolume(state, `${prefix}:sill`, alderTurretCircle(site, 3.2), 0, floor, MASONRY);
  horizontalVolume(
    state,
    `${prefix}:interior`,
    alderTurretCircle(site, ALDER_TURRET_INSIDE_RADIUS),
    floor,
    site.coneBase ?? 7.8,
    MASONRY,
    true
  );
  for (const door of site.doors)
    horizontalVolume(
      state,
      alderTurretDoorCutId(state.map.id, site, door),
      alderTurretDoorFootprint(site, door, 1.42, door.kind === 'gate' ? 3.42 : 3.25),
      door.sill,
      door.head,
      MASONRY,
      true
    );
  if (site.coneBase) return;
  const { hatchHalfFeet, deck } = ALDER_TURRET_ROOF;
  const half = hatchHalfFeet * 0.3;
  const { halfWidth, halfDepth, top } = ALDER_TURRET_ROOF.entrySoffit;
  horizontalVolume(
    state,
    `${prefix}:roof-entry-soffit`,
    rect(site.x - halfWidth, site.z - halfDepth, site.x + halfWidth, site.z + halfDepth),
    7.79,
    top,
    MASONRY,
    true
  );
  horizontalVolume(
    state,
    alderTurretRoofWellId(state.map.id, site),
    rect(site.x - half, site.z - half, site.x + half, site.z + half),
    7.79,
    deck + 0.02,
    MASONRY,
    true
  );
}

export function addTurretBattlement(state, part, prefix) {
  const [x, y, z] = part.position;
  const { deck, clearRadius, hatchHalfFeet } = ALDER_TURRET_ROOF;
  const base = alderTurretCircle({ x, z }, 2.82);
  const walk = alderTurretCircle({ x, z }, clearRadius, 16);
  const well = walk.map(([a, b]) => {
    const dx = a - x,
      dz = b - z;
    const inset = (hatchHalfFeet * 0.3) / Math.max(Math.abs(dx), Math.abs(dz));
    return [x + dx * inset, z + dz * inset];
  });
  horizontalVolume(state, `${prefix}:parapet`, base, y, y + 1.2, MASONRY);
  horizontalVolume(state, `${prefix}:parapet-court`, walk, y, y + 1.21, MASONRY, true);
  // The actual stone paving provides fractional standing points around the square hatch.
  for (const [index, point] of walk.entries()) {
    const next = (index + 1) % walk.length;
    horizontalVolume(
      state,
      `${prefix}:deck:${index}`,
      [well[index], point, walk[next], well[next]],
      y,
      deck + y - 8,
      { ...MASONRY, layerId: 'stairs', materialRole: 'paving' }
    );
  }
  // The eight native merlons are centered on the cardinal and intercardinal axes.
  for (let index = 0; index < 8; index++) {
    const center = (index * Math.PI) / 4;
    const at = (radius, offset) =>
      posed(part, radius * Math.cos(center + offset), radius * Math.sin(center + offset));
    const half = Math.PI / 16;
    horizontalVolume(
      state,
      `${prefix}:merlon:${index}`,
      [at(2.26, -half), at(2.82, -half), at(2.82, 0), at(2.82, half), at(2.26, half)],
      y + 1.2,
      y + 2.33,
      MASONRY
    );
  }
}

function addSourceSlabs(state, source) {
  source.recipe.exteriorArchitecture.forEach(
    ({ geometryIndex, matrixWorld: m, materials }, index) => {
      const { attributes, index: indices } = source.geometryLibrary[geometryIndex];
      const values = attributes.position.array;
      const vertices = [];
      for (let i = 0; i < values.length; i += 3) {
        const [x, y, z] = values.slice(i, i + 3);
        vertices.push([
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ]);
      }
      const low = Math.min(...vertices.map((p) => p[1]));
      const high = Math.max(...vertices.map((p) => p[1]));
      const color = materials[0]?.color;
      if (!Number.isInteger(color) || high - low <= EPS)
        throw new Error('The native Alder yard has an invalid structural slab');
      let written = 0;
      for (let i = 0; i < indices.length; i += 3) {
        const face = indices.slice(i, i + 3).map((vertex) => vertices[vertex]);
        if (!face.every((point) => Math.abs(point[1] - high) < EPS)) continue;
        const points = face.map(([x, , z]) => [x, z]);
        horizontalVolume(state, `${state.map.id}:alder-deck:${index}:${i}`, points, low, high, {
          ...MASONRY,
          materialColor: color,
        });
        written++;
      }
      if (!written) throw new Error('The native Alder yard is missing a horizontal slab cap');
    }
  );
}

export function addMasonry(state, part, original, index, openings) {
  const prefix = `${castleSolidPrefix(state.map.id)}${index}`;
  const [x, y, z] = part.position;
  if (part.name === TOP) {
    const position = state.point(x, y, z);
    const spec = createHearthfoldCityWall({
      id: prefix,
      xFeet: position.x,
      zFeet: position.z,
      baseFeet: position.y - feet(4),
      bays: 1,
      angleRadians: -yawOf(part),
    });
    for (const volume of hearthfoldCityWallVolumes(spec)) {
      if (volume.id.includes('-native-cap-')) continue;
      delete volume.structureId;
      if (volume.id.endsWith('-native-body')) volume.bounds.min.y = position.y;
      state.geometry.addSolid(volume);
    }
    return;
  }
  const { min, max } = original;
  if (part.name === TURRET_ROOF) {
    addTurretBattlement(state, part, prefix);
    return;
  }
  if (part.name === TURRET_BASE || part.name === TURRET_MID) {
    const footprint = Array.from({ length: 16 }, (_, i) =>
      posed(part, 2.68 * Math.cos((i * Math.PI) / 8), 2.68 * Math.sin((i * Math.PI) / 8))
    );
    horizontalVolume(state, prefix, footprint, y, y + Math.min(max[1], 4), MASONRY);
    return;
  }
  if (!/^HF_(?:Cas_(?:Body_|Gate_Passage)|Mod_Wall_)/.test(part.name)) return;
  const lowZ = part.name.startsWith('HF_Cas_Body_') ? Math.max(min[2], -1.2) : min[2];
  const highZ = part.name.startsWith('HF_Cas_Body_') ? Math.min(max[2], 1.2) : max[2];
  const footprint = rect(min[0], lowZ, max[0], highZ).map(([u, v]) => posed(part, u, v));
  horizontalVolume(
    state,
    prefix,
    footprint,
    y + min[1],
    y + (part.name === GATE ? 6.08 : max[1]),
    MASONRY
  );
  if (part.entry) return;
  if (part.name === GATE) {
    const deck = rect(min[0], -1.28, max[0], 1.28).map(([u, v]) => posed(part, u, v));
    horizontalVolume(state, `${prefix}:gate-deck`, deck, y + 6.08, y + GATE_DECK_METRES, MASONRY);
    for (const [side, left, right] of [
      ['west', min[0], -2.4],
      ['east', 2.4, max[0]],
    ])
      horizontalVolume(
        state,
        `${prefix}:gate-deck-rail:${side}`,
        rect(left, min[2], right, max[2]).map(([u, v]) => posed(part, u, v)),
        y + GATE_DECK_METRES,
        y + max[1],
        MASONRY
      );
  }
  for (const [slot, [left, right, bottom, top]] of (APERTURES[part.name] ?? []).entries())
    openings.push({
      id: `${prefix}:opening:${slot}`,
      points: rect(left, lowZ - 0.025, right, highZ + 0.025).map(([u, v]) => posed(part, u, v)),
      bottom: y + bottom,
      top: y + top,
    });
}

function addExteriorEntry(state, part, index, [x, z]) {
  const id = `${state.map.id}:alder-exterior-solid:${index}:opening:0`;
  if (part.entry === 'kitchen') {
    horizontalVolume(
      state,
      id,
      rect(x - 0.49, z - 0.32, x + 0.49, z + 0.32),
      0,
      2.11,
      MASONRY,
      true
    );
    return;
  }
  const { halfWidth, height, arch } = ALDER_POSTERN;
  const back = part.entry === 'intake' ? ALDER_INTAKE_RELIEF.min.z : z - 1.43;
  const front = part.entry === 'intake' ? ALDER_INTAKE_RELIEF.max.z : z + 1.3;
  const profile = [
    [-halfWidth, 0],
    [halfWidth, 0],
    ...arch
      .slice()
      .reverse()
      .map(([span, y]) => [span * halfWidth, y]),
  ];
  state.geometry.carve({
    id,
    bounds: {
      min: state.point(x - halfWidth, 0, back),
      max: state.point(x + halfWidth, height, front),
    },
    shape: windowProfileShape(profile, back, front, (span, y, depth) =>
      state.point(x + span, y, depth)
    ),
  });
}

function addHallFacadeFit(state, part, index) {
  const { map, geometry } = state;
  const [, baseY] = part.position;
  const point = (span, height, depth) => {
    const [x, z] = posed(part, span + (part.hallOffset ?? 0), depth);
    return state.point(x, baseY + height, z);
  };
  const volume = (id, profile, back, front) => {
    const shape = windowProfileShape(profile, back, front, point);
    const bounds = {
      min: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.min(...shape.vertices.map((p) => p[axis]))])
      ),
      max: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.max(...shape.vertices.map((p) => p[axis]))])
      ),
    };
    return { id, bounds, shape };
  };
  if (part.hallRose) {
    const { centerHeight, recessBack, pivot, scale } = ALDER_HALL_ROSE;
    geometry.carve(
      volume(`${map.id}:alder-hall-rose-recess`, alderHallRoseProfile(), recessBack, 1.25)
    );
    const rose = hearthfoldAuthoredPlacement(
      map,
      HEARTHFOLD_CHAPEL_KIT.roseWindow,
      point(0, centerHeight, pivot),
      yawOf(part),
      'path'
    );
    for (const axis of ['x', 'y', 'z']) rose.persistedScale[axis] *= scale;
    map.terrain.placeables.push(rose);
    return;
  }
  const { halfWidth, sill, spring, rise, rim, back, face, smallClearance } = ALDER_HALL_LANCET;
  geometry.addSolid({
    ...volume(
      `${map.id}:alder-hall-surround:${index}`,
      lancetProfile(halfWidth + rim, sill - rim, spring, rise + rim),
      -1.19,
      face
    ),
    ...MASONRY,
    materialColor: 0xa99980,
  });
  geometry.carve(
    volume(
      `${map.id}:alder-exterior-solid:${index}:opening:0`,
      lancetProfile(halfWidth, sill, spring, rise),
      back,
      face + 0.02
    )
  );
  if (part.hallSize === 'small') {
    // The common outer arch stays full-sized; this deep lintel keeps the smaller travel throat physical.
    horizontalVolume(
      state,
      `${map.id}:alder-hall-throat:${index}`,
      rect(part.hallOffset - halfWidth, -0.15, part.hallOffset + halfWidth, 0.09).map(([u, v]) =>
        posed(part, u, v)
      ),
      baseY + sill + smallClearance,
      baseY + spring + rise,
      MASONRY
    );
  }
}

export function nativePlacement(state, part, original, modelKey = original.modelKey) {
  const key =
    modelKey === 'hearthfold-mod-wall-stone' ? 'hearthfold-herbalist-stone-wall' : modelKey;
  const asset = getHearthfoldAsset(key);
  const rotation = yawOf(part);
  if (
    asset?.source !== part.name ||
    asset.unitScale !== 0.5 ||
    !asset.groundPivot ||
    part.nativeTrim ||
    Math.abs(part.quaternion[0]) + Math.abs(part.quaternion[2]) > EPS ||
    ['X', 'Y', 'Z'].some((axis) => (asset[`meshScale${axis}`] ?? 1) !== 1)
  )
    throw new Error(`The castle exterior cannot preserve the native pose of ${part.name}`);
  const [x, z] = posed(part, -(asset.meshOffsetX ?? 0) * 2, -(asset.meshOffsetZ ?? 0) * 2);
  const position = state.point(x, part.position[1] - (asset.meshOffsetY ?? 0) * 2, z);
  const solid = STRUCTURE_PROPS.test(part.name);
  state.map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(
      state.map,
      key,
      position,
      rotation - (asset.meshRotationY ?? 0),
      solid ? 'structure' : 'path'
    )
  );
  if (solid) {
    const [minX, minZ, maxX, maxZ] = planarBounds(
      rect(original.min[0], original.min[2], original.max[0], original.max[2]).map(([u, v]) =>
        posed(part, u, v)
      )
    );
    state.map.terrain.coverBounds.push({
      min: mapFeetToLocalWorld(
        state.map,
        state.point(minX, part.position[1] + original.min[1], minZ)
      ),
      max: mapFeetToLocalWorld(
        state.map,
        state.point(maxX, part.position[1] + original.max[1], maxZ)
      ),
    });
  }
}

export function prepareAlderExteriorLayout(input, context, source) {
  const parts = alderExteriorParts(source);
  const entrances = alderEntrances(source);
  const wardBounds = courtyardBounds(source);
  const turrets = new Map(alderTurretSites(source).map((site) => [`${site.x},${site.z}`, site]));
  const { scene, owner } = blankPilot(
    input,
    context,
    {},
    {
      cols: GRID_CONFIG.MIN_COLS,
      rows: GRID_CONFIG.MIN_ROWS,
      subject: 'Alder exterior',
    }
  );
  const models = new Map(source.models.map((model) => [model.source, model]));
  const { anchor, cols, rows } = exteriorFrame(parts, models);
  if (cols > GRID_CONFIG.MAX_COLS || rows > GRID_CONFIG.MAX_ROWS)
    throw new Error('The native Alder ward exceeds the current board size');
  const map = {
    ...owner,
    name: 'Alder Court - Native Exterior',
    base: 'ground',
    originFeet: mapFeetToCampaign(owner, anchor),
    grid: { ...owner.grid, cols, rows },
    terrain: {
      ...owner.terrain,
      heights: Array.from({ length: rows }, () => Array(cols).fill(0)),
      biome: 'castle',
      structureGenerationEnabled: false,
      placeables: [],
      coverBounds: [],
    },
  };
  const geometry = new TerrainGeometry({
    widthFeet: cols * 5,
    depthFeet: rows * 5,
    getTerrainHeightFeet: () => 0,
  });
  const state = {
    map,
    geometry,
    point: (x, y, z) => ({ x: feet(x) - anchor.x, y: feet(y), z: feet(z) - anchor.z }),
  };
  addSourceSlabs(state, source);
  const openings = [];
  let gateVault = null;
  for (const [index, part] of parts.entries()) {
    if (part.name === PORTCULLIS || part.name === TURRET_FLOOR || part.displacedLeaf) continue;
    const original = models.get(part.name);
    let visual = part;
    let key = original.modelKey;
    if (ROUND_TURRET.test(part.name)) {
      const [x, , z] = part.position;
      const site = turrets.get(`${x},${z}`);
      if (!site) throw new Error('An Alder turret part has no matching interior');
      // Lower doors keep their courtyard-facing pose; the fitted middle storey faces the walks.
      const yaw =
        part.name === TURRET_MID
          ? site.midYaw
          : part.name === TURRET_BASE
            ? site.baseYaw
            : yawOf(part);
      visual = { ...part, quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] };
      if (part.name === TURRET_MID) key = site.midModel;
      if (part.name === TURRET_ROOF) key = ALDER_TURRET_MODELS.roof;
    }
    if (part.name === GATE) {
      key = ALDER_TURRET_MODELS.gateVault;
      gateVault = { part, original, index };
    }
    if (part.hallOffset !== undefined) key = alderHallLancetModel(part.name, part.hallOffset);
    if (part.hallRose) key = ALDER_HALL_ROSE_WALL;
    if (part.intakeRelief) key = part.intakeRelief;
    nativePlacement(state, visual, original, key);
    addMasonry(state, part, original, index, openings);
    if (part.name === GATE) {
      const [x, y, z] = part.position;
      state.map.terrain.placeables.push(
        hearthfoldAuthoredPlacement(
          map,
          ALDER_GATE_LEVER,
          state.point(x + 2.15, y + 1.06, z + 2.04),
          0,
          'path'
        )
      );
    }
  }
  for (const { id, points, bottom, top } of openings)
    horizontalVolume(state, id, points, bottom, top, MASONRY, true);
  for (const [index, part] of parts.entries()) {
    if (part.hallOffset !== undefined || part.hallRose) addHallFacadeFit(state, part, index);
    if (part.entry) addExteriorEntry(state, part, index, entrances.get(part.entry));
  }
  if (!gateVault) throw new Error('The native Alder ward lost its gate vault');
  const { part: gate, original: vault, index: gateIndex } = gateVault;
  const prefix = `${map.id}:alder-exterior-solid:${gateIndex}`;
  carveAlderGateArch(
    state,
    `${prefix}:gate-arch`,
    gate,
    vault.min[2] - 0.025,
    vault.max[2] + 0.025
  );
  carveAlderGateArch(
    state,
    `${prefix}:portcullis-slot`,
    gate,
    ALDER_GRATE_FIT.track - 0.13,
    ALDER_GRATE_FIT.track + 0.13
  );
  addCurtainWalkSupports(state, parts, wardBounds);
  for (const site of turrets.values()) openTurretShell(state, site);
  map.terrain.geometry = geometry.save();
  scene.maps.splice(scene.maps.indexOf(owner), 1, map);
  scene.view.cameras = (scene.view.cameras ?? []).filter(({ mapId }) => mapId !== owner.id);
  return validateScene(scene, context);
}

export function attachAlderWardGate(scene, outside, source) {
  const parts = alderExteriorParts(source);
  const index = parts.findIndex(({ name }) => name === GATE);
  if (index < 0) throw new Error('The Alder ward requires its original gate vault');
  const [x, y, z] = parts[index].position;
  const owner = alderTurretReferenceMap(outside, source);
  scene.connections.push({
    id: `${outside.id}:portcullis`,
    name: 'Main gate portcullis',
    kind: 'door',
    doorProfile: ALDER_GATE,
    open: true,
    locked: false,
    feature: {
      mapId: outside.id,
      volumeIds: [`${outside.id}:alder-exterior-solid:${index}:portcullis-slot`],
    },
    ends: [-1.76, 1.76].map((offset) => ({
      mapId: outside.id,
      positionFeet: campaignToMapFeet(
        outside,
        mapFeetToCampaign(owner, {
          x: feet(x),
          y: feet(y + ALDER_GRATE_FIT.sill),
          z: feet(z + offset),
        })
      ),
    })),
    pathFeet: [],
  });
}

export function attachAlderExterior(scene, exterior, oldSource, roomSource, context) {
  const ownerId = scene.view.mapId;
  const courts = scene.maps.find(({ id }) => id === ownerId);
  const native = exterior.maps.find(({ id }) => id === exterior.view.mapId);
  if (!courts || !native || courts.id !== native.id)
    throw new Error(
      'The native Alder exterior and enlarged rooms need the same blank source location'
    );
  ensureCampaignLocations(scene);
  const outerId = `${ownerId}:alder-exterior`;
  const locationId = `${courts.locationId}:alder-exterior`;
  const outer = JSON.parse(JSON.stringify(native));
  outer.id = outerId;
  outer.locationId = locationId;
  for (const volume of outer.terrain.geometry.volumes)
    volume.id = outerId + volume.id.slice(ownerId.length);
  scene.locations.push({ id: locationId, name: 'Alder Court - Outer ward' });
  scene.maps.push(outer);
  courts.name = 'Alder Court - Interior Courts';

  const entrances = alderEntrances(oldSource);
  const approach = {
    porch: 'arrival',
    kitchen: 'service-yard',
    library: 'records-court',
    intake: 'records-court',
  };
  const parts = alderExteriorParts(oldSource);
  const { anchor } = exteriorFrame(
    parts,
    new Map(oldSource.models.map((model) => [model.source, model]))
  );
  const slot = (number) => Math.floor(number / 5) * 5;
  const wardGround = CampaignWorld.fromScene(exterior, context).getMapGeometry(native.id);
  for (const [index, door] of roomSource.doors.entries()) {
    const opening = entrances.get(door.b);
    if (!opening || approach[door.b] !== door.a) continue;
    const doorId = `${ownerId}:alder-door:${index}`;
    const connection = scene.connections.find(({ id }) => id === doorId);
    const target = connection?.ends.find(({ mapId }) => mapId !== ownerId);
    const inside = target && scene.maps.find(({ id }) => id === target.mapId);
    const aperture = inside?.terrain.geometry.volumes.find(
      ({ id }) => id === connection.feature.volumeIds[0]
    );
    if (!aperture || door.axis !== 'x')
      throw new Error(`The Alder ${door.b} entrance lost its measured interior wall`);
    const [x, z] = opening;
    const artIndex = parts.findIndex(({ entry }) => entry === door.b);
    const apertureId = `${outerId}:alder-exterior-solid:${artIndex}:opening:0`;
    if (!outer.terrain.geometry.volumes.some(({ id }) => id === apertureId))
      throw new Error(`The Alder ${door.b} lost its fitted native opening`);
    const wall = (aperture.bounds.min.z + aperture.bounds.max.z) / 2;
    if (target.positionFeet.z <= wall)
      throw new Error(`The Alder ${door.b} entrance does not face the native approach`);
    const recess =
      door.b === 'intake' ? ALDER_INTAKE_RELIEF.hingeRecess : door.b === 'kitchen' ? 0 : 0.6;
    const outsideEnd = {
      mapId: outerId,
      side: 'south',
      offsetFeet: slot(feet(x) - anchor.x),
      wallFeet: feet(z - recess) - anchor.z,
      apertureId,
    };
    const { approachFeet } = alderMappedDoorView(outer, outsideEnd, false);
    const support = wardGround.findSupport(approachFeet.x, approachFeet.z, {
      belowFeet: approachFeet.y + 0.5,
      clearanceFeet: 5,
    });
    if (!support) throw new Error(`The Alder ${door.b} has no standing approach`);
    scene.logicalPassages ??= [];
    scene.logicalPassages.push({
      version: 2,
      id: doorId,
      kind: 'door',
      open: connection.open,
      locked: connection.locked,
      ends: [
        { ...outsideEnd, heightFeet: support.heightFeet },
        {
          mapId: inside.id,
          side: 'north',
          offsetFeet: slot(target.positionFeet.x),
          wallFeet: wall,
          apertureId: aperture.id,
          heightFeet: target.positionFeet.y,
        },
      ],
    });
    scene.connections = scene.connections.filter(({ id }) => id !== doorId);
  }
  attachAlderWindows(
    scene,
    outer,
    alderExteriorParts(oldSource),
    alderWindowBays(oldSource),
    roomSource,
    ownerId
  );
  attachAlderWardGate(scene, outer, oldSource);
  scene.view.mapId = outerId;
  return validateScene(scene, context);
}

export async function stageAlderExteriorReview(scene, context, gm) {
  const map = scene.maps.find(({ id }) => id === scene.view.mapId);
  const { terrain } = map;
  const scenery = await prepareBiomePlacements(
    gm,
    {
      biomeKey: terrain.biome,
      seed: terrain.seed,
      heights: terrain.heights,
      placements: terrain.placeables,
    },
    {
      modelAssetCache: nativePilotModelCache(gm, map),
      elevationUnit: terrain.worldElevationUnit,
      captureVisibility: true,
    }
  );
  if (scenery.placements.length !== terrain.placeables.length)
    throw new Error('The complete native castle exterior did not stage');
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
  return validateScene(scene, context);
}
