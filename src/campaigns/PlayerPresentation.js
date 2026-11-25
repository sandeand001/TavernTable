import * as three from 'three';
import { getBuildingFloorRenderContext } from '../scene/terrain/InteriorCutaway.js';
import { createInteriorStairReliefGeometry } from '../scene/terrain/InteriorStairPreview.js';
import { doorLeafCells } from './CampaignDoors.js';
import { campaignFeetBounds } from './CampaignCoordinates.js';
import { interiorStairTravelCost, MAX_STAIR_RELIEF_COORDINATES } from './InteriorStairGeometry.js';
import { portalPassageEntries } from './CampaignLogicalPassages.js';
import { createShapedInteriorAreaWalls, publicCavernLayout } from './InteriorDungeonWalls.js';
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
  { visibleMapIds = new Set([observerMapId]) } = {}
) {
  const locationId = world.getLocationId(observerMapId);
  const maps = world
    .listLocationMaps(observerMapId)
    .filter(({ id }) => visibleMapIds.has(id))
    .map(({ id }) => {
      const map = world.getMap(id);
      const terrain = fields(map.terrain, [
        'heights',
        'biome',
        'seed',
        'elevationScale',
        'worldElevationUnit',
        'treeDensity',
        'richShading',
        'sightBounds',
        'coverBounds',
        'structureGenerationEnabled',
      ]);
      const physical = world.getMapGeometry(id).save();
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
        ...(map.grid.plannedInterior === true &&
        volume.source === 'generated' &&
        /:(?:wall:(?:north|east|south|west)$|shape:wall$|opening:)/.test(volume.id)
          ? { source: 'generated' }
          : {}),
      }));
      terrain.geometry = {
        version: volumes.some((volume) => volume.throughTerrain)
          ? 4
          : volumes.some((volume) => volume.shape)
            ? 2
            : 1,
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
        ])
      );
      const result = {
        ...fields(map, ['id', 'name', 'originFeet', 'quarterTurns', 'base', 'grid']),
        locationId,
        terrain,
      };
      const stairNavigationPoints = world.getPlannedStairNavigationPoints?.(id) || [];
      if (stairNavigationPoints.length) result.stairNavigationPoints = stairNavigationPoints;
      if (map.building) {
        result.floorContext = {
          ownerMapId: map.building.ownerMapId,
          ...getBuildingFloorRenderContext(world, id),
        };
      }
      return result;
    });
  const ids = new Set(maps.map((map) => map.id));
  const connections = world
    .getConnections()
    .filter(
      (entry) => entry.ends.every((end) => ids.has(end.mapId)) && ids.has(entry.feature.mapId)
    )
    .map((entry) =>
      fields(entry, [
        'id',
        'name',
        'kind',
        'enabled',
        'open',
        'locked',
        'ends',
        'pathFeet',
        'feature',
        'outsideMapId',
      ])
    );
  const doorPanels = world
    .getConnections()
    .filter((entry) => entry.kind === 'door' && entry.ends.some((end) => ids.has(end.mapId)))
    .map((entry) => ({
      id: entry.id,
      mapIds: entry.ends.filter((end) => ids.has(end.mapId)).map((end) => end.mapId),
      cells: doorLeafCells(world, entry).map((cell) =>
        fields(world.toCampaignSolid(entry.feature.mapId, cell), ['min', 'max', 'planes'])
      ),
    }));
  for (const hatch of world.getInteriorHatches?.() || []) {
    if (hatch.open || !ids.has(hatch.mapId)) continue;
    doorPanels.push({
      id: hatch.id,
      mapIds: [hatch.mapId],
      cells: [campaignFeetBounds(world.getMap(hatch.mapId), hatch.bounds)],
    });
  }
  const logicalPassages = (world.getLogicalPassages?.() || []).flatMap((passage) => {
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
    let floorDistanceFeet;
    let elevations;
    if (passage.version === 3) {
      elevations = passage.ends.map((end) =>
        logicalPassageElevationFeet(world.getMap(end.mapId), end)
      );
      floorDistanceFeet = logicalVerticalDistanceFeet(elevations[0], elevations[1]);
    }
    return passage.ends
      .filter((end) => ids.has(end.mapId))
      .map(({ mapId, side, offsetFeet, wallFeet, xFeet, zFeet }) => {
        if (passage.version === 3) {
          const index = passage.ends.findIndex((entry) => entry.mapId === mapId);
          const direction = logicalVerticalDirection(elevations[index], elevations[1 - index]);
          const opening =
            direction === 'down' ? world.getPlannedShaftOpening?.(passage.id, mapId) : null;
          const flight = world.getPlannedStairLayout?.(passage.id);
          const top = flight?.lowerMapId === mapId ? flight.lowerPath.at(-2) : null;
          const lowerEntry =
            flight?.lowerMapId === mapId
              ? logicalStairLowerEntry(world.getMap(mapId), flight, 0)
              : null;
          const floor = top
            ? logicalPassageElevationFeet(world.getMap(mapId), passage.ends[index]) -
              world.getMap(mapId).originFeet.y
            : null;
          let stairRelief;
          if (flight?.upperMapId === mapId && opening) {
            const map = world.getMap(mapId);
            const built = createInteriorStairReliefGeometry({
              world,
              map,
              flight,
              opening,
              upperHeight: map.terrain.heights[zFeet / 5][xFeet / 5],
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
            ...(direction ? { direction } : {}),
            ...(opening ? { openingId: opening.id } : {}),
            ...(flight ? { travelCostFeet: interiorStairTravelCost(flight) } : {}),
            ...(lowerEntry
              ? { stairEntry: { x: flight.lowerPath[0].x, z: flight.lowerPath[0].z } }
              : {}),
            ...(top ? { stairTop: { ...top, y: top.y + floor } } : {}),
            ...(stairRelief ? { stairRelief } : {}),
            ...(passage.kind === 'trap-door' ? { open: passage.open } : {}),
          };
        }
        return {
          id: passage.id,
          mapId,
          side,
          ...(offsetFeet === undefined ? {} : { offsetFeet }),
          ...(wallFeet === undefined ? {} : { wallFeet }),
          ...(passage.kind === 'door' ? { kind: 'door', open: passage.open } : {}),
        };
      });
  });
  return {
    location: world.listLocations().find((entry) => entry.id === locationId),
    maps,
    connections,
    doorPanels,
    ...(logicalPassages.length ? { logicalPassages } : {}),
  };
}
