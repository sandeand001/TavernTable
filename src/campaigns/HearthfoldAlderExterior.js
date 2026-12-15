import { getHearthfoldAsset, HEARTHFOLD_CHAPEL_KIT } from '../config/assets/HearthfoldAssets.js';
import {
  ALDER_HALL_LANCET,
  ALDER_HALL_ROSE,
  ALDER_HALL_ROSE_WALL,
  alderHallLancetModel,
  alderHallRoseProfile,
  lancetProfile,
} from '../config/assets/HearthfoldAlderHallAssets.js';
import {
  ALDER_GRATE_FIT,
  ALDER_TURRET_DOORWAYS,
  ALDER_TURRET_MODELS,
  ALDER_TURRET_ROOF,
} from '../config/assets/HearthfoldAlderTurretAssets.js';
import { GRID_CONFIG } from '../config/GameConstants.js';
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
import { blankPilot, nativePilotModelCache } from './HearthfoldCottagePilot.js';
import {
  alderWindowBays,
  attachAlderWindows,
  windowProfileShape,
} from './HearthfoldAlderWindows.js';
import { ALDER_GATE, ALDER_GATE_LEVER } from './HearthfoldAlderFittings.js';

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
const ENTRANCE_GUARD = 'HF_Cas_Statue_Knight_01';
const TURRET_BASE = 'HF_Cas_Tower_Round_Base_01';
const TURRET_MID = 'HF_Cas_Tower_Round_Mid_01';
const TURRET_ROOF = 'HF_Cas_Tower_Round_Top_Battlement_01';
const TURRET_FLOOR = 'HF_Cas_Tower_Floor_Round_01';
const ROUND_TURRET = /^HF_Cas_Tower_Round_(?:Base|Mid|Top_Battlement)_01$/;
const MASONRY = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x9b8c76 };
const GATE_DECK_METRES = ALDER_GRATE_FIT.roof;
const CURTAIN_DECK_METRES = ALDER_TURRET_DOORWAYS.wall.sill;
export const ALDER_TURRET_INSIDE_RADIUS = 1.9;
const STRUCTURE_PROPS = /_(?:Fountain|Planter|Pillar|Statue)_/;
const APERTURES = {
  [POSTERN]: [
    [-0.88, 0.88, 0, 2.4],
    [-0.56, 0.56, 2.4, 2.8],
  ],
  [WINDOW]: [
    [-0.44, 0.44, 1.5, 2.41],
    [-0.3, 0.3, 2.41, 2.65],
  ],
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
  return `${mapId}:alder-exterior-solid:turret:${site.id}:${door.id}`;
}

export function alderTurretRoofWellId(mapId, site) {
  return `${mapId}:alder-exterior-solid:turret:${site.id}:roof-well`;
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

export function alderExteriorParts(source) {
  if (source?.id !== 'court' || source.version !== 1)
    throw new Error('The Alder exterior requires its pinned native source');
  const { exteriorFootprints } = source.design;
  const intake = exteriorFootprints.find(({ id }) => id === 'alder-library-intake');
  if (!intake) throw new Error('The native Alder intake facade is missing');
  const [ix0, iz, ix1] = planarBounds(intake.points);
  const porch = exteriorFootprints.find(({ id }) => id === 'court-front-door');
  if (!porch?.entrances.length)
    throw new Error('The Alder guard statues need the native porch approach');
  const [left, near, right, far] = planarBounds(porch.points);
  const [[entryX, entryZ]] = porch.entrances;
  // The knight's visor and sword face +Z in the source model.
  const guardYaw = Math.atan2(entryX - (left + right) / 2, entryZ - (near + far) / 2);
  const guardRotation = [0, Math.sin(guardYaw / 2), 0, Math.cos(guardYaw / 2)];
  const bays = alderWindowBays(source);
  let intakeDoors = 0;
  let casements = 0;
  const parts = source.recipe.exterior.map((part) => {
    if (part.name === ENTRANCE_GUARD) return { ...part, quaternion: guardRotation };
    const [x, y, z] = part.position;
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
    if (part.name === BODY && x === (ix0 + ix1) / 2 && y === 0 && z === iz) {
      intakeDoors++;
      return { ...part, name: POSTERN };
    }
    if (part.name === WINDOW) return { ...part, name: BODY };
    if (part.name === 'HF_Mod_Wall_Stone_Window_2m_01')
      return { ...part, name: 'HF_Mod_Wall_Stone_2m_01' };
    return part;
  });
  if (
    intakeDoors !== 1 ||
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

function carveAlderGateArch(state, id, gate, z0, z1) {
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

function openTurretShell(state, site) {
  const prefix = `${state.map.id}:alder-exterior-solid:turret:${site.id}`;
  const floor = ALDER_TURRET_DOORWAYS.ward.sill;
  horizontalVolume(state, `${prefix}:sill`, alderTurretCircle(site, 3.2), 0, floor, MASONRY);
  horizontalVolume(
    state,
    `${prefix}:interior`,
    alderTurretCircle(site, ALDER_TURRET_INSIDE_RADIUS),
    floor,
    7.8,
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

function addTurretBattlement(state, part, prefix) {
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
      deck,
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

function addMasonry(state, part, original, index, openings) {
  const prefix = `${state.map.id}:alder-exterior-solid:${index}`;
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

function nativePlacement(state, part, original, modelKey = original.modelKey) {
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
    throw new Error(`The Alder exterior cannot preserve the native pose of ${part.name}`);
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
    if (part.name === PORTCULLIS || part.name === TURRET_FLOOR) continue;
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
  for (const [index, part] of parts.entries())
    if (part.hallOffset !== undefined || part.hallRose) addHallFacadeFit(state, part, index);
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

  const sourceRooms = oldSource.design.exteriorFootprints;
  const openingOf = (id) => {
    const opening = sourceRooms.find((room) => room.id === id)?.entrances[0];
    if (!opening) throw new Error(`The approved exterior has no ${id} opening`);
    return opening;
  };
  const [ix0, iz, ix1] = planarBounds(
    sourceRooms.find(({ id }) => id === 'alder-library-intake').points
  );
  const entrances = new Map([
    ['arrival:porch', openingOf('court-front-door')],
    ['service-yard:kitchen', openingOf('kitchen-service-door')],
    ['records-court:library', openingOf('round-library')],
    ['records-court:intake', [(ix0 + ix1) / 2, iz]],
  ]);
  const { anchor } = exteriorFrame(
    alderExteriorParts(oldSource),
    new Map(oldSource.models.map((model) => [model.source, model]))
  );
  const slot = (number) => Math.floor(number / 5) * 5;
  for (const [index, door] of roomSource.doors.entries()) {
    const opening = entrances.get(`${door.a}:${door.b}`);
    if (!opening) continue;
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
    const wall = (aperture.bounds.min.z + aperture.bounds.max.z) / 2;
    if (target.positionFeet.z <= wall)
      throw new Error(`The Alder ${door.b} entrance does not face the native approach`);
    scene.logicalPassages ??= [];
    scene.logicalPassages.push({
      version: 2,
      id: doorId,
      kind: 'door',
      open: connection.open,
      locked: connection.locked,
      ends: [
        {
          mapId: outerId,
          side: 'south',
          offsetFeet: slot(feet(x) - anchor.x),
          wallFeet: feet(z) - anchor.z,
        },
        {
          mapId: inside.id,
          side: 'north',
          offsetFeet: slot(target.positionFeet.x),
          wallFeet: wall,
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
    throw new Error('The complete native Alder exterior did not stage');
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
