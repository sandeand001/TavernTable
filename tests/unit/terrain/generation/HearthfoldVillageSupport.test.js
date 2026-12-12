import {
  createStructure,
  structureVolumes,
} from '../../../../src/terrain/ConstructionBlueprints.js';
import { normalizeVolumeShape, volumeCell } from '../../../../src/terrain/TerrainVolumeShape.js';
import { pointInsideSolid } from '../../../../src/terrain/ConvexGeometry.js';
import {
  buildingLocalToFeet,
  buildingFeetToLocal,
  buildingLevels,
  buildingExteriorDoorLocalPoint,
} from '../../../../src/terrain/BuildingModel.js';
import {
  HEARTHFOLD_VILLAGE_SUPPORT,
  getHearthfoldVillageSupport,
} from '../../../../src/config/assets/HearthfoldVillageAssets.js';
import { getHearthfoldAsset } from '../../../../src/config/assets/HearthfoldAssets.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldStorehouseFloor,
} from '../../../../src/terrain/generation/HearthfoldVillageSupport.js';
import { hearthfoldBuildingModules } from '../../../../src/terrain/generation/HearthfoldCottage.js';
import { hearthfoldTimberFloorPlacements } from '../../../../src/terrain/generation/HearthfoldPlacements.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';

test('timber cladding leaves a through-floor stair opening visible without removing adjacent floor', () => {
  const map = {
    grid: { cols: 3, rows: 3, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 3 }, () => Array(3).fill(0)),
      worldElevationUnit: 0.3,
      geometry: {
        version: 4,
        volumes: [
          {
            id: 'upper:stairs:opening:flight',
            operation: 'subtract',
            layerId: 'ground',
            throughTerrain: true,
            bounds: { min: { x: 5, y: -1, z: 5 }, max: { x: 10, y: 0.1, z: 10 } },
          },
        ],
      },
    },
  };
  const placements = hearthfoldTimberFloorPlacements(map);
  const covered = (x, z) =>
    placements.some((p) => {
      const minX = (p.gridX + 0.5 + p.gridOffsetX) * 5;
      const maxZ = (p.gridY + 0.5 + p.gridOffsetY) * 5;
      return x > minX && x < minX + 5 && z > maxZ - 5 && z < maxZ;
    });
  expect(covered(7.5, 7.5)).toBe(false);
  expect(covered(2.5, 7.5)).toBe(true);
});

test('timber cladding preserves masked courtyards without reversing the map rows', () => {
  const map = {
    grid: {
      cols: 2,
      rows: 3,
      tileWorldSize: 1,
      interiorMask: [
        [false, true],
        [true, true],
        [true, false],
      ],
    },
    terrain: {
      heights: Array.from({ length: 3 }, () => [0, 0]),
      worldElevationUnit: 0.3,
      geometry: { volumes: [] },
    },
  };
  const placements = hearthfoldTimberFloorPlacements(map);
  const covered = (x, z) =>
    placements.some((p) => {
      const minX = (p.gridX + 0.5 + p.gridOffsetX) * 5;
      const maxZ = (p.gridY + 0.5 + p.gridOffsetY) * 5;
      return x > minX && x < minX + 5 && z > maxZ - 5 && z < maxZ;
    });
  expect(covered(2.5, 2.5)).toBe(false);
  expect(covered(7.5, 12.5)).toBe(false);
  expect(covered(7.5, 2.5)).toBe(true);
  expect(covered(2.5, 12.5)).toBe(true);
});

const make = (kind) =>
  createStructure(createHearthfoldVillageSupport(kind, { id: kind, xFeet: 80, zFeet: 80 }));
const atSourcePoint = (spec, [x, y, z]) => {
  const { origin } = getHearthfoldVillageSupport(spec);
  return buildingLocalToFeet(spec, {
    x: ((x - origin.x) * 10) / 3,
    y: ((y - (getHearthfoldVillageSupport(spec).floorMetres ?? 0)) * 10) / 3,
    z: ((z - origin.z) * 10) / 3,
  });
};
const solidAt = (spec, point) => {
  const position = atSourcePoint(spec, point);
  let solid = false;
  for (const volume of structureVolumes(spec)) {
    const shape = normalizeVolumeShape(volume.shape, volume.bounds);
    const cell = volumeCell({ ...volume, ...(shape ? { shape } : {}) });
    if (pointInsideSolid(position, { ...cell.bounds, planes: cell.planes }))
      solid = volume.operation === 'add';
  }
  return solid;
};

test.each([0, Math.PI / 2])(
  'both curved gatehouse decks retain their footprint after rotation %s',
  (angleRadians) => {
    const original = make('cityGatehouse');
    const placed = createStructure({ ...original, angleRadians });
    const engine = new TerrainEngine(40, 40);
    engine.placeStructure(placed);
    const caps = structureVolumes(original).filter(
      ({ id }) => id.includes('-native-tower-') && id.endsWith('-patrol-floor')
    );
    expect(caps).toHaveLength(2);
    for (const {
      bounds: { min, max },
    } of caps) {
      const center = { x: (min.x + max.x) / 2, y: max.y, z: (min.z + max.z) / 2 };
      const outside = {
        x: center.x > original.xFeet ? max.x - 0.05 : min.x + 0.05,
        y: max.y,
        z: min.z + 0.05,
      };
      for (const [point, height] of [
        [center, max.y],
        [outside, 0],
      ]) {
        const target = buildingLocalToFeet(placed, buildingFeetToLocal(original, point));
        const support = engine.geometry.findSupport(target.x, target.z, {
          belowFeet: target.y + 1.5,
          clearanceFeet: 5,
        });
        expect(support.heightFeet).toBeCloseTo(height, 7);
      }
    }
  }
);

test.each(['familyCottage', 'longhouse', 'windmill', 'watermill'])(
  '%s keeps a supported floor, hollow working space and an open authored entry',
  (kind) => {
    const spec = make(kind);
    const profile = getHearthfoldVillageSupport(spec);
    const { x, z } = profile.origin;
    const floor = profile.floorMetres;
    const front = z + profile.width / 2;
    const doorX = x + (profile.doorU - 0.5) * profile.length;
    expect(solidAt(spec, [x, floor - 0.02, z])).toBe(true);
    expect(solidAt(spec, [x, floor + 1, z])).toBe(false);
    expect(solidAt(spec, [x, floor + 1, z - profile.width / 2])).toBe(true);
    expect(solidAt(spec, [doorX, floor + 1, front])).toBe(false);
    expect(hearthfoldBuildingModules(spec).some(({ layer }) => layer === 'roof')).toBe(true);
  }
);

test.each(['rowHouse', 'tenement', 'apartments', 'merchantHouse'])(
  '%s retains a hollow source composition, a supported floor and the authored entrance',
  (kind) => {
    const spec = make(kind);
    const profile = getHearthfoldVillageSupport(spec);
    const z = kind === 'merchantHouse' ? 3 : 0;
    expect(solidAt(spec, [0, profile.floorMetres - 0.02, z])).toBe(true);
    expect(solidAt(spec, [0, profile.floorMetres + 1, z])).toBe(false);
    const door = profile.sourceDoorPositions.main;
    expect(solidAt(spec, [door.x, profile.floorMetres + 1, door.z])).toBe(false);
    expect(hearthfoldBuildingModules(spec).some(({ layer }) => layer === 'roof')).toBe(true);
  }
);

test('a city entry landing fits the full creature footprint without intersecting the next tread', () => {
  const spec = make('rowHouse');
  const engine = new TerrainEngine(40, 40);
  engine.placeStructure(spec);
  const point = buildingLocalToFeet(spec, buildingExteriorDoorLocalPoint(spec, 'main', 2.5));
  const step = engine.geometry.getVolume(`${spec.id}-entrance-step-main-0`);
  expect(
    engine.geometry.isSpaceClear({
      min: { x: point.x - 0.5, y: step.bounds.max.y + 1e-6, z: point.z - 0.5 },
      max: { x: point.x + 0.5, y: step.bounds.max.y + 5, z: point.z + 0.5 },
    })
  ).toBe(true);
});

test.each(['marketHall', 'apothecary', 'butcherShop', 'cityTailor'])(
  '%s preserves a clear level entrance without generating zero-height raised treads',
  (kind) => {
    const spec = make(kind);
    const engine = new TerrainEngine(40, 40);
    engine.placeStructure(spec);
    expect(
      structureVolumes(spec).some(
        ({ id }) => id.includes('-entrance-step-') || id.includes('-porch')
      )
    ).toBe(false);
    const point = buildingLocalToFeet(spec, buildingExteriorDoorLocalPoint(spec, 'main', 2.5));
    expect(
      engine.geometry.isSpaceClear({
        min: { x: point.x - 0.5, y: point.y + 1e-6, z: point.z - 0.5 },
        max: { x: point.x + 0.5, y: point.y + 5, z: point.z + 0.5 },
      })
    ).toBe(true);
  }
);

test('the city tenement has supported galleries with physical railings at both exposed ends', () => {
  const spec = make('tenement');
  for (const height of [3.5, 6.5]) {
    expect(solidAt(spec, [0, height - 0.02, 5.8])).toBe(true);
    expect(solidAt(spec, [0, height + 0.3, 5.8])).toBe(false);
    for (const x of [-3, 3]) expect(solidAt(spec, [x, height + 0.6, 5.7])).toBe(true);
  }
  expect(buildingExteriorDoorLocalPoint(spec, 'gallery-1').y).toBe(10);
  expect(buildingExteriorDoorLocalPoint(spec, 'gallery-2').y).toBe(20);
});

test('the merchant courtyard remains open rather than acquiring a filled rectangular floor or roof', () => {
  const spec = make('merchantHouse');
  expect(solidAt(spec, [0, 0.48, -3])).toBe(false);
  expect(solidAt(spec, [0, 4.6, -3])).toBe(false);
  expect(solidAt(spec, [4, 4.6, -3])).toBe(true);
  expect(solidAt(spec, [0, 4.6, 3])).toBe(false);
  const doorway = buildingExteriorDoorLocalPoint(spec, 'court');
  expect(doorway.z).toBeCloseTo((0.85 * 10) / 3, 6);
});

function storehouseFloorFixture(seed = 71) {
  return {
    map: {
      grid: { cols: 12, rows: 9, tileWorldSize: 1 },
      terrain: {
        seed,
        worldElevationUnit: 0.3,
        heights: Array.from({ length: 9 }, () => Array(12).fill(0)),
      },
    },
    area: {
      widthFeet: 60,
      depthFeet: 45,
      shape: {
        parts: [
          { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 20 },
          { kind: 'rectangle', xFeet: 20, zFeet: 20, widthFeet: 20, depthFeet: 25 },
        ],
      },
    },
  };
}

function plankFootprints(map, placements) {
  return placements.map((placement) => {
    const asset = getHearthfoldAsset(placement.modelKey);
    const width =
      (asset.meshClipPlanes.find(({ normal }) => normal.x === 1).distance *
        placement.persistedScale.x *
        5) /
      map.grid.tileWorldSize;
    const depth = (placement.persistedScale.z * 5) / map.grid.tileWorldSize / 8;
    const x = (placement.gridX + 0.5 + placement.gridOffsetX) * 5;
    const z = (placement.gridY + 0.5 + placement.gridOffsetY) * 5;
    const reversed = Math.cos(placement.angleRadians) < 0;
    return {
      x: x - (reversed ? width : 0),
      z: z - (reversed ? 0 : depth),
      width,
      depth,
    };
  });
}

test('storehouse plank courses cover the T-shaped room without overlap or square panels', () => {
  const { map, area } = storehouseFloorFixture();
  const placements = hearthfoldStorehouseFloor(map, area);
  const rectangles = plankFootprints(map, placements);
  expect(rectangles.reduce((sum, { width, depth }) => sum + width * depth, 0)).toBeCloseTo(1700, 8);
  for (const [index, rectangle] of rectangles.entries()) {
    expect(
      area.shape.parts.some(
        (part) =>
          rectangle.x >= part.xFeet - 1e-6 &&
          rectangle.z >= part.zFeet - 1e-6 &&
          rectangle.x + rectangle.width <= part.xFeet + part.widthFeet + 1e-6 &&
          rectangle.z + rectangle.depth <= part.zFeet + part.depthFeet + 1e-6
      )
    ).toBe(true);
    expect(rectangle.width).toBeGreaterThan(rectangle.depth);
    for (const other of rectangles.slice(index + 1)) {
      const overlapX =
        Math.min(rectangle.x + rectangle.width, other.x + other.width) -
        Math.max(rectangle.x, other.x);
      const overlapZ =
        Math.min(rectangle.z + rectangle.depth, other.z + other.depth) -
        Math.max(rectangle.z, other.z);
      expect(overlapX > 1e-6 && overlapZ > 1e-6).toBe(false);
    }
    const scale = placements[index].persistedScale;
    expect(scale.x).toBe(scale.y);
    expect(scale.x).toBe(scale.z);
  }
});

test('storehouse plank ends are staggered without a short repeating course pattern', () => {
  const { map, area } = storehouseFloorFixture();
  const placements = hearthfoldStorehouseFloor(map, area);
  expect(hearthfoldStorehouseFloor(map, area)).toEqual(placements);
  expect(hearthfoldStorehouseFloor(storehouseFloorFixture(72).map, area)).not.toEqual(placements);
  const courses = new Map();
  const boardVariants = new Map();
  for (const [index, rectangle] of plankFootprints(map, placements).entries()) {
    if (rectangle.z >= 20 - 1e-6) continue;
    const key = rectangle.z.toFixed(6);
    const ends = courses.get(key) || [];
    ends.push(rectangle.x + rectangle.width);
    courses.set(key, ends);
    const variants = boardVariants.get(key) || new Set();
    variants.add(getHearthfoldAsset(placements[index].modelKey).meshOffsetZ);
    boardVariants.set(key, variants);
  }
  expect([...boardVariants.values()].every((variants) => variants.size >= 2)).toBe(true);
  const phases = [...courses.values()].map(
    (ends) => Math.round((Math.min(...ends) % (20 / 3)) / (5 / 3)) % 4
  );
  expect(new Set(phases).size).toBeGreaterThanOrEqual(3);
  for (let index = 1; index < phases.length; index++)
    expect(phases[index]).not.toBe(phases[index - 1]);
  for (let period = 2; period <= 8; period++)
    expect(phases.some((phase, index) => index >= period && phase !== phases[index - period])).toBe(
      true
    );
});

test('the receiving storehouse has a real T-shaped wall perimeter and a clear loading aperture', () => {
  const spec = make('storehouse');
  expect(solidAt(spec, [4, 1, 6])).toBe(false);
  expect(solidAt(spec, [-4, 1, 6])).toBe(false);
  expect(solidAt(spec, [2, 1, 5])).toBe(true);
  expect(solidAt(spec, [4, 1, -2])).toBe(true);
  expect(solidAt(spec, [0.1, 1, 8])).toBe(false);
  expect(solidAt(spec, [1.7, 1, 8])).toBe(true);
});

test('the shrine shoulders meet the rounded apse without closing its central opening', () => {
  const spec = make('shrine');
  for (const z of [-3.08, 3.08])
    for (const y of [0.8, 2.6, 4.5]) expect(solidAt(spec, [2, y, z])).toBe(true);
  expect(solidAt(spec, [2, 1, 0])).toBe(false);
});

test('the rotunda remains open between its authored columns instead of becoming a rectangular room', () => {
  const spec = make('covered');
  expect(solidAt(spec, [2.1, 1.5, 0])).toBe(true);
  expect(solidAt(spec, [1.82, 1.5, 1.05])).toBe(false);
  expect(solidAt(spec, [0, 0.6, 0])).toBe(true);
  expect(solidAt(spec, [0, 1.5, 1.5])).toBe(false);
});

test('the native observation levels use the source deck elevations without adding house stairs', () => {
  for (const kind of ['watch', 'lookout']) {
    const spec = make(kind);
    const upper = buildingLevels(spec).find(({ id }) => id === 1);
    const modules = hearthfoldBuildingModules(spec, { interior: true, floor: 1 });
    expect(spec.building.stairs).toBe(false);
    expect(
      solidAt(
        spec,
        kind === 'watch'
          ? [0.5, upper.elevationFeet * 0.3 - 0.01, 0]
          : [1, upper.elevationFeet * 0.3 - 0.01, -0.9]
      )
    ).toBe(true);
    expect(modules).toHaveLength(1);
    expect(modules[0].positionFeet.y + upper.elevationFeet + spec.baseFeet).toBeCloseTo(0, 8);
    expect(getHearthfoldAsset(modules[0].modelKey).meshClipY.side).toBe('below');
  }
});

test('approved source-backed recipes reject resizing and resolve every architectural model', () => {
  for (const kind of Object.keys(HEARTHFOLD_VILLAGE_SUPPORT)) {
    const spec = make(kind);
    expect(() => createStructure({ ...spec, widthFeet: spec.widthFeet + 5 })).toThrow(
      /source footprint/i
    );
    const modules = hearthfoldBuildingModules(spec);
    expect(modules.length).toBeGreaterThan(0);
    for (const part of modules)
      expect(getHearthfoldAsset(part.modelKey)?.kind).toBe('construction-piece');
  }
});
