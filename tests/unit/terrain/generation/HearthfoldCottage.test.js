import {
  createStructure,
  structureVolumes,
} from '../../../../src/terrain/ConstructionBlueprints.js';
import {
  buildingLocalToFeet,
  buildingLevels,
  buildingStairs,
  buildingWallApertures,
} from '../../../../src/terrain/BuildingModel.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { pointInsideSolid } from '../../../../src/terrain/ConvexGeometry.js';
import {
  createHearthfoldBakery,
  createHearthfoldBarn,
  createHearthfoldCarpenter,
  createHearthfoldChapel,
  createHearthfoldCottage,
  createHearthfoldCooper,
  createHearthfoldHerbalist,
  createHearthfoldInn,
  createHearthfoldLogHome,
  createHearthfoldMerchantResidence,
  createHearthfoldSmithy,
  createHearthfoldTailor,
  createHearthfoldTavern,
  createHearthfoldTownhouse,
  createHearthfoldVillageShop,
  createHearthfoldWeaver,
  createHearthfoldFarmhouse,
  createHearthfoldStable,
  createHearthfoldGranary,
  hearthfoldOpenBuildingWindowFeatures,
  isHearthfoldOpenBuildingEntry,
  hearthfoldBuildingModules,
  hearthfoldCottageModules,
} from '../../../../src/terrain/generation/HearthfoldCottage.js';
import {
  HEARTHFOLD_CARPENTER_KIT,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_COOPER_KIT,
  HEARTHFOLD_HERBALIST_KIT,
  HEARTHFOLD_INN_KIT,
  HEARTHFOLD_SMITHY_KIT,
  HEARTHFOLD_TAILOR_KIT,
  HEARTHFOLD_TAVERN_KIT,
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
  HEARTHFOLD_WEAVER_KIT,
} from '../../../../src/config/assets/HearthfoldAssets.js';

test('the native cottage doorway and roof follow the authored module snap points', () => {
  const spec = createStructure(
    createHearthfoldCottage({ id: 'cottage', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const modules = hearthfoldCottageModules(spec);
  const door = modules.find((part) => part.modelKey === HEARTHFOLD_COTTAGE_KIT.doorWall);
  const opening = buildingWallApertures(spec).find(
    ({ side, bottom }) => side === 'south' && !bottom
  );
  const doorwayCenter = door.positionFeet.x + (1.1 * 10) / 3;
  expect(opening.u * spec.lengthFeet - spec.lengthFeet / 2).toBeCloseTo(doorwayCenter);
  expect(opening.widthFeet).toBeCloseTo(10 / 3);
  expect(opening.top).toBeCloseTo(7);
  expect(spec.building.windows).toEqual([]);
  expect(spec.building.autoWindows).toBe(false);

  const eave = modules.find(
    (part) => part.modelKey === HEARTHFOLD_COTTAGE_KIT.roofEave && part.side === 'south'
  );
  const mid = modules.find(
    (part) => part.modelKey === HEARTHFOLD_COTTAGE_KIT.roofMid && part.side === 'south'
  );
  const ridge = modules.find((part) => part.modelKey === HEARTHFOLD_COTTAGE_KIT.roofRidge);
  expect(mid.positionFeet.x).toBeCloseTo(eave.positionFeet.x);
  expect(mid.positionFeet.y).toBeCloseTo(eave.positionFeet.y + (2 * 10) / 3);
  expect(mid.positionFeet.z).toBeCloseTo(eave.positionFeet.z - (2 * 10) / 3);
  expect(ridge.positionFeet.x).toBeCloseTo(mid.positionFeet.x);
  expect(ridge.positionFeet.y).toBeCloseTo(mid.positionFeet.y + 10 / 3);
  expect(ridge.positionFeet.z).toBeCloseTo(mid.positionFeet.z - 10 / 3);

  const floor = hearthfoldCottageModules(spec, { interior: true }).filter(
    (part) => part.modelKey === HEARTHFOLD_COTTAGE_KIT.floor
  );
  expect(floor).toHaveLength(9);
  expect(() => createStructure({ ...spec, lengthFeet: 25 })).toThrow(/cottage/i);
});

test.each([
  {
    name: 'farmhouse',
    create: createHearthfoldFarmhouse,
    length: 100 / 3,
    width: 20,
    door: HEARTHFOLD_COTTAGE_KIT.doorWall,
    center: 11 / 3,
    floors: 15,
  },
  {
    name: 'stable',
    create: createHearthfoldStable,
    length: 40,
    width: 20,
    door: HEARTHFOLD_CARPENTER_KIT.barnWall,
    center: 7,
    floors: 18,
  },
  {
    name: 'granary',
    create: createHearthfoldGranary,
    length: 80 / 3,
    width: 40 / 3,
    door: 'hearthfold-log-home-door-wall',
    center: 10 / 3,
    floors: 8,
  },
])(
  '$name has its own native footprint and an aligned physical entrance',
  ({ name, create, length, width, door, center, floors }) => {
    let spec = createStructure(
      create({
        id: name,
        xFeet: 60,
        zFeet: 60,
        baseFeet: name === 'granary' ? 1.5 : 0,
        levelEntrance: name !== 'granary',
      })
    );
    const parts = hearthfoldBuildingModules(spec);
    expect(spec.lengthFeet).toBeCloseTo(length);
    expect(spec.widthFeet).toBeCloseTo(width);
    const model = parts.find((part) => part.modelKey === door);
    const opening = buildingWallApertures(spec).find(
      ({ side, bottom }) => side === 'south' && !bottom
    );
    expect(opening.u * length - length / 2).toBeCloseTo(model.positionFeet.x + center);
    expect(
      hearthfoldBuildingModules(spec, { interior: true }).filter(
        (part) => part.modelKey === HEARTHFOLD_COTTAGE_KIT.floor
      )
    ).toHaveLength(floors);
    if (name === 'stable') {
      expect(isHearthfoldOpenBuildingEntry(spec)).toBe(true);
      const windows = hearthfoldOpenBuildingWindowFeatures(spec);
      expect(windows).toHaveLength(4);
      spec = createStructure({
        ...spec,
        building: { ...spec.building, nativeWindowLayout: 1, windows },
      });
      expect(spec.building.windows).toEqual(windows);
    } else {
      expect(isHearthfoldOpenBuildingEntry(spec)).toBe(false);
      const porch = structureVolumes(spec).find((volume) => volume.id === `${name}-porch`);
      if (name === 'granary') expect(porch.bounds.max.y).toBe(0.75);
      else expect(porch).toBeUndefined();
    }
  }
);

test('the raised cottage entrance has a grounded intermediate step', () => {
  const spec = createStructure(
    createHearthfoldCottage({ id: 'cottage', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const porch = structureVolumes(spec).find(({ id }) => id === 'cottage-porch');
  expect(porch.bounds.min.y).toBe(0);
  expect(porch.bounds.max.y).toBe(spec.baseFeet / 2);

  const legacy = createStructure({
    id: 'legacy',
    kind: 'building',
    xFeet: 60,
    zFeet: 60,
    baseFeet: 1.5,
    heightFeet: 10,
  });
  const legacyPorch = structureVolumes(legacy).find(({ id }) => id === 'legacy-porch');
  expect(legacyPorch.bounds.min.y).toBe(1);
  expect(legacyPorch.bounds.max.y).toBe(1.5);
});

test.each([
  {
    name: 'compact log home',
    create: createHearthfoldLogHome,
    lengthFeet: 20,
    widthFeet: 40 / 3,
    doorModel: 'hearthfold-log-home-door-wall',
    windowModel: 'hearthfold-log-home-window-wall',
    eaveModel: 'hearthfold-log-home-slate-eave',
    ridgeModel: 'hearthfold-log-home-slate-ridge',
    floors: 6,
  },
  {
    name: 'village shop',
    create: createHearthfoldVillageShop,
    lengthFeet: 80 / 3,
    widthFeet: 40 / 3,
    doorModel: 'hearthfold-village-shop-door-wall',
    windowModel: 'hearthfold-village-shop-shopfront',
    eaveModel: 'hearthfold-village-shop-tile-eave',
    ridgeModel: 'hearthfold-village-shop-tile-ridge',
    floors: 8,
  },
])(
  '$name uses a distinct snapped shell and matching physical doorway',
  ({ create, lengthFeet, widthFeet, doorModel, windowModel, eaveModel, ridgeModel, floors }) => {
    const spec = createStructure(create({ id: 'building', xFeet: 60, zFeet: 60, baseFeet: 1.5 }));
    expect(spec.lengthFeet).toBeCloseTo(lengthFeet);
    expect(spec.widthFeet).toBeCloseTo(widthFeet);
    expect(spec.building.roofRiseFeet).toBeCloseTo(widthFeet / 2);
    const parts = hearthfoldBuildingModules(spec);
    const door = parts.find(({ modelKey }) => modelKey === doorModel);
    const aperture = buildingWallApertures(spec).find(
      ({ side, bottom }) => side === 'south' && !bottom
    );
    expect(parts.some(({ modelKey }) => modelKey === windowModel)).toBe(true);
    expect(aperture.u * spec.lengthFeet - spec.lengthFeet / 2).toBeCloseTo(
      door.positionFeet.x + 10 / 3
    );
    expect(aperture.widthFeet).toBeCloseTo(10 / 3);
    expect(aperture.top).toBeCloseTo(7);
    const eave = parts.find(({ modelKey, side }) => modelKey === eaveModel && side === 'south');
    const ridge = parts.find(({ modelKey }) => modelKey === ridgeModel);
    expect(ridge.positionFeet.y).toBeCloseTo(eave.positionFeet.y + 20 / 3);
    expect(
      hearthfoldBuildingModules(spec, { interior: true }).filter(
        ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor
      )
    ).toHaveLength(floors);
    expect(() => createStructure({ ...spec, widthFeet: spec.widthFeet + 5 })).toThrow(
      /original footprint/i
    );
    expect(() =>
      createStructure({
        ...spec,
        building: { ...spec.building, entryDoor: { ...spec.building.entryDoor, u: 0.25 } },
      })
    ).toThrow(/original footprint/i);
  }
);

test('the log home presents its authored log faces inside without moving the doorway', () => {
  const spec = createStructure(
    createHearthfoldLogHome({ id: 'log-home', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const outside = hearthfoldBuildingModules(spec).find(
    ({ modelKey }) => modelKey === 'hearthfold-log-home-door-wall'
  );
  const inside = hearthfoldBuildingModules(spec, { interior: true }).find(
    ({ modelKey }) => modelKey === 'hearthfold-log-home-door-wall'
  );
  expect(inside.angleRadians - outside.angleRadians).toBeCloseTo(Math.PI);
  expect(inside.positionFeet.x - 10 / 3).toBeCloseTo(outside.positionFeet.x + 10 / 3);
  expect(inside.positionFeet.z).toBeCloseTo(outside.positionFeet.z);
});

test('the two-storey townhouse aligns its native stair and floor opening with physical geometry', () => {
  const spec = createStructure(
    createHearthfoldTownhouse({ id: 'townhouse', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  expect(spec.heightFeet).toBe(20);
  expect(spec.building.stairs).toBe(true);
  const stairs = buildingStairs(spec);
  expect(stairs.steps).toHaveLength(15);
  const exterior = hearthfoldBuildingModules(spec);
  expect(exterior.some(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.doorWall)).toBe(
    true
  );
  expect(
    exterior.some(
      ({ modelKey, positionFeet }) =>
        modelKey === HEARTHFOLD_COTTAGE_KIT.windowWall && positionFeet.y === 10
    )
  ).toBe(true);
  const roof = exterior.find(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.roofEave);
  expect(roof.positionFeet.y).toBeCloseTo(20);

  const ground = hearthfoldBuildingModules(spec, { interior: true, floor: 0 });
  const upper = hearthfoldBuildingModules(spec, { interior: true, floor: 1 });
  const upperWithExterior = hearthfoldBuildingModules(
    { ...spec, nativeContext: true },
    { interior: true, floor: 1 }
  );
  expect(
    upperWithExterior.find(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.doorWall)
      .positionFeet.y
  ).toBe(-10);
  expect(upper.some(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.doorWall)).toBe(false);
  const groundStair = ground.find(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.stairs);
  const upperStair = upper.find(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.stairs);
  expect(groundStair.positionFeet.x + spec.lengthFeet / 2).toBeCloseTo(stairs.path[0].x);
  expect(groundStair.positionFeet.z + spec.widthFeet / 2).toBeCloseTo(stairs.path[0].z);
  expect(groundStair.positionFeet.y).toBe(0);
  expect(upperStair.positionFeet.y).toBe(-10);
  expect(ground.filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor)).toHaveLength(
    12
  );
  const upperFloor = upper.filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor);
  expect(upperFloor).toHaveLength(10);
  const tileSize = 20 / 3;
  for (const tile of upperFloor) {
    const x = tile.positionFeet.x + spec.lengthFeet / 2;
    const z = tile.positionFeet.z + spec.widthFeet / 2;
    expect(
      x < stairs.hole.max.x - 1e-6 &&
        x + tileSize > stairs.hole.min.x + 1e-6 &&
        z - tileSize < stairs.hole.max.z - 1e-6 &&
        z > stairs.hole.min.z + 1e-6
    ).toBe(false);
  }
  expect(() => createStructure({ ...spec, heightFeet: 30 })).toThrow(/original footprint/i);
});

test('the open smithy uses the authored workshop shell rather than an enclosed house', () => {
  const spec = createStructure(
    createHearthfoldSmithy({ id: 'smithy', xFeet: 60, zFeet: 60, baseFeet: 8 / 15 })
  );
  expect(spec.lengthFeet).toBeCloseTo(70 / 3);
  expect(spec.widthFeet).toBeCloseTo(50 / 3);
  expect(spec.building.roof).toBe('none');
  const exterior = hearthfoldBuildingModules(spec);
  expect(exterior.map(({ modelKey }) => modelKey)).toEqual([
    HEARTHFOLD_SMITHY_KIT.base,
    HEARTHFOLD_SMITHY_KIT.roof,
    HEARTHFOLD_SMITHY_KIT.quench,
  ]);
  expect(exterior.find(({ modelKey }) => modelKey === HEARTHFOLD_SMITHY_KIT.roof).layer).toBe(
    'roof'
  );
  const interior = hearthfoldBuildingModules(spec, { interior: true });
  expect(interior.map(({ modelKey }) => modelKey)).toEqual([
    HEARTHFOLD_SMITHY_KIT.base,
    HEARTHFOLD_SMITHY_KIT.quench,
  ]);
  const volumes = structureVolumes(spec);
  expect(volumes.some(({ id }) => id === 'smithy-porch')).toBe(false);
  expect(volumes.find(({ id }) => id === 'smithy-entry-door').operation).toBe('subtract');
  expect(volumes.find(({ id }) => id === 'smithy-entry-east').operation).toBe('subtract');
  expect(volumes.filter(({ id }) => id.startsWith('smithy-post-'))).toHaveLength(3);
  expect(volumes.find(({ id }) => id === 'smithy-roof-shape').shape.kind).toBe('polyhedron');
});

test('the bakery has a brick shopfront and chimney rather than a residential facade', () => {
  const spec = createStructure(
    createHearthfoldBakery({ id: 'bakery', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  expect(parts.some(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.doorWall)).toBe(true);
  expect(parts.some(({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront)).toBe(
    true
  );
  expect(parts.some(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.chimneyBase)).toBe(true);
  expect(spec.lengthFeet).toBeCloseTo(80 / 3);
  expect(spec.widthFeet).toBeCloseTo(20);
});

test('the carpenter barn opening matches its four-metre wall module and physical aperture', () => {
  const spec = createStructure(
    createHearthfoldCarpenter({ id: 'carpenter', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  const barn = parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_CARPENTER_KIT.barnWall);
  const aperture = buildingWallApertures(spec).find(
    ({ side, bottom }) => side === 'south' && bottom === 0
  );
  expect(barn).toHaveLength(1);
  expect(aperture.u * spec.lengthFeet - spec.lengthFeet / 2).toBeCloseTo(
    barn[0].positionFeet.x + (2.1 * 10) / 3
  );
  expect(aperture.widthFeet).toBeCloseTo(8);
  expect(aperture.top).toBe(8);
  expect(parts.some(({ modelKey }) => modelKey === HEARTHFOLD_CARPENTER_KIT.gable)).toBe(true);
});

test('the cooper shed uses four hipped roof corners and the matching physical ridge', () => {
  const spec = createStructure(
    createHearthfoldCooper({ id: 'cooper', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  const hips = parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_COOPER_KIT.hip);
  const ridges = parts.filter(({ modelKey }) => modelKey === 'hearthfold-log-home-slate-ridge');
  const roof = structureVolumes(spec).find(({ id }) => id === 'cooper-roof-shape');
  expect(spec.building.roof).toBe('hipped');
  expect(hips).toHaveLength(4);
  expect(ridges).toHaveLength(1);
  expect(ridges[0].positionFeet.x).toBeCloseTo(-10 / 3);
  expect(ridges[0].positionFeet.y).toBeCloseTo(50 / 3);
  expect(roof.shape.kind).toBe('polyhedron');
  const peaks = roof.shape.vertices.filter(
    ({ y }) => Math.abs(y - (spec.baseFeet + 50 / 3)) < 1e-6
  );
  expect(peaks.map(({ x }) => x).sort((a, b) => a - b)).toEqual([
    expect.closeTo(spec.xFeet - 10 / 3),
    expect.closeTo(spec.xFeet + 10 / 3),
  ]);
  expect(hearthfoldBuildingModules(spec, { interior: true })).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ modelKey: HEARTHFOLD_COOPER_KIT.hip })])
  );
});

test('the weaver has two connected storeys with an aligned straight stair and slate roof', () => {
  const spec = createStructure(
    createHearthfoldWeaver({ id: 'weaver', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const exterior = hearthfoldBuildingModules(spec);
  const upper = hearthfoldBuildingModules(spec, { interior: true, floor: 1 });
  const stairs = buildingStairs(spec);
  expect(spec.heightFeet).toBe(20);
  expect(stairs.steps).toHaveLength(15);
  expect(exterior.some(({ modelKey }) => modelKey === HEARTHFOLD_WEAVER_KIT.roofMid)).toBe(true);
  expect(exterior.some(({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront)).toBe(
    true
  );
  expect(upper.filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor)).toHaveLength(
    10
  );
  expect(
    upper.find(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.stairs).positionFeet.y
  ).toBe(-10);
  expect(() => createStructure({ ...spec, heightFeet: 30 })).toThrow(/original footprint/i);
});

test('the tailor has a matching hipped roof and functional storefront doorway', () => {
  const spec = createStructure(
    createHearthfoldTailor({ id: 'tailor', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  expect(spec.building.roof).toBe('hipped');
  expect(parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_TAILOR_KIT.hip)).toHaveLength(4);
  const opening = buildingWallApertures(spec).find(
    ({ side, bottom }) => side === 'south' && !bottom
  );
  const wall = parts.find(({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.doorWall);
  expect(opening.u * spec.lengthFeet - spec.lengthFeet / 2).toBeCloseTo(
    wall.positionFeet.x + 10 / 3
  );
});

test('the herbalist cottage has a stone gable and matching stone doorway', () => {
  const spec = createStructure(
    createHearthfoldHerbalist({ id: 'herbalist', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  const wall = parts.find(({ modelKey }) => modelKey === HEARTHFOLD_HERBALIST_KIT.doorWall);
  const opening = buildingWallApertures(spec).find(
    ({ side, bottom }) => side === 'south' && !bottom
  );
  expect(spec.building.roof).toBe('gable');
  expect(parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_HERBALIST_KIT.gable)).toHaveLength(
    2
  );
  expect(opening.u * spec.lengthFeet - spec.lengthFeet / 2).toBeCloseTo(
    wall.positionFeet.x + 10 / 3
  );
});

test('the inn projects its upper storey and jetty beams one metre beyond each lower wall', () => {
  const spec = createStructure(
    createHearthfoldInn({ id: 'inn', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  const lower = parts.find(
    ({ modelKey, side }) => modelKey === HEARTHFOLD_HERBALIST_KIT.doorWall && side === 'south'
  );
  const upper = parts.find(
    ({ modelKey, side, positionFeet }) =>
      modelKey === HEARTHFOLD_COTTAGE_KIT.wall && side === 'south' && positionFeet.y === 10
  );
  expect(upper.positionFeet.z - lower.positionFeet.z).toBeCloseTo(10 / 3);
  expect(parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_INN_KIT.jettyBeam)).toHaveLength(
    12
  );
  expect(parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_INN_KIT.jettyCorner)).toHaveLength(
    4
  );
  const stairs = buildingStairs(spec);
  expect(stairs.steps).toHaveLength(15);
  const ground = hearthfoldBuildingModules(spec, { interior: true, floor: 0 });
  const first = hearthfoldBuildingModules(spec, { interior: true, floor: 1 });
  expect(ground.filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor)).toHaveLength(
    12
  );
  expect(first.filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor)).toHaveLength(
    16
  );
  expect(
    ground.find(({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.stairs).angleRadians
  ).toBeCloseTo(Math.PI / 2);
  expect(
    first.filter(({ modelKey }) => modelKey === HEARTHFOLD_CARPENTER_KIT.barnWall)
  ).toHaveLength(2);
});

test.each([0, 1, 2, 3])(
  'the inn physical overhang, lower walls and landing rotate with it (%i)',
  (turn) => {
    const spec = createStructure({
      ...createHearthfoldInn({ id: 'inn', xFeet: 60, zFeet: 60, baseFeet: 1.5 }),
      angleRadians: (turn * Math.PI) / 2,
    });
    const engine = new TerrainEngine(25, 25);
    engine.placeStructure(spec);
    const cells = engine.geometry.getSolidCells();
    const occupied = (x, y, z) =>
      cells.some((cell) =>
        pointInsideSolid(buildingLocalToFeet(spec, { x, y, z }), {
          ...cell.bounds,
          planes: cell.planes,
        })
      );
    expect(occupied(0, 5, 37 / 6)).toBe(true);
    expect(occupied(0, 5, 8)).toBe(false);
    expect(occupied(0, 15, 9.5)).toBe(true);
    expect(occupied(0, -0.05, 8)).toBe(false);
    expect(occupied(-10, -1.125, 23 / 3)).toBe(true);
    expect(occupied(-10, 3, 37 / 6)).toBe(false);
    expect(occupied(0, 9, 8)).toBe(true);
    expect(occupied(-20, 7, 8)).toBe(true);
  }
);

test('the tavern uses an L-shaped floor and a native roof valley', () => {
  const spec = createStructure(
    createHearthfoldTavern({ id: 'tavern', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  const floor = hearthfoldBuildingModules(spec, { interior: true }).filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor
  );
  expect(floor).toHaveLength(12);
  expect(floor.every(({ positionFeet }) => positionFeet.x < 0 || positionFeet.z <= 0)).toBe(true);
  expect(parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.valley)).toHaveLength(1);
  expect(structureVolumes(spec).some(({ id }) => id === 'tavern-native-tavern-wing-shell')).toBe(
    true
  );
});

test('the merchant shop has a supported jetty and a connected upper residence', () => {
  const spec = createStructure(
    createHearthfoldMerchantResidence({ id: 'merchant', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  expect(parts.filter(({ modelKey }) => modelKey === HEARTHFOLD_INN_KIT.jettyBeam)).toHaveLength(
    10
  );
  expect(parts.some(({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront)).toBe(
    true
  );
  expect(buildingLevels(spec)).toHaveLength(2);
  expect(buildingStairs(spec).steps).toHaveLength(15);
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(spec);
  const cells = engine.geometry.getSolidCells();
  const occupied = (x, y, z) =>
    cells.some((cell) =>
      pointInsideSolid(buildingLocalToFeet(spec, { x, y, z }), {
        ...cell.bounds,
        planes: cell.planes,
      })
    );
  expect(occupied(0, 5, 8)).toBe(false);
  expect(occupied(0, 15, 9.5)).toBe(true);
  expect(occupied(0, 9, 8)).toBe(true);
});

test('the barn uses its wide open timber entrance without a second overlapping wall panel', () => {
  const spec = createStructure(
    createHearthfoldBarn({ id: 'barn', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  const parts = hearthfoldBuildingModules(spec);
  const barnWall = parts.find(({ modelKey }) => modelKey === HEARTHFOLD_CARPENTER_KIT.barnWall);
  const opening = buildingWallApertures(spec).find(
    ({ side, bottom }) => side === 'south' && !bottom
  );
  expect(barnWall.positionFeet.x + 7).toBeCloseTo((opening.u - 0.5) * spec.lengthFeet);
  expect(opening.widthFeet).toBeCloseTo(8);
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(spec);
  const cells = engine.geometry.getSolidCells();
  const wallAt = (x) =>
    cells.some((cell) =>
      pointInsideSolid(buildingLocalToFeet(spec, { x, y: 5, z: spec.widthFeet / 2 - 0.5 }), {
        ...cell.bounds,
        planes: cell.planes,
      })
    );
  expect(wallAt(-3)).toBe(false);
  expect(wallAt(3)).toBe(true);
});

test('the chapel uses one tall floor and its own four-metre roof, walls and nave tiles', () => {
  const spec = createStructure(
    createHearthfoldChapel({ id: 'chapel', xFeet: 60, zFeet: 60, baseFeet: 2 / 3 })
  );
  const exterior = hearthfoldBuildingModules(spec);
  const interior = hearthfoldBuildingModules(spec, { interior: true });
  expect(buildingLevels(spec)).toHaveLength(1);
  expect(exterior.filter(({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.roof)).toHaveLength(
    2
  );
  expect(interior.filter(({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.floor)).toHaveLength(
    4
  );
  expect(interior.some(({ layer }) => layer === 'roof')).toBe(false);
  expect(structureVolumes(spec).some(({ id }) => id === 'chapel-native-chapel-roof')).toBe(true);
});
