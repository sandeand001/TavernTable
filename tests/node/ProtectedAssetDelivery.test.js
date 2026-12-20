const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomBytes, webcrypto } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const sharp = require('sharp');
const {
  encryptProtectedAsset,
  loadProtectedAssetKeys,
} = require('../../tools/cloud/protected-assets.js');
const { decryptProtectedAsset } = require('../../src/core/ProtectedAsset.js');
const { default: ModelAssetCache } = require('../../src/core/ModelAssetCache.js');
const { HEARTHFOLD_WEAPON_ASSETS } = require('../../src/config/assets/HearthfoldWeaponAssets.js');
const { SceneryModels } = require('../../tools/scenery-models.js');
const {
  buildConstructionAssets,
  releaseConstructionAssets,
} = require('../../src/scene/terrain/ConstructionAssets.js');
const {
  createStructure,
  structureVolumes,
} = require('../../src/terrain/ConstructionBlueprints.js');
const {
  createHearthfoldCarpenter,
  createHearthfoldBarn,
  createHearthfoldChapel,
  createHearthfoldCottage,
  createHearthfoldCooper,
  createHearthfoldInn,
  createHearthfoldHerbalist,
  createHearthfoldLogHome,
  createHearthfoldMerchantResidence,
  createHearthfoldSmithy,
  createHearthfoldTailor,
  createHearthfoldTavern,
  createHearthfoldTownhouse,
  createHearthfoldVillageShop,
  createHearthfoldWeaver,
} = require('../../src/terrain/generation/HearthfoldCottage.js');
const {
  buildingStairs,
  hearthfoldSmithyFixtures,
  HEARTHFOLD_SMITHY_ENTRIES,
} = require('../../src/terrain/BuildingModel.js');
const { TerrainEngine } = require('../../src/terrain/TerrainEngine.js');
const { pointInsideSolid } = require('../../src/terrain/ConvexGeometry.js');
const {
  createPlaceableModelGeometry,
} = require('../../src/scene/terrain/placeableModelGeometry.js');
const {
  buildSceneryVisibilityMask,
  applySceneryVisibilityMask,
} = require('../../src/scene/terrain/SceneryVisibilityMask.js');
const { default: TerrainSightMask } = require('../../src/scene/terrain/TerrainSightMask.js');
const three = require('three');
const {
  default: CloudAccountConnection,
} = require('../../src/campaigns/CloudAccountConnection.js');
const {
  default: CloudCampaignClientStore,
} = require('../../src/campaigns/CloudCampaignClientStore.js');
const { createCloudHttpHandler } = require('../../tools/cloud/cloud-http.js');
const { CloudError } = require('../../tools/cloud/cloud-error.js');
const { CloudAccountAccess } = require('../../tools/cloud/account-access.js');
const { readProductionEnvironment } = require('../../tools/cloud/production-runtime.js');
const { syntheticGlb: glb } = require('../helpers/protectedModel.js');
const {
  CLOUD_ACCESS_SEAT_HEADER,
  CLOUD_ACCESS_GENERATION_HEADER,
} = require('../../src/campaigns/CloudProtocol.js');

test(
  'real protected cottage pieces align the doorway and keep the floor above the terrain',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    let exterior;
    let interior;
    try {
      const spec = createStructure(
        createHearthfoldCottage({ id: 'real-cottage', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
      );
      exterior = await buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      exterior.updateMatrixWorld(true);
      const door = exterior.getObjectByName(
        'ConstructionAsset:real-cottage:hearthfold-cottage-door-wall'
      );
      assert.ok(door);
      const hitDoorWall = (offset) => {
        const ray = new three.Raycaster(
          new three.Vector3(
            (spec.xFeet + 1 / 3 + offset) * 0.2,
            (spec.baseFeet + 3.5) * 0.2,
            (spec.zFeet + 11.5) * 0.2
          ),
          new three.Vector3(0, 0, -1),
          0,
          1
        );
        const hits = [];
        door.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        return hits.length > 0;
      };
      assert.equal(hitDoorWall(0), false);
      assert.equal(hitDoorWall(1.5), false);
      assert.equal(hitDoorWall(2.3), true);
      interior = await buildConstructionAssets({
        specs: [
          { ...spec, xFeet: 10, zFeet: 10, baseFeet: 0, angleRadians: 0, nativeInterior: true },
        ],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      const floor = interior.getObjectByName(
        'ConstructionAsset:real-cottage:hearthfold-cottage-floor'
      );
      const floorTop = new three.Box3().setFromObject(floor, true).max.y;
      assert.ok(floorTop > 0 && floorTop < 0.045, `Unexpected floor height: ${floorTop}`);
    } finally {
      releaseConstructionAssets(exterior);
      releaseConstructionAssets(interior);
      models.dispose();
    }
  }
);

test(
  'real protected log, shop and townhouse doorways match their physical openings',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    try {
      for (const [create, key] of [
        [createHearthfoldLogHome, 'hearthfold-log-home-door-wall'],
        [createHearthfoldVillageShop, 'hearthfold-village-shop-door-wall'],
        [createHearthfoldTownhouse, 'hearthfold-townhouse-brick-door-wall'],
        [createHearthfoldWeaver, 'hearthfold-village-shop-door-wall'],
        [createHearthfoldTailor, 'hearthfold-village-shop-door-wall'],
        [createHearthfoldHerbalist, 'hearthfold-herbalist-stone-door-wall'],
        [createHearthfoldMerchantResidence, 'hearthfold-village-shop-door-wall'],
      ]) {
        const spec = createStructure(
          create({ id: 'real-building', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
        );
        const assets = await buildConstructionAssets({
          specs: [spec],
          three,
          worldUnitsPerFoot: 0.2,
          modelAssetCache: cache,
          strict: true,
        });
        try {
          assets.updateMatrixWorld(true);
          const wall = assets.getObjectByName(`ConstructionAsset:real-building:${key}`);
          assert.ok(wall);
          const center = spec.xFeet + (spec.building.entryDoor.u - 0.5) * spec.lengthFeet;
          const hit = (offset) => {
            const ray = new three.Raycaster(
              new three.Vector3(
                (center + offset) * 0.2,
                (spec.baseFeet + 3.5) * 0.2,
                (spec.zFeet + spec.widthFeet / 2 + 1.5) * 0.2
              ),
              new three.Vector3(0, 0, -1),
              0,
              1.5
            );
            const hits = [];
            wall.traverse((mesh) => {
              if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
            });
            return hits.length > 0;
          };
          assert.equal(hit(0), false);
          assert.equal(hit(1.5), false);
          assert.equal(hit(2.3), true);
        } finally {
          releaseConstructionAssets(assets);
        }
      }
    } finally {
      models.dispose();
    }
  }
);

test(
  'real protected carpenter opening and cooper roof match their physical geometry',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    const build = async (spec) =>
      buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
    let carpenter;
    let cooper;
    try {
      const workshop = createStructure(
        createHearthfoldCarpenter({ id: 'real-carpenter', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
      );
      carpenter = await build(workshop);
      carpenter.updateMatrixWorld(true);
      const wall = carpenter.getObjectByName(
        'ConstructionAsset:real-carpenter:hearthfold-carpenter-barn-wall'
      );
      assert.ok(wall);
      const center = workshop.xFeet + (workshop.building.entryDoor.u - 0.5) * workshop.lengthFeet;
      const wallHit = (offset) => {
        const ray = new three.Raycaster(
          new three.Vector3(
            (center + offset) * 0.2,
            (workshop.baseFeet + 5) * 0.2,
            (workshop.zFeet + workshop.widthFeet / 2 + 1.5) * 0.2
          ),
          new three.Vector3(0, 0, -1),
          0,
          1
        );
        const hits = [];
        wall.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        return hits.length > 0;
      };
      for (const offset of [-3.5, 0, 3.5]) assert.equal(wallHit(offset), false);
      for (const offset of [-4.5, 4.5]) assert.equal(wallHit(offset), true);

      const shed = createStructure(
        createHearthfoldCooper({ id: 'real-cooper', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
      );
      cooper = await build(shed);
      cooper.updateMatrixWorld(true);
      const roof = [];
      cooper.traverse((object) => {
        if (
          object.name.startsWith('ConstructionAsset:real-cooper:') &&
          [
            'hearthfold-cooper-slate-hip',
            'hearthfold-log-home-slate-eave',
            'hearthfold-log-home-slate-ridge',
          ].some((key) => object.name.endsWith(key))
        )
          roof.push(object);
      });
      assert.equal(roof.filter((object) => object.name.endsWith('slate-hip')).length, 4);
      const engine = new TerrainEngine(25, 25);
      engine.placeStructure(shed);
      for (const [x, z] of [
        [-2, 0],
        [0, -1],
        [0, 0],
        [0, 1],
        [2, 0],
      ]) {
        const xFeet = shed.xFeet + (x * 10) / 3;
        const zFeet = shed.zFeet + (z * 10) / 3;
        const ray = new three.Raycaster(
          new three.Vector3(xFeet * 0.2, 10, zFeet * 0.2),
          new three.Vector3(0, -1, 0)
        );
        const hits = [];
        for (const object of roof)
          object.traverse((mesh) => {
            if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
          });
        const visual = Math.max(...hits.map((hit) => hit.point.y)) / 0.2;
        const physical = engine.geometry.findSupport(xFeet, zFeet, { belowFeet: 40 }).heightFeet;
        assert.ok(
          Number.isFinite(visual) && Math.abs(physical - visual) < 1.5,
          `The cooper roof does not match physical support at ${x}, ${z}: ${visual} / ${physical}`
        );
      }
    } finally {
      releaseConstructionAssets(carpenter);
      releaseConstructionAssets(cooper);
      models.dispose();
    }
  }
);

test(
  'real protected inn jetty beams and corner brackets have physical collision without blocking open air',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    const spec = createStructure(
      createHearthfoldInn({ id: 'real-jetty', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
    );
    let assets;
    try {
      assets = await buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      assets.updateMatrixWorld(true);
      const engine = new TerrainEngine(25, 25);
      engine.placeStructure(spec);
      const cells = engine.geometry.getSolidCells();
      const occupied = (point) =>
        cells.some((cell) => pointInsideSolid(point, { ...cell.bounds, planes: cell.planes }));
      for (const [key, xs] of [
        ['hearthfold-inn-jetty-beam', [-5.25, -5, -4.75, -4.25]],
        ['hearthfold-inn-jetty-corner', [-6.1, -6, -5.9]],
      ]) {
        const pieces = assets.getObjectsByProperty('name', `ConstructionAsset:real-jetty:${key}`);
        let sampled = 0;
        for (const x of xs)
          for (const z of [-3.1, -2.9, -2.7, -2.5, -2.3, -2.1, 2.1, 2.3, 2.5, 2.7, 2.9, 3.1]) {
            const ray = new three.Raycaster(
              new three.Vector3(
                (spec.xFeet + (x * 10) / 3) * 0.2,
                (spec.baseFeet + 15) * 0.2,
                (spec.zFeet + (z * 10) / 3) * 0.2
              ),
              new three.Vector3(0, -1, 0)
            );
            const hits = [];
            for (const piece of pieces)
              piece.traverse((mesh) => {
                if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
              });
            for (const hit of hits) {
              const point = {
                x: hit.point.x / 0.2,
                y: hit.point.y / 0.2 - 0.02,
                z: hit.point.z / 0.2,
              };
              if (point.y >= spec.baseFeet + 9.4) continue;
              sampled++;
              assert.ok(occupied(point), `${key} lacks collision at ${x}, ${z}, ${point.y}`);
            }
          }
        assert.ok(sampled > 0, `No ${key} surfaces were sampled below the deck`);
      }
      assert.equal(
        occupied({
          x: spec.xFeet - (4.5 * 10) / 3,
          y: spec.baseFeet + 7.5,
          z: spec.zFeet + (2.5 * 10) / 3,
        }),
        false
      );
    } finally {
      releaseConstructionAssets(assets);
      models.dispose();
    }
  }
);

test(
  'real protected barn opening matches its physical wide entrance',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    const spec = createStructure(
      createHearthfoldBarn({ id: 'real-barn', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
    );
    let assets;
    try {
      assets = await buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      assets.updateMatrixWorld(true);
      const wall = assets.getObjectByName(
        'ConstructionAsset:real-barn:hearthfold-carpenter-barn-wall'
      );
      assert.ok(wall);
      const center = spec.xFeet + (spec.building.entryDoor.u - 0.5) * spec.lengthFeet;
      const hit = (offset) => {
        const ray = new three.Raycaster(
          new three.Vector3(
            (center + offset) * 0.2,
            (spec.baseFeet + 5) * 0.2,
            (spec.zFeet + spec.widthFeet / 2 + 1.5) * 0.2
          ),
          new three.Vector3(0, 0, -1),
          0,
          1
        );
        const hits = [];
        wall.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        return hits.length > 0;
      };
      for (const offset of [-3.5, 0, 3.5]) assert.equal(hit(offset), false);
      for (const offset of [-4.5, 4.5]) assert.equal(hit(offset), true);
    } finally {
      releaseConstructionAssets(assets);
      models.dispose();
    }
  }
);

test(
  'real protected chapel frame, roof and steps match the playable physical structure',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const registry = new ModelAssetCache();
    const cornerKey = 'hearthfold-chapel-buttress';
    const rawCornerKey = 'hearthfold-chapel-buttress-source-test';
    const models = new SceneryModels({
      root,
      registry: {
        resolveModelKey: (key) =>
          key === rawCornerKey ? rawCornerKey : registry.resolveModelKey(key),
        getModelDescriptor: (key) =>
          key === rawCornerKey
            ? { ...registry.getModelDescriptor(cornerKey), protectedAssetId: cornerKey }
            : registry.getModelDescriptor(key),
      },
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key === cornerKey ? rawCornerKey : key);
        const mesh = new three.Mesh(model.geometry, model.material);
        if (key === cornerKey) mesh.scale.setScalar(5 / 12);
        return mesh;
      },
    };
    const spec = createStructure(
      createHearthfoldChapel({
        id: 'real-chapel',
        xFeet: 60,
        zFeet: 60,
        baseFeet: 2 / 3,
      })
    );
    let assets;
    try {
      assets = await buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      assets.updateMatrixWorld(true);
      const door = assets.getObjectByName(
        'ConstructionAsset:real-chapel:hearthfold-chapel-door-frame'
      );
      const steps = assets.getObjectByName(
        'ConstructionAsset:real-chapel:hearthfold-chapel-entrance-steps'
      );
      assert.ok(door && steps);
      const center = spec.xFeet + (spec.building.entryDoor.u - 0.5) * spec.lengthFeet;
      const doorHit = (offset) => {
        const ray = new three.Raycaster(
          new three.Vector3(
            (center + offset) * 0.2,
            (spec.baseFeet + 4) * 0.2,
            (spec.zFeet + spec.widthFeet / 2 + 4) * 0.2
          ),
          new three.Vector3(0, 0, -1),
          0,
          2
        );
        const hits = [];
        door.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        return hits.length > 0;
      };
      for (const offset of [-2.5, 0, 2.5]) assert.equal(doorHit(offset), false);
      for (const offset of [-4, 4]) assert.equal(doorHit(offset), true);
      const roofs = assets.getObjectsByProperty(
        'name',
        'ConstructionAsset:real-chapel:hearthfold-chapel-slate-roof'
      );
      const gableWalls = assets.getObjectsByProperty(
        'name',
        'ConstructionAsset:real-chapel:hearthfold-chapel-rose-gable-wall'
      );
      const gableRoofs = assets.getObjectsByProperty(
        'name',
        'ConstructionAsset:real-chapel:hearthfold-chapel-rose-gable-roof'
      );
      assert.equal(roofs.length, 2);
      assert.equal(gableWalls.length, 2);
      assert.equal(gableRoofs.length, 2);
      const corners = assets.getObjectsByProperty(
        'name',
        'ConstructionAsset:real-chapel:hearthfold-chapel-buttress'
      );
      assert.equal(corners.length, 4);
      for (const corner of corners) {
        const pivot = corner.getWorldPosition(new three.Vector3());
        const bounds = new three.Box3().setFromObject(corner, true);
        const extentX = Math.max(pivot.x - bounds.min.x, bounds.max.x - pivot.x) / 0.2;
        const extentZ = Math.max(pivot.z - bounds.min.z, bounds.max.z - pivot.z) / 0.2;
        assert.ok(
          extentX < 3 && extentZ < 3,
          `The chapel corner projects too far into or beyond its walls: ${extentX}, ${extentZ}`
        );
        const uv = corner.geometry.getAttribute('uv');
        for (let index = 0; index < uv.count; index++)
          assert.ok(
            uv.getX(index) <= 0.75 || uv.getY(index) >= 0.15,
            'The repeated moss should not remain on the fitted corner post'
          );
      }
      const preparedCorner = await models.get(cornerKey);
      assert.equal(
        preparedCorner.geometry.getAttribute('position').count,
        corners[0].geometry.getAttribute('position').count
      );
      const eave = spec.baseFeet + 16;
      for (const wall of gableWalls)
        assert.ok(Math.abs(new three.Box3().setFromObject(wall, true).max.y / 0.2 - eave) < 0.03);
      for (const roof of gableRoofs)
        assert.ok(Math.abs(new three.Box3().setFromObject(roof, true).min.y / 0.2 - eave) < 0.03);
      const engine = new TerrainEngine(25, 25);
      engine.placeStructure(spec);
      const height = (objects, x, z, y = 15) => {
        const ray = new three.Raycaster(
          new three.Vector3(x * 0.2, y, z * 0.2),
          new three.Vector3(0, -1, 0)
        );
        const hits = [];
        for (const object of objects)
          object.traverse((mesh) => {
            if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
          });
        return hits.length ? Math.max(...hits.map(({ point }) => point.y)) / 0.2 : null;
      };
      for (const [x, z] of [
        [-2.7, -3.1],
        [-1, -1.2],
        [1, 0.2],
        [2.7, 3.1],
      ]) {
        const px = spec.xFeet + (x * 10) / 3,
          pz = spec.zFeet + (z * 10) / 3;
        const visual = height(roofs, px, pz);
        const physical = engine.geometry.findSupport(px, pz, { belowFeet: 70 }).heightFeet;
        assert.ok(
          visual !== null && Math.abs(visual - physical) < 1.7,
          `The chapel roof mismatches at ${x}, ${z}: ${visual} / ${physical}`
        );
      }
      for (const offset of [3, 4.5, 6]) {
        const z = spec.zFeet + spec.widthFeet / 2 + offset;
        const visual = height([steps], center, z, 2);
        const physical = engine.geometry.findSupport(center, z, { belowFeet: 4 }).heightFeet;
        assert.ok(
          visual !== null && Math.abs(visual - physical) < 0.12,
          `The chapel entry step mismatches at ${offset}: ${visual} / ${physical}`
        );
      }
    } finally {
      releaseConstructionAssets(assets);
      models.dispose();
    }
  }
);

test(
  'real protected L-shaped tavern roof follows the physical roof and leaves the notch open',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    const spec = createStructure(
      createHearthfoldTavern({ id: 'real-tavern', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
    );
    let assets;
    try {
      assets = await buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      assets.updateMatrixWorld(true);
      const roofs = [];
      assets.traverse((object) => {
        if (
          [
            'hearthfold-village-shop-tile-eave',
            'hearthfold-village-shop-tile-ridge',
            'hearthfold-tavern-tile-valley',
          ].some((key) => object.name === `ConstructionAsset:real-tavern:${key}`)
        )
          roofs.push(object);
      });
      const engine = new TerrainEngine(25, 25);
      engine.placeStructure(spec);
      const visualHeight = (x, z) => {
        const ray = new three.Raycaster(
          new three.Vector3(
            (spec.xFeet + (x * 10) / 3) * 0.2,
            15,
            (spec.zFeet + (z * 10) / 3) * 0.2
          ),
          new three.Vector3(0, -1, 0)
        );
        const hits = [];
        for (const roof of roofs)
          roof.traverse((mesh) => {
            if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
          });
        return hits.length ? Math.max(...hits.map(({ point }) => point.y)) / 0.2 : null;
      };
      for (const [x, z] of [
        [-3.1, -3.2],
        [-1.1, -2.7],
        [1.1, -3.2],
        [3.1, -2.7],
        [-3.1, 1.2],
        [-1.1, 2.7],
        [-0.4, -0.4],
        [-0.4, 0.4],
      ]) {
        const visual = visualHeight(x, z);
        const physical = engine.geometry.findSupport(
          spec.xFeet + (x * 10) / 3,
          spec.zFeet + (z * 10) / 3,
          { belowFeet: 70 }
        ).heightFeet;
        assert.ok(
          visual !== null && Math.abs(physical - visual) < 1.7,
          `The tavern roof mismatches at ${x}, ${z}: ${visual} / ${physical}`
        );
      }
      assert.equal(visualHeight(2, 2), null);
      assert.ok(
        engine.geometry.findSupport(spec.xFeet + 20 / 3, spec.zFeet + 20 / 3, {
          belowFeet: 70,
        }).heightFeet < spec.baseFeet
      );
    } finally {
      releaseConstructionAssets(assets);
      models.dispose();
    }
  }
);

test(
  'real protected workshop roofs track their physical roof support',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    try {
      for (const [create, roofKeys, tolerance] of [
        [
          createHearthfoldWeaver,
          [
            'hearthfold-weaver-slate-mid',
            'hearthfold-log-home-slate-eave',
            'hearthfold-log-home-slate-ridge',
          ],
          1.7,
        ],
        [
          createHearthfoldTailor,
          [
            'hearthfold-tailor-tile-hip',
            'hearthfold-village-shop-tile-eave',
            'hearthfold-village-shop-tile-ridge',
          ],
          1.5,
        ],
        [
          createHearthfoldHerbalist,
          ['hearthfold-log-home-slate-eave', 'hearthfold-log-home-slate-ridge'],
          1.7,
        ],
        [
          createHearthfoldBarn,
          [
            'hearthfold-log-home-slate-eave',
            'hearthfold-weaver-slate-mid',
            'hearthfold-log-home-slate-ridge',
          ],
          1.7,
        ],
        [
          createHearthfoldMerchantResidence,
          [
            'hearthfold-village-shop-tile-eave',
            'hearthfold-townhouse-tile-mid',
            'hearthfold-village-shop-tile-ridge',
          ],
          1.7,
        ],
      ]) {
        const spec = createStructure(
          create({ id: 'real-workshop', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
        );
        const assets = await buildConstructionAssets({
          specs: [spec],
          three,
          worldUnitsPerFoot: 0.2,
          modelAssetCache: cache,
          strict: true,
        });
        try {
          assets.updateMatrixWorld(true);
          const roof = [];
          assets.traverse((object) => {
            if (roofKeys.some((key) => object.name === `ConstructionAsset:real-workshop:${key}`))
              roof.push(object);
          });
          const engine = new TerrainEngine(25, 25);
          engine.placeStructure(spec);
          for (const [x, z] of [
            [-2.1, 0.2],
            [0.2, -1.2],
            [0.2, 0.2],
            [0.2, 1.2],
            [2.1, 0.2],
          ]) {
            const xFeet = spec.xFeet + (x * 10) / 3;
            const zFeet = spec.zFeet + (z * 10) / 3;
            const ray = new three.Raycaster(
              new three.Vector3(xFeet * 0.2, 15, zFeet * 0.2),
              new three.Vector3(0, -1, 0)
            );
            const hits = [];
            for (const object of roof)
              object.traverse((mesh) => {
                if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
              });
            const visual = Math.max(...hits.map((hit) => hit.point.y)) / 0.2;
            const physical = engine.geometry.findSupport(xFeet, zFeet, {
              belowFeet: 70,
            }).heightFeet;
            assert.ok(
              Number.isFinite(visual) && Math.abs(physical - visual) < tolerance,
              `${spec.name} roof mismatch at ${x}, ${z}: ${visual} / ${physical}`
            );
          }
        } finally {
          releaseConstructionAssets(assets);
        }
      }
    } finally {
      models.dispose();
    }
  }
);

for (const [label, create, floorChecks] of [
  [
    'townhouse',
    createHearthfoldTownhouse,
    [
      [23, 7, false],
      [19, 7, true],
      [23, 16, true],
    ],
  ],
  [
    'inn',
    createHearthfoldInn,
    [
      [20, 10, false],
      [10, 10, true],
      [20, 17, true],
    ],
  ],
  [
    'merchant',
    createHearthfoldMerchantResidence,
    [
      [13, 10, false],
      [23, 10, true],
      [13, 17, true],
    ],
  ],
])
  test(
    `real protected ${label} stairs and floor tiles align with the physical route and opening`,
    { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
    async () => {
      const root = path.resolve('.');
      const keys = await loadProtectedAssetKeys(
        root,
        process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
      );
      if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
      const models = new SceneryModels({
        root,
        registry: new ModelAssetCache(),
        protectedAssetKeys: keys,
      });
      const cache = {
        async getModel(key) {
          const model = await models.get(key);
          return new three.Mesh(model.geometry, model.material);
        },
      };
      const spec = createStructure(
        create({ id: `real-${label}`, xFeet: 60, zFeet: 60, baseFeet: 1.5 })
      );
      const stairs = buildingStairs(spec);
      const interior = {
        ...spec,
        xFeet: spec.lengthFeet / 2,
        zFeet: spec.widthFeet / 2,
        baseFeet: 0,
        angleRadians: 0,
        nativeInterior: true,
      };
      let ground;
      let upper;
      try {
        ground = await buildConstructionAssets({
          specs: [{ ...interior, nativeFloor: 0 }],
          three,
          worldUnitsPerFoot: 0.2,
          modelAssetCache: cache,
          strict: true,
        });
        upper = await buildConstructionAssets({
          specs: [{ ...interior, nativeFloor: 1 }],
          three,
          worldUnitsPerFoot: 0.2,
          modelAssetCache: cache,
          strict: true,
        });
        ground.updateMatrixWorld(true);
        upper.updateMatrixWorld(true);
        const model = ground.getObjectByName(
          `ConstructionAsset:real-${label}:hearthfold-townhouse-straight-stairs`
        );
        assert.ok(model);
        for (const point of stairs.path) {
          const ray = new three.Raycaster(
            new three.Vector3(point.x * 0.2, (point.y + 0.2) * 0.2, point.z * 0.2),
            new three.Vector3(0, -1, 0),
            0,
            0.08
          );
          const hits = [];
          model.traverse((mesh) => {
            if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
          });
          assert.ok(
            hits.some((hit) => Math.abs(hit.point.y / 0.2 - point.y) < 0.03),
            `The model does not meet the physical tread at ${point.y} feet`
          );
        }
        const floorTiles = upper.getObjectsByProperty(
          'name',
          `ConstructionAsset:real-${label}:hearthfold-cottage-floor`
        );
        const floorAt = (x, z) => {
          const ray = new three.Raycaster(
            new three.Vector3(x * 0.2, 0.5, z * 0.2),
            new three.Vector3(0, -1, 0),
            0,
            1
          );
          const hits = [];
          for (const tile of floorTiles)
            tile.traverse((mesh) => {
              if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
            });
          return hits.length > 0;
        };
        for (const [x, z, expected] of floorChecks) assert.equal(floorAt(x, z), expected);
      } finally {
        releaseConstructionAssets(ground);
        releaseConstructionAssets(upper);
        models.dispose();
      }
    }
  );

test(
  'real protected inn guest-wall openings match the physical room entrances',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    const spec = createStructure(
      createHearthfoldInn({ id: 'real-rooms', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
    );
    let assets;
    try {
      assets = await buildConstructionAssets({
        specs: [
          {
            ...spec,
            xFeet: spec.lengthFeet / 2,
            zFeet: spec.widthFeet / 2,
            baseFeet: 0,
            angleRadians: 0,
            nativeInterior: true,
            nativeFloor: 1,
          },
        ],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      assets.updateMatrixWorld(true);
      const walls = [
        ...assets.getObjectsByProperty(
          'name',
          'ConstructionAsset:real-rooms:hearthfold-cottage-wall'
        ),
        ...assets.getObjectsByProperty(
          'name',
          'ConstructionAsset:real-rooms:hearthfold-carpenter-barn-wall'
        ),
      ];
      const hitWall = (x, z) => {
        const ray = new three.Raycaster(
          new three.Vector3((x - 3) * 0.2, 1, z * 0.2),
          new three.Vector3(1, 0, 0),
          0,
          1.2
        );
        const hits = [];
        for (const wall of walls)
          wall.traverse((mesh) => {
            if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
          });
        return hits.length > 0;
      };
      for (const x of [40 / 3, 80 / 3]) {
        assert.equal(hitWall(x, 5), true);
        assert.equal(hitWall(x, 13), false);
        assert.equal(hitWall(x, 18.5), true);
      }
    } finally {
      releaseConstructionAssets(assets);
      models.dispose();
    }
  }
);

test(
  'real protected smithy sections retain their authored open workshop and roof alignment',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async () => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    if (!keys?.get('hearthfold-v1')) throw new Error('The Hearthfold pilot key is unavailable');
    const models = new SceneryModels({
      root,
      registry: new ModelAssetCache(),
      protectedAssetKeys: keys,
    });
    const cache = {
      async getModel(key) {
        const model = await models.get(key);
        return new three.Mesh(model.geometry, model.material);
      },
    };
    const spec = createStructure(
      createHearthfoldSmithy({ id: 'real-smithy', xFeet: 60, zFeet: 60, baseFeet: 8 / 15 })
    );
    let exterior;
    let interior;
    try {
      exterior = await buildConstructionAssets({
        specs: [spec],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      interior = await buildConstructionAssets({
        specs: [
          {
            ...spec,
            xFeet: spec.lengthFeet / 2,
            zFeet: spec.widthFeet / 2,
            baseFeet: 0,
            angleRadians: 0,
            nativeInterior: true,
          },
        ],
        three,
        worldUnitsPerFoot: 0.2,
        modelAssetCache: cache,
        strict: true,
      });
      const base = exterior.getObjectByName('ConstructionAsset:real-smithy:hearthfold-smithy-base');
      const roof = exterior.getObjectByName('ConstructionAsset:real-smithy:hearthfold-smithy-roof');
      assert.ok(base && roof);
      const baseBounds = new three.Box3().setFromObject(base, true);
      const roofBounds = new three.Box3().setFromObject(roof, true);
      assert.ok(Math.abs(baseBounds.max.y - roofBounds.min.y) < 0.001);
      assert.ok(base.geometry.getAttribute('uv'));
      assert.ok(roof.geometry.getAttribute('uv'));
      const engine = new TerrainEngine(25, 25);
      engine.placeStructure(spec);
      exterior.updateMatrixWorld(true);
      for (const z of [-2, -1, 0, 1, 2]) {
        const xFeet = spec.xFeet - 20 / 3;
        const zFeet = spec.zFeet + (z * 10) / 3;
        const ray = new three.Raycaster(
          new three.Vector3(xFeet * 0.2, 10, zFeet * 0.2),
          new three.Vector3(0, -1, 0)
        );
        const hits = [];
        roof.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        const visual = Math.max(...hits.map((hit) => hit.point.y)) / 0.2;
        const physical = engine.geometry.findSupport(xFeet, zFeet, { belowFeet: 40 }).heightFeet;
        assert.ok(Number.isFinite(visual) && Math.abs(physical - visual) < 0.25);
      }
      const quench = exterior.getObjectByName(
        'ConstructionAsset:real-smithy:hearthfold-smithy-quench-trough'
      );
      for (const fixture of hearthfoldSmithyFixtures()) {
        const { min, max } = fixture.bounds;
        const ray = new three.Raycaster(
          new three.Vector3(
            (spec.xFeet + (min.x + max.x) / 2) * 0.2,
            (spec.baseFeet + max.y + 1) * 0.2,
            (spec.zFeet + (min.z + max.z) / 2) * 0.2
          ),
          new three.Vector3(0, -1, 0)
        );
        const hits = [];
        (fixture.id === 'quench' ? quench : base).traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        const visible = Math.max(...hits.map((hit) => hit.point.y)) / 0.2;
        assert.ok(
          visible > spec.baseFeet + 1 && visible <= spec.baseFeet + max.y + 0.15,
          `The physical ${fixture.id} does not cover its visible model`
        );
      }
      for (const post of structureVolumes(spec).filter(({ id }) =>
        id.startsWith(`${spec.id}-post-`)
      )) {
        const { min, max } = post.bounds;
        const ray = new three.Raycaster(
          new three.Vector3(
            (max.x + 1) * 0.2,
            ((min.y + max.y) / 2) * 0.2,
            ((min.z + max.z) / 2) * 0.2
          ),
          new three.Vector3(-1, 0, 0),
          0,
          (max.x - min.x + 2) * 0.2
        );
        const hits = [];
        base.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        assert.ok(hits.length, `The physical ${post.id} has no matching support post`);
      }
      for (const entry of HEARTHFOLD_SMITHY_ENTRIES) {
        const ray = new three.Raycaster(
          new three.Vector3(
            (spec.xFeet + (entry.u - 0.5) * spec.lengthFeet) * 0.2,
            (spec.baseFeet + 5) * 0.2,
            (spec.zFeet + 26 / 3) * 0.2
          ),
          new three.Vector3(0, 0, -1),
          0,
          0.4
        );
        const hits = [];
        base.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
        assert.equal(hits.length, 0, `The visible ${entry.id} is not an open bay`);
      }
      assert.ok(interior.getObjectByName('ConstructionAsset:real-smithy:hearthfold-smithy-base'));
      assert.equal(
        interior.getObjectByName('ConstructionAsset:real-smithy:hearthfold-smithy-roof'),
        undefined
      );
    } finally {
      releaseConstructionAssets(exterior);
      releaseConstructionAssets(interior);
      models.dispose();
    }
  }
);

function measureHearthfoldGripRadius(model, { source, equipment }) {
  // The rigid body contains the grip; moving strings, limbs and levers are separate meshes.
  const mesh = model.getObjectByName(source);
  assert.ok(mesh?.isMesh, source);
  const { index, attributes } = mesh.geometry;
  const axis = new three.Vector3(...equipment.handleAxis);
  const grip = new three.Vector3(...equipment.grip);
  const vertex = (i) =>
    new three.Vector3()
      .fromBufferAttribute(attributes.position, index ? index.getX(i) : i)
      .applyMatrix4(mesh.matrixWorld)
      .sub(grip);
  const segments = [];
  for (let i = 0; i < (index?.count ?? attributes.position.count); i += 3) {
    const triangle = [vertex(i), vertex(i + 1), vertex(i + 2)];
    const cut = [];
    for (let edge = 0; edge < 3; edge++) {
      const a = triangle[edge],
        b = triangle[(edge + 1) % 3];
      const da = a.dot(axis),
        db = b.dot(axis);
      if (Math.abs(da) < 1e-8) cut.push(a);
      if (da * db < 0) cut.push(a.clone().lerp(b, da / (da - db)));
    }
    if (cut.length)
      segments.push({
        min: Math.min(...cut.map((p) => p.x)),
        max: Math.max(...cut.map((p) => p.x)),
        radius: Math.max(...cut.map((p) => p.length())),
      });
  }
  // X is transverse to both the upright handles and the crossbow stock. At the
  // grip plane the sabre's knuckle guard occupies a separate, disjoint X span.
  const spans = [];
  for (const segment of segments.sort((a, b) => a.min - b.min)) {
    const span = spans.at(-1);
    if (!span || segment.min > span.max + 1e-7) spans.push(segment);
    else {
      span.max = Math.max(span.max, segment.max);
      span.radius = Math.max(span.radius, segment.radius);
    }
  }
  const handle = spans.find(({ min, max }) => min <= 0 && max >= 0);
  assert.ok(handle?.radius > 0, `Cannot measure grip for ${source}`);
  return Number(handle.radius.toFixed(5));
}

test(
  'real protected sprite equipment retains authenticated materials, grip-local metres and string attachments',
  { skip: !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE },
  async (t) => {
    const root = path.resolve('.');
    const keys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    const manifest = JSON.parse(
      await fs.readFile(
        path.join(root, 'assets', 'terrain', 'source-packs', 'hearthfold', 'ENCRYPTED-MODELS.json'),
        'utf8'
      )
    );
    const records = new Map(manifest.files.map((record) => [record.assetId, record]));
    const allowed = new Set(HEARTHFOLD_WEAPON_ASSETS.map((asset) => asset.path));
    const fetch = globalThis.fetch;
    const { self, createImageBitmap } = globalThis;
    t.after(() => {
      globalThis.fetch = fetch;
      if (self === undefined) delete globalThis.self;
      else globalThis.self = self;
      if (createImageBitmap === undefined) delete globalThis.createImageBitmap;
      else globalThis.createImageBitmap = createImageBitmap;
    });
    globalThis.self = globalThis;
    globalThis.createImageBitmap = async (blob) => {
      const { data, info } = await sharp(Buffer.from(await blob.arrayBuffer()))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return { data, width: info.width, height: info.height };
    };
    globalThis.fetch = async (url, options) => {
      if (url.startsWith('blob:nodedata:')) return fetch(url, options);
      assert.ok(allowed.has(url), 'An equipment model requested an external resource');
      return new Response(await fs.readFile(url));
    };
    const cache = new ModelAssetCache();
    await assert.rejects(cache.getModel('hearthfold-weapon-bow'), /access/i);
    cache.setProtectedAssetKeyProvider((id) => keys.get(id));
    const near = (a, b, tolerance = 0.00006) =>
      a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < tolerance, `${a} vs ${b}`));
    const registeredRadii = {};
    const measuredRadii = {};
    for (const asset of HEARTHFOLD_WEAPON_ASSETS) {
      const descriptor = cache.getModelDescriptor(asset.id);
      const bytes = await decryptProtectedAsset({
        encrypted: await fs.readFile(descriptor.path),
        key: keys.get(descriptor.protectedKeyId),
        keyId: descriptor.protectedKeyId,
        assetId: asset.id,
      });
      assert.equal(
        createHash('sha256').update(Buffer.from(bytes)).digest('hex'),
        records.get(asset.id).sourceSha256
      );
      const model = await cache.getModel(asset.id);
      await cache.whenModelReady(asset.id);
      const box = new three.Box3().setFromObject(model, true);
      near(model.position.toArray(), [0, 0, 0]);
      near(model.quaternion.toArray(), [0, 0, 0, 1]);
      near(model.scale.toArray(), [1, 1, 1]);
      near(box.min.toArray(), descriptor.equipment.restBounds.min);
      near(box.max.toArray(), descriptor.equipment.restBounds.max);
      registeredRadii[asset.id] = descriptor.equipment.gripRadius;
      measuredRadii[asset.id] = measureHearthfoldGripRadius(model, asset);
      const restStringPoints = [];
      model.traverse((node) => {
        if (!node.isMesh) return;
        assert.ok(node.material.map?.image?.width > 0, `Missing original material: ${asset.id}`);
        if (!node.name.includes('_String')) return;
        const attribute = node.geometry.getAttribute('position');
        for (let i = 0; i < attribute.count; i++) {
          restStringPoints.push(
            new three.Vector3().fromBufferAttribute(attribute, i).applyMatrix4(node.matrixWorld)
          );
        }
      });
      for (const point of Object.values(descriptor.equipment.attachments ?? {})) {
        const target = new three.Vector3(...point);
        assert.ok(
          restStringPoints.some((vertex) => vertex.distanceTo(target) < 0.005),
          asset.id
        );
      }
    }
    assert.deepEqual(registeredRadii, measuredRadii);
    cache.setProtectedAssetKeyProvider(null);
    await assert.rejects(cache.getModel('hearthfold-weapon-bow'), /access/i);
  }
);

test('a protected embedded model decrypts for the real GLTF loader and rejects tampering or another identity', async () => {
  const key = randomBytes(32);
  const options = { key, keyId: 'fixture-pack-v1', assetId: 'fixture-model' };
  const original = glb();
  const first = encryptProtectedAsset(original, options);
  const second = encryptProtectedAsset(original, options);
  assert.notDeepEqual(first, second);

  const decrypted = await decryptProtectedAsset({
    encrypted: first,
    key: key.toString('base64'),
    keyId: options.keyId,
    assetId: options.assetId,
    crypto: webcrypto,
  });
  assert.deepEqual(Buffer.from(decrypted), original);
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  assert.ok((await new GLTFLoader().parseAsync(decrypted, '')).scene);

  const tampered = Buffer.from(first);
  tampered[tampered.length - 1] ^= 1;
  for (const changes of [
    { encrypted: tampered },
    { assetId: 'another-model' },
    { keyId: 'another-pack' },
    { key: randomBytes(32).toString('base64') },
  ]) {
    await assert.rejects(
      decryptProtectedAsset({
        encrypted: first,
        key: key.toString('base64'),
        keyId: options.keyId,
        assetId: options.assetId,
        crypto: webcrypto,
        ...changes,
      }),
      /integrity|invalid/i
    );
  }
});

test('protected models cannot reference external textures or other files', () => {
  assert.throws(
    () =>
      encryptProtectedAsset(glb({ images: [{ uri: 'texture.png' }] }), {
        key: randomBytes(32),
        keyId: 'fixture-pack-v1',
        assetId: 'fixture-model',
      }),
    /embed/i
  );
});

test('keyrings are explicit, well-formed and outside the served application checkout', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-protected-keyring-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'checkout');
  await fs.mkdir(root);
  const filename = path.join(directory, 'private-keyring.json');
  const key = randomBytes(32).toString('base64');
  await fs.writeFile(filename, JSON.stringify({ version: 1, keys: { 'fixture-pack-v1': key } }));
  assert.equal(await loadProtectedAssetKeys(root), null);
  const keys = await loadProtectedAssetKeys(root, filename);
  assert.equal(keys.get('fixture-pack-v1'), key);
  assert.equal(keys.get('missing'), null);
  assert.equal(JSON.stringify(keys).includes(key), false);
  const inside = path.join(root, 'keys.json');
  await fs.copyFile(filename, inside);
  await assert.rejects(loadProtectedAssetKeys(root, inside), /outside/i);
  await assert.rejects(loadProtectedAssetKeys(root, 'relative-keyring.json'), /absolute/i);
  await fs.writeFile(filename, JSON.stringify({ version: 1, keys: { 'fixture-pack-v1': 'bad' } }));
  await assert.rejects(loadProtectedAssetKeys(root, filename), /invalid/i);
});

test('the packaging command reads only external plaintext and keys and refuses to overwrite output', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-protected-cli-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'checkout');
  await fs.mkdir(path.join(root, 'tools', 'cloud'), { recursive: true });
  await fs.mkdir(path.join(root, 'src', 'core'), { recursive: true });
  await fs.copyFile(
    path.join(__dirname, '..', '..', 'tools', 'cloud', 'protected-assets.js'),
    path.join(root, 'tools', 'cloud', 'protected-assets.js')
  );
  await fs.copyFile(
    path.join(__dirname, '..', '..', 'src', 'core', 'ProtectedAsset.js'),
    path.join(root, 'src', 'core', 'ProtectedAsset.js')
  );
  const input = path.join(directory, 'fixture.glb');
  const keyring = path.join(directory, 'keyring.json');
  const key = randomBytes(32).toString('base64');
  await fs.writeFile(input, glb());
  await fs.writeFile(keyring, JSON.stringify({ version: 1, keys: { 'fixture-pack-v1': key } }));
  const command = [
    path.join(root, 'tools', 'cloud', 'protected-assets.js'),
    '--input',
    input,
    '--keyring-file',
    keyring,
    '--key-id',
    'fixture-pack-v1',
    '--asset-id',
    'fixture-model',
    '--output',
    path.join('assets', 'protected', 'fixture-model.ttasset'),
  ];
  const first = spawnSync(process.execPath, command, { cwd: root, encoding: 'utf8' });
  assert.ifError(first.error);
  assert.equal(first.status, 0, first.stderr);
  assert.equal((first.stdout + first.stderr).includes(key), false);
  const encrypted = await fs.readFile(
    path.join(root, 'assets', 'protected', 'fixture-model.ttasset')
  );
  assert.deepEqual(
    Buffer.from(
      await decryptProtectedAsset({
        encrypted,
        key,
        keyId: 'fixture-pack-v1',
        assetId: 'fixture-model',
        crypto: webcrypto,
      })
    ),
    glb()
  );
  const repeat = spawnSync(process.execPath, command, { cwd: root, encoding: 'utf8' });
  assert.equal(repeat.status, 1);
  assert.deepEqual(
    await fs.readFile(path.join(root, 'assets', 'protected', 'fixture-model.ttasset')),
    encrypted
  );
  const privateInput = path.join(root, 'unapproved.glb');
  await fs.copyFile(input, privateInput);
  const inside = [...command];
  inside[2] = privateInput;
  assert.equal(spawnSync(process.execPath, inside, { cwd: root }).status, 1);
});

test('the model cache renders protected GLB in memory and never falls back to plaintext', async (t) => {
  const key = randomBytes(32);
  const encrypted = encryptProtectedAsset(
    glb({
      materials: [{ name: 'rock' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    }),
    {
      key,
      keyId: 'fixture-pack-v1',
      assetId: 'fixture-model',
    }
  );
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  let downloads = 0;
  globalThis.fetch = async (url) => {
    downloads++;
    assert.equal(url, 'assets/protected/fixture-model.ttasset');
    return new Response(encrypted);
  };
  const cache = new ModelAssetCache();
  cache._registry['fixture-model'] = {
    path: 'assets/protected/fixture-model.ttasset',
    format: 'GLB',
    protectedKeyId: 'fixture-pack-v1',
  };
  cache.setProtectedAssetKeyProvider(async () => key.toString('base64'));
  const [first, second] = await Promise.all([
    cache.getModel('fixture-model'),
    cache.getModel('fixture-model'),
  ]);
  assert.ok(first.isObject3D);
  assert.ok(second.isObject3D);
  let mesh = false;
  first.traverse((node) => {
    if (node.isMesh) mesh = true;
  });
  assert.equal(mesh, true);
  assert.equal(downloads, 1);
  assert.equal(cache._textureLoader, null);
  await cache.whenModelReady('fixture-model');

  const denied = new ModelAssetCache();
  denied._registry['fixture-model'] = cache._registry['fixture-model'];
  denied.setProtectedAssetKeyProvider(async () => {
    throw new Error('Membership revoked');
  });
  await assert.rejects(denied.getModel('fixture-model'), /Membership revoked/);
  assert.equal(downloads, 2);
  const external = new ModelAssetCache();
  external._registry['fixture-model'] = {
    ...cache._registry['fixture-model'],
    textures: { baseColor: 'external.png' },
  };
  external.setProtectedAssetKeyProvider(async () => key.toString('base64'));
  await assert.rejects(external.getModel('fixture-model'), /embed textures/i);
  assert.equal(downloads, 2);
});

test('host visibility uses encrypted models only in memory and matches the authorized browser geometry', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-scenery-visibility-'));
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const key = randomBytes(32);
  const encrypted = encryptProtectedAsset(glb(), {
    key,
    keyId: 'fixture-pack-v1',
    assetId: 'fixture-model',
  });
  const folder = path.join(directory, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  const filename = path.join(folder, 'fixture-model.ttasset');
  await fs.writeFile(filename, encrypted);
  const descriptor = {
    path: 'assets/protected/fixture-model.ttasset',
    format: 'GLB',
    protectedKeyId: 'fixture-pack-v1',
    inferTextures: false,
    inferFoliage: false,
  };
  const hostRegistry = new ModelAssetCache();
  hostRegistry._registry['fixture-model'] = descriptor;
  const models = new SceneryModels({
    root: directory,
    registry: hostRegistry,
    protectedAssetKeys: { get: (id) => (id === 'fixture-pack-v1' ? key.toString('base64') : null) },
  });
  const host = await models.get('fixture-model');
  globalThis.fetch = async () => new Response(encrypted);
  const browserRegistry = new ModelAssetCache();
  browserRegistry._registry['fixture-model'] = descriptor;
  browserRegistry.setProtectedAssetKeyProvider(async () => key.toString('base64'));
  const browser = createPlaceableModelGeometry(
    three,
    await browserRegistry.getModel('fixture-model')
  );
  const sight = new TerrainSightMask({ three, unrestricted: true });
  const { mask } = await buildSceneryVisibilityMask({
    three,
    geometry: host.geometry,
    material: host.material,
    sight,
    crypto: webcrypto,
  });
  const visible = await applySceneryVisibilityMask({
    three,
    geometry: browser.geometry,
    material: browser.material,
    mask,
    crypto: webcrypto,
  });
  assert.ok(visible.getAttribute('position').count > 0);
  assert.deepEqual(await fs.readFile(filename), encrypted);
  assert.deepEqual(await fs.readdir(folder), ['fixture-model.ttasset']);
  assert.equal(JSON.stringify(mask).includes('position'), false);
  assert.equal(JSON.stringify(mask).includes(key.toString('base64')), false);
  const unavailable = new SceneryModels({ root: directory, registry: hostRegistry });
  await assert.rejects(unavailable.get('fixture-model'), /key.*unavailable/i);
  visible.dispose();
  browser.geometry.dispose();
  models.dispose();
  unavailable.dispose();
});

test('derived cave tiles authenticate their source envelope and match host visibility geometry', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-derived-tile-'));
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const key = randomBytes(32);
  const baseId = 'hearthfold-cave-floor-a';
  const source = glb({
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [-2, 0, -2],
        max: [2, 0, 2],
      },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
  });
  const binaryOffset = 28 + source.readUInt32LE(12);
  [-2, 0, -2, 2, 0, -2, -2, 0, 2].forEach((value, index) =>
    source.writeFloatLE(value, binaryOffset + index * 4)
  );
  const encrypted = encryptProtectedAsset(source, {
    key,
    keyId: 'hearthfold-v1',
    assetId: baseId,
  });
  const folder = path.join(directory, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, `${baseId}.ttasset`), encrypted);
  globalThis.fetch = async () => new Response(encrypted);
  const registry = new ModelAssetCache();
  registry.setProtectedAssetKeyProvider(async () => key.toString('base64'));
  const models = new SceneryModels({
    root: directory,
    protectedAssetKeys: { get: (id) => (id === 'hearthfold-v1' ? key.toString('base64') : null) },
  });
  try {
    for (const tileId of [
      'hearthfold-cave-floor-a-ne',
      'hearthfold-cave-floor-a-plain',
      'hearthfold-cave-floor-a-plain-ne',
    ]) {
      const browser = createPlaceableModelGeometry(three, await registry.getModel(tileId), tileId);
      try {
        const host = await models.get(tileId);
        assert.deepEqual(
          Array.from(host.geometry.getAttribute('position').array),
          Array.from(browser.geometry.getAttribute('position').array)
        );
      } finally {
        browser.geometry.dispose();
      }
    }
    const tileId = 'hearthfold-cave-floor-a-ne';
    const wrongIdentity = new ModelAssetCache();
    wrongIdentity._registry[tileId] = {
      ...registry.getModelDescriptor(tileId),
      protectedAssetId: 'another-model',
    };
    wrongIdentity.setProtectedAssetKeyProvider(async () => key.toString('base64'));
    await assert.rejects(wrongIdentity.getModel(tileId), /integrity|invalid/i);
  } finally {
    models.dispose();
  }
});

test('derived smithy sections use the same protected geometry for host and player', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-derived-smithy-'));
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const key = randomBytes(32);
  const source = glb({
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 8, 1],
      },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
  });
  const binaryOffset = 28 + source.readUInt32LE(12);
  [0, 0, 0, 1, 0, 0, 0, 8, 1].forEach((value, index) =>
    source.writeFloatLE(value, binaryOffset + index * 4)
  );
  const encrypted = encryptProtectedAsset(source, {
    key,
    keyId: 'hearthfold-v1',
    assetId: 'hearthfold-smithy-source',
  });
  const folder = path.join(directory, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'hearthfold-smithy-source.ttasset'), encrypted);
  globalThis.fetch = async () => new Response(encrypted);
  const registry = new ModelAssetCache();
  registry.setProtectedAssetKeyProvider(async () => key.toString('base64'));
  const models = new SceneryModels({
    root: directory,
    protectedAssetKeys: { get: (id) => (id === 'hearthfold-v1' ? key.toString('base64') : null) },
  });
  try {
    for (const id of ['hearthfold-smithy-base', 'hearthfold-smithy-roof']) {
      const browser = createPlaceableModelGeometry(
        three,
        await registry.getModel('hearthfold-smithy-source'),
        id
      );
      try {
        const host = await models.get(id);
        for (const attribute of ['position', 'uv'])
          assert.deepEqual(
            Array.from(host.geometry.getAttribute(attribute).array),
            Array.from(browser.geometry.getAttribute(attribute).array)
          );
      } finally {
        browser.geometry.dispose();
      }
    }
  } finally {
    models.dispose();
  }
});

test('cave wall relief has the same protected geometry on host and browser', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-wall-relief-'));
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const source = glb({
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [-2, 0, -2],
        max: [2, 4, 1.3],
      },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
  });
  const binaryOffset = 28 + source.readUInt32LE(12);
  [-2, 0, -2, -1, 2, 0, 2, 4, 1.3].forEach((value, index) =>
    source.writeFloatLE(value, binaryOffset + index * 4)
  );
  const key = randomBytes(32);
  const baseId = 'hearthfold-cave-wall-a';
  const encrypted = encryptProtectedAsset(source, {
    key,
    keyId: 'hearthfold-v1',
    assetId: baseId,
  });
  const cornerId = 'hearthfold-cave-wall-corner-inner';
  const encryptedCorner = encryptProtectedAsset(source, {
    key,
    keyId: 'hearthfold-v1',
    assetId: cornerId,
  });
  const folder = path.join(directory, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, `${baseId}.ttasset`), encrypted);
  await fs.writeFile(path.join(folder, `${cornerId}.ttasset`), encryptedCorner);
  globalThis.fetch = async (url) =>
    new Response(String(url).includes(cornerId) ? encryptedCorner : encrypted);
  const registry = new ModelAssetCache();
  registry.setProtectedAssetKeyProvider(async () => key.toString('base64'));
  const models = new SceneryModels({
    root: directory,
    protectedAssetKeys: { get: (id) => (id === 'hearthfold-v1' ? key.toString('base64') : null) },
  });
  try {
    for (const tileId of [
      'hearthfold-cave-wall-a-relief-1-full',
      'hearthfold-cave-wall-a-relief-1-left',
      'hearthfold-cave-wall-a-recess-relief-1-full',
      'hearthfold-cave-wall-a-recess-relief-1-left',
      `${cornerId}-x`,
      `${cornerId}-z`,
    ]) {
      const browser = createPlaceableModelGeometry(three, await registry.getModel(tileId), tileId);
      try {
        const host = await models.get(tileId);
        for (const name of ['position', 'normal', 'uv']) {
          const actual = host.geometry.getAttribute(name);
          const expected = browser.geometry.getAttribute(name);
          assert.equal(Boolean(actual), Boolean(expected));
          if (actual) assert.deepEqual(Array.from(actual.array), Array.from(expected.array));
        }
        if (!tileId.startsWith(cornerId)) {
          const positions = host.geometry.getAttribute('position');
          const offset = tileId.includes('-recess-') ? -0.66 : 0;
          assert.ok(
            Array.from({ length: positions.count }, (_, index) => index).some(
              (index) =>
                Math.abs(positions.getX(index) + 0.5) < 1e-6 &&
                Math.abs(positions.getY(index) - 1) < 1e-6 &&
                positions.getZ(index) > offset + 0.1
            )
          );
          if (offset) {
            host.geometry.computeBoundingBox();
            assert.ok(host.geometry.boundingBox.max.z <= 0);
          }
        }
      } finally {
        browser.geometry.dispose();
      }
    }
  } finally {
    models.dispose();
  }
});

test('host visibility can prepare textured FBX models without browser globals', async () => {
  const documentBefore = globalThis.document;
  const windowBefore = globalThis.window;
  const models = new SceneryModels({ root: path.resolve(__dirname, '..', '..') });
  try {
    const model = await models.get('mushroom-glow');
    assert.ok(model.geometry.getAttribute('position').count > 0);
    const texture = (Array.isArray(model.material) ? model.material : [model.material]).find(
      (material) => material.map
    ).map;
    assert.ok(texture.image.sceneryAlpha);
    assert.equal(globalThis.document, documentBefore);
    assert.equal(globalThis.window, windowBefore);
    const rock = await models.get('rock-1');
    assert.equal(rock, await models.get('rock-medium-1'));
    assert.ok(rock.material.map.image.sceneryAlpha);
  } finally {
    models.dispose();
  }
});

test('host visibility loads external GLTF buffers without browser globals', () => {
  const root = path.resolve(__dirname, '..', '..');
  const script = `
    const { SceneryModels } = require('./tools/scenery-models.js');
    (async () => {
      const models = new SceneryModels({ root: process.cwd() });
      try {
        const model = await models.get('source-medieval-wall-door');
        if (!model.geometry.getAttribute('position').count) throw new Error('Missing model geometry');
      } finally {
        models.dispose();
      }
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test('host visibility loads protected GLB data buffers without browser globals', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-scenery-glb-buffer-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'assets-root');
  const folder = path.join(root, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  const original = glb();
  const binary = original.subarray(28 + original.readUInt32LE(12));
  const model = glb({
    buffers: [
      {
        byteLength: binary.length,
        uri: `data:application/octet-stream;base64,${binary.toString('base64')}`,
      },
    ],
  });
  const key = randomBytes(32);
  const keyring = path.join(directory, 'keys.json');
  await fs.writeFile(
    keyring,
    JSON.stringify({ version: 1, keys: { 'fixture-pack-v1': key.toString('base64') } })
  );
  await fs.writeFile(
    path.join(folder, 'data-buffer-model.ttasset'),
    encryptProtectedAsset(model, {
      key,
      keyId: 'fixture-pack-v1',
      assetId: 'data-buffer-model',
    })
  );
  const script = `
    const { SceneryModels } = require('./tools/scenery-models.js');
    const { loadProtectedAssetKeys } = require('./tools/cloud/protected-assets.js');
    const { default: ModelAssetCache } = require('./src/core/ModelAssetCache.js');
    const [root, keyring] = process.argv.slice(1);
    (async () => {
      const registry = new ModelAssetCache();
      registry._registry['data-buffer-model'] = {
        path: 'assets/protected/data-buffer-model.ttasset',
        format: 'GLB',
        protectedKeyId: 'fixture-pack-v1',
      };
      const models = new SceneryModels({
        root, registry, protectedAssetKeys: await loadProtectedAssetKeys(root, keyring),
      });
      try {
        const model = await models.get('data-buffer-model');
        if (!model.geometry.getAttribute('position').count) throw new Error('Missing model geometry');
      } finally {
        models.dispose();
      }
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ['-e', script, root, keyring], {
    cwd: path.resolve(__dirname, '..', '..'),
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test('host visibility verifies transparent model textures without publishing their pixels', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-scenery-alpha-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  const key = randomBytes(32);
  const registry = new ModelAssetCache();
  for (const [id, alpha] of [
    ['opaque-model', 1],
    ['transparent-model', 0],
  ]) {
    const image = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 80, g: 90, b: 100, alpha } },
    })
      .png()
      .toBuffer();
    const model = glb({
      images: [{ uri: `data:image/png;base64,${image.toString('base64')}` }],
      textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    });
    await fs.writeFile(
      path.join(folder, `${id}.ttasset`),
      encryptProtectedAsset(model, { key, keyId: 'fixture-pack-v1', assetId: id })
    );
    registry._registry[id] = {
      path: `assets/protected/${id}.ttasset`,
      format: 'GLB',
      protectedKeyId: 'fixture-pack-v1',
    };
  }
  const models = new SceneryModels({
    root: directory,
    registry,
    protectedAssetKeys: { get: () => key.toString('base64') },
  });
  try {
    for (const [id, expected] of [
      ['opaque-model', true],
      ['transparent-model', false],
    ]) {
      const loaded = await models.get(id);
      const material = loaded.material.clone();
      material.transparent = true;
      material.opacity = 0.5;
      const visible = await buildSceneryVisibilityMask({
        three,
        geometry: loaded.geometry,
        material,
        sight: new TerrainSightMask({ three, unrestricted: true }),
        crypto: webcrypto,
      });
      assert.equal(!!visible, expected);
      if (visible) assert.equal(JSON.stringify(visible.mask).includes('pixels'), false);
      material.dispose();
    }
  } finally {
    models.dispose();
  }
});

test('a partially transparent model is revealed only when a visible fragment contains opaque texels', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-scenery-cutout-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, 'assets', 'protected');
  await fs.mkdir(folder, { recursive: true });
  const pixels = Buffer.alloc(8 * 8 * 4);
  pixels[(1 * 8 + 5) * 4 + 3] = 255;
  const image = await sharp(pixels, { raw: { width: 8, height: 8, channels: 4 } })
    .png()
    .toBuffer();
  const model = glb({
    images: [{ uri: `data:image/png;base64,${image.toString('base64')}` }],
    textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
  });
  const key = randomBytes(32);
  await fs.writeFile(
    path.join(folder, 'cutout-model.ttasset'),
    encryptProtectedAsset(model, {
      key,
      keyId: 'fixture-pack-v1',
      assetId: 'cutout-model',
    })
  );
  const registry = new ModelAssetCache();
  registry._registry['cutout-model'] = {
    path: 'assets/protected/cutout-model.ttasset',
    format: 'GLB',
    protectedKeyId: 'fixture-pack-v1',
  };
  const models = new SceneryModels({
    root: directory,
    registry,
    protectedAssetKeys: { get: () => key.toString('base64') },
  });
  try {
    const loaded = await models.get('cutout-model');
    const material = loaded.material.clone();
    material.transparent = true;
    material.alphaTest = 0.1;
    const options = {
      three,
      geometry: loaded.geometry,
      material,
      sight: new TerrainSightMask({ three, unrestricted: true }),
      crypto: webcrypto,
    };
    assert.ok(await buildSceneryVisibilityMask(options));
    assert.ok(
      await buildSceneryVisibilityMask({
        ...options,
        clipPlanes: [
          { normal: { x: -1, y: 0, z: 0 }, distance: -0.42 },
          { normal: { x: 1, y: 0, z: 0 }, distance: 0.6 },
          { normal: { x: 0, y: -1, z: 0 }, distance: -0.9 },
          { normal: { x: 0, y: 1, z: 0 }, distance: 1.2 },
        ],
      })
    );
    assert.equal(
      await buildSceneryVisibilityMask({
        ...options,
        clipPlanes: [{ normal: { x: 1, y: 0, z: 0 }, distance: -1 }],
      }),
      null
    );
    material.dispose();
  } finally {
    models.dispose();
  }
});

test('protected access verification checks the current key against encrypted model bytes', async (t) => {
  const key = randomBytes(32);
  const encrypted = encryptProtectedAsset(glb(), {
    key,
    keyId: 'fixture-pack-v1',
    assetId: 'fixture-model',
  });
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => new Response(encrypted);
  const cache = new ModelAssetCache();
  cache._registry['fixture-model'] = {
    path: 'assets/protected/fixture-model.ttasset',
    format: 'GLB',
    protectedKeyId: 'fixture-pack-v1',
  };
  let keyValue = key.toString('base64');
  cache.setProtectedAssetKeyProvider(async () => keyValue);
  await cache.verifyProtectedAssetAccess('fixture-model');
  keyValue = randomBytes(32).toString('base64');
  await assert.rejects(cache.verifyProtectedAssetAccess('fixture-model'), /integrity/i);

  let release;
  let requested;
  const started = new Promise((resolve) => {
    requested = resolve;
  });
  cache.setProtectedAssetKeyProvider(() => {
    requested();
    return new Promise((resolve) => {
      release = () => resolve(key.toString('base64'));
    });
  });
  const pending = cache.verifyProtectedAssetAccess('fixture-model');
  await started;
  cache.setProtectedAssetKeyProvider(null);
  release();
  await assert.rejects(pending, /access changed/i);
});

test('invalidating account access retires a protected model that is still loading', async (t) => {
  const key = randomBytes(32);
  const encrypted = encryptProtectedAsset(glb(), {
    key,
    keyId: 'fixture-pack-v1',
    assetId: 'fixture-model',
  });
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => new Response(encrypted);
  let release;
  let requested;
  const started = new Promise((resolve) => {
    requested = resolve;
  });
  const cache = new ModelAssetCache();
  cache._registry['fixture-model'] = {
    path: 'assets/protected/fixture-model.ttasset',
    format: 'GLB',
    protectedKeyId: 'fixture-pack-v1',
  };
  cache.setProtectedAssetKeyProvider(() => {
    requested();
    return new Promise((resolve) => {
      release = () => resolve(key.toString('base64'));
    });
  });
  const first = cache.getModel('fixture-model');
  const second = cache.getModel('fixture-model');
  await started;
  cache.setProtectedAssetKeyProvider(null);
  release();
  const results = await Promise.allSettled([first, second]);
  assert.ok(results.every((result) => result.status === 'rejected'));
  await assert.rejects(cache.whenModelReady('fixture-model'), /not available/);
  await assert.rejects(cache.getModel('fixture-model'), /account access/i);
});

test('the cloud client binds each key request to its freshly checked campaign access', async () => {
  const campaignId = '11111111-1111-4111-8111-111111111111';
  const key = randomBytes(32).toString('base64');
  const runtime = {
    version: 1,
    mode: 'cloud',
    environment: 'emulator',
    apiOrigin: 'http://127.0.0.1:19410',
    authEmulatorOrigin: 'http://127.0.0.1:19099',
    firebase: {
      apiKey: 'demo-api-key',
      projectId: 'demo-taverntable',
      authDomain: 'demo-taverntable.firebaseapp.com',
      appId: 'demo-protected-client',
    },
  };
  for (const [role, seatId] of [
    ['owner', null],
    ['member', '22222222-2222-4222-8222-222222222222'],
  ]) {
    const uid = `fixture-${role}`;
    const scope = {
      version: 1,
      uid,
      campaignId,
      role,
      seatId,
      accessGeneration: role === 'owner' ? 0 : 1,
    };
    const calls = [];
    let responseKey = key;
    let verified = true;
    let waitForKey = null;
    const account = {
      identity: () => ({ uid, emailVerified: verified }),
      tokenContext: async () => ({ uid, token: 'fixture-token', isCurrent: () => true }),
    };
    const connection = new CloudAccountConnection({
      account,
      runtime,
      baseURL: 'http://127.0.0.1:19410/',
      fetch: async (url, options) => {
        calls.push({ url, options });
        if (url.endsWith('/protected-asset-key') && waitForKey) await waitForKey();
        const result = url.endsWith('/participant-access')
          ? {
              version: 1,
              access: scope,
              campaign: {
                id: campaignId,
                name: 'Fixture game',
                ruleset: '2014',
                coreVersion: '5.1',
              },
              characterIds: [],
            }
          : { version: 1, keyId: 'fixture-pack-v1', key: responseKey };
        return new Response(JSON.stringify({ version: 1, result }), {
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const store = new CloudCampaignClientStore({ connection, uid, packs: [], crypto: webcrypto });
    const keys = await Promise.all(
      Array.from({ length: 20 }, () => store.getProtectedAssetKey(campaignId, 'fixture-pack-v1'))
    );
    assert.ok(keys.every((value) => value === key));
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /participant-access$/);
    assert.match(calls[1].url, /protected-asset-key$/);
    assert.equal(calls[1].options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(calls[1].options.headers[CLOUD_ACCESS_SEAT_HEADER], seatId ?? 'owner');
    assert.equal(
      calls[1].options.headers[CLOUD_ACCESS_GENERATION_HEADER],
      String(scope.accessGeneration)
    );
    assert.equal(calls[1].options.cache, 'no-store');
    responseKey = 'not-a-key';
    await assert.rejects(store.getProtectedAssetKey(campaignId, 'fixture-pack-v1'), /invalid/i);
    assert.equal(calls.length, 4);
    verified = false;
    await assert.rejects(store.getProtectedAssetKey(campaignId, 'fixture-pack-v1'), {
      code: 'email-verification-required',
    });
    assert.equal(calls.length, 4);
    verified = true;
    responseKey = key;
    let release;
    let requested;
    const started = new Promise((resolve) => {
      requested = resolve;
    });
    waitForKey = () => {
      requested();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const pending = store.getProtectedAssetKey(campaignId, 'fixture-pack-v1');
    await started;
    verified = false;
    release();
    await assert.rejects(pending, { code: 'email-verification-required' });
    store.close();
  }
});

test('public account access is opt-in and still refuses unverified or explicitly disabled accounts', async () => {
  let record = null;
  const firestore = {
    collection: () => ({
      doc: () => ({ get: async () => ({ exists: record !== null, data: () => record }) }),
    }),
  };
  let verified = true;
  const auth = {
    verifyIdToken: async () => ({
      uid: 'fixture-user',
      ['email_verified']: verified,
      ['auth_time']: 1,
    }),
  };
  const pilot = new CloudAccountAccess({ auth, firestore });
  const publicAccess = new CloudAccountAccess({ auth, firestore, eligibilityMode: 'public' });
  await assert.rejects(pilot.verifyAuthorization('Bearer token'), {
    code: 'pilot-access-required',
  });
  assert.equal((await publicAccess.verifyAuthorization('Bearer token')).uid, 'fixture-user');
  assert.equal(await publicAccess.assertInvitationEligibility('fixture-user', null), true);
  record = { version: 1, uid: 'fixture-user', enabled: false };
  await assert.rejects(publicAccess.verifyAuthorization('Bearer token'), {
    code: 'account-disabled',
  });
  await assert.rejects(publicAccess.assertInvitationEligibility('fixture-user', null), {
    code: 'account-disabled',
  });
  record = null;
  verified = false;
  await assert.rejects(publicAccess.verifyAuthorization('Bearer token'), {
    code: 'email-verification-required',
  });
  const config = {
    TAVERNTABLE_CLOUD_MODE: 'production',
    GCLOUD_PROJECT: 'public-fixture',
    TAVERNTABLE_CLOUD_BUCKET: 'public-fixture.firebasestorage.app',
    TAVERNTABLE_CLOUD_ORIGINS: '["https://example.test"]',
  };
  assert.equal(readProductionEnvironment(config).eligibilityMode, 'pilot');
  assert.equal(
    readProductionEnvironment({ ...config, TAVERNTABLE_CLOUD_ELIGIBILITY: 'public' })
      .eligibilityMode,
    'public'
  );
  assert.throws(
    () => readProductionEnvironment({ ...config, TAVERNTABLE_CLOUD_ELIGIBILITY: 'unknown' }),
    { code: 'invalid-production-runtime' }
  );
});

test('key delivery requires a current authenticated owner or joined member', async (t) => {
  const campaignId = '11111111-1111-4111-8111-111111111111';
  const seatId = '22222222-2222-4222-8222-222222222222';
  const key = randomBytes(32).toString('base64');
  const members = new Map([
    ['owner', { seatId: null, accessGeneration: 0 }],
    ['player', { seatId, accessGeneration: 1 }],
  ]);
  let slowAccess = false;
  const access = {
    async verifyAuthorization(header) {
      const uid = /^Bearer (owner|player|stranger)$/.exec(header || '')?.[1];
      if (!uid) throw new CloudError(401, 'authentication-required', 'Sign in');
      return { uid };
    },
  };
  const store = new Proxy(
    {
      usage: { consumeRequest: async () => {} },
      async getParticipantAccess(principal, id, expected) {
        if (slowAccess) await new Promise((resolve) => setTimeout(resolve, 50));
        const member = id === campaignId && members.get(principal.uid);
        if (!member) throw new CloudError(404, 'campaign-not-found', 'Campaign unavailable');
        if (
          !expected ||
          expected.seatId !== member.seatId ||
          expected.accessGeneration !== member.accessGeneration
        )
          throw new CloudError(409, 'campaign-access-changed', 'Access changed');
        return { access: member };
      },
    },
    {
      get(target, property) {
        return property in target ? target[property] : async () => {};
      },
    }
  );
  let handler = createCloudHttpHandler({
    access,
    store,
    allowedOrigins: ['http://127.0.0.1:4300'],
    protectedAssetKeys: {
      get: (id) =>
        ['fixture-pack-v1', 'hearthfold-v1'].includes(id) || /^batch-[0-9]+$/.test(id) ? key : null,
    },
  });
  const server = http.createServer((request, response) => {
    void handler(request, response).then((handled) => {
      if (!handled) {
        response.writeHead(404);
        response.end();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/cloud/campaigns/${campaignId}/protected-asset-key`;
  const packs = (uid, seat, generation) =>
    fetch(new URL('character-model-packs', url), {
      headers: {
        Authorization: `Bearer ${uid}`,
        [CLOUD_ACCESS_SEAT_HEADER]: seat,
        [CLOUD_ACCESS_GENERATION_HEADER]: String(generation),
      },
    });
  const request = (uid, seat, generation, keyId = 'fixture-pack-v1') =>
    fetch(url, {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:4300',
        Authorization: `Bearer ${uid}`,
        'Content-Type': 'application/json',
        [CLOUD_ACCESS_SEAT_HEADER]: seat,
        [CLOUD_ACCESS_GENERATION_HEADER]: String(generation),
      },
      body: JSON.stringify({ keyId }),
    });
  for (const [uid, seat, generation] of [
    ['owner', 'owner', 0],
    ['player', seatId, 1],
  ]) {
    const response = await request(uid, seat, generation);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual((await response.json()).result, { version: 1, keyId: 'fixture-pack-v1', key });
    const availability = await packs(uid, seat, generation);
    assert.equal(availability.status, 200);
    assert.match(availability.headers.get('cache-control'), /no-store/);
    assert.deepEqual((await availability.json()).result, { version: 1, packs: ['hearthfold-v1'] });
  }
  assert.equal((await request('stranger', seatId, 1)).status, 404);
  assert.equal((await request('invalid', seatId, 1)).status, 401);
  assert.equal((await request('owner', 'owner', 0, 'missing-pack')).status, 404);
  assert.equal((await request('owner', 'owner', 0, '../invalid')).status, 400);
  assert.equal((await request('player', seatId, 0)).status, 409);
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyId: 'fixture-pack-v1' }),
      })
    ).status,
    400
  );
  slowAccess = true;
  const simultaneous = await Promise.all(
    Array.from({ length: 8 }, (_, index) => request('owner', 'owner', 0, `batch-${index}`))
  );
  assert.deepEqual(
    simultaneous.map((response) => response.status),
    Array(8).fill(200)
  );
  slowAccess = false;
  members.delete('player');
  const revoked = await request('player', seatId, 1);
  assert.equal((await packs('player', seatId, 1)).status, 404);
  assert.equal(revoked.status, 404);
  assert.equal(JSON.stringify(await revoked.json()).includes(key), false);
  handler = createCloudHttpHandler({ access, store, allowedOrigins: ['http://127.0.0.1:4300'] });
  const unavailable = await request('owner', 'owner', 0);
  assert.deepEqual((await (await packs('owner', 'owner', 0)).json()).result, {
    version: 1,
    packs: [],
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, 'protected-assets-unavailable');
});
