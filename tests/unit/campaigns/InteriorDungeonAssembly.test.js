import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import * as three from 'three';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../helpers/sceneState.js';
import {
  createAutomaticInteriorPlan,
  createDungeonInteriorPlan,
} from '../../../src/campaigns/InteriorLayoutGeneration.js';
import {
  CAVERN_BIOME_KEYS,
  PLANNED_INTERIOR_BIOMES,
} from '../../../src/config/biome/BiomeConstants.js';
import {
  CONSTRUCTION_MATERIALS,
  getConstructionAppearance,
} from '../../../src/config/biome/ConstructionPalettes.js';
import { logicalPassageEndpoint } from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { boundsIntersectSolid, pointInsideSolid } from '../../../src/terrain/ConvexGeometry.js';
import { FootprintIndex } from '../../../src/terrain/FootprintIndex.js';
import { navigationGeometry } from '../../../src/scene/token-adapter/movement/SurfaceMotion.js';
import { interiorStairLayout } from '../../../src/campaigns/InteriorStairGeometry.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { buildExteriorCavernWallGeometry } from '../../../src/scene/terrain/ExteriorCavernWallView.js';
import { interiorFootprint } from '../../../src/scene/terrain/InteriorFootprint.js';
import { getMapTerrainAppearance } from '../../../src/scene/terrain/TerrainMaterialFactory.js';
import {
  BoundaryWallCutaway,
  dungeonBoundaryWalls,
} from '../../../src/scene/terrain/BoundaryWallCutaway.js';
import { buildPlayerTerrainView } from '../../../src/scene/terrain/PlayerTerrainView.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import PublicPlayerLocation from '../../../src/ui/sessions/PublicPlayerLocation.js';
import { logicalPassageSight } from '../../../src/campaigns/LogicalPassageSight.js';
import { getConnectionTravelOption } from '../../../src/campaigns/CampaignTravel.js';
import {
  addLogicalCavernArea,
  createLogicalCavernNetwork,
} from '../../../src/campaigns/CampaignLogicalPassages.js';
import {
  createInteriorAreaTerrain,
  planInteriorAreaScenery,
  shapedInteriorRoutes,
} from '../../../src/campaigns/InteriorAreaTerrain.js';
import { createCavernInterior } from '../../../src/terrain/generation/CavernInteriors.js';
import {
  interiorAreaCellMask,
  interiorAreaContains,
  interiorWallGridLocation,
} from '../../../src/campaigns/InteriorAreaShape.js';
import { hearthfoldCaveWallCoverage } from '../../../src/scene/terrain/HearthfoldCaveWalls.js';
import { validateShaftOpenings } from '../../../src/campaigns/InteriorShaftGeometry.js';
import { physicalSegmentSight } from '../../../src/campaigns/PhysicalMapQueries.js';
import {
  addBlankLocationMap,
  ensureCampaignLocations,
} from '../../../src/campaigns/CampaignLocations.js';
import { removePlannedInterior } from '../../../src/campaigns/CampaignBiomePlan.js';

function fixture() {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const scene = CampaignWorld.fromScene(original, context).save();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'first',
        name: 'Entry',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 5,
        depthFeet: 10,
      },
      {
        id: 'second',
        name: 'Vault',
        floorId: 'ground',
        xFeet: 15,
        zFeet: 0,
        widthFeet: 10,
        depthFeet: 10,
      },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'first', side: 'east', offsetFeet: 0 },
          { areaId: 'second', side: 'west', offsetFeet: 0 },
        ],
      },
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'first', side: 'west', offsetFeet: 0 }] },
    ],
  };
  return { scene, context, plan };
}

function useLegacyShapedCaverns(prepared, plan, recipeVersion = 13) {
  for (const { areaId, mapId } of prepared.areas) {
    const area = plan.areas.find(({ id }) => id === areaId);
    const map = prepared.scene.maps.find(({ id }) => id === mapId);
    if (!area.shape || !CAVERN_BIOME_KEYS.includes(map.terrain.biome)) continue;
    const terrain = createInteriorAreaTerrain(plan, areaId, {
      biomeKey: map.terrain.biome,
      seed: map.terrain.seed,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
      connectorFixtureVersion: 4,
      recipeVersion,
    });
    Object.assign(map.terrain, terrain);
    delete map.grid.interiorMask;
    delete map.grid.exteriorWalls;
  }
  return prepared;
}

function expectRoomViewFootprint(world, assets, floor, inside, outside) {
  for (const viewer of [world, new PublicPlayerLocation(assets)]) {
    const map = viewer.getMap('map-main');
    const rendered = buildPlayerTerrainView({
      world: viewer,
      map,
      observer: { id: 'observer', mapId: map.id, pose: { world: { x: 2, y: floor, z: 2 } } },
      visibleMapIds: new Set([map.id]),
      obstacles: [],
      three,
    });
    const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
    const mesh = new three.Mesh(rendered, material);
    const hits = ([x, z]) =>
      new three.Raycaster(new three.Vector3(x, 20, z), new three.Vector3(0, -1, 0)).intersectObject(
        mesh
      );
    try {
      expect(hits(inside).length).toBeGreaterThan(0);
      if (map.grid.exteriorWalls)
        expect(
          hits(outside).some(
            (hit) =>
              hit.face.normal.y > 0.9 &&
              Math.abs(hit.point.y - floor) <= map.terrain.worldElevationUnit * 1.1 + 1e-4
          )
        ).toBe(false);
      else expect(hits(outside)).toHaveLength(0);
    } finally {
      rendered.dispose();
      material.dispose();
    }
  }
}

test.each([
  [5, [3, 5, 5, 5, 3]],
  [9, [5, 7, 9, 9, 9, 9, 9, 7, 5]],
  [16, [6, 10, 12, 14, 14, 16, 16, 16, 16, 16, 16, 14, 14, 12, 10, 6]],
])('a %s-cell circular footprint follows the filled pixel-circle pattern', (size, rows) => {
  const mask = interiorAreaCellMask({
    widthFeet: size * 5,
    depthFeet: size * 5,
    shape: {
      parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: size * 5, depthFeet: size * 5 }],
    },
  });
  expect(mask.map((row) => row.filter(Boolean).length)).toEqual(rows);
});

test.each(CAVERN_BIOME_KEYS)(
  '%s keeps the drawn circular footprint largely playable',
  (biomeKey) => {
    const area = {
      id: 'round',
      floorId: 'ground',
      xFeet: 0,
      zFeet: 0,
      widthFeet: 80,
      depthFeet: 80,
      shape: {
        parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 80, depthFeet: 80 }],
      },
    };
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [area],
      connections: [
        {
          id: 'exit',
          kind: 'outside',
          ends: [
            {
              areaId: 'round',
              side: 'north',
              offsetFeet: 35,
              wallFeet: 40 - Math.sqrt(40 ** 2 - 2.5 ** 2),
            },
          ],
        },
      ],
    };
    const terrain = createInteriorAreaTerrain(plan, area.id, { biomeKey, seed: 42 });
    const heights = terrain.heights.flatMap((row, z) =>
      row.filter((_, x) => terrain.interiorMask[z][x])
    );
    expect(heights.filter((height) => height <= -5).length / heights.length).toBeGreaterThanOrEqual(
      0.95
    );
    for (const z of [0, 15]) {
      const edge = terrain.heights[z].filter((_, x) => terrain.interiorMask[z][x]);
      expect(edge.filter((height) => height <= -5).length / edge.length).toBeGreaterThanOrEqual(
        0.8
      );
    }
    expect(new Set(heights.filter((height) => height <= -5)).size).toBeGreaterThan(1);
    const geometry = new TerrainGeometry({
      widthFeet: 80,
      depthFeet: 80,
      getTerrainHeightFeet: (x, z) => terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
    });
    geometry.load(terrain.geometry);
    const range = buildSurfaceRange({
      geometry,
      start: { gridX: 8, gridY: 8, heightFeet: terrain.heights[8][8] * 1.5 },
      speedFeet: 1500,
    });
    const reachable = new Set(
      [...range.tiles.values()].map(({ gridX, gridY }) => `${gridX}:${gridY}`)
    );
    const accessible = terrain.interiorMask.flatMap((row, z) =>
      row.filter((inside, x) => inside && reachable.has(`${x}:${z}`))
    );
    expect(accessible.length / heights.length).toBeGreaterThanOrEqual(0.95);
  }
);

test('a large circular cavern retains natural floor variation for a flat-producing seed', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'round',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 60,
        depthFeet: 60,
        shape: { parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 }] },
      },
    ],
    connections: [
      {
        id: 'exit',
        kind: 'outside',
        ends: [
          {
            areaId: 'round',
            side: 'north',
            offsetFeet: 25,
            wallFeet: 30 - Math.sqrt(30 ** 2 - 2.5 ** 2),
          },
        ],
      },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, 'round', {
    biomeKey: 'cavern',
    seed: 4180000542,
  });
  const floor = terrain.heights.flatMap((row, z) =>
    row.filter((_, x) => terrain.interiorMask[z][x])
  );
  expect(new Set(floor).size).toBeGreaterThan(1);
});

test.each(PLANNED_INTERIOR_BIOMES)(
  '%s places physical walls outside the drawn rectangular room',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [{ id: 'room', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 30 }],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const map = world.getMap('map-main');
    const floor = map.terrain.heights[3][0] * 1.5;
    const body = {
      min: { x: 0.1, y: floor + 0.1, z: 14.5 },
      max: { x: 0.9, y: floor + 4.9, z: 15.5 },
    };
    expect(world.getMapGeometry('map-main').isSpaceClear(body)).toBe(true);
    const outside = { x: -0.5, y: floor + 4, z: 15 };
    expect(
      world.getObstacles({ mapId: 'map-main' }).some((solid) => pointInsideSolid(outside, solid))
    ).toBe(true);
    const opening = { x: 12.5, y: floor + 4, z: -0.5 };
    const closedWall = { x: 7.5, y: floor + 4, z: -0.5 };
    expect(
      world.getObstacles({ mapId: 'map-main' }).some((solid) => pointInsideSolid(opening, solid))
    ).toBe(false);
    expect(
      world.getObstacles({ mapId: 'map-main' }).some((solid) => pointInsideSolid(closedWall, solid))
    ).toBe(true);
    const navigation = navigationGeometry({
      campaignWorld: world,
      campaignMapId: 'map-main',
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry('map-main') },
    });
    expect(
      navigation.isGroundSpaceClear(
        {
          min: { x: -0.75, y: floor + 0.1, z: 14.5 },
          max: { x: -0.25, y: floor + 4.9, z: 15.5 },
        },
        floor + 2.5
      )
    ).toBe(false);
    const assets = playerRenderAssets(world, 'map-main');
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const invalid = JSON.parse(JSON.stringify(assets));
    invalid.maps[0].quarterTurns = 1;
    expect(() => validatePlayerAssets(invalid)).toThrow('public exterior walls');
    const playerWorld = new PublicPlayerLocation(assets);
    expect(
      playerWorld
        .getObstacles({ mapId: 'map-main' })
        .some((solid) => pointInsideSolid(outside, solid))
    ).toBe(true);
    for (const viewer of [world, playerWorld]) {
      const walls = buildExteriorCavernWallGeometry({
        world: viewer,
        map: viewer.getMap('map-main'),
        three,
      });
      expect(walls).not.toBeNull();
      walls.computeBoundingBox();
      expect(walls.boundingBox.min.x).toBeLessThan(0);
      walls.dispose();
    }
  }
);

test.each(['dungeon', 'cavern'])(
  '%s keeps a joined room playable while blocking its outside notch',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'room',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 30,
          depthFeet: 30,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
              { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
            ],
          },
        },
      ],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 5 }] },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const map = world.getMap('map-main');
    const floor = map.terrain.heights[3][0] * 1.5;
    const body = (x, z) => ({
      min: { x: x - 0.3, y: floor + 0.1, z: z - 0.3 },
      max: { x: x + 0.3, y: floor + 4.9, z: z + 0.3 },
    });
    expect(world.getMapGeometry('map-main').isSpaceClear(body(0.5, 17.5))).toBe(true);
    expect(world.getMapGeometry('map-main').isSpaceClear(body(17.5, 17.5))).toBe(false);
    expect(world.findLocalSupport('map-main', { x: 3.5, y: 30, z: 3.5 })).toBeNull();
  }
);

test.each(['dungeon', 'cavern'])(
  '%s circular room walls stay outside its pixel-grid footprint',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'round',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 80,
          depthFeet: 80,
          shape: { parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 80, depthFeet: 80 }] },
        },
      ],
      connections: [
        {
          id: 'exit',
          kind: 'outside',
          ends: [
            {
              areaId: 'round',
              side: 'north',
              offsetFeet: 35,
              wallFeet: 40 - Math.sqrt(40 ** 2 - 2.5 ** 2),
            },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const map = world.getMap('map-main');
    const shell = world.getExteriorInteriorWalls('map-main');
    expect(shell.cells.length).toBeGreaterThan(0);
    for (const cell of shell.cells) {
      const bounds = {
        minX: cell.bounds.min.x - shell.paddingFeet,
        maxX: cell.bounds.max.x - shell.paddingFeet,
        minZ: cell.bounds.min.z - shell.paddingFeet,
        maxZ: cell.bounds.max.z - shell.paddingFeet,
      };
      for (let z = 0; z < map.grid.rows; z++)
        for (let x = 0; x < map.grid.cols; x++)
          if (map.grid.interiorMask[z][x])
            expect(
              bounds.minX < (x + 1) * 5 - 1e-7 &&
                bounds.maxX > x * 5 + 1e-7 &&
                bounds.minZ < (z + 1) * 5 - 1e-7 &&
                bounds.maxZ > z * 5 + 1e-7
            ).toBe(false);
    }
  }
);

test('a joined L-shaped room generates one continuous physical room and survives reopening', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'joined',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'joined', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const result = prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed: 42 });
  const reopened = decodeScene(encodeScene(result.scene, context), context);
  expect(reopened.interiorLayouts[0].plan).toEqual(plan);
  expect(result.areas).toHaveLength(1);
  const world = CampaignWorld.fromScene(reopened, context);
  const geometry = world.getMapGeometry('map-main');
  const body = (x, z) => ({
    min: { x: x - 0.4, y: 0.1, z: z - 0.4 },
    max: { x: x + 0.4, y: 5, z: z + 0.4 },
  });
  expect(geometry.isSpaceClear(body(5, 10))).toBe(true);
  expect(geometry.isSpaceClear(body(20, 20))).toBe(false);
  expect(geometry.isSpaceClear(body(15, 0.5))).toBe(true);
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 1, gridY: 0, heightFeet: 0 },
    speedFeet: 100,
  });
  expect(getSurfaceRoute(range, 1, 5, { heightFeet: 0 })).not.toBeNull();
  expect(getSurfaceRoute(range, 4, 4, { heightFeet: 0 })).toBeNull();
  const obstacles = world.getObstacles({ mapId: 'map-main' });
  expect(physicalSegmentSight({ x: 5, y: 4, z: 5 }, { x: 5, y: 4, z: 25 }, obstacles)).toBe(true);
  expect(physicalSegmentSight({ x: 25, y: 4, z: 5 }, { x: 5, y: 4, z: 25 }, obstacles)).toBe(false);
  const assets = playerRenderAssets(world, 'map-main');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const playerWorld = new PublicPlayerLocation(assets);
  expect(playerWorld.getExteriorInteriorWalls('map-main').specs).toEqual(
    world.getExteriorInteriorWalls('map-main').specs
  );
  const before = geometry.save();
  expectRoomViewFootprint(world, assets, 0, [1, 3], [4, 4]);
  expect(geometry.save()).toEqual(before);
});

test.each(['dungeon', 'cavern'])(
  'a circular %s room has a curved physical boundary',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'circle',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 25,
          depthFeet: 25,
          shape: {
            parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }],
          },
        },
      ],
      connections: [
        {
          id: 'outside',
          kind: 'outside',
          ends: [{ areaId: 'circle', side: 'north', offsetFeet: 10 }],
        },
      ],
    };
    const result = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const reopened = decodeScene(encodeScene(result.scene, context), context);
    const map = reopened.maps.find(({ id }) => id === 'map-main');
    const world = CampaignWorld.fromScene(reopened, context);
    const geometry = world.getMapGeometry('map-main');
    const floor = map.terrain.heights[2][2] * 1.5;
    const body = (x, z) => ({
      min: { x: x - 0.4, y: floor + 0.1, z: z - 0.4 },
      max: { x: x + 0.4, y: floor + 5, z: z + 0.4 },
    });
    expect(geometry.isSpaceClear(body(12.5, 12.5))).toBe(true);
    expect(geometry.isSpaceClear(body(2.5, 2.5))).toBe(false);
    if (biomeKey === 'dungeon') expect(geometry.isSpaceClear(body(7.5, 7.5))).toBe(true);
    else expect(map.grid.interiorMask[1][1]).toBe(true);
    expect(reopened.interiorLayouts[0].plan).toEqual(plan);
    expectRoomViewFootprint(
      world,
      playerRenderAssets(world, 'map-main'),
      map.terrain.heights[2][2] * map.terrain.worldElevationUnit,
      [2.5, 2.5],
      biomeKey === 'cavern' ? [0, 0] : [0.1, 0.1]
    );
  }
);

test('a ring-shaped room keeps its center empty in DM and player terrain views', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'ring',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 25,
        depthFeet: 25,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 5 },
            { kind: 'rectangle', xFeet: 20, zFeet: 5, widthFeet: 5, depthFeet: 15 },
            { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 25, depthFeet: 5 },
            { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 15 },
          ],
        },
      },
    ],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'ring', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const result = prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed: 42 });
  const world = CampaignWorld.fromScene(result.scene, context);
  expectRoomViewFootprint(world, playerRenderAssets(world, 'map-main'), 0, [2.5, 0.5], [2.5, 2.5]);
  const cavern = createInteriorAreaTerrain(plan, 'ring', {
    biomeKey: 'cavern',
    seed: 42,
    recipeVersion: 13,
  });
  for (let z = 0; z < cavern.heights.length; z++)
    for (let x = 0; x < cavern.heights[z].length; x++)
      if (interiorAreaContains(plan.areas[0], (x + 0.5) * 5, (z + 0.5) * 5))
        expect(cavern.heights[z][x]).toBeLessThanOrEqual(-5);
});

test('a five-foot-wide cavern ring stays walkable around its entire footprint', () => {
  const area = {
    id: 'ring',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 60,
    depthFeet: 60,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 55, zFeet: 5, widthFeet: 5, depthFeet: 50 },
        { kind: 'rectangle', xFeet: 0, zFeet: 55, widthFeet: 60, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 50 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'ring', side: 'north', offsetFeet: 25 }] },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, area.id, { biomeKey: 'cavern', seed: 42 });
  const geometry = new TerrainGeometry({
    widthFeet: 60,
    depthFeet: 60,
    getTerrainHeightFeet: (x, z) => terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
  });
  geometry.load(terrain.geometry);
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 5, gridY: 0, heightFeet: -12 },
    speedFeet: 500,
  });
  for (let z = 0; z < 12; z++)
    for (let x = 0; x < 12; x++)
      if (terrain.interiorMask[z][x])
        expect(getSurfaceRoute(range, x, z, { heightFeet: -12 })).not.toBeNull();
  const body = (x, z) => ({
    min: { x: x - 0.2, y: -11.9, z: z - 0.2 },
    max: { x: x + 0.2, y: -7, z: z + 0.2 },
  });
  expect(geometry.isSpaceClear(body(0.5, 32.5))).toBe(true);
  expect(geometry.isSpaceClear(body(2.5, 32.5))).toBe(true);
  expect(geometry.isSpaceClear(body(27.5, 0.5))).toBe(true);
  const { scene, context } = fixture();
  const world = CampaignWorld.fromScene(
    prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      biomeKey: 'cavern',
      seed: 42,
    }).scene,
    context
  );
  expect(
    world
      .getObstacles({ mapId: 'map-main' })
      .some((solid) => pointInsideSolid({ x: -0.5, y: -7, z: 32.5 }, solid))
  ).toBe(true);
});

test.each(['rectangle', 'circle'])(
  'a five-foot shaped %s cavern retains a usable entrance',
  (kind) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'room',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 5,
          depthFeet: 5,
          shape: { parts: [{ kind, xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 }] },
        },
      ],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 0 }] },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey: 'cavern',
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const passage = world.getLogicalPassages('map-main')[0];
    const entry = logicalPassageEndpoint(world.getMap('map-main'), passage.ends[0]).world;
    expect(world.getMap('map-main').grid.interiorMask).toEqual([[true]]);
    expect(() => world.planLogicalPassage(passage.id, 'map-main', entry)).not.toThrow();
  }
);

test.each([
  {
    name: 'joined',
    parts: [
      { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
      { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
    ],
  },
  {
    name: 'circular',
    size: 55,
    parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 55, depthFeet: 55 }],
  },
  {
    name: 'ring',
    parts: [
      { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 5 },
      { kind: 'rectangle', xFeet: 55, zFeet: 5, widthFeet: 5, depthFeet: 50 },
      { kind: 'rectangle', xFeet: 0, zFeet: 55, widthFeet: 60, depthFeet: 5 },
      { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 50 },
    ],
  },
])(
  'legacy $name cavern floors support their grid without protruding rock cells',
  ({ parts, size = 60 }) => {
    const area = {
      id: 'room',
      floorId: 'ground',
      xFeet: 0,
      zFeet: 0,
      widthFeet: size,
      depthFeet: size,
      shape: { parts },
    };
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [area],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 25 }] },
      ],
    };
    const terrain = createInteriorAreaTerrain(plan, area.id, {
      biomeKey: 'cavern',
      seed: 42,
      recipeVersion: 13,
    });
    const geometry = new TerrainGeometry({
      widthFeet: area.widthFeet,
      depthFeet: area.depthFeet,
      getTerrainHeightFeet: (x, z) => terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
    });
    geometry.load(terrain.geometry);
    const mismatches = [];
    const ridges = [];
    for (let z = 0; z < terrain.heights.length; z++)
      for (let x = 0; x < terrain.heights[z].length; x++) {
        if (!interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5)) continue;
        const height = terrain.heights[z][x];
        if (height > -5) {
          ridges.push([x, z]);
          continue;
        }
        const expected = height * 1.5;
        if (
          geometry
            .getSolidSpansAt((x + 0.5) * 5, (z + 0.5) * 5)
            .some((span) => span.id === `${area.id}:shape:wall` && span.top > expected + 5)
        )
          continue;
        const support = geometry.findSupport((x + 0.5) * 5, (z + 0.5) * 5, {
          belowFeet: expected + 1e-6,
          clearanceFeet: 5,
        });
        if (!support || Math.abs(support.heightFeet - expected) > 1e-6)
          mismatches.push({ x, z, expected, actual: support?.heightFeet });
      }
    expect(mismatches.slice(0, 3)).toEqual([]);
    expect(ridges).toEqual([]);
  }
);

test('exterior cavern walls are physical outside the drawn floor and leave passage tunnels clear', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'room',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 15 },
            { kind: 'rectangle', xFeet: 0, zFeet: 15, widthFeet: 15, depthFeet: 15 },
          ],
        },
      },
    ],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    biomeKey: 'cavern',
    seed: 42,
  });
  useLegacyShapedCaverns(prepared, plan);
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const map = world.getMap('map-main');
  expect([map.grid.cols, map.grid.rows]).toEqual([6, 6]);
  const floor = map.terrain.heights[0][0] * 1.5;
  const obstacles = world.getObstacles({ mapId: 'map-main' });
  const sight = (x) =>
    physicalSegmentSight({ x, y: floor + 5, z: -4 }, { x, y: floor + 5, z: -1 }, obstacles);
  expect(sight(7.5)).toBe(false);
  expect(sight(12.5)).toBe(true);
  const movementBlocked = (x, solids) => {
    const body = {
      min: { x: x - 0.5, y: floor + 0.1, z: -4 },
      max: { x: x + 0.5, y: floor + 4.9, z: -1 },
    };
    return solids.some((solid) => boundsIntersectSolid(body, solid, 1e-6));
  };
  expect(movementBlocked(7.5, obstacles)).toBe(true);
  expect(movementBlocked(12.5, obstacles)).toBe(false);
  const walls = buildExteriorCavernWallGeometry({
    world,
    map,
    three,
    includeLintelAttribute: true,
  });
  walls.computeBoundingBox();
  expect(walls.boundingBox.min.x).toBeCloseTo(-1);
  expect(walls.boundingBox.min.z).toBeCloseTo(-1);
  expect(walls.boundingBox.max.x).toBeCloseTo(7);
  expect(walls.boundingBox.max.z).toBeCloseTo(7);
  expect(Array.from(walls.getAttribute('dungeonLintel').array)).toContain(1);
  walls.dispose();
  const boundary = dungeonBoundaryWalls({
    geometry: world.getMapGeometry('map-main'),
    cols: map.grid.cols,
    rows: map.grid.rows,
    tileWorldSize: map.grid.tileWorldSize,
    plannedInterior: true,
    exteriorCavern: world.getExteriorCavernWalls('map-main'),
  });
  expect(boundary.cells[0]).toBe(1);
  const cutaway = new BoundaryWallCutaway({
    cols: map.grid.cols,
    rows: map.grid.rows,
    getHeight: (x, z) => map.terrain.heights[z][x],
    tileWorldSize: map.grid.tileWorldSize,
    elevationUnit: map.terrain.worldElevationUnit,
    three,
    boundary,
  });
  const cutawayWalls = buildExteriorCavernWallGeometry({
    world,
    map,
    three,
    includeLintelAttribute: true,
    getBoundaryWallCell: (x, z, span) => cutaway.boundaryCell(x, z, span),
  });
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const mesh = new three.Mesh(cutawayWalls, material);
  const camera = new three.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(3, 25, 3);
  camera.lookAt(3, -2.4, 3.001);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  cutaway.attach(mesh);
  const overhead = (x) =>
    new three.Raycaster(
      new three.Vector3(x, 25, -0.5),
      new three.Vector3(0, -1, 0)
    ).intersectObject(mesh).length;
  expect(overhead(2.5)).toBeGreaterThan(0);
  cutaway.update(camera);
  expect(overhead(2.5)).toBe(0);
  expect(overhead(1.5)).toBeGreaterThan(0);
  cutawayWalls.dispose();
  material.dispose();
  const assets = playerRenderAssets(world, 'map-main');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const playerWorld = new PublicPlayerLocation(assets);
  const publicWalls = buildExteriorCavernWallGeometry({
    world: playerWorld,
    map: playerWorld.getMap('map-main'),
    three,
  });
  expect(publicWalls).not.toBeNull();
  publicWalls.computeBoundingBox();
  expect(publicWalls.boundingBox.min.x).toBeCloseTo(-1);
  publicWalls.dispose();
  const publicObstacles = playerWorld.getObstacles({ mapId: 'map-main' });
  const publicSight = (x) =>
    physicalSegmentSight({ x, y: floor + 5, z: -4 }, { x, y: floor + 5, z: -1 }, publicObstacles);
  expect(publicSight(7.5)).toBe(false);
  expect(publicSight(12.5)).toBe(true);
  expect(movementBlocked(7.5, publicObstacles)).toBe(true);
  expect(movementBlocked(12.5, publicObstacles)).toBe(false);
});

test.each(['rectangle', 'circle'])(
  'a shaped %s cavern has continuous, irregular physical rock faces outside its floor',
  (kind) => {
    const { scene, context } = fixture();
    const area = {
      id: 'room',
      floorId: 'ground',
      xFeet: 0,
      zFeet: 0,
      widthFeet: 60,
      depthFeet: 60,
      shape: { parts: [{ kind, xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 }] },
    };
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [area],
      connections: [
        {
          id: 'exit',
          kind: 'outside',
          ends: [
            {
              areaId: 'room',
              side: 'south',
              offsetFeet: 25,
              ...(kind === 'circle' ? { wallFeet: 30 + Math.sqrt(30 ** 2 - 2.5 ** 2) } : {}),
            },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      biomeKey: 'cavern',
      seed: 42,
    });
    useLegacyShapedCaverns(prepared, plan);
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const assets = playerRenderAssets(world, 'map-main');
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const viewers = [world, new PublicPlayerLocation(assets)];
    const floor = -12;
    const samples =
      kind === 'circle'
        ? [0, Math.PI / 4, (3 * Math.PI) / 4, Math.PI, (7 * Math.PI) / 4].map((angle) => ({
            x: 30 + 30 * Math.cos(angle),
            z: 30 + 30 * Math.sin(angle),
            nx: Math.cos(angle),
            nz: Math.sin(angle),
          }))
        : [5, 15, 25, 35, 45, 55].map((x) => ({ x, z: 0, nx: 0, nz: -1 }));
    for (const viewer of viewers) {
      const obstacles = viewer.getObstacles({ mapId: 'map-main' });
      const index = new FootprintIndex(obstacles);
      const boundary = (sample, height) => {
        for (let distance = -1.5; distance <= 4.5; distance += 0.05) {
          const point = {
            x: sample.x + sample.nx * distance,
            y: floor + height,
            z: sample.z + sample.nz * distance,
          };
          if (index.atPoint(point.x, point.z).some((solid) => pointInsideSolid(point, solid)))
            return distance;
        }
        throw new Error('The cavern boundary is missing physical rock');
      };
      const depths = samples.map((sample) => boundary(sample, 6));
      const continuity =
        kind === 'circle'
          ? Array.from({ length: 96 }, (_, index) => {
              const angle = (index * Math.PI * 2) / 96;
              return {
                x: 30 + 30 * Math.cos(angle),
                z: 30 + 30 * Math.sin(angle),
                nx: Math.cos(angle),
                nz: Math.sin(angle),
              };
            })
          : samples;
      for (const sample of continuity) {
        expect(Math.abs(boundary(sample, 9.9) - boundary(sample, 10.1))).toBeLessThan(0.3);
        if (!(kind === 'circle' && sample.z > 59 && sample.x >= 25 && sample.x <= 30))
          expect(boundary(sample, 3)).toBeGreaterThanOrEqual(-0.1);
      }
      expect(Math.min(...depths)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(1);
    }
  }
);

test('version-12 shaped caverns retain their original walls in host and player views', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'room',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: { parts: [{ kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 30 }] },
      },
    ],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    biomeKey: 'cavern',
    seed: 42,
  });
  Object.assign(
    prepared.scene.maps.find(({ id }) => id === 'map-main').terrain,
    createInteriorAreaTerrain(plan, 'room', { biomeKey: 'cavern', seed: 42, recipeVersion: 12 })
  );
  delete prepared.scene.maps.find(({ id }) => id === 'map-main').grid.interiorMask;
  delete prepared.scene.maps.find(({ id }) => id === 'map-main').grid.exteriorWalls;
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const assets = playerRenderAssets(world, 'map-main');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const playerWorld = new PublicPlayerLocation(assets);
  for (const viewer of [world, playerWorld]) {
    const shell = viewer.getExteriorCavernWalls('map-main');
    expect(shell.version).toBe(12);
    expect(shell.geometry.save().volumes.some(({ id }) => id.includes(':shape:natural:'))).toBe(
      false
    );
    expect(
      shell.geometry.getSolidSpansAt(2.5, 12.5).some((span) => span.materialRole === 'rock')
    ).toBe(true);
  }
});

test('a shared exterior wall still blocks sight outside its doorway', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'first',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [{ kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 30 }],
        },
      },
      { id: 'second', floorId: 'ground', xFeet: 30, zFeet: 0, widthFeet: 10, depthFeet: 30 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'first', side: 'east', offsetFeet: 10 },
          { areaId: 'second', side: 'west', offsetFeet: 10 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    biomeKey: 'cavern',
    seed: 42,
  });
  useLegacyShapedCaverns(prepared, plan);
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const floor = world.getMap('map-main').terrain.heights[0][0] * 1.5;
  const obstacles = world.getObstacles({ mapId: 'map-main' });
  expect(
    physicalSegmentSight(
      { x: 28, y: floor + 5, z: 2.5 },
      { x: 32, y: floor + 5, z: 2.5 },
      obstacles
    )
  ).toBe(false);
  const assets = playerRenderAssets(world, 'map-main');
  const hiddenMapId = prepared.areas.find(({ areaId }) => areaId === 'second').mapId;
  expect(JSON.stringify(assets)).not.toContain(hiddenMapId);
  expect(JSON.stringify(assets.maps[0].terrain.exteriorCavern)).not.toMatch(/neighbor|second/);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const invalid = JSON.parse(JSON.stringify(assets));
  invalid.maps[0].terrain.exteriorCavern.neighbor = { mapId: hiddenMapId };
  expect(() => validatePlayerAssets(invalid)).toThrow('public exterior cavern is invalid');
  const alternate = JSON.parse(JSON.stringify(plan));
  alternate.areas[1].xFeet = 45;
  const relocated = prepareDungeonInteriorScene(scene, context, alternate, {
    mapId: 'map-main',
    biomeKey: 'cavern',
    seed: 42,
  });
  useLegacyShapedCaverns(relocated, alternate);
  const otherWorld = CampaignWorld.fromScene(relocated.scene, context);
  const naturalCuts = (viewer) =>
    viewer
      .getMapGeometry('map-main')
      .save()
      .volumes.filter(({ id }) => id.includes(':shape:natural:'));
  expect(naturalCuts(world)).not.toEqual(naturalCuts(otherWorld));
  expect(assets.maps[0].terrain.geometry).toEqual(
    playerRenderAssets(otherWorld, 'map-main').maps[0].terrain.geometry
  );
});

test.each([
  [0, 1.5],
  [1, 1.5],
  [17, 1.5],
  [42, 1.5],
  [61, 1.5],
  [3172674558, 1.5],
  [42, 3],
])('a shaped cavern has usable natural relief with seed %s and scale %s', (seed, feetPerLevel) => {
  const area = {
    id: 'cavern',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 60,
    depthFeet: 60,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
        { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'cavern', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, area.id, {
    biomeKey: 'cavern',
    seed,
    feetPerLevel,
    recipeVersion: 13,
  });
  const inside = terrain.heights.flatMap((row, z) =>
    row.filter((_, x) => interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5))
  );
  expect(new Set(inside.filter((height) => height <= -5)).size).toBeGreaterThan(1);
  expect(inside.every((height) => height <= -5)).toBe(true);
  expect(terrain.cavern.version).toBe(13);
  for (let z = 0; z < terrain.heights.length; z++)
    for (let x = 0; x < terrain.heights[z].length; x++) {
      if (!interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5)) continue;
      const height = terrain.heights[z][x];
      if (height > -5) continue;
      for (const [dx, dz] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ]) {
        const neighbor = terrain.heights[z + dz]?.[x + dx];
        if (
          neighbor === undefined ||
          neighbor > -5 ||
          !interiorAreaContains(area, (x + dx + 0.5) * 5, (z + dz + 0.5) * 5)
        )
          continue;
        expect(Math.abs(height - neighbor) * feetPerLevel).toBeLessThanOrEqual(1.5 + 1e-7);
      }
    }
  const geometry = new TerrainGeometry({
    widthFeet: area.widthFeet,
    depthFeet: area.depthFeet,
    getTerrainHeightFeet: (x, z) =>
      terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * feetPerLevel,
  });
  geometry.load(terrain.geometry);
  for (let z = 0; z < terrain.heights.length; z++)
    for (let x = 0; x < terrain.heights[z].length; x++) {
      if (!interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5)) continue;
      const expected = terrain.heights[z][x] * feetPerLevel;
      const support = geometry.findSupport((x + 0.5) * 5, (z + 0.5) * 5, {
        belowFeet: expected + 1e-6,
        clearanceFeet: 5,
      });
      expect(support?.heightFeet).toBeCloseTo(expected);
    }
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 6, gridY: 3, heightFeet: terrain.heights[3][6] * feetPerLevel },
    speedFeet: 500,
  });
  expect(
    getSurfaceRoute(range, 2, 0, { heightFeet: terrain.heights[0][2] * feetPerLevel })
  ).not.toBeNull();
});

test('planned dungeon walls use the original modular kit without blocking drawn doorways', () => {
  const { scene, context, plan } = fixture();
  plan.areas[0].widthFeet = 30;
  plan.areas[0].depthFeet = 20;
  plan.areas[1].xFeet = 40;
  plan.connections[0].ends[0] = { areaId: 'first', side: 'east', offsetFeet: 5 };
  plan.connections[1].ends[0] = { areaId: 'first', side: 'west', offsetFeet: 5 };
  const result = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey: 'dungeon',
  });
  const world = CampaignWorld.fromScene(result.scene, context);
  const geometry = world.getMapGeometry('map-main');
  const wallSpecs = world.getExteriorInteriorWalls('map-main').specs;
  expect(wallSpecs.length).toBeGreaterThan(4);
  expect(wallSpecs.every((wall) => wall.appearance.facadeModelKey === 'source-dungeon-wall')).toBe(
    true
  );
  const body = (x, z) => ({
    min: { x: x - 0.3, y: 0.1, z: z - 0.3 },
    max: { x: x + 0.3, y: 5, z: z + 0.3 },
  });
  expect(geometry.isSpaceClear(body(29.5, 7.5))).toBe(true);
  expect(geometry.isSpaceClear(body(29.5, 2.5))).toBe(true);
  expect(
    world
      .getObstacles({ mapId: 'map-main' })
      .some((solid) => pointInsideSolid({ x: 30.5, y: 4, z: 2.5 }, solid))
  ).toBe(true);
  const assets = playerRenderAssets(world, 'map-main');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  expect(new PublicPlayerLocation(assets).getExteriorInteriorWalls('map-main').specs).toEqual(
    wallSpecs
  );
});

test.each(CAVERN_BIOME_KEYS)(
  '%s uses the original cavern terrain within a drawn room outside connection routes',
  (biomeKey) => {
    const area = {
      id: 'room',
      floorId: 'ground',
      xFeet: 0,
      zFeet: 0,
      widthFeet: 60,
      depthFeet: 60,
      shape: {
        parts: [
          { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
          { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
        ],
      },
    };
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [area],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
      ],
    };
    const original = createCavernInterior({
      biomeKey,
      seed: 42,
      cols: 12,
      rows: 12,
      kind: 'chamber',
      exits: [],
      recipeVersion: 7,
    });
    const terrain = createInteriorAreaTerrain(plan, area.id, { biomeKey, seed: 42 });
    const routes = new Set(
      shapedInteriorRoutes(plan, area, terrain).map(({ min }) => `${min.x / 5}:${min.z / 5}`)
    );
    const unchanged = [];
    for (let z = 0; z < 12; z++)
      for (let x = 0; x < 12; x++)
        if (
          interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5) &&
          !routes.has(`${x}:${z}`) &&
          original.heights[z][x] <= -5
        )
          unchanged.push([terrain.heights[z][x], original.heights[z][x]]);
    expect(unchanged.length).toBeGreaterThan(10);
    expect(unchanged.every(([actual, expected]) => actual === expected)).toBe(true);
    expect(terrain.geometry.volumes.some(({ id }) => id.includes(':shape:wall'))).toBe(false);
  }
);

test.each(['joined', 'circle'])(
  'original cavern terrain follows the drawn %s room on host and player views',
  (kind) => {
    const { scene, context } = fixture();
    const parts =
      kind === 'circle'
        ? [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 55, depthFeet: 55 }]
        : [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
            { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
          ];
    const size = kind === 'circle' ? 55 : 60;
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'room',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: size,
          depthFeet: size,
          shape: { parts },
        },
      ],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 25 }] },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      biomeKey: 'cavern',
      seed: 42,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const map = world.getMap('map-main');
    expect(map.grid.interiorMask).toBeDefined();
    expect(interiorFootprint(map, world.getMapGeometry('map-main'))).not.toBeNull();
    expect(world.getExteriorInteriorWalls('map-main').kind).toBe('grid');
    const assets = playerRenderAssets(world, 'map-main');
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const invalidAssets = JSON.parse(JSON.stringify(assets));
    invalidAssets.maps[0].grid.interiorMask[0].pop();
    expect(() => validatePlayerAssets(invalidAssets)).toThrow();
    expectRoomViewFootprint(
      world,
      assets,
      -2.4,
      [2.5, 2.5],
      kind === 'circle' ? [0.1, 0.1] : [9.5, 9.5]
    );
  }
);

test.each(CAVERN_BIOME_KEYS)(
  '%s shaped cavern relief keeps inset passages, shafts and scenery routes usable',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        {
          id: 'joined',
          floorId: 'lower',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 60,
          depthFeet: 45,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 40, depthFeet: 20 },
              { kind: 'rectangle', xFeet: 40, zFeet: 0, widthFeet: 20, depthFeet: 45 },
            ],
          },
        },
        { id: 'other', floorId: 'lower', xFeet: 0, zFeet: 30, widthFeet: 35, depthFeet: 15 },
        {
          id: 'round',
          floorId: 'upper',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 60,
          depthFeet: 60,
          shape: { parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 }] },
        },
      ],
      connections: [
        {
          id: 'passage',
          kind: 'passage',
          ends: [
            { areaId: 'joined', side: 'west', offsetFeet: 30, wallFeet: 40 },
            { areaId: 'other', side: 'east', offsetFeet: 0 },
          ],
        },
        {
          id: 'shaft',
          kind: 'rope',
          ends: ['joined', 'round'].map((areaId) => ({ areaId, xFeet: 35, zFeet: 10 })),
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      biomeKey,
      seed: 42,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    for (const areaId of ['joined', 'round']) {
      const mapId = prepared.areas.find((entry) => entry.areaId === areaId).mapId;
      const map = world.getMap(mapId);
      const area = plan.areas.find(({ id }) => id === areaId);
      const values = map.terrain.heights.flatMap((row, z) =>
        row.filter((_, x) => interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5))
      );
      expect(map.terrain.cavern.version).toBe(14);
      expect(new Set(values).size).toBeGreaterThan(1);
      expect(() =>
        planInteriorAreaScenery(
          {
            heights: map.terrain.heights,
            geometry: map.terrain.geometry,
            cavern: map.terrain.cavern,
          },
          { biomeKey, seed: map.terrain.seed, densityMultiplier: 1, plan, areaId }
        )
      ).not.toThrow();
    }
    for (const passage of world.getLogicalPassages())
      for (const end of passage.ends) {
        const map = world.getMap(end.mapId);
        const source = logicalPassageEndpoint(map, end).world;
        expect(() => world.planLogicalPassage(passage.id, end.mapId, source)).not.toThrow();
      }
  }
);

test.each(['dungeon', 'cavern'])(
  'a %s doorway in a joined-room notch supports travel and door-controlled sight',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'joined',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 30,
          depthFeet: 30,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
              { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
            ],
          },
        },
        { id: 'vault', floorId: 'ground', xFeet: 40, zFeet: 10, widthFeet: 10, depthFeet: 10 },
      ],
      connections: [
        {
          id: 'notch-door',
          kind: 'door',
          ends: [
            { areaId: 'joined', side: 'east', offsetFeet: 15, wallFeet: 10 },
            { areaId: 'vault', side: 'west', offsetFeet: 5 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const reopened = decodeScene(encodeScene(prepared.scene, context), context);
    const doorId = reopened.interiorLayouts[0].connections[0].passageId;
    const world = CampaignWorld.fromScene(reopened, context);
    const passage = world.getLogicalPassages('map-main').find(({ id }) => id === doorId);
    const source = logicalPassageEndpoint(world.getMap('map-main'), passage.ends[0]).world;
    const targetId = passage.ends[1].mapId;
    const destination = logicalPassageEndpoint(world.getMap(targetId), passage.ends[1]).world;
    const observer = { id: 'observer', mapId: 'map-main', pose: { kind: 'ground', world: source } };
    const target = { id: 'target', mapId: targetId, pose: { kind: 'ground', world: destination } };
    expect(logicalPassageSight(world, observer, [target])).toHaveLength(0);
    world.setDoorState(doorId, { open: true });
    expect(world.planLogicalPassage(doorId, 'map-main', source).targetMapId).toBe(targetId);
    expect(
      logicalPassageSight(world, observer, [target]).some((view) =>
        view.creatures.some(({ id }) => id === target.id)
      )
    ).toBe(true);
    expect(world.planLogicalPassage(doorId, targetId, destination).targetMapId).toBe('map-main');
    expect(
      logicalPassageSight(world, target, [observer]).some((view) =>
        view.creatures.some(({ id }) => id === observer.id)
      )
    ).toBe(true);
    if (biomeKey === 'cavern') {
      const view = logicalPassageSight(world, observer, [target]).find(
        (entry) => entry.targetMapId === targetId
      );
      expect(view.virtualOrigin.x).toBeCloseTo(20);
    }
    const assets = playerRenderAssets(world, 'map-main');
    expect(assets.logicalPassages.find(({ id }) => id === doorId).wallFeet).toBe(10);
    expect(() => validatePlayerAssets(assets)).not.toThrow();
  }
);

test('a cavern notch does not hide a connected room behind out-of-footprint rock', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'joined',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
      { id: 'vault', floorId: 'ground', xFeet: 40, zFeet: 10, widthFeet: 30, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'passage',
        kind: 'passage',
        ends: [
          { areaId: 'joined', side: 'east', offsetFeet: 15, wallFeet: 10 },
          { areaId: 'vault', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey: 'cavern',
  });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const passage = world.getLogicalPassages('map-main')[0];
  const source = logicalPassageEndpoint(world.getMap('map-main'), passage.ends[0]).world;
  const targetId = passage.ends[1].mapId;
  const targetMap = world.getMap(targetId);
  const observer = { id: 'observer', mapId: 'map-main', pose: { kind: 'ground', world: source } };
  const target = {
    id: 'target',
    mapId: targetId,
    pose: {
      kind: 'ground',
      world: {
        x: 4.5,
        y: targetMap.terrain.heights[1][4] * targetMap.terrain.worldElevationUnit,
        z: 1.5,
      },
    },
  };
  expect(
    logicalPassageSight(world, observer, [target]).some((view) =>
      view.creatures.some(({ id }) => id === target.id)
    )
  ).toBe(true);
});

test.each(['dungeon', 'cavern'])(
  'a non-cardinal curved-wall %s opening is traversable',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'circle',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 25,
          depthFeet: 25,
          shape: { parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }] },
        },
      ],
      connections: [
        {
          id: 'exit',
          kind: 'outside',
          ends: [{ areaId: 'circle', side: 'east', offsetFeet: 20, wallFeet: 20 }],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const passage = world.getLogicalPassages('map-main')[0];
    const source = logicalPassageEndpoint(world.getMap('map-main'), passage.ends[0]).world;
    expect(world.planLogicalPassage(passage.id, 'map-main', source).targetMapId).toBe(
      prepared.outsideMaps[0]
    );
    const assets = playerRenderAssets(world, 'map-main');
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    if (biomeKey === 'cavern') {
      const publicWorld = new PublicPlayerLocation(assets);
      expect(publicWorld.getExteriorCavernWalls('map-main')).toBeNull();
      expect(publicWorld.getMap('map-main').grid.interiorMask).toBeDefined();
    }
  }
);

test.each(['dungeon', 'cavern'])(
  'a %s circle doorway remains usable when its arc crosses a pixel boundary',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'round',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 80,
          depthFeet: 80,
          shape: {
            parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 80, depthFeet: 80 }],
          },
        },
      ],
      connections: [
        {
          id: 'outside',
          kind: 'outside',
          ends: [
            {
              areaId: 'round',
              side: 'east',
              offsetFeet: 20,
              wallFeet: 40 + Math.sqrt(40 ** 2 - 17.5 ** 2),
            },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const passage = world.getLogicalPassages('map-main')[0];
    const source = logicalPassageEndpoint(world.getMap('map-main'), passage.ends[0]).world;
    expect(() => world.planLogicalPassage(passage.id, 'map-main', source)).not.toThrow();
  }
);

test.each(['dungeon', 'cavern'])(
  'a %s circle doorway preserves two-way sight across the pixel boundary',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'round',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 80,
          depthFeet: 80,
          shape: {
            parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 80, depthFeet: 80 }],
          },
        },
        { id: 'other', floorId: 'ground', xFeet: 90, zFeet: 20, widthFeet: 20, depthFeet: 20 },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            {
              areaId: 'round',
              side: 'east',
              offsetFeet: 20,
              wallFeet: 40 + Math.sqrt(40 ** 2 - 17.5 ** 2),
            },
            { areaId: 'other', side: 'west', offsetFeet: 0 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const passage = world.getLogicalPassages('map-main')[0];
    world.setDoorState(passage.id, { open: true });
    const actors = passage.ends.map((end, index) => ({
      id: `actor-${index}`,
      mapId: end.mapId,
      pose: { kind: 'ground', world: logicalPassageEndpoint(world.getMap(end.mapId), end).world },
    }));
    for (const [source, target] of [actors, [...actors].reverse()])
      expect(
        logicalPassageSight(world, source, [target]).some((view) =>
          view.creatures.some(({ id }) => id === target.id)
        )
      ).toBe(true);
  }
);

test('joined curved pieces must form a walkable opening rather than a tiny visual overlap', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'room',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
        shape: {
          parts: [
            { kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
            { kind: 'circle', xFeet: 5, zFeet: 5, widthFeet: 15, depthFeet: 15 },
          ],
        },
      },
    ],
    connections: [
      {
        id: 'exit',
        kind: 'outside',
        ends: [{ areaId: 'room', side: 'west', offsetFeet: 0, wallFeet: 0.6698729810778072 }],
      },
    ],
  };
  expect(() => createInteriorAreaTerrain(plan, 'room', { biomeKey: 'dungeon', seed: 1 })).toThrow(
    /walkable|clear|connect/i
  );
});

test.each([
  ['dungeon', 'standard'],
  ['dungeon', 'hearthfold'],
  ['cavern', 'standard'],
  ['cavern', 'pure-poly'],
  ['cavern', 'hearthfold'],
])('%s scenery from %s in a joined room stays inside its footprint', (biomeKey, assetPack) => {
  const area = {
    id: 'joined',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 60,
    depthFeet: 60,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 20 },
        { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 20, depthFeet: 40 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      {
        id: 'outside',
        kind: 'outside',
        ends: [{ areaId: 'joined', side: 'west', offsetFeet: 5 }],
      },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, area.id, { biomeKey, seed: 42 });
  const scenery = planInteriorAreaScenery(terrain, {
    biomeKey,
    assetPack,
    seed: 42,
    densityMultiplier: 20,
    plan,
    areaId: area.id,
  });
  expect(scenery.length).toBeGreaterThan(0);
  if (assetPack === 'pure-poly')
    expect(scenery.some(({ modelKey }) => modelKey?.startsWith('pure-poly-'))).toBe(true);
  if (assetPack === 'hearthfold' && biomeKey === 'cavern') {
    expect(scenery.some(({ modelKey }) => modelKey?.startsWith('hearthfold-cave-wall-'))).toBe(
      true
    );
    for (const tile of scenery.filter(({ modelKey }) =>
      modelKey?.startsWith('hearthfold-cave-floor-')
    )) {
      const cells = /-(?:nw|ne|sw|se)$/.test(tile.modelKey)
        ? [[0, 0]]
        : [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ];
      for (const [dx, dz] of cells)
        expect(
          interiorAreaContains(area, (tile.gridX + dx + 0.5) * 5, (tile.gridY + dz + 0.5) * 5)
        ).toBe(true);
    }
  }
  expect(
    scenery.every(({ modelKey, gridX, gridY, gridOffsetX = 0, gridOffsetY = 0 }) => {
      const partialFloor =
        /^hearthfold-cave-floor-[ab]-(nw|ne|sw|se)$/.test(modelKey) ||
        /^hearthfold-dungeon-floor-(nw|ne|sw|se)$/.test(modelKey);
      return interiorAreaContains(
        area,
        (gridX + 0.5 + (partialFloor ? 0 : gridOffsetX)) * 5,
        (gridY + 0.5 + (partialFloor ? 0 : gridOffsetY)) * 5
      );
    })
  ).toBe(true);
});

test('Hearthfold Dungeon floor tiles leave a planned shaft clear', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'room', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 }],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, 'room', { biomeKey: 'dungeon', seed: 42 });
  terrain.geometry.volumes.push({
    id: 'room:shaft:opening:test',
    source: 'generated',
    operation: 'subtract',
    throughTerrain: true,
    layerId: 'ground',
    bounds: { min: { x: 21, y: -10, z: 21 }, max: { x: 24, y: 1, z: 24 } },
  });
  const scenery = planInteriorAreaScenery(terrain, {
    biomeKey: 'dungeon',
    assetPack: 'hearthfold',
    seed: 42,
    densityMultiplier: 1,
    plan,
    areaId: 'room',
  });
  const floorCells = new Set();
  for (const tile of scenery.filter(({ modelKey }) =>
    modelKey?.startsWith('hearthfold-dungeon-floor')
  )) {
    const cells =
      tile.modelKey === 'hearthfold-dungeon-floor'
        ? [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ]
        : [[0, 0]];
    for (const [dx, dz] of cells) floorCells.add(`${tile.gridX + dx}:${tile.gridY + dz}`);
  }
  expect(floorCells.size).toBe(12 * 12 - 1);
  expect(floorCells.has('4:4')).toBe(false);
  expect(scenery.some(({ modelKey }) => modelKey === 'hearthfold-dungeon-torch')).toBe(true);
  expect(scenery.some(({ modelKey }) => modelKey === 'source-dungeon-torch')).toBe(false);
});

test.each([
  'town',
  'ruinedTown',
  'city',
  'ruinedUrban',
  'castle',
  'cliffsideCastle',
  'mountainCastle',
  'ruinedCastle',
])('planned %s rooms use Hearthfold torches while retaining their physical terrain', (biomeKey) => {
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 50, depthFeet: 50 }],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 25 }] },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, 'room', { biomeKey, seed: 42 });
  const before = JSON.parse(JSON.stringify(terrain));
  const scenery = planInteriorAreaScenery(terrain, {
    biomeKey,
    assetPack: 'hearthfold',
    seed: 42,
    densityMultiplier: 1,
    plan,
    areaId: 'room',
  });
  expect(scenery.length).toBeGreaterThan(0);
  expect(scenery.every(({ modelKey }) => modelKey === 'hearthfold-dungeon-torch')).toBe(true);
  expect(terrain).toEqual(before);
});

test('Hearthfold walls cover the sides of an inset doorway but leave the opening clear', () => {
  const area = {
    id: 'joined',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 60,
    depthFeet: 60,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 20 },
        { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 20, depthFeet: 40 },
      ],
    },
  };
  const end = { areaId: 'joined', side: 'east', offsetFeet: 30, wallFeet: 20 };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [{ id: 'outside', kind: 'outside', ends: [end] }],
  };
  const terrain = createInteriorAreaTerrain(plan, area.id, { biomeKey: 'cavern', seed: 42 });
  const scenery = planInteriorAreaScenery(terrain, {
    biomeKey: 'cavern',
    assetPack: 'hearthfold',
    seed: 42,
    densityMultiplier: 1,
    plan,
    areaId: area.id,
  });
  const coverage = hearthfoldCaveWallCoverage(
    scenery
      .filter(({ modelKey }) => modelKey?.startsWith('hearthfold-cave-wall-'))
      .map((wall) => ({ ...wall, persistedScale: { x: 1, y: 1, z: 1 } })),
    1
  );
  const { x, z } = interiorWallGridLocation(
    { cols: 12, rows: 12, interiorMask: terrain.interiorMask || interiorAreaCellMask(area) },
    end
  );
  expect(coverage.has(`v:${x + 1}:${z}`)).toBe(false);
  expect(coverage.has(`v:${x + 1}:${z - 1}`)).toBe(true);
  expect(coverage.has(`v:${x + 1}:${z + 1}`)).toBe(true);
});

test('Hearthfold cave floor tiles do not cover a small shaft opening', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'room', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 }],
    connections: [
      {
        id: 'outside',
        kind: 'outside',
        ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }],
      },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, 'room', { biomeKey: 'cavern', seed: 42 });
  const options = {
    biomeKey: 'cavern',
    assetPack: 'hearthfold',
    seed: 42,
    densityMultiplier: 1,
    plan,
    areaId: 'room',
  };
  const initial = planInteriorAreaScenery(terrain, options);
  const tile = initial.find(({ modelKey }) => modelKey?.startsWith('hearthfold-cave-floor-'));
  expect(tile).toBeDefined();
  const hole = {
    min: { x: tile.gridX * 5 + 0.1, y: -50, z: tile.gridY * 5 + 0.1 },
    max: { x: tile.gridX * 5 + 2.4, y: 50, z: tile.gridY * 5 + 2.4 },
  };
  terrain.geometry.volumes.push({
    id: 'room:shaft:opening:test',
    source: 'generated',
    operation: 'subtract',
    throughTerrain: true,
    layerId: 'ground',
    bounds: hole,
  });
  const next = planInteriorAreaScenery(terrain, options);
  for (const floor of next.filter(({ modelKey }) =>
    modelKey?.startsWith('hearthfold-cave-floor-')
  )) {
    const minX = floor.gridX * 5;
    const minZ = floor.gridY * 5;
    const size = /-(?:nw|ne|sw|se)$/.test(floor.modelKey) ? 5 : 10;
    const overlaps =
      minX < hole.max.x &&
      minX + size > hole.min.x &&
      minZ < hole.max.z &&
      minZ + size > hole.min.z;
    expect(overlaps).toBe(false);
  }
});

test('prepares separate walled Dungeon rooms with real door and outside passages', () => {
  const { scene, context, plan } = fixture();
  const before = JSON.parse(JSON.stringify(scene));
  const result = prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed: 42 });
  expect(scene).toEqual(before);
  expect(result.scene.maps).toHaveLength(3);
  expect(result.areas).toEqual([
    { areaId: 'first', mapId: 'map-main' },
    { areaId: 'second', mapId: expect.any(String) },
  ]);
  expect(result.scene.maps[0].grid).toMatchObject({ cols: 1, rows: 2, plannedInterior: true });
  expect(result.scene.maps[1].grid).toMatchObject({ cols: 2, rows: 2, plannedInterior: true });
  expect(result.scene.maps.slice(0, 2).every((map) => map.grid.exteriorWalls)).toBe(true);
  expect(result.scene.interiorLayouts).toEqual([
    expect.objectContaining({
      version: 1,
      plan,
      areas: result.areas,
      connections: result.connections,
    }),
  ]);
  expect(decodeScene(encodeScene(result.scene, context), context)).toEqual(result.scene);
  const world = CampaignWorld.fromScene(result.scene, context);
  const door = world.getLogicalPassages('map-main').find(({ kind }) => kind === 'door');
  expect(door.open).toBe(false);
  expect(() => world.planLogicalPassage(door.id, 'map-main', { x: 0.5, y: 0, z: 0.5 })).toThrow(
    /closed/i
  );
  world.setDoorState(door.id, { open: true });
  expect(world.planLogicalPassage(door.id, 'map-main', { x: 0.5, y: 0, z: 0.5 })).toMatchObject({
    targetMapId: result.areas[1].mapId,
    targetWorld: { x: 0.5, y: 0, z: 0.5 },
  });
  expect(() =>
    world.planLogicalPassage(door.id, 'map-main', { x: 0.5, y: 0.8, z: 0.5 }, { travelMode: 'fly' })
  ).toThrow(/wall|ceiling/i);
  expect(
    world.planLogicalPassage(door.id, 'map-main', { x: 0.5, y: 0.4, z: 0.5 }, { travelMode: 'fly' })
  ).toMatchObject({ targetMapId: result.areas[1].mapId, travelMode: 'fly' });
  const outside = world.getLogicalPassages('map-main').find(({ kind }) => kind === 'outside');
  expect(
    world.planLogicalPassage(outside.id, 'map-main', { x: 0.5, y: 0, z: 0.5 }).targetMapId
  ).toBe(result.outsideMaps[0]);
  expect(decodeScene(encodeScene(world.save(), context), context).interiorLayouts[0].plan).toEqual(
    plan
  );
});

test('opaque bidirectional portals move between maps at no extra movement cost', () => {
  const { scene, context, plan } = fixture();
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const targetMapId = prepared.areas[1].mapId;
  world.addLogicalPassage({
    version: 4,
    id: 'portal',
    kind: 'portal',
    bidirectional: true,
    ends: [
      { mapId: 'map-main', xFeet: 0, zFeet: 0 },
      { mapId: targetMapId, xFeet: 5, zFeet: 5 },
    ],
  });
  const entrance = world.getLogicalPassages('map-main').find(({ kind }) => kind === 'portal');
  const exit = world.getLogicalPassages(targetMapId).find(({ kind }) => kind === 'portal');
  expect(entrance.id).not.toBe(exit.id);
  expect(world.planLogicalPassage(entrance.id, 'map-main', { x: 0.5, y: 0, z: 0.5 })).toMatchObject(
    {
      targetMapId,
      targetWorld: { x: 1.5, y: 0, z: 1.5 },
      costFeet: 0,
    }
  );
  expect(world.planLogicalPassage(exit.id, targetMapId, { x: 1.5, y: 0, z: 1.5 })).toMatchObject({
    targetMapId: 'map-main',
    costFeet: 0,
  });
  expect(world.planLogicalPassage(entrance.id, 'map-main', { x: 0.5, y: 0, z: 1.5 }).costFeet).toBe(
    5
  );
  expect(() =>
    world.planLogicalPassage(
      entrance.id,
      'map-main',
      { x: 0.5, y: 0, z: 0.5 },
      {
        occupants: [{ mapId: targetMapId, world: { x: 1.5, y: 0, z: 1.5 } }],
      }
    )
  ).toThrow(/another creature/i);
  expect(() => world.planLogicalPassage(entrance.id, 'map-main', { x: 0.5, y: 0, z: 5 })).toThrow(
    /within 5 feet/i
  );
  const observer = {
    id: 'observer',
    mapId: 'map-main',
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  };
  const target = {
    id: 'target',
    mapId: targetMapId,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  };
  expect(
    logicalPassageSight(world, observer, [target]).some((view) =>
      view.creatures.some(({ id }) => id === target.id)
    )
  ).toBe(false);
  const assets = playerRenderAssets(world, 'map-main');
  const publicPortal = assets.logicalPassages.find(({ kind }) => kind === 'portal');
  expect(publicPortal.id).toBe(entrance.id);
  expect(JSON.stringify(publicPortal)).not.toContain(targetMapId);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const malformed = JSON.parse(JSON.stringify(assets));
  malformed.logicalPassages.find(({ kind }) => kind === 'portal').destinationMapId = targetMapId;
  expect(() => validatePlayerAssets(malformed)).toThrow(/public portal/i);
  const badPosition = JSON.parse(JSON.stringify(assets));
  badPosition.logicalPassages.find(({ kind }) => kind === 'portal').xFeet = -5;
  expect(() => validatePlayerAssets(badPosition)).toThrow(/public portal/i);
});

test('a one-way portal can connect two points on the same map without exposing a reverse entrance', () => {
  const { scene, context, plan } = fixture();
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  world.addLogicalPassage({
    version: 4,
    id: 'one-way',
    kind: 'portal',
    bidirectional: false,
    ends: [
      { mapId: 'map-main', xFeet: 0, zFeet: 0 },
      { mapId: 'map-main', xFeet: 0, zFeet: 5 },
    ],
  });
  const entrances = world.getLogicalPassages('map-main').filter(({ kind }) => kind === 'portal');
  expect(entrances).toHaveLength(1);
  expect(
    world.planLogicalPassage(entrances[0].id, 'map-main', { x: 0.5, y: 0, z: 0.5 })
  ).toMatchObject({
    targetMapId: 'map-main',
    targetWorld: { x: 0.5, y: 0, z: 1.5 },
    costFeet: 0,
  });
  expect(() =>
    world.planLogicalPassage('one-way:portal:1', 'map-main', { x: 0.5, y: 0, z: 1.5 })
  ).toThrow(/no longer exists/i);
});

test('a planned one-way portal creates a separate outside map and survives reopening', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: true,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { outside: true, gridSize: { cols: 5, rows: 5 }, xFeet: 10, zFeet: 15 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const reopened = decodeScene(encodeScene(prepared.scene, context), context);
  expect(reopened.interiorLayouts[0].plan).toEqual(plan);
  expect(prepared.outsideMaps).toHaveLength(1);
  const world = CampaignWorld.fromScene(reopened, context);
  const portal = world.getLogicalPassages('map-main').find(({ kind }) => kind === 'portal');
  expect(world.planLogicalPassage(portal.id, 'map-main', { x: 0.5, y: 0, z: 0.5 })).toMatchObject({
    targetMapId: prepared.outsideMaps[0],
    targetWorld: { x: 2.5, y: 0, z: 3.5 },
    costFeet: 0,
  });
  expect(
    world.getLogicalPassages(prepared.outsideMaps[0]).some(({ kind }) => kind === 'portal')
  ).toBe(false);
});

test('a one-way portal can enter a room from its outside endpoint', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: true,
        ends: [
          { outside: true, gridSize: { cols: 5, rows: 5 }, xFeet: 10, zFeet: 15 },
          { areaId: 'a', xFeet: 0, zFeet: 0 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const reopened = decodeScene(encodeScene(prepared.scene, context), context);
  const world = CampaignWorld.fromScene(reopened, context);
  const outsideId = prepared.outsideMaps[0];
  const portal = world.getLogicalPassages(outsideId).find(({ kind }) => kind === 'portal');
  expect(world.planLogicalPassage(portal.id, outsideId, { x: 2.5, y: 0, z: 3.5 })).toMatchObject({
    targetMapId: 'map-main',
    costFeet: 0,
  });
  expect(world.getLogicalPassages('map-main').some(({ kind }) => kind === 'portal')).toBe(false);
  expect(reopened.interiorLayouts[0].plan).toEqual(plan);
});

test('a planned portal can target an existing campaign map without changing it', () => {
  const { scene, context } = fixture();
  ensureCampaignLocations(scene);
  const targetId = addBlankLocationMap(scene, scene.maps[0], 'Existing destination');
  const targetBefore = JSON.parse(JSON.stringify(scene.maps.find(({ id }) => id === targetId)));
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: false,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 0 },
          { mapId: targetId, xFeet: 10, zFeet: 10 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  expect(prepared.scene.maps.find(({ id }) => id === targetId)).toEqual(targetBefore);
  expect(prepared.outsideMaps).toEqual([]);
  const reopened = decodeScene(encodeScene(prepared.scene, context), context);
  const world = CampaignWorld.fromScene(reopened, context);
  const forward = world.getLogicalPassages('map-main').find(({ kind }) => kind === 'portal');
  const reverse = world.getLogicalPassages(targetId).find(({ kind }) => kind === 'portal');
  expect(
    world.planLogicalPassage(forward.id, 'map-main', { x: 0.5, y: 0, z: 0.5 }).targetMapId
  ).toBe(targetId);
  expect(world.planLogicalPassage(reverse.id, targetId, { x: 2.5, y: 0, z: 2.5 }).targetMapId).toBe(
    'map-main'
  );
});

test('floor and room biome overrides generate separate connected maps and survive reopening', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0, biomeKey: 'cavern' },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      {
        id: 'b',
        floorId: 'lower',
        xFeet: 15,
        zFeet: 0,
        widthFeet: 10,
        depthFeet: 10,
        biomeKey: 'dungeon',
      },
      { id: 'c', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['a', 'c'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey: 'dungeon',
  });
  const reopened = decodeScene(encodeScene(prepared.scene, context), context);
  const layout = reopened.interiorLayouts[0];
  expect(layout.defaultBiome).toBe('dungeon');
  expect(layout.plan).toEqual(plan);
  const biomeFor = (id) => {
    const mapId = layout.areas.find(({ areaId }) => areaId === id).mapId;
    return reopened.maps.find((map) => map.id === mapId).terrain.biome;
  };
  expect(['a', 'b', 'c'].map(biomeFor)).toEqual(['cavern', 'dungeon', 'dungeon']);
  const world = CampaignWorld.fromScene(reopened, context);
  const doorId = layout.connections.find(({ connectionId }) => connectionId === 'door').passageId;
  world.setDoorState(doorId, { open: true });
  const end = world.getLogicalPassages('map-main').find(({ id }) => id === doorId).ends[0];
  const position = logicalPassageEndpoint(world.getMap('map-main'), end).world;
  expect(world.planLogicalPassage(doorId, 'map-main', position).targetMapId).toBe(
    layout.areas.find(({ areaId }) => areaId === 'b').mapId
  );
  const targetMapId = layout.areas.find(({ areaId }) => areaId === 'b').mapId;
  const targetEnd = world.getLogicalPassages(targetMapId).find(({ id }) => id === doorId).ends[1];
  const targetPosition = logicalPassageEndpoint(world.getMap(targetMapId), targetEnd).world;
  const observer = { id: 'observer', mapId: 'map-main', pose: { kind: 'ground', world: position } };
  const target = {
    id: 'target',
    mapId: targetMapId,
    pose: { kind: 'ground', world: targetPosition },
  };
  expect(
    logicalPassageSight(world, observer, [target]).some((view) =>
      view.creatures.some(({ id }) => id === target.id)
    )
  ).toBe(true);
  world.setDoorState(doorId, { open: false });
  expect(
    logicalPassageSight(world, observer, [target]).some((view) =>
      view.creatures.some(({ id }) => id === target.id)
    )
  ).toBe(false);
  const malformed = JSON.parse(JSON.stringify(reopened));
  malformed.maps.find(({ id }) => id === 'map-main').terrain.biome = 'dungeon';
  expect(() => encodeScene(malformed, context)).toThrow(/interior layout/i);
});

test('saved interior metadata rejects missing rooms, changed dimensions and missing links', () => {
  const { scene, context, plan } = fixture();
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const changed = JSON.parse(JSON.stringify(prepared.scene));
  changed.interiorLayouts[0].plan.areas[0].widthFeet = 10;
  expect(() => encodeScene(changed, context)).toThrow(/interior layout/i);
  const missing = JSON.parse(JSON.stringify(prepared.scene));
  missing.logicalPassages = missing.logicalPassages.filter(
    ({ id }) => id !== prepared.connections[0].passageId
  );
  expect(() => encodeScene(missing, context)).toThrow(/interior layout/i);
  const missingRoom = JSON.parse(JSON.stringify(prepared.scene));
  missingRoom.interiorLayouts[0].areas[0].mapId = 'missing';
  expect(() => encodeScene(missingRoom, context)).toThrow(/interior layout/i);
});

test('preparing the Dungeon preserves unrelated maps, actors and combat state', () => {
  const { scene, context, plan } = fixture();
  const world = CampaignWorld.fromScene(scene, context);
  world.addLocation({
    id: 'other-location',
    name: 'Other place',
    map: { ...world.getMap('map-main'), id: 'other-map', name: 'Other map' },
  });
  const input = world.save();
  input.creatures.push({ ...sceneState().creatures[0], mapId: 'other-map' });
  const before = JSON.parse(JSON.stringify(input));
  const result = prepareDungeonInteriorScene(input, context, plan, { mapId: 'map-main', seed: 1 });
  expect(result.scene.maps.find(({ id }) => id === 'other-map')).toEqual(
    before.maps.find(({ id }) => id === 'other-map')
  );
  expect(result.scene.creatures).toEqual(before.creatures);
  expect(result.scene.combat).toEqual(before.combat);
  expect(input).toEqual(before);
});

test('replacing terrain removes its previous cavern recipe and scenery visibility', () => {
  const { scene: original, context, plan } = fixture();
  const previousPlan = createAutomaticInteriorPlan({
    biomeKey: 'cavern',
    cols: 5,
    rows: 5,
    seed: 42,
    floors: [{ id: 'previous-floor', elevationFeet: 0, roomCount: 1 }],
  });
  const { scene } = prepareDungeonInteriorScene(original, context, previousPlan, {
    mapId: 'map-main',
    biomeKey: 'cavern',
    seed: 42,
  });
  const terrain = scene.maps.find(({ id }) => id === 'map-main').terrain;
  const modelKey = 'hearthfold-boulder-01';
  const bounds = { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } };
  terrain.placeables = [
    { type: 'plant', modelKey, gridX: 0, gridY: 0, persistedScale: { x: 1, y: 1, z: 1 } },
  ];
  terrain.sightBounds = [bounds];
  terrain.sceneryVisibility = {
    version: 2,
    models: [{ modelKey, bounds, supportMinY: 0, sightBounds: bounds }],
    sightOwners: [0],
  };
  expect(() => encodeScene(scene, context)).not.toThrow();
  removePlannedInterior(scene, scene.interiorLayouts[0], 'map-main');
  const result = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
    replaceContent: true,
  });
  const reopened = decodeScene(encodeScene(result.scene, context), context);
  for (const { mapId } of result.areas) {
    const map = reopened.maps.find(({ id }) => id === mapId);
    expect(map.terrain.biome).toBe('dungeon');
    expect(map.terrain.cavern).toBeUndefined();
    expect(map.terrain.placeables).toEqual([]);
    expect(map.terrain.sceneryVisibility).toBeUndefined();
  }
  expect(scene.maps[0].terrain.cavern).toBeDefined();
});

test('replacement refuses an active area effect without changing the map', () => {
  const { scene, context, plan } = fixture();
  const characterId = context.library.create('Mage');
  scene.combat.effects = [
    {
      version: 1,
      id: 'effect-1',
      casterTokenId: 'caster',
      characterId,
      label: 'Area marker',
      sourceId: 'effect-source',
      remainingTurns: 2,
      expiry: 'end',
      createdTurn: 0,
      lastTickTurn: 0,
      concentrationSpellId: null,
      kind: 'point',
      locationId: scene.maps[0].locationId,
      origin: { x: 1, y: 0, z: 1 },
    },
  ];
  const before = JSON.parse(JSON.stringify(scene));
  expect(() =>
    prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 1,
      replaceContent: true,
    })
  ).toThrow(/area effects/i);
  expect(scene).toEqual(before);
});

test('seeded automatic Dungeon plans assemble into separate traversable rooms', () => {
  const { scene, context } = fixture();
  for (let seed = 0; seed < 12; seed++) {
    const roomCount = 1 + (seed % 6);
    const plan = createDungeonInteriorPlan({
      cols: 12,
      rows: 12,
      seed,
      floors: [{ id: 'floor', elevationFeet: 0, roomCount }],
    });
    const result = prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed });
    expect(result.areas).toHaveLength(plan.areas.length);
    expect(
      result.scene.interiorLayouts[0].plan.areas.filter(({ kind }) => kind === 'room')
    ).toHaveLength(roomCount);
  }
});

test('automatic multi-floor plans preserve requested room counts and traversable stairs', () => {
  const { scene, context } = fixture();
  for (let seed = 0; seed < 6; seed++) {
    const plan = createDungeonInteriorPlan({
      cols: 12,
      rows: 12,
      seed,
      floors: [
        { id: 'floor-1', elevationFeet: 0, roomCount: 2 },
        { id: 'floor-2', elevationFeet: 10, roomCount: 3 },
      ],
    });
    const result = prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed });
    expect(
      result.scene.interiorLayouts[0].plan.areas.filter(
        (area) => area.floorId === 'floor-1' && area.kind === 'room'
      )
    ).toHaveLength(2);
    expect(
      result.scene.interiorLayouts[0].plan.areas.filter(
        (area) => area.floorId === 'floor-2' && area.kind === 'room'
      )
    ).toHaveLength(3);
    expect(result.scene.logicalPassages.some(({ kind }) => kind === 'stairs')).toBe(true);
  }
});

test('generated interior floor sizes survive scene save and reopen', () => {
  const { scene, context } = fixture();
  const plan = createAutomaticInteriorPlan({
    biomeKey: 'cavern',
    cols: 5,
    rows: 5,
    seed: 42,
    connectorKind: 'ladder',
    floors: [
      { id: 'lower', elevationFeet: 0, roomCount: 2, gridSize: { cols: 5, rows: 5 } },
      { id: 'upper', elevationFeet: 10, roomCount: 3, gridSize: { cols: 8, rows: 6 } },
    ],
  });
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey: 'cavern',
  });
  expect(
    decodeScene(encodeScene(prepared.scene, context), context).interiorLayouts[0].plan
  ).toEqual(plan);
});

test.each(['ladder', 'rope', 'trap-door'])(
  'new %s shafts reject positions that do not align between floors',
  (kind) => {
    const { scene, context, plan } = fixture();
    plan.floors.push({ id: 'upper', elevationFeet: 10 });
    plan.areas.push({
      id: 'upper-room',
      floorId: 'upper',
      xFeet: 20,
      zFeet: 10,
      widthFeet: 5,
      depthFeet: 5,
    });
    plan.connections.push({
      id: 'vertical',
      kind,
      ends: [
        { areaId: 'first', xFeet: 0, zFeet: 0 },
        { areaId: 'upper-room', xFeet: 0, zFeet: 0 },
      ],
    });
    expect(() =>
      prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed: 1 })
    ).toThrow(/align/i);
  }
);

test('independent openings cannot overlap on one floor, but a continuous shaft can join three floors', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [0, 10, 20].map((elevationFeet, index) => ({
      id: `floor-${index}`,
      elevationFeet,
    })),
    areas: [0, 1, 2].map((index) => ({
      id: `room-${index}`,
      floorId: `floor-${index}`,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [
      {
        id: 'hatch',
        kind: 'trap-door',
        ends: [1, 2].map((index) => ({ areaId: `room-${index}`, xFeet: 5, zFeet: 5 })),
      },
      {
        id: 'rope',
        kind: 'rope',
        ends: [0, 2].map((index) => ({ areaId: `room-${index}`, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  expect(() =>
    prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed: 42 })
  ).toThrow(/overlap|same opening/i);
  Object.assign(plan.areas[0], { xFeet: 5, zFeet: 5 });
  Object.assign(plan.areas[1], { widthFeet: 10, depthFeet: 10 });
  Object.assign(plan.connections[1].ends[0], { xFeet: 0, zFeet: 0 });
  const separate = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const world = CampaignWorld.fromScene(separate.scene, context);
  const [lowerId, middleId, upperId] = separate.areas.map(({ mapId }) => mapId);
  const [hatchId, ropeId] = separate.connections.map(({ passageId }) => passageId);
  const supportFor = (passageId) => {
    const opening = world.getPlannedShaftOpening(passageId, upperId);
    const point = {
      x: (opening.bounds.min.x + opening.bounds.max.x) / 10,
      y: 1,
      z: (opening.bounds.min.z + opening.bounds.max.z) / 10,
    };
    return world.findSupportBelow(world.toCampaignPosition(upperId, point), { mapId: upperId });
  };
  expect(supportFor(hatchId).mapId).toBe(upperId);
  expect(supportFor(ropeId).mapId).toBe(lowerId);
  world.setDoorState(hatchId, { open: true });
  expect(supportFor(hatchId).mapId).toBe(middleId);
  Object.assign(plan.areas[0], { xFeet: 0, zFeet: 0 });
  Object.assign(plan.areas[1], { widthFeet: 15, depthFeet: 15 });
  Object.assign(plan.connections[1].ends[0], { xFeet: 5, zFeet: 5 });
  plan.connections[1].ends[1].areaId = 'room-1';
  expect(() =>
    prepareDungeonInteriorScene(scene, context, plan, { mapId: 'map-main', seed: 42 })
  ).not.toThrow();
});

test.each(
  ['dungeon', 'cavern'].flatMap((biomeKey) =>
    ['stairs', 'spiral-stairs', 'ramp'].map((kind) => [biomeKey, kind])
  )
)(
  '%s physical %s have supported surfaces and an upper-floor opening at offset landings',
  (biomeKey, kind) => {
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 25 },
        { id: 'b', floorId: 'upper', xFeet: 100, zFeet: 0, widthFeet: 30, depthFeet: 25 },
      ],
      connections: [
        {
          id: 'stair',
          kind,
          ends: [
            { areaId: 'a', xFeet: 0, zFeet: 5 },
            { areaId: 'b', xFeet: kind === 'ramp' ? 25 : 0, zFeet: kind === 'ramp' ? 5 : 10 },
          ],
        },
      ],
    };
    const layout = interiorStairLayout(plan, plan.connections[0]);
    const lower = createInteriorAreaTerrain(plan, 'a', {
      biomeKey,
      seed: 1,
      connectorFixtureVersion: 4,
    });
    const upper = createInteriorAreaTerrain(plan, 'b', {
      biomeKey,
      seed: 2,
      connectorFixtureVersion: 4,
    });
    const treads = lower.geometry.volumes.filter(({ id }) => id.includes(':stairs:stair:'));
    const hole = upper.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    expect(treads.length).toBeGreaterThan(0);
    expect(hole).toBeDefined();
    for (const [areaId, terrain, occupied, path] of [
      ['a', lower, treads, layout.lowerPath],
      ['b', upper, [hole], layout.upperPath],
    ]) {
      const placements = planInteriorAreaScenery(terrain, {
        biomeKey,
        seed: 1,
        densityMultiplier: 3,
        plan,
        areaId,
      });
      for (const placement of placements)
        expect(
          [
            ...occupied.map(({ bounds }) => bounds),
            ...path.map(({ x, z }) => ({
              min: { x: x - 0.5, z: z - 0.5 },
              max: { x: x + 0.5, z: z + 0.5 },
            })),
          ].some((bounds) => {
            const x = placement.gridX * 5;
            const z = placement.gridY * 5;
            return (
              x < bounds.max.x && x + 5 > bounds.min.x && z < bounds.max.z && z + 5 > bounds.min.z
            );
          })
        ).toBe(false);
    }
    const geometry = new TerrainGeometry({
      widthFeet: 30,
      depthFeet: 25,
      getTerrainHeightFeet: (x, z) => lower.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
    });
    geometry.load(lower.geometry);
    const floor = lower.heights[1][0] * 1.5;
    for (const point of layout.lowerPath.slice(1, -1)) {
      const support = geometry.findSupport(point.x, point.z, {
        belowFeet: floor + point.y + 1e-5,
        clearanceFeet: 5,
      });
      expect({ point, height: support?.heightFeet }).toEqual({
        point,
        height: expect.closeTo(floor + point.y),
      });
    }
    const navigation = {
      widthFeet: geometry.widthFeet,
      depthFeet: geometry.depthFeet,
      findSupport: geometry.findSupport.bind(geometry),
      isSpaceClear: geometry.isSpaceClear.bind(geometry),
      isGroundSpaceClear: geometry.isGroundSpaceClear.bind(geometry),
      isSweptSpaceClear: geometry.isSweptSpaceClear.bind(geometry),
      isCurvedSupport: geometry.isCurvedSupport.bind(geometry),
      getNavigationPoints: () =>
        layout.lowerPath.slice(0, -1).map((point) => ({ ...point, y: point.y + floor })),
    };
    const range = buildSurfaceRange({
      geometry: navigation,
      start: { gridX: 0, gridY: 1, heightFeet: floor },
      speedFeet: 100,
    });
    const top = layout.lowerPath.at(-2);
    const route = getSurfaceRoute(range, Math.floor(top.x / 5), Math.floor(top.z / 5), {
      heightFeet: floor + top.y,
    });
    expect(route).not.toBeNull();
    expect(layout.lowerPath[0]).toMatchObject({ x: 2.5, y: 0, z: 7.5 });
    expect(layout.upperPath.at(-1)).toMatchObject(
      kind === 'ramp' ? { x: 27.5, y: 0, z: 7.5 } : { x: 2.5, y: 0, z: 12.5 }
    );
  }
);

test.each(
  [
    ['dungeon', false],
    ['cavern', false],
    ['cavern', true],
  ].flatMap(([biomeKey, shaped]) =>
    ['stairs', 'spiral-stairs', 'ramp'].map((kind) => [biomeKey, kind, shaped])
  )
)('%s aligned %s with shaped=%s work after save/reopen', (biomeKey, kind, shaped) => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [
      {
        id: 'flight',
        kind,
        downDirection: 'north',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
      },
    ],
  };
  if (shaped)
    for (const area of plan.areas)
      area.shape = {
        parts: [
          { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 40 },
          { kind: 'rectangle', xFeet: 0, zFeet: 40, widthFeet: 40, depthFeet: 20 },
        ],
      };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey,
  });
  const reopened = decodeScene(encodeScene(prepared.scene, context), context);
  expect(reopened.interiorLayouts[0].plan).toEqual(plan);
  const world = CampaignWorld.fromScene(reopened, context);
  const passageId = prepared.connections[0].passageId;
  const passage = world.getLogicalPassages().find(({ id }) => id === passageId);
  const flight = world.getPlannedStairLayout(passageId);
  const lowerMap = world.getMap(flight.lowerMapId);
  const upperMap = world.getMap(flight.upperMapId);
  const lowerTop = flight.lowerPath.at(-1);
  const upperTop = flight.upperPath.at(-1);
  expect({
    x: lowerMap.originFeet.x + lowerTop.x,
    z: lowerMap.originFeet.z + lowerTop.z,
  }).toEqual({
    x: upperMap.originFeet.x + upperTop.x,
    z: upperMap.originFeet.z + upperTop.z,
  });
  const assets = playerRenderAssets(world, flight.lowerMapId);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const visiblePassage = assets.logicalPassages.find(({ id }) => id === passageId);
  expect(visiblePassage.xFeet).toBe(Math.floor(flight.lowerPath[0].x / 5) * 5);
  expect(visiblePassage.zFeet).toBe(Math.floor(flight.lowerPath[0].z / 5) * 5);
  const upperEntry = logicalPassageEndpoint(upperMap, passage.ends[1]).world;
  const lowerFloor = logicalPassageEndpoint(lowerMap, passage.ends[0]).world.y;
  const observer = {
    id: 'observer',
    mapId: flight.upperMapId,
    pose: { kind: 'ground', world: upperEntry },
  };
  expect(
    flight.lowerPath.some((tread) => {
      if (tread.y < 3 || tread.y > 8) return false;
      const target = {
        id: 'target',
        mapId: flight.lowerMapId,
        pose: {
          kind: 'ground',
          world: {
            x: (tread.x * lowerMap.grid.tileWorldSize) / 5,
            y: lowerFloor + (tread.y * lowerMap.grid.tileWorldSize) / 5,
            z: (tread.z * lowerMap.grid.tileWorldSize) / 5,
          },
        },
      };
      return logicalPassageSight(world, observer, [target]).some((view) =>
        view.creatures.some(({ id }) => id === target.id)
      );
    })
  ).toBe(true);
  for (const [source, target] of [
    [passage.ends[0], passage.ends[1]],
    [passage.ends[1], passage.ends[0]],
  ]) {
    const sourceMap = world.getMap(source.mapId);
    const position = logicalPassageEndpoint(sourceMap, source).world;
    if (source.mapId === flight.lowerMapId) {
      position.x = (flight.lowerPath[0].x * sourceMap.grid.tileWorldSize) / 5;
      position.z = (flight.lowerPath[0].z * sourceMap.grid.tileWorldSize) / 5;
    }
    const travel = world.planLogicalPassage(passageId, source.mapId, position);
    expect(travel).toMatchObject({
      targetMapId: target.mapId,
    });
    if (target.mapId === flight.lowerMapId) {
      expect(travel.targetWorld.x).toBeCloseTo(
        (flight.lowerPath[0].x * lowerMap.grid.tileWorldSize) / 5
      );
      expect(travel.targetWorld.z).toBeCloseTo(
        (flight.lowerPath[0].z * lowerMap.grid.tileWorldSize) / 5
      );
    }
  }
});

test.each(['stairs', 'spiral-stairs'])(
  'new %s have physical support beneath or inside their treads',
  (kind) => {
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
        { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      ],
      connections: [
        {
          id: 'flight',
          kind,
          downDirection: 'north',
          ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
        },
      ],
    };
    const flight = interiorStairLayout(plan, plan.connections[0]);
    const terrain = createInteriorAreaTerrain(plan, 'a', {
      biomeKey: 'dungeon',
      seed: 1,
      connectorFixtureVersion: 4,
    });
    const geometry = new TerrainGeometry({
      widthFeet: 60,
      depthFeet: 60,
      getTerrainHeightFeet: () => 0,
    });
    geometry.load(terrain.geometry);
    const step = flight.steps.find(({ id }) => id === 'step-7');
    if (kind === 'stairs') {
      const { min, max } = step.bounds;
      const narrowX = max.x - min.x < max.z - min.z;
      const x = narrowX ? (min.x + max.x) / 2 : min.x + 0.075;
      const z = narrowX ? min.z + 0.075 : (min.z + max.z) / 2;
      expect(
        geometry.isSpaceClear({
          min: { x: x - 0.02, y: min.y / 2, z: z - 0.02 },
          max: { x: x + 0.02, y: min.y / 2 + 0.1, z: z + 0.02 },
        })
      ).toBe(false);
    } else {
      const column = flight.steps.find(({ id }) => id === 'column').bounds;
      const center = { x: (column.min.x + column.max.x) / 2, z: (column.min.z + column.max.z) / 2 };
      const [a, , , b] = step.shape.points;
      const x = center.x + ((a.x + b.x) / 2 - center.x) * 0.7;
      const z = center.z + ((a.z + b.z) / 2 - center.z) * 0.7;
      expect(
        geometry.isSpaceClear({
          min: { x: x - 0.02, y: step.bounds.min.y + 0.1, z: z - 0.02 },
          max: { x: x + 0.02, y: step.bounds.min.y + 0.2, z: z + 0.02 },
        })
      ).toBe(false);
    }
  }
);

test('a fractional-rise ramp publishes its exact lower landing without exposing the destination', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 7.3 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [
      {
        id: 'ramp',
        kind: 'ramp',
        downDirection: 'north',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const passageId = prepared.connections[0].passageId;
  const flight = world.getPlannedStairLayout(passageId);
  const assets = playerRenderAssets(world, 'map-main');
  const passage = assets.logicalPassages.find(({ id }) => id === passageId);
  expect(passage.stairEntry.x).toBeCloseTo(flight.lowerPath[0].x);
  expect(passage.stairEntry.z).toBeCloseTo(flight.lowerPath[0].z);
  expect(JSON.stringify(passage)).not.toContain(prepared.areas[1].mapId);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  passage.stairEntry.x = -1;
  expect(() => validatePlayerAssets(assets)).toThrow(/floor connection/i);
});

test.each(['stairs', 'spiral-stairs'])(
  'an upper cavern publishes bounded %s relief without lower-room metadata',
  (kind) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: ['lower', 'upper'].map((floorId) => ({
        id: floorId,
        floorId,
        xFeet: 0,
        zFeet: 0,
        widthFeet: 60,
        depthFeet: 60,
      })),
      connections: [
        {
          id: 'flight',
          kind,
          downDirection: 'north',
          ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 1,
      biomeKey: 'cavern',
    });
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const upperId = prepared.areas[1].mapId;
    const assets = playerRenderAssets(world, upperId);
    const passage = assets.logicalPassages.find(({ kind: entry }) => entry === kind);
    expect(passage.stairRelief.positions.length).toBeGreaterThan(0);
    expect(JSON.stringify(passage.stairRelief)).not.toContain('map-main');
    expect(() => validatePlayerAssets(assets)).not.toThrow();
  }
);

test.each(['stairs', 'spiral-stairs', 'ramp'])(
  'a planned physical %s requires enough room on both floors',
  (kind) => {
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: ['lower', 'upper'].map((floorId) => ({
        id: floorId,
        floorId,
        xFeet: 0,
        zFeet: 0,
        widthFeet: 5,
        depthFeet: 5,
      })),
      connections: [
        {
          id: 'stair',
          kind,
          ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
        },
      ],
    };
    expect(() => interiorStairLayout(plan, plan.connections[0])).toThrow(/enlarge|room/i);
  }
);

test('a flight cannot occupy the missing corner of a joined room', () => {
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 60,
      depthFeet: 60,
    })),
    connections: [
      {
        id: 'ramp',
        kind: 'ramp',
        downDirection: 'south',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 35, zFeet: 25 })),
      },
    ],
  };
  expect(interiorStairLayout(plan, plan.connections[0])).toBeTruthy();
  plan.areas[0].shape = {
    parts: [
      { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
      { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
    ],
  };
  expect(() => interiorStairLayout(plan, plan.connections[0])).toThrow(/enlarge|room|space/i);
});

test('a shaft in a curved room requires a clear landing and opening on both floors', () => {
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 25,
      depthFeet: 25,
      shape: { parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }] },
    })),
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
      },
    ],
  };
  expect(() => validateShaftOpenings(plan)).toThrow(/clear|room|shape/i);
  for (const end of plan.connections[0].ends) end.xFeet = 5;
  expect(() => validateShaftOpenings(plan)).not.toThrow();
});

test.each([
  [
    'rotating the later flight',
    [
      {
        id: 'first-flight',
        kind: 'stairs',
        ends: [
          { areaId: 'lower', xFeet: 0, zFeet: 5 },
          { areaId: 'middle', xFeet: 5, zFeet: 25 },
        ],
      },
      {
        id: 'second-flight',
        kind: 'ramp',
        ends: [
          { areaId: 'middle', xFeet: 5, zFeet: 25 },
          { areaId: 'upper', xFeet: 25, zFeet: 5 },
        ],
      },
    ],
  ],
  [
    'reconsidering the earlier flight',
    [
      {
        id: 'first-flight',
        kind: 'spiral-stairs',
        ends: [
          { areaId: 'lower', xFeet: 15, zFeet: 10 },
          { areaId: 'middle', xFeet: 5, zFeet: 10 },
        ],
      },
      {
        id: 'second-flight',
        kind: 'spiral-stairs',
        ends: [
          { areaId: 'middle', xFeet: 25, zFeet: 15 },
          { areaId: 'upper', xFeet: 30, zFeet: 5 },
        ],
      },
    ],
  ],
])('multiple floor flights fit by %s', (_description, connections) => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'middle', elevationFeet: 10 },
      { id: 'upper', elevationFeet: 20 },
    ],
    areas: ['lower', 'middle', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 35,
      depthFeet: 35,
    })),
    connections,
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  for (const { passageId } of prepared.connections) {
    const passage = world.getLogicalPassages().find(({ id }) => id === passageId);
    for (const end of passage.ends) {
      const position = logicalPassageEndpoint(world.getMap(end.mapId), end).world;
      expect(world.planLogicalPassage(passageId, end.mapId, position).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== end.mapId).mapId
      );
    }
  }
});

test.each(['stairs', 'spiral-stairs', 'ramp'])(
  'public navigation includes the visible %s route and supports landings through its opening',
  (kind) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 25 },
        { id: 'b', floorId: 'upper', xFeet: 100, zFeet: 0, widthFeet: 30, depthFeet: 25 },
      ],
      connections: [
        {
          id: 'stair',
          kind,
          ends: [
            { areaId: 'a', xFeet: 0, zFeet: 5 },
            { areaId: 'b', xFeet: kind === 'ramp' ? 25 : 0, zFeet: kind === 'ramp' ? 5 : 10 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    const layout = prepared.scene.interiorLayouts[0];
    expect(layout.connectorFixtureVersion).toBe(4);
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const points = world.getPlannedStairNavigationPoints('map-main');
    expect(points.length).toBeGreaterThan(1);
    const flight = interiorStairLayout(plan, plan.connections[0]);
    const passageId = prepared.connections[0].passageId;
    const up = world.planLogicalPassage(passageId, 'map-main', {
      x: (flight.lower.xFeet + 2.5) / 5,
      y: 0,
      z: (flight.lower.zFeet + 2.5) / 5,
    });
    const down = world.planLogicalPassage(passageId, prepared.areas[1].mapId, {
      x: (flight.upper.xFeet + 2.5) / 5,
      y: 0,
      z: (flight.upper.zFeet + 2.5) / 5,
    });
    expect(up.costFeet).toBeGreaterThan(10);
    expect(down.costFeet).toBe(up.costFeet);
    const blocker = flight.lowerPath.find((point) => point.y >= 5);
    expect(() =>
      world.planLogicalPassage(
        passageId,
        'map-main',
        { x: (flight.lower.xFeet + 2.5) / 5, y: 0, z: (flight.lower.zFeet + 2.5) / 5 },
        {
          occupants: [
            {
              id: 'blocker',
              mapId: 'map-main',
              world: { x: blocker.x / 5, y: blocker.y / 5, z: blocker.z / 5 },
            },
          ],
        }
      )
    ).toThrow(/block/i);
    const topTread = flight.lowerPath.at(-2);
    const fromTop = world.planLogicalPassage(
      passageId,
      'map-main',
      { x: topTread.x / 5, y: topTread.y / 5, z: topTread.z / 5 },
      {
        occupants: [
          {
            id: 'below',
            mapId: 'map-main',
            world: {
              x: (flight.lower.xFeet + 2.5) / 5,
              y: 0,
              z: (flight.lower.zFeet + 2.5) / 5,
            },
          },
        ],
      }
    );
    expect(fromTop.costFeet).toBe(5);
    const blockerCell = `${Math.floor(blocker.x / 5)},${Math.floor(blocker.z / 5)}`;
    expect(() =>
      world.planLogicalPassage(
        passageId,
        'map-main',
        { x: (flight.lower.xFeet + 2.5) / 5, y: 0, z: (flight.lower.zFeet + 2.5) / 5 },
        {
          sourcePlaceables: new Map([
            [blockerCell, [{ placeableType: 'plant', modelKey: 'tree-oak' }]],
          ]),
        }
      )
    ).toThrow(/scenery/i);
    const damaged = JSON.parse(JSON.stringify(prepared.scene));
    const removedStep = `a:stairs:stair:${kind === 'ramp' ? 'ramp' : 'step-3'}`;
    damaged.maps[0].terrain.geometry.volumes = damaged.maps[0].terrain.geometry.volumes.filter(
      ({ id }) => id !== removedStep
    );
    expect(() =>
      CampaignWorld.fromScene(damaged, context).planLogicalPassage(passageId, 'map-main', {
        x: (flight.lower.xFeet + 2.5) / 5,
        y: 0,
        z: (flight.lower.zFeet + 2.5) / 5,
      })
    ).toThrow(/staircase|supported/i);
    const sealed = JSON.parse(JSON.stringify(prepared.scene));
    sealed.maps.find(({ id }) => id === prepared.areas[1].mapId).terrain.geometry.volumes =
      sealed.maps
        .find(({ id }) => id === prepared.areas[1].mapId)
        .terrain.geometry.volumes.filter(({ throughTerrain }) => !throughTerrain);
    expect(() =>
      CampaignWorld.fromScene(sealed, context).planLogicalPassage(passageId, 'map-main', {
        x: (flight.lower.xFeet + 2.5) / 5,
        y: 0,
        z: (flight.lower.zFeet + 2.5) / 5,
      })
    ).toThrow(/opening|staircase/i);
    const top = flight.lowerPath.at(-3);
    const lowerExit = flight.lowerPath.at(-1);
    const upperExit = flight.upperPath.at(-1);
    const upperId = prepared.areas[1].mapId;
    const blockedUpper = JSON.parse(JSON.stringify(prepared.scene));
    const upperMap = blockedUpper.maps.find(({ id }) => id === upperId);
    const upperGeometry = new TerrainGeometry({
      widthFeet: 30,
      depthFeet: 25,
      getTerrainHeightFeet: (x, z) =>
        upperMap.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
    });
    upperGeometry.load(upperMap.terrain.geometry);
    const blockedX = top.x - lowerExit.x + upperExit.x;
    const blockedZ = top.z - lowerExit.z + upperExit.z;
    upperGeometry.addSolid({
      id: 'upper-stair-blocker',
      layerId: 'ground',
      bounds: {
        min: { x: blockedX - 0.4, y: -5, z: blockedZ - 0.4 },
        max: { x: blockedX + 0.4, y: 5, z: blockedZ + 0.4 },
      },
    });
    upperMap.terrain.geometry = upperGeometry.save();
    expect(() =>
      CampaignWorld.fromScene(blockedUpper, context).planLogicalPassage(passageId, 'map-main', {
        x: (flight.lower.xFeet + 2.5) / 5,
        y: 0,
        z: (flight.lower.zFeet + 2.5) / 5,
      })
    ).toThrow(/block/i);
    const observer = {
      id: 'observer',
      mapId: upperId,
      pose: {
        kind: 'ground',
        world: { x: (flight.upper.xFeet + 2.5) / 5, y: 0, z: (flight.upper.zFeet + 2.5) / 5 },
      },
    };
    expect(logicalPassageSight(world, observer, [])).toHaveLength(1);
    const visibleStair = flight.lowerPath.some((point) => {
      if (point.y < 3 || point.y > 8) return false;
      const target = {
        id: 'target',
        mapId: 'map-main',
        pose: { kind: 'ground', world: { x: point.x / 5, y: point.y / 5, z: point.z / 5 } },
      };
      return logicalPassageSight(world, observer, [target]).some((view) =>
        view.creatures.some(({ id }) => id === target.id)
      );
    });
    expect(visibleStair).toBe(true);
    const upstairs = {
      id: 'upstairs',
      mapId: upperId,
      pose: observer.pose,
    };
    const visibleUp = flight.lowerPath.some((point) => {
      if (point.y < 3 || point.y > 8) return false;
      const below = {
        id: 'below',
        mapId: 'map-main',
        pose: { kind: 'ground', world: { x: point.x / 5, y: point.y / 5, z: point.z / 5 } },
      };
      return logicalPassageSight(world, below, [upstairs]).some((view) =>
        view.creatures.some(({ id }) => id === upstairs.id)
      );
    });
    expect(visibleUp).toBe(true);
    const above = world.toCampaignPosition(upperId, {
      x: (top.x - lowerExit.x + upperExit.x) / 5,
      y: 1,
      z: (top.z - lowerExit.z + upperExit.z) / 5,
    });
    const inside = JSON.parse(JSON.stringify(prepared.scene));
    const local = world.toMapPosition(upperId, above);
    inside.creatures.push({
      ...sceneState().creatures[0],
      mapId: upperId,
      gridX: Math.floor(local.x),
      gridY: Math.floor(local.z),
      pose: { kind: 'flight', world: { ...local, y: 0 } },
    });
    expect(() => encodeScene(inside, context)).not.toThrow();
    const support = world.findSupportBelow(above, { mapId: upperId });
    expect(support).toMatchObject({
      mapId: 'map-main',
      surfaceId: expect.stringContaining(':stairs:stair:'),
    });
    if (kind === 'ramp') {
      const obstructed = JSON.parse(JSON.stringify(prepared.scene));
      const lower = obstructed.maps.find(({ id }) => id === 'map-main');
      const geometry = new TerrainGeometry({
        widthFeet: 30,
        depthFeet: 25,
        getTerrainHeightFeet: (x, z) =>
          lower.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
      });
      geometry.load(lower.terrain.geometry);
      geometry.addSolid({
        id: 'ramp-headroom-blocker',
        layerId: 'ground',
        bounds: {
          min: { x: top.x - 0.4, y: top.y + 2, z: top.z - 0.4 },
          max: { x: top.x + 0.4, y: 21, z: top.z + 0.4 },
        },
      });
      lower.terrain.geometry = geometry.save();
      expect(
        CampaignWorld.fromScene(obstructed, context).findSupportBelow(above, { mapId: upperId })
      ).toBeNull();
      lower.terrain.geometry = prepared.scene.maps[0].terrain.geometry;
      lower.terrain.coverBounds = [
        {
          min: { x: (top.x - 0.4) / 5, y: (top.y + 0.5) / 5, z: (top.z - 0.4) / 5 },
          max: { x: (top.x + 0.4) / 5, y: (top.y + 1) / 5, z: (top.z + 0.4) / 5 },
        },
      ];
      expect(
        CampaignWorld.fromScene(obstructed, context).findSupportBelow(above, { mapId: upperId })
      ).toBeNull();
    }
    const assets = playerRenderAssets(world, 'map-main');
    expect(assets.logicalPassages[0].travelCostFeet).toBe(up.costFeet);
    expect(assets.logicalPassages[0].stairTop).toMatchObject(topTread);
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    expect(JSON.stringify(assets)).not.toContain(prepared.areas[1].mapId);
    const publicWorld = new PublicPlayerLocation(assets);
    expect(publicWorld.getPlannedStairNavigationPoints('map-main')).toEqual(points);
    const actor = {
      id: 'hero',
      mapId: 'map-main',
      world: { x: topTread.x / 5, y: topTread.y / 5, z: topTread.z / 5 },
    };
    const gm = {
      campaignWorld: publicWorld,
      campaignMapId: 'map-main',
      placedTokens: [actor],
      terrainEngine: { hasPendingStroke: false, getHeightAt: () => 0 },
      token3DAdapter: { isMovementInProgress: () => false },
      characterServices: { library: { isSaving: false }, combat: { moves: new Map() } },
      playerInput: {
        commands: { pending: false, availability: () => ({ allowed: true }) },
        movementBudget: () => ({ remainingFeet: 100 }),
      },
    };
    expect(getConnectionTravelOption(gm, actor, passageId)).toMatchObject({
      allowed: true,
      costFeet: 5,
    });
    const malformed = JSON.parse(JSON.stringify(assets));
    malformed.maps[0].stairNavigationPoints[0].x = -5;
    expect(() => validatePlayerAssets(malformed)).toThrow(/stair navigation/i);
  }
);

test.each(
  ['dungeon', 'cavern'].flatMap((biomeKey) =>
    ['stairs', 'spiral-stairs', 'ramp'].map((kind) => [biomeKey, kind])
  )
)('new %s plans generate physical %s with traversable offset floors', (biomeKey, kind) => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 25 },
      { id: 'b', floorId: 'upper', xFeet: 100, zFeet: 0, widthFeet: 30, depthFeet: 25 },
    ],
    connections: [
      {
        id: 'flight',
        kind,
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 5 },
          { areaId: 'b', xFeet: kind === 'ramp' ? 25 : 0, zFeet: kind === 'ramp' ? 5 : 10 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey,
  });
  expect(prepared.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
  const world = CampaignWorld.fromScene(
    decodeScene(encodeScene(prepared.scene, context), context),
    context
  );
  const passage = world.getLogicalPassages('map-main')[0];
  for (const end of passage.ends) {
    const position = logicalPassageEndpoint(world.getMap(end.mapId), end).world;
    expect(world.planLogicalPassage(passage.id, end.mapId, position)).toMatchObject({
      targetMapId: passage.ends.find((other) => other.mapId !== end.mapId).mapId,
    });
  }
  expect(
    world
      .getMap('map-main')
      .terrain.geometry.volumes.some(({ id }) => id.includes(':stairs:flight:'))
  ).toBe(true);
  expect(
    world
      .getMap(prepared.areas[1].mapId)
      .terrain.geometry.volumes.some(({ throughTerrain }) => throughTerrain)
  ).toBe(true);
});

test.each([
  ['dungeon', 'ladder'],
  ['dungeon', 'rope'],
  ['cavern', 'ladder'],
  ['cavern', 'rope'],
])('%s rooms contain a physical %s fixture without blocking its landing', (biomeKey, kind) => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'lower-room', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
      { id: 'upper-room', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'shaft',
        kind,
        ends: [
          { areaId: 'lower-room', xFeet: 5, zFeet: 5 },
          { areaId: 'upper-room', xFeet: 5, zFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey,
  });
  const lower = prepared.scene.maps.find(({ id }) => id === prepared.areas[0].mapId);
  const upper = prepared.scene.maps.find(({ id }) => id === prepared.areas[1].mapId);
  expect(lower.terrain.geometry.volumes.some(({ id }) => id.includes(`:shaft:${kind}:`))).toBe(
    true
  );
  expect(upper.terrain.geometry.volumes.some(({ id }) => id.includes(`:shaft:${kind}:`))).toBe(
    false
  );
  const reopened = decodeScene(encodeScene(prepared.scene, context), context);
  expect(reopened.maps.find(({ id }) => id === lower.id).terrain.geometry).toEqual(
    lower.terrain.geometry
  );
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const passage = world.getLogicalPassages(lower.id)[0];
  for (const end of passage.ends) {
    const position = logicalPassageEndpoint(world.getMap(end.mapId), end).world;
    expect(world.planLogicalPassage(passage.id, end.mapId, position)).toBeDefined();
  }
});

test.each(
  ['dungeon', 'cavern'].flatMap((biomeKey) =>
    ['ladder', 'rope'].flatMap((kind) =>
      ['north-south', 'east-west'].map((direction) => [biomeKey, kind, direction])
    )
  )
)('%s %s fixtures leave a one-square-wide %s route clear', (biomeKey, kind, direction) => {
  const { scene, context } = fixture();
  const horizontal = direction === 'east-west';
  const widthFeet = horizontal ? 15 : 5;
  const depthFeet = horizontal ? 5 : 15;
  const xFeet = horizontal ? 5 : 0;
  const zFeet = horizontal ? 0 : 5;
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet, depthFeet },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet, depthFeet },
    ],
    connections: [
      {
        id: 'shaft',
        kind,
        ends: [
          { areaId: 'a', xFeet, zFeet },
          { areaId: 'b', xFeet, zFeet },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey,
  });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const map = world.getMap('map-main');
  const range = buildSurfaceRange({
    geometry: world.getMapGeometry('map-main'),
    start: {
      gridX: 0,
      gridY: 0,
      heightFeet:
        (map.terrain.heights[0][0] * map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
    },
    speedFeet: 10,
  });
  expect(getSurfaceRoute(range, horizontal ? 2 : 0, horizontal ? 0 : 2)).not.toBeNull();
});

test.each(
  ['dungeon', 'cavern'].flatMap((biomeKey) =>
    ['ladder', 'rope'].flatMap((kind) =>
      ['north-south', 'east-west'].map((direction) => [biomeKey, kind, direction])
    )
  )
)('%s %s shafts leave a physical opening and a clear %s route', (biomeKey, kind, direction) => {
  const horizontal = direction === 'east-west';
  const widthFeet = horizontal ? 15 : 5;
  const depthFeet = horizontal ? 5 : 15;
  const xFeet = horizontal ? 5 : 0;
  const zFeet = horizontal ? 0 : 5;
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet, depthFeet },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet, depthFeet },
    ],
    connections: [
      {
        id: 'shaft',
        kind,
        ends: [
          { areaId: 'a', xFeet, zFeet },
          { areaId: 'b', xFeet, zFeet },
        ],
      },
    ],
  };
  const options = { biomeKey, seed: 1, connectorFixtureVersion: 2 };
  const lower = createInteriorAreaTerrain(plan, 'a', options);
  const upper = createInteriorAreaTerrain(plan, 'b', options);
  const opening = upper.geometry.volumes.find((volume) => volume.throughTerrain);
  expect(opening).toBeDefined();
  expect(opening.bounds.max.x - opening.bounds.min.x).toBeGreaterThan(1);
  expect(opening.bounds.max.z - opening.bounds.min.z).toBeGreaterThan(1);
  const geometry = new TerrainGeometry({
    widthFeet,
    depthFeet,
    getTerrainHeightFeet: (x, z) => upper.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
  });
  geometry.load(upper.geometry);
  const floor = upper.heights[zFeet / 5][xFeet / 5] * 1.5;
  const x = (opening.bounds.min.x + opening.bounds.max.x) / 2;
  const z = (opening.bounds.min.z + opening.bounds.max.z) / 2;
  expect(geometry.findSupport(x, z, { belowFeet: floor })).toBeNull();
  expect(geometry.findSupport(xFeet + 2.5, zFeet + 2.5, { belowFeet: floor }).heightFeet).toBe(
    floor
  );
  expect(
    geometry.isSpaceClear({
      min: { x: x - 0.5, y: floor - 1, z: z - 0.5 },
      max: { x: x + 0.5, y: floor + 4, z: z + 0.5 },
    })
  ).toBe(true);
  const range = buildSurfaceRange({
    geometry,
    start: {
      gridX: 0,
      gridY: 0,
      heightFeet: upper.heights[0][0] * 1.5,
    },
    speedFeet: 10,
  });
  expect(getSurfaceRoute(range, horizontal ? 2 : 0, horizontal ? 0 : 2)).not.toBeNull();
  const fixtureVolumes = lower.geometry.volumes.filter(({ id }) => id.includes(`:shaft:${kind}:`));
  expect(fixtureVolumes.length).toBeGreaterThan(0);
  for (const volume of fixtureVolumes) {
    expect(volume.bounds.min.x).toBeGreaterThanOrEqual(opening.bounds.min.x);
    expect(volume.bounds.max.x).toBeLessThanOrEqual(opening.bounds.max.x);
    expect(volume.bounds.min.z).toBeGreaterThanOrEqual(opening.bounds.min.z);
    expect(volume.bounds.max.z).toBeLessThanOrEqual(opening.bounds.max.z);
  }
  const lowerGeometry = new TerrainGeometry({
    widthFeet,
    depthFeet,
    getTerrainHeightFeet: (px, pz) => lower.heights[Math.floor(pz / 5)][Math.floor(px / 5)] * 1.5,
  });
  lowerGeometry.load(lower.geometry);
  const lowerFloor = lower.heights[zFeet / 5][xFeet / 5] * 1.5;
  expect(
    lowerGeometry.isSpaceClear({
      min: { x: x - 0.5, y: lowerFloor + 0.01, z: z - 0.5 },
      max: { x: x + 0.5, y: lowerFloor + 10, z: z + 0.5 },
    })
  ).toBe(true);
});

test('a shaft fixture and opening align when rooms have different diagram offsets', () => {
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'upper', xFeet: 5, zFeet: 5, widthFeet: 5, depthFeet: 5 },
    ],
    connections: [
      {
        id: 'shaft',
        kind: 'ladder',
        ends: [
          { areaId: 'a', xFeet: 5, zFeet: 5 },
          { areaId: 'b', xFeet: 0, zFeet: 0 },
        ],
      },
    ],
  };
  const options = { biomeKey: 'dungeon', seed: 1, connectorFixtureVersion: 2 };
  const lower = createInteriorAreaTerrain(plan, 'a', options);
  const upper = createInteriorAreaTerrain(plan, 'b', options);
  const opening = upper.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const fixture = lower.geometry.volumes.filter(({ id }) => id.includes(':shaft:ladder:'));
  expect(fixture.length).toBeGreaterThan(0);
  for (const volume of fixture) {
    expect(volume.bounds.min.x).toBeGreaterThanOrEqual(opening.bounds.min.x + 5);
    expect(volume.bounds.max.x).toBeLessThanOrEqual(opening.bounds.max.x + 5);
    expect(volume.bounds.min.z).toBeGreaterThanOrEqual(opening.bounds.min.z + 5);
    expect(volume.bounds.max.z).toBeLessThanOrEqual(opening.bounds.max.z + 5);
  }
});

test.each(['dungeon', 'cavern'])(
  '%s physical shafts find the connected lower landing without using diagram offsets as a teleport',
  (biomeKey) => {
    const { scene, context } = fixture();
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
        { id: 'b', floorId: 'upper', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 },
      ],
      connections: [
        {
          id: 'shaft',
          kind: 'ladder',
          ends: [
            { areaId: 'a', xFeet: 5, zFeet: 5 },
            { areaId: 'b', xFeet: 0, zFeet: 0 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 1,
      biomeKey,
    });
    const layout = prepared.scene.interiorLayouts[0];
    layout.connectorFixtureVersion = 2;
    for (const { areaId, mapId } of layout.areas) {
      const map = prepared.scene.maps.find(({ id }) => id === mapId);
      const generated = createInteriorAreaTerrain(plan, areaId, {
        biomeKey,
        seed: map.terrain.seed,
        feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
        connectorFixtureVersion: 2,
      });
      map.terrain.geometry = generated.geometry;
    }
    const lower = prepared.scene.maps.find(({ id }) => id === prepared.areas[0].mapId);
    lower.originFeet.x += 50;
    lower.originFeet.z += 30;
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const upperId = prepared.areas[1].mapId;
    const upper = world.getMap(upperId);
    const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const x = (hole.bounds.min.x + hole.bounds.max.x) / 2;
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 2;
    const floor = upper.terrain.heights[0][0] * upper.terrain.worldElevationUnit;
    const point = world.toCampaignPosition(upperId, {
      x: (x * upper.grid.tileWorldSize) / 5,
      y: floor + 1,
      z: (z * upper.grid.tileWorldSize) / 5,
    });
    const support = world.findSupportBelow(point, { mapId: upperId });
    expect(support.mapId).toBe(lower.id);
    expect(support.world.x).toBeCloseTo(((5 + x) * lower.grid.tileWorldSize) / 5);
    expect(support.world.z).toBeCloseTo(((5 + z) * lower.grid.tileWorldSize) / 5);
    expect(world.toMapPosition(lower.id, support.positionFeet)).toEqual(support.world);
    expect(world.findSupportBelow(support.sourcePositionFeet, { mapId: upperId }).mapId).toBe(
      lower.id
    );
    const edge = world.toCampaignPosition(upperId, {
      x: ((hole.bounds.min.x + 0.1) * upper.grid.tileWorldSize) / 5,
      y: floor + 1,
      z: (z * upper.grid.tileWorldSize) / 5,
    });
    expect(world.findSupportBelow(edge, { mapId: upperId })).toBeNull();
    const sibling = JSON.parse(JSON.stringify(lower));
    sibling.id = 'shaft-blocker-map';
    sibling.name = 'Shared lower obstacle';
    const blocker = new TerrainGeometry({
      widthFeet: sibling.grid.cols * 5,
      depthFeet: sibling.grid.rows * 5,
      getTerrainHeightFeet: () => 0,
    });
    blocker.addSolid({
      id: 'foreign-shaft-obstruction',
      bounds: {
        min: { x: 5 + x - 0.6, y: 0, z: 5 + z - 0.6 },
        max: { x: 5 + x + 0.6, y: 30, z: 5 + z + 0.6 },
      },
    });
    sibling.terrain.heights = sibling.terrain.heights.map((row) => row.map(() => 0));
    sibling.terrain.geometry = blocker.save();
    delete sibling.terrain.cavern;
    const shared = world.save();
    shared.maps.push(sibling);
    const withSibling = CampaignWorld.fromScene(shared, context);
    expect(withSibling.findSupportBelow(point, { mapId: upperId })).toBeNull();
    const withPlaceable = world.save();
    withPlaceable.maps
      .find(({ id }) => id === lower.id)
      .terrain.placeables.push({
        type: 'plant',
        placeableId: 'tree-oak',
        gridX: 1,
        gridY: 1,
        persistedScale: { x: 1, y: 1, z: 1 },
      });
    expect(
      CampaignWorld.fromScene(withPlaceable, context).findSupportBelow(point, { mapId: upperId })
    ).toBeNull();
    withPlaceable.maps.find(({ id }) => id === lower.id).terrain.placeables[0].placeableId =
      'pure-poly-pebbles-01';
    expect(
      CampaignWorld.fromScene(withPlaceable, context).findSupportBelow(point, { mapId: upperId })
        .mapId
    ).toBe(lower.id);
    const obstructed = world.save();
    const geometry = world.getMapGeometry(lower.id).cloneQuery();
    const lowerFloor = lower.terrain.heights[1][1] * 1.5;
    geometry.addSolid({
      id: 'blocked-shaft',
      bounds: {
        min: { x: 5 + x - 0.6, y: lowerFloor, z: 5 + z - 0.6 },
        max: { x: 5 + x + 0.6, y: lowerFloor + 30, z: 5 + z + 0.6 },
      },
    });
    obstructed.maps.find(({ id }) => id === lower.id).terrain.geometry = geometry.save();
    world.acceptCheckpoint(obstructed);
    expect(world.findSupportBelow(point, { mapId: upperId })).toBeNull();
  }
);

test.each(
  ['ladder', 'rope'].flatMap((kind) =>
    ['north-south', 'east-west'].map((direction) => [kind, direction])
  )
)('%s shafts allow both approaches through a narrow %s room on either floor', (kind, direction) => {
  const { scene, context } = fixture();
  const horizontal = direction === 'east-west';
  const widthFeet = horizontal ? 15 : 5;
  const depthFeet = horizontal ? 5 : 15;
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet, depthFeet },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet, depthFeet },
    ],
    connections: [
      {
        id: 'shaft',
        kind,
        ends: ['a', 'b'].map((areaId) => ({
          areaId,
          xFeet: horizontal ? 5 : 0,
          zFeet: horizontal ? 0 : 5,
        })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const layout = prepared.scene.interiorLayouts[0];
  layout.connectorFixtureVersion = 2;
  for (const { areaId, mapId } of layout.areas) {
    const map = prepared.scene.maps.find(({ id }) => id === mapId);
    map.terrain.geometry = createInteriorAreaTerrain(plan, areaId, {
      biomeKey: 'dungeon',
      seed: map.terrain.seed,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
      connectorFixtureVersion: 2,
    }).geometry;
  }
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const passageId = prepared.connections[0].passageId;
  for (const { mapId } of prepared.areas)
    for (const coordinate of [0.5, 2.5]) {
      const start = horizontal ? { x: coordinate, y: 0, z: 0.5 } : { x: 0.5, y: 0, z: coordinate };
      expect(world.planLogicalPassage(passageId, mapId, start).costFeet).toBe(25);
    }
});

test('a fall follows aligned shafts across multiple independent floors, not unrelated overlapping maps', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [0, 10, 20].map((elevationFeet, index) => ({
      id: `floor-${index}`,
      elevationFeet,
    })),
    areas: [0, 1, 2].map((index) => ({
      id: `room-${index}`,
      floorId: `floor-${index}`,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [0, 1].map((index) => ({
      id: `shaft-${index}`,
      kind: 'rope',
      ends: [index, index + 1].map((number) => ({
        areaId: `room-${number}`,
        xFeet: 5,
        zFeet: 5,
      })),
    })),
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const layout = prepared.scene.interiorLayouts[0];
  layout.connectorFixtureVersion = 2;
  for (const [index, { areaId, mapId }] of layout.areas.entries()) {
    const map = prepared.scene.maps.find(({ id }) => id === mapId);
    map.terrain.geometry = createInteriorAreaTerrain(plan, areaId, {
      biomeKey: 'dungeon',
      seed: map.terrain.seed,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
      connectorFixtureVersion: 2,
    }).geometry;
    map.originFeet.x += index * 40;
    map.originFeet.z += index * 20;
  }
  const top = prepared.scene.maps.find(({ id }) => id === prepared.areas[2].mapId);
  const unrelated = JSON.parse(JSON.stringify(top));
  unrelated.id = 'unrelated-map';
  unrelated.name = 'Unrelated overlapping floor';
  unrelated.locationId = 'unrelated-location';
  unrelated.originFeet.y = 15;
  unrelated.terrain.geometry = { version: 1, volumes: [] };
  prepared.scene.maps.push(unrelated);
  prepared.scene.locations.push({ id: unrelated.locationId, name: unrelated.name });
  const hole = top.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
  const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const start = world.toCampaignPosition(top.id, { x, y: 1, z });
  const support = world.findSupportBelow(start, { mapId: top.id });
  expect(support).toMatchObject({
    mapId: prepared.areas[0].mapId,
    world: { x, y: 0, z },
    sourcePositionFeet: { x: start.x, y: 0, z: start.z },
  });
});

test('flight checkpoints fit inside physical shafts but still reject clipped or obstructed bodies', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 5,
      depthFeet: 15,
    })),
    connections: [
      {
        id: 'shaft',
        kind: 'rope',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const layout = prepared.scene.interiorLayouts[0];
  layout.connectorFixtureVersion = 2;
  for (const { areaId, mapId } of layout.areas) {
    const map = prepared.scene.maps.find(({ id }) => id === mapId);
    map.terrain.geometry = createInteriorAreaTerrain(plan, areaId, {
      biomeKey: 'dungeon',
      seed: map.terrain.seed,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
      connectorFixtureVersion: 2,
    }).geometry;
  }
  const upperId = prepared.areas[1].mapId;
  const upper = prepared.scene.maps.find(({ id }) => id === upperId);
  const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const xFeet = (hole.bounds.min.x + hole.bounds.max.x) / 2;
  const zFeet = (hole.bounds.min.z + hole.bounds.max.z) / 2;
  const creature = sceneState().creatures[0];
  Object.assign(creature, {
    mapId: upperId,
    gridX: 0,
    gridY: 1,
    pose: { kind: 'flight', world: { x: xFeet / 5, y: -1, z: zFeet / 5 } },
  });
  prepared.scene.creatures = [creature];
  expect(decodeScene(encodeScene(prepared.scene, context), context).creatures[0].pose).toEqual(
    creature.pose
  );
  const clipped = JSON.parse(JSON.stringify(prepared.scene));
  clipped.creatures[0].pose.world.x = (hole.bounds.min.x + 0.1) / 5;
  expect(() => encodeScene(clipped, context)).toThrow(/flight clearance/i);
  const legacy = JSON.parse(JSON.stringify(prepared.scene));
  legacy.interiorLayouts[0].connectorFixtureVersion = 1;
  expect(() => encodeScene(legacy, context)).toThrow(/flight clearance/i);
  const geometry = new TerrainGeometry({
    widthFeet: 5,
    depthFeet: 15,
    getTerrainHeightFeet: () => 0,
  });
  geometry.load(upper.terrain.geometry);
  geometry.addSolid({
    id: 'shaft-obstruction',
    bounds: {
      min: { x: xFeet - 0.25, y: -5, z: zFeet - 0.25 },
      max: { x: xFeet + 0.25, y: 1, z: zFeet + 0.25 },
    },
  });
  const blocked = JSON.parse(JSON.stringify(prepared.scene));
  blocked.maps.find(({ id }) => id === upperId).terrain.geometry = geometry.save();
  expect(() => encodeScene(blocked, context)).toThrow(/flight clearance/i);
});

test('a physical trap door supports the closed hatch and opens a real shaft without rewriting terrain', () => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [
      {
        id: 'hatch',
        kind: 'trap-door',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const result = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  expect(result.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
  const [lowerId, upperId] = result.areas.map(({ mapId }) => mapId);
  const upper = result.scene.maps.find(({ id }) => id === upperId);
  const geometry = JSON.parse(JSON.stringify(upper.terrain.geometry));
  const hole = geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const position = {
    x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
    y: 1,
    z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
  };
  const world = CampaignWorld.fromScene(result.scene, context);
  const point = world.toCampaignPosition(upperId, position);
  const passageId = result.connections[0].passageId;
  const navigation = navigationGeometry({
    campaignWorld: world,
    campaignMapId: upperId,
    spatial: { tileWorldSize: 1 },
    terrainEngine: { geometry: world.getMapGeometry(upperId) },
  });
  const navigationPoint = [position.x * 5, position.z * 5, { belowFeet: 5, clearanceFeet: 5 }];
  expect(navigation.findSupport(...navigationPoint)).toMatchObject({
    id: `hatch:${passageId}`,
  });
  expect(world.findSupportBelow(point, { mapId: upperId })).toMatchObject({
    mapId: upperId,
    world: { x: position.x, y: 0, z: position.z },
  });
  const belowHatch = world.toCampaignPosition(upperId, { ...position, y: -1.1 });
  expect(world.findSupportBelow(belowHatch, { mapId: upperId }).mapId).toBe(lowerId);
  const occupied = world.save();
  const creature = sceneState().creatures[0];
  Object.assign(creature, {
    mapId: upperId,
    gridX: 1,
    gridY: 1,
    pose: {
      kind: 'ground',
      world: { ...position, y: 0 },
      surfaceId: `hatch:${passageId}`,
    },
  });
  occupied.creatures.push(creature);
  expect(() => encodeScene(occupied, context)).not.toThrow();
  const occupiedWorld = CampaignWorld.fromScene(occupied, context);
  expect(() => occupiedWorld.setDoorState(passageId, { open: true })).toThrow(/move.*hatch/i);
  expect(occupiedWorld.save()).toEqual(occupied);
  const adjacent = world.save();
  adjacent.creatures.push({
    ...creature,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  const adjacentWorld = CampaignWorld.fromScene(adjacent, context);
  expect(adjacentWorld.setDoorState(passageId, { open: true }).open).toBe(true);
  const crossing = adjacentWorld.save();
  crossing.creatures[0].pose = { kind: 'flight', world: { ...position, y: -0.2 } };
  adjacentWorld.acceptCheckpoint(crossing);
  expect(() => adjacentWorld.setDoorState(passageId, { open: false })).toThrow(/creature/i);
  expect(adjacentWorld.save()).toEqual(crossing);
  world.setDoorState(passageId, { open: true });
  expect(navigation.findSupport(...navigationPoint)).toMatchObject({ requiresTransfer: true });
  expect(world.findSupportBelow(point, { mapId: upperId }).mapId).toBe(lowerId);
  world.setDoorState(passageId, { open: false });
  expect(navigation.findSupport(...navigationPoint)).toMatchObject({ id: `hatch:${passageId}` });
  world.setDoorState(passageId, { open: true });
  expect(world.getMap(upperId).terrain.geometry).toEqual(geometry);
  const reopened = CampaignWorld.fromScene(
    decodeScene(encodeScene(world.save(), context), context),
    context
  );
  expect(reopened.findSupportBelow(point, { mapId: upperId }).mapId).toBe(lowerId);
  reopened.setDoorState(passageId, { open: false });
  expect(reopened.findSupportBelow(point, { mapId: upperId }).mapId).toBe(upperId);
});

test.each(['stairs', 'spiral-stairs', 'ladder', 'rope', 'ramp', 'trap-door'])(
  'generates connected Dungeon floors with %s travel',
  (kind) => {
    const { scene, context, plan } = fixture();
    const flight = ['stairs', 'spiral-stairs', 'ramp'].includes(kind);
    if (flight) {
      Object.assign(plan.areas[0], { widthFeet: 30, depthFeet: 25 });
      plan.areas[1].xFeet = 35;
    }
    plan.floors.push({ id: 'upper', elevationFeet: 10 });
    plan.areas.push({
      id: 'upper-room',
      floorId: 'upper',
      xFeet: 0,
      zFeet: 0,
      widthFeet: flight ? 30 : 5,
      depthFeet: flight ? 25 : 5,
    });
    plan.connections.push({
      id: 'vertical',
      kind,
      ends: [
        { areaId: 'first', xFeet: 0, zFeet: flight ? 5 : 0 },
        {
          areaId: 'upper-room',
          xFeet: kind === 'ramp' ? 25 : 0,
          zFeet: kind === 'ramp' ? 5 : flight ? 10 : 0,
        },
      ],
    });
    const result = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    if (['ladder', 'rope', 'trap-door'].includes(kind)) {
      expect(result.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
      const upper = result.scene.maps.find(({ id }) => id === result.areas[2].mapId);
      expect(upper.terrain.geometry.volumes.some(({ throughTerrain }) => throughTerrain)).toBe(
        true
      );
    }
    const world = CampaignWorld.fromScene(result.scene, context);
    const verticalId = result.connections.find(
      ({ connectionId }) => connectionId === 'vertical'
    ).passageId;
    if (kind === 'trap-door') world.setDoorState(verticalId, { open: true });
    expect(
      world.planLogicalPassage(verticalId, 'map-main', {
        x: 0.5,
        y: 0,
        z: flight ? 1.5 : 0.5,
      })
    ).toMatchObject({ targetMapId: result.areas[2].mapId });
    expect(
      decodeScene(encodeScene(world.save(), context), context).interiorLayouts[0].plan
    ).toEqual(plan);
  }
);

test.each(
  PLANNED_INTERIOR_BIOMES.flatMap((biomeKey) =>
    ['ladder', 'rope', 'trap-door'].map((kind) => [biomeKey, kind])
  )
)('%s generates a usable physical %s shaft', (biomeKey, kind) => {
  const { scene, context } = fixture();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 5,
      depthFeet: 10,
    })),
    connections: [
      {
        id: 'shaft',
        kind,
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const result = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey,
  });
  const [lowerId, upperId] = result.areas.map(({ mapId }) => mapId);
  const world = CampaignWorld.fromScene(result.scene, context);
  const upper = world.getMap(upperId);
  const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const point = world.toCampaignPosition(upperId, {
    x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
    y: upper.terrain.heights[0][0] * upper.terrain.worldElevationUnit + 1,
    z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
  });
  if (kind === 'trap-door') {
    expect(world.findSupportBelow(point, { mapId: upperId }).mapId).toBe(upperId);
    world.setDoorState(result.connections[0].passageId, { open: true });
  }
  expect(world.findSupportBelow(point, { mapId: upperId }).mapId).toBe(lowerId);
  const lower = world.getMap(lowerId);
  const entry = logicalPassageEndpoint(lower, world.getLogicalPassages(lowerId)[0].ends[0]);
  expect(
    world.planLogicalPassage(result.connections[0].passageId, lowerId, entry.world)
  ).toMatchObject({
    targetMapId: upperId,
  });
  expect(decodeScene(encodeScene(result.scene, context), context)).toEqual(result.scene);
});

test.each([
  'castle',
  'cliffsideCastle',
  'mountainCastle',
  'ruinedCastle',
  'town',
  'city',
  'ruinedTown',
  'ruinedUrban',
])('%s can generate and reopen a planned interior without replacing other maps', (biomeKey) => {
  const { scene, context, plan } = fixture();
  const result = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey,
  });
  expect(result.scene.maps.slice(0, 2).every((map) => map.terrain.biome === biomeKey)).toBe(true);
  expect(decodeScene(encodeScene(result.scene, context), context)).toEqual(result.scene);
});

test.each([
  'castle',
  'cliffsideCastle',
  'mountainCastle',
  'ruinedCastle',
  'town',
  'city',
  'ruinedTown',
  'ruinedUrban',
])('%s planned rooms use their original building wall and floor palette', (biomeKey) => {
  const { scene, context, plan } = fixture();
  const result = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
    biomeKey,
  });
  const world = CampaignWorld.fromScene(result.scene, context);
  const assets = playerRenderAssets(world, 'map-main');
  for (const viewer of [world, new PublicPlayerLocation(assets)]) {
    const map = viewer.getMap('map-main');
    const expected = getConstructionAppearance(biomeKey, map.terrain.seed);
    const wall = viewer.getExteriorInteriorWalls('map-main').cells[0];
    expect(wall.materialColor).toBe(expected.wallColor);
    expect(wall.materialStyle).toBe(expected.wallMaterial);
    const appearance = getMapTerrainAppearance(viewer, map);
    const floor = { id: 'terrain', layerId: 'ground' };
    expect(appearance.getColor(2.5, 2.5, 0, floor)).toBe(expected.floorColor);
    expect(appearance.getStyle(2.5, 2.5, 0, floor)).toBe(
      CONSTRUCTION_MATERIALS[expected.floorMaterial]
    );
  }
});

test.each(CAVERN_BIOME_KEYS)(
  '%s creates separate natural chambers with positioned entrances and no random torches',
  (biomeKey) => {
    const { scene, context, plan } = fixture();
    plan.connections[0].kind = 'passage';
    const result = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed: 42,
      biomeKey,
    });
    const rooms = result.areas.map(({ mapId }) => result.scene.maps.find(({ id }) => id === mapId));
    expect(rooms.every((map) => map.terrain.biome === biomeKey)).toBe(true);
    expect(rooms.every((map) => map.terrain.cavern.version === 14)).toBe(true);
    expect(rooms.flatMap((map) => map.terrain.placeables)).toEqual([]);
    const world = CampaignWorld.fromScene(result.scene, context);
    const passage = world.getLogicalPassages('map-main').find(({ kind }) => kind === 'chamber');
    const end = passage.ends.find(({ mapId }) => mapId === 'map-main');
    const entry = logicalPassageEndpoint(world.getMap('map-main'), end).world;
    expect(world.planLogicalPassage(passage.id, 'map-main', entry).targetMapId).toBe(
      result.areas[1].mapId
    );
    expect(decodeScene(encodeScene(result.scene, context), context)).toEqual(result.scene);
  }
);

test('new planned caverns cannot be modified through the legacy network editor', () => {
  const { scene, context, plan } = fixture();
  plan.connections[0].kind = 'passage';
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey: 'cavern',
  });
  expect(() =>
    addLogicalCavernArea(prepared.scene, { mapId: 'map-main', side: 'east', kind: 'chamber' })
  ).toThrow(/interior layout/i);
  expect(() =>
    createLogicalCavernNetwork(prepared.scene, { mapId: 'map-main', totalChambers: 2 })
  ).toThrow(/interior layout/i);
});

test('seeded small cavern plans assemble with usable rocky entrances and selected ladders', () => {
  const { scene, context } = fixture();
  for (let seed = 0; seed < 6; seed++) {
    const plan = createAutomaticInteriorPlan({
      biomeKey: 'cavern',
      cols: 5,
      rows: 5,
      seed,
      connectorKind: 'ladder',
      floors: [
        { id: 'floor-1', elevationFeet: 0, roomCount: 1 + seed },
        { id: 'floor-2', elevationFeet: 10, roomCount: 6 + seed },
      ],
    });
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: 'map-main',
      seed,
      biomeKey: 'cavern',
    });
    expect(prepared.areas).toHaveLength(plan.areas.length);
    expect(prepared.scene.logicalPassages.some(({ kind }) => kind === 'ladder')).toBe(true);
  }
});

test('current planned Fungal Grove density changes Hearthfold decorations without removing floors', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      {
        id: 'cave',
        floorId: 'floor',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 125,
        depthFeet: 125,
        shape: {
          parts: [{ kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 125, depthFeet: 125 }],
        },
      },
    ],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'cave', side: 'west', offsetFeet: 60 }] },
    ],
  };
  const generated = createInteriorAreaTerrain(plan, 'cave', {
    biomeKey: 'fungalGrove',
    seed: 42,
  });
  const options = {
    biomeKey: 'fungalGrove',
    seed: 42,
    densityMultiplier: 1.65,
    assetPack: 'hearthfold',
    plan,
    areaId: 'cave',
  };
  const dense = planInteriorAreaScenery(generated, options);
  const undecorated = planInteriorAreaScenery(generated, { ...options, densityMultiplier: 0 });
  expect(dense.length).toBeGreaterThan(undecorated.length);
  expect(undecorated.some(({ modelKey }) => modelKey.startsWith('hearthfold-cave-floor'))).toBe(
    true
  );
  expect(
    dense.every(
      ({ biomeKey, modelKey }) => biomeKey === 'fungalGrove' && modelKey.startsWith('hearthfold-')
    )
  ).toBe(true);
  expect(planInteriorAreaScenery(generated, options)).toEqual(dense);
});

test('constructed interior dressing respects density and leaves connector cells clear', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 50, depthFeet: 50 }],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 25 }] },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, 'room', { biomeKey: 'dungeon', seed: 42 });
  const options = { biomeKey: 'dungeon', seed: 42, plan, areaId: 'room' };
  const sparse = planInteriorAreaScenery(terrain, { ...options, densityMultiplier: 0.55 });
  const dense = planInteriorAreaScenery(terrain, { ...options, densityMultiplier: 1.65 });
  expect(sparse.length).toBeGreaterThan(0);
  expect(dense.length).toBeGreaterThan(sparse.length);
  expect(dense.every(({ modelKey }) => modelKey === 'source-dungeon-torch')).toBe(true);
  expect(dense.some(({ gridX, gridY }) => gridX === 0 && gridY === 5)).toBe(false);
  expect(planInteriorAreaScenery(terrain, { ...options, densityMultiplier: 0 })).toEqual([]);
});

test('refuses occupied, edited or disconnected maps without changing them', () => {
  const { scene, context, plan } = fixture();
  const edited = JSON.parse(JSON.stringify(scene));
  edited.maps[0].terrain.heights[0][0] = 1;
  const before = JSON.parse(JSON.stringify(edited));
  expect(() =>
    prepareDungeonInteriorScene(edited, context, plan, { mapId: 'map-main', seed: 1 })
  ).toThrow(/empty|authored/i);
  expect(edited).toEqual(before);
  const occupied = CampaignWorld.fromScene(sceneState(), context).save();
  expect(() =>
    prepareDungeonInteriorScene(occupied, context, plan, { mapId: 'map-main', seed: 1 })
  ).toThrow(/creature|occupied/i);
  const multiFloor = JSON.parse(JSON.stringify(plan));
  multiFloor.floors.push({ id: 'upper', elevationFeet: 10 });
  multiFloor.areas.push({
    id: 'up',
    floorId: 'upper',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 5,
  });
  expect(() =>
    prepareDungeonInteriorScene(scene, context, multiFloor, { mapId: 'map-main', seed: 1 })
  ).toThrow(/connect.*room/i);
});
