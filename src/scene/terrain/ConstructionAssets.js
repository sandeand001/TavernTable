import {
  BUILDING_SIDES,
  buildingFeetToLocal,
  buildingExteriorDoorLocalPoint,
  buildingLevelElevation,
  buildingLevels,
  buildingLocalToFeet,
  buildingWallApertures,
  buildingWallPoint,
  isHearthfoldJettyBuilding,
  isHearthfoldNativeExtraVolume,
  isHearthfoldSmithyRenderedVolume,
} from '../../terrain/BuildingModel.js';
import { getConstructionAppearance } from '../../config/biome/ConstructionPalettes.js';
import {
  HEARTHFOLD_BUILDING_WALLS,
  HEARTHFOLD_CARPENTER_KIT,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_DUNGEON_WALL,
  HEARTHFOLD_HERBALIST_KIT,
  HEARTHFOLD_LOG_HOME_KIT,
  HEARTHFOLD_SMITHY_KIT,
  HEARTHFOLD_SMITHY_VERSION,
  HEARTHFOLD_TAVERN_VERSION,
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
} from '../../config/assets/HearthfoldAssets.js';
import { getBiomeSceneryAsset } from '../../config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_GATEHOUSE_ROOF } from '../../config/assets/HearthfoldGatehouseRoof.js';
import { isHearthfoldVillageRenderedVolume } from '../../terrain/HearthfoldVillageModel.js';
import {
  HEARTHFOLD_VILLAGE_KIT,
  HEARTHFOLD_VILLAGE_SUPPORT,
  getHearthfoldVillageSupport,
} from '../../config/assets/HearthfoldVillageAssets.js';
import { interiorAreaBoundary, interiorAreaContains } from '../../campaigns/InteriorAreaShape.js';
import { structureRuinCuts, structureVolumes } from '../../terrain/ConstructionBlueprints.js';
import {
  hearthfoldBuildingModules,
  isHearthfoldBuilding,
} from '../../terrain/generation/HearthfoldCottage.js';
import { interiorFootprint } from './InteriorFootprint.js';
import {
  createAuthoredModelAnimation,
  createPlaceableModelGeometry,
} from './placeableModelGeometry.js';
import {
  isHearthfoldCityWall,
  hearthfoldCityWallParts,
  hearthfoldWallRunLayouts,
} from '../../terrain/HearthfoldCityWalls.js';
import TerrainSightMask from './TerrainSightMask.js';
import { volumeCell, volumeIntervalAt } from '../../terrain/TerrainVolumeShape.js';

const VILLAGE_FACADE = 'source-medieval-wall-door';

export function publicNativeBuildingModelsReady(map, pool) {
  const expected = map.terrain.placeables.filter(
    ({ type, modelKey }) =>
      type === 'path' && getBiomeSceneryAsset(modelKey)?.kind === 'construction-piece'
  );
  const kits = [
    HEARTHFOLD_COTTAGE_KIT,
    HEARTHFOLD_LOG_HOME_KIT,
    HEARTHFOLD_VILLAGE_SHOP_KIT,
    HEARTHFOLD_TOWNHOUSE_KIT,
    HEARTHFOLD_HERBALIST_KIT,
    HEARTHFOLD_CHAPEL_KIT,
  ];
  const home =
    expected.some(({ modelKey }) =>
      [HEARTHFOLD_COTTAGE_KIT.floor, HEARTHFOLD_CHAPEL_KIT.floor].includes(modelKey)
    ) &&
    kits.some(
      (kit) =>
        expected.some(({ modelKey }) => modelKey === kit.wall) &&
        expected.some(({ modelKey }) => modelKey === kit.windowWall)
    );
  const smithy = [HEARTHFOLD_SMITHY_KIT.base, HEARTHFOLD_SMITHY_KIT.quench].every((key) =>
    expected.some(({ modelKey }) => modelKey === key)
  );
  const nativeVillage = expected.some(({ modelKey }) =>
    [
      HEARTHFOLD_VILLAGE_KIT.cargoDoor,
      HEARTHFOLD_VILLAGE_KIT.rotundaBase,
      HEARTHFOLD_VILLAGE_KIT.apseWall,
      HEARTHFOLD_VILLAGE_KIT.cairn,
      HEARTHFOLD_VILLAGE_KIT.watchRoofless,
      HEARTHFOLD_VILLAGE_KIT.lookoutRoofless,
      HEARTHFOLD_VILLAGE_KIT.gateFrame,
      HEARTHFOLD_GATEHOUSE_ROOF.baseModelKey,
      ...Object.values(HEARTHFOLD_VILLAGE_SUPPORT)
        .map((profile) => profile.sourceShell)
        .filter(Boolean),
    ].includes(modelKey)
  );
  if (!home && !smithy && !nativeVillage) return false;
  const counts = (entries) =>
    entries.reduce((result, { modelKey }) => {
      result.set(modelKey, (result.get(modelKey) || 0) + 1);
      return result;
    }, new Map());
  const needed = counts(expected);
  const available = counts(
    [...(pool?._metadata?.values() || [])].flatMap((entries) =>
      [...entries.values()].map(({ source }) => source)
    )
  );
  return [...needed].every(([modelKey, count]) => (available.get(modelKey) || 0) >= count);
}

export function hearthfoldSmithyReady(map, assets, pool) {
  if (map?.building)
    return !!(
      assets?.userData.replacements?.some(
        (replacement) =>
          replacement.nativeInterior === true &&
          replacement.structureId === map.building.structureId
      ) &&
      [HEARTHFOLD_SMITHY_KIT.base, HEARTHFOLD_SMITHY_KIT.quench].every((key) =>
        assets.getObjectByName(`ConstructionAsset:${map.building.structureId}:${key}`)
      )
    );
  return !!(
    map?.floorContext &&
    map.terrain.placeables.some(({ modelKey }) => modelKey === HEARTHFOLD_SMITHY_KIT.base) &&
    publicNativeBuildingModelsReady(map, pool)
  );
}

export function hearthfoldTownhouseStairReady(map, assets, pool) {
  const modelKey = HEARTHFOLD_TOWNHOUSE_KIT.stairs;
  if (map?.building)
    return !!(
      assets?.userData.replacements?.some(
        (replacement) =>
          replacement.nativeInterior === true &&
          replacement.structureId === map.building.structureId
      ) && assets.getObjectByName(`ConstructionAsset:${map.building.structureId}:${modelKey}`)
    );
  if (
    !map?.floorContext ||
    !map.terrain.placeables.some(
      (placement) => placement.type === 'path' && placement.modelKey === modelKey
    )
  )
    return false;
  return [...(pool?._metadata?.values() || [])].some((entries) =>
    [...entries.values()].some(
      ({ source }) => source?.type === 'path' && source.modelKey === modelKey
    )
  );
}

export function hearthfoldInnGuestWallsReady(map, assets, pool) {
  const modelKey = HEARTHFOLD_CARPENTER_KIT.barnWall;
  if (map?.building)
    return !!(
      map.building.floor === 1 &&
      assets?.userData.replacements?.some(
        (replacement) =>
          replacement.nativeInterior === true &&
          replacement.structureId === map.building.structureId
      ) &&
      assets.getObjectByName(`ConstructionAsset:${map.building.structureId}:${modelKey}`)
    );
  return !!(
    map?.floorContext &&
    map.terrain.placeables.some(({ modelKey: key }) => key === modelKey) &&
    map.terrain.placeables.some(({ modelKey: key }) => key === HEARTHFOLD_TOWNHOUSE_KIT.stairs) &&
    publicNativeBuildingModelsReady(map, pool)
  );
}

export function hearthfoldChapelFloorReady(map, assets, pool) {
  const modelKey = HEARTHFOLD_CHAPEL_KIT.floor;
  if (map?.building)
    return !!(
      assets?.userData.replacements?.some(
        (replacement) =>
          replacement.nativeInterior === true &&
          replacement.structureId === map.building.structureId
      ) && assets.getObjectByName(`ConstructionAsset:${map.building.structureId}:${modelKey}`)
    );
  return !!(
    map?.floorContext &&
    map.terrain.placeables.some(({ modelKey: key }) => key === modelKey) &&
    publicNativeBuildingModelsReady(map, pool)
  );
}

export function hearthfoldVillageDeckReady(map, assets, pool) {
  const keys = [HEARTHFOLD_VILLAGE_KIT.watchRoofless, HEARTHFOLD_VILLAGE_KIT.lookoutRoofless];
  if (map?.building)
    return !!(
      assets?.userData.replacements?.some(
        (entry) => entry.nativeInterior && entry.structureId === map.building.structureId
      ) &&
      keys.some((key) =>
        assets.getObjectByName(`ConstructionAsset:${map.building.structureId}:${key}`)
      )
    );
  return !!(
    map?.floorContext &&
    map.terrain.placeables.some(({ modelKey }) => keys.includes(modelKey)) &&
    publicNativeBuildingModelsReady(map, pool)
  );
}
const VILLAGE_WALL_PANEL = 'source-medieval-wall-straight';
const DUNGEON_WALL = 'source-dungeon-wall';
const DUNGEON_WALL_MODULE_FEET = 10;
const ROOF_OVERHANG_FEET = 1.25;
const FACADE_OFFSET_FEET = 0.02;
const WALL_PANEL_DEPTH_FEET = 0.65;
const WALL_PANEL_WIDTH_FEET = 6.4;
// Outer top plank of Wall_Plaster_Straight, in story fractions and texture coordinates.
const FASCIA = Object.freeze({ bottom: 0.92337, top: 0.9981, vBottom: 0.11726, vTop: 0.00383 });
const EPSILON = 1e-6;
const SIDE_YAW = Object.freeze({ south: 0, north: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 });
const VILLAGE_MODULES = Object.freeze([
  VILLAGE_WALL_PANEL,
  'source-medieval-roof',
  'source-medieval-roof-front',
  'source-medieval-balcony',
]);
const wallPatchGeometry = new WeakMap();
const sideSpan = (spec, side) =>
  side === 'north' || side === 'south' ? spec.lengthFeet : spec.widthFeet;

function rootBounds(three, model) {
  model.updateMatrixWorld(true);
  return new three.Box3().setFromObject(model, true);
}

export function isVillageExterior(spec) {
  const hearthfold = Object.values(HEARTHFOLD_BUILDING_WALLS).includes(
    spec.appearance?.facadeModelKey
  );
  return (
    spec.kind === 'building' &&
    (hearthfold || (!spec.ruined && spec.appearance?.facadeModelKey === VILLAGE_FACADE))
  );
}

export function isDungeonWall(spec) {
  return (
    spec.kind === 'wall' &&
    spec.style === 'plain' &&
    !spec.ruined &&
    !spec.wallStairs &&
    (!spec.openingShape || spec.openingShape === 'rectangular') &&
    [DUNGEON_WALL, HEARTHFOLD_DUNGEON_WALL].includes(spec.appearance?.facadeModelKey)
  );
}

export function isHearthfoldWall(spec) {
  return (
    spec.kind === 'wall' &&
    !spec.ruined &&
    !spec.opening &&
    !spec.wallStairs &&
    Object.values(HEARTHFOLD_BUILDING_WALLS).includes(spec.appearance?.facadeModelKey)
  );
}

export function plannedDungeonWallSpec(spec, geometry) {
  const match = spec?.id?.match(/^(.*):wall:(north|east|south|west)$/);
  if (!match || !isDungeonWall(spec)) return spec;
  const volumes = geometry.save().volumes;
  const wall = volumes.find((volume) => volume.id === spec.id && volume.structureId === spec.id);
  if (!wall) return spec;
  const axis = ['north', 'south'].includes(match[2]) ? 'x' : 'z';
  const center = axis === 'x' ? spec.xFeet : spec.zFeet;
  const visualOpenings = volumes
    .filter(
      (volume) =>
        volume.operation === 'subtract' &&
        volume.source === 'generated' &&
        volume.id.startsWith(`${match[1]}:opening:`) &&
        ['x', 'y', 'z'].every(
          (key) =>
            volume.bounds.min[key] < wall.bounds.max[key] - EPSILON &&
            volume.bounds.max[key] > wall.bounds.min[key] + EPSILON
        )
    )
    .map(({ bounds }) => ({
      low: Math.max(-spec.lengthFeet / 2, bounds.min[axis] - center),
      high: Math.min(spec.lengthFeet / 2, bounds.max[axis] - center),
      bottom: Math.max(0, bounds.min.y - spec.baseFeet),
      top: Math.min(spec.heightFeet, bounds.max.y - spec.baseFeet),
    }));
  return { ...spec, visualOpenings };
}

export function plannedDungeonShapeWallSpecs(map, geometry) {
  if (map?.grid?.plannedInterior !== true || map.terrain.biome !== 'dungeon') return [];
  const footprint = interiorFootprint(map, geometry);
  if (!footprint?.shapes) return [];
  const volumes = geometry.save().volumes;
  const wall = volumes.find(
    (volume) =>
      volume.operation === 'add' &&
      volume.source === 'generated' &&
      volume.id.endsWith(':shape:wall')
  );
  if (!wall) throw new Error('The planned Dungeon room is missing its shaped wall');
  const prefix = wall.id.slice(0, -'shape:wall'.length);
  const area = {
    widthFeet: map.grid.cols * 5,
    depthFeet: map.grid.rows * 5,
    shape: {
      parts: footprint.shapes.map((shape) =>
        shape.kind === 'circle'
          ? {
              kind: 'circle',
              xFeet: shape.x - shape.radius,
              zFeet: shape.z - shape.radius,
              widthFeet: shape.radius * 2,
              depthFeet: shape.radius * 2,
            }
          : {
              kind: 'rectangle',
              xFeet: shape.minX,
              zFeet: shape.minZ,
              widthFeet: shape.maxX - shape.minX,
              depthFeet: shape.maxZ - shape.minZ,
            }
      ),
    },
  };
  const openings = volumes.filter(
    (volume) => volume.operation === 'subtract' && volume.id.startsWith(`${prefix}opening:`)
  );
  const segments = [];
  let previous = null;
  for (const [x1, z1, x2, z2] of interiorAreaBoundary(area)) {
    if (
      openings.some(
        ({ bounds }) =>
          Math.max(x1, x2) >= bounds.min.x - EPSILON &&
          Math.min(x1, x2) <= bounds.max.x + EPSILON &&
          Math.max(z1, z2) >= bounds.min.z - EPSILON &&
          Math.min(z1, z2) <= bounds.max.z + EPSILON
      )
    ) {
      previous = null;
      continue;
    }
    const dx = x2 - x1;
    const dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const px = previous?.x2 - previous?.x1;
    const pz = previous?.z2 - previous?.z1;
    const previousLength = Math.hypot(px, pz);
    if (
      previous &&
      Math.hypot(previous.x2 - x1, previous.z2 - z1) < EPSILON &&
      previous.length + length <= DUNGEON_WALL_MODULE_FEET &&
      (px * dx + pz * dz) / (previousLength * length) > 0.99
    ) {
      previous.x2 = x2;
      previous.z2 = z2;
      previous.length += length;
    } else {
      previous = { x1, z1, x2, z2, length };
      segments.push(previous);
    }
  }
  const isWall = (x, z) =>
    x >= 0 &&
    z >= 0 &&
    x < area.widthFeet &&
    z < area.depthFeet &&
    geometry
      .getSolidSpansAt(x, z)
      .some((span) => span.id === wall.id && span.top > wall.bounds.min.y);
  const appearance = {
    ...getConstructionAppearance('dungeon', map.terrain.seed),
    facadeModelKey: DUNGEON_WALL,
  };
  return segments.flatMap(({ x1, z1, x2, z2 }, index) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const lengthFeet = Math.hypot(dx, dz);
    const x = (x1 + x2) / 2;
    const z = (z1 + z2) / 2;
    let nx = -dz / lengthFeet;
    let nz = dx / lengthFeet;
    if (!interiorAreaContains(area, x + nx * 0.5, z + nz * 0.5)) {
      nx = -nx;
      nz = -nz;
    }
    const inside = isWall(x + nx * 0.5, z + nz * 0.5);
    const outside = isWall(x - nx * 0.5, z - nz * 0.5);
    if (!inside && !outside) return [];
    const direction = inside ? 1 : -1;
    return [
      {
        id: `${prefix}shape:detail:${index + 1}`,
        kind: 'wall',
        style: 'plain',
        source: 'generated',
        xFeet: x + nx * direction * 0.5,
        zFeet: z + nz * direction * 0.5,
        baseFeet: wall.bounds.min.y,
        heightFeet: wall.bounds.max.y - wall.bounds.min.y,
        lengthFeet,
        widthFeet: 1.02,
        angleRadians: Math.atan2(dz, dx),
        appearance,
      },
    ];
  });
}

export function clipConstructionReplacementFace({ source, points, replacements } = {}) {
  if (
    typeof source?.id === 'string' &&
    replacements?.some(
      (entry) =>
        entry.volumeIds?.includes(source.id) ||
        (entry.nativeInterior &&
          entry.nativeVolumePrefix &&
          source.id.startsWith(entry.nativeVolumePrefix))
    )
  )
    return [];
  if (!source?.structureId) return [points];
  const replacement = replacements?.find((entry) => entry.structureId === source.structureId);
  if (!replacement?.fullExterior) return [points];
  const spec = replacement.spec;
  if (isHearthfoldCityWall(spec)) return source.id.includes('-native-cap-') ? [points] : [];
  if (isHearthfoldVillageRenderedVolume(spec, source.id)) return [];
  if (
    (isHearthfoldJettyBuilding(spec) ||
      [HEARTHFOLD_TAVERN_VERSION, HEARTHFOLD_CHAPEL_VERSION].includes(spec.appearance?.kit)) &&
    (source.id === `${spec.id}-shell` || isHearthfoldNativeExtraVolume(source.id, spec.id))
  )
    return [];
  if (
    spec.appearance?.kit === HEARTHFOLD_SMITHY_VERSION &&
    isHearthfoldSmithyRenderedVolume(source.id, spec.id)
  )
    return [];
  if (isDungeonWall(spec))
    return source.id === `${spec.id}-wall` || source.id === spec.id ? [] : [points];
  if (isHearthfoldWall(spec)) {
    if (source.id !== `${spec.id}-wall`) return [points];
    const local = points.map((point) =>
      buildingFeetToLocal(
        spec,
        Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point
      )
    );
    return [-1, 1].some((sign) =>
      local.every((point) => Math.abs(point.z - (sign * spec.widthFeet) / 2) < 1e-5)
    )
      ? []
      : [points];
  }
  if (source.layerId === 'roof' && spec.building?.roof === 'gable' && !replacement.preserveRoof)
    return [];
  if (source.layerId === 'balcony' && replacement.replaceRails && source.id.endsWith('-rail'))
    return [];
  if (source.id !== `${spec.id}-shell`) return [points];
  // Keep the inner shell, window/door reveals and structural caps. Only the outer faces are clad.
  const local = points.map((point) =>
    buildingFeetToLocal(
      spec,
      Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point
    )
  );
  const outer = (axis, value) => local.every((point) => Math.abs(point[axis] - value) < 1e-5);
  return ['x', 'z'].some((axis) =>
    [-1, 1].some((sign) =>
      outer(axis, (sign * (axis === 'x' ? spec.lengthFeet : spec.widthFeet)) / 2)
    )
  )
    ? []
    : [points];
}

function instanceRepeatedMeshes(three, group) {
  if (!three.InstancedMesh) return;
  group.updateMatrixWorld(true);
  const buckets = new Map();
  const materialIds = new WeakMap();
  let nextMaterialId = 1;
  for (const root of group.children) {
    if (root.userData.animatedConstruction === true) continue;
    root.traverse((child) => {
      if (!child.isMesh || !child.geometry || !child.material) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      if (materials.some((material) => !material)) return;
      const ids = materials.map((material) => {
        let id = materialIds.get(material);
        if (!id) {
          id = nextMaterialId++;
          materialIds.set(material, id);
        }
        return id;
      });
      const roofCutawayId = root.userData.roofCutawayId;
      const key = `${child.geometry.uuid}:${ids.join(',')}:${roofCutawayId ?? ''}`;
      const bucket = buckets.get(key) ?? {
        geometry: child.geometry,
        material: child.material,
        key,
        meshes: [],
        roofCutawayId,
      };
      bucket.meshes.push(child);
      buckets.set(key, bucket);
    });
  }
  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) continue;
    const instanced = new three.InstancedMesh(
      bucket.geometry,
      bucket.material,
      bucket.meshes.length
    );
    instanced.name = `InstancedConstructionAsset:${bucket.key}`;
    instanced.castShadow = bucket.meshes.some((mesh) => mesh.castShadow);
    instanced.receiveShadow = bucket.meshes.some((mesh) => mesh.receiveShadow);
    instanced.raycast = () => {};
    instanced.userData.structureIds = bucket.meshes.map(
      (mesh) => mesh.userData.structureId ?? mesh.parent?.userData.structureId
    );
    if (bucket.roofCutawayId) instanced.userData.roofCutawayId = bucket.roofCutawayId;
    bucket.meshes.forEach((mesh, index) => {
      instanced.setMatrixAt(index, mesh.matrixWorld);
      mesh.visible = false;
    });
    instanced.instanceMatrix.needsUpdate = true;
    group.add(instanced);
  }
}

export function releaseConstructionAssets(group) {
  group?._stopConstructionAnimation?.();
  for (const { mixer, model } of group?._constructionMotion ?? []) {
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
  }
  if (group) group._constructionMotion = [];
  if (group) group._roofCutaways = [];
  if (group) group._portcullisAssets = [];
  group?.traverse((node) => {
    if (node.isInstancedMesh) node.dispose();
    if (node.userData.ownedConstructionGeometry) node.geometry.dispose();
  });
  group?.removeFromParent();
}

function outdoorRoofRegions(spec) {
  if (!getHearthfoldVillageSupport(spec)?.exteriorOnly && spec.building?.nativeRoofAccess !== 1)
    return [];
  const floor =
    spec.building?.nativeRoofAccess === 1
      ? structureVolumes(spec).find((volume) => volume.id === `${spec.id}-native-roof-house-floor`)
      : null;
  const regions = [];
  const overlaps = (a, b) =>
    a.min.x <= b.max.x + 1e-6 &&
    a.max.x >= b.min.x - 1e-6 &&
    a.min.z <= b.max.z + 1e-6 &&
    a.max.z >= b.min.z - 1e-6;
  for (const volume of structureVolumes(spec).filter(
    (volume) => volume.layerId === 'roof' && volume.operation === 'add'
  )) {
    const roof = { volume, cell: volumeCell(volume) };
    const connected = regions.filter((region) =>
      region.roofs.some((other) => overlaps(volume.bounds, other.volume.bounds))
    );
    if (!connected.length) regions.push({ roofs: [roof] });
    else {
      connected[0].roofs.push(roof, ...connected.slice(1).flatMap((region) => region.roofs));
      for (const other of connected.slice(1)) regions.splice(regions.indexOf(other), 1);
    }
  }
  return regions.map((region, index) => ({
    ...region,
    id: `${spec.id}:roof:${index}`,
    objects: [],
    ...(floor ? { floor: { volume: floor, cell: volumeCell(floor) } } : {}),
  }));
}

function updateOutdoorRoofCutaways(group, gm) {
  if (!gm || !group._roofCutaways?.length) return;
  const selected =
    gm.token3DAdapter?.getSelectedToken?.() ??
    gm.placedTokens?.find((token) => token.id === gm.campaignView?.focusTokenId);
  let point = null;
  if (selected && !gm.campaignViewBusy && !gm.campaignMapFailure) {
    const sourceId = selected.mapId ?? gm.campaignMapId,
      world = gm.campaignWorld;
    if (!world || sourceId === gm.campaignMapId) point = selected.world;
    else if (world.sharesLocation(sourceId, gm.campaignMapId))
      point = world.toMapPosition(
        gm.campaignMapId,
        world.toCampaignPosition(sourceId, selected.world)
      );
    if (point) {
      if (!['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis])))
        throw new Error('Roof cutaway requires a finite selected creature position');
      const unit = gm.spatial.tileWorldSize / 5;
      point = { x: point.x / unit, y: point.y / unit, z: point.z / unit };
    }
  }
  for (const region of group._roofCutaways) {
    const floor =
      point && region.floor
        ? volumeIntervalAt(region.floor.volume, region.floor.cell, point.x, point.z)
        : null;
    const hidden =
      !!point &&
      (!region.floor || (floor && point.y >= floor.top - 1e-5)) &&
      region.roofs.some(({ volume, cell }) => {
        const interval = volumeIntervalAt(volume, cell, point.x, point.z);
        return interval && interval.bottom > point.y + 1e-5;
      });
    for (const object of region.objects) object.visible = !hidden;
  }
}

export function inheritPortcullisAnimationState(previous, next) {
  for (const entry of next?._portcullisAssets ?? []) {
    const prior = previous?._portcullisAssets?.find(
      (candidate) =>
        candidate.specId === entry.specId &&
        candidate.entryId === entry.entryId &&
        candidate.raisedY === entry.raisedY &&
        candidate.drop === entry.drop &&
        ['x', 'y', 'z'].every((axis) => candidate.center[axis] === entry.center[axis])
    );
    if (!prior || prior.open === undefined) continue;
    entry.open = prior.open;
    entry.frameTimestamp = prior.frameTimestamp;
    entry.model.position.y = prior.model.position.y;
    entry.motion = prior.motion ? { ...prior.motion } : null;
  }
}

function advancePortcullis(entry, open, timestamp) {
  // Snapshot rebuilding can block frames; do not skip the gate's visible travel afterward.
  const delta = Math.min(100, Math.max(0, timestamp - (entry.frameTimestamp ?? timestamp)));
  entry.frameTimestamp = timestamp;
  const target = entry.raisedY - (open ? 0 : entry.drop);
  if (entry.open === undefined) {
    entry.open = open;
    entry.model.position.y = target;
    return;
  }
  if (entry.motion) {
    entry.motion.elapsed += delta;
    const progress = Math.min(1, entry.motion.elapsed / entry.motion.duration);
    entry.model.position.y = entry.motion.from + (entry.motion.to - entry.motion.from) * progress;
    if (progress === 1) entry.motion = null;
  }
  if (entry.open !== open) {
    entry.open = open;
    const duration = (Math.abs(target - entry.model.position.y) / entry.drop) * 1500;
    if (duration < 1e-6) {
      entry.model.position.y = target;
      entry.motion = null;
    } else entry.motion = { from: entry.model.position.y, to: target, elapsed: 0, duration };
  }
}

export function advanceConstructionAnimations(group, timestamp, gameManager = null) {
  if (!Number.isFinite(timestamp))
    throw new Error('Construction animation needs a frame timestamp');
  for (const { mixer } of group?._constructionMotion ?? []) mixer.setTime(timestamp / 1000);
  updateOutdoorRoofCutaways(group, gameManager);
  if (group?._portcullisAssets?.length && gameManager?.campaignWorld) {
    const world = gameManager.campaignWorld;
    const mapId = gameManager.campaignMapId;
    const doors = world.getLogicalPassages(mapId);
    for (const entry of group._portcullisAssets) {
      if (entry.physical) {
        if (entry.world !== world || entry.revision !== world.mapRevision) {
          entry.world = world;
          entry.revision = world.mapRevision;
          entry.door = world.getConnections(mapId).find(({ id }) => id === entry.doorId);
        }
        if (entry.door) advancePortcullis(entry, entry.door.open, timestamp);
        continue;
      }
      const door = doors.find(
        (door) =>
          door.kind === 'door' &&
          typeof door.open === 'boolean' &&
          ((entry.doorId && entry.doorId === door.id) ||
            (door.building?.structureId === entry.specId &&
              (door.building.entryId ?? 'main') === entry.entryId) ||
            (door.door?.mechanism === 'portcullis' &&
              ['x', 'y', 'z'].every(
                (axis) => Math.abs(door.door.center[axis] - entry.center[axis]) < 1e-5
              )))
      );
      if (door) advancePortcullis(entry, door.open, timestamp);
    }
  }
}

function animatedConstructionModel(three, source, asset, group) {
  const animation = createAuthoredModelAnimation(three, source, asset);
  const { model } = animation;
  model.userData.animatedConstruction = true;
  group._constructionMotion ??= [];
  group._constructionMotion.push(animation);
  return model;
}

function seatModel(three, model, point, worldUnitsPerFoot) {
  const placed = rootBounds(three, model);
  model.position.x += point.x * worldUnitsPerFoot - (placed.min.x + placed.max.x) / 2;
  model.position.y += point.y * worldUnitsPerFoot - placed.min.y;
  model.position.z += point.z * worldUnitsPerFoot - (placed.min.z + placed.max.z) / 2;
}

function placeRoof({ three, model, spec, worldUnitsPerFoot }) {
  const source = rootBounds(three, model);
  const size = {
    x: source.max.x - source.min.x,
    y: source.max.y - source.min.y,
    z: source.max.z - source.min.z,
  };
  if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Village roof module has invalid source bounds');
  model.scale.multiply(
    new three.Vector3(
      ((spec.widthFeet + ROOF_OVERHANG_FEET * 2) * worldUnitsPerFoot) / size.x,
      ((spec.building?.roofRiseFeet ?? 5) * worldUnitsPerFoot) / size.y,
      ((spec.lengthFeet + ROOF_OVERHANG_FEET * 2) * worldUnitsPerFoot) / size.z
    )
  );
  model.rotation.y = Math.PI / 2 - spec.angleRadians;
  seatModel(
    three,
    model,
    {
      x: spec.xFeet,
      y: spec.baseFeet + spec.heightFeet,
      z: spec.zFeet,
    },
    worldUnitsPerFoot
  );
}

function addHearthfoldRoof({ group, three, source, spec, modelKey, worldUnitsPerFoot }) {
  const asset = getBiomeSceneryAsset(modelKey);
  const moduleSpan = 2 * asset?.unitScale;
  const size = rootBounds(three, source).getSize(new three.Vector3());
  if (
    asset?.kind !== 'roof-surface' ||
    !Number.isFinite(moduleSpan) ||
    moduleSpan <= 0 ||
    ![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0)
  )
    throw new Error(`Construction roof model "${modelKey}" has invalid source bounds`);
  const count = Math.ceil(spec.lengthFeet / 5);
  const width = spec.lengthFeet / count;
  for (const side of [-1, 1])
    for (let index = 0; index < count; index++) {
      const model = source.clone(true);
      model.scale.multiply(
        new three.Vector3(
          (width * worldUnitsPerFoot) / moduleSpan,
          (spec.building.roofRiseFeet * worldUnitsPerFoot) / moduleSpan,
          (side * spec.widthFeet * worldUnitsPerFoot) / (2 * moduleSpan)
        )
      );
      model.rotation.y = -spec.angleRadians;
      const origin = buildingLocalToFeet(spec, {
        x: -spec.lengthFeet / 2 + width * index,
        y: spec.heightFeet,
        z: (side * spec.widthFeet) / 2,
      });
      model.position.set(
        origin.x * worldUnitsPerFoot,
        origin.y * worldUnitsPerFoot,
        origin.z * worldUnitsPerFoot
      );
      addExteriorModule(group, model, spec, modelKey);
    }
}

function placeRoofEnd({ three, model, spec, worldUnitsPerFoot, end }) {
  const source = rootBounds(three, model);
  const size = {
    x: source.max.x - source.min.x,
    y: source.max.y - source.min.y,
    z: source.max.z - source.min.z,
  };
  if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Village gable-end module has invalid source bounds');
  const lap = 0.08;
  model.scale.multiply(
    new three.Vector3(
      (spec.widthFeet * worldUnitsPerFoot) / size.x,
      (spec.building.roofRiseFeet * worldUnitsPerFoot) / size.y,
      worldUnitsPerFoot / size.z
    )
  );
  model.rotation.y = end > 0 ? Math.PI / 2 - spec.angleRadians : -Math.PI / 2 - spec.angleRadians;
  const point = buildingLocalToFeet(spec, {
    // The gable belongs to the end wall. Only the tile roof extends to the overhang.
    x: (end * spec.lengthFeet) / 2,
    y: spec.heightFeet - lap,
    z: 0,
  });
  seatModel(three, model, point, worldUnitsPerFoot);
}

function placeBalconyRail({ three, model, spec, balcony, worldUnitsPerFoot, side }) {
  const size = rootBounds(three, model).getSize(new three.Vector3());
  if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Village balcony railing has invalid source bounds');
  const front = side === 'front';
  const railDepth = 0.35;
  const inset = railDepth / 2;
  const span = sideSpan(spec, balcony.side);
  const along = front ? 0 : (side === 'left' ? -1 : 1) * (balcony.widthFeet / 2 - inset);
  const local = buildingWallPoint(
    spec,
    balcony.side,
    balcony.u + along / span,
    front ? balcony.depthFeet - inset : balcony.depthFeet / 2,
    buildingLevelElevation(spec, balcony.floor)
  );
  model.scale.multiply(
    new three.Vector3(
      ((front ? balcony.widthFeet : balcony.depthFeet) * worldUnitsPerFoot) / size.x,
      (3 * worldUnitsPerFoot) / size.y,
      (railDepth * worldUnitsPerFoot) / size.z
    )
  );
  const sideDirection = ['north', 'east'].includes(balcony.side) ? -1 : 1;
  model.rotation.y =
    SIDE_YAW[balcony.side] -
    spec.angleRadians +
    (front ? 0 : sideDirection * (side === 'left' ? -Math.PI / 2 : Math.PI / 2));
  seatModel(three, model, buildingLocalToFeet(spec, local), worldUnitsPerFoot);
}

function addExteriorModule(group, model, spec, modelKey) {
  model.userData.structureId = spec.id;
  model.userData.facadeModelKey = spec.appearance?.facadeModelKey;
  model.userData.renderOnly = true;
  model.name = `ConstructionAsset:${spec.id}:${modelKey}`;
  model.raycast = () => {};
  model.traverse((child) => {
    if (!child.isMesh) return;
    child.userData.structureId = spec.id;
    child.castShadow = true;
    child.receiveShadow = true;
    child.raycast = () => {};
  });
  group.add(model);
}

function addDungeonWall({ group, three, source, spec, worldUnitsPerFoot }) {
  const size = rootBounds(three, source).getSize(new three.Vector3());
  if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Dungeon wall module has invalid source bounds');
  const openingWidth = spec.openingWidthFeet ?? 7.5;
  const openingHeight = spec.openingHeightFeet ?? Math.min(8, spec.heightFeet - 1);
  const sideWidth = (spec.lengthFeet - openingWidth) / 2;
  let pieces;
  if (Array.isArray(spec.visualOpenings)) {
    pieces = [];
    const cuts = [
      ...new Set([
        -spec.lengthFeet / 2,
        spec.lengthFeet / 2,
        ...spec.visualOpenings.flatMap(({ low, high }) => [low, high]),
      ]),
    ].sort((a, b) => a - b);
    for (let index = 1; index < cuts.length; index++) {
      const low = cuts[index - 1];
      const high = cuts[index];
      if (high - low <= EPSILON) continue;
      const openings = spec.visualOpenings
        .filter((entry) => entry.low < high - EPSILON && entry.high > low + EPSILON)
        .sort((a, b) => a.bottom - b.bottom);
      let bottom = 0;
      for (const opening of openings) {
        if (opening.bottom > bottom + EPSILON)
          pieces.push({
            x: (low + high) / 2,
            y: bottom,
            width: high - low,
            height: opening.bottom - bottom,
          });
        bottom = Math.max(bottom, opening.top);
      }
      if (bottom < spec.heightFeet - EPSILON)
        pieces.push({
          x: (low + high) / 2,
          y: bottom,
          width: high - low,
          height: spec.heightFeet - bottom,
        });
    }
  } else {
    pieces = spec.opening
      ? [
          { x: -(openingWidth + sideWidth) / 2, y: 0, width: sideWidth, height: spec.heightFeet },
          { x: (openingWidth + sideWidth) / 2, y: 0, width: sideWidth, height: spec.heightFeet },
          {
            x: 0,
            y: openingHeight,
            width: openingWidth,
            height: spec.heightFeet - openingHeight,
          },
        ]
      : [{ x: 0, y: 0, width: spec.lengthFeet, height: spec.heightFeet }];
  }
  for (const piece of pieces) {
    const count = Math.ceil(piece.width / DUNGEON_WALL_MODULE_FEET);
    const width = piece.width / count;
    for (let index = 0; index < count; index++) {
      const model = source.clone(true);
      model.scale.multiply(
        new three.Vector3(
          (width * worldUnitsPerFoot) / size.x,
          (piece.height * worldUnitsPerFoot) / size.y,
          (spec.widthFeet * worldUnitsPerFoot) / size.z
        )
      );
      model.rotation.y = -spec.angleRadians;
      seatModel(
        three,
        model,
        buildingLocalToFeet(spec, {
          x: piece.x - piece.width / 2 + width * (index + 0.5),
          y: piece.y,
          z: 0,
        }),
        worldUnitsPerFoot
      );
      addExteriorModule(group, model, spec, spec.appearance.facadeModelKey);
    }
  }
}

async function loadVillageModules(modelAssetCache, strict) {
  const results = await Promise.allSettled(
    VILLAGE_MODULES.map(async (key) => [key, await modelAssetCache.getModel(key)])
  );
  // Finish sibling loads before surfacing a failure so an immediate retry is safe.
  const entries = results.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
  const missing = entries.filter(([, model]) => !model).map(([key]) => key);
  if (missing.length) {
    if (strict) throw new Error(`Missing construction models: ${missing.join(', ')}`);
    return null;
  }
  return Object.fromEntries(entries);
}

function prepareWallPanel(three, model) {
  const bounds = rootBounds(three, model);
  const size = bounds.getSize(new three.Vector3());
  let plaster, timber;
  model.traverse((node) => {
    if (node.isMesh && node.material?.name === 'MI_Plaster') plaster = node;
    if (node.isMesh && node.material?.name === 'MI_WoodTrim') timber = node;
  });
  if (!plaster || ![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Village wall module needs a measurable plaster surface');
  const plasterFace = new three.Box3().setFromObject(plaster, true).max.z;
  const scaleZ = WALL_PANEL_DEPTH_FEET / size.z;
  return {
    model,
    size,
    material: plaster.material,
    offset: FACADE_OFFSET_FEET - (plasterFace - (bounds.min.z + bounds.max.z) / 2) * scaleZ,
    fascia: timber
      ? {
          material: timber.material,
          offset: FACADE_OFFSET_FEET + (bounds.max.z - plasterFace) * scaleZ,
        }
      : null,
  };
}

function ruinApertures(spec) {
  const result = [];
  for (const { min, max } of structureRuinCuts(spec))
    for (const side of BUILDING_SIDES) {
      const horizontal = side === 'north' || side === 'south';
      const along = horizontal ? 'x' : 'z';
      const across = horizontal ? 'z' : 'x';
      const sign = side === 'north' || side === 'west' ? -1 : 1;
      const plane = (sign * (horizontal ? spec.widthFeet : spec.lengthFeet)) / 2;
      if (min[across] > plane || max[across] < plane) continue;
      const span = sideSpan(spec, side);
      const end = span / 2 + FACADE_OFFSET_FEET;
      const low = Math.max(-end, min[along]);
      const high = Math.min(end, max[along]);
      if (high <= low) continue;
      result.push({
        side,
        u: 0.5 + (low + high) / (2 * span),
        widthFeet: high - low,
        bottom: min.y - spec.baseFeet,
        top: max.y - spec.baseFeet,
      });
    }
  return result;
}

function addWallSide({ group, three, panel, spec, side, levels, apertures, worldUnitsPerFoot }) {
  const span = sideSpan(spec, side);
  // Wrap the offset plaster faces around the corner rather than leaving a slot between them.
  const end = span / 2 + FACADE_OFFSET_FEET;
  const openings = apertures
    .filter((opening) => opening.side === side)
    .map((opening) => {
      const center = (opening.u - 0.5) * span;
      return {
        ...opening,
        low: center - opening.widthFeet / 2,
        high: center + opening.widthFeet / 2,
      };
    })
    .sort((a, b) => a.bottom - b.bottom);
  const plane = (u, width, lowY, highY, yaw, offset, material, fascia = false) => {
    if (highY - lowY <= EPSILON) return;
    if (!wallPatchGeometry.has(three)) {
      const plaster = new three.PlaneGeometry(1, 1);
      const timber = plaster.clone();
      const uv = timber.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) ? FASCIA.vTop : FASCIA.vBottom);
      wallPatchGeometry.set(three, { plaster, timber });
    }
    const geometry = wallPatchGeometry.get(three);
    const patch = new three.Mesh(fascia ? geometry.timber : geometry.plaster, material);
    patch.scale.set(width * worldUnitsPerFoot, (highY - lowY) * worldUnitsPerFoot, 1);
    patch.rotation.y = yaw;
    const point = buildingLocalToFeet(
      spec,
      buildingWallPoint(spec, side, u, offset, (lowY + highY) / 2)
    );
    patch.position.set(
      point.x * worldUnitsPerFoot,
      point.y * worldUnitsPerFoot,
      point.z * worldUnitsPerFoot
    );
    addExteriorModule(
      group,
      patch,
      spec,
      fascia ? 'village-fascia-infill' : 'village-aperture-infill'
    );
  };
  const place = (low, high, bottom, top, fullPanel, fasciaRange) => {
    if (top - bottom <= EPSILON || high - low <= EPSILON) return;
    const u = 0.5 + (low + high) / (2 * span);
    const yaw = SIDE_YAW[side] - spec.angleRadians;
    if (fullPanel || panel.useModelForInfill) {
      const model = panel.model.clone(true);
      model.scale.multiply(
        new three.Vector3(
          ((high - low) * worldUnitsPerFoot) / panel.size.x,
          ((top - bottom) * worldUnitsPerFoot) / panel.size.y,
          (WALL_PANEL_DEPTH_FEET * worldUnitsPerFoot) / panel.size.z
        )
      );
      model.rotation.y = yaw;
      seatModel(
        three,
        model,
        buildingLocalToFeet(spec, buildingWallPoint(spec, side, u, panel.offset, bottom)),
        worldUnitsPerFoot
      );
      addExteriorModule(group, model, spec, panel.modelKey ?? VILLAGE_WALL_PANEL);
    } else {
      // Panels from the pack have fixed apertures. Use the same plaster at the exact lintel/sill.
      plane(u, high - low, bottom, top, yaw, FACADE_OFFSET_FEET, panel.material);
      if (panel.fascia && fasciaRange)
        plane(
          u,
          high - low,
          Math.max(bottom, fasciaRange[0]),
          fasciaRange[1],
          yaw,
          panel.fascia.offset,
          panel.fascia.material,
          true
        );
    }
  };
  for (const [index, { elevationFeet: bottom }] of levels.entries()) {
    const top = levels[index + 1]?.elevationFeet ?? spec.heightFeet;
    const active = openings.filter((opening) => opening.bottom < top && opening.top > bottom);
    const cuts = [...new Set([-end, end, ...active.flatMap(({ low, high }) => [low, high])])].sort(
      (a, b) => a - b
    );
    for (let i = 1; i < cuts.length; i++) {
      const low = cuts[i - 1],
        high = cuts[i];
      if (high - low <= EPSILON) continue;
      const holes = active.filter(
        (opening) => opening.low < high - EPSILON && opening.high > low + EPSILON
      );
      if (!holes.length) {
        const count = Math.ceil((high - low) / (panel.moduleWidthFeet ?? WALL_PANEL_WIDTH_FEET));
        const width = (high - low) / count;
        for (let j = 0; j < count; j++)
          place(low + j * width, low + (j + 1) * width, bottom, top, true);
        continue;
      }
      let y = bottom;
      for (const hole of holes) {
        place(low, high, y, Math.min(top, hole.bottom), false);
        y = Math.max(y, hole.top);
      }
      const fascia = [FASCIA.bottom, FASCIA.top].map(
        (fraction) => bottom + (top - bottom) * fraction
      );
      place(low, high, y, top, false, fascia);
    }
  }
}

export async function buildConstructionAssets({
  specs = [],
  portcullises = [],
  roofCutaways = [],
  three,
  worldUnitsPerFoot,
  visibleLayers = null,
  modelAssetCache,
  strict = false,
} = {}) {
  if (!three?.Group) throw new Error('Construction assets require Three.js');
  const group = new three.Group();
  group.name = 'ConstructionAssets';
  group.userData.renderOnly = true;
  group.userData.replacements = [];
  if (!Number.isFinite(worldUnitsPerFoot) || worldUnitsPerFoot <= 0 || !modelAssetCache?.getModel) {
    if (
      strict &&
      (portcullises.length ||
        roofCutaways.length ||
        specs.some(
          (spec) =>
            isVillageExterior(spec) ||
            isDungeonWall(spec) ||
            isHearthfoldWall(spec) ||
            isHearthfoldCityWall(spec) ||
            isHearthfoldBuilding(spec)
        ))
    )
      throw new Error('Construction model preparation requires a model cache and a valid scale');
    return group;
  }
  const wallVisible = !visibleLayers || visibleLayers.includes('ground');
  const roofVisible = !visibleLayers || visibleLayers.includes('roof');
  const balconyVisible = !visibleLayers || visibleLayers.includes('balcony');
  const dungeonVisible = !visibleLayers || visibleLayers.includes('castle');
  const publicGates = wallVisible ? portcullises : [];
  const publicRoofs = roofVisible ? roofCutaways : [];
  if (!wallVisible && !roofVisible && !balconyVisible && !dungeonVisible) return group;

  const exteriors = specs.filter(isVillageExterior);
  const legacyExteriors = exteriors.filter(
    (spec) => spec.appearance.facadeModelKey === VILLAGE_FACADE
  );
  const hearthfoldExteriors = exteriors.filter(
    (spec) => spec.appearance.facadeModelKey !== VILLAGE_FACADE
  );
  const dungeonWalls = dungeonVisible ? specs.filter(isDungeonWall) : [];
  const hearthfoldWalls = dungeonVisible ? specs.filter(isHearthfoldWall) : [];
  const nativeBuildings = specs.filter(isHearthfoldBuilding).map((spec) => ({
    spec,
    parts: hearthfoldBuildingModules(spec, { interior: spec.nativeInterior === true }).filter(
      ({ layer }) => (layer === 'roof' ? roofVisible : wallVisible)
    ),
  }));
  if (dungeonVisible) {
    const layouts = hearthfoldWallRunLayouts(specs);
    for (const spec of specs.filter(isHearthfoldCityWall))
      nativeBuildings.push({ spec, parts: hearthfoldCityWallParts(spec, specs, layouts) });
  }
  if (
    !exteriors.length &&
    !dungeonWalls.length &&
    !hearthfoldWalls.length &&
    !nativeBuildings.length &&
    !publicGates.length &&
    !publicRoofs.length
  )
    return group;
  const dungeonKeys = [...new Set(dungeonWalls.map((spec) => spec.appearance.facadeModelKey))];
  const hearthfoldKeys = wallVisible
    ? hearthfoldExteriors.map((spec) => spec.appearance.facadeModelKey)
    : [];
  if (roofVisible)
    hearthfoldKeys.push(
      ...hearthfoldExteriors
        .filter((spec) => !spec.ruined && spec.building?.roof === 'gable')
        .map((spec) => spec.appearance.roofModelKey)
        .filter(Boolean)
    );
  if (dungeonVisible)
    hearthfoldKeys.push(...hearthfoldWalls.map((spec) => spec.appearance.facadeModelKey));
  const uniqueHearthfoldKeys = [...new Set(hearthfoldKeys)];
  const nativeKeys = [
    ...new Set([
      ...nativeBuildings.flatMap(({ parts }) => parts.map(({ modelKey }) => modelKey)),
      ...publicGates.map((gate) => gate.modelKey),
      ...publicRoofs.map((roof) => roof.modelKey),
    ]),
  ];
  const [modules, dungeonEntries, hearthfoldEntries, nativeEntries] = await Promise.all([
    legacyExteriors.length && (wallVisible || roofVisible || balconyVisible)
      ? loadVillageModules(modelAssetCache, strict)
      : null,
    Promise.all(dungeonKeys.map(async (key) => [key, await modelAssetCache.getModel(key)])),
    Promise.all(
      uniqueHearthfoldKeys.map(async (key) => [key, await modelAssetCache.getModel(key)])
    ),
    Promise.all(
      nativeKeys.map(async (key) => [
        key,
        await modelAssetCache.getModel(getBiomeSceneryAsset(key)?.geometrySource ?? key),
      ])
    ),
  ]);
  const dungeonModels = new Map(dungeonEntries);
  const missingDungeonModels = dungeonEntries.filter(([, model]) => !model).map(([key]) => key);
  if (strict && missingDungeonModels.length)
    throw new Error(`Missing construction models: ${missingDungeonModels.join(', ')}`);
  const hearthfoldModels = new Map(hearthfoldEntries);
  const missingHearthfoldModels = hearthfoldEntries
    .filter(([, model]) => !model)
    .map(([key]) => key);
  const missingRoofs = missingHearthfoldModels.filter((key) =>
    hearthfoldExteriors.some((spec) => spec.appearance.roofModelKey === key)
  );
  if ((strict && missingHearthfoldModels.length) || missingRoofs.length)
    throw new Error(`Missing construction models: ${missingHearthfoldModels.join(', ')}`);
  const nativeModels = new Map(nativeEntries);
  const missingNativeModels = nativeEntries.filter(([, model]) => !model).map(([key]) => key);
  if (missingNativeModels.length)
    throw new Error(`Missing construction models: ${missingNativeModels.join(', ')}`);
  for (const gate of publicGates) {
    const source = nativeModels.get(gate.modelKey);
    let model;
    if (getBiomeSceneryAsset(gate.modelKey)?.meshClipY) {
      const { geometry, material } = createPlaceableModelGeometry(three, source, gate.modelKey);
      model = new three.Mesh(geometry, material);
      model.userData.ownedConstructionGeometry = true;
      model.castShadow = model.receiveShadow = true;
    } else model = source.clone(true);
    model.name = `ConstructionAsset:${gate.id}:${gate.modelKey}`;
    model.userData.animatedConstruction = true;
    model.scale.multiplyScalar(gate.scaleFeet * worldUnitsPerFoot);
    model.scale.y *= gate.heightScale ?? 1;
    model.rotation.y = gate.angleRadians;
    model.position.set(
      gate.positionFeet.x * worldUnitsPerFoot,
      gate.positionFeet.y * worldUnitsPerFoot,
      gate.positionFeet.z * worldUnitsPerFoot
    );
    (group._portcullisAssets ??= []).push({
      model,
      specId: gate.id,
      entryId: 'main',
      doorId: gate.id,
      physical: gate.heightScale !== undefined,
      raisedY: model.position.y,
      drop: gate.dropFeet * worldUnitsPerFoot,
      center: gate.center,
    });
    group.add(model);
  }
  for (const roof of publicRoofs) {
    if (!roof.roofVolume || !roof.floorVolume)
      throw new Error('The roof cutaway requires its published physical roof and floor');
    const source = nativeModels.get(roof.modelKey);
    source.updateMatrixWorld(true);
    const prepared = createPlaceableModelGeometry(three, source, roof.modelKey);
    const model = new three.Mesh(prepared.geometry, prepared.material);
    model.name = `ConstructionAsset:${roof.id}:${roof.modelKey}`;
    model.userData.ownedConstructionGeometry = true;
    model.userData.roofCutawayId = roof.id;
    model.scale.setScalar(roof.scaleFeet * worldUnitsPerFoot);
    model.rotation.y = roof.angleRadians;
    model.position.set(
      roof.positionFeet.x * worldUnitsPerFoot,
      roof.positionFeet.y * worldUnitsPerFoot,
      roof.positionFeet.z * worldUnitsPerFoot
    );
    (group._roofCutaways ??= []).push({
      id: roof.id,
      roofs: [{ volume: roof.roofVolume, cell: volumeCell(roof.roofVolume) }],
      floor: { volume: roof.floorVolume, cell: volumeCell(roof.floorVolume) },
      objects: [],
    });
    group.userData.replacements.push({ volumeIds: [roof.roofVolume.id] });
    group.add(model);
  }
  const panel =
    modules && wallVisible ? prepareWallPanel(three, modules[VILLAGE_WALL_PANEL]) : null;

  for (const spec of modules ? legacyExteriors : []) {
    if (panel) {
      const levels = buildingLevels(spec, { includeDeck: false });
      const apertures = buildingWallApertures(spec);
      for (const side of BUILDING_SIDES)
        addWallSide({
          group,
          three,
          panel,
          spec,
          side,
          levels,
          apertures,
          worldUnitsPerFoot,
        });
    }
    if (roofVisible && spec.building?.roof === 'gable') {
      const roof = modules['source-medieval-roof'].clone(true);
      placeRoof({ three, model: roof, spec, worldUnitsPerFoot });
      addExteriorModule(group, roof, spec, 'source-medieval-roof');
      for (const end of [-1, 1]) {
        const front = modules['source-medieval-roof-front'].clone(true);
        placeRoofEnd({ three, model: front, spec, worldUnitsPerFoot, end });
        addExteriorModule(group, front, spec, 'source-medieval-roof-front');
      }
    }
    if (balconyVisible)
      for (const balcony of spec.building?.balconies ?? []) {
        for (const side of ['front', 'left', 'right']) {
          const balconyModel = modules['source-medieval-balcony'].clone(true);
          placeBalconyRail({
            three,
            model: balconyModel,
            spec,
            balcony,
            worldUnitsPerFoot,
            side,
          });
          addExteriorModule(group, balconyModel, spec, `source-medieval-balcony-${side}`);
        }
      }
    group.userData.replacements.push({
      structureId: spec.id,
      spec,
      fullExterior: true,
      modelKey: VILLAGE_FACADE,
      replaceRails: balconyVisible,
    });
  }
  for (const spec of hearthfoldExteriors) {
    const modelKey = spec.appearance.facadeModelKey;
    const model = hearthfoldModels.get(modelKey);
    const wallReady = !!(model && wallVisible);
    if (wallReady) {
      const size = rootBounds(three, model).getSize(new three.Vector3());
      if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
        throw new Error(`Construction model "${modelKey}" has invalid source bounds`);
      const hearthfoldPanel = {
        model,
        size,
        offset: FACADE_OFFSET_FEET + WALL_PANEL_DEPTH_FEET / 2,
        moduleWidthFeet: 5,
        modelKey,
        useModelForInfill: true,
      };
      const levels = buildingLevels(spec, { includeDeck: false });
      const apertures = [...buildingWallApertures(spec), ...ruinApertures(spec)];
      for (const side of BUILDING_SIDES)
        addWallSide({
          group,
          three,
          panel: hearthfoldPanel,
          spec,
          side,
          levels,
          apertures,
          worldUnitsPerFoot,
        });
    }
    const roofModelKey =
      roofVisible && !spec.ruined && spec.building?.roof === 'gable'
        ? spec.appearance.roofModelKey
        : null;
    const roof = roofModelKey && hearthfoldModels.get(roofModelKey);
    if (roof)
      addHearthfoldRoof({
        group,
        three,
        source: roof,
        spec,
        modelKey: roofModelKey,
        worldUnitsPerFoot,
      });
    if (!wallReady && !roof) continue;
    group.userData.replacements.push({
      structureId: spec.id,
      spec,
      fullExterior: wallReady,
      modelKey,
      ...(roof ? { roofModelKey } : {}),
      preserveRoof: true,
      replaceRails: false,
    });
  }
  for (const { spec, parts } of nativeBuildings) {
    const roofRegions = outdoorRoofRegions(spec);
    if (roofRegions.length) (group._roofCutaways ??= []).push(...roofRegions);
    for (const part of parts) {
      const source = nativeModels.get(part.modelKey);
      const asset = getBiomeSceneryAsset(part.modelKey);
      const size = rootBounds(three, source).getSize(new three.Vector3());
      if (
        asset?.kind !== 'construction-piece' ||
        !Number.isFinite(asset.unitScale) ||
        asset.unitScale <= 0 ||
        ![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0)
      )
        throw new Error(`Hearthfold building model "${part.modelKey}" has invalid source bounds`);
      let model;
      if (asset.animationClip) model = animatedConstructionModel(three, source, asset, group);
      else if (
        part.clipPlanes ||
        asset.meshClipY ||
        asset.meshClipPlanes ||
        asset.meshComponentBounds ||
        asset.meshComponentExclusions ||
        asset.meshCutouts ||
        asset.meshNode
      ) {
        source.updateMatrixWorld(true);
        const prepared = createPlaceableModelGeometry(three, source, part.modelKey);
        model = new three.Mesh(prepared.geometry, prepared.material);
        model.userData.ownedConstructionGeometry = true;
      } else model = source.clone(true);
      model.scale.multiplyScalar(((10 / 3) * worldUnitsPerFoot) / asset.unitScale);
      model.rotation.y = part.angleRadians - spec.angleRadians;
      const origin = buildingLocalToFeet(spec, part.positionFeet);
      model.position.set(
        origin.x * worldUnitsPerFoot,
        origin.y * worldUnitsPerFoot,
        origin.z * worldUnitsPerFoot
      );
      if (part.clipPlanes) {
        model.updateMatrixWorld(true);
        const geometry = model.geometry;
        geometry.applyMatrix4(model.matrixWorld);
        const cosine = Math.cos(spec.angleRadians),
          sine = Math.sin(spec.angleRadians);
        const clipPlanes = part.clipPlanes.map((plane) => {
          const x = plane.normal.x * cosine - plane.normal.z * sine;
          const z = plane.normal.x * sine + plane.normal.z * cosine;
          return {
            normal: { x, y: 0, z },
            distance: (plane.distance + x * spec.xFeet + z * spec.zFeet) * worldUnitsPerFoot,
          };
        });
        model.geometry = new TerrainSightMask({ three, unrestricted: true }).apply(geometry, {
          clipPlanes,
        });
        geometry.dispose();
        model.position.set(0, 0, 0);
        model.rotation.set(0, 0, 0);
        model.scale.set(1, 1, 1);
        if (!model.geometry.getAttribute('position').count) {
          model.geometry.dispose();
          continue;
        }
      }
      if (part.layer === 'roof' && roofRegions.length) {
        const center = rootBounds(three, model)
          .getCenter(new three.Vector3())
          .divideScalar(worldUnitsPerFoot);
        const distance = (region) =>
          Math.min(
            ...region.roofs.map(
              ({
                volume: {
                  bounds: { min, max },
                },
              }) =>
                Math.hypot(
                  center.x - Math.max(min.x, Math.min(max.x, center.x)),
                  center.z - Math.max(min.z, Math.min(max.z, center.z))
                )
            )
          );
        const region = roofRegions.reduce((best, candidate) =>
          distance(candidate) < distance(best) ? candidate : best
        );
        model.userData.roofCutawayId = region.id;
      }
      const portcullis = getHearthfoldVillageSupport(spec)?.portcullis;
      if (portcullis?.modelKey === part.modelKey) {
        model.userData.animatedConstruction = true;
        (group._portcullisAssets ??= []).push({
          model,
          specId: spec.id,
          entryId: portcullis.entryId,
          raisedY: model.position.y,
          drop: ((portcullis.raisedMetres - portcullis.closedMetres) * worldUnitsPerFoot) / 0.3,
          center: buildingLocalToFeet(
            spec,
            buildingExteriorDoorLocalPoint(spec, portcullis.entryId)
          ),
        });
      }
      addExteriorModule(group, model, spec, part.modelKey);
    }
    if (parts.length)
      group.userData.replacements.push(
        spec.nativeInterior === true
          ? {
              structureId: spec.id,
              nativeInterior: true,
              ...(spec.nativeVolumePrefix ? { nativeVolumePrefix: spec.nativeVolumePrefix } : {}),
              ...(spec.nativeContext === true ? { nativeContext: true } : {}),
            }
          : {
              structureId: spec.id,
              spec,
              fullExterior: true,
              preserveRoof: !roofVisible,
              replaceRails: false,
            }
      );
  }
  for (const spec of hearthfoldWalls) {
    const modelKey = spec.appearance.facadeModelKey;
    const source = hearthfoldModels.get(modelKey);
    if (!source) continue;
    const size = rootBounds(three, source).getSize(new three.Vector3());
    if (![size.x, size.y, size.z].every((value) => Number.isFinite(value) && value > 0))
      throw new Error(`Construction model "${modelKey}" has invalid source bounds`);
    const count = Math.ceil(spec.lengthFeet / 5);
    const width = spec.lengthFeet / count;
    for (const sign of [-1, 1])
      for (let index = 0; index < count; index++) {
        const model = source.clone(true);
        model.scale.multiply(
          new three.Vector3(
            (width * worldUnitsPerFoot) / size.x,
            (spec.heightFeet * worldUnitsPerFoot) / size.y,
            (WALL_PANEL_DEPTH_FEET * worldUnitsPerFoot) / size.z
          )
        );
        model.rotation.y = (sign < 0 ? Math.PI : 0) - spec.angleRadians;
        seatModel(
          three,
          model,
          buildingLocalToFeet(spec, {
            x: -spec.lengthFeet / 2 + width * (index + 0.5),
            y: 0,
            z: sign * (spec.widthFeet / 2 + FACADE_OFFSET_FEET + WALL_PANEL_DEPTH_FEET / 2),
          }),
          worldUnitsPerFoot
        );
        addExteriorModule(group, model, spec, modelKey);
      }
    group.userData.replacements.push({
      structureId: spec.id,
      spec,
      fullExterior: true,
      modelKey,
    });
  }
  for (const spec of dungeonWalls) {
    const dungeonModel = dungeonModels.get(spec.appearance.facadeModelKey);
    if (dungeonModel) {
      addDungeonWall({ group, three, source: dungeonModel, spec, worldUnitsPerFoot });
      group.userData.replacements.push({
        structureId: spec.id,
        spec,
        fullExterior: true,
        modelKey: spec.appearance.facadeModelKey,
      });
    }
  }
  instanceRepeatedMeshes(three, group);
  for (const region of group._roofCutaways ?? [])
    region.objects = group.children.filter((object) => object.userData.roofCutawayId === region.id);
  return group;
}
