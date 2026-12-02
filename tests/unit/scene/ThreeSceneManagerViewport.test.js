import { ThreeSceneManager } from '../../../src/scene/ThreeSceneManager.js';

jest.mock('three', () => {
  const actual = jest.requireActual('three');
  return {
    ...actual,
    WebGLRenderer: jest.fn(function ({ canvas }) {
      this.domElement = canvas;
      this.shadowMap = {};
      this.setPixelRatio = jest.fn();
      this.setSize = jest.fn((width, height) => {
        canvas.width = width;
        canvas.height = height;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      });
      this.render = jest.fn();
      this.dispose = jest.fn();
    }),
  };
});

test('renderer preserves the playable viewport while drawing behind translucent menus', async () => {
  const container = document.createElement('div');
  container.id = 'game-container';
  Object.defineProperties(container, {
    clientWidth: { value: 800 },
    clientHeight: { value: 600 },
  });
  document.body.appendChild(container);
  const manager = new ThreeSceneManager({
    cols: 25,
    rows: 25,
    spatial: { tileWorldSize: 1, elevationUnit: 0.3 },
  });
  jest.spyOn(manager, '_hasUsableWebGLContext').mockImplementation(() => {
    manager._testMode = false;
    return true;
  });
  jest.spyOn(manager, '_getPreferredWebGLContext').mockReturnValue({
    context: {
      getExtension: () => null,
      getParameter: () => 'WebKit WebGL',
      getContextAttributes: () => ({ powerPreference: 'high-performance' }),
    },
    fallbackUsed: false,
  });
  try {
    await manager.initialize();
    expect(manager.initialized).toBe(true);
    expect(manager.canvas.parentElement).toBe(container);
    expect(manager.renderer.setSize).toHaveBeenLastCalledWith(800, 600, true);
    expect(manager.canvas.style.width).toBe('800px');
    expect(manager.canvas.style.height).toBe('600px');
    expect(manager.camera.aspect).toBeCloseTo(800 / 600);
    const project = () => {
      manager.camera.updateMatrixWorld(true);
      return [
        [10, 0, 10],
        [12, 1, 13],
      ].map((coordinates) => {
        const point = new manager.three.Vector3(...coordinates).project(manager.camera);
        return {
          x: ((point.x + 1) * parseFloat(manager.canvas.style.width)) / 2,
          y: ((1 - point.y) * 600) / 2,
        };
      });
    };
    for (const topDown of [false, true]) {
      manager.setTopDownView(topDown);
      const before = project();
      const view = manager.snapshotView();
      const ground = manager._screenToGround(320, 280);
      const steps = manager.measureTileStepPixelsProjected();
      for (const opacity of [0, 25, 70, 80, 88]) {
        document.documentElement.dataset.menuOpacity = String(opacity);
        manager._resize();
        expect(manager.renderer.setSize).toHaveBeenLastCalledWith(window.innerWidth, 600, true);
        expect(manager.snapshotView()).toEqual(view);
        if (manager.camera.isPerspectiveCamera)
          expect(manager.camera.aspect).toBeCloseTo(800 / 600);
        const after = project();
        for (let index = 0; index < before.length; index++) {
          expect(after[index].x).toBeCloseTo(before[index].x, 8);
          expect(after[index].y).toBeCloseTo(before[index].y, 8);
        }
        expect(manager._screenToGround(320, 280).distanceTo(ground)).toBeLessThan(1e-8);
        const extendedSteps = manager.measureTileStepPixelsProjected();
        expect(extendedSteps.dx).toBeCloseTo(steps.dx, 8);
        expect(extendedSteps.dy).toBeCloseTo(steps.dy, 8);
      }
      document.documentElement.dataset.menuOpacity = '100';
      manager._resize();
      expect(manager.renderer.setSize).toHaveBeenLastCalledWith(800, 600, true);
      expect(manager.camera.view?.enabled).toBe(false);
    }
  } finally {
    delete document.documentElement.dataset.menuOpacity;
    manager.dispose();
    container.remove();
    jest.restoreAllMocks();
  }
});
