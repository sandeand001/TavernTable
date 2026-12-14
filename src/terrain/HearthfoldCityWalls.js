import {
  HEARTHFOLD_CITY_WALL_KIT,
  HEARTHFOLD_DEFENCE_SOURCE_MODELS,
} from '../config/assets/HearthfoldDefenceAssets.js';
import { getConstructionAppearance } from '../config/biome/ConstructionPalettes.js';
import { volumeCell } from './TerrainVolumeShape.js';
import { cellIntersectsSolid, sweptBodyCell } from './ConvexGeometry.js';

const EPS = 1e-5;
const feet = (metres) => metres / 0.3;
export const HEARTHFOLD_WALL_BAY_FEET = feet(4);
export const HEARTHFOLD_WALL_HEIGHT_FEET = feet(4);
export const HEARTHFOLD_WALL_WIDTH_FEET = feet(2.4);
const HALF_WIDTH = HEARTHFOLD_WALL_WIDTH_FEET / 2;
const DECK_RISE = feet(0.2);
const STAIR_LENGTH = feet(8);

export function isHearthfoldCityWall(spec) {
  return spec?.kind === 'wall' && spec.appearance?.kit === HEARTHFOLD_CITY_WALL_KIT;
}

export function createHearthfoldCityWall({
  id,
  xFeet,
  zFeet,
  bays = 4,
  angleRadians = 0,
  baseFeet = 0,
  wallStairs = false,
  wallStairOffsetFeet = 0,
}) {
  if (!Number.isInteger(bays) || bays < 1 || bays > 75)
    throw new Error('Choose one to seventy-five full native wall bays');
  return {
    id,
    kind: 'wall',
    name: 'Hearthfold City Wall',
    source: 'manual',
    xFeet,
    zFeet,
    baseFeet,
    angleRadians,
    lengthFeet: bays * HEARTHFOLD_WALL_BAY_FEET,
    widthFeet: HEARTHFOLD_WALL_WIDTH_FEET,
    heightFeet: HEARTHFOLD_WALL_HEIGHT_FEET,
    style: 'battlement',
    wallStairs,
    wallStairLayout: 'straight',
    wallStairDirection: 'forward',
    wallStairSide: 'near',
    wallStairOffsetFeet,
    wallStairExit: 'walkway',
    appearance: { ...getConstructionAppearance('town'), kit: HEARTHFOLD_CITY_WALL_KIT },
  };
}

export function validateHearthfoldCityWall(spec) {
  if (!isHearthfoldCityWall(spec)) return;
  const bays = spec.lengthFeet / HEARTHFOLD_WALL_BAY_FEET;
  if (
    Math.abs(bays - Math.round(bays)) > EPS ||
    Math.abs(spec.heightFeet - HEARTHFOLD_WALL_HEIGHT_FEET) > EPS ||
    Math.abs(spec.widthFeet - HEARTHFOLD_WALL_WIDTH_FEET) > EPS ||
    spec.style !== 'battlement' ||
    spec.opening ||
    spec.ruined
  )
    throw new Error(
      'Native city walls use full four-metre bays, their original width and four-metre body height'
    );
  if (
    spec.wallStairs &&
    ((spec.wallStairDirection ?? 'forward') !== 'forward' ||
      (spec.wallStairSide ?? 'near') !== 'near' ||
      !['auto', 'straight'].includes(spec.wallStairLayout ?? 'straight') ||
      (spec.wallStairExit ?? 'walkway') !== 'walkway')
  )
    throw new Error('The native city-wall stair is one straight courtyard-side flight');
}

const worldPoint = (spec, x, z) => ({
  x: spec.xFeet + x * Math.cos(spec.angleRadians) - z * Math.sin(spec.angleRadians),
  z: spec.zFeet + x * Math.sin(spec.angleRadians) + z * Math.cos(spec.angleRadians),
});
const endpoint = (spec, end) => worldPoint(spec, ((end ? 1 : -1) * spec.lengthFeet) / 2, 0);

export function extendHearthfoldCityWall(
  parent,
  { id, bays = 4, turnRadians = 0, end = 'end' } = {}
) {
  if (
    !isHearthfoldCityWall(parent) ||
    !['start', 'end'].includes(end) ||
    !Number.isFinite(turnRadians)
  )
    throw new Error('Choose a native wall endpoint and a finite turn angle');
  const at = endpoint(parent, end === 'end' ? 1 : 0),
    angleRadians = parent.angleRadians + turnRadians;
  const sign = end === 'end' ? 1 : -1,
    half = (bays * HEARTHFOLD_WALL_BAY_FEET) / 2;
  return createHearthfoldCityWall({
    id,
    bays,
    angleRadians,
    baseFeet: parent.baseFeet,
    xFeet: at.x + sign * half * Math.cos(angleRadians),
    zFeet: at.z + sign * half * Math.sin(angleRadians),
  });
}

export function snapHearthfoldCityWall(structures, proposed, { targetId = null } = {}) {
  if (!isHearthfoldCityWall(proposed)) throw new Error('Choose a native wall to connect');
  const targets = structures.filter(
    (spec) => isHearthfoldCityWall(spec) && spec.id !== proposed.id
  );
  if (targetId !== null && !targets.some((spec) => spec.id === targetId))
    throw new Error('Choose another native wall as the connection target');
  const layouts = hearthfoldWallRunLayouts(targets),
    candidates = [];
  for (const target of targets) {
    if (targetId !== null && target.id !== targetId) continue;
    for (const fixedEnd of [0, 1]) {
      if (!layouts.get(target.id)[fixedEnd ? 'exposedEnd' : 'exposedStart']) continue;
      const fixed = endpoint(target, fixedEnd);
      for (const movingEnd of [0, 1]) {
        const moving = endpoint(proposed, movingEnd),
          distance = Math.hypot(fixed.x - moving.x, fixed.z - moving.z);
        if (distance <= 10)
          candidates.push({ target, fixedEnd, movingEnd, fixed, moving, distance });
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.target.id.localeCompare(b.target.id));
  const snap = candidates[0];
  if (!snap) throw new Error('No exposed native wall endpoint is within snapping range');
  const angle = proposed.angleRadians + (snap.fixedEnd === snap.movingEnd ? Math.PI : 0);
  const structure = {
    ...proposed,
    xFeet: proposed.xFeet + snap.fixed.x - snap.moving.x,
    zFeet: proposed.zFeet + snap.fixed.z - snap.moving.z,
    angleRadians: Math.atan2(Math.sin(angle), Math.cos(angle)),
    source: 'manual',
  };
  hearthfoldWallRunLayouts([...targets, structure]);
  return { structure, targetId: snap.target.id, wallRun: true };
}

const xAt = (plane, z) => (plane.distance - plane.normal.z * z) / plane.normal.x;
const band = (layout, lowZ, highZ) => [
  { x: xAt(layout.start, lowZ), z: lowZ },
  { x: xAt(layout.end, lowZ), z: lowZ },
  { x: xAt(layout.end, highZ), z: highZ },
  { x: xAt(layout.start, highZ), z: highZ },
];
const footprintBounds = (points, bottom, top) => ({
  min: {
    x: Math.min(...points.map((p) => p.x)),
    y: bottom,
    z: Math.min(...points.map((p) => p.z)),
  },
  max: { x: Math.max(...points.map((p) => p.x)), y: top, z: Math.max(...points.map((p) => p.z)) },
});

export function hearthfoldWallRunLayouts(structures) {
  const walls = structures.filter(isHearthfoldCityWall);
  const layouts = new Map(
    walls.map((spec) => {
      validateHearthfoldCityWall(spec);
      return [
        spec.id,
        {
          start: { normal: { x: -1, z: 0 }, distance: spec.lengthFeet / 2 },
          end: { normal: { x: 1, z: 0 }, distance: spec.lengthFeet / 2 },
          exposedStart: true,
          exposedEnd: true,
          neighbors: new Set(),
        },
      ];
    })
  );
  const connected = new Set();
  for (let first = 0; first < walls.length; first++)
    for (let second = first + 1; second < walls.length; second++) {
      const a = walls[first],
        b = walls[second];
      for (const endA of [0, 1])
        for (const endB of [0, 1]) {
          const pa = endpoint(a, endA),
            pb = endpoint(b, endB);
          if (Math.hypot(pa.x - pb.x, pa.z - pb.z) > EPS) continue;
          if (Math.abs(a.baseFeet - b.baseFeet) > EPS)
            throw new Error('Joined native walls require matching deck elevations');
          if (endA === endB)
            throw new Error('Flip the incoming wall so its courtyard walk faces the connected run');
          for (const [spec, end] of [
            [a, endA],
            [b, endB],
          ]) {
            const key = `${spec.id}:${end}`;
            if (connected.has(key))
              throw new Error('A branched wall needs an explicitly designed junction');
            connected.add(key);
          }
          const outA = {
            x: (endA ? 1 : -1) * Math.cos(a.angleRadians),
            z: (endA ? 1 : -1) * Math.sin(a.angleRadians),
          };
          const outB = {
            x: (endB ? 1 : -1) * Math.cos(b.angleRadians),
            z: (endB ? 1 : -1) * Math.sin(b.angleRadians),
          };
          const length = Math.hypot(outA.x - outB.x, outA.z - outB.z);
          if (length < 0.05) throw new Error('This wall turn reverses into itself');
          for (const [spec, end, sign, other] of [
            [a, endA, 1, b],
            [b, endB, -1, a],
          ]) {
            const nx = (sign * (outA.x - outB.x)) / length;
            const nz = (sign * (outA.z - outB.z)) / length;
            const normal = {
              x: nx * Math.cos(spec.angleRadians) + nz * Math.sin(spec.angleRadians),
              z: -nx * Math.sin(spec.angleRadians) + nz * Math.cos(spec.angleRadians),
            };
            const layout = layouts.get(spec.id),
              side = end ? 'end' : 'start';
            layout[side] = { normal, distance: (normal.x * (end ? 1 : -1) * spec.lengthFeet) / 2 };
            layout[end ? 'exposedEnd' : 'exposedStart'] = false;
            layout.neighbors.add(other.id);
          }
        }
    }
  const cells = new Map();
  for (const spec of walls) {
    const layout = layouts.get(spec.id);
    const points = band(layout, -HALF_WIDTH, HALF_WIDTH);
    if (points[1].x - points[0].x < 0.5 || points[2].x - points[3].x < 0.5)
      throw new Error('The wall is too short for both angled joints and a continuous walk');
    const world = points.map((p) => worldPoint(spec, p.x, p.z));
    cells.set(
      spec.id,
      volumeCell({
        bounds: footprintBounds(world, spec.baseFeet, spec.baseFeet + spec.heightFeet),
        shape: { kind: 'prism', points: world },
      })
    );
  }
  for (let first = 0; first < walls.length; first++)
    for (let second = first + 1; second < walls.length; second++) {
      const a = walls[first],
        b = walls[second];
      if (layouts.get(a.id).neighbors.has(b.id)) continue;
      const other = cells.get(b.id);
      if (cellIntersectsSolid(cells.get(a.id), { ...other.bounds, planes: other.planes }))
        throw new Error('These native wall runs intersect without a valid endpoint junction');
    }
  return layouts;
}

function clipFootprint(points, planes) {
  let polygon = points;
  for (const plane of planes) {
    const next = [];
    for (let index = 0; index < polygon.length; index++) {
      const a = polygon[index],
        b = polygon[(index + 1) % polygon.length];
      const da = a.x * plane.normal.x + a.z * plane.normal.z - plane.distance;
      const db = b.x * plane.normal.x + b.z * plane.normal.z - plane.distance;
      if (da <= EPS) next.push(a);
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
        const t = da / (da - db);
        next.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
    }
    polygon = next.filter((p, index, list) => {
      const previous = list[(index + list.length - 1) % list.length];
      return Math.hypot(p.x - previous.x, p.z - previous.z) > EPS;
    });
    if (polygon.length < 3) return [];
  }
  return polygon;
}

export function hearthfoldCityWallNavigationPoints(spec, structures, preparedLayouts = null) {
  if (!isHearthfoldCityWall(spec)) return [];
  const layout = (preparedLayouts ?? hearthfoldWallRunLayouts(structures)).get(spec.id);
  const z = feet(-0.45);
  const start = xAt(layout.start, z) + (layout.exposedStart ? 2 : 0);
  const end = xAt(layout.end, z) - (layout.exposedEnd ? 2 : 0);
  const count = Math.max(1, Math.ceil((end - start) / 5));
  return Array.from({ length: count + 1 }, (_, index) => ({
    ...worldPoint(spec, start + ((end - start) * index) / count, z),
    y: spec.baseFeet + spec.heightFeet + DECK_RISE,
    clearance: true,
    distanceCost: true,
  }));
}

export function hearthfoldNativeWallStairLayout(spec) {
  const offset = spec.wallStairOffsetFeet ?? 0;
  const start = -spec.lengthFeet / 2 + offset;
  const sourceX = start + feet(2);
  const sourceZ = feet(0.12);
  const steps = [],
    path = [];
  for (let index = 0; index < 16; index++) {
    const top = feet(index === 15 ? 4.214 : 0.45 + index * 0.25);
    const x = start + feet(index * 0.5);
    steps.push({
      id: `native-stair-${index}`,
      bounds: {
        min: { x, y: 0, z: feet(-2.8) + sourceZ },
        max: { x: x + feet(0.5), y: top, z: feet(-1.31) + sourceZ },
      },
    });
    path.push({ x: x + feet(0.25), y: top, z: feet(-2.05) + sourceZ });
  }
  const exit = { x: path.at(-1).x, y: spec.heightFeet + DECK_RISE, z: feet(-0.45) };
  path.push(exit);
  return {
    mode: 'straight',
    lengthFeet: STAIR_LENGTH,
    widthFeet: feet(1.7),
    steps,
    path,
    entry: { x: start - feet(0.25), y: 0, z: path[0].z },
    exit,
    center: { x: start + STAIR_LENGTH / 2, y: 2, z: path[0].z },
    access: {
      min: { x: exit.x - 0.5, y: exit.y, z: -HALF_WIDTH },
      max: { x: exit.x + 0.5, y: exit.y + 5, z: 0 },
    },
    model: {
      modelKey: HEARTHFOLD_DEFENCE_SOURCE_MODELS.HF_Cas_Stairs_WallWalk_L_01,
      positionFeet: { x: sourceX, y: 0, z: sourceZ },
      angleRadians: 0,
      layer: 'ground',
    },
  };
}

export function hearthfoldCityWallVolumes(
  spec,
  structures = [spec],
  layouts = hearthfoldWallRunLayouts(structures)
) {
  const layout = layouts.get(spec.id);
  const volumes = [];
  const add = (name, points, bottom, top) => {
    if (points.length < 3) return;
    const world = points.map((p) => worldPoint(spec, p.x, p.z));
    volumes.push({
      id: `${spec.id}-${name}`,
      layerId: 'castle',
      operation: 'add',
      structureId: spec.id,
      source: spec.source,
      materialRole: 'masonry',
      materialColor: spec.appearance.wallColor,
      materialStyle: spec.appearance.wallMaterial,
      bounds: footprintBounds(world, spec.baseFeet + bottom, spec.baseFeet + top),
      shape: { kind: 'prism', points: world },
    });
  };
  add('native-body', band(layout, -HALF_WIDTH, HALF_WIDTH), 0, spec.heightFeet + DECK_RISE);
  add(
    'native-parapet',
    band(layout, feet(0.735), HALF_WIDTH),
    spec.heightFeet + DECK_RISE,
    spec.heightFeet + feet(1.2)
  );
  const minimum = Math.min(...band(layout, -feet(1.4), feet(1.4)).map((p) => p.x));
  const maximum = Math.max(...band(layout, -feet(1.4), feet(1.4)).map((p) => p.x));
  const count = Math.round(spec.lengthFeet / HEARTHFOLD_WALL_BAY_FEET);
  const low = Math.floor((minimum + spec.lengthFeet / 2) / HEARTHFOLD_WALL_BAY_FEET);
  const high = Math.ceil((maximum + spec.lengthFeet / 2) / HEARTHFOLD_WALL_BAY_FEET);
  for (let bay = low; bay < high; bay++)
    for (const shift of [-1, 1]) {
      const center = -spec.lengthFeet / 2 + (bay + 0.5) * HEARTHFOLD_WALL_BAY_FEET + feet(shift);
      const x0 = center - feet(0.4),
        x1 = center + feet(0.4);
      add(
        `native-merlon-${bay + count}-${shift + 1}`,
        clipFootprint(
          [
            { x: x0, z: feet(0.735) },
            { x: x1, z: feet(0.735) },
            { x: x1, z: HALF_WIDTH },
            { x: x0, z: HALF_WIDTH },
          ],
          [layout.start, layout.end]
        ),
        spec.heightFeet + feet(1.2),
        spec.heightFeet + feet(2.2)
      );
    }
  for (const [side, exposed] of [
    ['start', layout.exposedStart],
    ['end', layout.exposedEnd],
  ]) {
    if (!exposed) continue;
    const end = side === 'end',
      x0 = end ? spec.lengthFeet / 2 - 1 : -spec.lengthFeet / 2;
    add(
      `native-cap-${side}`,
      [
        { x: x0, z: -HALF_WIDTH },
        { x: x0 + 1, z: -HALF_WIDTH },
        { x: x0 + 1, z: HALF_WIDTH },
        { x: x0, z: HALF_WIDTH },
      ],
      spec.heightFeet + DECK_RISE,
      spec.heightFeet + feet(1.2)
    );
  }
  if (spec.wallStairs) {
    const stair = hearthfoldNativeWallStairLayout(spec);
    for (const step of stair.steps) {
      const { min, max } = step.bounds;
      add(
        step.id,
        [
          { x: min.x, z: min.z },
          { x: max.x, z: min.z },
          { x: max.x, z: max.z },
          { x: min.x, z: max.z },
        ],
        min.y,
        max.y
      );
    }
  }
  return volumes;
}

export function hearthfoldCityWallParts(
  spec,
  structures = [spec],
  layouts = hearthfoldWallRunLayouts(structures)
) {
  const layout = layouts.get(spec.id);
  const edge = band(layout, -feet(1.4), feet(1.4));
  const minimum = Math.min(...edge.map((p) => p.x)),
    maximum = Math.max(...edge.map((p) => p.x));
  const low = Math.floor((minimum + spec.lengthFeet / 2) / HEARTHFOLD_WALL_BAY_FEET);
  const high = Math.ceil((maximum + spec.lengthFeet / 2) / HEARTHFOLD_WALL_BAY_FEET);
  const parts = [];
  for (let index = low; index < high; index++) {
    const x = -spec.lengthFeet / 2 + (index + 0.5) * HEARTHFOLD_WALL_BAY_FEET;
    for (const [source, y] of [
      ['HF_Cas_Body_Straight_01', 0],
      ['HF_Cas_Top_Straight_01', spec.heightFeet],
    ])
      parts.push({
        modelKey: HEARTHFOLD_DEFENCE_SOURCE_MODELS[source],
        positionFeet: { x, y, z: 0 },
        angleRadians: 0,
        layer: 'ground',
        clipPlanes: [layout.start, layout.end],
      });
  }
  if (spec.wallStairs) parts.push(hearthfoldNativeWallStairLayout(spec).model);
  return parts;
}

export function rebuildHearthfoldCityWalls(snapshot) {
  const walls = (snapshot.structures ?? []).filter(isHearthfoldCityWall);
  if (!walls.length) return snapshot;
  const ids = new Set(walls.map((spec) => spec.id));
  const layouts = hearthfoldWallRunLayouts(walls);
  const volumes = snapshot.volumes.filter((volume) => !ids.has(volume.structureId));
  for (const spec of walls) volumes.push(...hearthfoldCityWallVolumes(spec, walls, layouts));
  const cells = volumes
    .filter((volume) => ids.has(volume.structureId))
    .map((volume) => ({
      owner: volume.structureId,
      cell: volumeCell(volume),
    }));
  for (const spec of walls.filter((wall) => wall.wallStairs)) {
    const stair = hearthfoldNativeWallStairLayout(spec);
    const points = [stair.entry, ...stair.path].map((point) => ({
      ...worldPoint(spec, point.x, point.z),
      y: spec.baseFeet + point.y,
    }));
    for (let index = 1; index < points.length; index++) {
      const bottom = Math.max(points[index - 1].y, points[index].y);
      const body = sweptBodyCell(
        points[index - 1],
        points[index],
        0.5,
        bottom + EPS,
        bottom + 5 - EPS
      );
      if (
        cells.some(
          ({ owner, cell }) =>
            owner !== spec.id && cellIntersectsSolid(body, { ...cell.bounds, planes: cell.planes })
        )
      )
        throw new Error(
          'Another wall blocks the native stair or landing; move the stair offset or change the turn'
        );
    }
  }
  return { ...snapshot, version: Math.max(3, snapshot.version), volumes };
}
