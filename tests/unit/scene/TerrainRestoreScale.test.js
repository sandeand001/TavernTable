import GameManager from '../../../src/core/GameManager.js';
import { applyMapTerrain } from '../../../src/campaigns/SceneWorld.js';
import { TerrainEngineSceneAdapter } from '../../../src/scene/terrain/TerrainEngineSceneAdapter.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { TerrainHeightUtils } from '../../../src/utils/terrain/TerrainHeightUtils.js';
import { sceneState } from '../../helpers/sceneState.js';

test('an attached scene rebuilds ordinary ground once per restore, including deferred height sync', async () => {
  const { grid, terrain } = sceneState();
  const previous = [
    window.selectedBiome,
    window.richShadingSettings,
    TerrainHeightUtils.getElevationUnit(),
  ];
  const gm = new GameManager({ cols: 4, rows: 4 });
  gm.renderMode = '3d';
  gm.threeSceneManager = {
    canvas: document.createElement('canvas'),
    scene: {},
    isReady: () => true,
    clearTerrainBrushPreview() {},
  };
  gm.terrainRebuilder = { request: jest.fn() };
  gm.token3DAdapter = { resyncHeights: jest.fn() };
  gm.placeableMeshPool = {
    clearAll: jest.fn(),
    restorePlacements: jest.fn(),
    resyncHeights: jest.fn(),
  };
  gm.ensureInstancing = () => gm.placeableMeshPool;
  gm.terrainCoordinator.attachScene();
  try {
    await applyMapTerrain(gm, { grid, terrain, base: 'ground' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gm.terrainRebuilder.request).toHaveBeenCalledTimes(1);
    expect(gm.token3DAdapter.resyncHeights).toHaveBeenCalledTimes(1);
    expect(gm.placeableMeshPool.resyncHeights).toHaveBeenCalledTimes(1);
    gm.terrainEngine.setHeightAt(1, 1, 3);
    expect(gm.terrainRebuilder.request).toHaveBeenCalledTimes(2);
  } finally {
    gm.terrainCoordinator.dispose();
    [window.selectedBiome, window.richShadingSettings] = previous;
    TerrainHeightUtils.setElevationUnit(previous[2]);
  }
});

test('restoring curved ground shares the camera query cells until an elevation or wall changes', async () => {
  const { grid, terrain } = sceneState();
  const saved = new TerrainGeometry({
    widthFeet: grid.cols * 5,
    depthFeet: grid.rows * 5,
    getTerrainHeightFeet: (x, z) => terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
  });
  saved.addSolid({
    id: 'tower',
    bounds: { min: { x: 1, y: 0, z: 1 }, max: { x: 9, y: 8, z: 9 } },
    shape: { kind: 'cylinder', axis: 'y' },
  });
  const cells = saved.getSolidCells();
  const gm = new GameManager({ cols: grid.cols, rows: grid.rows });
  gm.campaignMapId = 'yard';
  gm.campaignWorld = { getMapGeometry: () => saved };
  gm.threeSceneManager = { clearTerrainBrushPreview() {} };
  gm.ensureInstancing = () => null;
  const adapter = new TerrainEngineSceneAdapter({
    engine: gm.terrainEngine,
    gameManager: gm,
    threeSceneManager: gm.threeSceneManager,
  });
  const previous = [
    window.selectedBiome,
    window.richShadingSettings,
    TerrainHeightUtils.getElevationUnit(),
  ];
  const restore = (overrides = {}) =>
    applyMapTerrain(gm, {
      grid,
      base: 'ground',
      terrain: { ...terrain, geometry: saved.save(), ...overrides },
    });
  adapter.attach();
  try {
    await restore();
    expect(gm.terrainEngine.geometry.getSolidCells() === cells).toBe(true);
    gm.terrainEngine.setHeightAt(4, 4, 2);
    expect(gm.terrainEngine.geometry.getSolidCells()).not.toBe(cells);
    expect(saved.findSupport(22, 22).heightFeet).toBe(0);
    await restore({ heights: gm.terrainEngine.save().heights });
    expect(gm.terrainEngine.geometry.getSolidCells()).not.toBe(cells);
    expect(gm.terrainEngine.geometry.findSupport(22, 22).heightFeet).toBe(3);
    const moved = saved.save();
    moved.volumes[0].bounds.max.y = 10;
    moved.volumes[0].shape = { kind: 'cylinder', axis: 'y' };
    await restore({ geometry: moved });
    expect(gm.terrainEngine.geometry.getSolidCells()).not.toBe(cells);
    expect(gm.terrainEngine.geometry.findSupport(5, 5).heightFeet).toBe(10);
    await restore();
    expect(gm.terrainEngine.geometry.getSolidCells() === cells).toBe(true);
  } finally {
    adapter.detach();
    gm.terrainCoordinator.dispose();
    [window.selectedBiome, window.richShadingSettings] = previous;
    TerrainHeightUtils.setElevationUnit(previous[2]);
  }
});

test('explicit elevation changes settle physical geometry before later scene synchronization', () => {
  const previousPixels = TerrainHeightUtils.getElevationUnit();
  const gm = new GameManager({ cols: 4, rows: 4 });
  gm.renderMode = '3d';
  gm.threeSceneManager = {
    canvas: document.createElement('canvas'),
    scene: {},
    isReady: () => true,
    clearTerrainBrushPreview() {},
  };
  const adapter = new TerrainEngineSceneAdapter({
    engine: gm.terrainEngine,
    gameManager: gm,
    threeSceneManager: gm.threeSceneManager,
  });
  adapter.attach();
  try {
    const scale = gm._defaultElevationPixelsPerLevel * 0.875;
    const expected = gm._baselineWorldElevationUnit * 0.875 * (gm._worldElevationAttenuation || 1);
    gm.terrainEngine.setElevationScale(scale);
    gm.terrainEngine.setHeightAt(1, 1, 1);
    expect(gm.spatial.elevationUnit).toBeCloseTo(expected, 8);
    expect(gm.terrainEngine.geometry.getSolidSpansAt(7.5, 7.5).at(-1).top).toBeCloseTo(
      (expected * 5) / gm.spatial.tileWorldSize,
      8
    );
    expect(gm.sync3DElevationScaling({ rebuild: false })).toBe(false);
    expect(gm.spatial.elevationUnit).toBeCloseTo(expected, 8);
  } finally {
    adapter.detach();
    gm.terrainCoordinator.dispose();
    TerrainHeightUtils.setElevationUnit(previousPixels);
  }
});

test('loading saved terrain retains its configured physical scale while restoring perception settings', () => {
  const previousPixels = TerrainHeightUtils.getElevationUnit();
  const gm = new GameManager({ cols: 4, rows: 4 });
  gm.renderMode = '3d';
  gm.threeSceneManager = {
    canvas: document.createElement('canvas'),
    scene: {},
    isReady: () => true,
    clearTerrainBrushPreview() {},
  };
  const adapter = new TerrainEngineSceneAdapter({
    engine: gm.terrainEngine,
    gameManager: gm,
    threeSceneManager: gm.threeSceneManager,
  });
  adapter.attach();
  const worldElevationUnit = 0.73;
  const feetPerLevel = (worldElevationUnit * 5) / gm.spatial.tileWorldSize;
  gm.spatial.reconfigure({ elevationUnit: worldElevationUnit });
  gm.terrainEngine.configureGeometryScale(feetPerLevel);
  gm.terrainEngine.setHeightAt(1, 1, 1);
  const physicalSpan = gm.terrainEngine.geometry.getSolidSpansAt(7.5, 7.5);
  const saved = gm.terrainEngine.save();
  saved.elevationScale = previousPixels + 3;
  try {
    gm.terrainEngine.load(saved);
    expect(TerrainHeightUtils.getElevationUnit()).toBe(saved.elevationScale);
    expect(gm.spatial.elevationUnit).toBe(worldElevationUnit);
    expect(gm.terrainEngine.geometry.getSolidSpansAt(7.5, 7.5)).toEqual(physicalSpan);
    gm.terrainEngine.setElevationScale(saved.elevationScale + 1);
    expect(TerrainHeightUtils.getElevationUnit()).toBe(saved.elevationScale + 1);
    expect(gm.spatial.elevationUnit).not.toBe(worldElevationUnit);
  } finally {
    adapter.detach();
    gm.terrainCoordinator.dispose();
    TerrainHeightUtils.setElevationUnit(previousPixels);
  }
});

test.each(['hearthfold-cave-wall-b-recess-relief-3-left', 'hearthfold-cave-wall-corner-inner-x'])(
  'restoring %s refreshes terrain after the wall model finishes loading',
  async (modelKey) => {
    const { grid, terrain } = sceneState();
    terrain.placeables = [{ modelKey }];
    let finishLoading;
    const loading = new Promise((resolve) => {
      finishLoading = resolve;
    });
    const pool = { restorePlacements: jest.fn(() => loading) };
    const gm = {
      spatial: { tileWorldSize: 1, elevationUnit: 0.3 },
      terrainEngine: new TerrainEngine(5, 5),
      terrainRebuilder: { request: jest.fn() },
      resizeGrid: jest.fn(),
      notifyTerrainHeightsChanged: jest.fn(),
      ensureInstancing: () => pool,
    };
    const previousBiome = window.selectedBiome;
    const previousShading = window.richShadingSettings;
    try {
      const restored = applyMapTerrain(gm, { grid, terrain, base: 'ground' });
      expect(pool.restorePlacements).toHaveBeenCalledWith(terrain.placeables);
      expect(gm.terrainRebuilder.request).not.toHaveBeenCalled();
      finishLoading();
      await restored;
      expect(gm.terrainRebuilder.request).toHaveBeenCalledTimes(1);
    } finally {
      window.selectedBiome = previousBiome;
      window.richShadingSettings = previousShading;
    }
  }
);

test('restoring a public chapel floor refreshes terrain only after its models load', async () => {
  const { grid, terrain } = sceneState();
  terrain.placeables = [{ modelKey: 'hearthfold-chapel-nave-floor' }];
  let finishLoading;
  const loading = new Promise((resolve) => {
    finishLoading = resolve;
  });
  const pool = { restorePlacements: jest.fn(() => loading) };
  const gm = {
    spatial: { tileWorldSize: 1, elevationUnit: 0.3 },
    terrainEngine: new TerrainEngine(5, 5),
    terrainRebuilder: { request: jest.fn() },
    publicPlayerPresentation: {},
    resizeGrid: jest.fn(),
    notifyTerrainHeightsChanged: jest.fn(),
    ensureInstancing: () => pool,
  };
  const previousBiome = window.selectedBiome;
  const previousShading = window.richShadingSettings;
  try {
    const restored = applyMapTerrain(gm, { grid, terrain, base: 'floor' });
    expect(gm.terrainRebuilder.request).not.toHaveBeenCalled();
    finishLoading();
    await restored;
    expect(gm.terrainRebuilder.request).toHaveBeenCalledTimes(1);
  } finally {
    window.selectedBiome = previousBiome;
    window.richShadingSettings = previousShading;
  }
});

test('generating Hearthfold cave walls refreshes terrain after models finish loading', async () => {
  const previousPixels = TerrainHeightUtils.getElevationUnit();
  const previousBiome = window.selectedBiome;
  const previousShading = window.richShadingSettings;
  window.richShadingSettings = {};
  const gm = new GameManager({ cols: 25, rows: 25 });
  gm.renderMode = '3d';
  gm.threeSceneManager = {
    canvas: document.createElement('canvas'),
    scene: {},
    isReady: () => true,
    clearTerrainBrushPreview() {},
  };
  let finishLoading;
  const loading = new Promise((resolve) => {
    finishLoading = resolve;
  });
  const pool = {
    _clearEpoch: 0,
    _groups: new Map(),
    _metadata: new Map(),
    purgeAll: jest.fn(),
    addPlaceable: jest.fn(),
    whenSettled: jest.fn(() => loading),
  };
  gm.placeableMeshPool = pool;
  gm.terrainRebuilder = { request: jest.fn() };
  gm.notifyTerrainHeightsChanged = jest.fn();
  gm.sync3DElevationScaling = jest.fn();
  const adapter = new TerrainEngineSceneAdapter({
    engine: gm.terrainEngine,
    gameManager: gm,
    threeSceneManager: gm.threeSceneManager,
  });
  adapter.attach();
  try {
    expect(
      gm.terrainEngine.generateBiomeElevation('cavern', {
        seed: 42,
        assetPack: 'hearthfold',
        structures: true,
      })
    ).toBe(true);
    expect(
      pool.addPlaceable.mock.calls.some(([placement]) =>
        placement.modelKey?.startsWith('hearthfold-cave-wall-')
      )
    ).toBe(true);
    expect(gm.terrainRebuilder.request).not.toHaveBeenCalled();
    finishLoading();
    await loading;
    await Promise.resolve();
    expect(gm.terrainRebuilder.request).toHaveBeenCalledTimes(1);
  } finally {
    adapter.detach();
    gm.terrainCoordinator.dispose();
    TerrainHeightUtils.setElevationUnit(previousPixels);
    window.selectedBiome = previousBiome;
    window.richShadingSettings = previousShading;
  }
});
