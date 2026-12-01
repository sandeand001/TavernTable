import {
  INTERIOR_VERTICAL_CONNECTION_KINDS,
  validateInteriorLayout,
  validateShaftAlignment,
} from './InteriorLayoutPlan.js';
import { CAVERN_BIOME_KEYS, PLANNED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';
import {
  PROTECTED_SCENERY_PACKS,
  supportsBiomeSceneryPack,
} from '../config/assets/BiomeSceneryAssets.js';
import { validateShaftOpenings } from './InteriorShaftGeometry.js';
import { validateInteriorStairLayouts } from './InteriorStairGeometry.js';
import { interiorAreaCellMask } from './InteriorAreaShape.js';
import { PLANNED_CAVERN_HEIGHTFIELD_VERSION } from '../terrain/generation/CavernInteriors.js';
import { sameJsonValue } from '../utils/JsonValue.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const invalid = (cause) => {
  throw new Error('The saved campaign has invalid interior layout metadata', { cause });
};

export function validateInteriorLayouts(layouts, scene) {
  if (layouts === undefined) return;
  if (scene.version !== 3 || !Array.isArray(layouts) || layouts.length > 128) invalid();
  const maps = new Map(scene.maps.map((map) => [map.id, map]));
  const passages = new Map((scene.logicalPassages || []).map((passage) => [passage.id, passage]));
  const layoutIds = new Set();
  const claimedMaps = new Set();
  const claimedPassages = new Set();
  for (const layout of layouts) {
    if (
      !only(layout, [
        'version',
        'id',
        'plan',
        'areas',
        'connections',
        'outsideMaps',
        'scenery',
        'shaftAlignmentVersion',
        'connectorFixtureVersion',
        'defaultBiome',
      ]) ||
      layout.version !== 1 ||
      (layout.defaultBiome !== undefined &&
        !PLANNED_INTERIOR_BIOMES.includes(layout.defaultBiome)) ||
      (layout.shaftAlignmentVersion !== undefined && layout.shaftAlignmentVersion !== 1) ||
      (layout.connectorFixtureVersion !== undefined &&
        (![1, 2, 3, 4].includes(layout.connectorFixtureVersion) ||
          layout.shaftAlignmentVersion !== 1)) ||
      !identifier(layout.id) ||
      layoutIds.has(layout.id) ||
      !Array.isArray(layout.areas) ||
      !Array.isArray(layout.connections) ||
      !Array.isArray(layout.outsideMaps) ||
      (layout.scenery !== undefined &&
        (!only(layout.scenery, ['densityMultiplier', 'assetPack', 'constructedAssetPack']) ||
          !Number.isFinite(layout.scenery.densityMultiplier) ||
          layout.scenery.densityMultiplier < 0 ||
          layout.scenery.densityMultiplier > 100 ||
          !['standard', ...Object.keys(PROTECTED_SCENERY_PACKS)].includes(
            layout.scenery.assetPack
          ) ||
          (layout.scenery.constructedAssetPack !== undefined &&
            (layout.scenery.constructedAssetPack !== 'hearthfold' ||
              layout.scenery.assetPack !== 'hearthfold'))))
    )
      invalid();
    layoutIds.add(layout.id);
    try {
      validateInteriorLayout(layout.plan);
      if (layout.shaftAlignmentVersion === 1) validateShaftAlignment(layout.plan);
      if (layout.connectorFixtureVersion >= 3) validateShaftOpenings(layout.plan);
      if (layout.connectorFixtureVersion >= 4) validateInteriorStairLayouts(layout.plan);
    } catch (error) {
      invalid(error);
    }
    if (
      layout.areas.length !== layout.plan.areas.length ||
      layout.connections.length !== layout.plan.connections.length ||
      layout.outsideMaps.some((id) => !identifier(id) || !maps.has(id)) ||
      new Set(layout.outsideMaps).size !== layout.outsideMaps.length
    )
      invalid();
    const plannedAreas = new Map(layout.plan.areas.map((area) => [area.id, area]));
    const floors = new Map(layout.plan.floors.map((floor) => [floor.id, floor]));
    const areaMaps = new Map();
    for (const entry of layout.areas) {
      if (
        !only(entry, ['areaId', 'mapId', 'scenery']) ||
        !plannedAreas.has(entry.areaId) ||
        areaMaps.has(entry.areaId) ||
        !maps.has(entry.mapId) ||
        claimedMaps.has(entry.mapId)
      )
        invalid();
      const area = plannedAreas.get(entry.areaId);
      const map = maps.get(entry.mapId);
      const selectedBiome =
        area.biomeKey ?? floors.get(area.floorId).biomeKey ?? layout.defaultBiome;
      if (
        map.grid.plannedInterior !== true ||
        map.quarterTurns !== 0 ||
        map.grid.cols * 5 !== area.widthFeet ||
        map.grid.rows * 5 !== area.depthFeet ||
        (map.grid.exteriorWalls === true ||
        (map.terrain.cavern?.version === PLANNED_CAVERN_HEIGHTFIELD_VERSION && area.shape)
          ? !sameJsonValue(map.grid.interiorMask, interiorAreaCellMask(area))
          : map.grid.interiorMask !== undefined) ||
        map.originFeet.y !== floors.get(area.floorId).elevationFeet ||
        (selectedBiome !== undefined && map.terrain.biome !== selectedBiome) ||
        (layout.scenery &&
          (!PLANNED_INTERIOR_BIOMES.includes(map.terrain.biome) ||
            (layout.scenery.assetPack !== 'standard' &&
              CAVERN_BIOME_KEYS.includes(map.terrain.biome) &&
              !supportsBiomeSceneryPack(layout.scenery.assetPack, map.terrain.biome)))) ||
        (entry.scenery !== undefined &&
          (!layout.scenery ||
            !only(entry.scenery, ['placeables', 'sightBounds', 'coverBounds']) ||
            ['placeables', 'sightBounds', 'coverBounds'].some(
              (key) => !Array.isArray(entry.scenery[key]) || entry.scenery[key].length > 50000
            )))
      )
        invalid();
      areaMaps.set(entry.areaId, entry.mapId);
      claimedMaps.add(entry.mapId);
    }
    const plannedConnections = new Map(
      layout.plan.connections.map((connection) => [connection.id, connection])
    );
    const linked = new Set();
    const outside = new Set();
    for (const entry of layout.connections) {
      if (
        !only(entry, ['connectionId', 'passageId']) ||
        !plannedConnections.has(entry.connectionId) ||
        linked.has(entry.connectionId) ||
        !passages.has(entry.passageId) ||
        claimedPassages.has(entry.passageId)
      )
        invalid();
      const planned = plannedConnections.get(entry.connectionId);
      const passage = passages.get(entry.passageId);
      const kind = planned.kind === 'passage' ? 'chamber' : planned.kind;
      const vertical = INTERIOR_VERTICAL_CONNECTION_KINDS.includes(kind);
      const portal = kind === 'portal';
      const buildingDoor = kind === 'outside' && passage.version === 5;
      if (
        !['door', 'chamber', 'outside', 'portal', ...INTERIOR_VERTICAL_CONNECTION_KINDS].includes(
          kind
        ) ||
        passage.version !== (buildingDoor ? 5 : portal ? 4 : vertical ? 3 : 2) ||
        passage.kind !== (buildingDoor ? 'door' : kind) ||
        (portal && passage.bidirectional !== !planned.oneWay) ||
        planned.ends.some((end, index) => {
          const actual = passage.ends[buildingDoor ? 1 : index];
          return (
            !actual ||
            actual.mapId !==
              (end.areaId ? areaMaps.get(end.areaId) : (end.mapId ?? actual.mapId)) ||
            (portal && !end.areaId && [...areaMaps.values()].includes(actual.mapId)) ||
            (portal && end.outside && !layout.outsideMaps.includes(actual.mapId)) ||
            (vertical || portal
              ? actual.xFeet !== end.xFeet || actual.zFeet !== end.zFeet
              : actual.side !== end.side ||
                actual.offsetFeet !== end.offsetFeet ||
                actual.wallFeet !== end.wallFeet)
          );
        })
      )
        invalid();
      if (kind === 'outside') {
        const target = passage.ends[buildingDoor ? 0 : 1]?.mapId;
        if (!layout.outsideMaps.includes(target) || [...areaMaps.values()].includes(target))
          invalid();
        outside.add(target);
      }
      if (portal)
        for (const [index, end] of planned.ends.entries())
          if (end.outside) outside.add(passage.ends[index].mapId);
      linked.add(entry.connectionId);
      claimedPassages.add(entry.passageId);
    }
    if (outside.size !== layout.outsideMaps.length) invalid();
  }
}
