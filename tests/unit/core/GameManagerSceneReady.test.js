import GameManager from '../../../src/core/GameManager.js';
import { enableHybridRender } from '../../../src/core/game-manager/internals/init.js';
import { enableInstancedPlaceables } from '../../../src/core/game-manager/internals/instancing.js';
import { Token3DAdapter } from '../../../src/scene/Token3DAdapter.js';

jest.mock('../../../src/core/game-manager/internals/init.js', () => ({
  enableHybridRender: jest.fn(),
}));
jest.mock('../../../src/scene/Token3DAdapter.js', () => ({
  Token3DAdapter: jest.fn(),
}));

test('concurrent scene readiness requests await the same complete initialization', async () => {
  let finish;
  const ready = new Promise((resolve) => {
    finish = resolve;
  });
  enableHybridRender.mockReturnValue(ready);
  const manager = new GameManager();
  const first = manager.enableHybridRender();
  let restored = false;
  const second = manager.enableHybridRender().then(() => {
    restored = true;
  });
  expect(enableHybridRender).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  expect(restored).toBe(false);
  finish('ready');
  await expect(first).resolves.toBe('ready');
  await second;
  expect(restored).toBe(true);
});

test('token hover skips camera rotation and resumes picking afterward', async () => {
  const canvas = document.createElement('canvas');
  const token = { id: 'hovered-token' };
  const pickGround = jest.fn(async () => ({ token }));
  const setHoverToken = jest.fn();
  Token3DAdapter.mockImplementation(() => ({ attach: jest.fn(), setHoverToken }));
  const gm = {
    renderMode: '2d',
    is3DModeActive() {
      return this.renderMode === '3d';
    },
    threeSceneManager: { canvas, degraded: false },
    terrainRebuilder: {},
    terrainCoordinator: { attachScene: jest.fn() },
    features: { instancedPlaceables: false },
    pickingService: { pickGround },
    interactionManager: { isRotating3D: true },
  };
  const actual = jest.requireActual('../../../src/core/game-manager/internals/init.js');
  await actual.enableHybridRender(gm);
  const event = { clientX: 10, clientY: 20 };

  await gm._tokenHoverListener(event);
  expect(pickGround).not.toHaveBeenCalled();
  expect(setHoverToken).not.toHaveBeenCalled();

  gm.interactionManager.isRotating3D = false;
  await gm._tokenHoverListener(event);
  expect(pickGround).toHaveBeenCalledWith(10, 20, canvas);
  expect(setHoverToken).toHaveBeenCalledWith(token);
  canvas.removeEventListener('pointermove', gm._tokenHoverListener);
});

test('scenery hover skips camera rotation and resumes its preview afterward', async () => {
  const canvas = document.createElement('canvas');
  const pickGround = jest.fn(async () => ({ grid: { gx: 4, gy: 5 } }));
  const pool = { setPreview: jest.fn() };
  const gm = {
    features: {},
    ensureInstancing: () => pool,
    is3DModeActive: () => true,
    threeSceneManager: { canvas },
    placeableMeshPool: pool,
    pickingService: { pickGround },
    interactionManager: { isRotating3D: true },
  };
  enableInstancedPlaceables(gm);
  const event = { clientX: 10, clientY: 20 };

  await gm._instancingPreviewListener(event);
  expect(pickGround).not.toHaveBeenCalled();
  expect(pool.setPreview).not.toHaveBeenCalled();

  gm.interactionManager.isRotating3D = false;
  await gm._instancingPreviewListener(event);
  expect(pickGround).toHaveBeenCalledWith(10, 20, canvas);
  expect(pool.setPreview).toHaveBeenCalledWith(4, 5);
  canvas.removeEventListener('pointermove', gm._instancingPreviewListener);
});
