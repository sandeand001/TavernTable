import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import MapProjectionTerrain from '../token-adapter/MapProjectionTerrain.js';
import { TerrainVolumeMeshBuilder } from './TerrainVolumeMeshBuilder.js';
import { createInteriorCutaway, clipFloorSurfaceOverlap } from './InteriorCutaway.js';
import { getMapTerrainAppearance } from './TerrainMaterialFactory.js';
import TerrainSightMask from './TerrainSightMask.js';
import { interiorFootprint, clipPlannedInteriorFace } from './InteriorFootprint.js';
import { buildExteriorCavernWallGeometry } from './ExteriorCavernWallView.js';

export function buildPlayerTerrainView({ world, map, observer, visibleMapIds, obstacles, three }) {
  const reference = world.getMapGeometry(map.id);
  const footprint = interiorFootprint(map, reference);
  const gm = {
    campaignWorld: world,
    campaignMapId: map.id,
    playerVisibleMapIds: visibleMapIds,
    playerSightObstacles: obstacles,
    cols: map.grid.cols,
    rows: map.grid.rows,
    spatial: {
      tileWorldSize: map.grid.tileWorldSize,
      elevationUnit: map.terrain.worldElevationUnit,
    },
    terrainEngine: {
      geometry: reference,
      getHeightAt: (x, z) => map.terrain.heights[z][x],
      onChanged: () => () => {},
    },
    threeSceneManager: { three, scene: new three.Scene() },
  };
  const projection = new MapProjectionTerrain(gm);
  const pieces = [];
  let merged;
  try {
    const cutaway = createInteriorCutaway(gm);
    pieces.push(
      new TerrainVolumeMeshBuilder().build({
        geometry: cutaway
          ? cutaway.query(reference, map, reference.getPartition(), { includeFloor: true })
          : reference,
        three,
        worldUnitsPerFoot: map.grid.tileWorldSize / 5,
        recordRoofSurfaces: true,
        ...(footprint
          ? {
              clipFace: (source, points) => clipPlannedInteriorFace(map, footprint, source, points),
            }
          : {}),
        ...getMapTerrainAppearance(world, map),
      })
    );
    if (map.base !== 'floor') {
      const clipped = clipFloorSurfaceOverlap(pieces[0], { world, map, three, visibleMapIds });
      if (clipped !== pieces[0]) pieces[0].dispose();
      pieces[0] = clipped;
    }
    const exterior = buildExteriorCavernWallGeometry({
      world,
      map,
      three,
      recordRoofSurfaces: true,
    });
    if (exterior) pieces.push(exterior);

    projection.update({ id: observer.id, mapId: observer.mapId, world: observer.pose.world }, []);
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    gm.threeSceneManager.scene.traverseVisible((object) => {
      if (object.isMesh) pieces.push(object.geometry.clone().applyMatrix4(object.matrixWorld));
    });
    for (const geometry of pieces) {
      if (geometry.getAttribute('roofSurface')) continue;
      geometry.setAttribute(
        'roofSurface',
        new three.Float32BufferAttribute(
          new Float32Array(geometry.getAttribute('position').count),
          1
        )
      );
    }
    merged = mergeGeometries(pieces);
    if (!merged) throw new Error('The player terrain surfaces could not be combined');
    if (map.id === observer.mapId && map.base === 'floor') return merged;
    const toCampaign = projection._transform(map);
    const scale = 5 / map.grid.tileWorldSize;
    toCampaign.scale(new three.Vector3(scale, scale, scale));
    const visible = new TerrainSightMask({
      three,
      observerFeet: world.toCampaignPosition(observer.mapId, observer.pose.world),
      obstacles: obstacles.filter((obstacle) => obstacle.layerId !== 'roof'),
    }).apply(merged, {
      toCampaign,
      allowBackfacesFor: 'roofSurface',
      ignoreObstaclesFor: 'roofSurface',
    });
    merged.dispose();
    merged = null;
    return visible;
  } catch (error) {
    merged?.dispose();
    throw error;
  } finally {
    for (const geometry of pieces) geometry.dispose();
    projection.dispose();
  }
}

function logicalSightMask(three, observerFeet, obstacles, mask) {
  if (!mask) return new TerrainSightMask({ three, observerFeet, obstacles });
  if (
    mask.three !== three ||
    !mask.eye ||
    ['x', 'y', 'z'].some(
      (axis) => Math.abs(mask.eye[axis] - observerFeet[axis] - (axis === 'y' ? 4 : 0)) > 1e-6
    )
  )
    throw new Error('A connected-room sight mask requires the same observer');
  mask.setObstacles(obstacles, { preserveShadows: true });
  return mask;
}

export function logicalPassageViewTransforms({ world, observer, sight, three }) {
  const source = world.getMap(observer.mapId);
  const target = world.getMap(sight.targetMapId);
  const observerFeet = world.toCampaignPosition(source.id, observer.pose.world);
  const targetScale = 5 / target.grid.tileWorldSize;
  const angle = (-source.quarterTurns * Math.PI) / 2;
  const toCampaign = new three.Matrix4()
    .makeRotationY(angle)
    .scale(new three.Vector3(targetScale, targetScale, targetScale))
    .setPosition(sight.virtualOrigin.x, sight.virtualOrigin.y, sight.virtualOrigin.z);
  const sourceScale = source.grid.tileWorldSize / 5;
  const toView = new three.Matrix4()
    .makeScale(sourceScale, sourceScale, sourceScale)
    .multiply(new three.Matrix4().makeRotationY(-angle))
    .multiply(
      new three.Matrix4().makeTranslation(
        -source.originFeet.x,
        -source.originFeet.y,
        -source.originFeet.z
      )
    )
    .multiply(toCampaign);
  return { observerFeet, toCampaign, toView };
}

export function buildLogicalPassageTerrainView({
  world,
  observer,
  sight,
  three,
  mask = null,
  geometryCache = null,
}) {
  if (geometryCache !== null && !(geometryCache instanceof Map))
    throw new Error('Connected-room terrain requires a valid geometry cache');
  const target = world.getMap(sight.targetMapId);
  const { observerFeet, toCampaign, toView } = logicalPassageViewTransforms({
    world,
    observer,
    sight,
    three,
  });
  let geometry = geometryCache?.get(target.id);
  if (!geometry) {
    const reference = world.getMapGeometry(target.id);
    const footprint = interiorFootprint(target, reference);
    geometry = new TerrainVolumeMeshBuilder().build({
      geometry: reference,
      three,
      worldUnitsPerFoot: target.grid.tileWorldSize / 5,
      ...(footprint
        ? {
            clipFace: (source, points) =>
              clipPlannedInteriorFace(target, footprint, source, points),
          }
        : {}),
      ...getMapTerrainAppearance(world, target),
    });
    const exterior = buildExteriorCavernWallGeometry({ world, map: target, three });
    if (exterior) {
      const merged = mergeGeometries([geometry, exterior]);
      geometry.dispose();
      exterior.dispose();
      if (!merged) throw new Error('The connected cavern walls could not be combined');
      geometry = merged;
    }
    geometryCache?.set(target.id, geometry);
  }
  try {
    return logicalSightMask(three, observerFeet, sight.obstacles, mask).apply(geometry, {
      toCampaign,
      toView,
      clipPlanes: sight.clipPlanes,
    });
  } finally {
    if (!geometryCache) geometry.dispose();
  }
}

export function isLogicalPassageOpeningVisible({ world, observer, sight, three, mask = null }) {
  const { opening } = sight;
  const observerFeet = world.toCampaignPosition(observer.mapId, observer.pose.world);
  const plane = (opening.inside ? observerFeet.y + 4 : opening.plane) + opening.direction * 0.001;
  const corners =
    opening.axis === 'y'
      ? [
          { x: opening.minX, y: plane, z: opening.minZ },
          { x: opening.maxX, y: plane, z: opening.minZ },
          { x: opening.maxX, y: plane, z: opening.maxZ },
          { x: opening.minX, y: plane, z: opening.maxZ },
        ]
      : [
          [opening.minAlong, opening.floor],
          [opening.maxAlong, opening.floor],
          [opening.maxAlong, opening.floor + 8],
          [opening.minAlong, opening.floor + 8],
        ].map(([along, y]) => ({ [opening.axis]: plane, [opening.along]: along, y }));
  const [a, b, c, d] = corners;
  const geometry = new three.BufferGeometry();
  geometry.setAttribute(
    'position',
    new three.Float32BufferAttribute(
      [a, b, c, a, c, d].flatMap((point) => [point.x, point.y, point.z]),
      3
    )
  );
  geometry.setAttribute('doubleSided', new three.Float32BufferAttribute(Array(6).fill(1), 1));
  let visible;
  try {
    visible = logicalSightMask(three, observerFeet, sight.obstacles, mask).apply(geometry, {
      clipPlanes: sight.clipPlanes,
      allowBackfacesFor: 'doubleSided',
    });
    return visible.getAttribute('position').count > 0;
  } finally {
    geometry.dispose();
    visible?.dispose();
  }
}
