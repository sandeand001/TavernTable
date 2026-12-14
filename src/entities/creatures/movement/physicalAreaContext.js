import CampaignWorld from '../../../campaigns/CampaignWorld.js';
import PublicPlayerLocation from '../../../campaigns/PublicPlayerLocation.js';
import { TerrainEngine } from '../../../terrain/TerrainEngine.js';
import { buildSurfaceRange } from '../../../terrain/SurfaceNavigation.js';
import { furnitureAtFloor, furnitureTraversal, placedFurniture } from '../FurnitureNavigation.js';
import { navigationGeometry, unmeasuredMovementCells } from './surfaceGeometry.js';
import { createPhysicalMovementArea } from './physicalMovementArea.js';
import { createPhysicalFlightRange } from './physicalFlightMovement.js';
import {
  createMediumMovementContext,
  createPhysicalMediumRange,
} from './physicalMediumMovement.js';
import { movementDifficultTerrainAreas } from './movementTerrain.js';
import {
  getTokenBodyDimensions,
  groundMovementCostMultiplier,
  movementTerrainPolicy,
  getTokenTravelMode,
} from '../TokenMovement.js';

export function physicalAreaSnapshot(gm, token) {
  const difficultTerrainAreas = movementDifficultTerrainAreas(gm);
  const world = gm.campaignWorld;
  const publicAssets =
    world instanceof PublicPlayerLocation
      ? world.getNavigationAssets()
      : gm.publicPlayerPresentation?.assets;
  if (gm.publicPlayerPresentation && !publicAssets)
    throw new Error('The public movement outline requires authorized location assets');
  const scene = publicAssets ? null : (world?.save() ?? null);
  const assets = publicAssets
    ? {
        ...publicAssets,
        maps: publicAssets.maps.map((map) => ({ ...map, terrain: { ...map.terrain } })),
      }
    : null;
  const terrain = gm.terrainEngine.save();
  const furniture = scene
    ? []
    : (gm.placeableMeshPool?.furnitureTargets?.() ?? [])
        .filter(({ kind, floor, bounds }) => kind && floor && bounds)
        .map(({ kind, floor, bounds, heading, halfWidth, ladder }) => ({
          kind,
          floor,
          bounds,
          heading,
          halfWidth,
          ladder,
        }));
  if (scene) {
    scene.creatures = [];
    scene.combat = {
      version: 1,
      active: false,
      turn: 0,
      activeTokenId: null,
      states: [],
      histories: [],
      effects: [],
    };
    scene.view.focusTokenId = null;
  }
  const maps = scene?.maps ?? assets?.maps;
  const map = maps?.find(({ id }) => id === gm.campaignMapId);
  if (maps) {
    if (!map) throw new Error('The movement outline lost its owning map');
    map.terrain = {
      ...map.terrain,
      heights: terrain.heights,
      geometry: terrain.geometry,
      difficultTerrain: terrain.difficultTerrain,
      movementMedia: terrain.movementMedia,
      worldElevationUnit: gm.spatial.elevationUnit,
    };
  }
  return {
    scene,
    difficultTerrainAreas,
    publicAssets: assets,
    mapId: gm.campaignMapId ?? token.mapId ?? 'map-main',
    terrain,
    cols: map?.grid.cols ?? gm.cols,
    rows: map?.grid.rows ?? gm.rows,
    tileWorldSize: gm.spatial.tileWorldSize,
    elevationUnit: gm.spatial.elevationUnit,
    visibleLayers: gm.terrainEngine.visibleLayers,
    publicPlayerPresentation: !!gm.publicPlayerPresentation,
    coverBounds: gm.placeableMeshPool?.targetingCoverBounds?.() ?? [],
    furniture,
    departure: { ...token.world },
    appearanceType: token.type,
    squeezing: token.movementSettings?.squeezing === true,
    ruleset: scene?.ruleset ?? gm.characterServices?.library?.ruleset ?? '2014',
    movementPolicy: movementTerrainPolicy(token, {
      ruleset: scene?.ruleset ?? gm.characterServices?.library?.ruleset ?? '2014',
      travelMode: getTokenTravelMode(token),
    }),
  };
}

export function createPhysicalAreaContext(snapshot) {
  const engine = new TerrainEngine(snapshot.cols, snapshot.rows);
  engine.load(snapshot.terrain);
  engine.configureGeometryScale((snapshot.elevationUnit * 5) / snapshot.tileWorldSize);
  const world = snapshot.publicAssets
    ? new PublicPlayerLocation(snapshot.publicAssets)
    : snapshot.scene
      ? CampaignWorld.fromScene(snapshot.scene, {
          ruleset: snapshot.scene.ruleset,
          // Geometry-only snapshots contain no characters or effects.
          library: { list: () => [] },
        })
      : null;
  if (snapshot.publicAssets) world.viewMapId = snapshot.mapId;
  const gm = {
    cols: snapshot.cols,
    rows: snapshot.rows,
    campaignWorld: world,
    campaignMapId: snapshot.mapId,
    spatial: { tileWorldSize: snapshot.tileWorldSize, elevationUnit: snapshot.elevationUnit },
    terrainEngine: engine,
    difficultTerrainAreas: snapshot.difficultTerrainAreas ?? [],
    publicPlayerPresentation: snapshot.publicPlayerPresentation,
    placeableMeshPool: { targetingCoverBounds: () => snapshot.coverBounds },
  };
  const map = world?.getMapSnapshot(snapshot.mapId);
  const furniture = snapshot.scene ? placedFurniture(map) : snapshot.furniture;
  let geometry;
  let occupancyKey;
  return {
    *outline(query) {
      const { start, allowanceFeet, prone, occupied, incomingDirection } = query;
      const size = query.creatureSize ?? 'medium';
      const token = {
        mapId: snapshot.mapId,
        type: query.appearanceType ?? snapshot.appearanceType,
        creatureSize: size,
        conditions: prone ? ['prone'] : [],
        movementSettings: {
          mode: 'walk',
          type: 'default',
          squeezing: query.squeezing ?? snapshot.squeezing ?? false,
        },
        flightActive: query.travelMode === 'fly',
        swimActive: query.travelMode === 'swim',
        burrowActive: query.travelMode === 'burrow',
      };
      if (['swim', 'burrow'].includes(query.travelMode)) {
        const context = createMediumMovementContext(gm, token, query.travelMode, {
          ruleset: snapshot.ruleset,
          occupied,
          movementPolicy: query.movementPolicy ?? snapshot.movementPolicy,
        });
        const range = createPhysicalMediumRange(context, start, query.mediumBudget);
        return yield* createPhysicalMovementArea(range, { mapId: snapshot.mapId });
      }
      const measured = getTokenBodyDimensions(token);
      const dimensions = {
        height: query.bodyHeightFeet ?? measured.height,
        width: query.bodyRadiusFeet !== undefined ? query.bodyRadiusFeet * 2 : measured.width,
      };
      const policy = query.movementPolicy ?? snapshot.movementPolicy ?? null;
      const costMultiplier =
        query.costMultiplier ?? groundMovementCostMultiplier(token, snapshot.ruleset ?? '2014');
      const nextKey = JSON.stringify([
        query.travelMode ?? 'ground',
        size,
        dimensions,
        policy,
        costMultiplier,
        occupied,
      ]);
      const clearOrigin = geometry?.isOccupiedSpaceClear(start);
      if (nextKey !== occupancyKey || !clearOrigin) {
        geometry = navigationGeometry(gm, furnitureAtFloor(furniture, snapshot.departure), {
          immutable: true,
          bodyHeightFeet: dimensions.height,
          bodyRadiusFeet: dimensions.width / 2,
          movementPolicy: policy,
          avoidDeepWater: (query.travelMode ?? 'ground') === 'ground',
          avoidWater: query.travelMode === 'fly',
          occupied,
          origin: start,
          blockedCells: query.travelMode === 'fly' ? unmeasuredMovementCells(map) : [],
        });
        occupancyKey = nextKey;
      }
      const unit = snapshot.tileWorldSize / 5;
      const range =
        query.travelMode === 'fly'
          ? createPhysicalFlightRange(geometry, start, allowanceFeet, {
              bodyHeightFeet: dimensions.height,
              bodyRadiusFeet: dimensions.width / 2,
              costMultiplier,
            })
          : buildSurfaceRange({
              geometry,
              start: {
                gridX: Math.floor(start.x / 5),
                gridY: Math.floor(start.z / 5),
                xFeet: start.x,
                zFeet: start.z,
                heightFeet: start.y,
              },
              speedFeet: allowanceFeet,
              distanceMetric: 'physical',
              bodyHeightFeet: dimensions.height,
              bodyRadiusFeet: dimensions.width / 2,
              prone,
              costMultiplier,
              canTraverse: furnitureTraversal(furniture, {
                distanceMetric: 'physical',
                start: {
                  gridX: Math.floor(start.x / 5),
                  gridY: Math.floor(start.z / 5),
                  world: { x: start.x * unit, y: start.y * unit, z: start.z * unit },
                },
                tileWorldSize: snapshot.tileWorldSize,
              }),
            });
      range.visibleLayers = query.travelMode === 'fly' ? null : snapshot.visibleLayers;
      return yield* createPhysicalMovementArea(range, {
        mapId: snapshot.mapId,
        incomingDirection: query.travelMode === 'fly' ? null : incomingDirection,
      });
    },
  };
}
