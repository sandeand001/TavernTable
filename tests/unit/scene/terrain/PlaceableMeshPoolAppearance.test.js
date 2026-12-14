import {
  BoxGeometry,
  Matrix4,
  Mesh,
  MeshPhongMaterial,
  Raycaster,
  Scene,
  Texture,
  Vector3,
} from 'three';

import { PlaceableMeshPool } from '../../../../src/scene/terrain/PlaceableMeshPool.js';
import {
  HEARTHFOLD_SHELF_FINISHES,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
  HEARTHFOLD_CLOTH_PALETTES,
  HEARTHFOLD_TAILOR_KIT,
  HEARTHFOLD_COTTAGE_KIT,
} from '../../../../src/config/assets/HearthfoldAssets.js';

function makePool(initialCapacity = 8) {
  const texture = new Texture();
  const bark = new MeshPhongMaterial({ name: 'Bark_NormalTree', color: 0x96735c, map: texture });
  const leaves = new MeshPhongMaterial({
    name: 'Leaves_NormalTree',
    color: 0x8abb55,
    map: texture,
    alphaTest: 0.05,
  });
  leaves.userData.__foliageCandidate = true;
  const model = new Mesh(new BoxGeometry(1, 1, 1), [bark, leaves]);
  const scene = new Scene();
  const gameManager = {
    is3DModeActive: () => true,
    threeSceneManager: { scene },
    terrainEngine: { biomeKey: 'grassland', biomeSeed: 42 },
    modelAssetCache: { getModel: jest.fn(async () => model.clone()) },
    spatial: {
      tileWorldSize: 1,
      elevationUnit: 0.5,
      gridToWorld: (x, y) => ({ x, y: 0, z: y }),
    },
    getTerrainHeight: () => 0,
  };
  const pool = new PlaceableMeshPool({ gameManager, initialCapacity, maxCapacity: 16 });
  return { pool, gameManager, scene, model, bark, leaves, texture };
}

function placement(biomeKey, gridX = 1) {
  return {
    biomeKey,
    biomeSeed: 42,
    modelKey: 'common-broadleaf-1',
    variantKey: 'tree-green-deciduous',
    type: 'plant',
    gridX,
    gridY: 2,
  };
}

function materialFor(pool, handle) {
  return pool._groups.get(handle.key).instancedMesh.material;
}

describe('Biome-specific model appearances', () => {
  test('native floor cladding separates its drawn surface without changing stored placements, geometry or other materials', async () => {
    const first = makePool();
    const floor = {
      ...placement('town'),
      modelKey: HEARTHFOLD_COTTAGE_KIT.floor,
      type: 'path',
      renderProfile: 'model',
      heightOffset: -0.006,
      persistedScale: { x: 1, y: 1, z: 1 },
    };
    try {
      const handle = await first.pool.addPlaceable(floor);
      const mesh = first.pool._groups.get(handle.key).instancedMesh;
      for (const material of materialFor(first.pool, handle)) {
        const shader = {
          vertexShader: '#include <begin_vertex>',
          fragmentShader: '',
          uniforms: {},
        };
        material.onBeforeCompile(shader, null);
        expect(shader.vertexShader).toContain('transformed.y += 0.02;');
        expect(material.customProgramCacheKey()).toContain('ground-overlay');
      }
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.castShadow).toBe(false);
      expect(first.bark.polygonOffset).toBe(false);
      expect(first.leaves.polygonOffset).toBe(false);
      expect(mesh.geometry.getAttribute('position').array).toEqual(
        first.model.geometry.getAttribute('position').array
      );
      expect(mesh.geometry.getIndex().array).toEqual(first.model.geometry.getIndex().array);
      const chair = await first.pool.addPlaceable({
        ...floor,
        modelKey: HEARTHFOLD_COTTAGE_KIT.chair,
        type: 'structure',
        gridX: 3,
      });
      expect(materialFor(first.pool, chair).every((material) => !material.polygonOffset)).toBe(
        true
      );
      const saved = await first.pool.snapshotPlacements();
      expect(saved.find((placement) => placement.modelKey === floor.modelKey).heightOffset).toBe(
        floor.heightOffset
      );
      const second = makePool();
      try {
        await second.pool.restorePlacements(saved);
        expect(await second.pool.snapshotPlacements()).toEqual(saved);
      } finally {
        second.pool.dispose();
      }
    } finally {
      first.pool.dispose();
    }
  });

  test('cloth palettes own separate colors while retaining the crate texture and saved choices', async () => {
    const first = makePool();
    const cloth = (palette, gridX) => ({
      ...placement('town', gridX),
      modelKey: HEARTHFOLD_TAILOR_KIT.cloth,
      variantKey: palette?.variantKey,
      type: 'structure',
      renderProfile: 'model',
      persistedScale: { x: 1, y: 1, z: 1 },
    });
    const legacy = await first.pool.addPlaceable(cloth(null, 1));
    const earth = await first.pool.addPlaceable(cloth(HEARTHFOLD_CLOTH_PALETTES.earth, 2));
    const jewel = await first.pool.addPlaceable(cloth(HEARTHFOLD_CLOTH_PALETTES.jewel, 3));
    expect(earth.key).not.toBe(legacy.key);
    expect(jewel.key).not.toBe(earth.key);
    const shaders = [earth, jewel].map((handle) => {
      const material = materialFor(first.pool, handle)[0];
      expect(material.map).toBe(first.texture);
      expect(material.color.equals(first.bark.color)).toBe(true);
      const shader = {
        vertexShader: '#include <begin_vertex>',
        fragmentShader: '#include <map_fragment>',
        uniforms: {},
      };
      material.onBeforeCompile(shader, null);
      return shader;
    });
    expect(shaders[0].uniforms.uClothPaintColors.value).not.toBe(
      shaders[1].uniforms.uClothPaintColors.value
    );
    expect(shaders[0].uniforms.uClothPaintColors.value.map((color) => color.getHex())).toEqual(
      HEARTHFOLD_CLOTH_PALETTES.earth.colors
    );
    const saved = await first.pool.snapshotPlacements();
    const second = makePool();
    try {
      await second.pool.restorePlacements(saved);
      expect(await second.pool.snapshotPlacements()).toEqual(saved);
      expect(first.bark.color.getHex()).toBe(0x96735c);
    } finally {
      first.pool.dispose();
      second.pool.dispose();
    }
  });

  test('shelf paint groups and saved choices stay separate without altering cached materials or geometry', async () => {
    const first = makePool();
    const shelf = (variantKey, gridX) => ({
      ...placement('town', gridX),
      modelKey: HEARTHFOLD_VILLAGE_SHOP_KIT.shelves,
      variantKey,
      type: 'structure',
      renderProfile: 'model',
      persistedScale: { x: 1, y: 1, z: 1 },
    });
    const legacy = await first.pool.addPlaceable(shelf(undefined, 1));
    const wood = await first.pool.addPlaceable(shelf(HEARTHFOLD_SHELF_FINISHES.wood.variantKey, 2));
    const blue = await first.pool.addPlaceable(shelf(HEARTHFOLD_SHELF_FINISHES.blue.variantKey, 3));
    const repeated = await first.pool.addPlaceable(
      shelf(HEARTHFOLD_SHELF_FINISHES.wood.variantKey, 4)
    );
    expect(legacy.key).not.toBe(wood.key);
    expect(wood.key).not.toBe(blue.key);
    expect(repeated.key).toBe(wood.key);
    expect(materialFor(first.pool, wood)[0].color.equals(first.bark.color)).toBe(true);
    expect(materialFor(first.pool, wood)[1].alphaTest).toBe(first.leaves.alphaTest);
    expect(materialFor(first.pool, wood)[0].map).toBe(first.texture);
    expect(first.bark.color.getHex()).toBe(0x96735c);
    const legacyGeometry = first.pool._groups.get(legacy.key).instancedMesh.geometry;
    const woodGeometry = first.pool._groups.get(wood.key).instancedMesh.geometry;
    expect(woodGeometry.getAttribute('position').array).toEqual(
      legacyGeometry.getAttribute('position').array
    );
    expect(woodGeometry.getAttribute('uv').array).toEqual(legacyGeometry.getAttribute('uv').array);
    const saved = await first.pool.snapshotPlacements();
    expect(
      saved.filter((entry) => entry.variantKey === HEARTHFOLD_SHELF_FINISHES.wood.variantKey)
    ).toHaveLength(2);
    const second = makePool();
    try {
      await second.pool.restorePlacements(saved);
      expect(await second.pool.snapshotPlacements()).toEqual(saved);
    } finally {
      first.pool.dispose();
      second.pool.dispose();
    }
  });

  test('unknown shelf finishes fail explicitly rather than silently turning green', async () => {
    const { pool } = makePool();
    try {
      await expect(
        pool.addPlaceable({
          ...placement('town'),
          modelKey: HEARTHFOLD_VILLAGE_SHOP_KIT.shelves,
          variantKey: 'hearthfold-shelf-finish-rainbow',
          type: 'structure',
          persistedScale: { x: 1, y: 1, z: 1 },
        })
      ).rejects.toThrow(/shelf finish/i);
    } finally {
      pool.dispose();
    }
  });

  test('shelf paint owns its shader colors and retains exotic opacity and glow', async () => {
    const { pool, leaves } = makePool();
    try {
      const shelf = (finish, gridX) => ({
        ...placement('feywildBloom', gridX),
        modelKey: HEARTHFOLD_VILLAGE_SHOP_KIT.shelves,
        variantKey: finish.variantKey,
        appearanceVariant: 2,
        type: 'structure',
        renderProfile: 'model',
        persistedScale: { x: 1, y: 1, z: 1 },
      });
      const wood = await pool.addPlaceable(shelf(HEARTHFOLD_SHELF_FINISHES.wood, 1));
      const blue = await pool.addPlaceable(shelf(HEARTHFOLD_SHELF_FINISHES.blue, 2));
      const compiled = [wood, blue].map((handle) => {
        const material = materialFor(pool, handle)[1];
        const shader = {
          vertexShader: '#include <begin_vertex>',
          fragmentShader: '#include <map_fragment>',
          uniforms: {},
        };
        material.onBeforeCompile(shader, null);
        expect(material.opacity).toBe(0.75);
        expect(material.alphaTest).toBe(leaves.alphaTest * 0.75);
        expect(material.emissiveIntensity).toBe(0.16);
        return shader;
      });
      expect(compiled[0].uniforms.uShelfPaintColor.value).not.toBe(
        compiled[1].uniforms.uShelfPaintColor.value
      );
      expect(compiled[0].uniforms.uShelfPaintColor.value.getHex()).toBe(
        HEARTHFOLD_SHELF_FINISHES.wood.color
      );
      expect(compiled[1].uniforms.uShelfPaintColor.value.getHex()).toBe(
        HEARTHFOLD_SHELF_FINISHES.blue.color
      );
      expect(leaves.opacity).toBe(1);
      expect(leaves.emissiveIntensity).toBe(1);
    } finally {
      pool.dispose();
    }
  });

  test('glowing mushrooms use owned emissive materials and scale with the map grid', async () => {
    const { pool, gameManager, bark, leaves, texture } = makePool();
    gameManager.spatial.tileWorldSize = 0.8;
    const handle = await pool.addPlaceable({
      ...placement('fungalGrove'),
      modelKey: 'mushroom-glow',
      placeableId: 'mushroom-glow',
    });
    const materials = materialFor(pool, handle);
    expect(materials.every((material) => material.emissiveIntensity > 0)).toBe(true);
    expect(materials.every((material) => material.emissiveMap === texture)).toBe(true);
    expect(bark.emissive.getHex()).toBe(0);
    expect(leaves.emissive.getHex()).toBe(0);
    expect(pool._metadata.get(handle.key).get(handle.index).scale).toEqual({
      x: 0.8,
      y: 0.8,
      z: 0.8,
    });
  });

  test('untextured cavern formations stay readable without changing cached source materials', async () => {
    const { pool, bark, leaves } = makePool();
    bark.map = null;
    leaves.map = null;
    bark.color.setHex(0x4c463f);
    leaves.color.setHex(0x393836);
    const handle = await pool.addPlaceable({
      ...placement('cavern'),
      modelKey: 'source-cave-stalagmite',
      placeableId: 'source-cave-stalagmite',
    });
    const materials = materialFor(pool, handle);
    expect(materials[0].color.r).toBeGreaterThan(bark.color.r);
    expect(materials[1].color.g).toBeGreaterThan(leaves.color.g);
    expect(bark.color.getHex()).toBe(0x4c463f);
    expect(leaves.color.getHex()).toBe(0x393836);
  });

  test('textured cavern formations keep their stone detail without overbrightening the map', async () => {
    const { pool, bark, leaves, texture } = makePool();
    const handle = await pool.addPlaceable({
      ...placement('cavern'),
      modelKey: 'source-cave-stalagmite',
      placeableId: 'source-cave-stalagmite',
    });
    const materials = materialFor(pool, handle);
    expect(materials[0].map).toBe(texture);
    expect(materials[0].color.equals(bark.color)).toBe(true);
    expect(materials[1].color.equals(leaves.color)).toBe(true);
  });

  test('a model rests on a below-zero underground floor using its actual support anchor', async () => {
    const { pool, gameManager, model } = makePool();
    model.position.y = 0.75;
    model.updateMatrixWorld(true);
    gameManager.getTerrainHeight = () => -2;
    const handle = await pool.addPlaceable(placement('crystalSpires'));
    const group = pool._groups.get(handle.key);
    const matrix = new Matrix4();
    group.instancedMesh.getMatrixAt(handle.index, matrix);
    group.instancedMesh.geometry.computeBoundingBox();
    const bounds = group.instancedMesh.geometry.boundingBox.clone().applyMatrix4(matrix);

    expect(bounds.min.y).toBeCloseTo(-1, 6);
    gameManager.getTerrainHeight = () => -4;
    await pool.resyncHeights();
    group.instancedMesh.getMatrixAt(handle.index, matrix);
    bounds.copy(group.instancedMesh.geometry.boundingBox).applyMatrix4(matrix);
    expect(bounds.min.y).toBeCloseTo(-2, 6);
  });

  test('Arcane models have isolated translucent materials without changing cached assets', async () => {
    const { pool, bark, leaves, texture } = makePool();
    const handle = await pool.addPlaceable(placement('arcaneLeyNexus'));
    const materials = materialFor(pool, handle);

    expect(materials[0]).not.toBe(bark);
    expect(materials[1]).not.toBe(leaves);
    for (const material of materials) {
      expect(material.transparent).toBe(true);
      expect(material.opacity).toBeGreaterThan(0);
      expect(material.opacity).toBeLessThan(1);
      expect(material.map).toBe(texture);
      expect(material.customProgramCacheKey()).toContain('exotic-map-luma');
    }
    expect(bark.opacity).toBe(1);
    expect(leaves.opacity).toBe(1);
    expect(bark.color.getHex()).toBe(0x96735c);
    expect(leaves.color.getHex()).toBe(0x8abb55);
  });

  test('Astral models retain natural texture and diffuse colors with varying transparency', async () => {
    const { pool, bark, leaves } = makePool();
    const handle = await pool.addPlaceable(placement('astralPlateau'));
    const materials = materialFor(pool, handle);

    expect(materials[0].color.equals(bark.color)).toBe(true);
    expect(materials[1].color.equals(leaves.color)).toBe(true);
    expect(materials[1].map).toBe(leaves.map);
    expect(materials[1].opacity).toBeLessThan(1);
    expect(materials[1].customProgramCacheKey()).not.toContain('exotic-map-luma');
  });

  test('ordinary and exotic instances never share appearance groups or cached material state', async () => {
    const { pool, leaves } = makePool();
    const exotic = await pool.addPlaceable(placement('bloodMarsh'));
    const ordinary = await pool.addPlaceable(placement('grassland'));

    expect(exotic.key).not.toBe(ordinary.key);
    const normalLeaves = materialFor(pool, ordinary)[1];
    expect(normalLeaves.color.equals(leaves.color)).toBe(true);
    expect(normalLeaves.opacity).toBe(1);
    expect(normalLeaves.transparent).toBe(false);
    expect(normalLeaves.customProgramCacheKey()).not.toContain('exotic-map-luma');
  });

  test('captures the generated biome before awaiting a model load', async () => {
    const { pool, gameManager, model } = makePool();
    let release;
    const loading = new Promise((resolve) => {
      release = resolve;
    });
    gameManager.terrainEngine.biomeKey = 'arcaneLeyNexus';
    gameManager.modelAssetCache.getModel.mockReturnValue(loading);
    const pending = pool.addPlaceable({ ...placement(undefined) });
    gameManager.terrainEngine.biomeKey = 'grassland';
    release(model);

    const handle = await pending;
    expect(pool._groups.get(handle.key).appearance.biomeKey).toBe('arcaneLeyNexus');
    expect(materialFor(pool, handle)[1].opacity).toBeLessThan(1);
  });

  test('capacity expansion preserves magical materials and shadow state', async () => {
    const { pool } = makePool(1);
    const first = await pool.addPlaceable(placement('crystalSpires'));
    const originalMaterial = materialFor(pool, first);
    const second = await pool.addPlaceable(placement('crystalSpires'));
    const group = pool._groups.get(second.key);

    expect(first.key).toBe(second.key);
    expect(group.capacity).toBe(2);
    expect(group.instancedMesh.material).toBe(originalMaterial);
    expect(group.instancedMesh.material[1].opacity).toBeLessThan(1);
    expect(group.instancedMesh.castShadow).toBe(false);
  });

  test.each(['purgeAll', 'fullReset', 'dispose'])(
    'crystal depth follows growth, height changes and %s cleanup',
    async (operation) => {
      const { pool, bark, leaves, model, scene } = makePool(1);
      model.geometry.clearGroups();
      model.geometry.addGroup(0, model.geometry.index.count, 0);
      const first = await pool.addPlaceable({
        ...placement('crystalSpires'),
        modelKey: 'source-cave-stalagmite',
        placeableId: 'source-cave-stalagmite',
      });
      const group = pool._groups.get(first.key);
      const original = group.instancedMesh;
      const depth = group.depthPrepass;
      const materialDispose = jest.spyOn(depth.material, 'dispose');
      const meshDispose = jest.spyOn(depth, 'dispose');
      const sourceDisposals = [jest.spyOn(bark, 'dispose'), jest.spyOn(leaves, 'dispose')];
      depth.computeBoundingSphere();

      await pool.addPlaceable({
        ...placement('crystalSpires'),
        modelKey: 'source-cave-stalagmite',
        placeableId: 'source-cave-stalagmite',
      });
      expect(group.instancedMesh).not.toBe(original);
      expect(depth.parent).toBe(group.instancedMesh);
      expect(depth.instanceMatrix).toBe(group.instancedMesh.instanceMatrix);
      expect(depth.count).toBe(2);
      expect(depth.boundingSphere).toBeNull();
      scene.updateMatrixWorld(true);
      const ray = new Raycaster(new Vector3(1.5, 0.5, -5), new Vector3(0, 0, 1));
      const hits = ray.intersectObject(group.instancedMesh, true);
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.every(({ object }) => object === group.instancedMesh)).toBe(true);
      depth.computeBoundingSphere();
      await pool.resyncHeights();
      expect(depth.boundingSphere).toBeNull();

      pool.clearAll();
      expect(depth.count).toBe(0);
      await pool[operation]();
      expect(materialDispose).toHaveBeenCalledTimes(1);
      expect(meshDispose).toHaveBeenCalledTimes(1);
      expect(depth.parent).toBeNull();
      for (const dispose of sourceDisposals) expect(dispose).not.toHaveBeenCalled();
    }
  );

  test('depth prepass is limited to Crystal Spires cave formations', async () => {
    const { pool } = makePool();
    const cavern = await pool.addPlaceable({
      ...placement('cavern'),
      modelKey: 'source-cave-stalagmite',
      placeableId: 'source-cave-stalagmite',
    });
    const tree = await pool.addPlaceable(placement('crystalSpires'));
    const column = await pool.addPlaceable({
      ...placement('crystalSpires'),
      modelKey: 'source-cave-column',
      placeableId: 'source-cave-column',
    });
    expect(pool._groups.get(cavern.key).depthPrepass).toBeNull();
    expect(pool._groups.get(tree.key).depthPrepass).toBeNull();
    expect(pool._groups.get(column.key).depthPrepass).not.toBeNull();
    pool.purgeAll();
  });

  test('purging disposes owned material arrays without disposing cached source materials', async () => {
    const { pool, bark, leaves } = makePool();
    const sourceDisposals = [jest.spyOn(bark, 'dispose'), jest.spyOn(leaves, 'dispose')];
    const handle = await pool.addPlaceable(placement('arcaneLeyNexus'));
    const ownedDisposals = materialFor(pool, handle).map((material) =>
      jest.spyOn(material, 'dispose')
    );
    pool.purgeAll();

    for (const dispose of ownedDisposals) expect(dispose).toHaveBeenCalledTimes(1);
    for (const dispose of sourceDisposals) expect(dispose).not.toHaveBeenCalled();
  });

  test('saved logical placements preserve deleted trees, effective appearances and resolved scales', async () => {
    const first = makePool();
    const removed = placement(undefined, 1);
    const kept = {
      ...placement('arcaneLeyNexus', 2),
      persistedScale: { x: 0.4, y: 0.7, z: 0.5 },
      heightOffset: 0.03,
    };
    await Promise.all([first.pool.addPlaceable(removed), first.pool.addPlaceable(kept)]);
    first.pool.removePlaceable(removed);
    const saved = await first.pool.snapshotPlacements();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      gridX: 2,
      biomeKey: 'arcaneLeyNexus',
      biomeSeed: 42,
      modelKey: 'common-broadleaf-1',
      variantKey: 'tree-green-deciduous',
      persistedScale: kept.persistedScale,
      heightOffset: 0.03,
    });
    const second = makePool();
    await second.pool.restorePlacements(saved);
    expect(await second.pool.snapshotPlacements()).toEqual(saved);
  });

  test('grid removal hides plant instances and preserves buildings and neighboring cells', async () => {
    const { pool } = makePool();
    const plant = placement('grassland', 1);
    const handle = await pool.addPlaceable(plant);
    await pool.addPlaceable({ ...placement('grassland', 1), type: 'structure' });
    await pool.addPlaceable(placement('grassland', 2));
    expect(pool.removePlantsAt(1, 2)).toBe(1);
    expect(pool.removePlantsAt(1, 2)).toBe(0);
    const saved = await pool.snapshotPlacements();
    expect(saved).toHaveLength(2);
    expect(saved.some((entry) => entry.type === 'structure' && entry.gridX === 1)).toBe(true);
    expect(saved.some((entry) => entry.type === 'plant' && entry.gridX === 2)).toBe(true);
    const group = pool._groups.get(handle.key);
    const matrix = group.instancedMesh.instanceMatrix.array.slice(
      handle.index * 16,
      (handle.index + 1) * 16
    );
    expect(matrix[0]).toBe(0);
    expect(matrix[5]).toBe(0);
    expect(matrix[10]).toBe(0);
  });
});
