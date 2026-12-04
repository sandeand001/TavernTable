import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';
import * as three from 'three';

describe('TerrainRebuildPerformance', () => {
  test('rebuilds the current mesh and invalidates construction caching only when its signature changes', () => {
    const scene = new three.Scene();
    const getStructures = jest.fn(() => []);
    const gm = {
      cols: 8,
      rows: 6,
      getTerrainHeight: () => 0,
      terrainEngine: {
        isActive: false,
        biomeKey: null,
        visibleLayers: null,
        geometry: {
          hasVolumes: false,
          revision: 0,
          getStructures,
          constructionDetailsSignature: '[]',
        },
      },
      threeSceneManager: { scene },
    };

    const builder = new TerrainMeshBuilder({ tileWorldSize: 1, elevationUnit: 0.25 });
    const rebuilder = new TerrainRebuilder({ gameManager: gm, builder, debounceMs: 10 });
    let mesh;
    try {
      mesh = rebuilder.rebuild({ three });
      expect(mesh.geometry.getAttribute('position').count).toBe(8 * 6 * 4);
      expect(scene.getObjectByName('TerrainMesh')).toBe(mesh);
      rebuilder.rebuild({ three });
      expect(getStructures).toHaveBeenCalledTimes(1);
      expect(scene.getObjectByName('TerrainMesh')).toBe(mesh);
      gm.terrainEngine.geometry.constructionDetailsSignature = '["changed"]';
      rebuilder.rebuild({ three });
      expect(getStructures).toHaveBeenCalledTimes(2);
      const metrics = window.__TT_METRICS__?.terrain;
      expect(Number.isFinite(metrics.lastRebuildMs)).toBe(true);
      expect(metrics.lastRebuildCols).toBe(8);
      expect(metrics.lastRebuildRows).toBe(6);
    } finally {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
      scene.clear();
    }
  });

  test('throttles rebuild requests during continuous painting', () => {
    jest.useFakeTimers({ now: 0 });
    const rebuilder = new TerrainRebuilder({ gameManager: {}, builder: {}, debounceMs: 60 });
    rebuilder.rebuild = jest.fn();

    // First request flushes immediately
    rebuilder.request();
    expect(rebuilder.rebuild).toHaveBeenCalledTimes(1);

    // Rapid subsequent requests should defer until the throttle window elapses
    jest.setSystemTime(10);
    rebuilder.request();
    rebuilder.request();
    expect(rebuilder.rebuild).toHaveBeenCalledTimes(1);

    // Advance near the throttle window; still no rebuild
    jest.advanceTimersByTime(49);
    expect(rebuilder.rebuild).toHaveBeenCalledTimes(1);

    // Crossing the threshold triggers a trailing rebuild
    jest.advanceTimersByTime(1);
    expect(rebuilder.rebuild).toHaveBeenCalledTimes(2);

    // After the interval, a fresh request should rebuild immediately again
    jest.setSystemTime(130);
    rebuilder.request();
    expect(rebuilder.rebuild).toHaveBeenCalledTimes(3);

    jest.useRealTimers();
  });
});
