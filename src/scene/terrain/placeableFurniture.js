import { FURNITURE_POSES } from '../../config/FurniturePoseCatalog.js';

function isVisible(mesh) {
  for (let node = mesh; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

export function furnitureTargets(pool) {
  if (pool._furnitureTargetsRevision === pool._revision) return pool._furnitureTargets;
  const three = pool._three;
  if (!three) return [];
  const matrix = new three.Matrix4();
  const targets = [];
  for (const [key, entries] of pool._metadata) {
    const mesh = pool._groups.get(key)?.instancedMesh;
    if (!mesh || !isVisible(mesh)) continue;
    mesh.updateMatrixWorld(true);
    for (const [index, entry] of entries) {
      const model = entry.source?.modelKey;
      const profile = Object.hasOwn(FURNITURE_POSES, model) ? FURNITURE_POSES[model] : null;
      if (!profile || entry.source.metricsOnly) continue;
      mesh.getMatrixAt(index, matrix);
      matrix.premultiply(mesh.matrixWorld);
      const floor = new three.Vector3().applyMatrix4(matrix);
      const forward = new three.Vector3(0, 0, 1).transformDirection(matrix);
      if (
        ![floor.x, floor.y, floor.z].every(Number.isFinite) ||
        Math.hypot(forward.x, forward.z) < 1e-6
      )
        throw new Error('Furniture requires a finite, upright instance transform');
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
      for (const berth of profile.bunks ?? [profile]) {
        const point = new three.Vector3(0, berth.surfaceY, 0).applyMatrix4(matrix);
        if (![point.x, point.y, point.z].every(Number.isFinite))
          throw new Error('Furniture requires a finite contact surface');
        targets.push({
          id: `${key}:${index}${berth.level ? `:${berth.level}` : ''}`,
          bedId: `${key}:${index}`,
          kind: profile.kind,
          modelKey: model,
          floor: { x: floor.x, y: floor.y, z: floor.z },
          bounds: { min: { ...bounds.min }, max: { ...bounds.max } },
          point: { x: point.x, y: point.y, z: point.z },
          heading: Math.atan2(forward.x, forward.z) + (profile.kind === 'sleep' ? Math.PI : 0),
          ...(berth.level
            ? { bunk: { level: berth.level, world: { x: floor.x, y: floor.y, z: floor.z } } }
            : {}),
          ...(profile.kind === 'sleep'
            ? {
                halfWidth:
                  profile.halfWidth *
                  Math.hypot(matrix.elements[0], matrix.elements[1], matrix.elements[2]),
                headPoint: Object.fromEntries(
                  ['x', 'y', 'z'].map((axis) => [
                    axis,
                    new three.Vector3(profile.head.x, berth.surfaceY, profile.head.z).applyMatrix4(
                      matrix
                    )[axis],
                  ])
                ),
                seats: profile.seatXs.map((x, side) => ({
                  point: Object.fromEntries(
                    ['x', 'y', 'z'].map((axis) => [
                      axis,
                      new three.Vector3(x, berth.surfaceY, 0).applyMatrix4(matrix)[axis],
                    ])
                  ),
                  heading: Math.atan2(
                    new three.Vector3(side ? 1 : -1, 0, 0).transformDirection(matrix).x,
                    new three.Vector3(side ? 1 : -1, 0, 0).transformDirection(matrix).z
                  ),
                })),
                clearanceY:
                  berth.level === 'lower'
                    ? (profile.upperFloorBottomY - berth.surfaceY) * matrix.elements[5]
                    : null,
                ...(profile.ladder
                  ? {
                      ladder: {
                        point: Object.fromEntries(
                          ['x', 'y', 'z'].map((axis) => [
                            axis,
                            new three.Vector3(
                              profile.ladder.x,
                              profile.ladder.y,
                              profile.ladder.z
                            ).applyMatrix4(matrix)[axis],
                          ])
                        ),
                        heading: Math.atan2(
                          new three.Vector3(1, 0, 0).transformDirection(matrix).x,
                          new three.Vector3(1, 0, 0).transformDirection(matrix).z
                        ),
                      },
                    }
                  : {}),
              }
            : {}),
          mesh,
          index,
        });
      }
    }
  }
  pool._furnitureTargets = targets;
  pool._furnitureTargetsRevision = pool._revision;
  return targets;
}

export function pickFurnitureByRay(pool, raycaster) {
  const targets = furnitureTargets(pool);
  if (!targets.length) return null;
  const meshes = [...pool._groups.values()]
    .map((group) => group.instancedMesh)
    .filter((mesh) => mesh && isVisible(mesh));
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  const target = targets
    .filter((entry) => entry.mesh === hit.object && entry.index === hit.instanceId)
    .sort((a, b) => Math.abs(a.point.y - hit.point.y) - Math.abs(b.point.y - hit.point.y))[0];
  return target ? { target, distance: hit.distance } : null;
}
