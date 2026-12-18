import * as three from 'three';
import CampaignWorld from '../../../../src/campaigns/CampaignWorld.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { Token3DAdapter } from '../../../../src/scene/Token3DAdapter.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import { PickingService } from '../../../../src/scene/picking/PickingService.js';
import { sceneState } from '../../../helpers/sceneState.js';
import { createDomeVolumes } from '../../../../src/terrain/StructureShapes.js';
import { reconcileBuildingScene } from '../../../../src/campaigns/BuildingAssembly.js';
import { playerRenderAssets } from '../../../../src/campaigns/PlayerPresentation.js';
import PublicPlayerLocation from '../../../../src/campaigns/PublicPlayerLocation.js';
import { getBuildingFloorAppearance } from '../../../../src/scene/terrain/TerrainMaterialFactory.js';
import {
  CONSTRUCTION_MATERIALS,
  getConstructionAppearance,
} from '../../../../src/config/biome/ConstructionPalettes.js';
import MapProjectionTerrain from '../../../../src/scene/token-adapter/MapProjectionTerrain.js';

test('projected building floors retain the owning building floor color and construction pattern', () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure({
    id: 'keep',
    kind: 'building',
    xFeet: 60,
    zFeet: 60,
    lengthFeet: 30,
    widthFeet: 25,
    heightFeet: 10,
    building: { roof: 'flat' },
    appearance: getConstructionAppearance('city', 2),
  });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  scene.creatures = [];
  const world = CampaignWorld.fromScene(
    reconcileBuildingScene(scene, { ruleset: '2014', library }),
    { ruleset: '2014', library }
  );
  const floor = world.listMaps().find(({ id }) => id !== 'map-main');
  const gm = {
    campaignWorld: world,
    campaignMapId: 'map-main',
    terrainEngine: engine,
    spatial: { tileWorldSize: 1 },
    threeSceneManager: { three, scene: new three.Scene() },
  };
  const projection = new MapProjectionTerrain(gm);
  try {
    const appearance = getBuildingFloorAppearance(world, floor.id);
    const full = projection._source(floor.id).full;
    expect([...new Set(full.getAttribute('constructionMaterial').array)]).toEqual([
      CONSTRUCTION_MATERIALS[appearance.floorMaterial],
    ]);
    const expected = new three.Color(appearance.floorColor);
    const colors = full.getAttribute('color');
    expect(colors.getX(0)).toBeCloseTo(expected.r);
    expect(colors.getY(0)).toBeCloseTo(expected.g);
    expect(colors.getZ(0)).toBeCloseTo(expected.b);
  } finally {
    projection.dispose();
  }
});

function fixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const scene = sceneState();
  scene.terrain.heights = scene.terrain.heights.map((row) => row.map(() => 0));
  const context = { ruleset: '2014', library };
  let world = CampaignWorld.fromScene(scene, context);
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
    terrainThicknessFeet: 0.5,
  });
  geometry.addSolid({
    id: 'front-wall',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 10, z: 25 } },
  });
  geometry.carve({
    id: 'window',
    bounds: { min: { x: 0, y: 2, z: 5 }, max: { x: 1, y: 6, z: 10 } },
  });
  world.addMap({
    id: 'inside',
    name: 'Interior',
    originFeet: { x: 10, y: 0, z: 0 },
    quarterTurns: 0,
    base: 'floor',
    grid: { ...scene.grid, tileWorldSize: 2 },
    terrain: { ...scene.terrain, geometry: geometry.save() },
  });
  const saved = world.save();
  saved.view.focusTokenId = 'token-1';
  for (const [number, gridY] of [
    [2, 1],
    [3, 4],
  ]) {
    saved.creatures.push({
      ...saved.creatures[0],
      id: `token-${number}`,
      instanceNumber: number,
      name: number === 2 ? 'Window target' : 'Wall target',
      mapId: 'inside',
      gridY,
      pose: { kind: 'ground', world: { x: 3, y: 0, z: gridY * 2 + 1 } },
    });
  }
  saved.tokenCounters.nextId = 3;
  saved.tokenCounters.types[0][1] = 3;
  world = CampaignWorld.fromScene(saved, context);
  const tokens = saved.creatures.map((creature) => ({
    ...creature,
    world: { ...creature.pose.world },
  }));
  const frames = new Set();
  const gm = {
    cols: 5,
    rows: 5,
    placedTokens: tokens,
    campaignWorld: world,
    campaignMapId: 'map-main',
    campaignView: world.createView({ focusTokenId: 'token-1' }),
    characterServices: { library },
    terrainEngine: new TerrainEngine(5, 5),
    __threeTestDouble: three,
    is3DModeActive: () => true,
    threeSceneManager: {
      scene: new three.Scene(),
      three,
      addAnimationCallback: (callback) => frames.add(callback),
      removeAnimationCallback: (callback) => frames.delete(callback),
    },
    spatial: {
      tileWorldSize: 1,
      elevationUnit: 0.3,
      gridToWorld: (x, z, height = 0) => ({ x, y: height * 0.3, z }),
      worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
    },
  };
  gm.getTerrainHeight = (x, y) => gm.terrainEngine.getHeightAt(x, y);
  gm.token3DAdapter = new Token3DAdapter(gm);
  gm.advanceFrame = () => {
    for (const callback of frames) callback();
  };
  return {
    gm,
    adapter: gm.token3DAdapter,
    observer: tokens[0],
    window: tokens[1],
    wall: tokens[2],
  };
}

function outsideFixture(mapChanges = {}) {
  const board = fixture();
  const saved = board.gm.campaignWorld.save();
  Object.assign(
    saved.maps.find((map) => map.id === 'inside'),
    {
      originFeet: { x: 20, y: 0, z: 0 },
      ...mapChanges,
    }
  );
  board.gm.campaignWorld.acceptCheckpoint(saved);
  return board;
}

test('a remote underwater creature retains the visible water surface in its projected context', () => {
  const { gm, observer } = outsideFixture();
  const saved = gm.campaignWorld.save();
  const map = saved.maps.find((entry) => entry.id === 'inside');
  map.base = 'ground';
  map.terrain.biome = 'riverLake';
  map.terrain.heights = map.terrain.heights.map((row) => row.map(() => -2));
  map.terrain.geometry = { version: 1, volumes: [] };
  for (const creature of saved.creatures.filter((entry) => entry.mapId === 'inside'))
    creature.pose.world.y = -0.6;
  gm.campaignWorld.acceptCheckpoint(saved);
  const projection = new MapProjectionTerrain(gm);
  try {
    projection.update(observer, [
      { id: 'underwater', mapId: 'inside', world: { x: 3, y: -0.6, z: 3 } },
    ]);
    const water = projection.root.getObjectByName('MapProjectionWater:inside');
    expect(water?.visible).toBe(true);
    expect(water.geometry.getAttribute('position').count).toBeGreaterThan(0);
  } finally {
    projection.dispose();
    for (const token of [...gm.placedTokens]) gm.token3DAdapter.onTokenRemoved(token);
    gm.token3DAdapter.disposeMovementRange();
  }
});

test('projected floors share one exterior cut and only retain authorized geometry', () => {
  const { gm, adapter } = fixture();
  const world = gm.campaignWorld;
  const inside = world.getMap('inside');
  world.addMap({
    ...inside,
    id: 'annex',
    name: 'Annex',
    originFeet: { x: 0, y: 15, z: 0 },
    terrain: { ...inside.terrain, geometry: { version: 1, volumes: [] } },
  });
  const projection = new MapProjectionTerrain(gm);
  const cells = gm.terrainEngine.geometry.getSolidCells();
  const transform = jest.spyOn(world, 'toCampaignSolid');
  try {
    projection._updatePhysicalFloors();
    expect([...projection.floorMeshes.keys()]).toEqual(['inside', 'annex']);
    expect(cells.length).toBeGreaterThan(0);
    expect(transform).toHaveBeenCalledTimes(cells.length);
    const first = projection.floorBatch;

    const gates = new three.Group();
    gates.name = 'ConstructionAssets';
    gates.userData.replacements = [{ structureId: 'gate' }];
    gm.threeSceneManager.scene.add(gates);
    projection._updatePhysicalFloors();
    expect(projection.floorBatch.uuid).toBe(first.uuid);

    gm.playerVisibleMapIds = new Set(['map-main', 'annex']);
    projection._updatePhysicalFloors();
    expect([...projection.floorMeshes.keys()]).toEqual(['annex']);
    gm.playerVisibleMapIds.delete('annex');
    projection._updatePhysicalFloors();
    expect(projection.floorBatch).toBeNull();
    expect(projection.floors.visible).toBe(false);
  } finally {
    transform.mockRestore();
    projection.dispose();
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('idle floor projection frames reuse meshes without copying map boards', async () => {
  const { gm, adapter } = fixture();
  try {
    await adapter.syncMapProjections();
    const terrain = adapter._mapProjectionTerrain;
    terrain.update(null, []);
    const meshes = [...terrain.floorMeshes.values()].map((mesh) => mesh.geometry);
    expect(meshes.length).toBeGreaterThan(0);
    const list = jest.spyOn(gm.campaignWorld, 'listMaps'),
      get = jest.spyOn(gm.campaignWorld, 'getMap');
    for (let frame = 0; frame < 100; frame++) terrain.update(null, []);
    expect(list).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect([...terrain.floorMeshes.values()].map((mesh) => mesh.geometry)).toEqual(meshes);
    list.mockRestore();
    get.mockRestore();
  } finally {
    for (const token of gm.placedTokens) adapter.onTokenRemoved(token);
    adapter.disposeMapProjectionTerrain();
    adapter.disposeMovementRange();
  }
});

test('a same-map door renders for the DM even without connected floor maps', async () => {
  const { gm, adapter, observer } = fixture();
  const originalTokens = [...gm.placedTokens];
  try {
    const scene = sceneState();
    scene.terrain.heights = scene.terrain.heights.map((row) => row.map(() => 0));
    const geometry = new TerrainGeometry({
      widthFeet: 25,
      depthFeet: 25,
      getTerrainHeightFeet: () => 0,
    });
    geometry.addSolid({
      id: 'wall',
      bounds: { min: { x: 5, y: 0, z: 5 }, max: { x: 6, y: 10, z: 20 } },
    });
    geometry.carve({
      id: 'opening',
      bounds: { min: { x: 4.5, y: 0, z: 10 }, max: { x: 6.5, y: 8, z: 15 } },
    });
    scene.version = 2;
    scene.terrain.geometry = geometry.save();
    const world = CampaignWorld.fromScene(scene, {
      ruleset: '2014',
      library: gm.characterServices.library,
    });
    world.addConnection({
      id: 'local-door',
      name: 'Guest room',
      kind: 'door',
      open: false,
      feature: { mapId: 'map-main', volumeIds: ['opening'] },
      ends: [
        { mapId: 'map-main', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
        { mapId: 'map-main', positionFeet: { x: 7.5, y: 0, z: 12.5 } },
      ],
      pathFeet: [],
    });
    gm.campaignWorld = world;
    gm.campaignMapId = 'map-main';
    gm.campaignView = world.createView({ focusTokenId: observer.id });
    gm.placedTokens = [observer];
    gm.terrainEngine.geometry.load(geometry.save());
    await adapter.syncMapProjections();
    const closed = gm.threeSceneManager.scene.getObjectByName('MapDoors:local-door');
    expect(closed?.visible).toBe(true);
    const closedBounds = new three.Box3().setFromObject(closed);
    world.setDoorState('local-door', { open: true });
    await adapter.syncMapProjections();
    const opened = gm.threeSceneManager.scene.getObjectByName('MapDoors:local-door');
    expect(opened?.visible).toBe(true);
    expect(new three.Box3().setFromObject(opened).equals(closedBounds)).toBe(false);
  } finally {
    for (const token of originalTokens) adapter.onTokenRemoved(token);
    adapter.disposeMapProjectionTerrain();
    adapter.disposeMovementRange();
  }
});

test('a player transition hides stale tokens from an area no longer authorized in the snapshot', async () => {
  const { gm, adapter, window } = fixture();
  const originalWorld = gm.campaignWorld;
  const assets = playerRenderAssets(originalWorld, 'map-main', {
    visibleMapIds: new Set(['map-main']),
  });
  gm.campaignWorld = new PublicPlayerLocation(assets);
  gm.publicPlayerPresentation = { hasActor: (id) => id === window.id };
  gm.playerVisibleMapIds = new Set(['map-main']);
  window.__threeMesh = new three.Group();
  gm.threeSceneManager.scene.add(window.__threeMesh);
  try {
    await expect(adapter.syncMapProjections()).resolves.not.toThrow();
    expect(adapter.isTokenProjectionVisible(window)).toBe(false);
    expect(window.__threeMesh.visible).toBe(false);
    gm.campaignWorld = new PublicPlayerLocation(
      playerRenderAssets(originalWorld, 'map-main', {
        visibleMapIds: new Set(['map-main', 'inside']),
      })
    );
    gm.playerVisibleMapIds.add('inside');
    await adapter.syncMapProjections();
    expect(adapter.isTokenProjectionVisible(window)).toBe(true);
    expect(window.__threeMesh.visible).toBe(true);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMapProjectionTerrain();
    adapter.disposeMovementRange();
  }
});

test('stationary token frames skip repeated projection reconciliation and line of sight', async () => {
  const { gm, adapter } = fixture();
  try {
    await adapter.syncMapProjections();
    adapter.attach();
    await adapter.syncMapProjections();
    const lineOfSight = jest.spyOn(gm.campaignWorld, 'hasLineOfSight');
    for (let frame = 0; frame < 30; frame++) gm.advanceFrame();
    await Promise.resolve();
    expect(lineOfSight).not.toHaveBeenCalled();
  } finally {
    gm.threeSceneManager.removeAnimationCallback(adapter._frameCallback);
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMapProjectionTerrain();
    adapter.disposeMovementRange();
  }
});

test('foreign curved support context keeps valid triangles and the actual curved outline', async () => {
  const { gm, adapter, window } = outsideFixture();
  const saved = gm.campaignWorld.save();
  const map = saved.maps.find((entry) => entry.id === 'inside');
  const geometry = gm.campaignWorld.getMapGeometry('inside');
  geometry.addSolid({
    id: 'round-platform',
    layerId: 'upper',
    bounds: { min: { x: 4, y: 0, z: 2.5 }, max: { x: 15, y: 2, z: 12.5 } },
    shape: { kind: 'cylinder', axis: 'y' },
  });
  map.terrain.geometry = geometry.save();
  saved.creatures.find((entry) => entry.id === window.id).pose.world.y = 0.8;
  window.world.y = 0.8;
  gm.campaignWorld.acceptCheckpoint(saved);
  try {
    await adapter.syncMapProjections();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const visual = adapter.getTokenVisual(window);
    expect(visual).not.toBeNull();
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    const ray = new three.Raycaster(
      new three.Vector3(visual.position.x, 3, visual.position.z),
      new three.Vector3(0, -1, 0)
    );
    expect(ray.intersectObject(context, true)[0]?.point.y).toBeCloseTo(0.4);
    let oblique = false;
    context.traverse((object) => {
      if (!object.geometry) return;
      const positions = object.geometry.getAttribute('position');
      expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);
      expect(positions.count % 3).toBe(0);
      const normals = object.geometry.getAttribute('normal');
      for (let i = 0; i < normals.count; i++)
        if (Math.abs(normals.getX(i)) > 0.1 && Math.abs(normals.getZ(i)) > 0.1) oblique = true;
    });
    expect(oblique).toBe(true);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('a connected interior clips curved roofs visually without replacing the physical shell', async () => {
  const { gm, adapter, observer, window, wall } = fixture();
  const saved = gm.campaignWorld.save();
  const outside = saved.maps.find((entry) => entry.id === 'map-main');
  const inside = saved.maps.find((entry) => entry.id === 'inside');
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  for (const volume of createDomeVolumes({
    id: 'dome',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 25, y: 10, z: 25 } },
  })) {
    if (volume.operation === 'add') geometry.addSolid(volume);
    else geometry.carve(volume);
  }
  outside.terrain.geometry = geometry.save();
  inside.originFeet = { x: 0, y: 0, z: 0 };
  delete inside.terrain.geometry;
  saved.creatures = saved.creatures.filter((entry) => entry.id !== wall.id);
  gm.placedTokens = [observer, window];
  gm.campaignWorld.acceptCheckpoint(saved);
  gm.campaignMapId = 'inside';
  gm.campaignView = gm.campaignWorld.createView({ mapId: 'inside', focusTokenId: window.id });
  gm.spatial.tileWorldSize = 2;
  gm.terrainEngine.configureGeometryBase(0.5);
  try {
    await adapter.syncMapProjections();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const walls = gm.threeSceneManager.scene.getObjectByName('MapInteriorWalls');
    expect(walls.visible).toBe(true);
    const ray = new three.Raycaster(new three.Vector3(5, 20, 5), new three.Vector3(0, -1, 0));
    expect(ray.intersectObject(walls, true)).toHaveLength(0);
    ray.set(new three.Vector3(5, 1.2, 5), new three.Vector3(1, 0, 0));
    expect(ray.intersectObject(walls, true).length).toBeGreaterThan(0);
    expect(
      gm.campaignWorld.getMapGeometry('map-main').findSupport(12.5, 12.5, { belowFeet: 20 })
        ?.heightFeet
    ).toBe(10);
    expect(
      gm.campaignWorld.hasLineOfSight({ x: 12.5, y: 0, z: 12.5 }, { x: 24.5, y: 0, z: 12.5 })
    ).toBe(false);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('a castle visit hides and then restores the same floor batch unless the ground changes', () => {
  const { gm, adapter } = fixture();
  const saved = gm.campaignWorld.save();
  const room = saved.maps.find(({ id }) => id === 'inside');
  room.castleRoom = true;
  gm.campaignWorld.acceptCheckpoint(saved);
  const projection = new MapProjectionTerrain(gm);
  const exterior = gm.terrainEngine.save();
  const outside = () => {
    gm.campaignMapId = 'map-main';
    gm.terrainEngine.configureGeometryBase(null);
    gm.terrainEngine.load(exterior);
    gm.terrainEngine.geometry.shareSolidCells(gm.campaignWorld.getMapGeometry(gm.campaignMapId));
    projection.update(null, []);
  };
  try {
    outside();
    const original = projection.floorBatch.uuid;
    projection.clear();
    gm.campaignMapId = room.id;
    gm.terrainEngine.configureGeometryBase(0.5);
    gm.terrainEngine.load({ heights: room.terrain.heights, geometry: room.terrain.geometry });
    projection.update(null, []);
    expect(projection.floors.visible).toBe(false);
    projection.clear();
    outside();
    expect(projection.floors.visible).toBe(true);
    expect(projection.floorBatch.uuid).toBe(original);
    gm.terrainEngine.setHeightAt(2, 2, 3);
    projection.update(null, []);
    expect(projection.floorBatch.uuid).not.toBe(original);
  } finally {
    projection.dispose();
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('an active castle room stays visible under another room without removing its physical floor', () => {
  const { gm, adapter } = fixture();
  const saved = gm.campaignWorld.save();
  const room = saved.maps.find(({ id }) => id === 'inside');
  room.castleRoom = true;
  const floor = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    terrainThicknessFeet: 0.5,
    getTerrainHeightFeet: () => 0,
  });
  floor.addSolid({
    id: 'masonry-floor',
    bounds: { min: { x: 0, y: -0.6, z: 0 }, max: { x: 25, y: 0, z: 25 } },
  });
  saved.maps.push({
    ...room,
    id: 'upper-room',
    name: 'Upper room',
    originFeet: { ...room.originFeet, y: 8 },
    terrain: { ...room.terrain, geometry: floor.save() },
  });
  gm.campaignWorld.acceptCheckpoint(saved);
  gm.campaignMapId = room.id;
  gm.spatial.tileWorldSize = room.grid.tileWorldSize;
  gm.terrainEngine.configureGeometryBase(0.5);
  const projection = new MapProjectionTerrain(gm);
  try {
    projection.update(null, []);
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const layers = [projection.root, projection.walls, projection.floors].filter(
      ({ visible }) => visible
    );
    const ray = new three.Raycaster(new three.Vector3(5, 20, 5), new three.Vector3(0, -1, 0));
    expect(ray.intersectObjects(layers, true)).toHaveLength(0);
    const upstairs = gm.campaignWorld.findSupportBelow(
      { x: 22.5, y: 12, z: 12.5 },
      {
        mapId: room.id,
      }
    );
    expect(upstairs?.mapId).toBe('upper-room');
    expect(upstairs.positionFeet.y).toBe(8);
  } finally {
    projection.dispose();
    adapter.disposeMovementRange();
  }
});

test('a visible interior creature gets one translated visual and a wall-hidden creature stays hidden', async () => {
  const { gm, adapter, window, wall } = fixture();
  try {
    const position = { ...window.world };
    await adapter.syncMapProjections();
    const visual = adapter.getTokenVisual(window);
    expect(visual).not.toBeNull();
    expect(visual.position.toArray()).toEqual([3.5, 0, 1.5]);
    expect(adapter.getTokenVisual(wall)).toBeNull();
    expect(gm.placedTokens).toHaveLength(3);
    expect(window.world).toEqual(position);
    expect(window.mapId).toBe('inside');
    expect(gm.campaignView.focusTokenId).toBe('token-1');
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('a visible off-board projection renders its real supporting terrain without adding gameplay terrain', async () => {
  const { gm, adapter, window } = outsideFixture();
  const heightMap = () =>
    Array.from({ length: gm.rows }, (_, z) =>
      Array.from({ length: gm.cols }, (_, x) => gm.terrainEngine.getHeightAt(x, z))
    );
  const heights = heightMap();
  try {
    await adapter.syncMapProjections();
    const visual = adapter.getTokenVisual(window);
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    expect(context).toBeDefined();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const ray = new three.Raycaster(
      new three.Vector3(visual.position.x, 2, visual.position.z),
      new three.Vector3(0, -1, 0)
    );
    const hits = ray.intersectObject(context, true);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].point.y).toBeCloseTo(0);
    expect(window.world).toEqual({ x: 3, y: 0, z: 3 });
    expect(heightMap()).toEqual(heights);
    expect(gm.cols).toBe(5);
    expect(gm.placedTokens).toHaveLength(3);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('support context follows map rotation, scale and real floor elevation', async () => {
  const { gm, adapter, window } = outsideFixture({
    originFeet: { x: 40.7, y: 2, z: 0.6 },
    quarterTurns: 1,
  });
  try {
    await adapter.syncMapProjections();
    const visual = adapter.getTokenVisual(window);
    expect(visual.position.x).toBeCloseTo(6.64);
    expect(visual.position.y).toBeCloseTo(0.4);
    expect(visual.position.z).toBeCloseTo(1.62);
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    const ray = new three.Raycaster(
      new three.Vector3(visual.position.x, 3, visual.position.z),
      new three.Vector3(0, -1, 0)
    );
    expect(ray.intersectObject(context, true)[0].point.y).toBeCloseTo(0.4);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('context joins a fractional map boundary without duplicating the active ground', async () => {
  const { gm, adapter, window } = outsideFixture({
    originFeet: { x: 21.2, y: 0, z: 0 },
  });
  try {
    await adapter.syncMapProjections();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    const visual = adapter.getTokenVisual(window);
    const ray = new three.Raycaster(
      new three.Vector3(visual.position.x, 2, visual.position.z),
      new three.Vector3(0, -1, 0)
    );
    expect(ray.intersectObject(context, true)[0].point.y).toBeCloseTo(0);
    ray.ray.origin.x = 4.9;
    expect(ray.intersectObject(context, true)).toEqual([]);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('visible supporting terrain continues from the viewed grid toward a distant projection', async () => {
  const { gm, adapter, window } = outsideFixture();
  window.world.x = 9;
  window.gridX = 4;
  try {
    await adapter.syncMapProjections();
    expect(adapter.getTokenVisual(window)).not.toBeNull();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    const ray = new three.Raycaster(new three.Vector3(5.5, 2, 1.5), new three.Vector3(0, -1, 0));
    expect(ray.intersectObject(context, true).some((hit) => Math.abs(hit.point.y) < 1e-6)).toBe(
      true
    );
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('a creature visible at a window edge retains its actual support even when the tile center is hidden', async () => {
  const { gm, adapter, window } = outsideFixture({
    originFeet: { x: 40, y: 0, z: 0 },
  });
  window.world.x = 0.44;
  window.world.z = 4.002;
  window.gridX = 0;
  window.gridY = 2;
  try {
    await adapter.syncMapProjections();
    const visual = adapter.getTokenVisual(window);
    expect(visual).not.toBeNull();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    const ray = new three.Raycaster(
      new three.Vector3(visual.position.x, 2, visual.position.z),
      new three.Vector3(0, -1, 0)
    );
    expect(ray.intersectObject(context, true).some((hit) => Math.abs(hit.point.y) < 1e-6)).toBe(
      true
    );
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('supporting context disappears with lost character sight, invisibility or no focus and is disposed with its creature', async () => {
  const { gm, adapter, observer, window } = outsideFixture();
  try {
    await adapter.syncMapProjections();
    const context = gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain');
    expect(context.visible).toBe(true);
    observer.conditions = ['blinded'];
    await adapter.syncMapProjections();
    expect(context.visible).toBe(false);
    observer.conditions = [];
    window.conditions = ['invisible'];
    await adapter.syncMapProjections();
    expect(context.visible).toBe(false);
    window.conditions = [];
    await adapter.syncMapProjections();
    expect(context.visible).toBe(true);
    window.world.z = 9;
    await adapter.syncMapProjections();
    expect(context.visible).toBe(false);
    window.world.z = 3;
    await adapter.syncMapProjections();
    expect(context.visible).toBe(true);
    gm.campaignView.focus(null);
    await adapter.syncMapProjections();
    expect(context.visible).toBe(false);
    adapter.onTokenRemoved(window);
    expect(context.parent).toBeNull();
    expect(gm.threeSceneManager.scene.getObjectByName('MapProjectionTerrain')).toBeUndefined();
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('the normal frame loop mirrors live movement and hides an occluded projection without replacing its model', async () => {
  const { gm, adapter, window } = fixture();
  try {
    adapter.attach();
    gm.advanceFrame();
    await Promise.resolve();
    const visual = adapter.getTokenVisual(window);
    expect(visual).not.toBeNull();
    window.world.x = 4;
    gm.advanceFrame();
    await Promise.resolve();
    expect(visual.position.toArray()).toEqual([4, 0, 1.5]);
    window.world.z = 9;
    gm.advanceFrame();
    await Promise.resolve();
    expect(adapter.getTokenVisual(window)).toBeNull();
    expect(visual.visible).toBe(false);
    window.world.z = 3;
    gm.advanceFrame();
    await Promise.resolve();
    expect(adapter.getTokenVisual(window)).toBe(visual);
    expect(visual.visible).toBe(true);
    expect(gm.placedTokens).toHaveLength(3);
    expect(gm.campaignView.focusTokenId).toBe('token-1');
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('projection visibility follows the observing character rather than the camera or an unfocused DM view', async () => {
  const { gm, adapter, observer, window } = fixture();
  try {
    await adapter.syncMapProjections();
    expect(adapter.getTokenVisual(window)).not.toBeNull();
    observer.conditions = ['blinded'];
    await adapter.syncMapProjections();
    expect(adapter.getTokenVisual(window)).toBeNull();
    observer.conditions = [];
    window.conditions = ['invisible'];
    await adapter.syncMapProjections();
    expect(adapter.getTokenVisual(window)).toBeNull();
    window.conditions = [];
    gm.campaignView.focus(null);
    await adapter.syncMapProjections();
    expect(adapter.getTokenVisual(window)).toBeNull();
    gm.campaignView.focus(observer.id);
    await adapter.syncMapProjections();
    expect(adapter.getTokenVisual(window)).not.toBeNull();
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('picking a projection resolves to the original creature without changing viewing focus', async () => {
  const { gm, adapter, window } = fixture();
  try {
    await adapter.syncMapProjections();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const ray = new three.Raycaster(new three.Vector3(3.5, 0, 10), new three.Vector3(0, 0, -1));
    expect(adapter.pickTokenByRay(ray)?.token).toBe(window);
    expect(gm.campaignMapId).toBe('map-main');
    expect(gm.campaignView.focusTokenId).toBe('token-1');
    window.conditions = ['invisible'];
    await adapter.syncMapProjections();
    expect(adapter.pickTokenByRay(ray)).toBeNull();
    expect(gm.placedTokens).toHaveLength(3);
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});

test('a projected creature outside the viewed board never reports its foreign local cell as an exterior cell', async () => {
  const { gm, adapter, window } = fixture();
  const saved = gm.campaignWorld.save();
  saved.maps.find((map) => map.id === 'inside').originFeet.x = 20;
  gm.campaignWorld.acceptCheckpoint(saved);
  const camera = new three.OrthographicCamera(0, 10, 5, -5, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 800;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 800 });
  gm.threeSceneManager.camera = camera;
  gm.threeSceneManager.canvas = canvas;
  try {
    await adapter.syncMapProjections();
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const picker = new PickingService({ gameManager: gm });
    // At ground level the foreground slab occludes the model.
    expect(picker.pickGroundSync(440, 400)).toBeNull();
    camera.position.y = 0.2;
    camera.updateMatrixWorld(true);
    const pick = picker.pickGroundSync(440, 400);
    expect(pick.token).toBe(window);
    expect(pick.grid).toBeNull();
    expect(window.gridX).toBe(1);
    expect(window.mapId).toBe('inside');
  } finally {
    for (const token of [...gm.placedTokens]) adapter.onTokenRemoved(token);
    adapter.disposeMovementRange();
  }
});
