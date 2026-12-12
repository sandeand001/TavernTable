import CampaignWorld from '../../../campaigns/CampaignWorld.js';
import { TerrainEngine } from '../../../terrain/TerrainEngine.js';
import { buildSurfaceRange } from '../../../terrain/SurfaceNavigation.js';
import { furnitureAtFloor, furnitureTraversal, placedFurniture } from '../FurnitureNavigation.js';
import { navigationGeometry, unmeasuredMovementCells } from './surfaceGeometry.js';
import { createPhysicalMovementArea } from './physicalMovementArea.js';
import { createPhysicalFlightRange } from './physicalFlightMovement.js';
import { movementDifficultTerrainAreas } from './movementTerrain.js';
import { creatureBodyDimensions } from '../TokenMovement.js';

export function physicalAreaSnapshot(gm, token) {
  const difficultTerrainAreas = movementDifficultTerrainAreas(gm);
  const scene = gm.campaignWorld?.save() ?? null;
  const terrain = gm.terrainEngine.save();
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
    const map = scene.maps.find(({ id }) => id === gm.campaignMapId);
    if (!map) throw new Error('The movement outline lost its owning map');
    map.terrain = {
      ...map.terrain,
      heights: terrain.heights,
      geometry: terrain.geometry,
      difficultTerrain: terrain.difficultTerrain,
      worldElevationUnit: gm.spatial.elevationUnit,
    };
  }
  return {
    scene,
    difficultTerrainAreas,
    mapId: gm.campaignMapId ?? token.mapId ?? 'map-main',
    terrain,
    cols: gm.cols,
    rows: gm.rows,
    tileWorldSize: gm.spatial.tileWorldSize,
    elevationUnit: gm.spatial.elevationUnit,
    visibleLayers: gm.terrainEngine.visibleLayers,
    publicPlayerPresentation: !!gm.publicPlayerPresentation,
    coverBounds: gm.placeableMeshPool?.targetingCoverBounds?.() ?? [],
    furniture: scene ? [] : (gm.placeableMeshPool?.furnitureTargets?.() ?? []),
    departure: { ...token.world },
  };
}

export function createPhysicalAreaContext(snapshot) {
  const engine = new TerrainEngine(snapshot.cols, snapshot.rows);
  engine.load(snapshot.terrain);
  engine.configureGeometryScale((snapshot.elevationUnit * 5) / snapshot.tileWorldSize);
  const world = snapshot.scene
    ? CampaignWorld.fromScene(snapshot.scene, {
        ruleset: snapshot.scene.ruleset,
        // Geometry-only snapshots contain no characters or effects.
        library: { list: () => [] },
      })
    : null;
  const gm = {
    campaignWorld: world,
    campaignMapId: snapshot.mapId,
    spatial: { tileWorldSize: snapshot.tileWorldSize },
    terrainEngine: engine,
    difficultTerrainAreas: snapshot.difficultTerrainAreas ?? [],
    publicPlayerPresentation: snapshot.publicPlayerPresentation,
    placeableMeshPool: { targetingCoverBounds: () => snapshot.coverBounds },
  };
  const furniture = world
    ? placedFurniture(world.getMapSnapshot(snapshot.mapId))
    : snapshot.furniture;
  let geometry;
  let occupancyKey;
  return {
    *outline(query) {
      const { start, allowanceFeet, prone, occupied, incomingDirection } = query;
      const size = query.creatureSize ?? 'medium';
      const dimensions = creatureBodyDimensions(size);
      const nextKey = JSON.stringify([query.travelMode ?? 'ground', size, occupied]);
      const clearOrigin = geometry?.isOccupiedSpaceClear(start);
      if (nextKey !== occupancyKey || !clearOrigin) {
        geometry = navigationGeometry(gm, furnitureAtFloor(furniture, snapshot.departure), {
          immutable: true,
          bodyHeightFeet: dimensions.height,
          bodyRadiusFeet: dimensions.width / 2,
          occupied,
          origin: start,
          blockedCells:
            query.travelMode === 'fly'
              ? unmeasuredMovementCells(world?.getMapSnapshot(snapshot.mapId))
              : [],
        });
        occupancyKey = nextKey;
      }
      const unit = snapshot.tileWorldSize / 5;
      const range =
        query.travelMode === 'fly'
          ? createPhysicalFlightRange(geometry, start, allowanceFeet, {
              bodyHeightFeet: dimensions.height,
              bodyRadiusFeet: dimensions.width / 2,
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
