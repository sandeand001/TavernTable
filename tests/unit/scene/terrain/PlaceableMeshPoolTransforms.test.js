import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Scene,
  Vector3,
} from 'three';
import * as three from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { getBiomeSceneryAsset } from '../../../../src/config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_CARGO_PLANKS } from '../../../../src/config/assets/HearthfoldVillageAssets.js';
import {
  HEARTHFOLD_CAVE_GRID_LINE_OFFSET,
  HEARTHFOLD_GENERATION_BIOMES,
  HEARTHFOLD_SCENERY_ASSETS,
} from '../../../../src/config/assets/HearthfoldAssets.js';
import { normalizeBiomeGenerationChoices } from '../../../../src/config/biome/BiomeGenerationFamilies.js';
import { PlaceableMeshPool } from '../../../../src/scene/terrain/PlaceableMeshPool.js';
import { ThreeSceneManager } from '../../../../src/scene/ThreeSceneManager.js';
import { createPlaceableModelGeometry } from '../../../../src/scene/terrain/placeableModelGeometry.js';
import { prepareBiomePlacements } from '../../../../src/scene/terrain/PrepareBiomePlacements.js';
import ModelAssetCache from '../../../../src/core/ModelAssetCache.js';
import { decryptProtectedAsset } from '../../../../src/core/ProtectedAsset.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { expandHearthfoldWallStoreys } from '../../../../src/terrain/flora/BiomePopulation.js';
import { installHumanoidAssetFiles } from '../../../helpers/humanoid-fixture.js';
import { loadProtectedAssetKeys } from '../../../../tools/cloud/protected-assets.js';
import { mappedWindowView } from '../../../../src/campaigns/CampaignLogicalPassages.js';
import { createInteriorExteriorWalls } from '../../../../src/campaigns/InteriorExteriorWalls.js';
import { buildExteriorCavernWallGeometry } from '../../../../src/scene/terrain/ExteriorCavernWallView.js';
import { pointInsideSolid } from '../../../../src/terrain/ConvexGeometry.js';
import { hearthfoldTimberFloorPlacements } from '../../../../src/terrain/generation/HearthfoldPlacements.js';
import { hearthfoldCityDefenceInteriorPlan } from '../../../../src/campaigns/HearthfoldCityDefencePlans.js';
import { interiorStairLayout } from '../../../../src/campaigns/InteriorStairGeometry.js';

test('native timber skins preserve a real round stair opening and its supported bounding-square corners', () => {
  const plan = hearthfoldCityDefenceInteriorPlan('cityGuardhouse');
  const opening = interiorStairLayout(plan, plan.connections[0]).upperOpening;
  const map = {
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
      geometry: {
        volumes: [
          {
            operation: 'subtract',
            throughTerrain: true,
            bounds: { min: opening.min, max: opening.max },
            shape: opening.shape,
          },
        ],
      },
    },
  };
  const baseGeometry = new three.BoxGeometry(1, 0.1, 1).translate(0.5, -0.05, -0.5);
  const original = baseGeometry.getAttribute('position').array.slice();
  const material = new three.MeshStandardMaterial(),
    source = new three.Group();
  source.add(new three.Mesh(baseGeometry, material));
  const meshes = hearthfoldTimberFloorPlacements(map).map((placement) => {
    const prepared = createPlaceableModelGeometry(three, source, placement.modelKey);
    const mesh = new three.Mesh(prepared.geometry, prepared.material);
    mesh.position.set(
      placement.gridX + 0.5 + placement.gridOffsetX,
      placement.heightOffset,
      placement.gridY + 0.5 + placement.gridOffsetY
    );
    mesh.scale.set(
      placement.persistedScale.x,
      placement.persistedScale.y,
      placement.persistedScale.z
    );
    mesh.updateMatrixWorld(true);
    return mesh;
  });
  try {
    const hit = (x, z) =>
      new three.Raycaster(
        new three.Vector3(x / 5, 1, z / 5),
        new three.Vector3(0, -1, 0)
      ).intersectObjects(meshes);
    const cx = (opening.min.x + opening.max.x) / 2,
      cz = (opening.min.z + opening.max.z) / 2;
    expect(hit(cx, cz)).toHaveLength(0);
    expect(hit(opening.min.x + 0.1, opening.min.z + 0.1).length).toBeGreaterThan(0);
    expect(hit(cx + 3.1, cz).length).toBeGreaterThan(0);
    expect(baseGeometry.getAttribute('position').array).toEqual(original);
  } finally {
    meshes.forEach((mesh) => mesh.geometry.dispose());
    baseGeometry.dispose();
    material.dispose();
  }
});

test('material-split static furniture preserves optional water UVs and normalized colour data', () => {
  const waterGeometry = new three.PlaneGeometry(1, 1);
  const woodGeometry = new three.BoxGeometry(1, 1, 1);
  const count = waterGeometry.attributes.position.count;
  const colors = new Uint16Array(count * 4);
  for (let index = 0; index < count; index++) colors.set([65535, 32768, 0, 45000], index * 4);
  waterGeometry.setAttribute('color', new three.BufferAttribute(colors, 4, true));
  for (const channel of [1, 2, 3])
    waterGeometry.setAttribute(
      `uv${channel}`,
      new three.Float32BufferAttribute(new Float32Array(count * 2).fill(channel / 4), 2)
    );
  const waterMaterial = new three.MeshStandardMaterial({
    transparent: true,
    opacity: 0.72,
    vertexColors: true,
  });
  const woodMaterial = new three.MeshStandardMaterial({ color: 0x846040 });
  const root = new three.Group();
  root.add(
    new three.Mesh(waterGeometry, waterMaterial),
    new three.Mesh(woodGeometry, woodMaterial)
  );
  const prepared = createPlaceableModelGeometry(three, root);
  try {
    const water = prepared.geometry.groups[0],
      wood = prepared.geometry.groups[1];
    const color = prepared.geometry.attributes.color;
    expect(prepared.material[water.materialIndex].transparent).toBe(true);
    expect(prepared.material[water.materialIndex].opacity).toBe(0.72);
    expect(prepared.material[wood.materialIndex].vertexColors).toBe(false);
    expect(color.normalized).toBe(true);
    expect(color.getY(water.start)).toBeCloseTo(32768 / 65535, 6);
    expect(color.getW(water.start)).toBeCloseTo(45000 / 65535, 6);
    expect(color.getX(wood.start)).toBe(1);
    expect(color.getW(wood.start)).toBe(1);
    for (const channel of [1, 2, 3]) {
      const uv = prepared.geometry.getAttribute(`uv${channel}`);
      expect(uv.getX(water.start)).toBe(channel / 4);
      expect(uv.getX(wood.start)).toBe(0);
    }
    expect(water.count + wood.count).toBe(prepared.geometry.attributes.position.count);
    expect(woodGeometry.attributes.color).toBeUndefined();
  } finally {
    prepared.geometry.dispose();
    waterGeometry.dispose();
    woodGeometry.dispose();
    waterMaterial.dispose();
    woodMaterial.dispose();
  }
});

function preparationFixture() {
  const model = new Mesh(new BoxGeometry(0.5, 2, 0.5), new MeshStandardMaterial());
  model.position.y = 1;
  const liveScene = new Scene();
  const marker = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
  liveScene.add(marker);
  const gameManager = {
    threeSceneManager: { scene: liveScene },
    modelAssetCache: { getModel: jest.fn(async () => model) },
    spatial: {
      tileWorldSize: 1,
      elevationUnit: 0.5,
      gridToWorld: (x, y) => ({ x, y: 0, z: y }),
    },
  };
  const plan = {
    biomeKey: 'forestTemperate',
    seed: 42,
    heights: Array.from({ length: 5 }, () => Array(5).fill(2)),
    placements: [
      {
        type: 'plant',
        modelKey: 'common-broadleaf-1',
        variantKey: 'tree-green-deciduous',
        placeableId: 'tree-green-deciduous',
        generatedBiome: true,
        biomeKey: 'forestTemperate',
        biomeSeed: 42,
        gridX: 2,
        gridY: 2,
      },
    ],
  };
  return { gameManager, liveScene, marker, model, plan };
}

async function hearthfoldModelCache() {
  const cache = new ModelAssetCache();
  const keys = await loadProtectedAssetKeys(
    path.resolve('.'),
    process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
  );
  const key = keys.get('hearthfold-v1');
  if (!key) throw new Error('The Hearthfold pilot test key is unavailable');
  cache.setThree(three);
  cache.setProtectedAssetKeyProvider(async () => key);
  cache.loadProtectedGltf = async (id, descriptor) => {
    const encrypted = Uint8Array.from(fs.readFileSync(path.resolve(descriptor.path)));
    const plaintext = await decryptProtectedAsset({
      encrypted,
      key,
      keyId: descriptor.protectedKeyId,
      assetId: descriptor.protectedAssetId ?? id,
      crypto: webcrypto,
    });
    const bytes = Uint8Array.from(new Uint8Array(plaintext));
    return new GLTFLoader().parseAsync(bytes.buffer, '');
  };
  return cache;
}

describe('Instanced model transforms', () => {
  const protectedTest = process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE ? test : test.skip;

  test('visual cutaways do not erase the physical cover snapshot of a wall fixture', async () => {
    const { gameManager, model } = preparationFixture();
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => 0;
    const pool = new PlaceableMeshPool({ gameManager });
    try {
      const handle = await pool.addPlaceable(
        {
          type: 'structure',
          modelKey: 'hearthfold-cottage-table',
          renderProfile: 'model',
          gridX: 2,
          gridY: 2,
          heightOffset: 1 / 3,
          persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
        },
        { strict: true }
      );
      const before = pool.targetingCoverBounds();
      await pool.resyncHeights();
      expect(pool.targetingCoverBounds()).toEqual(before);
      const mesh = pool._groups.get(handle.key).instancedMesh;
      mesh.setMatrixAt(handle.index, new three.Matrix4().makeScale(0, 0, 0));
      expect(pool.targetingCoverBounds()).toEqual(before);
    } finally {
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test.each([
    ['building', { building: { ownerMapId: 'outside', structureId: 'workshop', floor: 0 } }],
    ['castle', { castleRoom: true }],
  ])(
    'native %s floors retain measured scenery visibility without logical passages',
    async (_, map) => {
      const { gameManager, model } = preparationFixture();
      gameManager.is3DModeActive = () => true;
      gameManager.getTerrainHeight = () => 0;
      gameManager.campaignMapId = 'native-floor';
      gameManager.campaignWorld = {
        getLogicalPassages: () => [],
        getMap: () => map,
      };
      const pool = new PlaceableMeshPool({ gameManager });
      try {
        await pool.addPlaceable(
          {
            type: 'structure',
            modelKey: 'hearthfold-cottage-table',
            renderProfile: 'model',
            gridX: 2,
            gridY: 2,
            persistedScale: { x: 1, y: 1, z: 1 },
          },
          { strict: true }
        );
        expect(pool.snapshotVisibilityModels()).toEqual([
          expect.objectContaining({
            modelKey: 'hearthfold-cottage-table',
            bounds: expect.any(Object),
          }),
        ]);
      } finally {
        pool.dispose();
        model.geometry.dispose();
        model.material.dispose();
      }
    }
  );

  test('fitted village panes put the actual glazing in the opening and do not cast an opaque window shadow', async () => {
    const geometry = new BoxGeometry(0.8, 1, 0.008).translate(0, 0.735, -0.157);
    const material = new MeshStandardMaterial();
    const root = new Group();
    root.scale.setScalar(0.5);
    root.add(new Mesh(geometry, material));
    root.updateMatrixWorld(true);
    const key = 'hearthfold-village-window-longhouse-0';
    const prepared = createPlaceableModelGeometry(three, root, key);
    const { gameManager, model } = preparationFixture();
    gameManager.modelAssetCache.getModel = async () => root;
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => 0;
    const pool = new PlaceableMeshPool({ gameManager });
    try {
      prepared.geometry.computeBoundingBox();
      const bounds = prepared.geometry.boundingBox.clone();
      bounds.min.multiplyScalar(20 / 3);
      bounds.max.multiplyScalar(20 / 3);
      expect(bounds.max.x - bounds.min.x).toBeCloseTo(2.6);
      expect(bounds.max.y - bounds.min.y).toBeCloseTo(8 / 3);
      expect(bounds.min.y).toBeCloseTo(0);
      expect((bounds.min.z + bounds.max.z) / 2).toBeCloseTo(0);
      const handle = await pool.addPlaceable(
        {
          type: 'path',
          modelKey: key,
          renderProfile: 'model',
          gridX: 2,
          gridY: 2,
          persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
        },
        { strict: true }
      );
      expect(pool._groups.get(handle.key).instancedMesh.castShadow).toBe(false);
    } finally {
      pool.dispose();
      prepared.geometry.dispose();
      geometry.dispose();
      material.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test('authored rotor instances animate around their own pivots without changing saved placements or cached poses', async () => {
    const { gameManager, model } = preparationFixture();
    const callbacks = new Set();
    const source = new Group();
    source.scale.setScalar(0.5);
    const body = new Mesh(new BoxGeometry(8, 5, 8), new MeshStandardMaterial());
    body.name = 'HF_Vil_Building_Windmill_01';
    body.position.set(0.5, 0, -0.25);
    const rotor = new Mesh(new BoxGeometry(2, 0.2, 0.1), new MeshStandardMaterial());
    rotor.name = 'HF_Vil_Building_Windmill_01_Sails';
    rotor.position.set(2, 3, 4);
    body.add(rotor);
    source.add(body);
    source.animations = [
      new three.AnimationClip('Loop', 2, [
        new three.QuaternionKeyframeTrack(
          `${rotor.name}.quaternion`,
          [0, 2],
          [0, 0, 0, 1, 0, 0, 1, 0]
        ),
      ]),
    ];
    source.updateMatrixWorld(true);
    const pivot = rotor.getWorldPosition(new Vector3());
    gameManager.modelAssetCache.getModel = jest.fn(async () => source);
    gameManager.threeSceneManager.addAnimationCallback = (callback) => {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    };
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => 0;
    const pool = new PlaceableMeshPool({ gameManager, initialCapacity: 1, maxCapacity: 4 });
    try {
      const handles = [];
      for (const [gridX, angleRadians] of [
        [1, 0],
        [3, Math.PI / 2],
      ]) {
        handles.push(
          await pool.addPlaceable(
            {
              type: 'path',
              modelKey: 'hearthfold-windmill-sails',
              renderProfile: 'model',
              gridX,
              gridY: 2,
              angleRadians,
              heightOffset: 0.4,
              persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
            },
            { strict: true }
          )
        );
      }
      const saved = await pool.snapshotPlacements();
      const matrices = () =>
        handles.map((handle) => {
          const matrix = new three.Matrix4();
          pool._groups.get(handle.key).instancedMesh.getMatrixAt(handle.index, matrix);
          return matrix;
        });
      const before = matrices();
      expect(callbacks.size).toBe(1);
      for (const callback of callbacks) callback(500);
      for (const [index, matrix] of matrices().entries()) {
        expect(
          pivot.clone().applyMatrix4(matrix).distanceTo(pivot.clone().applyMatrix4(before[index]))
        ).toBeLessThan(1e-5);
        expect(
          new Vector3(1, 0, 0)
            .transformDirection(matrix)
            .distanceTo(new Vector3(1, 0, 0).transformDirection(before[index]))
        ).toBeGreaterThan(0.5);
      }
      expect(await pool.snapshotPlacements()).toEqual(saved);
      expect(rotor.quaternion.toArray()).toEqual([0, 0, 0, 1]);
      pool.clearAll();
      expect(callbacks.size).toBe(0);
      expect(pool.getStats().instances).toBe(0);
      const reopened = { ...saved[0] };
      await pool.addPlaceable(reopened, { strict: true });
      expect(callbacks.size).toBe(1);
      pool.removePlaceable(reopened);
      expect(callbacks.size).toBe(0);
    } finally {
      pool.dispose();
      for (const mesh of [model, body, rotor]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    }
    expect(callbacks.size).toBe(0);
  });

  test('native tower preparation removes the measured door leaf and roof without modifying the source', () => {
    const door = new BoxGeometry(0.2, 0.7, 0.1).translate(0.4, 0.4, 0.58);
    const frame = new BoxGeometry(0.2, 0.7, 0.1).translate(1, 0.4, 0.8);
    const roof = new BoxGeometry(0.2, 0.2, 0.1).translate(0.4, 4, 0.58);
    const geometry = mergeGeometries([door, frame, roof]);
    const before = Array.from(geometry.getAttribute('position').array);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const prepared = createPlaceableModelGeometry(three, root, 'hearthfold-watchtower-roofless');
    try {
      prepared.geometry.computeBoundingBox();
      expect(prepared.geometry.boundingBox.min.x).toBeCloseTo(0.9);
      expect(prepared.geometry.boundingBox.max.x).toBeCloseTo(1.1);
      expect(prepared.geometry.boundingBox.max.y).toBeCloseTo(0.75);
      expect(Array.from(geometry.getAttribute('position').array)).toEqual(before);
      expect(prepared.geometry.getAttribute('uv').count).toBe(
        prepared.geometry.getAttribute('position').count
      );
    } finally {
      prepared.geometry.dispose();
      for (const part of [geometry, door, frame, roof]) part.dispose();
      material.dispose();
    }
  });

  test('a cargo valley clips source roof triangles at their joint rather than stretching the model', () => {
    const geometry = new BoxGeometry(2, 0.1, 2).translate(0, 0.5, 0);
    const before = Array.from(geometry.getAttribute('position').array);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const prepared = createPlaceableModelGeometry(three, root, 'hearthfold-cargo-valley-main-west');
    try {
      const positions = prepared.geometry.getAttribute('position');
      expect(positions.count).toBeGreaterThan(0);
      for (let index = 0; index < positions.count; index++)
        expect(positions.getX(index) + positions.getZ(index)).toBeLessThanOrEqual(1e-6);
      expect(Array.from(geometry.getAttribute('position').array)).toEqual(before);
      expect(prepared.geometry.getAttribute('normal').count).toBe(positions.count);
      expect(prepared.geometry.getAttribute('uv').count).toBe(positions.count);
    } finally {
      prepared.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  test.each([
    ['hearthfold-tavern-interior-window', -0.0725],
    ['hearthfold-chapel-interior-window', 0.0105],
  ])('the %s pane faces into the room from its wall-plane pivot', (modelKey, paneDepth) => {
    const geometry = new three.PlaneGeometry(0.4, 0.8)
      .rotateY(Math.PI)
      .translate(0, 0.4, paneDepth);
    const material = new MeshStandardMaterial({ side: three.DoubleSide });
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const prepared = createPlaceableModelGeometry(three, root, modelKey);
    try {
      prepared.geometry.computeBoundingBox();
      const bounds = prepared.geometry.boundingBox;
      expect((bounds.min.z + bounds.max.z) / 2).toBeCloseTo(0);
      expect(prepared.geometry.getAttribute('normal').getZ(0)).toBeCloseTo(1);
      expect(prepared.supportBounds.getCenter(new Vector3()).z).toBeCloseTo(0);
      expect(prepared.sightBounds.getCenter(new Vector3()).z).toBeCloseTo(0);
    } finally {
      prepared.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  test('chapel interior trim is shallow without shrinking the window face', () => {
    const geometry = new BoxGeometry(0.8, 1.4, 0.2).translate(0, 0.7, 0.0105);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const prepared = createPlaceableModelGeometry(three, root, 'hearthfold-chapel-interior-window');
    try {
      prepared.geometry.computeBoundingBox();
      const size = prepared.geometry.boundingBox.getSize(new Vector3());
      expect(size.x).toBeCloseTo(0.8);
      expect(size.y).toBeCloseTo(1.4);
      expect(size.z).toBeCloseTo(0.1);
    } finally {
      prepared.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  protectedTest(
    'older Spire saves dress only the gallery flight and keep exact stair visibility bounds',
    async () => {
      const { gameManager, liveScene } = preparationFixture();
      gameManager.is3DModeActive = () => true;
      gameManager.getTerrainHeight = () => 0;
      const pool = new PlaceableMeshPool({ gameManager, captureVisibility: true });
      const restoreFiles = installHumanoidAssetFiles();
      // Both rooms used the very same model before the gallery was dressed.
      const modelKey = 'hearthfold-castles-dun-stairs-straight-01-491ff3fe';
      const saved = {
        modelKey,
        placeableId: modelKey,
        type: 'path',
        renderProfile: 'model',
        biomeKey: 'castle',
        gridX: 8,
        gridY: 6,
        heightOffset: -2 / 15,
        angleRadians: Math.PI,
        persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
      };
      const visit = async (room) => {
        gameManager.campaignMapId = `map-main:spire:${room}`;
        await pool.restorePlacements([saved]);
        expect(await pool.snapshotPlacements()).toEqual([saved]);
        const flights = liveScene.children.filter((m) => m.isInstancedMesh && m.visible && m.count);
        expect(flights).toHaveLength(1);
        const uv = flights[0].geometry.getAttribute('uv');
        const tones = new Set();
        for (let i = 0; i < uv.count; i++) tones.add(Math.floor(uv.getX(i) * 16));
        const models = pool.snapshotVisibilityModels();
        expect(models.map((model) => model.modelKey)).toEqual([modelKey]);
        return { tones: tones.size, models };
      };
      try {
        gameManager.modelAssetCache = await hearthfoldModelCache();
        const kitchen = await visit('cook');
        expect(kitchen.tones).toBeGreaterThan(1);
        expect(await visit('receive')).toEqual({ tones: 1, models: kitchen.models });
        expect(await visit('cook')).toEqual(kitchen);
      } finally {
        pool.dispose();
        restoreFiles();
      }
    }
  );

  protectedTest(
    'the chapel window opposite the entrance leaves no gaps in its wall opening',
    async () => {
      const restoreFiles = installHumanoidAssetFiles();
      let prepared;
      let walls;
      const wallMaterial = new MeshStandardMaterial({ side: three.DoubleSide });
      try {
        const cache = await hearthfoldModelCache();
        const modelKey = 'hearthfold-chapel-interior-window';
        const model = await cache.getModel(modelKey);
        if (!model) throw new Error('The chapel interior window model is unavailable');
        prepared = createPlaceableModelGeometry(three, model, modelKey);
        const pane = new Mesh(prepared.geometry, prepared.material);
        pane.scale.setScalar(0.8);
        pane.position.set(2.5, 0, 0.005);
        pane.updateMatrixWorld(true);
        const map = {
          id: 'chapel',
          grid: {
            cols: 10,
            rows: 8,
            tileWorldSize: 1,
            exteriorWalls: true,
            interiorMask: Array.from({ length: 8 }, () => Array(10).fill(true)),
          },
          terrain: {
            biome: 'castle',
            seed: 42,
            worldElevationUnit: 0.3,
            heights: Array.from({ length: 8 }, () => Array(10).fill(0)),
            placeables: [
              {
                modelKey,
                gridX: 2,
                gridY: 0,
                gridOffsetX: 0,
                gridOffsetY: -0.495,
                heightOffset: 0,
                angleRadians: 0,
                persistedScale: { x: 0.8, y: 0.8, z: 0.8 },
              },
            ],
          },
        };
        const end = { mapId: map.id, side: 'north', offsetFeet: 10, wallFeet: 0 };
        const passage = {
          version: 6,
          kind: 'window',
          ends: [{ mapId: 'outside', side: 'south' }, end],
          building: { ownerMapId: 'outside', apertureId: 'window' },
          window: { sillFeet: 2.5, heightFeet: 5, interior: { x: 12.5, y: 0, z: 2.5 } },
        };
        const world = {
          getMap: () => map,
          getMapGeometry: () => ({
            getVolume: () => ({
              bounds: { min: { x: 10.5, y: 2.5, z: -1 }, max: { x: 14.5, y: 7.5, z: 0 } },
            }),
          }),
        };
        const shell = createInteriorExteriorWalls(
          map,
          [{ ...end, window: mappedWindowView(world, passage, map.id) }],
          { assetPack: 'hearthfold' }
        );
        walls = buildExteriorCavernWallGeometry({
          world: { getExteriorInteriorWalls: () => shell },
          map,
          three,
        });
        const wall = new Mesh(walls, wallMaterial);
        const gaps = [];
        for (const x of Array.from({ length: 40 }, (_, index) => (index + 0.5) / 10 - 2))
          for (const y of Array.from({ length: 50 }, (_, index) => (index + 0.5) / 10 + 2.5)) {
            const ray = new three.Raycaster(
              new Vector3((12.5 + x) / 5, y / 5, 1),
              new Vector3(0, 0, -1)
            );
            if (!ray.intersectObjects([pane, wall]).length) gaps.push({ x, y });
          }
        expect(gaps).toEqual([]);
        const solidAt = (x, y) =>
          shell.cells.some((cell) =>
            pointInsideSolid(
              {
                x: x + shell.paddingFeet,
                y,
                z: shell.paddingFeet - 0.5,
              },
              { ...cell.bounds, planes: cell.planes }
            )
          );
        expect(solidAt(11.25, 7.25)).toBe(true);
        expect(solidAt(13.75, 7.25)).toBe(true);
        expect(solidAt(12.5, 4)).toBe(false);
      } finally {
        prepared?.geometry.dispose();
        walls?.dispose();
        wallMaterial.dispose();
        restoreFiles();
      }
    }
  );

  test('cottage furniture preserves its authored pivot, offset and rotation', async () => {
    const { gameManager, plan } = preparationFixture();
    plan.biomeKey = 'town';
    plan.heights = plan.heights.map((row) => row.map(() => 0));
    plan.placements = [
      {
        type: 'structure',
        modelKey: 'hearthfold-cottage-chair',
        placeableId: 'hearthfold-cottage-chair',
        gridX: 2,
        gridY: 3,
        gridOffsetX: 0.3,
        gridOffsetY: -0.2,
        angleRadians: Math.PI / 2,
        persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
      },
    ];
    const result = await prepareBiomePlacements(gameManager, plan, { captureVisibility: true });
    expect(result.placements[0]).toMatchObject({
      gridOffsetX: 0.3,
      gridOffsetY: -0.2,
      angleRadians: Math.PI / 2,
      persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
    });
    expect(result.coverBounds).toHaveLength(1);
    expect(result.coverBounds[0].min.x).toBeLessThan(2.8);
    expect(result.coverBounds[0].max.x).toBeGreaterThan(2.8);
  });

  test('plain cave floors retain the authored base without the separate stones', () => {
    const base = new BoxGeometry(2, 0.2, 2).translate(0, 0.1, 0);
    const stone = new BoxGeometry(0.3, 0.3, 0.3).translate(0.4, 0.35, 0.3);
    const geometry = mergeGeometries([base, stone]);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const plain = createPlaceableModelGeometry(three, root, 'hearthfold-cave-floor-a-plain');
    try {
      plain.geometry.computeBoundingBox();
      expect(plain.geometry.boundingBox.min.x).toBeCloseTo(-1);
      expect(plain.geometry.boundingBox.max.x).toBeCloseTo(1);
      expect(plain.geometry.boundingBox.max.y).toBeCloseTo(0.2);
      expect(plain.geometry.getAttribute('uv')).toBeDefined();
    } finally {
      plain.geometry.dispose();
      geometry.dispose();
      base.dispose();
      stone.dispose();
      material.dispose();
    }
  });

  test('the smithy roof and open interior split the authored model without losing texture coordinates', () => {
    const root = new Mesh(new BoxGeometry(2, 4, 2).translate(0, 2, 0), new MeshStandardMaterial());
    root.updateMatrixWorld(true);
    const base = createPlaceableModelGeometry(three, root, 'hearthfold-smithy-base');
    const roof = createPlaceableModelGeometry(three, root, 'hearthfold-smithy-roof');
    try {
      base.geometry.computeBoundingBox();
      roof.geometry.computeBoundingBox();
      expect(base.geometry.boundingBox.min.y).toBeCloseTo(0);
      expect(base.geometry.boundingBox.max.y).toBeCloseTo(1.35);
      expect(roof.geometry.boundingBox.min.y).toBeCloseTo(1.35);
      expect(roof.geometry.boundingBox.max.y).toBeCloseTo(4);
      expect(base.geometry.getAttribute('uv')).toBeDefined();
      expect(roof.geometry.getAttribute('uv')).toBeDefined();
    } finally {
      base.geometry.dispose();
      roof.geometry.dispose();
      root.geometry.dispose();
      root.material.dispose();
    }
  });

  test('Dungeon floor tiles retain texture coordinates while staying below grid and actors', () => {
    const root = new Mesh(new BoxGeometry(2, 0.2, 2), new MeshStandardMaterial());
    root.updateMatrixWorld(true);
    const tile = createPlaceableModelGeometry(three, root, 'hearthfold-dungeon-floor');
    try {
      tile.geometry.computeBoundingBox();
      expect(tile.geometry.boundingBox.min.y).toBeCloseTo(0);
      expect(tile.geometry.boundingBox.max.y).toBeCloseTo(0);
      expect(tile.geometry.getAttribute('uv')).toBeDefined();
    } finally {
      tile.geometry.dispose();
      root.geometry.dispose();
      root.material.dispose();
    }
  });

  test('the chapel floor has one flattened surface instead of overlapping top and bottom faces', () => {
    const material = new MeshStandardMaterial({ side: three.DoubleSide });
    const root = new Mesh(new BoxGeometry(1, 0.2, 1), material);
    root.updateMatrixWorld(true);
    const tile = createPlaceableModelGeometry(three, root, 'hearthfold-chapel-interior-floor');
    const floor = new Mesh(tile.geometry, material);
    floor.updateMatrixWorld(true);
    try {
      const ray = new three.Raycaster(new Vector3(0.17, 1, 0.21), new Vector3(0, -1, 0));
      expect(ray.intersectObject(floor)).toHaveLength(1);
      expect(tile.geometry.getAttribute('uv')).toBeDefined();
    } finally {
      tile.geometry.dispose();
      root.geometry.dispose();
      material.dispose();
    }
  });

  test('the cargo floor flattens only its planks, not lower joists or raised nail heads', () => {
    const boards = new BoxGeometry(1, 0.02, 1).translate(0.5, -0.006, -0.5);
    const joist = new BoxGeometry(0.15, 0.02, 1).translate(0.75, -0.028, -0.5);
    const nail = new BoxGeometry(0.01, 0.0065, 0.01).translate(0.33, 0.00525, -0.03);
    const geometry = mergeGeometries([boards, joist, nail]);
    const material = new MeshStandardMaterial({ side: three.DoubleSide });
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const tile = createPlaceableModelGeometry(three, root, 'hearthfold-cargo-interior-floor');
    const floor = new Mesh(tile.geometry, material);
    floor.updateMatrixWorld(true);
    try {
      for (const [x, z] of [
        [0.13, -0.37],
        [0.73, -0.37],
        [0.93, -0.37],
        [0.33, -0.03],
      ]) {
        const ray = new three.Raycaster(new Vector3(x, 1, z), new Vector3(0, -1, 0));
        expect(ray.intersectObject(floor)).toHaveLength(1);
      }
      expect(tile.geometry.getAttribute('uv')).toBeDefined();
    } finally {
      tile.geometry.dispose();
      for (const part of [geometry, boards, joist, nail]) part.dispose();
      material.dispose();
    }
  });

  test.each([
    [0, 4],
    [3, 2],
    [7, 1],
  ])(
    'cargo plank strip %s/%s keeps its true cropped footprint and one surface',
    (row, quarters) => {
      const boards = new BoxGeometry(1, 0.02, 1).translate(0.5, -0.006, -0.5);
      const joist = new BoxGeometry(0.15, 0.02, 1).translate(0.75, -0.028, -0.5);
      const nail = new BoxGeometry(0.01, 0.0065, 0.01).translate(0.33, 0.00525, -0.03);
      const geometry = mergeGeometries([boards, joist, nail]);
      const material = new MeshStandardMaterial({ side: three.DoubleSide });
      const root = new Mesh(geometry, material);
      root.updateMatrixWorld(true);
      const tile = createPlaceableModelGeometry(
        three,
        root,
        HEARTHFOLD_CARGO_PLANKS[row][quarters - 1]
      );
      const mesh = new Mesh(tile.geometry, material);
      mesh.updateMatrixWorld(true);
      try {
        tile.geometry.computeBoundingBox();
        const bounds = tile.geometry.boundingBox;
        expect(bounds.min.toArray()).toEqual([0, 0, -0.125]);
        expect(bounds.max.toArray()).toEqual([quarters / 4, 0, 0]);
        const ray = new three.Raycaster(
          new Vector3((quarters / 4) * 0.47, 1, -0.0625),
          new Vector3(0, -1, 0)
        );
        expect(ray.intersectObject(mesh).length).toBe(1);
        expect(tile.geometry.getAttribute('uv')).toBeDefined();
      } finally {
        tile.geometry.dispose();
        for (const part of [geometry, boards, joist, nail]) part.dispose();
        material.dispose();
      }
    }
  );

  protectedTest.each(['forestTemperate', 'forestConifer', 'cavern'])(
    'real Hearthfold %s scenery is prepared without placeholder models',
    async (biomeKey) => {
      const restoreFiles = installHumanoidAssetFiles();
      try {
        const cache = await hearthfoldModelCache();
        const size = biomeKey === 'cavern' ? 25 : 15;
        const engine = new TerrainEngine(size, size);
        const plan = engine.planBiomeGeneration(biomeKey, {
          seed: 42,
          assetPack: 'hearthfold',
          structures: true,
        });
        const gameManager = {
          modelAssetCache: cache,
          spatial: {
            tileWorldSize: 1,
            elevationUnit: 0.3,
            gridToWorld: (x, y) => ({ x, y: 0, z: y }),
          },
        };
        const prepared = await prepareBiomePlacements(gameManager, plan, {
          captureVisibility: true,
        });
        expect(prepared.placements.length).toBeGreaterThan(0);
        expect(
          prepared.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))
        ).toBe(true);
        if (biomeKey === 'forestConifer') {
          expect(prepared.sightBounds.length).toBeGreaterThan(0);
          const treeModels = prepared.visibilityModels.filter(({ modelKey }) =>
            /^hearthfold-(pine|spruce)-/.test(modelKey)
          );
          expect(treeModels.length).toBeGreaterThan(0);
          expect(treeModels.every(({ sightBounds }) => sightBounds)).toBe(true);
          for (const asset of HEARTHFOLD_SCENERY_ASSETS.filter(
            ({ targetHeight, protectedAssetId }) =>
              Number.isFinite(targetHeight) && !protectedAssetId
          )) {
            const model = await cache.getModel(asset.id);
            const bounds = new three.Box3().setFromObject(model, true);
            expect(bounds.isEmpty()).toBe(false);
            expect(bounds.max.y - bounds.min.y).toBeCloseTo(asset.targetHeight, 3);
          }
        }
        if (biomeKey === 'cavern') {
          expect(
            prepared.placements.some(({ modelKey }) =>
              modelKey.startsWith('hearthfold-cave-floor-')
            )
          ).toBe(true);
          expect(
            prepared.placements.some(({ modelKey }) => modelKey.startsWith('hearthfold-cave-wall-'))
          ).toBe(true);
          expect(
            prepared.placements.some(({ modelKey }) => modelKey === 'hearthfold-cave-floor-ramp')
          ).toBe(false);
          expect(
            prepared.placements.some(
              ({ modelKey }) => modelKey === 'hearthfold-cave-wall-opening-aligned-cap'
            )
          ).toBe(true);
          expect(
            prepared.placements.some(({ modelKey }) =>
              modelKey.startsWith('hearthfold-cave-ledge-')
            )
          ).toBe(true);
          const tile = prepared.placements.find(
            ({ modelKey, heightOffset }) =>
              modelKey === 'hearthfold-cave-floor-a-plain' && heightOffset < 0
          );
          const ground = createPlaceableModelGeometry(
            three,
            await cache.getModel('hearthfold-cave-floor-a'),
            'hearthfold-cave-floor-a-plain'
          );
          const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
          const mesh = new three.Mesh(ground.geometry, material);
          mesh.updateMatrixWorld(true);
          try {
            ground.geometry.computeBoundingBox();
            expect(ground.geometry.boundingBox.max.y + tile.heightOffset).toBeLessThan(
              HEARTHFOLD_CAVE_GRID_LINE_OFFSET
            );
            const ray = new three.Raycaster();
            for (let x = -0.95; x <= 0.95; x += 0.1)
              for (let z = -0.95; z <= 0.95; z += 0.1) {
                ray.set(new Vector3(x, 2, z), new Vector3(0, -1, 0));
                const hit = ray.intersectObject(mesh)[0];
                expect(hit).toBeDefined();
                expect(hit.point.y + tile.heightOffset).toBeGreaterThan(0.002);
              }
          } finally {
            ground.geometry.dispose();
            material.dispose();
          }
          const seamPlan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
            seed: 2456572080,
            assetPack: 'hearthfold',
            structures: true,
          });
          const seamTiles = expandHearthfoldWallStoreys(seamPlan.placements, {
            tileWorldSize: 1,
            elevationUnit: 0.3,
            getHeight: (x, z) => seamPlan.heights[z][x],
          })
            .filter(
              (tile) =>
                tile.wallBaseLevel !== undefined &&
                tile.gridY === 1 &&
                tile.angleRadians === 0 &&
                tile.heightOffset === 0 &&
                (/wall-[ab]-full$/.test(tile.modelKey) ||
                  tile.modelKey.endsWith('opening-aligned') ||
                  tile.modelKey === 'hearthfold-cave-ledge-straight-full')
            )
            .sort((a, b) => a.gridX - b.gridX);
          const seamMaterial = new three.MeshBasicMaterial({ side: three.DoubleSide });
          const meshes = [];
          try {
            for (const tile of seamTiles) {
              const asset = getBiomeSceneryAsset(tile.modelKey);
              const root = await cache.getModel(asset.geometrySource ?? tile.modelKey);
              const preparedTile = createPlaceableModelGeometry(three, root, tile.modelKey);
              const mesh = new Mesh(preparedTile.geometry, seamMaterial);
              mesh.position.set(
                tile.gridX + 0.5 + tile.gridOffsetX,
                0,
                tile.gridY + 0.5 + tile.gridOffsetY
              );
              mesh.updateMatrixWorld(true);
              meshes.push({ tile, mesh });
            }
            let joins = 0;
            for (let index = 1; index < meshes.length; index++) {
              const left = meshes[index - 1];
              const right = meshes[index];
              if (right.tile.gridX - left.tile.gridX !== 2) continue;
              joins++;
              for (const y of [0.2, 0.5, 0.9, 1.2, 1.7]) {
                const hit = (mesh, x) =>
                  new three.Raycaster(
                    new Vector3(x, y, 3),
                    new Vector3(0, 0, -1),
                    0,
                    5
                  ).intersectObject(mesh)[0];
                const first = hit(left.mesh, right.tile.gridX - 0.01);
                const second = hit(right.mesh, right.tile.gridX + 0.01);
                expect(first).toBeDefined();
                expect(second).toBeDefined();
                expect(Math.abs(first.point.z - second.point.z)).toBeLessThan(0.08);
              }
            }
            expect(joins).toBeGreaterThanOrEqual(2);
          } finally {
            for (const { mesh } of meshes) mesh.geometry.dispose();
            seamMaterial.dispose();
          }
          for (const shape of ['inner', 'outer']) {
            const id = `hearthfold-cave-wall-corner-${shape}`;
            const root = await cache.getModel(id);
            const whole = createPlaceableModelGeometry(three, root, id);
            const halves = ['x', 'z'].map((part) =>
              createPlaceableModelGeometry(three, root, `${id}-${part}`)
            );
            const cornerMaterial = new three.MeshBasicMaterial({ side: three.DoubleSide });
            try {
              const original = new Mesh(whole.geometry, cornerMaterial);
              const split = halves.map(({ geometry }) => new Mesh(geometry, cornerMaterial));
              for (const along of [-0.75, -0.25, 0.25, 0.75])
                for (const height of [0.4, 1, 1.6])
                  for (const [axis, sign] of [
                    ['x', -1],
                    ['x', 1],
                    ['z', -1],
                    ['z', 1],
                  ]) {
                    const origin =
                      axis === 'x'
                        ? new Vector3(sign * 3, height, along)
                        : new Vector3(along, height, sign * 3);
                    const direction =
                      axis === 'x' ? new Vector3(-sign, 0, 0) : new Vector3(0, 0, -sign);
                    const ray = new three.Raycaster(origin, direction);
                    const expected = ray.intersectObject(original)[0];
                    const actual = ray
                      .intersectObjects(split)
                      .sort((a, b) => a.distance - b.distance)[0];
                    if (!expected) {
                      expect(actual).toBeUndefined();
                      continue;
                    }
                    expect(actual).toBeDefined();
                    expect(actual.distance).toBeCloseTo(expected.distance, 4);
                    expect(actual.uv.distanceTo(expected.uv)).toBeLessThan(1e-4);
                  }
            } finally {
              whole.geometry.dispose();
              for (const half of halves) half.geometry.dispose();
              cornerMaterial.dispose();
            }
          }
        }
      } finally {
        restoreFiles();
      }
    },
    30000
  );

  protectedTest(
    'every enabled Hearthfold biome prepares its real protected scenery',
    async () => {
      const restoreFiles = installHumanoidAssetFiles();
      try {
        const cache = await hearthfoldModelCache();
        const gameManager = {
          modelAssetCache: cache,
          spatial: {
            tileWorldSize: 1,
            elevationUnit: 0.3,
            gridToWorld: (x, y) => ({ x, y: 0, z: y }),
          },
        };
        for (const biomeKey of HEARTHFOLD_GENERATION_BIOMES) {
          const engine = new TerrainEngine(25, 25);
          const plan = engine.planBiomeGeneration(biomeKey, {
            ...normalizeBiomeGenerationChoices(biomeKey, {
              variant: biomeKey,
              assetPack: 'hearthfold',
            }),
            seed: 42,
            structures: false,
          });
          const prepared = await prepareBiomePlacements(gameManager, plan, {
            captureVisibility: true,
          });
          if (!prepared.placements.length)
            throw new Error(
              `${biomeKey} prepared no scenery from ${plan.placements.length} placements`
            );
          expect(
            prepared.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))
          ).toBe(true);
          expect(prepared.visibilityModels.length).toBeGreaterThan(0);
        }
      } finally {
        restoreFiles();
      }
    },
    120000
  );

  test('Hearthfold cave tiles retain their scale, offsets, and orientation after reopening', async () => {
    const { gameManager, model } = preparationFixture();
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => -8;
    gameManager.terrainEngine = { biomeKey: 'cavern', biomeSeed: 42 };
    gameManager.spatial = {
      tileWorldSize: 2,
      elevationUnit: 0.3,
      gridToWorld: (x, y) => ({ x: x * 2, y: 0, z: y * 2 }),
    };
    const pool = new PlaceableMeshPool({ gameManager });
    const base = {
      type: 'plant',
      generatedBiome: true,
      biomeKey: 'cavern',
      biomeSeed: 42,
      gridX: 2,
      gridY: 2,
    };
    try {
      await pool.addPlaceable(
        {
          ...base,
          modelKey: 'hearthfold-cave-floor-a',
          placeableId: 'hearthfold-cave-floor-a',
          gridOffsetX: 0.5,
          gridOffsetY: 0.5,
          angleRadians: Math.PI / 2,
        },
        { strict: true }
      );
      await pool.addPlaceable(
        {
          ...base,
          modelKey: 'hearthfold-cave-wall-a',
          placeableId: 'hearthfold-cave-wall-a',
          gridOffsetX: 0,
          gridOffsetY: -0.5,
          angleRadians: 0,
          tileSpan: 1,
          wallHeightLevels: 16,
          alignedCaveModules: true,
        },
        { strict: true }
      );
      const saved = await pool.snapshotPlacements();
      expect(saved[0]).toMatchObject({
        gridOffsetX: 0.5,
        gridOffsetY: 0.5,
        angleRadians: Math.PI / 2,
        persistedScale: { x: 2, y: 2, z: 2 },
      });
      expect(saved[1].persistedScale.x).toBeCloseTo(1);
      expect(saved[1].persistedScale.y).toBeCloseTo(2.4);
      expect(saved[1].persistedScale.z).toBeCloseTo(2);
      expect(saved[1].alignedCaveModules).toBe(true);
      expect(pool.sightBlockingBounds()).toEqual([]);
      await pool.restorePlacements(saved);
      expect(await pool.snapshotPlacements()).toEqual(saved);
    } finally {
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test('partial cave floor modules align with their playable squares at every rotation', async () => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed: 42,
      assetPack: 'hearthfold',
      structures: false,
    });
    const model = new Mesh(new BoxGeometry(2, 0.2, 2), new MeshStandardMaterial());
    model.position.y = 0.1;
    model.updateMatrixWorld(true);
    const gameManager = {
      is3DModeActive: () => true,
      getTerrainHeight: (x, z) => plan.heights[z][x],
      terrainEngine: { biomeKey: 'cavern', biomeSeed: 42 },
      threeSceneManager: { scene: new Scene() },
      modelAssetCache: { getModel: async () => model },
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.3,
        gridToWorld: (x, z) => ({ x, y: 0, z }),
      },
    };
    const pool = new PlaceableMeshPool({ gameManager });
    const fragments = plan.placements.filter(({ modelKey }) =>
      /^hearthfold-cave-floor-[ab]-(nw|ne|sw|se)$/.test(modelKey)
    );
    try {
      expect(new Set(fragments.map(({ angleRadians }) => angleRadians)).size).toBe(4);
      for (const fragment of fragments) {
        const handle = await pool.addPlaceable(fragment, { strict: true });
        const mesh = pool._groups.get(handle.key).instancedMesh;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const transform = new three.Matrix4();
        mesh.getMatrixAt(handle.index, transform);
        const bounds = mesh.geometry.boundingBox.clone().applyMatrix4(transform);
        expect(bounds.min.x).toBeCloseTo(fragment.gridX);
        expect(bounds.max.x).toBeCloseTo(fragment.gridX + 1);
        expect(bounds.min.z).toBeCloseTo(fragment.gridY);
        expect(bounds.max.z).toBeCloseTo(fragment.gridY + 1);
      }
      const saved = await pool.snapshotPlacements();
      await pool.restorePlacements(saved);
      expect(await pool.snapshotPlacements()).toEqual(saved);
    } finally {
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test('cave wall modules keep their proportions and aligned storeys over uneven ground', async () => {
    const model = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial());
    model.position.y = 1;
    model.updateMatrixWorld(true);
    const gameManager = {
      modelAssetCache: { getModel: async () => model },
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.5,
        gridToWorld: (x, z) => ({ x, y: 0, z }),
      },
    };
    const wall = {
      type: 'plant',
      modelKey: 'hearthfold-cave-wall-a-full',
      placeableId: 'hearthfold-cave-wall-a-full',
      generatedBiome: true,
      biomeKey: 'cavern',
      gridY: 0,
      gridOffsetX: 0.5,
      gridOffsetY: -0.5,
      angleRadians: 0,
      tileSpan: 2,
      wallBaseLevel: -8,
      wallTopLevel: 8,
    };
    try {
      const prepared = await prepareBiomePlacements(gameManager, {
        biomeKey: 'cavern',
        seed: 42,
        heights: [[-8, -7]],
        placements: [
          { ...wall, gridX: 0 },
          { ...wall, gridX: 1 },
        ],
      });
      expect(prepared.placements).toHaveLength(8);
      for (const x of [0, 1]) {
        const layers = prepared.placements.filter(({ gridX }) => gridX === x);
        expect(layers.map(({ persistedScale }) => persistedScale)).toEqual(
          Array(4).fill({ x: 1, y: 1, z: 1 })
        );
        expect(
          layers.map(({ heightOffset }) => heightOffset + [-8, -7][x] * 0.5).sort((a, b) => a - b)
        ).toEqual([-4, -2, 0, 2]);
      }
      gameManager.is3DModeActive = () => true;
      gameManager.getTerrainHeight = (x) => [-8, -7][x];
      gameManager.terrainEngine = { biomeKey: 'cavern', biomeSeed: 42 };
      gameManager.threeSceneManager = { scene: new Scene() };
      const pool = new PlaceableMeshPool({ gameManager });
      try {
        await pool.restorePlacements(prepared.placements);
        expect(await pool.snapshotPlacements()).toEqual(prepared.placements);
      } finally {
        pool.dispose();
      }
    } finally {
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test('partial cave walls meet their physical grid edges at every rotation', async () => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed: 42,
      assetPack: 'hearthfold',
      structures: true,
    });
    const model = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial());
    model.position.y = 1;
    model.updateMatrixWorld(true);
    const gameManager = {
      is3DModeActive: () => true,
      getTerrainHeight: (x, z) => plan.heights[z][x],
      terrainEngine: { biomeKey: 'cavern', biomeSeed: 42 },
      threeSceneManager: { scene: new Scene() },
      modelAssetCache: { getModel: async () => model },
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.3,
        gridToWorld: (x, z) => ({ x, y: 0, z }),
      },
    };
    const pool = new PlaceableMeshPool({ gameManager });
    const walls = plan.placements.filter(({ modelKey }) =>
      /^hearthfold-cave-wall-[ab]-(?:recess-)?(left|right)$/.test(modelKey)
    );
    try {
      expect(new Set(walls.map(({ angleRadians }) => angleRadians)).size).toBe(4);
      for (const wall of walls) {
        const [base] = expandHearthfoldWallStoreys([wall], {
          ...gameManager.spatial,
          getHeight: gameManager.getTerrainHeight,
        });
        const handle = await pool.addPlaceable(base, { strict: true });
        const mesh = pool._groups.get(handle.key).instancedMesh;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const transform = new three.Matrix4();
        mesh.getMatrixAt(handle.index, transform);
        const bounds = mesh.geometry.boundingBox.clone().applyMatrix4(transform);
        const horizontal = Math.abs(Math.cos(wall.angleRadians)) > 0.5;
        const axis = horizontal ? 'x' : 'z';
        const first = horizontal ? wall.gridX : wall.gridY;
        expect(bounds.min[axis]).toBeCloseTo(first);
        expect(bounds.max[axis]).toBeCloseTo(first + 1);
      }
    } finally {
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test('cave wall relief varies surface depth while leaving modular joins and extents intact', () => {
    const geometry = new three.PlaneGeometry(2, 2, 8, 8).translate(0, 1, 0.25);
    geometry.attributes.position.setZ(0, 0.65);
    geometry.attributes.position.setZ(8, -1);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const base = createPlaceableModelGeometry(three, root, 'hearthfold-cave-wall-a-full');
    const variants = [1, 2, 3].map((profile) =>
      createPlaceableModelGeometry(three, root, `hearthfold-cave-wall-a-relief-${profile}-full`)
    );
    try {
      const source = base.geometry.getAttribute('position');
      const signatures = new Set();
      for (const variant of variants) {
        const positions = variant.geometry.getAttribute('position');
        let maximumChange = 0;
        const depths = [];
        for (let index = 0; index < source.count; index++) {
          const x = source.getX(index);
          const y = source.getY(index);
          const original = source.getZ(index);
          const depth = positions.getZ(index);
          const change = Math.abs(depth - original);
          maximumChange = Math.max(maximumChange, change);
          depths.push(depth.toFixed(5));
          expect(depth).toBeGreaterThanOrEqual(-1 - 1e-6);
          expect(depth).toBeLessThanOrEqual(0.65 + 1e-6);
          if (Math.abs(x) === 1 || y === 0 || y === 2) expect(depth).toBeCloseTo(original, 6);
        }
        expect(maximumChange).toBeGreaterThan(0.2);
        expect(maximumChange).toBeLessThanOrEqual(0.45);
        signatures.add(depths.join(','));
      }
      expect(signatures.size).toBe(3);
      const positions = variants[0].geometry.getAttribute('position');
      const normals = variants[0].geometry.getAttribute('normal');
      const at = (x, y) => {
        for (let index = 0; index < positions.count; index++)
          if (positions.getX(index) === x && positions.getY(index) === y) return index;
        throw new Error('The wall relief fixture is missing a sample point');
      };
      const point = (x, y) => new Vector3().fromBufferAttribute(positions, at(x, y));
      const tangentX = point(0.75, 0.5).sub(point(0.25, 0.5));
      const tangentY = point(0.5, 0.75).sub(point(0.5, 0.25));
      const expectedNormal = tangentX.cross(tangentY).normalize();
      const actualNormal = new Vector3().fromBufferAttribute(normals, at(0.5, 0.5));
      expect(actualNormal.dot(expectedNormal)).toBeGreaterThan(0.95);
    } finally {
      base.geometry.dispose();
      for (const variant of variants) variant.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  test('relief preserves the cut seam of partial cave wall modules', () => {
    const geometry = new three.PlaneGeometry(2, 2, 7, 8).translate(0, 1, 0.25);
    geometry.attributes.position.setZ(0, 0.65);
    geometry.attributes.position.setZ(7, -1);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const base = createPlaceableModelGeometry(three, root, 'hearthfold-cave-wall-a-left');
    const relief = createPlaceableModelGeometry(
      three,
      root,
      'hearthfold-cave-wall-a-relief-1-left'
    );
    try {
      const source = base.geometry.getAttribute('position');
      const modified = relief.geometry.getAttribute('position');
      expect(modified.count).toBe(source.count);
      let seamVertices = 0;
      for (let index = 0; index < source.count; index++) {
        if (Math.abs(source.getX(index)) > 1e-6) continue;
        seamVertices++;
        expect(modified.getZ(index)).toBeCloseTo(source.getZ(index), 6);
      }
      expect(seamVertices).toBeGreaterThan(0);
    } finally {
      base.geometry.dispose();
      relief.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  test('route-side cave walls remain entirely outside the playable edge', () => {
    const geometry = new BoxGeometry(2, 2, 1.3).translate(0, 1, 0);
    const material = new MeshStandardMaterial();
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const wall = createPlaceableModelGeometry(
      three,
      root,
      'hearthfold-cave-wall-a-recess-relief-1-full'
    );
    try {
      wall.geometry.computeBoundingBox();
      expect(wall.geometry.boundingBox.max.z).toBeLessThanOrEqual(0);
    } finally {
      wall.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  test('generated cave corners provide separately cuttable wall arms at every storey', () => {
    const corner = {
      modelKey: 'hearthfold-cave-wall-corner-inner',
      placeableId: 'hearthfold-cave-wall-corner-inner',
      gridX: 1,
      gridY: 1,
      gridOffsetX: -0.5,
      gridOffsetY: -0.5,
      angleRadians: Math.PI / 2,
      wallBaseLevel: -8,
      wallTopLevel: 8,
    };
    const expanded = expandHearthfoldWallStoreys([corner], {
      tileWorldSize: 1,
      elevationUnit: 0.5,
      getHeight: () => -8,
    });
    expect(expanded).toHaveLength(8);
    for (const height of [0, 2, 4, 6])
      expect(
        expanded
          .filter(({ heightOffset }) => heightOffset === height)
          .map(({ modelKey }) => modelKey)
          .sort()
      ).toEqual(['hearthfold-cave-wall-corner-inner-x', 'hearthfold-cave-wall-corner-inner-z']);
  });

  test.each(['inner', 'outer'])('split %s corners retain the original wall surface', (shape) => {
    const geometry = new BoxGeometry(2, 2, 2).translate(0, 1, 0);
    const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
    const root = new Mesh(geometry, material);
    root.updateMatrixWorld(true);
    const id = `hearthfold-cave-wall-corner-${shape}`;
    const whole = createPlaceableModelGeometry(three, root, id);
    const pieces = ['x', 'z'].map((part) =>
      createPlaceableModelGeometry(three, root, `${id}-${part}`)
    );
    try {
      const original = new Mesh(whole.geometry, material);
      const split = pieces.map(({ geometry: piece }) => new Mesh(piece, material));
      for (const along of [-0.75, -0.25, 0.25, 0.75])
        for (const height of [0.4, 1, 1.6])
          for (const fromX of [true, false]) {
            const origin = fromX ? new Vector3(3, height, along) : new Vector3(along, height, 3);
            const direction = fromX ? new Vector3(-1, 0, 0) : new Vector3(0, 0, -1);
            const ray = new three.Raycaster(origin, direction);
            const expected = ray.intersectObject(original)[0];
            const actual = ray.intersectObjects(split).sort((a, b) => a.distance - b.distance)[0];
            expect(expected).toBeDefined();
            expect(actual).toBeDefined();
            expect(actual.distance).toBeCloseTo(expected.distance, 5);
          }
    } finally {
      whole.geometry.dispose();
      for (const piece of pieces) piece.geometry.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  test('Hearthfold cave columns keep their authored proportions when generated', async () => {
    const { gameManager, model } = preparationFixture();
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => -8;
    gameManager.terrainEngine = { biomeKey: 'cavern', biomeSeed: 42 };
    const pool = new PlaceableMeshPool({ gameManager });
    try {
      await pool.addPlaceable(
        {
          type: 'plant',
          modelKey: 'hearthfold-cave-column-01',
          placeableId: 'hearthfold-cave-column-01',
          generatedBiome: true,
          biomeKey: 'cavern',
          biomeSeed: 42,
          gridX: 2,
          gridY: 2,
        },
        { strict: true }
      );
      const [saved] = await pool.snapshotPlacements();
      expect(saved.persistedScale.x).toBeCloseTo(saved.persistedScale.y);
      expect(saved.persistedScale.y).toBeCloseTo(saved.persistedScale.z);
    } finally {
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test.each([
    ['source-dungeon-torch', true],
    ['hearthfold-dungeon-torch', false],
  ])(
    '%s planned torches retain their wall offsets through save and restore',
    async (modelKey, generatedBiome) => {
      const { gameManager, model } = preparationFixture();
      model.material.name = 'Fire';
      gameManager.is3DModeActive = () => true;
      gameManager.getTerrainHeight = () => 0;
      gameManager.terrainEngine = { biomeKey: 'dungeon', biomeSeed: 42 };
      const pool = new PlaceableMeshPool({ gameManager });
      const torch = {
        type: 'plant',
        modelKey,
        placeableId: modelKey,
        ...(generatedBiome ? { generatedBiome: true } : { persistedScale: { x: 1, y: 1, z: 1 } }),
        biomeKey: 'dungeon',
        biomeSeed: 42,
        gridX: 2,
        gridY: 0,
        gridOffsetX: 0,
        gridOffsetY: -0.28,
      };
      try {
        const handle = await pool.addPlaceable(torch, { strict: true });
        const matrix = new three.Matrix4();
        pool._groups.get(handle.key).instancedMesh.getMatrixAt(handle.index, matrix);
        expect(matrix.elements[14]).toBeCloseTo(0.22);
        const [saved] = await pool.snapshotPlacements();
        expect(saved).toMatchObject({ gridOffsetX: 0, gridOffsetY: -0.28 });
        await pool.restorePlacements([saved]);
        const [restored] = await pool.snapshotPlacements();
        expect(restored).toEqual(saved);
      } finally {
        pool.dispose();
        model.geometry.dispose();
        model.material.dispose();
      }
    }
  );

  test('saved scenery carries its actual transformed bounds for connected-room visibility', async () => {
    const { gameManager, model } = preparationFixture();
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => 2;
    gameManager.terrainEngine = { biomeKey: 'cavern', biomeSeed: 42 };
    const pool = new PlaceableMeshPool({ gameManager, captureVisibility: true });
    try {
      await pool.addPlaceable(
        { type: 'plant', modelKey: 'fixture-prop', gridX: 3, gridY: 3 },
        { strict: true }
      );
      const handle = await pool.addPlaceable(
        {
          type: 'plant',
          modelKey: 'source-cave-stalagmite',
          placeableId: 'source-cave-stalagmite',
          generatedBiome: true,
          biomeKey: 'cavern',
          biomeSeed: 42,
          gridX: 1,
          gridY: 2,
        },
        { strict: true }
      );
      await pool.addPlaceable(
        {
          type: 'plant',
          modelKey: 'source-cave-stalagmite',
          placeableId: 'source-cave-stalagmite',
          generatedBiome: true,
          biomeKey: 'cavern',
          biomeSeed: 42,
          gridX: 0,
          gridY: 0,
        },
        { strict: true }
      );
      const saved = await pool.snapshotPlacements();
      const models = pool.snapshotVisibilityModels();
      const visibility = models.find(({ modelKey }) => modelKey === 'source-cave-stalagmite');
      expect(models).toHaveLength(2);
      expect(pool.snapshotVisibilityOwners()).toEqual([1, 2]);
      expect(visibility.modelKey).toBe('source-cave-stalagmite');
      const matrix = new three.Matrix4();
      pool._groups.get(handle.key).instancedMesh.getMatrixAt(handle.index, matrix);
      const bounds = new three.Box3(
        new three.Vector3(...Object.values(visibility.bounds.min)),
        new three.Vector3(...Object.values(visibility.bounds.max))
      ).applyMatrix4(matrix);
      expect(bounds.min.y).toBeCloseTo(1);
      expect(bounds.max.y).toBeGreaterThan(1);
      const sight = new three.Box3(
        new three.Vector3(...Object.values(visibility.sightBounds.min)),
        new three.Vector3(...Object.values(visibility.sightBounds.max))
      ).applyMatrix4(matrix);
      expect(sight.min.toArray()).toEqual(Object.values(pool.sightBlockingBounds()[0].min));
      expect(sight.max.toArray()).toEqual(Object.values(pool.sightBlockingBounds()[0].max));
      await pool.restorePlacements(saved);
      expect(await pool.snapshotPlacements()).toEqual(saved);
      expect(pool.snapshotVisibilityModels()).toEqual(models);
      expect(pool.snapshotVisibilityOwners()).toEqual([1, 2]);
    } finally {
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
    }
  });

  test.each(['cavern', 'crystalSpires'])(
    '%s formations vary substantially in size and have natural within-tile offsets',
    async (biomeKey) => {
      const { gameManager, model, plan } = preparationFixture();
      plan.biomeKey = biomeKey;
      plan.heights = Array.from({ length: 5 }, () => Array(5).fill(-8));
      plan.placements = Array.from({ length: 25 }, (_, index) => ({
        type: 'plant',
        modelKey: 'source-cave-stalagmite',
        variantKey: 'source-cave-stalagmite',
        placeableId: 'source-cave-stalagmite',
        generatedBiome: true,
        biomeKey,
        biomeSeed: 42,
        gridX: index % 5,
        gridY: Math.floor(index / 5),
      }));
      const { placements } = await prepareBiomePlacements(gameManager, plan);
      const heights = placements.map(({ persistedScale }) => persistedScale.y);
      expect(Math.max(...heights) / Math.min(...heights)).toBeGreaterThan(2.5);
      expect(
        placements.some(
          ({ gridOffsetX, gridOffsetY }) => Math.abs(gridOffsetX) + Math.abs(gridOffsetY) > 0.05
        )
      ).toBe(true);
      model.geometry.dispose();
      model.material.dispose();
    }
  );

  test('formation orientation remains stable after height changes and save/restore', async () => {
    const { gameManager, model } = preparationFixture();
    gameManager.is3DModeActive = () => true;
    gameManager.getTerrainHeight = () => -8;
    gameManager.terrainEngine = { biomeKey: 'cavern', biomeSeed: 42 };
    const pool = new PlaceableMeshPool({ gameManager });
    const formation = {
      type: 'plant',
      modelKey: 'source-cave-stalagmite',
      placeableId: 'source-cave-stalagmite',
      generatedBiome: true,
      biomeKey: 'cavern',
      biomeSeed: 42,
      gridX: 1,
      gridY: 2,
    };
    const handle = await pool.addPlaceable(formation, { strict: true });
    const initial = new three.Matrix4();
    pool._groups.get(handle.key).instancedMesh.getMatrixAt(handle.index, initial);
    const [saved] = await pool.snapshotPlacements();
    expect(saved.angleRadians).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(saved.gridOffsetX) + Math.abs(saved.gridOffsetY)).toBeGreaterThan(0);
    await pool.resyncHeights();
    const resynced = new three.Matrix4();
    pool._groups.get(handle.key).instancedMesh.getMatrixAt(handle.index, resynced);
    expect(resynced.elements).toEqual(initial.elements);
    await pool.restorePlacements([saved]);
    const [restored] = await pool.snapshotPlacements();
    expect(restored).toEqual(saved);
    const entry = [...pool._metadata.entries()][0];
    const index = [...entry[1].keys()][0];
    const reopened = new three.Matrix4();
    pool._groups.get(entry[0]).instancedMesh.getMatrixAt(index, reopened);
    expect(reopened.elements).toEqual(initial.elements);
    pool.dispose();
    model.geometry.dispose();
    model.material.dispose();
  });

  test('purchased trees stay upright, vary their orientation and restore it from saved placements', async () => {
    const { gameManager, model } = preparationFixture();
    Object.assign(gameManager, {
      cols: 5,
      rows: 5,
      is3DModeActive: () => true,
      getTerrainHeight: () => 2,
      terrainEngine: { biomeKey: 'forestConifer', biomeSeed: 42 },
    });
    const pool = new PlaceableMeshPool({ gameManager });
    const tree = (gridX) => ({
      type: 'plant',
      modelKey: 'pure-poly-fir-01',
      placeableId: 'pure-poly-fir-01',
      generatedBiome: true,
      biomeKey: 'forestConifer',
      biomeSeed: 42,
      gridX,
      gridY: 2,
    });
    const first = await pool.addPlaceable(tree(2), { strict: true });
    await pool.addPlaceable(tree(3), { strict: true });
    const saved = await pool.snapshotPlacements();
    expect(saved).toHaveLength(2);
    expect(saved[0].angleRadians).not.toBe(saved[1].angleRadians);
    const matrix = new three.Matrix4();
    pool._groups.get(first.key).instancedMesh.getMatrixAt(first.index, matrix);
    expect(matrix.elements[1]).toBeCloseTo(0);
    expect(matrix.elements[4]).toBeCloseTo(0);
    expect(matrix.elements[6]).toBeCloseTo(0);
    expect(matrix.elements[5]).toBeGreaterThan(0);
    await pool.restorePlacements(saved);
    expect(await pool.snapshotPlacements()).toEqual(saved);
    pool.dispose();
    model.geometry.dispose();
    model.material.dispose();
  });

  test('previously saved centered formations do not shift on restore', async () => {
    const { gameManager, model, plan } = preparationFixture();
    plan.biomeKey = 'cavern';
    plan.placements = [
      {
        type: 'plant',
        modelKey: 'source-cave-stalagmite',
        placeableId: 'source-cave-stalagmite',
        biomeKey: 'cavern',
        biomeSeed: 42,
        gridX: 1,
        gridY: 2,
        angleRadians: Math.PI / 2,
        persistedScale: { x: 0.6, y: 1.1, z: 0.6 },
      },
    ];
    const first = await prepareBiomePlacements(gameManager, plan);
    expect(first.placements[0].gridOffsetX).toBeUndefined();
    expect(first.placements[0].gridOffsetY).toBeUndefined();
    expect(first.placements[0].persistedScale).toEqual({ x: 0.6, y: 1.1, z: 0.6 });
    expect(first.sightBounds[0].min.x + first.sightBounds[0].max.x).toBeCloseTo(3);
    expect(first.sightBounds[0].min.z + first.sightBounds[0].max.z).toBeCloseTo(5);
    model.geometry.dispose();
    model.material.dispose();
  });

  test('cavern formations are grounded and occlude sight while translucent spires do not', async () => {
    const { gameManager, model, plan } = preparationFixture();
    plan.biomeKey = 'cavern';
    plan.heights = Array.from({ length: 5 }, () => Array(5).fill(-8));
    plan.placements = [
      {
        type: 'plant',
        modelKey: 'source-cave-stalagmite',
        variantKey: 'source-cave-stalagmite',
        placeableId: 'source-cave-stalagmite',
        generatedBiome: true,
        biomeKey: 'cavern',
        biomeSeed: 42,
        gridX: 2,
        gridY: 2,
      },
    ];
    const cavern = await prepareBiomePlacements(gameManager, plan);
    expect(cavern.sightBounds).toHaveLength(1);
    expect(cavern.sightBounds[0].min.y).toBeCloseTo(-4);
    const again = await prepareBiomePlacements(gameManager, plan);
    expect(again).toEqual(cavern);

    plan.biomeKey = 'crystalSpires';
    plan.placements[0].biomeKey = 'crystalSpires';
    const crystals = await prepareBiomePlacements(gameManager, plan);
    expect(crystals.sightBounds).toHaveLength(0);
    expect(crystals.placements[0].persistedScale.y).toBeGreaterThan(
      cavern.placements[0].persistedScale.y
    );
    model.geometry.dispose();
    model.material.dispose();
  });

  test('a placed torch light follows terrain height changes and is removed with its source', async () => {
    let height = 0;
    const flame = new MeshStandardMaterial();
    flame.name = 'Fire';
    const model = new Mesh(new BoxGeometry(0.25, 0.9, 0.25), flame);
    model.position.y = 0.45;
    const gm = {
      cols: 5,
      rows: 5,
      is3DModeActive: () => true,
      modelAssetCache: { getModel: async () => model },
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.5,
        gridToWorld: (x, y) => ({ x, y: 0, z: y }),
      },
      getTerrainHeight: () => height,
    };
    const manager = new ThreeSceneManager(gm);
    gm.threeSceneManager = manager;
    manager.scene = new Scene();
    manager.three = three;
    manager.setSceneLightingBiome('dungeon');
    const pool = new PlaceableMeshPool({ gameManager: gm });
    const torch = { type: 'plant', modelKey: 'source-dungeon-torch', gridX: 2, gridY: 2 };
    await pool.addPlaceable(torch, { strict: true });
    manager.refreshLocalLighting();
    const first = manager.scene.getObjectByName('UndergroundLocalLights').children[0].position.y;
    height = 2;
    await pool.resyncHeights();
    manager.refreshLocalLighting();
    const moved = manager.scene.getObjectByName('UndergroundLocalLights').children[0].position.y;
    expect(moved - first).toBeCloseTo(1);
    pool.removePlaceable(torch);
    manager.refreshLocalLighting();
    expect(manager.scene.getObjectByName('UndergroundLocalLights').children).toHaveLength(0);
    pool.dispose();
    manager.disposeLocalLighting();
    model.geometry.dispose();
    flame.dispose();
  });

  test('prepares grounded placements without changing the live scene or plan', async () => {
    const { gameManager, liveScene, marker, model, plan } = preparationFixture();
    const before = JSON.parse(JSON.stringify(plan));
    const disposeGeometry = jest.spyOn(model.geometry, 'dispose');
    const previousMetrics = window.__TT_METRICS__;
    window.__TT_METRICS__ = { placeables: { groups: 7, liveInstances: 9 } };
    try {
      const prepared = await prepareBiomePlacements(gameManager, plan);
      expect(prepared.placements).toHaveLength(1);
      expect(prepared.placements[0].persistedScale).toEqual({ x: 1, y: 1, z: 1 });
      expect(prepared.sightBounds).toHaveLength(1);
      expect(liveScene.children).toEqual([marker]);
      expect(window.__TT_METRICS__.placeables).toEqual({ groups: 7, liveInstances: 9 });
      expect(plan).toEqual(before);
      expect(disposeGeometry).not.toHaveBeenCalled();
    } finally {
      window.__TT_METRICS__ = previousMetrics;
      disposeGeometry.mockRestore();
    }
  });

  test('a missing model rejects preparation without changing the live scene', async () => {
    const { gameManager, liveScene, marker, plan } = preparationFixture();
    gameManager.modelAssetCache.getModel.mockResolvedValue(null);
    await expect(prepareBiomePlacements(gameManager, plan)).rejects.toThrow(/common-broadleaf-1/i);
    expect(liveScene.children).toEqual([marker]);
  });

  test('an unsupported tree site is skipped without treating it as an asset failure', async () => {
    const { gameManager, model, plan } = preparationFixture();
    model.geometry.dispose();
    model.geometry = new BoxGeometry(3, 2, 3);
    plan.placements[0].gridX = 0;
    const prepared = await prepareBiomePlacements(gameManager, plan);
    expect(prepared.placements).toEqual([]);
    expect(prepared.sightBounds).toEqual([]);
  });

  test('a generated tree is skipped when its roots extend beyond physical floor support', async () => {
    const { gameManager, model, plan } = preparationFixture();
    model.geometry.dispose();
    model.geometry = new BoxGeometry(3, 2, 3);
    const prepared = await prepareBiomePlacements(gameManager, plan, {
      isTerrainSupported: (x, y) => x === 2 && y === 2,
    });
    expect(prepared.placements).toEqual([]);
  });

  test('out-of-bounds placements fail before any model is loaded', async () => {
    const { gameManager, plan } = preparationFixture();
    plan.placements[0].gridX = 5;
    await expect(prepareBiomePlacements(gameManager, plan)).rejects.toThrow(/outside its grid/i);
    expect(gameManager.modelAssetCache.getModel).not.toHaveBeenCalled();
  });

  test('mirrored model transforms retain outward-facing triangle winding', () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geometry.computeVertexNormals();
    const root = new Mesh(geometry, new MeshStandardMaterial());
    root.scale.x = -1;

    const prepared = createPlaceableModelGeometry({ Box3, Vector3 }, root);
    const positions = prepared.geometry.attributes.position;
    const index = prepared.geometry.index;
    const a = new Vector3().fromBufferAttribute(positions, index.getX(0));
    const b = new Vector3().fromBufferAttribute(positions, index.getX(1));
    const c = new Vector3().fromBufferAttribute(positions, index.getX(2));
    const faceNormal = b.sub(a).cross(c.sub(a)).normalize();
    const vertexNormal = new Vector3().fromBufferAttribute(
      prepared.geometry.attributes.normal,
      index.getX(0)
    );
    expect(faceNormal.dot(vertexNormal)).toBeCloseTo(1);
    prepared.geometry.computeBoundingBox();
    expect(prepared.geometry.boundingBox.min.x).toBe(-1);
    expect(geometry.index).toBeNull();
    prepared.geometry.dispose();
  });

  test('preserves the cached model scale, child placement, and grounded pivot', async () => {
    const geometry = new BoxGeometry(2, 8, 2);
    geometry.computeBoundingBox();
    const originalBounds = geometry.boundingBox.clone();
    const model = new Group();
    model.scale.setScalar(0.5);
    model.position.set(-2, 0, 1);
    const mesh = new Mesh(geometry, new MeshStandardMaterial());
    mesh.position.set(4, 4, -2);
    model.add(mesh);
    model.updateMatrixWorld(true);
    const expected = new Box3().setFromObject(model);
    const gameManager = {
      is3DModeActive: () => true,
      threeSceneManager: { scene: new Scene() },
      modelAssetCache: { getModel: jest.fn(async () => model) },
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.5,
        gridToWorld: (x, y) => ({ x, y: 0, z: y }),
      },
      getTerrainHeight: () => 1,
    };
    const pool = new PlaceableMeshPool({ gameManager });

    const handle = await pool.addPlaceable({
      type: 'plant',
      modelKey: 'tropical-palm-a',
      variantKey: 'tree-single-palm',
      gridX: 4,
      gridY: 5,
    });
    const instanced = pool._groups.get(handle.key).instancedMesh;
    instanced.geometry.computeBoundingBox();
    const actual = instanced.geometry.boundingBox;

    for (const axis of ['x', 'y', 'z']) {
      expect(actual.min[axis]).toBeCloseTo(expected.min[axis], 6);
      expect(actual.max[axis]).toBeCloseTo(expected.max[axis], 6);
    }
    expect(geometry.boundingBox.equals(originalBounds)).toBe(true);
    pool.dispose();
  });

  test('renders every mesh and material in a compound model without changing cached geometry', async () => {
    const model = new Group();
    const trunk = new Mesh(new BoxGeometry(1, 4, 1), new MeshStandardMaterial());
    trunk.position.y = 2;
    const leaves = new Mesh(new BoxGeometry(5, 1, 5), new MeshStandardMaterial());
    leaves.position.set(1, 4, 0);
    model.add(trunk, leaves);
    const sourceDisposals = [
      jest.spyOn(trunk.geometry, 'dispose'),
      jest.spyOn(leaves.geometry, 'dispose'),
    ];
    const expected = new Box3().setFromObject(model);
    const gameManager = {
      is3DModeActive: () => true,
      threeSceneManager: { scene: new Scene() },
      modelAssetCache: { getModel: async () => model },
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.5,
        gridToWorld: (x, y) => ({ x, y: 0, z: y }),
      },
      getTerrainHeight: () => 1,
    };
    const pool = new PlaceableMeshPool({ gameManager });
    const handle = await pool.addPlaceable({
      type: 'plant',
      modelKey: 'common-broadleaf-1',
      gridX: 2,
      gridY: 2,
    });
    const instanced = pool._groups.get(handle.key).instancedMesh;
    instanced.geometry.computeBoundingBox();

    expect(instanced.geometry.boundingBox.getSize(new Vector3()).toArray()).toEqual(
      expected.getSize(new Vector3()).toArray()
    );
    expect(instanced.material).toHaveLength(2);
    expect(new Set(instanced.geometry.groups.map((group) => group.materialIndex))).toEqual(
      new Set([0, 1])
    );
    pool.dispose();
    for (const disposal of sourceDisposals) expect(disposal).not.toHaveBeenCalled();
  });
});
