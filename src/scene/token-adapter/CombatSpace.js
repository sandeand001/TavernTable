import { boundsIntersectSolid } from '../../terrain/ConvexGeometry.js';

export function bodySize(mesh, three) {
  const at = (name) => {
    const bone = mesh.getObjectByName(`mixamorig${name}`);
    if (!bone?.isBone) throw new Error(`Combat alignment needs the ${name} bone`);
    return bone.getWorldPosition(new three.Vector3());
  };
  const radius = at('LeftArm').distanceTo(at('RightArm')) * 0.5;
  const hips = at('Hips');
  const neck = at('Neck');
  const head = at('Head');
  return {
    radius,
    center: at('Spine2'),
    minimumY: Math.min(hips.y - radius, at('LeftLeg').y, at('RightLeg').y),
    maximumY: neck.y + radius,
    top: head.y + head.distanceTo(neck),
  };
}

export function combatSpaceClearance(adapter, mapId, three, retained = null) {
  const gm = adapter.gameManager;
  const tile = gm.spatial.tileWorldSize;
  const scale = 5 / tile;
  const covers = gm.placeableMeshPool?.targetingCoverBounds() || [];
  const world = gm.campaignWorld;
  const geometry = gm.terrainEngine?.geometry;
  const obstacles = world
    ? world.getObstacles({
        mapId: gm.campaignMapId,
        geometry,
        coverBounds: covers,
      })
    : covers;
  const occupants = gm.placedTokens.flatMap((token) => {
    const mesh = token.__threeMesh;
    if (!mesh || (token.mapId ?? 'map-main') !== mapId) return [];
    if (retained?.token === token) return [retained];
    mesh.updateWorldMatrix(true, true);
    const position = mesh.getWorldPosition(new three.Vector3());
    if (mesh.userData?.__tt3DToken) {
      const { radius, top } = bodySize(mesh, three);
      return [{ token, position, radius, top }];
    }
    const bounds = new three.Box3().setFromObject(mesh);
    return [
      {
        token,
        position,
        radius: Math.max(
          tile * 0.2,
          (bounds.max.x - bounds.min.x) / 2,
          (bounds.max.z - bounds.min.z) / 2
        ),
        top: bounds.max.y,
      },
    ];
  });
  return (actor, start, offset, radius, height) => {
    const steps = offset.lengthSq() > 0 ? 8 : 0;
    const point = new three.Vector3();
    for (let index = 0; index <= steps; index++) {
      point.set(start.x, start.y, start.z).addScaledVector(offset, steps ? index / steps : 0);
      const bounds = {
        min: { x: point.x - radius, y: point.y + tile * 0.002, z: point.z - radius },
        max: { x: point.x + radius, y: point.y + height, z: point.z + radius },
      };
      if (geometry) {
        const belowFeet = point.y * scale + 0.01;
        const support = geometry.findSupport(point.x * scale, point.z * scale, {
          belowFeet,
          clearanceFeet: height * scale,
        });
        if (!support || Math.abs(support.heightFeet - point.y * scale) > 0.05) return false;
        const feet = {
          min: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.min[axis] * scale])),
          max: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.max[axis] * scale])),
        };
        if (!geometry.isGroundSpaceClear(feet, belowFeet)) return false;
      } else {
        const grid = gm.spatial.worldToGrid(point.x, point.z);
        if (
          grid.gridX < 0 ||
          grid.gridY < 0 ||
          grid.gridX >= gm.cols ||
          grid.gridY >= gm.rows ||
          Math.abs(
            gm.getTerrainHeight(grid.gridX, grid.gridY) * gm.spatial.elevationUnit - point.y
          ) >
            tile * 0.01
        )
          return false;
      }
      const physical = world ? world.toCampaignBounds(gm.campaignMapId, bounds) : bounds;
      if (obstacles.some((obstacle) => boundsIntersectSolid(physical, obstacle, 1e-6)))
        return false;
      if (
        occupants.some(
          (other) =>
            other.token !== actor &&
            point.y < other.top &&
            point.y + height > other.position.y &&
            Math.hypot(point.x - other.position.x, point.z - other.position.z) <
              radius + other.radius
        )
      )
        return false;
    }
    return true;
  };
}
