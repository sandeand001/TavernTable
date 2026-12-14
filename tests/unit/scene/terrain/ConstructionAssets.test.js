import * as three from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  buildConstructionAssets,
  clipConstructionReplacementFace,
  releaseConstructionAssets,
  plannedDungeonWallSpec,
  plannedDungeonShapeWallSpecs,
  advanceConstructionAnimations,
  inheritPortcullisAnimationState,
  publicNativeBuildingModelsReady,
} from '../../../../src/scene/terrain/ConstructionAssets.js';
import { createDungeonAreaWalls } from '../../../../src/campaigns/InteriorDungeonWalls.js';
import { createInteriorExteriorWalls } from '../../../../src/campaigns/InteriorExteriorWalls.js';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import {
  createStructure,
  structureVolumes,
} from '../../../../src/terrain/ConstructionBlueprints.js';
import { buildingLocalToFeet } from '../../../../src/terrain/BuildingModel.js';
import { getConstructionAppearance } from '../../../../src/config/biome/ConstructionPalettes.js';
import {
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_SMITHY_KIT,
} from '../../../../src/config/assets/HearthfoldAssets.js';
import {
  createHearthfoldCottage,
  createHearthfoldSmithy,
} from '../../../../src/terrain/generation/HearthfoldCottage.js';
import { buildConstructionDetails } from '../../../../src/scene/terrain/ConstructionDetails.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldVillageModules,
} from '../../../../src/terrain/generation/HearthfoldVillageSupport.js';
import { HEARTHFOLD_VILLAGE_SUPPORT } from '../../../../src/config/assets/HearthfoldVillageAssets.js';
import { createHearthfoldCityWall } from '../../../../src/terrain/HearthfoldCityWalls.js';
import { HEARTHFOLD_DEFENCE_SOURCE_MODELS } from '../../../../src/config/assets/HearthfoldDefenceAssets.js';
import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';
import { PickingService } from '../../../../src/scene/picking/PickingService.js';
import { volumeCell } from '../../../../src/terrain/TerrainVolumeShape.js';

function constructionFrames(assets, from, to, gm) {
  for (let timestamp = from + 16; timestamp < to; timestamp += 16)
    advanceConstructionAnimations(assets, timestamp, gm);
  advanceConstructionAnimations(assets, to, gm);
}

test('new native public shells replace proxy solids only after all of their source parts are ready', () => {
  const profile = HEARTHFOLD_VILLAGE_SUPPORT.windmill;
  const placeables = [profile.sourceShell, profile.sourceRoof, profile.sourceMotion].map(
    (modelKey) => ({ modelKey, type: 'path' })
  );
  const map = { terrain: { placeables } };
  const metadata = new Map(placeables.slice(0, 2).map((source, index) => [index, { source }]));
  const pool = { _metadata: new Map([['native', metadata]]) };
  expect(publicNativeBuildingModelsReady(map, pool)).toBe(false);
  metadata.set(2, { source: placeables[2] });
  expect(publicNativeBuildingModelsReady(map, pool)).toBe(true);
});

const unit = 0.2;
const makeSpec = ({ building = {}, ...overrides } = {}) =>
  createStructure({
    id: 'cottage',
    kind: 'building',
    xFeet: 45,
    zFeet: 50,
    baseFeet: 5,
    lengthFeet: 30,
    widthFeet: 20,
    angleRadians: Math.PI / 2,
    ...overrides,
    building: { autoWindows: false, stairs: false, ...building },
    appearance: {
      ...getConstructionAppearance('town'),
      facadeModelKey: 'hearthfold-mod-wall-plaster',
      roofModelKey: 'hearthfold-mod-roof-thatch',
    },
  });

function fixtureCache() {
  const panels = {
    'hearthfold-mod-wall-plaster': [1, 1.5, 0.185],
    'hearthfold-mod-wall-brick': [1, 1.5, 0.185],
    'hearthfold-mod-wall-stone': [1, 1.5, 0.165],
    'hearthfold-mod-roof-thatch': [2, 2, 2],
    'hearthfold-mod-roof-tile': [2, 2, 2],
  };
  const models = Object.fromEntries(
    Object.entries(panels).map(([key, size]) => {
      const group = new three.Group();
      const isRoof = key.startsWith('hearthfold-mod-roof-');
      const mesh = new three.Mesh(
        new three.BoxGeometry(...size),
        new three.MeshBasicMaterial({ name: 'MI_WoodTrim' })
      );
      mesh.position.y = size[1] / 2;
      if (isRoof) {
        mesh.position.x = size[0] / 2;
        mesh.position.z = -size[2] / 2;
        group.scale.setScalar(0.5);
      } else mesh.position.z = 1;
      group.add(mesh);
      return [key, group];
    })
  );
  return { getModel: jest.fn(async (key) => models[key]?.clone(true) ?? null) };
}

const assemble = (specs, options) =>
  buildConstructionAssets({
    specs,
    three,
    worldUnitsPerFoot: unit,
    modelAssetCache: fixtureCache(),
    ...options,
  });
const bounds = (object) => new three.Box3().setFromObject(object, true);

test('outdoor native roof ranges remain physical but do not capture ground movement clicks', () => {
  const scene = new three.Scene(),
    camera = new three.OrthographicCamera(-2, 2, 2, -2, 0.1, 100);
  camera.position.set(1, 10, 1);
  camera.lookAt(1, 0, 1);
  camera.updateMatrixWorld(true);
  const roof = new three.BoxGeometry(2, 0.1, 2).translate(1, 2.05, 1);
  const floor = new three.PlaneGeometry(10, 10).rotateX(-Math.PI / 2).translate(5, 0, 5);
  const terrain = new three.Mesh(
    mergeGeometries([roof, floor]),
    new three.MeshBasicMaterial({ side: three.DoubleSide })
  );
  terrain.name = 'TerrainMesh';
  const assets = new three.Group();
  assets.name = 'ConstructionAssets';
  const volume = {
    id: 'open-native-roof',
    bounds: { min: { x: 0, y: 10, z: 0 }, max: { x: 10, y: 10.5, z: 10 } },
  };
  assets._roofCutaways = [{ roofs: [{ volume, cell: volumeCell(volume) }] }];
  scene.add(terrain, assets);
  scene.updateMatrixWorld(true);
  let selected = { id: 'walker', mapId: 'outside', world: { x: 0.5, y: 0, z: 0.5 } };
  const geometry = {
    hasVolumes: true,
    findSupport: (_x, _z, { belowFeet }) => ({
      id: belowFeet > 9 ? 'roof' : 'terrain',
      layerId: belowFeet > 9 ? 'roof' : 'ground',
    }),
  };
  const gm = {
    campaignMapId: 'outside',
    cols: 10,
    rows: 10,
    is3DModeActive: () => true,
    getTerrainHeight: () => 0,
    spatial: {
      tileWorldSize: 1,
      worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
    },
    terrainEngine: { geometry },
    threeSceneManager: {
      three,
      scene,
      camera,
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
    },
    token3DAdapter: { getSelectedToken: () => selected, pickTokenByRay: () => null },
  };
  const picker = new PickingService({ gameManager: gm });
  try {
    expect(picker.pickGroundSync(100, 100).world.y).toBeCloseTo(0);
    selected.world.y = 2.1;
    expect(picker.pickGroundSync(100, 100).world.y).toBeCloseTo(2.1);
    selected.world.y = 0;
    selected.flightActive = true;
    expect(picker.pickGroundSync(100, 100).world.y).toBeCloseTo(2.1);
    selected.flightActive = false;
    gm.token3DAdapter.isWallAttached = () => true;
    expect(picker.pickGroundSync(100, 100).world.y).toBeCloseTo(2.1);
    selected = null;
    expect(picker.pickGroundSync(100, 100).world.y).toBeCloseTo(2.1);
  } finally {
    roof.dispose();
    floor.dispose();
    terrain.geometry.dispose();
    terrain.material.dispose();
  }
});

test.each(['host', 'player'])(
  'a native portcullis visibly animates for a %s observer without scaling its frame',
  async (observer) => {
    const spec = createStructure(
      createHearthfoldVillageSupport('cityGatehouse', { id: 'gate', xFeet: 70, zFeet: 70 })
    );
    const cache = {
      getModel: async () =>
        new three.Group().add(
          new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial())
        ),
    };
    const assets = await assemble([spec], { modelAssetCache: cache });
    const definition = HEARTHFOLD_VILLAGE_SUPPORT.cityGatehouse.portcullis;
    const model = assets.getObjectByName(`ConstructionAsset:${spec.id}:${definition.modelKey}`);
    const raised = model.position.clone(),
      scale = model.scale.clone();
    const door = {
      kind: 'door',
      version: 5,
      open: true,
      building: { ownerMapId: 'outside', structureId: spec.id },
    };
    const published = {
      kind: 'door',
      open: true,
      door: { mechanism: 'portcullis', center: assets._portcullisAssets[0].center },
    };
    const state = observer === 'host' ? door : published;
    const gm = { campaignMapId: 'outside', campaignWorld: { getLogicalPassages: () => [state] } };
    try {
      advanceConstructionAnimations(assets, 0, gm);
      expect(model.position.equals(raised)).toBe(true);
      state.open = false;
      advanceConstructionAnimations(assets, 16, gm);
      expect(model.position.equals(raised)).toBe(true);
      constructionFrames(assets, 16, 766, gm);
      expect(model.position.y).toBeGreaterThan(0);
      expect(model.position.y).toBeLessThan(raised.y);
      constructionFrames(assets, 766, 1516, gm);
      expect(model.position.y).toBeCloseTo(
        raised.y - ((definition.raisedMetres - definition.closedMetres) * unit) / 0.3
      );
      expect(model.position.x).toBe(raised.x);
      expect(model.position.z).toBe(raised.z);
      expect(model.scale.equals(scale)).toBe(true);
      state.open = true;
      advanceConstructionAnimations(assets, 1600, gm);
      constructionFrames(assets, 1600, 1975, gm);
      const intermediate = model.position.y;
      expect(intermediate).toBeGreaterThan(0);
      expect(intermediate).toBeLessThan(raised.y);
      state.open = false;
      advanceConstructionAnimations(assets, 1975, gm);
      expect(model.position.y).toBe(intermediate);
      constructionFrames(assets, 1975, 2350, gm);
      expect(model.position.y).toBeCloseTo(0);
      state.open = true;
      advanceConstructionAnimations(assets, 2400, gm);
      constructionFrames(assets, 2400, 3900, gm);
      expect(model.position.equals(raised)).toBe(true);
    } finally {
      releaseConstructionAssets(assets);
    }
  }
);

test('a public-only portcullis builds a separate movable original model instead of a static pooled prop', async () => {
  const definition = HEARTHFOLD_VILLAGE_SUPPORT.cityGatehouse.portcullis;
  const published = {
    id: 'published-gate',
    modelKey: definition.modelKey,
    positionFeet: { x: 70, y: 15, z: 70 },
    angleRadians: Math.PI / 2,
    scaleFeet: 10 / 3,
    dropFeet: 15,
    center: { x: 70, y: 0, z: 70 },
  };
  const cache = {
    getModel: async () =>
      new three.Group().add(
        new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial())
      ),
  };
  const assets = await buildConstructionAssets({
    specs: [],
    portcullises: [published],
    three,
    worldUnitsPerFoot: unit,
    modelAssetCache: cache,
    strict: true,
  });
  const door = {
    id: published.id,
    kind: 'door',
    open: true,
    door: { mechanism: 'portcullis', center: published.center },
  };
  const gm = { campaignMapId: 'outside', campaignWorld: { getLogicalPassages: () => [door] } };
  try {
    expect(assets._portcullisAssets).toHaveLength(1);
    const model = assets._portcullisAssets[0].model;
    advanceConstructionAnimations(assets, 5000, gm);
    expect(model.position.y).toBeCloseTo(3);
    door.open = false;
    advanceConstructionAnimations(assets, 5100, gm);
    constructionFrames(assets, 5100, 5850, gm);
    expect(model.position.y).toBeCloseTo(1.5);
    expect(model.scale.x).toBeCloseTo(2 / 3);
    expect(model.userData.animatedConstruction).toBe(true);
    constructionFrames(assets, 5850, 6600, gm);
    expect(model.position.y).toBeCloseTo(0);
    door.open = true;
    advanceConstructionAnimations(assets, 6700, gm);
    advanceConstructionAnimations(assets, 16700, gm);
    expect(model.position.y).toBeGreaterThan(0);
    expect(model.position.y).toBeLessThan(3);
    constructionFrames(assets, 16700, 18200, gm);
    expect(model.position.y).toBeCloseTo(3);
  } finally {
    releaseConstructionAssets(assets);
  }
});

test('a saved closed gate initializes closed and an observer rebuild preserves its moving height and remaining travel', async () => {
  const spec = createStructure(
    createHearthfoldVillageSupport('cityGatehouse', { id: 'gate', xFeet: 70, zFeet: 70 })
  );
  const cache = {
    getModel: async () =>
      new three.Group().add(
        new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial())
      ),
  };
  const first = await assemble([spec], { modelAssetCache: cache });
  const second = await assemble([spec], { modelAssetCache: cache });
  const state = { kind: 'door', open: false, building: { structureId: spec.id } };
  const gm = { campaignMapId: 'outside', campaignWorld: { getLogicalPassages: () => [state] } };
  try {
    advanceConstructionAnimations(first, 10000, gm);
    expect(first._portcullisAssets[0].model.position.y).toBeCloseTo(0);
    expect(first._portcullisAssets[0].motion).toBeUndefined();
    state.open = true;
    advanceConstructionAnimations(first, 10100, gm);
    constructionFrames(first, 10100, 10600, gm);
    const height = first._portcullisAssets[0].model.position.y;
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThan(3);
    inheritPortcullisAnimationState(first, second);
    advanceConstructionAnimations(second, 10600, gm);
    expect(second._portcullisAssets[0].model.position.y).toBeCloseTo(height);
    constructionFrames(second, 10600, 11100, gm);
    expect(second._portcullisAssets[0].model.position.y).toBeGreaterThan(height);
    constructionFrames(second, 11100, 11600, gm);
    expect(second._portcullisAssets[0].model.position.y).toBeCloseTo(3);
  } finally {
    releaseConstructionAssets(first);
    releaseConstructionAssets(second);
  }
});

test('a public control-room roof cuts away only for a creature above its actual room floor', async () => {
  const roof = {
    id: 'gate:roof:0',
    modelKey: 'hearthfold-defences-gatehouse-access-roof',
    positionFeet: { x: 70, y: 0, z: 208.42 },
    angleRadians: Math.PI,
    scaleFeet: 20 / 3,
    roofVolume: {
      id: 'roof',
      operation: 'add',
      layerId: 'roof',
      bounds: { min: { x: 60, y: 34.76, z: 185 }, max: { x: 80, y: 40.26, z: 200 } },
    },
    floorVolume: {
      id: 'floor',
      operation: 'add',
      layerId: 'ground',
      bounds: { min: { x: 61, y: 28, z: 186 }, max: { x: 79, y: 28.3333333333, z: 199 } },
    },
  };
  const source = new three.Group().add(
    new three.Mesh(new three.BoxGeometry(1, 6, 1).translate(0, 3, 0), new three.MeshBasicMaterial())
  );
  const assets = await buildConstructionAssets({
    roofCutaways: [roof],
    three,
    worldUnitsPerFoot: unit,
    modelAssetCache: { getModel: async () => source },
    strict: true,
  });
  const sprite = { mapId: 'outside', world: { x: 70 * unit, y: 27 * unit, z: 192 * unit } };
  const gm = {
    campaignMapId: 'outside',
    spatial: { tileWorldSize: 1 },
    token3DAdapter: { getSelectedToken: () => sprite },
  };
  try {
    const objects = () =>
      assets.children.filter((object) => object.userData.roofCutawayId === roof.id);
    expect(objects().length).toBeGreaterThan(0);
    expect(
      clipConstructionReplacementFace({
        source: roof.roofVolume,
        points: [
          [60, 34.76, 185],
          [80, 34.76, 185],
          [80, 34.76, 200],
        ],
        replacements: assets.userData.replacements,
      })
    ).toEqual([]);
    advanceConstructionAnimations(assets, 0, gm);
    expect(objects().every((object) => object.visible)).toBe(true);
    sprite.world.y = 28.3333333333 * unit;
    advanceConstructionAnimations(assets, 16, gm);
    expect(objects().every((object) => !object.visible)).toBe(true);
    sprite.world.x = 90 * unit;
    advanceConstructionAnimations(assets, 32, gm);
    expect(objects().every((object) => object.visible)).toBe(true);
  } finally {
    releaseConstructionAssets(assets);
  }
});

test.each([0, Math.PI / 2])(
  'an outdoor native stable at rotation %s cuts only the selected or focused sprite roof range',
  async (rotation) => {
    const originalSpec = createStructure(
      createHearthfoldVillageSupport('cityPublicStable', {
        id: 'stable',
        xFeet: 200,
        zFeet: 70,
      })
    );
    const spec = { ...originalSpec, angleRadians: originalSpec.angleRadians + rotation };
    const other = createStructure(
      createHearthfoldVillageSupport('cityPublicStable', {
        id: 'other-stable',
        xFeet: 280,
        zFeet: 70,
      })
    );
    const cache = {
      getModel: async () =>
        new three.Group().add(
          new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial())
        ),
    };
    const assets = await assemble([spec, other], { modelAssetCache: cache });
    const roofKeys = new Set(
      hearthfoldVillageModules(spec)
        .filter((part) => part.layer === 'roof')
        .map((part) => part.modelKey)
    );
    const geometries = new Set();
    for (const root of assets.children)
      if (
        root.userData.structureId === spec.id &&
        roofKeys.has(root.name.replace(`ConstructionAsset:${spec.id}:`, ''))
      )
        root.traverse((child) => {
          if (child.isMesh) geometries.add(child.geometry.uuid);
        });
    const belongsTo = (object, id) => {
      if (object.userData.structureIds?.includes(id)) return true;
      for (let root = object; root; root = root.parent)
        if (root.userData.structureId === id) return true;
      return false;
    };
    const visible = (id = null) => {
      let count = 0;
      assets.traverseVisible((child) => {
        if (child.isMesh && geometries.has(child.geometry.uuid) && (!id || belongsTo(child, id)))
          count++;
      });
      return count;
    };
    const roofs = structureVolumes(spec).filter(
      (volume) => volume.layerId === 'roof' && volume.operation === 'add'
    );
    const under = (volume) => ({
      x: ((volume.bounds.min.x + volume.bounds.max.x) * unit) / 2,
      y: 0,
      z: ((volume.bounds.min.z + volume.bounds.max.z) * unit) / 2,
    });
    const firstRange = under(roofs[0]),
      secondRange = under(roofs.at(-1));
    const original = visible(),
      otherOriginal = visible(other.id),
      sprite = { id: 'observer', mapId: 'outside', world: firstRange };
    let selected = null;
    const gm = {
      campaignMapId: 'outside',
      spatial: { tileWorldSize: 1 },
      placedTokens: [sprite],
      token3DAdapter: { getSelectedToken: () => selected },
      campaignView: { focusTokenId: null },
    };
    try {
      expect(original).toBeGreaterThan(0);
      advanceConstructionAnimations(assets, 0, gm);
      expect(visible()).toBe(original);
      selected = sprite;
      advanceConstructionAnimations(assets, 16, gm);
      expect(visible()).toBeLessThan(original);
      expect(visible(spec.id)).toBeGreaterThan(0);
      expect(visible(other.id)).toBe(otherOriginal);
      sprite.world = {
        x: (firstRange.x + secondRange.x) / 2,
        y: 0,
        z: (firstRange.z + secondRange.z) / 2,
      };
      advanceConstructionAnimations(assets, 32, gm);
      expect(visible()).toBe(original);
      sprite.world = { ...firstRange, y: 8 };
      advanceConstructionAnimations(assets, 48, gm);
      expect(visible()).toBe(original);
      sprite.world = secondRange;
      advanceConstructionAnimations(assets, 64, gm);
      expect(visible(spec.id)).toBeGreaterThan(0);
      expect(visible()).toBeLessThan(original);
      expect(visible(other.id)).toBe(otherOriginal);
      selected = null;
      advanceConstructionAnimations(assets, 80, gm);
      expect(visible()).toBe(original);
      gm.campaignView.focusTokenId = sprite.id;
      advanceConstructionAnimations(assets, 96, gm);
      expect(visible()).toBeLessThan(original);
      gm.campaignView.focusTokenId = null;
      advanceConstructionAnimations(assets, 112, gm);
      expect(visible()).toBe(original);
    } finally {
      releaseConstructionAssets(assets);
    }
  }
);

test('the live terrain rebuilder requests native wall originals instead of leaving their procedural proxies', async () => {
  const scene = new three.Scene();
  const rebuilder = new TerrainRebuilder({
    gameManager: { threeSceneManager: { scene } },
    builder: {},
  });
  const ready = new Promise((resolve) => {
    rebuilder.request = jest.fn(resolve);
  });
  const cache = {
    getModel: jest.fn(async () => {
      const model = new three.Group(),
        mesh = new three.Mesh(new three.BoxGeometry(2, 2, 1.2), new three.MeshBasicMaterial());
      mesh.position.y = 1;
      model.add(mesh);
      return model;
    }),
  };
  const spec = createStructure(createHearthfoldCityWall({ id: 'live-wall', xFeet: 50, zFeet: 50 }));
  const options = { scene, specs: [spec], three, worldUnitsPerFoot: unit, modelAssetCache: cache };
  expect(rebuilder._prepareConstructionAssets(options)).toBeNull();
  expect(cache.getModel).toHaveBeenCalled();
  await ready;
  const assets = rebuilder._prepareConstructionAssets(options);
  expect(assets.children.some((child) => child.userData.structureId === spec.id)).toBe(true);
  expect(
    assets.userData.replacements.some((replacement) => replacement.structureId === spec.id)
  ).toBe(true);
  releaseConstructionAssets(assets);
});

test('native city-wall models retain source scale and clip their actual geometry at an angled junction', async () => {
  const first = createStructure(createHearthfoldCityWall({ id: 'run-a', xFeet: 100, zFeet: 100 }));
  const half = first.lengthFeet / 2,
    angle = Math.PI / 4,
    node = { x: 100 + half, z: 100 };
  const second = createStructure(
    createHearthfoldCityWall({
      id: 'run-b',
      xFeet: node.x + half * Math.cos(angle),
      zFeet: node.z + half * Math.sin(angle),
      angleRadians: angle,
    })
  );
  const bodyKey = HEARTHFOLD_DEFENCE_SOURCE_MODELS.HF_Cas_Body_Straight_01;
  const topKey = HEARTHFOLD_DEFENCE_SOURCE_MODELS.HF_Cas_Top_Straight_01;
  const models = new Map(
    [
      [bodyKey, [2, 2, 1.2]],
      [topKey, [2, 1.1, 1.2]],
    ].map(([key, size]) => {
      const model = new three.Group(),
        mesh = new three.Mesh(new three.BoxGeometry(...size), new three.MeshBasicMaterial());
      mesh.position.y = size[1] / 2;
      model.add(mesh);
      return [key, model];
    })
  );
  const original = [...models.values()].map((model) =>
    model.children[0].geometry.getAttribute('position').array.slice()
  );
  const cache = { getModel: jest.fn(async (key) => models.get(key)?.clone(true) ?? null) };
  const assets = await assemble([first, second], { modelAssetCache: cache, strict: true });
  assets.updateMatrixWorld(true);
  for (const [spec, sign] of [
    [first, 1],
    [second, -1],
  ]) {
    const modules = assets.children.filter((child) =>
      child.name.startsWith(`ConstructionAsset:${spec.id}:`)
    );
    expect(modules.length).toBeGreaterThan(0);
    for (const module of modules) {
      const positions = module.geometry.getAttribute('position');
      for (let index = 0; index < positions.count; index++) {
        const point = new three.Vector3()
          .fromBufferAttribute(positions, index)
          .applyMatrix4(module.matrixWorld);
        const side =
          (point.x / unit - node.x) * Math.cos(angle / 2) +
          (point.z / unit - node.z) * Math.sin(angle / 2);
        expect(sign * side).toBeLessThanOrEqual(1e-3);
      }
    }
  }
  [...models.values()].forEach((model, index) =>
    expect(model.children[0].geometry.getAttribute('position').array).toEqual(original[index])
  );
  const points = [{ x: 1, y: 1, z: 1 }];
  const clip = (id) =>
    clipConstructionReplacementFace({
      source: { id, structureId: first.id },
      points,
      replacements: assets.userData.replacements,
    });
  expect(clip(`${first.id}-native-body`)).toEqual([]);
  expect(clip(`${first.id}-native-cap-start`)).toEqual([points]);
  releaseConstructionAssets(assets);
});

test('native mill motion is not frozen by repeated-mesh instancing and releases its frame subscription', async () => {
  const source = new three.Group();
  const body = new three.BoxGeometry(2, 5, 2).translate(0, 2.5, 0).toNonIndexed();
  const door = new three.BoxGeometry(0.3, 0.8, 0.05).translate(0, 0.8, 1).toNonIndexed();
  const shell = new three.Mesh(mergeGeometries([body, door]), new three.MeshBasicMaterial());
  body.dispose();
  door.dispose();
  shell.name = 'HF_Vil_Building_Windmill_01';
  const sails = new three.Mesh(new three.BoxGeometry(3, 0.1, 0.1), shell.material);
  sails.name = 'HF_Vil_Building_Windmill_01_Sails';
  shell.add(sails);
  source.add(shell);
  source.animations = [
    new three.AnimationClip('Loop', 1, [
      new three.QuaternionKeyframeTrack(
        `${sails.name}.quaternion`,
        [0, 1],
        [0, 0, 0, 1, 0, 0, 1, 0]
      ),
    ]),
  ];
  const specs = [0, 50].map((xFeet, index) =>
    createStructure(
      createHearthfoldVillageSupport('windmill', { id: `mill-${index}`, xFeet, zFeet: 20 })
    )
  );
  const assets = await assemble(specs, {
    modelAssetCache: { getModel: async () => source.clone(true) },
  });
  expect(assets._constructionMotion).toHaveLength(2);
  advanceConstructionAnimations(assets, 500);
  for (const { model } of assets._constructionMotion) {
    expect(model.getObjectByName(sails.name).quaternion.z).toBeGreaterThan(0.5);
    const meshes = [];
    model.traverse((node) => {
      if (node.isMesh) meshes.push(node);
    });
    expect(meshes).toHaveLength(1);
    expect(model.getObjectByName(sails.name).visible).toBe(true);
  }
  expect(sails.quaternion.z).toBe(0);
  assets._stopConstructionAnimation = jest.fn();
  releaseConstructionAssets(assets);
  expect(assets._stopConstructionAnimation).toHaveBeenCalledTimes(1);
  expect(assets._constructionMotion).toHaveLength(0);
  shell.geometry.dispose();
  sails.geometry.dispose();
  shell.material.dispose();
});

test('Hearthfold walls leave rotated doorways and windows clear while covering adjacent wall', async () => {
  const facadeModelKey = 'hearthfold-mod-wall-plaster';
  const spec = makeSpec({
    building: {
      windows: [
        {
          id: 'front-window',
          floor: 0,
          side: 'south',
          u: 0.8,
          widthFeet: 4,
          sillFeet: 2,
          heightFeet: 5,
        },
      ],
    },
  });
  spec.appearance.facadeModelKey = facadeModelKey;
  const cache = fixtureCache();
  const assets = await assemble([spec], { visibleLayers: ['ground'], modelAssetCache: cache });
  expect(cache.getModel).toHaveBeenCalledWith(facadeModelKey);
  expect(assets.userData.replacements).toHaveLength(1);
  const wallHit = (outside, inside) => {
    const vector = (local) => new three.Vector3().copy(buildingLocalToFeet(spec, local));
    const start = vector(outside);
    const ray = new three.Raycaster(
      start.clone().multiplyScalar(unit),
      vector(inside).sub(start).normalize(),
      0,
      1
    );
    assets.updateMatrixWorld(true);
    const hits = [];
    for (const module of assets.children) {
      if (module.isInstancedMesh) continue;
      module.traverse((mesh) => {
        if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
      });
    }
    return hits.length > 0;
  };
  const frontHit = (x, y) => wallHit({ x, y, z: 12 }, { x, y, z: 9 });
  expect(frontHit(0, 7.8)).toBe(false);
  expect(frontHit(7.1, 6.8)).toBe(false);
  expect(frontHit(9, 7.2)).toBe(true);
  expect(frontHit(9, 1.8)).toBe(true);
  expect(frontHit(14.99, 5)).toBe(true);
  expect(wallHit({ x: 17, y: 5, z: 9.99 }, { x: 14, y: 5, z: 9.99 })).toBe(true);
});

test('the native cottage renders authored pieces at uniform scale and replaces the old exterior', async () => {
  const spec = createStructure(
    createHearthfoldCottage({
      id: 'native',
      xFeet: 50,
      zFeet: 55,
      baseFeet: 1.5,
      angleRadians: Math.PI / 2,
    })
  );
  const source = new three.Group();
  source.scale.setScalar(0.5);
  source.add(new three.Mesh(new three.BoxGeometry(2, 3, 0.3), new three.MeshBasicMaterial()));
  const cache = { getModel: jest.fn(async () => source.clone(true)) };
  const assets = await assemble([spec], { modelAssetCache: cache, strict: true });
  const door = assets.children.find(
    (part) => part.name === `ConstructionAsset:native:${HEARTHFOLD_COTTAGE_KIT.doorWall}`
  );
  const expected = buildingLocalToFeet(spec, { x: -10 / 3, y: 0, z: 10 });
  expect(door.position.x).toBeCloseTo(expected.x * unit);
  expect(door.position.y).toBeCloseTo(expected.y * unit);
  expect(door.position.z).toBeCloseTo(expected.z * unit);
  expect(door.rotation.y).toBeCloseTo(-spec.angleRadians);
  expect(door.scale.x).toBeCloseTo((10 / 3) * unit);
  expect(door.scale.y).toBeCloseTo(door.scale.x);
  expect(door.scale.z).toBeCloseTo(door.scale.x);
  expect(assets.children.some((part) => part.name?.endsWith(HEARTHFOLD_COTTAGE_KIT.gable))).toBe(
    true
  );
  const roofFace = [{ x: 40, y: 12, z: 50 }];
  expect(
    clipConstructionReplacementFace({
      source: { id: 'native-roof-shape', structureId: 'native', layerId: 'roof' },
      points: roofFace,
      replacements: assets.userData.replacements,
    })
  ).toEqual([]);
  await expect(
    assemble([spec], { modelAssetCache: { getModel: async () => null } })
  ).rejects.toThrow(/missing construction models/i);
});

test('native cottage views do not add legacy gable beams or trim', () => {
  const spec = createStructure(
    createHearthfoldCottage({ id: 'native', xFeet: 50, zFeet: 55, baseFeet: 1.5 })
  );
  expect(
    buildConstructionDetails({
      specs: [{ ...spec, nativeInterior: true }],
      three,
      worldUnitsPerFoot: unit,
    })
  ).toBeNull();
  expect(
    buildConstructionDetails({
      specs: [spec],
      three,
      worldUnitsPerFoot: unit,
      cladStructureIds: new Set([spec.id]),
    })
  ).toBeNull();
});

test('the smithy replaces only its own physical faces and releases its clipped geometry', async () => {
  const spec = createStructure(
    createHearthfoldSmithy({ id: 'smithy', xFeet: 50, zFeet: 50, baseFeet: 8 / 15 })
  );
  const source = new three.Group();
  source.scale.setScalar(0.5);
  const geometry = new three.BoxGeometry(2, 8, 2).translate(0, 4, 0);
  source.add(new three.Mesh(geometry, new three.MeshBasicMaterial()));
  const assets = await assemble([spec], {
    modelAssetCache: { getModel: async () => source.clone(true) },
    strict: true,
  });
  const lower = assets.getObjectByName(`ConstructionAsset:smithy:${HEARTHFOLD_SMITHY_KIT.base}`);
  const roof = assets.getObjectByName(`ConstructionAsset:smithy:${HEARTHFOLD_SMITHY_KIT.roof}`);
  const lowerDispose = jest.spyOn(lower.geometry, 'dispose');
  const roofDispose = jest.spyOn(roof.geometry, 'dispose');
  const sourceDispose = jest.spyOn(geometry, 'dispose');
  const points = [{ x: 1, y: 1, z: 1 }];
  for (const id of [
    'smithy-shell',
    'smithy-side-east',
    'smithy-post-middle',
    'smithy-fixture-anvil',
  ])
    expect(
      clipConstructionReplacementFace({
        source: { id, structureId: spec.id, layerId: 'ground' },
        points,
        replacements: assets.userData.replacements,
      })
    ).toEqual([]);
  expect(
    clipConstructionReplacementFace({
      source: { id: 'another-wall', structureId: 'another', layerId: 'ground' },
      points,
      replacements: assets.userData.replacements,
    })
  ).toEqual([points]);
  releaseConstructionAssets(assets);
  expect(lowerDispose).toHaveBeenCalledTimes(1);
  expect(roofDispose).toHaveBeenCalledTimes(1);
  expect(sourceDispose).not.toHaveBeenCalled();
  geometry.dispose();
});

test('two textured cottages share instanced draws instead of duplicating model draw sets', async () => {
  const assets = await assemble([
    makeSpec({ id: 'one', xFeet: 30 }),
    makeSpec({ id: 'two', xFeet: 70 }),
  ]);
  expect(
    assets.children
      .filter((child) => child.isInstancedMesh)
      .some((mesh) => ['one', 'two'].every((id) => mesh.userData.structureIds.includes(id)))
  ).toBe(true);
});

test('Hearthfold instances wall modules around a physically open doorway', async () => {
  const facadeModelKey = 'hearthfold-dungeon-wall';
  const wall = createStructure({
    id: 'dungeon-door',
    kind: 'wall',
    xFeet: 50,
    zFeet: 50,
    lengthFeet: 30,
    widthFeet: 2,
    heightFeet: 10,
    angleRadians: Math.PI / 2,
    opening: true,
    openingWidthFeet: 10,
    openingHeightFeet: 8,
    source: 'generated',
    appearance: {
      ...getConstructionAppearance('dungeon'),
      facadeModelKey,
    },
  });

  const geometry = new three.BoxGeometry(10, 10, 2);
  geometry.clearGroups();
  geometry.addGroup(0, geometry.index.count, 0);
  const material = [new three.MeshBasicMaterial(), new three.MeshBasicMaterial()];
  const source = new three.Group();
  const sourceMesh = new three.Mesh(geometry, material);
  sourceMesh.position.y = 5;
  source.add(sourceMesh);
  const cache = { getModel: jest.fn(async () => source.clone(true)) };
  const assets = await assemble([wall], { modelAssetCache: cache });
  const pieces = assets.children.filter((child) =>
    child.name.startsWith('ConstructionAsset:dungeon-door:')
  );
  expect(cache.getModel).toHaveBeenCalledWith(facadeModelKey);
  expect(pieces).toHaveLength(3);
  expect(
    assets.children.some((child) => child.isInstancedMesh && Array.isArray(child.material))
  ).toBe(true);
  const openings = pieces.map((piece) => bounds(piece));
  expect(openings.filter((box) => box.min.y === 0)).toHaveLength(2);
  expect(openings.find((box) => box.min.y > 0).min.y).toBeCloseTo(1.6, 6);
  const originalFace = [
    { x: 49, y: 0, z: 35 },
    { x: 49, y: 10, z: 35 },
    { x: 49, y: 10, z: 45 },
  ];
  expect(
    clipConstructionReplacementFace({
      source: { id: 'dungeon-door-wall', structureId: wall.id, layerId: 'castle' },
      points: originalFace,
      replacements: assets.userData.replacements,
    })
  ).toEqual([]);
});

test.each([
  ['hearthfold-mod-wall-plaster', 'hearthfold-mod-roof-thatch', 0],
  ['hearthfold-mod-wall-plaster', 'hearthfold-mod-roof-thatch', Math.PI / 2],
  ['hearthfold-mod-wall-brick', 'hearthfold-mod-roof-tile', 0],
  ['hearthfold-mod-wall-stone', 'hearthfold-mod-roof-tile', 0],
])(
  'Hearthfold %s buildings use aligned %s modules at angle %s',
  async (wallModel, roofModel, angleRadians) => {
    const spec = makeSpec({ angleRadians });
    spec.appearance.facadeModelKey = wallModel;
    spec.appearance.roofModelKey = roofModel;
    const assets = await assemble([spec], { visibleLayers: ['ground', 'roof'], strict: true });
    const roofs = assets.children.filter((child) => child.name.endsWith(`:${roofModel}`));
    expect(roofs.length).toBeGreaterThan(1);
    const roofBounds = roofs.reduce((all, roof) => all.union(bounds(roof)), new three.Box3());
    const xSpan = angleRadians ? spec.widthFeet : spec.lengthFeet;
    const zSpan = angleRadians ? spec.lengthFeet : spec.widthFeet;
    expect(roofBounds.min.x).toBeCloseTo((spec.xFeet - xSpan / 2) * unit, 4);
    expect(roofBounds.max.x).toBeCloseTo((spec.xFeet + xSpan / 2) * unit, 4);
    expect(roofBounds.min.z).toBeCloseTo((spec.zFeet - zSpan / 2) * unit, 4);
    expect(roofBounds.max.z).toBeCloseTo((spec.zFeet + zSpan / 2) * unit, 4);
    expect(roofBounds.min.y).toBeCloseTo((spec.baseFeet + spec.heightFeet) * unit, 4);
    expect(roofBounds.max.y).toBeCloseTo(
      (spec.baseFeet + spec.heightFeet + spec.building.roofRiseFeet) * unit,
      4
    );
    expect(assets.userData.replacements[0]).toMatchObject({
      modelKey: wallModel,
      roofModelKey: roofModel,
      preserveRoof: true,
    });
  }
);

test('a saved building cannot pair a Hearthfold wall with the wrong roof model', () => {
  const spec = makeSpec();
  expect(() =>
    createStructure({
      ...spec,
      appearance: {
        ...spec.appearance,
        facadeModelKey: 'hearthfold-mod-wall-brick',
        roofModelKey: 'hearthfold-mod-roof-thatch',
      },
    })
  ).toThrow(/building appearance/i);
});

test('ruined gabled buildings keep their existing roof instead of receiving intact modules', async () => {
  const spec = makeSpec({ ruined: true, building: { roof: 'gable' } });
  spec.appearance.facadeModelKey = 'hearthfold-mod-wall-plaster';
  spec.appearance.roofModelKey = 'hearthfold-mod-roof-thatch';
  const assets = await assemble([spec], { visibleLayers: ['ground', 'roof'] });
  expect(assets.children.some((child) => child.name.includes('hearthfold-mod-roof-'))).toBe(false);
  expect(assets.userData.replacements[0].preserveRoof).toBe(true);
});

test('Hearthfold roofs remain visible when the wall layer is hidden', async () => {
  const spec = makeSpec();
  spec.appearance.facadeModelKey = 'hearthfold-mod-wall-plaster';
  spec.appearance.roofModelKey = 'hearthfold-mod-roof-thatch';
  const assets = await assemble([spec], { visibleLayers: ['roof'], strict: true });
  expect(assets.children.some((child) => child.name.endsWith(':hearthfold-mod-roof-thatch'))).toBe(
    true
  );
  expect(assets.userData.replacements[0].fullExterior).toBe(false);
});

test.each([true, false])(
  'a missing Hearthfold gable roof is reported (strict: %s)',
  async (strict) => {
    const spec = makeSpec();
    spec.appearance.facadeModelKey = 'hearthfold-mod-wall-plaster';
    spec.appearance.roofModelKey = 'hearthfold-mod-roof-thatch';
    const cache = fixtureCache();
    await expect(
      assemble([spec], {
        visibleLayers: ['ground', 'roof'],
        modelAssetCache: {
          getModel: async (key) =>
            key === 'hearthfold-mod-roof-thatch' ? null : cache.getModel(key),
        },
        strict,
      })
    ).rejects.toThrow(/missing construction models.*hearthfold-mod-roof-thatch/i);
  }
);

test('Hearthfold ruined building walls preserve the actual breach and broken crown', async () => {
  const spec = makeSpec({ ruined: true, building: { roof: 'none' } });
  spec.appearance.facadeModelKey = 'hearthfold-mod-wall-plaster';
  spec.appearance.roofModelKey = 'hearthfold-mod-roof-thatch';
  const assets = await assemble([spec], { visibleLayers: ['ground'] });
  expect(assets.children.some((child) => child.name.includes('hearthfold-mod-roof-'))).toBe(false);
  assets.updateMatrixWorld(true);
  const hit = (outside, inside) => {
    const start = buildingLocalToFeet(spec, outside);
    const end = buildingLocalToFeet(spec, inside);
    const ray = new three.Raycaster(
      new three.Vector3(start.x, start.y, start.z).multiplyScalar(unit),
      new three.Vector3(end.x - start.x, end.y - start.y, end.z - start.z).normalize(),
      0,
      1
    );
    const hits = [];
    for (const module of assets.children) {
      if (module.isInstancedMesh) continue;
      module.traverse((mesh) => {
        if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
      });
    }
    return hits.length > 0;
  };
  expect(hit({ x: 0, y: 4, z: -12 }, { x: 0, y: 4, z: -9 })).toBe(false);
  expect(hit({ x: -10, y: 4, z: -12 }, { x: -10, y: 4, z: -9 })).toBe(true);
  expect(hit({ x: 17, y: 7, z: 0 }, { x: 14, y: 7, z: 0 })).toBe(false);
  expect(hit({ x: 17, y: 2, z: 0 }, { x: 14, y: 2, z: 0 })).toBe(true);
});

test('Hearthfold fortress wall cladding preserves its deck and battlements', async () => {
  const wall = createStructure({
    id: 'fortress-wall',
    kind: 'wall',
    xFeet: 50,
    zFeet: 50,
    lengthFeet: 30,
    widthFeet: 10,
    heightFeet: 10,
    style: 'battlement',
    appearance: {
      ...getConstructionAppearance('castle'),
      facadeModelKey: 'hearthfold-mod-wall-stone',
    },
  });
  const assets = await assemble([wall], { visibleLayers: ['castle'] });
  expect(assets.userData.replacements).toHaveLength(1);
  const face = [
    { x: 35, y: 0, z: 45 },
    { x: 65, y: 0, z: 45 },
    { x: 65, y: 10, z: 45 },
  ];
  const deck = [
    { x: 35, y: 10, z: 45 },
    { x: 65, y: 10, z: 45 },
    { x: 65, y: 10, z: 55 },
  ];
  const replacement = assets.userData.replacements;
  expect(
    clipConstructionReplacementFace({
      source: { id: 'fortress-wall-wall', structureId: wall.id },
      points: face,
      replacements: replacement,
    })
  ).toEqual([]);
  expect(
    clipConstructionReplacementFace({
      source: { id: 'fortress-wall-wall', structureId: wall.id },
      points: deck,
      replacements: replacement,
    })
  ).toEqual([deck]);
});

test.each([
  ['town', 'hearthfold-mod-wall-plaster'],
  ['city', 'hearthfold-mod-wall-brick'],
  ['castle', 'hearthfold-mod-wall-stone'],
])(
  'planned %s wall cladding leaves doorways open beneath their lintels',
  async (biome, modelKey) => {
    const mask = Array.from({ length: 4 }, () => Array(4).fill(true));
    const map = {
      grid: {
        cols: 4,
        rows: 4,
        tileWorldSize: 1,
        plannedInterior: true,
        exteriorWalls: true,
        interiorMask: mask,
      },
      terrain: {
        biome,
        seed: 42,
        worldElevationUnit: 0.3,
        heights: Array.from({ length: 4 }, () => Array(4).fill(0)),
      },
    };
    const shell = createInteriorExteriorWalls(map, [{ side: 'north', offsetFeet: 5 }], {
      assetPack: 'hearthfold',
    });
    const assets = await assemble(shell.specs, { visibleLayers: ['castle'] });
    expect(assets.userData.replacements).toHaveLength(shell.specs.length);
    expect(
      assets.userData.replacements.every((replacement) => replacement.modelKey === modelKey)
    ).toBe(true);
    assets.updateMatrixWorld(true);
    const hit = (x, y) => {
      const ray = new three.Raycaster(
        new three.Vector3(x * unit, y * unit, -3 * unit),
        new three.Vector3(0, 0, 1),
        0,
        4 * unit
      );
      const hits = [];
      for (const root of assets.children) {
        if (root.isInstancedMesh) continue;
        root.traverse((mesh) => {
          if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
        });
      }
      return hits.length > 0;
    };
    expect(hit(7.5, 5)).toBe(false);
    expect(hit(7.5, 9)).toBe(true);
    expect(hit(12.5, 5)).toBe(true);
  }
);

test('planned Dungeon wall modules leave each independently positioned doorway open', async () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [{ id: 'room', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 20 }],
    connections: [5, 20].map((offsetFeet, index) => ({
      id: `exit-${index}`,
      kind: 'outside',
      ends: [{ areaId: 'room', side: 'north', offsetFeet }],
    })),
  };
  const geometry = new TerrainGeometry({
    widthFeet: 30,
    depthFeet: 20,
    getTerrainHeightFeet: () => 0,
  });
  geometry.load(createDungeonAreaWalls(plan, 'room', { biomeKey: 'dungeon', seed: 42 }));
  const wall = plannedDungeonWallSpec(
    geometry.getStructures().find((spec) => spec.id === 'room:wall:north'),
    geometry
  );
  const source = new three.Mesh(new three.BoxGeometry(10, 10, 2), new three.MeshBasicMaterial());
  const assets = await assemble([wall], {
    modelAssetCache: { getModel: async () => source.clone() },
  });
  assets.updateMatrixWorld(true);
  const hit = (x, y) => {
    const ray = new three.Raycaster(
      new three.Vector3(x * unit, y * unit, -unit),
      new three.Vector3(0, 0, 1),
      0,
      2 * unit
    );
    const hits = [];
    for (const module of assets.children) {
      if (module.isInstancedMesh) continue;
      module.traverse((mesh) => {
        if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
      });
    }
    return hits.length > 0;
  };
  expect(hit(7.5, 5)).toBe(false);
  expect(hit(22.5, 5)).toBe(false);
  expect(hit(15, 5)).toBe(true);
  expect(hit(7.5, 9)).toBe(true);
  expect(
    clipConstructionReplacementFace({
      source: { id: wall.id, structureId: wall.id, layerId: 'ground' },
      points: [{ x: 0, y: 1, z: 0 }],
      replacements: assets.userData.replacements,
    })
  ).toEqual([]);
});

test('joined Dungeon rooms use modular walls without covering their planned openings', async () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'joined',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 30,
        depthFeet: 30,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 20 },
          ],
        },
      },
    ],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'joined', side: 'north', offsetFeet: 5 }] },
    ],
  };
  const geometry = new TerrainGeometry({
    widthFeet: 30,
    depthFeet: 30,
    getTerrainHeightFeet: () => 0,
  });
  geometry.load(createDungeonAreaWalls(plan, 'joined', { biomeKey: 'dungeon', seed: 42 }));
  const map = {
    grid: { cols: 6, rows: 6, tileWorldSize: 1, plannedInterior: true },
    terrain: { biome: 'dungeon', seed: 42 },
  };
  const specs = plannedDungeonShapeWallSpecs(map, geometry);
  const source = new three.Mesh(new three.BoxGeometry(10, 10, 2), new three.MeshBasicMaterial());
  const assets = await assemble(specs, {
    modelAssetCache: { getModel: async () => source.clone() },
  });
  assets.updateMatrixWorld(true);
  const hit = (x) => {
    const ray = new three.Raycaster(
      new three.Vector3(x * unit, 5 * unit, -unit),
      new three.Vector3(0, 0, 1),
      0,
      2 * unit
    );
    const hits = [];
    for (const module of assets.children) {
      if (module.isInstancedMesh) continue;
      module.traverse((mesh) => {
        if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
      });
    }
    return hits.length > 0;
  };
  expect(hit(7.5)).toBe(false);
  expect(hit(17.5)).toBe(true);
});

test('circular Dungeon rooms retain an unobstructed curved-wall opening', async () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'circle',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 25,
        depthFeet: 25,
        shape: { parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }] },
      },
    ],
    connections: [
      {
        id: 'exit',
        kind: 'outside',
        ends: [{ areaId: 'circle', side: 'east', offsetFeet: 20, wallFeet: 20 }],
      },
    ],
  };
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.load(createDungeonAreaWalls(plan, 'circle', { biomeKey: 'dungeon', seed: 42 }));
  const map = {
    grid: { cols: 5, rows: 5, tileWorldSize: 1, plannedInterior: true },
    terrain: { biome: 'dungeon', seed: 42 },
  };
  const specs = plannedDungeonShapeWallSpecs(map, geometry);
  const source = new three.Mesh(new three.BoxGeometry(10, 10, 2), new three.MeshBasicMaterial());
  const assets = await assemble(specs, {
    modelAssetCache: { getModel: async () => source.clone() },
  });
  assets.updateMatrixWorld(true);
  const hit = (z) => {
    const ray = new three.Raycaster(
      new three.Vector3(30 * unit, 5 * unit, z * unit),
      new three.Vector3(-1, 0, 0),
      0,
      15 * unit
    );
    const hits = [];
    for (const module of assets.children) {
      if (module.isInstancedMesh) continue;
      module.traverse((mesh) => {
        if (mesh.isMesh) three.Mesh.prototype.raycast.call(mesh, ray, hits);
      });
    }
    return hits.length > 0;
  };
  expect(hit(22.5)).toBe(false);
  expect(hit(12.5)).toBe(true);
});

test('long Dungeon walls repeat masonry modules rather than stretching one across the room', async () => {
  const wall = createStructure({
    id: 'long-dungeon-wall',
    kind: 'wall',
    xFeet: 50,
    zFeet: 50,
    lengthFeet: 45,
    widthFeet: 2,
    heightFeet: 10,
    appearance: {
      ...getConstructionAppearance('dungeon'),
      facadeModelKey: 'hearthfold-dungeon-wall',
    },
  });
  const source = new three.Mesh(new three.BoxGeometry(10, 10, 2), new three.MeshBasicMaterial());
  const cache = { getModel: jest.fn(async () => source.clone()) };
  const assets = await assemble([wall], { modelAssetCache: cache });
  const sections = assets.children
    .filter((child) => child.name.startsWith('ConstructionAsset:long-dungeon-wall:'))
    .map(bounds)
    .sort((a, b) => a.min.x - b.min.x);

  expect(sections.length).toBeGreaterThan(1);
  expect(sections[0].min.x).toBeCloseTo((wall.xFeet - wall.lengthFeet / 2) * unit, 6);
  expect(sections.at(-1).max.x).toBeCloseTo((wall.xFeet + wall.lengthFeet / 2) * unit, 6);
  for (const [index, section] of sections.entries()) {
    expect(section.max.x - section.min.x).toBeLessThanOrEqual(10 * unit);
    if (index) expect(section.min.x).toBeCloseTo(sections[index - 1].max.x, 6);
  }
});
