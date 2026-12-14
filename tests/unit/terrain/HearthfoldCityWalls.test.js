import { createStructure } from '../../../src/terrain/ConstructionBlueprints.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import {
  createHearthfoldCityWall,
  hearthfoldWallRunLayouts,
  hearthfoldNativeWallStairLayout,
  rebuildHearthfoldCityWalls,
  HEARTHFOLD_WALL_BAY_FEET,
  HEARTHFOLD_WALL_HEIGHT_FEET,
} from '../../../src/terrain/HearthfoldCityWalls.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';

function wall(id, xFeet = 100, zFeet = 100, angleRadians = 0, options = {}) {
  return createStructure(createHearthfoldCityWall({ id, xFeet, zFeet, angleRadians, ...options }));
}
function joined(angle) {
  const first = wall('first'),
    half = first.lengthFeet / 2;
  const second = wall(
    'second',
    first.xFeet + half + half * Math.cos(angle),
    first.zFeet + half * Math.sin(angle),
    angle
  );
  return [first, second];
}
function geometry(structures) {
  const snapshot = rebuildHearthfoldCityWalls({ version: 3, structures, volumes: [] });
  const result = new TerrainGeometry({
    widthFeet: 400,
    depthFeet: 400,
    getTerrainHeightFeet: () => 0,
  });
  result.load(snapshot);
  return result;
}

test('joined straight native runs remove only their connected caps and keep one outdoor walk', () => {
  const structures = joined(0),
    saved = geometry(structures).save();
  const caps = saved.volumes.filter((volume) => volume.id.includes('-native-cap-'));
  expect(caps.map((volume) => volume.id).sort()).toEqual([
    'first-native-cap-start',
    'second-native-cap-end',
  ]);
  const reopened = geometry(structures),
    joinX = structures[0].xFeet + structures[0].lengthFeet / 2;
  const height = HEARTHFOLD_WALL_HEIGHT_FEET + 2 / 3;
  expect(
    reopened.findSupport(joinX, 98.5, { belowFeet: height + 1e-5, clearanceFeet: 5 })?.heightFeet
  ).toBeCloseTo(height);
  expect(
    reopened.isSweptSpaceClear(
      { x: joinX - 5, y: height, z: 98.5 },
      { x: joinX + 5, y: height, z: 98.5 },
      0.5,
      height,
      height + 5
    )
  ).toBe(true);
  expect(saved.structures.every((spec) => spec.kind === 'wall' && !spec.building)).toBe(true);
  expect(saved.structures.every((spec) => !spec.wallStairs)).toBe(true);
});

test.each([30, -30, 45, -45, 135, -135, 17, -17])(
  'a %s-degree native junction preserves the full five-foot patrol corridor',
  (degrees) => {
    const angle = (degrees * Math.PI) / 180,
      structures = joined(angle),
      g = geometry(structures);
    const joinX = structures[0].xFeet + structures[0].lengthFeet / 2;
    const height = HEARTHFOLD_WALL_HEIGHT_FEET + 2 / 3;
    for (const offset of [-3.5, -1.5, 0.5]) {
      const corner = { x: joinX - offset * Math.tan(angle / 2), y: height, z: 100 + offset };
      const points = [
        { ...corner, x: corner.x - 8 },
        corner,
        { ...corner, x: corner.x + 8 * Math.cos(angle), z: corner.z + 8 * Math.sin(angle) },
      ];
      for (const point of points)
        expect(
          g.findSupport(point.x, point.z, { belowFeet: height + 1e-5, clearanceFeet: 5 })
            ?.heightFeet
        ).toBeCloseTo(height);
      for (let index = 1; index < points.length; index++)
        expect(g.isSweptSpaceClear(points[index - 1], points[index], 0.5, height, height + 5)).toBe(
          true
        );
    }
    expect(g.save().volumes.filter((volume) => volume.id.includes('-native-cap-'))).toHaveLength(2);
  }
);

test('a closed native loop has no exposed end caps', () => {
  const length = 4 * HEARTHFOLD_WALL_BAY_FEET;
  const structures = [
    wall('south', 100, 100),
    wall('east', 100 + length / 2, 100 + length / 2, Math.PI / 2),
    wall('north', 100, 100 + length, Math.PI),
    wall('west', 100 - length / 2, 100 + length / 2, -Math.PI / 2),
  ];
  expect(
    geometry(structures)
      .save()
      .volumes.some((volume) => volume.id.includes('-native-cap-'))
  ).toBe(false);
});

test.each([17, -135])(
  'ordinary patrol movement crosses a %s-degree native bend without grid-centre dead ends',
  (degrees) => {
    const angle = (degrees * Math.PI) / 180,
      structures = joined(angle),
      g = geometry(structures);
    const [a, b] = structures,
      half = a.lengthFeet / 2,
      height = HEARTHFOLD_WALL_HEIGHT_FEET + 2 / 3;
    const start = { x: a.xFeet - half + 3, y: height, z: a.zFeet - 1.5 };
    const end = {
      x: b.xFeet + (half - 3) * Math.cos(angle) + 1.5 * Math.sin(angle),
      y: height,
      z: b.zFeet + (half - 3) * Math.sin(angle) - 1.5 * Math.cos(angle),
    };
    const range = buildSurfaceRange({
      geometry: g,
      start: {
        gridX: Math.floor(start.x / 5),
        gridY: Math.floor(start.z / 5),
        heightFeet: height,
        xFeet: start.x,
        zFeet: start.z,
      },
      speedFeet: 110,
    });
    expect(
      getSurfaceRoute(range, Math.floor(end.x / 5), Math.floor(end.z / 5), {
        heightFeet: height,
        nearFeet: end,
      })
    ).toBeTruthy();
  }
);

test('ordinary movement climbs the one native exterior stair for its authored physical distance', () => {
  const spec = wall('access', 100, 100, 0, { wallStairs: true }),
    g = geometry([spec]);
  const stair = hearthfoldNativeWallStairLayout(spec),
    path = [stair.entry, ...stair.path];
  const local = (point) => ({ x: point.x + spec.xFeet, y: point.y, z: point.z + spec.zFeet });
  const start = local(stair.entry),
    end = local(stair.exit);
  const distance = path
    .slice(1)
    .reduce(
      (sum, point, index) =>
        sum + Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(point[axis] - path[index][axis]))),
      0
    );
  const budget = Math.ceil(distance / 5 - 1e-6) * 5;
  const range = buildSurfaceRange({
    geometry: g,
    start: {
      gridX: Math.floor(start.x / 5),
      gridY: Math.floor(start.z / 5),
      heightFeet: 0,
      xFeet: start.x,
      zFeet: start.z,
    },
    speedFeet: budget,
  });
  expect(
    getSurfaceRoute(range, Math.floor(end.x / 5), Math.floor(end.z / 5), {
      heightFeet: end.y,
      nearFeet: end,
    })
  ).toBeTruthy();
});

test('invalid wall crossings and reversed courtyard connections fail explicitly', () => {
  expect(() => hearthfoldWallRunLayouts([wall('a'), wall('b', 100, 100, Math.PI / 2)])).toThrow(
    /intersect/i
  );
  const [a, b] = joined(0);
  b.angleRadians = Math.PI;
  expect(() => hearthfoldWallRunLayouts([a, b])).toThrow(/flip|courtyard/i);
});

test('extending and removing a native run updates caps atomically and survives save and Undo', () => {
  const engine = new TerrainEngine(80, 80),
    [a, b] = joined(0);
  engine.placeStructure(a);
  engine.placeStructure(b);
  expect(
    engine.geometry.save().volumes.filter((volume) => volume.id.includes('-native-cap-'))
  ).toHaveLength(2);
  engine.removeStructure(b.id);
  expect(engine.geometry.getVolume('first-native-cap-end')).toBeDefined();
  engine.undo();
  expect(engine.geometry.getVolume('first-native-cap-end')).toBeNull();
  const reopened = new TerrainGeometry({
    widthFeet: 400,
    depthFeet: 400,
    getTerrainHeightFeet: () => 0,
  });
  reopened.load(engine.geometry.save());
  expect(reopened.getStructures()).toHaveLength(2);
});

test('a free-angle wall snap previews without mutation and reuses Cancel, commit and Undo', () => {
  const engine = new TerrainEngine(80, 80),
    a = wall('a'),
    moving = wall('moving', 250, 250);
  engine.placeStructure(a);
  engine.placeStructure(moving);
  const before = engine.geometry.save(),
    angle = (17 * Math.PI) / 180,
    half = a.lengthFeet / 2;
  const changes = {
    angleRadians: angle,
    xFeet: a.xFeet + half + half * Math.cos(angle) + 2,
    zFeet: a.zFeet + half * Math.sin(angle) - 1,
  };
  const canceled = engine.previewStructureSnap(moving.id, changes, { targetId: a.id });
  expect(engine.geometry.save()).toEqual(before);
  expect(canceled.wallRun).toBe(true);
  expect(Object.isFrozen(canceled.geometry.volumes)).toBe(true);
  engine.cancelStructureSnap(canceled);
  expect(() => engine.commitStructureSnap(canceled)).toThrow(/cancel/i);
  const preview = engine.previewStructureSnap(moving.id, changes, { targetId: a.id });
  expect(preview.structure.angleRadians).toBeCloseTo(angle);
  engine.commitStructureSnap(preview);
  expect(
    engine.geometry.save().volumes.filter((volume) => volume.id.includes('-native-cap-'))
  ).toHaveLength(2);
  engine.undo();
  expect(engine.geometry.save()).toEqual(before);
});

test('stairs stay optional and a new courtyard bend cannot bury an existing access flight', () => {
  const engine = new TerrainEngine(80, 80),
    a = wall('stair-run', 100, 100, 0, { wallStairs: true });
  engine.placeStructure(a);
  const half = a.lengthFeet / 2,
    angle = Math.PI / 4;
  const b = wall(
    'plain-run',
    a.xFeet + half + half * Math.cos(angle),
    a.zFeet + half * Math.sin(angle),
    angle
  );
  engine.placeStructure(b);
  expect(engine.geometry.getStructures().filter((spec) => spec.wallStairs)).toHaveLength(1);
  expect(
    engine.geometry.save().volumes.filter((volume) => /-native-stair-\d+$/.test(volume.id))
  ).toHaveLength(16);
  const blocked = new TerrainEngine(80, 80);
  const crowded = wall('crowded', 100, 100, 0, { wallStairs: true, wallStairOffsetFeet: 7 / 0.3 });
  blocked.placeStructure(crowded);
  const before = blocked.geometry.save(),
    turn = (-3 * Math.PI) / 4;
  const incoming = wall(
    'incoming',
    crowded.xFeet + half + half * Math.cos(turn),
    crowded.zFeet + half * Math.sin(turn),
    turn
  );
  expect(() => blocked.placeStructure(incoming)).toThrow(/blocks.*stair|landing/i);
  expect(blocked.geometry.save()).toEqual(before);
});
