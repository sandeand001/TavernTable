import { ThreeSceneManager } from '../../../src/scene/ThreeSceneManager.js';

describe('ThreeSceneManager (bootstrap)', () => {
  test('initializes the controlled test renderer once and retains its scene, canvas and frame loops', async () => {
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      JEST_WORKER_ID: '2',
    });
    const requestFrame = jest.spyOn(globalThis, 'requestAnimationFrame');
    document.body.innerHTML = '<div id="game-container"></div>';
    const gm = { renderMode: '3d' };
    const tsm = new ThreeSceneManager(gm);
    try {
      expect(tsm.initialized).toBe(false);
      await tsm.initialize();
      expect(tsm.initialized).toBe(true);
      expect(tsm.degraded).toBe(false);
      const { scene, camera, canvas, renderer } = tsm;
      expect(scene).not.toBeNull();
      expect(camera).not.toBeNull();
      expect(canvas.isConnected).toBe(true);
      expect(renderer).not.toBeNull();
      const frameRequests = requestFrame.mock.calls.length;
      await tsm.initialize();
      expect(tsm.scene).toBe(scene);
      expect(tsm.camera).toBe(camera);
      expect(tsm.canvas).toBe(canvas);
      expect(tsm.renderer).toBe(renderer);
      expect(requestFrame).toHaveBeenCalledTimes(frameRequests);
    } finally {
      tsm.dispose();
      requestFrame.mockRestore();
      environment.restore();
    }
  });
});

describe('ThreeSceneManager WebGL capability policy', () => {
  let context;
  let workerId;
  let testMode;

  beforeEach(() => {
    workerId = process.env.JEST_WORKER_ID;
    testMode = process.env.TT_TEST_MODE;
    delete process.env.JEST_WORKER_ID;
    delete process.env.TT_TEST_MODE;
    context = jest.spyOn(HTMLCanvasElement.prototype, 'getContext');
  });

  afterEach(() => {
    context.mockRestore();
    if (workerId === undefined) delete process.env.JEST_WORKER_ID;
    else process.env.JEST_WORKER_ID = workerId;
    if (testMode === undefined) delete process.env.TT_TEST_MODE;
    else process.env.TT_TEST_MODE = testMode;
  });

  test('accepts a real software-backed context supported by the renderer', () => {
    const loseContext = jest.fn();
    const gl = { getExtension: jest.fn(() => ({ loseContext })) };
    context.mockImplementation((api, attributes) =>
      attributes?.failIfMajorPerformanceCaveat ? null : gl
    );
    const manager = new ThreeSceneManager({});

    expect(manager._hasUsableWebGLContext()).toBe(true);
    expect(context).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ failIfMajorPerformanceCaveat: false })
    );
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  test('still rejects browsers that cannot create any WebGL context', () => {
    context.mockReturnValue(null);
    expect(new ThreeSceneManager({})._hasUsableWebGLContext()).toBe(false);
  });
});
