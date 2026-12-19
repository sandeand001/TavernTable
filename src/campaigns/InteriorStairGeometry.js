import { buildingStairs } from '../terrain/BuildingModel.js';
import {
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_TOWNHOUSE_VERSION,
} from '../config/assets/HearthfoldAssets.js';
import { FEET_PER_GRID_SQUARE } from '../config/TokenMovementConfig.js';
import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import { interiorAreaContains, interiorWallCell } from './InteriorAreaShape.js';

const EPS = 1e-6;
export const INTERIOR_STAIR_RELIEF_DEPTH_FEET = 2.5;
export const MAX_STAIR_RELIEF_COORDINATES = 60000;

export function stairPointToUpper(flight, point) {
  const lower = flight.lowerPath.at(-1),
    upper = flight.upperPath.at(-1);
  const { cosine = 1, sine = 0 } = flight.upperRotation ?? {};
  const x = point.x - lower.x,
    z = point.z - lower.z;
  return { ...point, x: upper.x + x * cosine - z * sine, z: upper.z + x * sine + z * cosine };
}

export function stairPointToLower(flight, point) {
  const lower = flight.lowerPath.at(-1),
    upper = flight.upperPath.at(-1);
  const { cosine = 1, sine = 0 } = flight.upperRotation ?? {};
  const x = point.x - upper.x,
    z = point.z - upper.z;
  return { ...point, x: lower.x + x * cosine + z * sine, z: lower.z - x * sine + z * cosine };
}

export function stairBoundsToUpper(flight, bounds) {
  const corners = [bounds.min.x, bounds.max.x].flatMap((x) =>
    [bounds.min.z, bounds.max.z].map((z) => stairPointToUpper(flight, { x, z }))
  );
  return {
    min: {
      x: Math.min(...corners.map((p) => p.x)),
      y: bounds.min.y,
      z: Math.min(...corners.map((p) => p.z)),
    },
    max: {
      x: Math.max(...corners.map((p) => p.x)),
      y: bounds.max.y,
      z: Math.max(...corners.map((p) => p.z)),
    },
  };
}

export function isWithinStairFlight(point, lower, upper) {
  if (![point?.x, point?.z, lower?.x, lower?.z, upper?.x, upper?.z].every(Number.isFinite))
    return false;
  const dx = upper.x - lower.x;
  const dz = upper.z - lower.z;
  const length = Math.hypot(dx, dz);
  if (length < EPS) return false;
  const along = ((point.x - lower.x) * dx + (point.z - lower.z) * dz) / length;
  const across = Math.abs((point.x - lower.x) * dz - (point.z - lower.z) * dx) / length;
  return (
    along >= -EPS &&
    along <= length + FEET_PER_GRID_SQUARE / 2 + EPS &&
    across <= FEET_PER_GRID_SQUARE / 2 + EPS
  );
}

export function hasHearthfoldStraightStair(map, lower, upper) {
  return (
    map?.terrain?.placeables?.some(
      ({ type, modelKey, gridX, gridY, gridOffsetX = 0, gridOffsetY = 0 }) =>
        type === 'path' &&
        modelKey === HEARTHFOLD_TOWNHOUSE_KIT.stairs &&
        isWithinStairFlight(
          {
            x: (gridX + 0.5 + gridOffsetX) * FEET_PER_GRID_SQUARE,
            z: (gridY + 0.5 + gridOffsetY) * FEET_PER_GRID_SQUARE,
          },
          lower,
          upper
        )
    ) === true
  );
}

function rotate(point, turns) {
  const { x, z } = point;
  return [
    { x, z },
    { x: -z, z: x },
    { x: -x, z: -z },
    { x: z, z: -x },
  ][turns];
}

function transformPoint(point, origin, anchor, turns) {
  const rotated = rotate({ x: point.x - anchor.x, z: point.z - anchor.z }, turns);
  return { x: origin.x + rotated.x, y: point.y, z: origin.z + rotated.z };
}

function transformBounds(bounds, origin, anchor, turns) {
  const corners = [bounds.min.x, bounds.max.x].flatMap((x) =>
    [bounds.min.z, bounds.max.z].map((z) => transformPoint({ x, y: 0, z }, origin, anchor, turns))
  );
  return {
    min: {
      x: Math.min(...corners.map((point) => point.x)),
      y: bounds.min.y,
      z: Math.min(...corners.map((point) => point.z)),
    },
    max: {
      x: Math.max(...corners.map((point) => point.x)),
      y: bounds.max.y,
      z: Math.max(...corners.map((point) => point.z)),
    },
  };
}

function transformPart(part, origin, anchor, turns) {
  const point = (entry) => transformPoint(entry, origin, anchor, turns);
  return {
    id: part.id,
    bounds: transformBounds(part.bounds, origin, anchor, turns),
    ...(part.shape?.kind === 'polyhedron'
      ? { shape: { ...part.shape, vertices: part.shape.vertices.map(point) } }
      : part.shape?.kind === 'prism'
        ? {
            shape: {
              ...part.shape,
              points: part.shape.points.map((entry) => {
                const transformed = point({ ...entry, y: 0 });
                return { x: transformed.x, z: transformed.z };
              }),
            },
          }
        : part.shape
          ? { shape: { ...part.shape } }
          : {}),
  };
}

function inside(area, bounds) {
  if (!(
    bounds.min.x >= 1 - EPS &&
    bounds.min.z >= 1 - EPS &&
    bounds.max.x <= area.widthFeet - 1 + EPS &&
    bounds.max.z <= area.depthFeet - 1 + EPS
  ))
    return false;
  if (!area.shape) return true;
  const samples = (min, max) => {
    const result = [min, max];
    for (let point = min + 2.5; point < max; point += 2.5) result.push(point);
    return result;
  };
  return samples(bounds.min.x, bounds.max.x).every((x) =>
    samples(bounds.min.z, bounds.max.z).every((z) => insideShape(area, x, z))
  );
}

function insideShape(area, x, z) {
  return (
    !area.shape ||
    [-1, 1].every((dx) => [-1, 1].every((dz) => interiorAreaContains(area, x + dx, z + dz)))
  );
}

function overlaps(a, b) {
  return (
    a.min.x < b.max.x - EPS &&
    a.max.x > b.min.x + EPS &&
    a.min.z < b.max.z - EPS &&
    a.max.z > b.min.z + EPS
  );
}

function reservedConnections(plan, area, exceptId) {
  return plan.connections.flatMap((connection) => {
    if (connection.id === exceptId) return [];
    return connection.ends
      .filter((end) => end.areaId === area.id)
      .map((end) => {
        if (!end.side)
          return {
            min: { x: end.xFeet, z: end.zFeet },
            max: { x: end.xFeet + 5, z: end.zFeet + 5 },
          };
        const cell = interiorWallCell(area, end);
        return {
          min: { x: cell.x * 5, z: cell.z * 5 },
          max: { x: (cell.x + 1) * 5, z: (cell.z + 1) * 5 },
        };
      });
  });
}

function rampTemplate(rise) {
  const run = rise * 2;
  const vertices = [
    { x: 0, y: -0.5, z: 0 },
    { x: run, y: rise - 0.5, z: 0 },
    { x: run, y: rise - 0.5, z: 5 },
    { x: 0, y: -0.5, z: 5 },
    { x: 0, y: 0, z: 0 },
    { x: run, y: rise, z: 0 },
    { x: run, y: rise, z: 5 },
    { x: 0, y: 0, z: 5 },
  ];
  const segments = Math.ceil(rise / 1.25);
  return {
    entry: { x: -2.5, y: 0, z: 2.5 },
    exit: { x: run + 2.5, y: 0, z: 2.5 },
    hole: {
      min: { x: Math.max(0, run - 10), y: -1000, z: 0 },
      max: { x: run, y: 1000, z: 5 },
    },
    path: Array.from({ length: segments + 1 }, (_, index) => {
      const x = Math.max(0.01, Math.min(run - 0.01, (run * index) / segments));
      return { x, y: (rise * x) / run, z: 2.5 };
    }),
    steps: [
      {
        id: 'ramp',
        bounds: { min: { x: 0, y: -0.5, z: 0 }, max: { x: run, y: rise, z: 5 } },
        shape: {
          kind: 'polyhedron',
          vertices,
          faces: [
            [0, 3, 2, 1],
            [4, 5, 6, 7],
            [0, 1, 5, 4],
            [1, 2, 6, 5],
            [2, 3, 7, 6],
            [3, 0, 4, 7],
          ],
        },
      },
    ],
  };
}

function spiralTemplate(rise) {
  const count = Math.ceil(rise / 1.25);
  const start = Math.PI;
  const sweep = (Math.ceil(rise / 5) * Math.PI) / count;
  const point = (radius, angle) => ({
    x: Math.round(radius * Math.cos(angle) * 1e8) / 1e8,
    z: Math.round(radius * Math.sin(angle) * 1e8) / 1e8,
  });
  const steps = [];
  const path = [];
  for (let index = 0; index < count; index++) {
    const a = start + index * sweep;
    const b = a + sweep;
    const points = [point(1.25, a), point(5, a), point(5, b), point(1.25, b)];
    const top = ((index + 1) * rise) / count;
    steps.push({
      id: `step-${index}`,
      bounds: {
        min: {
          x: Math.min(...points.map(({ x }) => x)),
          y: top - 0.5,
          z: Math.min(...points.map(({ z }) => z)),
        },
        max: {
          x: Math.max(...points.map(({ x }) => x)),
          y: top,
          z: Math.max(...points.map(({ z }) => z)),
        },
      },
      shape: { kind: 'prism', points },
    });
    path.push({ ...point(3.2, (a + b) / 2), y: top });
  }
  steps.push({
    id: 'column',
    bounds: { min: { x: -0.5, y: 0, z: -0.5 }, max: { x: 0.5, y: rise, z: 0.5 } },
  });
  return {
    entry: { ...point(7.5, start), y: 0 },
    exit: { ...point(7.5, start + count * sweep), y: 0 },
    hole: { min: { x: -5, y: -1000, z: -5 }, max: { x: 5, y: 1000, z: 5 } },
    path,
    steps,
  };
}

export function compactSpiralTemplate(
  rise,
  entryLeadAngle = 0,
  railCeilingFeet = Infinity,
  sharedLanding = false
) {
  const radius = COMPACT_SPIRAL_STAIR.radiusFeet;
  const inner = 0.25;
  const thickness = 1 / 6;
  const count = Math.ceil(rise / (7 / 12));
  const availableHalfTurns = Math.floor((rise * 2) / 7);
  const halfTurns = Math.max(1, availableHalfTurns - (availableHalfTurns % 2 === 0 ? 1 : 0));
  const start = Math.PI;
  const top = start + halfTurns * Math.PI;
  const landingHalfAngle = Math.PI / 8;
  // A continuing flight starts beyond the level wedge where the last one ended.
  const firstRiser = start + (sharedLanding ? landingHalfAngle : 0);
  const sweep = (top - landingHalfAngle - firstRiser) / (count - 1);
  const point = (radius, angle) => ({ x: radius * Math.cos(angle), z: radius * Math.sin(angle) });
  const bounds = (points, bottom, height) => ({
    min: {
      x: Math.min(...points.map(({ x }) => x)),
      y: bottom,
      z: Math.min(...points.map(({ z }) => z)),
    },
    max: {
      x: Math.max(...points.map(({ x }) => x)),
      y: bottom + height,
      z: Math.max(...points.map(({ z }) => z)),
    },
  });
  const steps = [];
  const path = [];
  const angles = [];
  for (let index = 0; index < count; index++) {
    const a = index === count - 1 ? top - landingHalfAngle : firstRiser + index * sweep;
    const b = index === count - 1 ? top + landingHalfAngle : a + sweep;
    const toe = index === 0 ? a - entryLeadAngle : a;
    const segments = index === count - 1 ? 4 : Math.ceil((b - toe) / (Math.PI / 16));
    const points = [
      point(inner, toe),
      ...Array.from({ length: segments + 1 }, (_, segment) =>
        point(radius, toe + ((b - toe) * segment) / segments)
      ),
      point(inner, b),
    ];
    const height = (rise * (index + 1)) / count;
    steps.push({
      id: `step-${index}`,
      bounds: bounds(points, height - thickness, thickness),
      shape: { kind: 'prism', points },
    });
    path.push({ ...point(2.1, (a + b) / 2), y: height });
    angles.push([a, b]);
  }
  steps.push({
    id: 'column',
    bounds: { min: { x: -inner, y: 0, z: -inner }, max: { x: inner, y: rise, z: inner } },
    shape: { kind: 'cylinder', segments: 16 },
  });
  const post = (id, radius, angle, bottom, height, size = 0.045) => {
    const center = point(radius, angle);
    return {
      id,
      bounds: {
        min: { x: center.x - size, y: bottom, z: center.z - size },
        max: { x: center.x + size, y: bottom + height, z: center.z + size },
      },
      shape: { kind: 'cylinder', segments: 8 },
    };
  };
  const railHalf = 0.045;
  const beam = (id, a, b) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < EPS) throw new Error('A compact stair rail needs distinct endpoints');
    const x = ((b.z - a.z) * railHalf) / length;
    const z = ((a.x - b.x) * railHalf) / length;
    const vertices = [
      { x: a.x - x, y: a.y - railHalf, z: a.z - z },
      { x: a.x + x, y: a.y - railHalf, z: a.z + z },
      { x: b.x + x, y: b.y - railHalf, z: b.z + z },
      { x: b.x - x, y: b.y - railHalf, z: b.z - z },
      { x: a.x - x, y: a.y + railHalf, z: a.z - z },
      { x: a.x + x, y: a.y + railHalf, z: a.z + z },
      { x: b.x + x, y: b.y + railHalf, z: b.z + z },
      { x: b.x - x, y: b.y + railHalf, z: b.z - z },
    ];
    return {
      id,
      bounds: bounds(vertices, Math.min(a.y, b.y) - railHalf, Math.abs(b.y - a.y) + 2 * railHalf),
      shape: {
        kind: 'polyhedron',
        vertices,
        faces: [
          [0, 3, 2, 1],
          [4, 5, 6, 7],
          [0, 1, 5, 4],
          [1, 2, 6, 5],
          [2, 3, 7, 6],
          [3, 0, 4, 7],
        ],
      },
    };
  };
  const lowerGuards = [];
  // On a shallow half-turn the near tip of the rail would project across
  // the first tread. Start it over the first post instead of in the approach.
  const first = sweep < 0.2 && !sharedLanding ? (angles[1][0] + angles[1][1]) / 2 : angles[1][0];
  const last = angles[count - 2][1];
  const segments = Math.ceil((last - first) / (Math.PI / 12));
  const railPoints = Array.from({ length: segments + 1 }, (_, index) => {
    const ratio = index / segments;
    return {
      ...point(radius - 0.05, first + (last - first) * ratio),
      y: (rise * (2 + (count - 3) * ratio)) / count + 3,
    };
  });
  let endAngle = last;
  const railCenterCeiling = railCeilingFeet - railHalf;
  for (let index = 1; index < railPoints.length; index++) {
    const a = railPoints[index - 1];
    const b = railPoints[index];
    if (b.y <= railCenterCeiling) {
      lowerGuards.push(beam(`rail-${index}`, a, b));
      continue;
    }
    const fraction = Math.max(0, (railCenterCeiling - a.y) / (b.y - a.y));
    endAngle = first + ((last - first) * (index - 1 + fraction)) / segments;
    if (fraction > EPS)
      lowerGuards.push(
        beam(`rail-${index}`, a, {
          x: a.x + (b.x - a.x) * fraction,
          y: railCenterCeiling,
          z: a.z + (b.z - a.z) * fraction,
        })
      );
    break;
  }
  for (let index = 1; index < count - 1; index += 3) {
    const angle = (angles[index][0] + angles[index][1]) / 2;
    if (angle >= endAngle) break;
    const bottom = steps[index].bounds.max.y;
    lowerGuards.push(
      post(`post-${index}`, radius - 0.05, angle, bottom, Math.min(3, railCeilingFeet - bottom))
    );
  }
  if (endAngle < last && lowerGuards.length) {
    const tread = angles.findIndex(([a, b]) => endAngle >= a - EPS && endAngle <= b + EPS);
    if (tread < 0) throw new Error('The fitted handrail must end on a tread');
    const bottom = steps[tread].bounds.max.y;
    lowerGuards.push(post('end-post', radius - 0.05, endAngle, bottom, railCenterCeiling - bottom));
  }
  const upperGuards = [];
  const upperStart = top + landingHalfAngle;
  const upperEnd = top + Math.PI * 2 - landingHalfAngle;
  const upperSegments = 21;
  for (let index = 0; index < upperSegments; index++)
    upperGuards.push(
      beam(
        `rail-${index}`,
        {
          ...point(radius + 0.08, upperStart + ((upperEnd - upperStart) * index) / upperSegments),
          y: 3,
        },
        {
          ...point(
            radius + 0.08,
            upperStart + ((upperEnd - upperStart) * (index + 1)) / upperSegments
          ),
          y: 3,
        }
      )
    );
  for (let index = 0; index <= 8; index++)
    upperGuards.push(
      post(`post-${index}`, radius + 0.08, upperStart + ((upperEnd - upperStart) * index) / 8, 0, 3)
    );
  upperGuards.push(post('center-post', 0, 0, 0, 3, inner));
  const opening = Array.from({ length: COMPACT_SPIRAL_STAIR.openingSegments }, (_, index) =>
    point(radius, (index * Math.PI * 2) / COMPACT_SPIRAL_STAIR.openingSegments)
  );
  // Keep the compact foot reachable from the five-foot landing grid.
  if (sharedLanding) path.unshift({ ...point(2.1, start), y: 0 });
  path.unshift({ ...point(4, start), y: 0 });
  return {
    entry: { ...point(7.5, start), y: 0 },
    exit: { ...point(7.5, top), y: 0 },
    hole: {
      min: { x: -radius, y: -1000, z: -radius },
      max: { x: radius, y: 1000, z: radius },
      shape: { kind: 'prism', points: opening },
    },
    path,
    steps,
    lowerGuards,
    upperGuards,
  };
}

export function interiorStairReliefDepthFeet(layout) {
  if (layout.stairProfile !== 'hearthfold-compact-spiral') return INTERIOR_STAIR_RELIEF_DEPTH_FEET;
  const steps = layout.steps.filter(({ id }) => id.startsWith('step-'));
  const rise = steps.at(-1).bounds.max.y;
  return rise - Math.min(...steps.slice(-4, -1).map(({ bounds }) => bounds.min.y));
}

function hearthfoldStraightTemplate(rise) {
  if (rise !== 10) throw new Error('The Hearthfold interior stair requires a ten-foot rise');
  const stairs = buildingStairs(
    { kind: 'building', appearance: { kit: HEARTHFOLD_TOWNHOUSE_VERSION } },
    rise
  );
  const bottom = stairs.path[0];
  const top = stairs.path.at(-1);
  return {
    ...stairs,
    entry: { x: bottom.x, y: 0, z: bottom.z + 2.5 },
    exit: { x: top.x, y: 0, z: top.z - 2.5 },
    hole: {
      min: { x: top.x - 2.5, y: -1000, z: top.z },
      max: { x: top.x + 2.5, y: 1000, z: top.z + 5 },
    },
  };
}

function findInteriorStairLayouts(plan, connection) {
  if (
    !['stairs', 'spiral-stairs', 'ramp'].includes(connection?.kind) ||
    connection.ends?.length !== 2
  )
    throw new Error('Choose planned stairs or a ramp with two floor connections');
  const areas = new Map(plan.areas.map((area) => [area.id, area]));
  const floors = new Map(plan.floors.map((floor) => [floor.id, floor.elevationFeet]));
  const [a, b] = connection.ends;
  const first = areas.get(a.areaId);
  const second = areas.get(b.areaId);
  if (!first || !second || !floors.has(first.floorId) || !floors.has(second.floorId))
    throw new Error('A floor flight requires two existing rooms and floors');
  const upper = floors.get(first.floorId) > floors.get(second.floorId) ? a : b;
  const lower = upper === a ? b : a;
  const lowerArea = areas.get(lower.areaId);
  const upperArea = areas.get(upper.areaId);
  const rise = floors.get(upperArea.floorId) - floors.get(lowerArea.floorId);
  if (!Number.isFinite(rise) || rise < 5 || rise > 100)
    throw new Error('Stairs and ramps require a floor rise from 5 to 100 feet');
  const templateRise = Math.ceil(rise / 5) * 5;
  const template =
    connection.stairProfile === 'hearthfold-straight'
      ? hearthfoldStraightTemplate(rise)
      : connection.stairProfile === 'hearthfold-compact-spiral'
        ? compactSpiralTemplate(rise)
        : connection.kind === 'ramp'
          ? rampTemplate(rise)
          : connection.kind === 'spiral-stairs'
            ? spiralTemplate(rise)
            : buildingStairs({ kind: 'building', lengthFeet: 20, widthFeet: 15 }, templateRise);
  if (connection.kind === 'stairs' && templateRise !== rise) {
    const scale = rise / templateRise;
    for (const step of template.steps) {
      step.bounds.min.y *= scale;
      step.bounds.max.y *= scale;
    }
    for (const point of template.path) point.y *= scale;
  }
  const lowerOrigin = { x: lower.xFeet + 2.5, z: lower.zFeet + 2.5 };
  const upperOrigin = { x: upper.xFeet + 2.5, z: upper.zFeet + 2.5 };
  const lowerAnchor = connection.downDirection === undefined ? template.entry : template.exit;
  const lowerReserved = reservedConnections(plan, lowerArea, connection.id);
  const upperReserved = reservedConnections(plan, upperArea, connection.id);
  const top = template.path.at(-1);
  const dx = top.x - template.exit.x;
  const dz = top.z - template.exit.z;
  const baseDirection = Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 0 : 2) : dz > 0 ? 1 : 3;
  const directions = ['east', 'south', 'west', 'north'];
  const layouts = [];
  for (let turns = 0; turns < 4; turns++) {
    if (
      connection.downDirection !== undefined &&
      directions[(baseDirection + turns) % 4] !== connection.downDirection
    )
      continue;
    const steps = template.steps.map((step) =>
      transformPart(step, lowerOrigin, lowerAnchor, turns)
    );
    const opening = transformPart(
      { id: 'opening', bounds: template.hole, shape: template.hole.shape },
      upperOrigin,
      template.exit,
      turns
    );
    const upperOpening = { ...opening.bounds, ...(opening.shape ? { shape: opening.shape } : {}) };
    const lowerGuards = template.lowerGuards?.map((part) =>
      transformPart(part, lowerOrigin, lowerAnchor, turns)
    );
    const upperGuards = template.upperGuards?.map((part) =>
      transformPart(part, upperOrigin, template.exit, turns)
    );
    const lowerPath = [template.entry, ...template.path, { ...template.exit, y: rise }].map(
      (point) => ({
        ...transformPoint(point, lowerOrigin, lowerAnchor, turns),
        ...(connection.stairProfile === 'hearthfold-compact-spiral' ? { distanceCost: true } : {}),
      })
    );
    const upperPath = [
      ...template.path.map((point) => ({ ...point, y: point.y - rise })),
      template.exit,
    ].map((point) => transformPoint(point, upperOrigin, template.exit, turns));
    const insidePath = (area, points) =>
      points.every(
        ({ x, z }) =>
          x >= 1 - EPS &&
          z >= 1 - EPS &&
          x <= area.widthFeet - 1 + EPS &&
          z <= area.depthFeet - 1 + EPS &&
          insideShape(area, x, z)
      );
    if (
      steps.some((step) => !inside(lowerArea, step.bounds)) ||
      !insidePath(lowerArea, lowerPath) ||
      steps.some((step) => lowerReserved.some((bounds) => overlaps(step.bounds, bounds))) ||
      !inside(upperArea, upperOpening) ||
      !insidePath(upperArea, upperPath) ||
      upperReserved.some((bounds) => overlaps(upperOpening, bounds)) ||
      lowerGuards?.some((part) => !inside(lowerArea, part.bounds)) ||
      upperGuards?.some((part) => !inside(upperArea, part.bounds))
    )
      continue;
    const layout = {
      lowerAreaId: lower.areaId,
      ...(connection.stairProfile ? { stairProfile: connection.stairProfile } : {}),
      upperAreaId: upper.areaId,
      lower,
      upper,
      turns,
      steps,
      upperOpening,
      lowerPath,
      upperPath,
      ...(lowerGuards ? { lowerGuards, upperGuards } : {}),
    };
    layouts.push(layout);
  }
  return layouts;
}

function stairLayouts(plan) {
  const choices = [];
  for (const connection of plan.connections) {
    if (!['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind)) continue;
    const layouts = findInteriorStairLayouts(plan, connection);
    if (!layouts.length)
      return {
        issue:
          'Stairs and ramps need clear room on both floors; enlarge the rooms or choose another connector',
      };
    choices.push({ id: connection.id, layouts });
  }
  const occupied = new Map();
  const selected = new Map();
  let attempts = 0;
  const choose = (index) => {
    if (index === choices.length) return true;
    const choice = choices[index];
    for (const layout of choice.layouts) {
      if (++attempts > 100000)
        throw new Error(
          'Interior floor connector placement is too complex; move or remove flights'
        );
      const parts = [
        [layout.lowerAreaId, layout.steps.map((step) => step.bounds)],
        [layout.upperAreaId, [layout.upperOpening]],
      ];
      if (
        parts.some(([areaId, bounds]) =>
          bounds.some((box) => (occupied.get(areaId) || []).some((entry) => overlaps(box, entry)))
        )
      )
        continue;
      const previous = parts.map(([areaId]) => occupied.get(areaId));
      for (const [areaId, bounds] of parts)
        occupied.set(areaId, [...(occupied.get(areaId) || []), ...bounds]);
      selected.set(choice.id, layout);
      if (choose(index + 1)) return true;
      selected.delete(choice.id);
      for (let partIndex = 0; partIndex < parts.length; partIndex++) {
        const areaId = parts[partIndex][0];
        if (previous[partIndex]) occupied.set(areaId, previous[partIndex]);
        else occupied.delete(areaId);
      }
    }
    return false;
  };
  return choose(0)
    ? { layouts: selected, issue: null }
    : { issue: 'Interior floor connectors overlap; move or resize them' };
}

export function interiorStairLayout(plan, connection) {
  const result = stairLayouts(plan);
  if (result.issue) throw new Error(result.issue);
  const layout = result.layouts.get(connection.id);
  if (!layout) throw new Error('The planned staircase no longer exists');
  return layout;
}

export function canFitInteriorStairs(plan) {
  return stairLayouts(plan).issue === null;
}

export function validateInteriorStairLayouts(plan) {
  const issue = stairLayouts(plan).issue;
  if (issue) throw new Error(issue);
}

export function interiorStairTravelCost(layout) {
  let distance = 0;
  for (let index = 1; index < layout.lowerPath.length; index++) {
    const a = layout.lowerPath[index - 1];
    const b = layout.lowerPath[index];
    distance += Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(a[axis] - b[axis])));
  }
  const cost = Math.max(5, Math.ceil(distance / 5 - EPS) * 5);
  if (!Number.isSafeInteger(cost)) throw new Error('The stairway movement cost is invalid');
  return cost;
}
