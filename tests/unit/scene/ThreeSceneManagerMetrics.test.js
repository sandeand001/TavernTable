import { ThreeSceneManager } from '../../../src/scene/ThreeSceneManager.js';

describe('ThreeSceneManager metrics', () => {
  test('disposal releases the overlay frame loop before a viewer is recreated', async () => {
    const manager = new ThreeSceneManager({});
    await manager.initialize();
    const overlay = document.getElementById('three-debug-overlay');
    const handle = manager._debugAnimationHandle;
    const cancel = jest.spyOn(globalThis, 'cancelAnimationFrame');
    manager.dispose();
    expect(cancel).toHaveBeenCalledWith(handle);
    expect(overlay.isConnected).toBe(false);
    const replacement = new ThreeSceneManager({});
    await replacement.initialize();
    expect(document.getElementById('three-debug-overlay')).not.toBe(overlay);
    replacement.dispose();
    cancel.mockRestore();
  });

  test('the metrics overlay cannot intercept sidebar pointer input', async () => {
    const manager = new ThreeSceneManager({});
    await manager.initialize();
    const overlay = document.getElementById('three-debug-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay.style.pointerEvents).toBe('none');
    manager.dispose();
  });

  test('getRenderStats returns expected shape pre/post init', async () => {
    const tsm = new ThreeSceneManager({});
    let stats = tsm.getRenderStats();
    expect(stats.initialized).toBe(false);
    await tsm.initialize();
    stats = tsm.getRenderStats();
    expect(stats).toHaveProperty('frameCount');
    expect(stats).toHaveProperty('averageFrameMs');
    expect(stats).toHaveProperty('degraded');
    if (stats.degraded) {
      // In a Jest (non-browser or headless) env we may degrade; initialized may remain false.
      expect(stats.initialized).toBe(false);
    } else {
      expect(stats.initialized).toBe(true);
      expect(stats.degraded).toBe(false);
    }
  });

  test('coalesces per-frame metrics exports while publishing the first sample immediately', () => {
    const manager = new ThreeSceneManager({});
    manager.renderer = { render: jest.fn() };
    manager.camera = {};
    const frames = [];
    const requestFrame = jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
    const stats = jest.spyOn(manager, 'getRenderStats');
    const previousMetrics = window.__TT_METRICS__;
    window.__TT_METRICS__ = {};
    try {
      manager._loop();
      const advance = (timestamp) => frames.shift()(timestamp);
      for (let timestamp = 0; timestamp < 500; timestamp += 16) advance(timestamp);

      expect(stats).toHaveBeenCalledTimes(1);
      expect(window.__TT_METRICS__.three.frameCount).toBe(1);

      advance(500);

      expect(stats).toHaveBeenCalledTimes(2);
      expect(window.__TT_METRICS__.three.frameCount).toBeGreaterThan(1);
    } finally {
      requestFrame.mockRestore();
      if (previousMetrics === undefined) delete window.__TT_METRICS__;
      else window.__TT_METRICS__ = previousMetrics;
    }
  });

  describe('live performance sampling', () => {
    let manager;
    let frames;
    let requestFrame;
    let clock;
    let visibility;
    let previousMetrics;

    beforeEach(() => {
      let cpuTime = 0;
      frames = [];
      previousMetrics = window.__TT_METRICS__;
      window.__TT_METRICS__ = {};
      manager = new ThreeSceneManager({});
      manager.initialized = true;
      manager.camera = {};
      manager._loggedFirstFrame = true;
      manager._updateZoom = () => {
        cpuTime += 2;
      };
      manager.syncPlayerCameraFollow = jest.fn();
      manager.renderer = {
        render: () => {
          cpuTime += 4;
        },
        dispose: jest.fn(),
      };
      manager.addAnimationCallback(() => {
        cpuTime += 3;
      });
      clock = jest.spyOn(performance, 'now').mockImplementation(() => cpuTime);
      requestFrame = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((fn) => {
        frames.push(fn);
        return frames.length;
      });
    });

    afterEach(() => {
      manager.dispose();
      requestFrame.mockRestore();
      clock.mockRestore();
      visibility?.mockRestore();
      visibility = undefined;
      if (previousMetrics === undefined) delete window.__TT_METRICS__;
      else window.__TT_METRICS__ = previousMetrics;
    });

    function advance(timestamp) {
      const callbacks = frames.splice(0);
      callbacks.forEach((callback) => callback(timestamp));
    }

    test('repaints sampled stats when the renderer publishes before the overlay callback', () => {
      manager._loop();
      manager._injectDebugOverlay();
      const overlay = document.getElementById('three-debug-overlay');
      advance(0);
      const firstText = overlay.textContent;

      advance(16);
      expect(overlay.textContent).toBe(firstText);
      advance(500);

      expect(window.__TT_METRICS__.three.frameCount).toBe(3);
      expect(overlay.textContent).not.toBe(firstText);
      expect(overlay.textContent).toContain('frames:3');
    });

    test('reports recent frame and CPU costs without averaging away a retained stall', () => {
      manager._loop();
      advance(0);
      advance(16);
      advance(600);

      expect(window.__TT_METRICS__.three.frameTiming).toMatchObject({
        averageFrameMs: 300,
        peakFrameMs: 584,
        renderCpuMs: 4,
        updateCpuMs: 5,
      });

      for (let timestamp = 620; timestamp <= 1100; timestamp += 20) advance(timestamp);

      expect(window.__TT_METRICS__.three).toMatchObject({
        frameTiming: {
          framesPerSecond: 50,
          averageFrameMs: 20,
          peakFrameMs: 20,
          renderCpuMs: 4,
          updateCpuMs: 5,
        },
        slowFrameCount: 1,
        longestFrameMs: 584,
      });
    });

    test('does not report a hidden-tab pause as a building-related stall', () => {
      manager._loop();
      advance(0);
      advance(16);
      visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      advance(5000);
      visibility.mockReturnValue(false);
      document.dispatchEvent(new Event('visibilitychange'));
      advance(6000);
      advance(6016);

      expect(manager.getRenderStats()).toMatchObject({
        frameTiming: { averageFrameMs: 16, peakFrameMs: 16 },
        slowFrameCount: 0,
        longestFrameMs: 16,
      });
    });

    test('shows actual renderer load and existing rebuild and scenery timings', () => {
      manager.renderer.info = {
        render: { calls: 37, triangles: 123456 },
        memory: { geometries: 12, textures: 4 },
      };
      window.__TT_METRICS__.terrain = { lastRebuildMs: 275 };
      window.__TT_METRICS__.placeables = {
        groups: 8,
        liveInstances: 42,
        lastResyncMs: 125,
      };
      manager._loop();
      manager._injectDebugOverlay();
      advance(0);

      expect(manager.getRenderStats()).toMatchObject({
        render: { drawCalls: 37, triangles: 123456, geometries: 12, textures: 4 },
        terrain: { lastRebuildMs: 275 },
        placeables: { groups: 8, liveInstances: 42, lastResyncMs: 125 },
      });
      const text = document.getElementById('three-debug-overlay').textContent;
      expect(text).toContain('Draws:37 triangles:123456');
      expect(text).toContain('Last terrain rebuild:275.0ms');
      expect(text).toContain('scenery sync:125.0ms');
    });
  });
});
