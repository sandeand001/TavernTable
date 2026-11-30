import { buildingStairs } from '../terrain/BuildingModel.js';
import {
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_TOWNHOUSE_VERSION,
} from '../config/assets/HearthfoldAssets.js';
import { FEET_PER_GRID_SQUARE } from '../config/TokenMovementConfig.js';
import { interiorAreaContains, interiorWallCell } from './InteriorAreaShape.js';

const EPS = 1e-6;
export const INTERIOR_STAIR_RELIEF_DEPTH_FEET = 2.5;
export const MAX_STAIR_RELIEF_COORDINATES = 60000;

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

function findInteriorStairLayout(plan, connection, onlyAreaId = null, all = false) {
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
  if (onlyAreaId && onlyAreaId !== lower.areaId && onlyAreaId !== upper.areaId)
    throw new Error('The stairway endpoint must belong to the requested area');
  const rise = floors.get(upperArea.floorId) - floors.get(lowerArea.floorId);
  if (!Number.isFinite(rise) || rise < 5 || rise > 100)
    throw new Error('Stairs and ramps require a floor rise from 5 to 100 feet');
  const templateRise = Math.ceil(rise / 5) * 5;
  const template =
    connection.stairProfile === 'hearthfold-straight'
      ? hearthfoldStraightTemplate(rise)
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
  const allowedTurns = [];
  const layouts = [];
  for (let turns = 0; turns < 4; turns++) {
    if (
      connection.downDirection !== undefined &&
      directions[(baseDirection + turns) % 4] !== connection.downDirection
    )
      continue;
    const steps = template.steps.map((step) => ({
      id: step.id,
      bounds: transformBounds(step.bounds, lowerOrigin, lowerAnchor, turns),
      ...(step.shape?.kind === 'polyhedron'
        ? {
            shape: {
              ...step.shape,
              vertices: step.shape.vertices.map((point) =>
                transformPoint(point, lowerOrigin, lowerAnchor, turns)
              ),
            },
          }
        : step.shape?.kind === 'prism'
          ? {
              shape: {
                ...step.shape,
                points: step.shape.points.map((point) => {
                  const transformed = transformPoint(
                    { ...point, y: 0 },
                    lowerOrigin,
                    lowerAnchor,
                    turns
                  );
                  return { x: transformed.x, z: transformed.z };
                }),
              },
            }
          : {}),
    }));
    const upperOpening = transformBounds(template.hole, upperOrigin, template.exit, turns);
    const lowerPath = [template.entry, ...template.path, { ...template.exit, y: rise }].map(
      (point) => transformPoint(point, lowerOrigin, lowerAnchor, turns)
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
      ((!onlyAreaId || onlyAreaId === lower.areaId) &&
        (steps.some((step) => !inside(lowerArea, step.bounds)) ||
          !insidePath(lowerArea, lowerPath) ||
          steps.some((step) => lowerReserved.some((bounds) => overlaps(step.bounds, bounds))))) ||
      ((!onlyAreaId || onlyAreaId === upper.areaId) &&
        (!inside(upperArea, upperOpening) ||
          !insidePath(upperArea, upperPath) ||
          upperReserved.some((bounds) => overlaps(upperOpening, bounds))))
    )
      continue;
    if (onlyAreaId) {
      allowedTurns.push(turns);
      continue;
    }
    const layout = {
      lowerAreaId: lower.areaId,
      upperAreaId: upper.areaId,
      lower,
      upper,
      turns,
      steps,
      upperOpening,
      lowerPath,
      upperPath,
    };
    if (!all) return layout;
    layouts.push(layout);
  }
  return onlyAreaId ? allowedTurns : all ? layouts : null;
}

export function interiorStairEndpointTurns(plan, connection, areaId) {
  return findInteriorStairLayout(plan, connection, areaId);
}

function stairLayouts(plan) {
  const choices = [];
  for (const connection of plan.connections) {
    if (!['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind)) continue;
    const layouts = findInteriorStairLayout(plan, connection, null, true);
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
