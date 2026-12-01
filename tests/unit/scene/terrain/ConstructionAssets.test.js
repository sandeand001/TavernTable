import * as three from 'three';
import {
  buildConstructionAssets,
  clipConstructionReplacementFace,
  releaseConstructionAssets,
  plannedDungeonWallSpec,
  plannedDungeonShapeWallSpecs,
} from '../../../../src/scene/terrain/ConstructionAssets.js';
import { createDungeonAreaWalls } from '../../../../src/campaigns/InteriorDungeonWalls.js';
import { createInteriorExteriorWalls } from '../../../../src/campaigns/InteriorExteriorWalls.js';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import { createStructure } from '../../../../src/terrain/ConstructionBlueprints.js';
import { buildingFeetToLocal, buildingLocalToFeet } from '../../../../src/terrain/BuildingModel.js';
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
      facadeModelKey: 'source-medieval-wall-door',
    },
  });

function fixtureCache() {
  const panels = {
    'source-medieval-wall-straight': [2, 3.125, 0.4],
    'source-medieval-roof': [8, 5, 8],
    'source-medieval-roof-front': [6.5, 4.5, 1.1],
    'source-medieval-balcony': [2, 1.25, 0.2],
    'hearthfold-mod-wall-plaster': [1, 1.5, 0.185],
    'hearthfold-mod-wall-brick': [1, 1.5, 0.185],
    'hearthfold-mod-wall-stone': [1, 1.5, 0.165],
    'hearthfold-mod-roof-thatch': [2, 2, 2],
    'hearthfold-mod-roof-tile': [2, 2, 2],
  };
  const models = Object.fromEntries(
    Object.entries(panels).map(([key, size]) => {
      const group = new three.Group();
      const isPanel = key.endsWith('-straight');
      const isRoof = key.startsWith('hearthfold-mod-roof-');
      const mesh = new three.Mesh(
        new three.BoxGeometry(...size),
        new three.MeshBasicMaterial({ name: isPanel ? 'MI_Plaster' : 'MI_WoodTrim' })
      );
      mesh.position.y = size[1] / 2;
      if (isRoof) {
        mesh.position.x = size[0] / 2;
        mesh.position.z = -size[2] / 2;
        group.scale.setScalar(0.5);
      } else mesh.position.z = 1;
      group.add(mesh);
      if (isPanel) group.scale.setScalar(3.2);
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

test.each(['source-medieval-wall-door', 'hearthfold-mod-wall-plaster'])(
  '%s leaves rotated doorways and windows clear while covering adjacent wall',
  async (facadeModelKey) => {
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
    if (facadeModelKey !== 'source-medieval-wall-door')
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
  }
);

test('both framed gable ends join the rotated end walls without extending past the tiles', async () => {
  const spec = makeSpec({ lengthFeet: 25 });
  const assets = await assemble([spec], { visibleLayers: ['roof'] });
  const roof = bounds(assets.getObjectByName('ConstructionAsset:cottage:source-medieval-roof'));
  expect(roof.max.x - roof.min.x).toBeCloseTo(4.5, 6);
  expect(roof.max.z - roof.min.z).toBeCloseTo(5.5, 6);
  const gables = assets.children
    .filter((child) => child.name?.endsWith(':source-medieval-roof-front'))
    .map(bounds)
    .sort((a, b) => a.min.z - b.min.z);
  expect(gables).toHaveLength(2);
  for (const [index, gable] of gables.entries()) {
    const wallEndZ = (spec.zFeet + ((index === 0 ? -1 : 1) * spec.lengthFeet) / 2) * unit;
    expect(gable.min.z).toBeLessThan(wallEndZ);
    expect(gable.max.z).toBeGreaterThan(wallEndZ);
    expect(gable.min.z).toBeGreaterThan(roof.min.z + 0.1);
    expect(gable.max.z).toBeLessThan(roof.max.z - 0.1);
    expect(gable.min.y).toBeLessThan(roof.min.y);
  }
});

test('modeled rails stay seated inside an off-center side balcony and replace only old rail faces', async () => {
  const spec = makeSpec({
    heightFeet: 20,
    building: {
      roof: 'hipped',
      balconies: [{ id: 'side', floor: 1, side: 'east', u: 0.6, widthFeet: 10, depthFeet: 5 }],
    },
  });
  const assets = await assemble([spec], { visibleLayers: ['balcony'] });
  const rails = assets.children.filter((child) =>
    child.name?.includes(':source-medieval-balcony-')
  );
  expect(rails).toHaveLength(3);
  for (const rail of rails) {
    const box = bounds(rail);
    const center = buildingFeetToLocal(spec, box.getCenter(new three.Vector3()).divideScalar(unit));
    expect(box.min.y).toBeCloseTo(3, 6);
    expect(box.max.y).toBeCloseTo(3.6, 6);
    expect(center.x).toBeGreaterThan(spec.lengthFeet / 2);
    expect(center.x).toBeLessThan(spec.lengthFeet / 2 + 5);
    expect(center.z).toBeGreaterThan(-3);
    expect(center.z).toBeLessThan(7);
  }
  const frontRail = rails.find((rail) => rail.name.endsWith('-front'));
  const frontCenter = buildingFeetToLocal(
    spec,
    bounds(frontRail).getCenter(new three.Vector3()).divideScalar(unit)
  );
  expect(frontCenter.z).toBeCloseTo(2);
  expect(frontCenter.x).toBeGreaterThan(spec.lengthFeet / 2 + 4.5);
  const points = [{ x: 0, y: 1, z: 2 }];
  const clip = (id, layerId) =>
    clipConstructionReplacementFace({
      source: { id: `${spec.id}-${id}`, structureId: spec.id, layerId },
      points,
      replacements: assets.userData.replacements,
    });
  expect(clip('balcony-side-outer-rail', 'balcony')).toEqual([]);
  expect(clip('balcony-side-deck', 'balcony')).toEqual([points]);
  expect(clip('roof-shape', 'roof')).toEqual([points]);
});

test('ruins keep their existing geometry and do not request the intact village kit', async () => {
  const cache = fixtureCache();
  const assets = await assemble([makeSpec({ ruined: true })], { modelAssetCache: cache });
  expect(assets.children).toHaveLength(0);
  expect(assets.userData.replacements).toHaveLength(0);
  expect(cache.getModel).not.toHaveBeenCalled();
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

test('a failed Village preparation settles sibling model requests before a retry', async () => {
  const cache = fixtureCache();
  const getModel = cache.getModel.getMockImplementation();
  const failure = new Error('A required Village texture failed');
  let release, started;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const requested = new Promise((resolve) => {
    started = resolve;
  });
  cache.getModel.mockImplementation(async (key) => {
    if (key === 'source-medieval-wall-straight') throw failure;
    if (key === 'source-medieval-roof-front') {
      started();
      await pending;
    }
    return getModel(key);
  });
  const settled = jest.fn();
  const preparation = assemble([makeSpec()], { modelAssetCache: cache }).then(
    (assets) => {
      releaseConstructionAssets(assets);
      settled();
      return { assets };
    },
    (error) => {
      settled();
      return { error };
    }
  );
  try {
    await requested;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
  } finally {
    release();
    await preparation;
  }
  expect((await preparation).error).toBe(failure);
  cache.getModel.mockImplementation(getModel);
  const retry = await assemble([makeSpec()], { modelAssetCache: cache });
  expect(retry.children.length).toBeGreaterThan(0);
  releaseConstructionAssets(retry);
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

test.each(['source-dungeon-wall', 'hearthfold-dungeon-wall'])(
  '%s instances wall modules around a physically open doorway',
  async (facadeModelKey) => {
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
  }
);

test('Hearthfold building walls retain the existing roof and coexist with legacy exteriors', async () => {
  const legacy = makeSpec({ id: 'legacy' });
  const hearthfold = makeSpec({ id: 'preview' });
  hearthfold.appearance.facadeModelKey = 'hearthfold-mod-wall-plaster';
  const assets = await assemble([legacy, hearthfold], { visibleLayers: ['ground', 'roof'] });
  expect(assets.children.some((child) => child.name.includes('hearthfold-mod-roof-'))).toBe(false);
  expect(assets.userData.replacements.map(({ modelKey }) => modelKey).sort()).toEqual([
    'hearthfold-mod-wall-plaster',
    'source-medieval-wall-door',
  ]);
  const roof = [
    { x: 0, y: 1, z: 0 },
    { x: 1, y: 1, z: 0 },
    { x: 1, y: 1, z: 1 },
  ];
  expect(
    clipConstructionReplacementFace({
      source: { structureId: hearthfold.id, layerId: 'roof' },
      points: roof,
      replacements: assets.userData.replacements,
    })
  ).toEqual([roof]);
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
      facadeModelKey: 'source-dungeon-wall',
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
