import * as three from 'three';
import { getBuildingFloorRenderContext } from '../scene/terrain/InteriorCutaway.js';
import { HEARTHFOLD_INTERIOR_WALLS } from '../config/assets/HearthfoldAssets.js';
import { ALDER_GATE, alderGateModels, alderSingleDoorView } from './HearthfoldAlderFittings.js';
import { createInteriorStairReliefGeometry } from '../scene/terrain/InteriorStairPreview.js';
import {
  COMPACT_STAIR_PROFILE,
  compactStairApproach,
  connectionFeatureBounds,
} from './CampaignConnectionGeometry.js';
import { alderMappedDoorPanel, physicalDoorCells } from './CampaignDoors.js';
import { hearthfoldHallDoorView } from './HearthfoldHallDoor.js';
import {
  castleHatchPanel,
  hearthfoldCastleHatch,
  isHearthfoldCastleHatch,
  rotateHatchHinge,
} from './HearthfoldCellarHatch.js';
import { hearthfoldPortcullisGroups, publicHearthfoldPortcullis } from './HearthfoldGatehouse.js';
import { scopeMinsterAssets } from './HearthfoldMinsterSight.js';
import { campaignFeetBounds, campaignToMapFeet, mapFeetToCampaign } from './CampaignCoordinates.js';
import { interiorStairTravelCost, MAX_STAIR_RELIEF_COORDINATES } from './InteriorStairGeometry.js';
import {
  logicalBuildingDoorView,
  mappedWindowView,
  nativeWindowPassage,
  portalPassageEntries,
} from './CampaignLogicalPassages.js';
import { createShapedInteriorAreaWalls, publicCavernLayout } from './InteriorDungeonWalls.js';
import { hearthfoldBuildingInteriorSpec } from './HearthfoldBuildingView.js';
import { isHearthfoldVillageRenderedVolume } from '../terrain/HearthfoldVillageModel.js';
import { buildingLocalToFeet } from '../terrain/BuildingModel.js';
import { getBiomeSceneryAsset } from '../config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_GATEHOUSE_ROOF as GATEHOUSE_ROOF } from '../config/assets/HearthfoldGatehouseRoof.js';
import {
  hearthfoldBuildingPlacements,
  hearthfoldBuildingModules,
  isHearthfoldBuilding,
} from '../terrain/generation/HearthfoldCottage.js';
import {
  CAVERN_FLOOR_LEVEL,
  SHAPED_CAVERN_NATURAL_WALL_VERSION,
} from '../terrain/generation/CavernInteriors.js';
import {
  logicalPassageElevationFeet,
  logicalStairLowerEntry,
  logicalVerticalDirection,
  logicalVerticalDistanceFeet,
} from './CampaignLogicalPassageTravel.js';

const copy = (value) => JSON.parse(JSON.stringify(value));
const fields = (value, names) =>
  Object.fromEntries(
    names.filter((name) => value[name] !== undefined).map((name) => [name, copy(value[name])])
  );

function publicCavernVolumes(world, map, volumes, exterior) {
  if (!exterior || map.terrain.cavern.version < SHAPED_CAVERN_NATURAL_WALL_VERSION) return volumes;
  const openings = (world.getLogicalPassages?.(map.id) || [])
    .filter((passage) => passage.version === 2)
    .flatMap((passage) => passage.ends.filter((end) => end.mapId === map.id));
  const plan = publicCavernLayout({
    areaId: exterior.areaId,
    shape: exterior.shape,
    grid: map.grid,
    openings,
  });
  const feetPerLevel = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
  const prefix = `${exterior.areaId}:shape:natural:`;
  const safe = createShapedInteriorAreaWalls(plan, exterior.areaId, {
    biomeKey: map.terrain.biome,
    seed: map.terrain.seed,
    floorFeet: CAVERN_FLOOR_LEVEL * feetPerLevel,
    feetPerLevel,
    recipeVersion: map.terrain.cavern.version,
    requireComplete: false,
  }).volumes.filter((volume) => volume.id.startsWith(prefix));
  const first = volumes.findIndex((volume) => volume.id.startsWith(prefix));
  const insertion =
    first >= 0
      ? first
      : volumes.findLastIndex(
          (volume) =>
            volume.id === `${exterior.areaId}:shape:wall` ||
            volume.id.startsWith(`${exterior.areaId}:shape:part:`) ||
            volume.id.startsWith(`${exterior.areaId}:opening:`)
        ) + 1;
  return [
    ...volumes.slice(0, insertion).filter((volume) => !volume.id.startsWith(prefix)),
    ...safe,
    ...volumes.slice(insertion).filter((volume) => !volume.id.startsWith(prefix)),
  ];
}

export function playerRenderAssets(
  world,
  observerMapId,
  { visibleMapIds = new Set([observerMapId]), area = null } = {}
) {
  const locationId = world.getLocationId(observerMapId);
  const maps = world
    .listLocationMaps(observerMapId)
    .filter(({ id }) => visibleMapIds.has(id))
    .map(({ id }) => {
      const map = world.getMap(id);
      const terrain = fields(map.terrain, [
        'heights',
        'difficultTerrain',
        'biome',
        'seed',
        'constructionVariant',
        'elevationScale',
        'worldElevationUnit',
        'treeDensity',
        'richShading',
        'sightBounds',
        'coverBounds',
        'structureGenerationEnabled',
      ]);
      const water = (map.terrain.movementMedia?.regions ?? []).filter(({ kind, bounds }) => {
        if (kind !== 'water') return false;
        const unit = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
        for (let z = Math.floor(bounds.min.z / 5); z < Math.ceil(bounds.max.z / 5); z++)
          for (let x = Math.floor(bounds.min.x / 5); x < Math.ceil(bounds.max.x / 5); x++)
            if (map.terrain.heights[z][x] * unit <= bounds.max.y + 1e-7) return true;
        return false;
      });
      if (water.length) terrain.movementMedia = { version: 1, regions: copy(water) };
      const physical = world.getMapGeometry(id).save();
      const exteriorWalls =
        map.grid.exteriorWalls === true ? world.getExteriorInteriorWalls(id) : null;
      if (exteriorWalls?.wallHeightFeet !== undefined)
        terrain.exteriorWallHeightFeet = exteriorWalls.wallHeightFeet;
      const exteriorWallModelKey = HEARTHFOLD_INTERIOR_WALLS[map.terrain.biome];
      if (
        map.grid.exteriorWalls === true &&
        typeof exteriorWallModelKey === 'string' &&
        world
          .getExteriorInteriorWalls?.(id)
          ?.specs.some(({ appearance }) => appearance?.facadeModelKey === exteriorWallModelKey)
      )
        terrain.exteriorWallModelKey = exteriorWallModelKey;
      const structures =
        map.grid.plannedInterior === true
          ? (physical.structures || [])
              .filter(
                (spec) =>
                  spec.source === 'generated' &&
                  spec.kind === 'wall' &&
                  ((map.terrain.biome === 'dungeon' &&
                    /:wall:(north|east|south|west)$/.test(spec.id) &&
                    spec.appearance?.facadeModelKey === 'source-dungeon-wall') ||
                    (terrain.exteriorWallModelKey &&
                      spec.style === 'plain' &&
                      !spec.ruined &&
                      !spec.opening &&
                      !spec.wallStairs &&
                      spec.appearance?.facadeModelKey === terrain.exteriorWallModelKey))
              )
              .map((spec) =>
                spec.appearance?.facadeModelKey === 'source-dungeon-wall'
                  ? spec
                  : fields(spec, [
                      'id',
                      'kind',
                      'xFeet',
                      'zFeet',
                      'baseFeet',
                      'heightFeet',
                      'diameterFeet',
                      'lengthFeet',
                      'widthFeet',
                      'angleRadians',
                      'style',
                      'source',
                      'ruined',
                      'opening',
                      'appearance',
                    ])
              )
          : [];
      const structureIds = new Set(structures.map((spec) => spec.id));
      const exterior = world.getExteriorCavernWalls?.(id);
      const volumes = publicCavernVolumes(world, map, physical.volumes, exterior).map((volume) => ({
        ...fields(volume, [
          'id',
          'operation',
          'layerId',
          'bounds',
          'shape',
          'materialRole',
          'materialColor',
          'materialStyle',
          'throughTerrain',
        ]),
        ...(structureIds.has(volume.structureId) ? { structureId: volume.structureId } : {}),
        ...(volume.source === 'generated' &&
        ((map.grid.plannedInterior === true &&
          /:(?:wall:(?:north|east|south|west)$|shape:wall$|opening:)/.test(volume.id)) ||
          /^generated-hearthfold-cave-(?:opening-(?:north|east|south|west)-(?:left|right|lintel)|terrace-platform)$/.test(
            volume.id
          ))
          ? { source: 'generated' }
          : {}),
      }));
      terrain.geometry = {
        version: volumes.some((volume) => volume.throughTerrain)
          ? 4
          : structures.length
            ? 3
            : volumes.some((volume) => volume.shape)
              ? 2
              : 1,
        ...(structures.length ? { structures } : {}),
        volumes,
      };
      if (map.terrain.cavern?.version >= 2) terrain.renderStyle = 'cavern';
      if (exterior)
        terrain.exteriorCavern = {
          areaId: exterior.areaId,
          shape: copy(exterior.shape),
          ...(map.terrain.cavern.version >= SHAPED_CAVERN_NATURAL_WALL_VERSION
            ? { version: map.terrain.cavern.version }
            : {}),
        };
      terrain.placeables = map.terrain.placeables.map((entry) =>
        fields(entry, [
          'type',
          'gridX',
          'gridY',
          'gridOffsetX',
          'gridOffsetY',
          'heightOffset',
          'persistedScale',
          'modelKey',
          'variantKey',
          'placeableId',
          'rotation',
          'angleRadians',
          'alignedCaveModules',
        ])
      );
      const nativeInterior = hearthfoldBuildingInteriorSpec(world, map, {
        includeExterior: visibleMapIds.has(map.building?.ownerMapId),
      });
      const nativeBuildings = nativeInterior
        ? [nativeInterior]
        : (map.terrain.geometry?.structures || []).filter(isHearthfoldBuilding);
      const portcullises = alderGateModels(world, id);
      const roofCutaways = [];
      for (const building of nativeBuildings) {
        const door = world
          .getLogicalPassages(id)
          .find(
            (door) =>
              door.building?.ownerMapId === id &&
              door.building.structureId === building.id &&
              (door.building.entryId ?? 'main') === 'main'
          );
        const portcullis = door && publicHearthfoldPortcullis(world, door);
        if (portcullis) portcullises.push(portcullis);
        const roof =
          building.building?.nativeRoofAccess === GATEHOUSE_ROOF.version
            ? hearthfoldBuildingModules(building).find(
                (part) => part.modelKey === GATEHOUSE_ROOF.roofModelKey
              )
            : null;
        if (roof) {
          const asset = getBiomeSceneryAsset(roof.modelKey);
          roofCutaways.push({
            id: `${building.id}:roof:0`,
            modelKey: roof.modelKey,
            positionFeet: buildingLocalToFeet(building, roof.positionFeet),
            angleRadians: roof.angleRadians - building.angleRadians,
            scaleFeet: 10 / 3 / asset.unitScale,
            roofVolumeId: `${building.id}-native-roof-house-roof`,
            floorVolumeId: `${building.id}-native-roof-house-floor`,
          });
        }
        terrain.placeables.push(
          ...hearthfoldBuildingPlacements(building, map, { interior: !!nativeInterior }).filter(
            (part) =>
              (!portcullis || part.modelKey !== portcullis.modelKey) &&
              (!roof || part.modelKey !== roof.modelKey)
          )
        );
      }
      if (portcullises.length) terrain.portcullises = portcullises;
      if (roofCutaways.length) terrain.roofCutaways = roofCutaways;
      const nativeBuildingVolumeIds = physical.volumes
        .filter(
          (volume) =>
            volume.operation === 'add' &&
            (nativeBuildings.some((spec) => isHearthfoldVillageRenderedVolume(spec, volume.id)) ||
              (nativeInterior?.nativeVolumePrefix &&
                volume.id.startsWith(nativeInterior.nativeVolumePrefix)))
        )
        .map(({ id }) => id);
      if (nativeBuildingVolumeIds.length) terrain.nativeBuildingVolumeIds = nativeBuildingVolumeIds;
      const result = {
        ...fields(map, ['id', 'name', 'originFeet', 'quarterTurns', 'base', 'grid', 'castleRoom']),
        locationId,
        terrain,
      };
      const stairNavigationPoints = world.getPlannedStairNavigationPoints?.(id) || [];
      if (stairNavigationPoints.length) result.stairNavigationPoints = stairNavigationPoints;
      if (map.building) {
        result.floorContext = {
          ownerMapId: map.building.ownerMapId,
          ...getBuildingFloorRenderContext(world, id),
          ...(nativeInterior && visibleMapIds.has(map.building.ownerMapId)
            ? { cottageShellId: `${map.building.structureId}-shell` }
            : {}),
        };
      }
      return result;
    });
  const ids = new Set(maps.map((map) => map.id));
  const connections = world
    .getConnections()
    .filter(
      (entry) =>
        entry.stairProfile !== COMPACT_STAIR_PROFILE &&
        entry.ends.every((end) => ids.has(end.mapId)) &&
        ids.has(entry.feature.mapId)
    )
    .map((entry) =>
      fields(entry, [
        'id',
        'name',
        'kind',
        'enabled',
        'open',
        'locked',
        'walkThrough',
        'ends',
        'pathFeet',
        'feature',
        'outsideMapId',
      ])
    );
  const doorPanels = world
    .getConnections()
    .filter((entry) => entry.kind === 'door' && entry.ends.some((end) => ids.has(end.mapId)))
    .map((entry) => {
      const hallDoor = hearthfoldHallDoorView(world, entry);
      const turretDoor = alderSingleDoorView(world, entry);
      const owner = (hallDoor || turretDoor) && world.getMapSnapshot(entry.feature.mapId);
      const fitting = hallDoor || turretDoor;
      const hatch = isHearthfoldCastleHatch(entry)
        ? hearthfoldCastleHatch(entry, world.getMapGeometry(entry.feature.mapId))
        : null;
      const hatchMap = hatch && world.getMapSnapshot(hatch.mapId);
      return {
        id: entry.id,
        mapIds: [
          ...new Set(entry.ends.filter((end) => ids.has(end.mapId)).map((end) => end.mapId)),
        ],
        cells: physicalDoorCells(world, entry).map((cell) =>
          fields(world.toCampaignSolid(entry.feature.mapId, cell), ['min', 'max', 'planes'])
        ),
        ...(entry.doorProfile === ALDER_GATE ? { render: false } : {}),
        ...(owner
          ? {
              [hallDoor ? 'hallDoor' : 'turretDoor']: {
                ...fitting,
                pointFeet: mapFeetToCampaign(owner, fitting.pointFeet),
                angleRadians: fitting.angleRadians - (owner.quarterTurns * Math.PI) / 2,
              },
            }
          : {}),
        ...(hatch
          ? {
              hatch: {
                bounds: campaignFeetBounds(hatchMap, hatch.bounds),
                open: hatch.open,
                ...(hatch.roof ? { roof: true } : {}),
                hingeSide: rotateHatchHinge(hatch.hingeSide, hatchMap.quarterTurns),
              },
            }
          : {}),
      };
    });
  const savedPassages = world.getLogicalPassages?.() ?? [];
  for (const passage of savedPassages) {
    const end = passage.ends.find(({ mapId, apertureId }) => apertureId && ids.has(mapId));
    if (!end) continue;
    const map = world.getMapSnapshot(end.mapId);
    const { id, cells, hallDoor, turretDoor } = alderMappedDoorPanel(map, passage);
    const fit = hallDoor ?? turretDoor;
    doorPanels.push({
      id,
      mapIds: [map.id],
      cells: cells.map((cell) =>
        fields(world.toCampaignSolid(map.id, cell), ['min', 'max', 'planes'])
      ),
      [hallDoor ? 'hallDoor' : 'turretDoor']: {
        ...fit,
        pointFeet: mapFeetToCampaign(map, fit.pointFeet),
        angleRadians: fit.angleRadians - (map.quarterTurns * Math.PI) / 2,
      },
    });
  }
  for (const { id, map, cells, render } of hearthfoldPortcullisGroups(world, observerMapId)) {
    if (!ids.has(map.id)) continue;
    doorPanels.push({
      id,
      mapIds: [map.id],
      render,
      cells: cells.map((cell) =>
        fields(world.toCampaignSolid(map.id, cell), ['min', 'max', 'planes'])
      ),
    });
  }
  for (const hatch of world.getInteriorHatches?.() || []) {
    if (hatch.mapped && ids.has(hatch.mapId)) {
      const map = world.getMapSnapshot(hatch.mapId);
      doorPanels.push({
        id: hatch.id,
        mapIds: [map.id],
        cells: [
          fields(world.toCampaignSolid(map.id, castleHatchPanel(hatch)), ['min', 'max', 'planes']),
        ],
        hatch: {
          bounds: campaignFeetBounds(map, hatch.bounds),
          open: hatch.open,
          ...(hatch.roof ? { roof: true } : {}),
          hingeSide: rotateHatchHinge(hatch.hingeSide, map.quarterTurns),
        },
      });
    }
    if (hatch.nativeCastle || hatch.open || !ids.has(hatch.mapId)) continue;
    doorPanels.push({
      id: hatch.id,
      mapIds: [hatch.mapId],
      cells: [campaignFeetBounds(world.getMapSnapshot(hatch.mapId), hatch.bounds)],
    });
  }
  const logicalPassages = savedPassages.flatMap((passage) => {
    if (passage.kind === 'portal')
      return portalPassageEntries(passage)
        .filter((entry) => ids.has(entry.ends[0].mapId))
        .map((entry) => ({
          id: entry.id,
          mapId: entry.ends[0].mapId,
          kind: 'portal',
          xFeet: entry.ends[0].xFeet,
          zFeet: entry.ends[0].zFeet,
        }));
    const visibleEnds = passage.ends.filter((end) => ids.has(end.mapId));
    if (!visibleEnds.length) return [];
    let floorDistanceFeet;
    let elevations;
    if (passage.version === 3) {
      elevations = passage.ends.map((end) =>
        logicalPassageElevationFeet(world.getMapSnapshot(end.mapId), end)
      );
      floorDistanceFeet = logicalVerticalDistanceFeet(elevations[0], elevations[1]);
    }
    return visibleEnds.map(({ mapId, side, offsetFeet, wallFeet, heightFeet, xFeet, zFeet }) => {
      if (passage.version === 3) {
        const map = world.getMapSnapshot(mapId);
        const index = passage.ends.findIndex((entry) => entry.mapId === mapId);
        const direction = logicalVerticalDirection(elevations[index], elevations[1 - index]);
        const opening =
          direction === 'down' ? world.getPlannedShaftOpening?.(passage.id, mapId) : null;
        const ropeVolumeId =
          passage.kind === 'rope' ? world.getPlannedRopeVolumeId?.(passage.id, mapId) : null;
        const ropeVolume =
          ropeVolumeId &&
          maps
            .find(({ id }) => id === mapId)
            ?.terrain.geometry?.volumes.find(
              (volume) => volume.id === ropeVolumeId && volume.operation === 'add'
            );
        const flight = world.getPlannedStairLayout?.(passage.id);
        const top = flight?.lowerMapId === mapId ? flight.lowerPath.at(-2) : null;
        const lowerEntry =
          flight?.lowerMapId === mapId ? logicalStairLowerEntry(map, flight, 0) : null;
        const floor = elevations[index] - map.originFeet.y;
        let stairRelief;
        if (flight?.upperMapId === mapId && opening && (!flight.castleFlight || passage.open)) {
          const built = createInteriorStairReliefGeometry({
            world,
            map,
            flight,
            opening,
            upperHeight:
              heightFeet !== undefined
                ? (heightFeet * map.grid.tileWorldSize) / (5 * map.terrain.worldElevationUnit)
                : map.terrain.heights[zFeet / 5][xFeet / 5],
            three,
          });
          if (built) {
            try {
              const positions = built.getAttribute('position').array;
              if (positions.length > MAX_STAIR_RELIEF_COORDINATES)
                throw new Error('The stairwell view is too complex to publish safely');
              if (positions.length)
                stairRelief = {
                  positions: Array.from(positions),
                  colors: Array.from(built.getAttribute('color').array),
                  materials: Array.from(built.getAttribute('constructionMaterial').array),
                };
            } finally {
              built.dispose();
            }
          }
        }
        return {
          id: passage.id,
          mapId,
          kind: passage.kind,
          xFeet: lowerEntry ? lowerEntry.gridX * 5 : xFeet,
          zFeet: lowerEntry ? lowerEntry.gridY * 5 : zFeet,
          floorDistanceFeet,
          ...(flight?.castleFlight ? { landingFeet: { ...passage.ends[index].landingFeet } } : {}),
          ...(direction ? { direction } : {}),
          ...(heightFeet !== undefined ? { heightFeet } : {}),
          ...(ropeVolume ? { ropeVolumeId: ropeVolume.id } : {}),
          ...(opening && (opening.throughTerrain || heightFeet !== undefined)
            ? { openingId: opening.id }
            : {}),
          ...(flight ? { travelCostFeet: interiorStairTravelCost(flight) } : {}),
          ...(lowerEntry && !flight.castleFlight
            ? { stairEntry: { x: flight.lowerPath[0].x, z: flight.lowerPath[0].z } }
            : {}),
          ...(top ? { stairTop: { x: top.x, y: top.y + floor, z: top.z } } : {}),
          ...(stairRelief ? { stairRelief } : {}),
          ...(passage.kind === 'trap-door' ? { open: passage.open } : {}),
        };
      }
      const window =
        passage.version === 6 && passage.kind === 'window'
          ? mappedWindowView(world, passage, mapId)
          : null;
      const door = logicalBuildingDoorView(world, passage, mapId);
      return {
        id: passage.id,
        mapId,
        side,
        ...(offsetFeet === undefined ? {} : { offsetFeet }),
        ...(wallFeet === undefined ? {} : { wallFeet }),
        ...(heightFeet === undefined ? {} : { heightFeet }),
        ...(passage.kind === 'door' || door
          ? { kind: 'door', open: passage.kind === 'outside' || passage.open === true }
          : {}),
        ...(door ? { door } : {}),
        ...(window ? { kind: 'window', window } : {}),
      };
    });
  });
  for (const connection of world.getConnections(observerMapId)) {
    const approach = compactStairApproach(world, connection, observerMapId);
    if (approach) logicalPassages.push(approach);
  }
  const logicalIds = new Set(logicalPassages.map(({ id }) => id));
  const physicalIds = new Set(connections.map(({ id }) => id));
  for (const connection of world.getConnections()) {
    if (
      connection.kind === 'door' &&
      connection.enabled !== false &&
      !physicalIds.has(connection.id) &&
      connection.ends.some(({ mapId }) => mapId === observerMapId) &&
      connection.ends.some(({ mapId }) => world.getMapSnapshot(mapId).castleRoom)
    ) {
      const end = connection.ends.find(({ mapId }) => mapId === observerMapId);
      if (end) {
        const observerMap = world.getMapSnapshot(observerMapId);
        const [bounds] = connectionFeatureBounds(world, connection);
        const a = campaignToMapFeet(observerMap, bounds.min);
        const b = campaignToMapFeet(observerMap, bounds.max);
        const edge = (select) =>
          Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, select(a[axis], b[axis])]));
        // A visible doorway does not authorize either its destination or the rooms beyond it.
        logicalPassages.push({
          id: connection.id,
          mapId: observerMapId,
          kind: 'door',
          open: connection.open === true,
          locked: connection.locked === true,
          pointFeet: end.positionFeet,
          openingFeet: { min: edge(Math.min), max: edge(Math.max) },
        });
      }
    }
    if (
      connection.kind !== 'window' ||
      logicalIds.has(connection.id) ||
      physicalIds.has(connection.id) ||
      connection.building?.kind !== 'window'
    )
      continue;
    const owner = world.getMapSnapshot(connection.building.ownerMapId);
    const spec = owner.terrain.geometry?.structures?.find(
      ({ id }) => id === connection.building.structureId
    );
    if (spec?.building?.nativeWindowLayout !== 1) continue;
    for (const end of connection.ends)
      if (ids.has(end.mapId)) logicalPassages.push(nativeWindowPassage(world, connection, end));
  }
  const outdoorWalkAccesses = [...ids].flatMap((mapId) =>
    (world.getOutdoorWalkAccesses?.(mapId) || []).map((access) =>
      fields(access, [
        'id',
        'name',
        'kind',
        'mapId',
        'pointFeet',
        'surfaceId',
        'detail',
        'stepOffFeet',
      ])
    )
  );
  const assets = {
    location: world.listLocations().find((entry) => entry.id === locationId),
    maps,
    connections,
    doorPanels,
    ...(outdoorWalkAccesses.length ? { outdoorWalkAccesses } : {}),
    ...(logicalPassages.length ? { logicalPassages } : {}),
  };
  return area ? scopeMinsterAssets(world, assets, area) : assets;
}
