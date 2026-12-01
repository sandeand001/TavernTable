import * as three from 'three';
import CampaignWorld from '../../../../src/campaigns/CampaignWorld.js';
import {
  captureCampaignScene,
  changeCampaignView,
  restoreCampaignScene,
} from '../../../../src/campaigns/SceneWorld.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { buildingStairs } from '../../../../src/terrain/BuildingModel.js';
import { reconcileBuildingScene } from '../../../../src/campaigns/BuildingAssembly.js';
import {
  createHearthfoldInn,
  createHearthfoldChapel,
  createHearthfoldLogHome,
  createHearthfoldSmithy,
  createHearthfoldTownhouse,
  createHearthfoldVillageShop,
} from '../../../../src/terrain/generation/HearthfoldCottage.js';
import { getBiomeSceneryAsset } from '../../../../src/config/assets/BiomeSceneryAssets.js';
import {
  HEARTHFOLD_CARPENTER_KIT,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_SMITHY_KIT,
  HEARTHFOLD_TOWNHOUSE_KIT,
} from '../../../../src/config/assets/HearthfoldAssets.js';
import { createCampaignBoard } from '../../../helpers/campaignBoard.js';
import { sceneState } from '../../../helpers/sceneState.js';
import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';
import MapProjectionTerrain from '../../../../src/scene/token-adapter/MapProjectionTerrain.js';
import { prepareHearthfoldCottageLayout } from '../../../../src/campaigns/HearthfoldCottagePilot.js';
import { playerRenderAssets } from '../../../../src/campaigns/PlayerPresentation.js';
import PublicPlayerLocation from '../../../../src/ui/sessions/PublicPlayerLocation.js';

async function fixture({
  interiorOwnsShell = false,
  stories = 1,
  quarterTurns = 0,
  exteriorWater = false,
} = {}) {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const scene = sceneState();
  scene.terrain.heights = scene.terrain.heights.map((row) => row.map(() => 0));
  if (exteriorWater) {
    scene.terrain.biome = 'riverLake';
    for (const row of scene.terrain.heights) row[0] = -2;
  }
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  for (const [id, min, max] of [
    ['west', [5, 0, 5], [6, stories * 10, 20]],
    ['east', [19, 0, 5], [20, stories * 10, 20]],
    ['north', [5, 0, 5], [20, stories * 10, 6]],
    ['south', [5, 0, 19], [20, stories * 10, 20]],
    ['roof', [5, stories * 10 - 0.5, 5], [20, stories * 10, 20]],
  ]) {
    geometry.addSolid({
      id,
      layerId: id === 'roof' ? 'roof' : 'ground',
      bounds: {
        min: { x: min[0], y: min[1], z: min[2] },
        max: { x: max[0], y: max[1], z: max[2] },
      },
    });
  }
  geometry.carve({
    id: 'window',
    bounds: { min: { x: 4.5, y: 2, z: 8 }, max: { x: 6.5, y: 7, z: 12 } },
  });
  geometry.carve({
    id: 'door',
    bounds: { min: { x: 4.5, y: 0, z: 15 }, max: { x: 6.5, y: 7, z: 18 } },
  });
  scene.terrain.geometry = geometry.save();
  scene.version = 2;
  const world = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
  world.addMap({
    id: 'inside',
    name: 'Interior',
    base: 'floor',
    originFeet: [
      { x: 5, y: 0, z: 5 },
      { x: 30, y: 0, z: 5 },
      { x: 30, y: 0, z: 30 },
      { x: 5, y: 0, z: 30 },
    ][quarterTurns],
    quarterTurns,
    grid: { cols: 5, rows: 5, tileWorldSize: 2 },
    terrain: {
      ...sceneState().terrain,
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      geometry: { version: 1, volumes: [] },
      sightBounds: [],
    },
  });
  if (stories > 1)
    world.addMap({
      ...world.getMap('inside'),
      id: 'upstairs',
      name: 'Upper floor',
      originFeet: { ...world.getMap('inside').originFeet, y: 10 },
    });
  const saved = world.save();
  if (interiorOwnsShell) {
    saved.maps.find((map) => map.id === 'inside').terrain.geometry = {
      ...geometry.save(),
      volumes: geometry.save().volumes.map((volume) => ({
        ...volume,
        bounds: {
          min: {
            x: Math.max(0, volume.bounds.min.x - 5),
            y: volume.bounds.min.y,
            z: Math.max(0, volume.bounds.min.z - 5),
          },
          max: {
            x: volume.bounds.max.x - 5,
            y: volume.bounds.max.y,
            z: volume.bounds.max.z - 5,
          },
        },
      })),
    };
    delete saved.maps.find((map) => map.id === 'map-main').terrain.geometry;
  }
  const gm = createCampaignBoard(library);
  await restoreCampaignScene(gm, saved, library, gm.characterServices.combat);
  return gm;
}

function hits(root, position, direction) {
  root.updateMatrixWorld(true);
  return new three.Raycaster(
    new three.Vector3(...position),
    new three.Vector3(...direction)
  ).intersectObject(root, true);
}

function terrainMesh(gm) {
  return new TerrainRebuilder({
    gameManager: gm,
    builder: new TerrainMeshBuilder({
      tileWorldSize: gm.spatial.tileWorldSize,
      elevationUnit: gm.spatial.elevationUnit,
    }),
  }).rebuild({ three });
}

function dispose(gm) {
  for (const token of [...gm.placedTokens]) gm.tokenManager.removeToken(token);
  gm.token3DAdapter.disposeMapProjectionTerrain();
  gm.token3DAdapter.disposeMovementRange();
}

test('an interior doorway shows the actual exterior ground without needing an exterior creature', async () => {
  const gm = await fixture();
  let terrain;
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    terrain = new MapProjectionTerrain(gm);
    terrain.update({ id: 'viewer', mapId: 'inside', world: { x: 1, y: 0, z: 4.6 } }, []);
    expect(terrain.root.visible).toBe(true);
    const ground = hits(terrain.root, [-1, 5, 4.6], [0, -1, 0]);
    expect(ground.length).toBeGreaterThan(0);
    expect(ground[0].point.y).toBeCloseTo(0);
  } finally {
    terrain?.dispose();
    dispose(gm);
  }
});

test('a loaded cottage kit replaces projected wall faces without changing physical walls', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const input = sceneState();
  input.creatures = [];
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  const scene = prepareHearthfoldCottageLayout(input, { ruleset: '2014', library });
  const floor = scene.maps.find((map) => map.building);
  const gm = createCampaignBoard(library);
  let projection;
  const marker = new three.Group();
  marker.name = 'ConstructionAssets';
  marker.userData.replacements = [
    { structureId: 'hearthfold-cottage-pilot', nativeInterior: true },
  ];
  try {
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await changeCampaignView(gm, { mapId: floor.id });
    const saved = gm.campaignWorld.save();
    projection = new MapProjectionTerrain(gm);
    projection.update(null, []);
    const ray = () => hits(projection.walls, [3.5, 1, 1.93], [1, 0, 0]);
    expect(ray().length).toBeGreaterThan(0);
    gm.threeSceneManager.scene.add(marker);
    projection.update(null, []);
    expect(ray()).toHaveLength(0);
    expect(gm.campaignWorld.save()).toEqual(saved);
    marker.removeFromParent();
    projection.update(null, []);
    expect(ray().length).toBeGreaterThan(0);
    projection.dispose();
    const assets = playerRenderAssets(gm.campaignWorld, floor.id, {
      visibleMapIds: new Set(['map-main', floor.id]),
    });
    const publicFloor = assets.maps.find(({ id }) => id === floor.id);
    const modules = publicFloor.terrain.placeables.filter(({ modelKey }) =>
      modelKey.startsWith('hearthfold-cottage-')
    );
    const metadata = new Map(modules.slice(0, -1).map((source, index) => [index, { source }]));
    gm.campaignWorld = new PublicPlayerLocation(assets);
    gm.playerVisibleMapIds = new Set(['map-main', floor.id]);
    gm.placeableMeshPool = {
      _metadata: new Map([['cottage', metadata]]),
      targetingCoverBounds: () => [],
    };
    projection = new MapProjectionTerrain(gm);
    projection.update(null, []);
    expect(ray().length).toBeGreaterThan(0);
    metadata.set(modules.length - 1, { source: modules.at(-1) });
    projection.update(null, []);
    expect(ray()).toHaveLength(0);
  } finally {
    marker.removeFromParent();
    projection?.dispose();
    dispose(gm);
  }
});

test.each([
  ['log home', createHearthfoldLogHome, 0],
  ['shop', createHearthfoldVillageShop, 0],
  ['townhouse upper floor', createHearthfoldTownhouse, 1],
])(
  'the player %s retains physical walls until all native wall models are ready',
  async (_, create, level) => {
    localStorage.clear();
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    const context = { ruleset: '2014', library };
    const input = sceneState();
    input.version = 2;
    input.creatures = [];
    input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
    input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
    const engine = new TerrainEngine(25, 25);
    engine.placeStructure(create({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 1.5 }));
    input.terrain.geometry = engine.geometry.save();
    const scene = reconcileBuildingScene(input, context);
    const floor = scene.maps.find((map) => map.building?.floor === level);
    const gm = createCampaignBoard(library);
    let projection;
    try {
      await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
      await changeCampaignView(gm, { mapId: floor.id });
      const privateWorld = gm.campaignWorld;
      const saved = privateWorld.save();
      const assets = playerRenderAssets(privateWorld, floor.id, {
        visibleMapIds: new Set(['map-main', floor.id]),
      });
      const publicFloor = assets.maps.find(({ id }) => id === floor.id);
      const modules = publicFloor.terrain.placeables.filter(
        ({ modelKey }) => getBiomeSceneryAsset(modelKey)?.kind === 'construction-piece'
      );
      const metadata = new Map(modules.slice(0, -1).map((source, index) => [index, { source }]));
      gm.campaignWorld = new PublicPlayerLocation(assets);
      gm.playerVisibleMapIds = new Set(['map-main', floor.id]);
      gm.placeableMeshPool = {
        _metadata: new Map([['native', metadata]]),
        targetingCoverBounds: () => [],
      };
      projection = new MapProjectionTerrain(gm);
      const ray = () =>
        hits(
          projection.walls,
          [
            (floor.building.offsetX + floor.building.lengthFeet - 2) / 5,
            1,
            (floor.building.offsetZ + floor.building.widthFeet / 2) / 5,
          ],
          [1, 0, 0]
        );
      const lowerShell = () =>
        hits(
          projection.root,
          [
            (floor.building.offsetX + floor.building.lengthFeet - 2) / 5,
            -1,
            (floor.building.offsetZ + floor.building.widthFeet / 2) / 5,
          ],
          [1, 0, 0]
        );
      projection.update(null, []);
      expect(ray().length).toBeGreaterThan(0);
      if (level === 1) expect(lowerShell().length).toBeGreaterThan(0);
      metadata.set(modules.length - 1, { source: modules.at(-1) });
      projection.update(null, []);
      expect(ray()).toHaveLength(0);
      if (level === 1) {
        expect(lowerShell()).toHaveLength(0);
        metadata.delete(modules.length - 1);
        projection.update(null, []);
        expect(lowerShell().length).toBeGreaterThan(0);
      }
      expect(privateWorld.save()).toEqual(saved);
    } finally {
      projection?.dispose();
      dispose(gm);
    }
  }
);

test('native townhouse treads replace their visible physical faces only after loading and remain pickable', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const input = sceneState();
  input.version = 2;
  input.creatures = [];
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldTownhouse({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  input.terrain.geometry = engine.geometry.save();
  const scene = reconcileBuildingScene(input, context);
  const floor = scene.maps.find((map) => map.building?.floor === 0);
  const point = buildingStairs(engine.geometry.getStructures()[0]).path[5];
  const gm = createCampaignBoard(library);
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  try {
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await changeCampaignView(gm, { mapId: floor.id });
    gm.modelAssetCache = {
      getModel: async () => {
        await ready;
        return model.clone(true);
      },
    };
    const rebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    const terrain = rebuilder.rebuild({ three });
    const ray = new three.Raycaster(
      new three.Vector3(
        (floor.building.offsetX + point.x) / 5,
        (point.y + 0.2) / 5,
        (floor.building.offsetZ + point.z) / 5
      ),
      new three.Vector3(0, -1, 0)
    );
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(point.y);
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    rebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    expect(terrain.getObjectByName('HearthfoldTownhouseStairSurfaces')?.visible).toBe(false);
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(0);
    expect(ray.intersectObject(terrain, true)[0].point.y * 5).toBeCloseTo(point.y);

    const assets = playerRenderAssets(gm.campaignWorld, floor.id, {
      visibleMapIds: new Set([floor.id]),
    });
    const publicMap = assets.maps[0];
    const stair = publicMap.terrain.placeables.find(
      ({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.stairs
    );
    const metadata = new Map();
    gm.campaignWorld = new PublicPlayerLocation(assets);
    gm.publicPlayerPresentation = {};
    gm.placeableMeshPool = {
      _metadata: new Map([['stairs', metadata]]),
      targetingCoverBounds: () => [],
    };
    const publicRebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    publicRebuilder.rebuild({ three });
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(point.y);
    metadata.set(0, { source: stair });
    publicRebuilder.rebuild({ three });
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(0);
    expect(ray.intersectObject(terrain, true)[0].point.y * 5).toBeCloseTo(point.y);
    metadata.clear();
    publicRebuilder.rebuild({ three });
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(point.y);
  } finally {
    release?.();
    dispose(gm);
  }
});

test('a loaded upper townhouse replaces its projected lower shell without changing collision', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const input = sceneState();
  input.version = 2;
  input.creatures = [];
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldTownhouse({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  input.terrain.geometry = engine.geometry.save();
  const scene = reconcileBuildingScene(input, context);
  const floor = scene.maps.find((map) => map.building?.floor === 1);
  const gm = createCampaignBoard(library);
  const marker = new three.Group();
  marker.name = 'ConstructionAssets';
  marker.userData.replacements = [
    { structureId: 'native', nativeInterior: true, nativeContext: true },
  ];
  let projection;
  try {
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await changeCampaignView(gm, { mapId: floor.id });
    const saved = gm.campaignWorld.save();
    projection = new MapProjectionTerrain(gm);
    const ray = () =>
      hits(
        projection.root,
        [
          (floor.building.offsetX + floor.building.lengthFeet - 2) / 5,
          -1,
          (floor.building.offsetZ + floor.building.widthFeet / 2) / 5,
        ],
        [1, 0, 0]
      );
    projection.update(null, []);
    expect(ray().length).toBeGreaterThan(0);
    gm.threeSceneManager.scene.add(marker);
    projection.update(null, []);
    expect(ray()).toHaveLength(0);
    expect(gm.campaignWorld.save()).toEqual(saved);
  } finally {
    marker.removeFromParent();
    projection?.dispose();
    dispose(gm);
  }
});

test('inn guest walls retain fallback and pickable collision while native models load for host and player', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const input = sceneState();
  input.version = 2;
  input.creatures = [];
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(createHearthfoldInn({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 1.5 }));
  input.terrain.geometry = engine.geometry.save();
  const scene = reconcileBuildingScene(input, context);
  const floor = scene.maps.find(
    (map) => map.building?.structureId === 'native' && map.building.floor === 1
  );
  const wall = floor.terrain.geometry.volumes.find(({ id }) =>
    id.endsWith(':auto:inn-guest-wall-0')
  );
  const gm = createCampaignBoard(library);
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  try {
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await changeCampaignView(gm, { mapId: floor.id });
    const saved = gm.campaignWorld.save();
    gm.modelAssetCache = {
      getModel: async () => {
        await ready;
        return model.clone(true);
      },
    };
    const rebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    const terrain = rebuilder.rebuild({ three });
    const ray = new three.Raycaster(
      new three.Vector3((wall.bounds.min.x - 1) / 5, 1, (floor.building.offsetZ + 5) / 5),
      new three.Vector3(1, 0, 0),
      0,
      0.6
    );
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false).length).toBeGreaterThan(0);
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    rebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false)).toHaveLength(0);
    expect(ray.intersectObject(terrain, true).length).toBeGreaterThan(0);
    expect(gm.campaignWorld.save()).toEqual(saved);

    const assets = playerRenderAssets(gm.campaignWorld, floor.id, {
      visibleMapIds: new Set(['map-main', floor.id]),
    });
    const publicMap = assets.maps.find(({ id }) => id === floor.id);
    const parts = publicMap.terrain.placeables.filter(
      ({ type, modelKey }) =>
        type === 'path' && getBiomeSceneryAsset(modelKey)?.kind === 'construction-piece'
    );
    const missing = parts.findIndex(
      ({ modelKey }) => modelKey === HEARTHFOLD_CARPENTER_KIT.barnWall
    );
    expect(missing).toBeGreaterThanOrEqual(0);
    const metadata = new Map(parts.map((source, index) => [index, { source }]));
    metadata.delete(missing);
    gm.campaignWorld = new PublicPlayerLocation(assets);
    gm.publicPlayerPresentation = {};
    gm.playerVisibleMapIds = new Set(['map-main', floor.id]);
    gm.placeableMeshPool = {
      _metadata: new Map([['inn', metadata]]),
      targetingCoverBounds: () => [],
    };
    const publicRebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    publicRebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false).length).toBeGreaterThan(0);
    metadata.set(missing, { source: parts[missing] });
    publicRebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false)).toHaveLength(0);
    expect(ray.intersectObject(terrain, true).length).toBeGreaterThan(0);
    metadata.delete(missing);
    publicRebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false).length).toBeGreaterThan(0);
  } finally {
    release?.();
    dispose(gm);
  }
});

test('chapel floor stays pickable and uses its physical fallback until native tiles load for host and player', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const input = sceneState();
  input.version = 2;
  input.creatures = [];
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldChapel({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 2 / 3 })
  );
  input.terrain.geometry = engine.geometry.save();
  const scene = reconcileBuildingScene(input, context);
  const floor = scene.maps.find((map) => map.building?.structureId === 'native');
  const gm = createCampaignBoard(library);
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const corner = new three.Group();
  corner.scale.setScalar(0.5);
  corner.add(new three.Mesh(new three.BoxGeometry(0.4, 1, 0.4), new three.MeshBasicMaterial()));
  const tall = new three.Group();
  tall.scale.setScalar(0.5);
  tall.add(
    new three.Mesh(
      new three.BoxGeometry(2, 12, 2).translate(0, 6, 0),
      new three.MeshBasicMaterial()
    )
  );
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  let projection;
  try {
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await changeCampaignView(gm, { mapId: floor.id });
    const saved = gm.campaignWorld.save();
    gm.modelAssetCache = {
      getModel: async (key) => {
        await ready;
        return (
          key === HEARTHFOLD_CHAPEL_KIT.gableSource
            ? tall
            : key === HEARTHFOLD_CHAPEL_KIT.corner
              ? corner
              : model
        ).clone(true);
      },
    };
    const rebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    const terrain = rebuilder.rebuild({ three });
    const ray = new three.Raycaster(
      new three.Vector3((floor.building.offsetX + 13) / 5, 1, (floor.building.offsetZ + 13) / 5),
      new three.Vector3(0, -1, 0),
      0,
      2
    );
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false)[0].point.y).toBeCloseTo(0);
    projection = new MapProjectionTerrain(gm);
    const backWall = () =>
      hits(
        projection.walls,
        [(floor.building.offsetX + 13) / 5, 1, (floor.building.offsetZ + 13) / 5],
        [0, 0, -1]
      );
    projection.update(null, []);
    expect(backWall().length).toBeGreaterThan(0);
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    rebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false).every(({ point }) => point.y < -0.01)).toBe(true);
    expect(ray.intersectObject(terrain, true)[0].point.y).toBeCloseTo(0);
    projection.update(null, []);
    expect(backWall()).toHaveLength(0);
    expect(gm.campaignWorld.save()).toEqual(saved);

    projection.dispose();
    const assets = playerRenderAssets(gm.campaignWorld, floor.id, {
      visibleMapIds: new Set(['map-main', floor.id]),
    });
    const publicMap = assets.maps.find(({ id }) => id === floor.id);
    const parts = publicMap.terrain.placeables.filter(
      ({ type, modelKey }) =>
        type === 'path' && getBiomeSceneryAsset(modelKey)?.kind === 'construction-piece'
    );
    const missing = parts.findIndex(({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.floor);
    expect(missing).toBeGreaterThanOrEqual(0);
    const metadata = new Map(parts.map((source, index) => [index, { source }]));
    metadata.delete(missing);
    gm.campaignWorld = new PublicPlayerLocation(assets);
    gm.publicPlayerPresentation = {};
    gm.playerVisibleMapIds = new Set(['map-main', floor.id]);
    gm.placeableMeshPool = {
      _metadata: new Map([['chapel', metadata]]),
      targetingCoverBounds: () => [],
    };
    const publicRebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    projection = new MapProjectionTerrain(gm);
    publicRebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    projection.update(null, []);
    expect(ray.intersectObject(terrain, false)[0].point.y).toBeCloseTo(0);
    expect(backWall().length).toBeGreaterThan(0);
    metadata.set(missing, { source: parts[missing] });
    publicRebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    projection.update(null, []);
    expect(ray.intersectObject(terrain, false).every(({ point }) => point.y < -0.01)).toBe(true);
    expect(ray.intersectObject(terrain, true)[0].point.y).toBeCloseTo(0);
    expect(backWall()).toHaveLength(0);
  } finally {
    release?.();
    projection?.dispose();
    dispose(gm);
  }
});

test('smithy fixture and wall fallbacks remain physical and pickable until both native models load', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const input = sceneState();
  input.version = 2;
  input.creatures = [];
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldSmithy({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 8 / 15 })
  );
  input.terrain.geometry = engine.geometry.save();
  const scene = reconcileBuildingScene(input, context);
  const floor = scene.maps.find((map) => map.building?.structureId === 'native');
  const fixture = floor.terrain.geometry.volumes.find(({ id }) =>
    id.endsWith(':auto:smithy-fixture-anvil')
  );
  const gm = createCampaignBoard(library);
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(
    new three.Mesh(new three.BoxGeometry(2, 8, 2).translate(0, 4, 0), new three.MeshBasicMaterial())
  );
  let release;
  const ready = new Promise((resolve) => {
    release = resolve;
  });
  let projection;
  try {
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await changeCampaignView(gm, { mapId: floor.id });
    const saved = gm.campaignWorld.save();
    gm.modelAssetCache = {
      getModel: async () => {
        await ready;
        return model.clone(true);
      },
    };
    const rebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    const terrain = rebuilder.rebuild({ three });
    const point = {
      x: (fixture.bounds.min.x + fixture.bounds.max.x) / 10,
      z: (fixture.bounds.min.z + fixture.bounds.max.z) / 10,
      y: (fixture.bounds.max.y + 0.2) / 5,
    };
    const ray = new three.Raycaster(
      new three.Vector3(point.x, point.y, point.z),
      new three.Vector3(0, -1, 0)
    );
    terrain.updateMatrixWorld(true);
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(fixture.bounds.max.y);
    projection = new MapProjectionTerrain(gm);
    const backWall = () =>
      hits(
        projection.walls,
        [
          (floor.building.offsetX + floor.building.lengthFeet / 2) / 5,
          1,
          (floor.building.offsetZ + floor.building.widthFeet / 2) / 5,
        ],
        [0, 0, -1]
      );
    projection.update(null, []);
    expect(backWall().length).toBeGreaterThan(0);
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    rebuilder.rebuild({ three });
    terrain.updateMatrixWorld(true);
    projection.update(null, []);
    expect(ray.intersectObject(terrain, false)).toHaveLength(0);
    expect(ray.intersectObject(terrain, true)[0].point.y * 5).toBeCloseTo(fixture.bounds.max.y);
    expect(backWall()).toHaveLength(0);
    expect(gm.campaignWorld.save()).toEqual(saved);

    projection.dispose();
    const assets = playerRenderAssets(gm.campaignWorld, floor.id, {
      visibleMapIds: new Set(['map-main', floor.id]),
    });
    const publicMap = assets.maps.find(({ id }) => id === floor.id);
    const parts = publicMap.terrain.placeables.filter(({ modelKey }) =>
      [HEARTHFOLD_SMITHY_KIT.base, HEARTHFOLD_SMITHY_KIT.quench].includes(modelKey)
    );
    const metadata = new Map([[0, { source: parts[0] }]]);
    gm.campaignWorld = new PublicPlayerLocation(assets);
    gm.publicPlayerPresentation = {};
    gm.playerVisibleMapIds = new Set(['map-main', floor.id]);
    gm.placeableMeshPool = {
      _metadata: new Map([['smithy', metadata]]),
      targetingCoverBounds: () => [],
    };
    const publicRebuilder = new TerrainRebuilder({
      gameManager: gm,
      builder: new TerrainMeshBuilder({
        tileWorldSize: 1,
        elevationUnit: gm.spatial.elevationUnit,
      }),
      debounceMs: 0,
    });
    projection = new MapProjectionTerrain(gm);
    publicRebuilder.rebuild({ three });
    projection.update(null, []);
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(fixture.bounds.max.y);
    expect(backWall().length).toBeGreaterThan(0);
    metadata.set(1, { source: parts[1] });
    publicRebuilder.rebuild({ three });
    projection.update(null, []);
    expect(ray.intersectObject(terrain, false)).toHaveLength(0);
    expect(ray.intersectObject(terrain, true)[0].point.y * 5).toBeCloseTo(fixture.bounds.max.y);
    expect(backWall()).toHaveLength(0);
    metadata.delete(1);
    publicRebuilder.rebuild({ three });
    projection.update(null, []);
    expect(ray.intersectObject(terrain, false)[0].point.y * 5).toBeCloseTo(fixture.bounds.max.y);
    expect(backWall().length).toBeGreaterThan(0);
  } finally {
    release?.();
    projection?.dispose();
    dispose(gm);
  }
});

test.each([0, 1, 2, 3])(
  'an interior rotated %i quarter turns shows exterior water without changing ground or picking',
  async (quarterTurns) => {
    const gm = await fixture({ exteriorWater: true, quarterTurns });
    let projection;
    try {
      await changeCampaignView(gm, { mapId: 'inside' });
      const world = gm.campaignWorld;
      const physical = world.save();
      const relative = (point) =>
        world.toMapPosition('inside', world.toCampaignPosition('map-main', point));
      const observer = relative({ x: 1.5, y: 0, z: 3.3 });
      const target = relative({ x: 0.5, y: 0, z: 3.3 });
      projection = new MapProjectionTerrain(gm);
      projection.update({ id: 'viewer', mapId: 'inside', world: observer }, []);
      const water = projection.root.getObjectByName('MapProjectionWater:map-main');
      expect(water?.visible).toBe(true);
      expect(water.material.transparent).toBe(true);
      const ray = new three.Raycaster(
        new three.Vector3(target.x, 5, target.z),
        new three.Vector3(0, -1, 0)
      );
      const hits = [];
      water.updateWorldMatrix(true, false);
      three.Mesh.prototype.raycast.call(water, ray, hits);
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0].point.y).toBeCloseTo(0);
      expect(ray.intersectObject(water)).toEqual([]);
      expect(world.save()).toEqual(physical);
      const disposeGeometry = jest.spyOn(water.geometry, 'dispose');
      const disposeMaterial = jest.spyOn(water.material, 'dispose');
      projection.dispose();
      projection = null;
      expect(disposeGeometry).toHaveBeenCalledTimes(1);
      expect(disposeMaterial).toHaveBeenCalledTimes(1);
    } finally {
      projection?.dispose();
      dispose(gm);
    }
  }
);

test('projected water respects the player observer physical line of sight', async () => {
  const gm = await fixture({ exteriorWater: true });
  let projection;
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    gm.playerVisibleMapIds = new Set(['inside', 'map-main']);
    const observer = { id: 'viewer', mapId: 'inside', world: { x: 1, y: 0, z: 4.6 } };
    const from = gm.campaignWorld.toCampaignPosition('inside', observer.world);
    const target = (z) => gm.campaignWorld.toCampaignPosition('inside', { x: -1, y: 0, z });
    const sight = { mapId: 'inside' };
    expect(gm.campaignWorld.hasSurfaceLineOfSight(from, target(4.6), sight)).toBe(true);
    expect(gm.campaignWorld.hasSurfaceLineOfSight(from, target(7), sight)).toBe(false);
    projection = new MapProjectionTerrain(gm);
    projection.update(observer, []);
    const water = projection.root.getObjectByName('MapProjectionWater:map-main');
    const covered = (z) => {
      water.updateWorldMatrix(true, false);
      const ray = new three.Raycaster(new three.Vector3(-1, 5, z), new three.Vector3(0, -1, 0));
      const result = [];
      three.Mesh.prototype.raycast.call(water, ray, result);
      return result.length > 0;
    };
    expect(covered(4.6)).toBe(true);
    expect(covered(7)).toBe(false);
  } finally {
    projection?.dispose();
    dispose(gm);
  }
});

test('changing exterior terrain replaces and disposes its projected water', async () => {
  const gm = await fixture({ exteriorWater: true });
  let projection;
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    const observer = { id: 'viewer', mapId: 'inside', world: { x: 1, y: 0, z: 4.6 } };
    projection = new MapProjectionTerrain(gm);
    projection.update(observer, []);
    const previous = projection.root.getObjectByName('MapProjectionWater:map-main');
    const disposedGeometry = jest.spyOn(previous.geometry, 'dispose');
    const disposedMaterial = jest.spyOn(previous.material, 'dispose');
    const scene = gm.campaignWorld.save();
    scene.maps.find((map) => map.id === 'map-main').terrain.heights[3][0] = 0;
    gm.campaignWorld.acceptCheckpoint(scene);
    projection.update(observer, []);
    const current = projection.root.getObjectByName('MapProjectionWater:map-main');
    expect(current).not.toBe(previous);
    expect(disposedGeometry).toHaveBeenCalledTimes(1);
    expect(disposedMaterial).toHaveBeenCalledTimes(1);
    const ray = new three.Raycaster(new three.Vector3(-1, 5, 4.6), new three.Vector3(0, -1, 0));
    const hits = [];
    current.updateWorldMatrix(true, false);
    three.Mesh.prototype.raycast.call(current, ray, hits);
    expect(hits).toHaveLength(0);
  } finally {
    projection?.dispose();
    dispose(gm);
  }
});

test('an interior view shows physical walls, window and door openings without its ceiling or duplicated structures', async () => {
  const gm = await fixture();
  const physical = gm.campaignWorld.getMap('map-main').terrain.geometry;
  const actor = gm.placedTokens[0];
  const position = { ...actor.world };
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    expect(walls).toBeDefined();
    expect(walls.visible).toBe(true);
    expect(hits(walls, [1, 1.6, 0.6], [-1, 0, 0]).length).toBeGreaterThan(0);
    expect(hits(walls, [1, 1.6, 2], [-1, 0, 0])).toEqual([]);
    expect(hits(walls, [1, 0.4, 4.6], [-1, 0, 0])).toEqual([]);
    expect(hits(walls, [1, 3.2, 4.6], [-1, 0, 0]).length).toBeGreaterThan(0);
    expect(hits(walls, [3, 8, 3], [0, -1, 0])).toEqual([]);
    expect(
      gm.campaignWorld.hasLineOfSight({ x: 12.5, y: 0, z: 12.5 }, { x: 12.5, y: 12, z: 12.5 })
    ).toBe(false);
    expect(gm.campaignWorld.getMap('map-main').terrain.geometry).toEqual(physical);
    expect(gm.terrainEngine.geometry.hasVolumes).toBe(false);
    expect(gm.placedTokens).toEqual([actor]);
    expect(actor.world).toEqual(position);
    expect(gm.campaignView.focusTokenId).toBeNull();
  } finally {
    dispose(gm);
  }
});

test('interior-owned geometry also renders without its ceiling while keeping its real floor and physics', async () => {
  const gm = await fixture({ interiorOwnsShell: true });
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    const physical = gm.terrainEngine.geometry.save();
    const mesh = terrainMesh(gm);
    const downward = hits(mesh, [3, 8, 3], [0, -1, 0]);
    expect(downward.length).toBeGreaterThan(0);
    expect(downward[0].point.y).toBeCloseTo(0);
    expect(hits(mesh, [1, 1.6, 0.6], [-1, 0, 0]).length).toBeGreaterThan(0);
    expect(hits(mesh, [1, 1.6, 2], [-1, 0, 0])).toEqual([]);
    expect(gm.terrainEngine.geometry.save()).toEqual(physical);
    expect(gm.terrainEngine.geometry.getSolidSpansAt(7.5, 7.5).at(-1).top).toBe(10);
  } finally {
    dispose(gm);
  }
});

test('a floor view only displays its own story and does not inherit lower-floor openings', async () => {
  const gm = await fixture({ stories: 2 });
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    let bounds = new three.Box3().setFromObject(walls);
    expect(bounds.min.y).toBeCloseTo(0);
    expect(bounds.max.y).toBeCloseTo(3.8);
    expect(hits(walls, [1, 1.6, 2], [-1, 0, 0])).toEqual([]);
    await changeCampaignView(gm, { mapId: 'upstairs' });
    bounds = new three.Box3().setFromObject(walls);
    expect(bounds.min.y).toBeCloseTo(0);
    expect(bounds.max.y).toBeCloseTo(3.8);
    expect(hits(walls, [1, 1.6, 2], [-1, 0, 0]).length).toBeGreaterThan(0);
    expect(hits(walls, [3, 8, 3], [0, -1, 0])).toEqual([]);
  } finally {
    dispose(gm);
  }
});

test('a higher floor that only touches the map boundary does not truncate this room walls', async () => {
  const gm = await fixture({ stories: 2 });
  const scene = gm.campaignWorld.save();
  scene.maps.find((map) => map.id === 'upstairs').originFeet.x = 30;
  gm.campaignWorld.acceptCheckpoint(scene);
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    expect(new three.Box3().setFromObject(walls).max.y).toBeCloseTo(7.8);
  } finally {
    dispose(gm);
  }
});

test('interior walls and openings follow the viewed map rotation and render scale', async () => {
  const gm = await fixture({ quarterTurns: 1 });
  try {
    await changeCampaignView(gm, { mapId: 'inside' });
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    expect(hits(walls, [0.6, 1.6, 9], [0, 0, 1]).length).toBeGreaterThan(0);
    expect(hits(walls, [2, 1.6, 9], [0, 0, 1])).toEqual([]);
    expect(hits(walls, [4.6, 0.4, 9], [0, 0, 1])).toEqual([]);
    expect(hits(walls, [4.6, 3.2, 9], [0, 0, 1]).length).toBeGreaterThan(0);
    expect(hits(walls, [3, 8, 7], [0, -1, 0])).toEqual([]);
  } finally {
    dispose(gm);
  }
});

test('returning to the exterior hides the interior overlay and retains the exterior roof', async () => {
  const gm = await fixture();
  try {
    expect(hits(terrainMesh(gm), [2.5, 8, 2.5], [0, -1, 0])[0].point.y).toBeCloseTo(2);
    await changeCampaignView(gm, { mapId: 'inside' });
    terrainMesh(gm);
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    expect(walls.visible).toBe(true);
    await changeCampaignView(gm, { mapId: 'map-main' });
    expect(walls.visible).toBe(false);
    expect(hits(terrainMesh(gm), [2.5, 8, 2.5], [0, -1, 0])[0].point.y).toBeCloseTo(2);
  } finally {
    dispose(gm);
  }
});

test('reopening an empty unfocused interior restores its walls without adding scene geometry or actors', async () => {
  const gm = await fixture();
  try {
    gm.tokenManager.removeToken(gm.placedTokens[0]);
    const scene = await captureCampaignScene(gm, gm.characterServices.library);
    scene.view.mapId = 'inside';
    await restoreCampaignScene(
      gm,
      scene,
      gm.characterServices.library,
      gm.characterServices.combat
    );
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    expect(walls.visible).toBe(true);
    expect(gm.placedTokens).toEqual([]);
    expect(gm.campaignView.focusTokenId).toBeNull();
    const meshCount = walls.children.length;
    await gm.token3DAdapter.syncMapProjections();
    await gm.token3DAdapter.syncMapProjections();
    expect(walls.children).toHaveLength(meshCount);
    expect((await captureCampaignScene(gm, gm.characterServices.library)).maps).toEqual(scene.maps);
  } finally {
    dispose(gm);
  }
});
