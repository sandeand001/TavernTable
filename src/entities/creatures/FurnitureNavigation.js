import { FURNITURE_POSES } from '../../config/FurniturePoseCatalog.js';

function placedFurnitureBounds(model, floor, scale, angle) {
  // Match the renderer's quaternion composition and Float32 instance matrices.
  const halfSine = Math.sin(angle / 2);
  const twiceSine = halfSine + halfSine;
  const cosine = 1 - halfSine * twiceSine;
  const sine = Math.cos(angle / 2) * twiceSine;
  const xx = Math.fround(cosine * scale.x);
  const xz = Math.fround(sine * scale.z);
  const zx = Math.fround(-sine * scale.x);
  const zz = Math.fround(cosine * scale.z);
  const yy = Math.fround(scale.y);
  const translation = {
    x: Math.fround(floor.x),
    y: Math.fround(floor.y - model.supportMinY * scale.y),
    z: Math.fround(floor.z),
  };
  const bounds = {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
  };
  for (const x of [model.bounds.min.x, model.bounds.max.x])
    for (const y of [model.bounds.min.y, model.bounds.max.y])
      for (const z of [model.bounds.min.z, model.bounds.max.z]) {
        const point = {
          x: xx * x + xz * z + translation.x,
          y: yy * y + translation.y,
          z: zx * x + zz * z + translation.z,
        };
        for (const axis of ['x', 'y', 'z']) {
          bounds.min[axis] = Math.min(bounds.min[axis], point[axis]);
          bounds.max[axis] = Math.max(bounds.max[axis], point[axis]);
        }
      }
  return bounds;
}

export function placedFurniture(map) {
  const tile = map.grid.tileWorldSize;
  const models = new Map(
    (map.terrain.sceneryVisibility?.models ?? []).map((model) => [model.modelKey, model])
  );
  return map.terrain.placeables.flatMap((source) => {
    const profile = Object.hasOwn(FURNITURE_POSES, source.modelKey)
      ? FURNITURE_POSES[source.modelKey]
      : null;
    if (!profile || source.metricsOnly) return [];
    const floor = {
      x: (source.gridX + 0.5 + (source.gridOffsetX ?? 0)) * tile,
      y:
        map.terrain.heights[source.gridY][source.gridX] * map.terrain.worldElevationUnit +
        (source.heightOffset ?? 0),
      z: (source.gridY + 0.5 + (source.gridOffsetY ?? 0)) * tile,
    };
    const angle = source.angleRadians ?? 0;
    const scale = source.persistedScale ?? {
      x: (tile * 4) / 3,
      y: (tile * 4) / 3,
      z: (tile * 4) / 3,
    };
    const model = models.get(source.modelKey);
    return [
      {
        kind: profile.kind,
        modelKey: source.modelKey,
        floor,
        heading: (source.angleRadians ?? 0) + (profile.kind === 'sleep' ? Math.PI : 0),
        source,
        ...(model ? { bounds: placedFurnitureBounds(model, floor, scale, angle) } : {}),
        ...(profile.kind === 'sleep' ? { halfWidth: profile.halfWidth * scale.x } : {}),
        ...(profile.ladder
          ? {
              ladder: {
                point: {
                  x:
                    floor.x +
                    profile.ladder.x * scale.x * Math.cos(angle) +
                    profile.ladder.z * scale.z * Math.sin(angle),
                  y: floor.y + profile.ladder.y * scale.y,
                  z:
                    floor.z -
                    profile.ladder.x * scale.x * Math.sin(angle) +
                    profile.ladder.z * scale.z * Math.cos(angle),
                },
                heading: angle + Math.PI / 2,
              },
            }
          : {}),
      },
    ];
  });
}

export function furnitureAtFloor(targets, point) {
  if (!point) return null;
  return (
    targets.find((target) =>
      ['x', 'y', 'z'].every((axis) => Math.abs(target.floor[axis] - point[axis]) <= 1e-4)
    ) ?? null
  );
}

export function furnitureTraversal(
  targets,
  { start, tileWorldSize: tile, elevationUnit = 0, bunk = null, distanceMetric = 'grid' }
) {
  const cells = new Map();
  for (const target of targets) {
    const key = `${Math.floor(target.floor.x / tile)},${Math.floor(target.floor.z / tile)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(target);
  }
  const point = (cell) =>
    cell.world ?? {
      x: (cell.xFeet === undefined ? cell.gridX + 0.5 : cell.xFeet / 5) * tile,
      y: cell.heightFeet === undefined ? cell.height * elevationUnit : (cell.heightFeet * tile) / 5,
      z: (cell.zFeet === undefined ? cell.gridY + 0.5 : cell.zFeet / 5) * tile,
    };
  const at = (cell) =>
    (cells.get(`${cell.gridX},${cell.gridY}`) ?? []).filter(
      (target) =>
        Math.abs(target.floor.y - point(cell).y) <= tile * 0.05 &&
        (distanceMetric !== 'physical' ||
          (Math.abs(target.floor.x - point(cell).x) <= 1e-4 &&
            Math.abs(target.floor.z - point(cell).z) <= 1e-4))
    );
  const inFront = (target, cell, entering) => {
    const world = point(cell);
    if (target.kind === 'sleep') {
      const upper =
        entering &&
        bunk?.level === 'upper' &&
        ['x', 'y', 'z'].every((axis) => Math.abs(bunk.world[axis] - target.floor[axis]) <= 1e-4);
      if (upper) {
        const heading = target.ladder.heading + Math.PI;
        return (
          (world.x - target.ladder.point.x) * Math.sin(heading) +
            (world.z - target.ladder.point.z) * Math.cos(heading) >
          tile * 0.1
        );
      }
      const side = target.heading - Math.PI / 2;
      const distance = Math.abs(
        (world.x - target.floor.x) * Math.sin(side) + (world.z - target.floor.z) * Math.cos(side)
      );
      return (
        distance > (entering ? tile * 0.1 : Math.min(target.halfWidth + tile * 0.02, tile * 0.48))
      );
    }
    const heading = target.heading + (target.kind === 'sleep' ? Math.PI : 0);
    return (
      (world.x - target.floor.x) * Math.sin(heading) +
        (world.z - target.floor.z) * Math.cos(heading) >
      tile * 0.1
    );
  };
  return (from, to) => {
    const leaving = at(from);
    // Furniture is an interaction endpoint, never a shortcut through the prop.
    if (
      leaving.length &&
      (from.gridX !== start.gridX ||
        from.gridY !== start.gridY ||
        Math.abs(point(from).y - start.world.y) > tile * 0.05)
    )
      return false;
    return (
      leaving.every((target) => inFront(target, to, false)) &&
      at(to).every((target) => inFront(target, from, true))
    );
  };
}
