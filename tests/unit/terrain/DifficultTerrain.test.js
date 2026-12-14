import {
  createDifficultTerrainContext,
  normalizeDifficultTerrain,
} from '../../../src/terrain/DifficultTerrain.js';
import {
  createPhysicalMovementPlan,
  splitPhysicalCurve,
} from '../../../src/entities/creatures/physicalMovementPath.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { planPhysicalSurfaceMovement } from '../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import { validateTargetingProfile } from '../../../src/rules/targeting/profiles.js';
import {
  actionTargetingEffect,
  validateTargetingEffect,
} from '../../../src/entities/characters/combat/targetingEffects.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';
import { physicalAreaSnapshot } from '../../../src/entities/creatures/movement/physicalAreaContext.js';
import {
  buildMovementRange,
  getMovementRoute,
} from '../../../src/entities/creatures/TokenMovement.js';

const ground = { kind: 'ground', mapId: 'map-main', surfaceId: 'terrain' };
const line = (from, to, costMultiplier = 1) => ({
  kind: 'line',
  from,
  to,
  costMultiplier,
  stopState: ground,
});
const context = (options = {}) =>
  createDifficultTerrainContext({
    widthFeet: 20,
    depthFeet: 10,
    ...options,
  });
const plan = (segments, allowanceFeet = 100) =>
  createPhysicalMovementPlan({
    segments,
    allowanceFeet,
    startState: ground,
  });

test('only the marked portion is charged and affordable stops remain fractional', () => {
  const terrain = context({ cells: [{ gridX: 1, gridY: 0 }] });
  const path = line({ x: 0, y: 0, z: 2.5 }, { x: 10, y: 0, z: 2.5 });
  const result = plan(terrain.split(path), 8.25);
  expect(result.requestedCostFeet).toBe(15);
  expect(result.costFeet).toBeCloseTo(8.25, 8);
  expect(result.endpoint.x).toBeCloseTo(6.625, 8);
  expect(result.remainingFeet).toBeLessThan(1e-7);
});

test('difficult terrain adds an extra foot instead of multiplying an existing crawl penalty', () => {
  const terrain = context({ cells: [{ gridX: 1, gridY: 0 }] });
  const from = { x: 0, y: 0, z: 2.5 },
    to = { x: 10, y: 0, z: 2.5 };
  expect(terrain.lineCost(from, to, 10, 2)).toBe(25);
  expect(plan(terrain.split(line(from, to, 2))).costFeet).toBe(25);
});

test('runtime narrow-space terrain merges with paint rather than stacking its extra cost', () => {
  const terrain = context({
    cells: [{ gridX: 1, gridY: 0 }],
    forceDifficult: true,
  });
  const from = { x: 0, y: 0, z: 2.5 },
    to = { x: 10, y: 0, z: 2.5 };
  expect(terrain.lineCost(from, to)).toBe(20);
  expect(plan(terrain.split(line(from, to))).costFeet).toBe(20);
  expect(plan(terrain.split(line(from, to, 2))).costFeet).toBe(30);
});

test('spell areas and painted cells form a union, and removing a spell preserves paint', () => {
  const cells = [{ gridX: 1, gridY: 0 }];
  const area = {
    shape: 'square',
    origin: { x: 7.5, y: 0, z: 2.5 },
    direction: { x: 1, y: 0, z: 0 },
    size: 5,
    width: 5,
    height: 1,
  };
  const withSpells = context({
    cells,
    areas: [
      { id: 'grease', area },
      { id: 'entangle', area },
    ],
  });
  const paintOnly = context({ cells });
  const from = { x: 0, y: 0, z: 2.5 },
    to = { x: 10, y: 0, z: 2.5 };
  expect(withSpells.lineCost(from, to)).toBe(15);
  expect(paintOnly.lineCost(from, to)).toBe(15);
  expect(context().lineCost(from, to)).toBe(10);
});

test('a circular spell area charges its actual intersection, not its bounding square', () => {
  const terrain = context({
    areas: [
      {
        id: 'spike-growth',
        area: {
          shape: 'cylinder',
          origin: { x: 10, y: 0, z: 5 },
          direction: { x: 1, y: 0, z: 0 },
          size: 3,
          width: 5,
          height: 1,
        },
      },
    ],
  });
  expect(terrain.lineCost({ x: 5, y: 0, z: 5 }, { x: 15, y: 0, z: 5 })).toBeCloseTo(16, 8);
  const from = { x: 5, y: 0, z: 7.9 },
    to = { x: 15, y: 0, z: 7.9 };
  expect(terrain.lineCost(from, to)).toBeCloseTo(10 + 2 * Math.sqrt(9 - 2.9 ** 2), 8);
  expect(terrain.lineCost({ ...from, y: 5 }, { ...to, y: 5 })).toBe(10);
});

test('curved paths retain their geometry and split price exactly at a terrain boundary', () => {
  const terrain = context({ cells: [{ gridX: 1, gridY: 0 }] });
  const curve = {
    kind: 'cubic',
    from: { x: 0, y: 0, z: 1 },
    to: { x: 10, y: 0, z: 1 },
    control1: { x: 0, y: 0, z: 4 },
    control2: { x: 10, y: 0, z: 4 },
    stopState: ground,
  };
  const half = splitPhysicalCurve([curve.from, curve.control1, curve.control2, curve.to], 0.5)[0];
  const firstHalf = plan([{ ...curve, to: half[3], control1: half[1], control2: half[2] }]);
  const priced = terrain.split(curve);
  const stopped = plan(priced, firstHalf.distanceFeet);
  expect(stopped.endpoint.x).toBeCloseTo(5, 7);
  expect(stopped.endpoint.z).toBeCloseTo(3.25, 7);
  expect(plan(priced).requestedCostFeet).toBeCloseTo(plan([curve]).distanceFeet * 1.5, 3);
  expect(priced.every(({ kind }) => kind === 'cubic')).toBe(true);
});

test('saved paint rejects duplicates, out-of-map cells and unsupported metadata', () => {
  const cells = [{ gridX: 1, gridY: 0 }];
  const normalized = normalizeDifficultTerrain(cells, 4, 2);
  cells[0].gridX = 3;
  expect(normalized).toEqual([{ gridX: 1, gridY: 0 }]);
  for (const invalid of [
    [{ gridX: 4, gridY: 0 }],
    [
      { gridX: 1, gridY: 0 },
      { gridX: 1, gridY: 0 },
    ],
    [{ gridX: 1, gridY: 0, multiplier: 5 }],
  ])
    expect(() => normalizeDifficultTerrain(invalid, 4, 2)).toThrow(/difficult terrain/i);
});

test('paint previews, undo, redo, erase and reopening preserve heights and explicit difficulty', () => {
  const engine = new TerrainEngine(4, 2);
  const heights = engine.save().heights;
  engine.setTool('difficult');
  engine.beginBrushStroke(1, 0);
  expect(engine.save().difficultTerrain).toBeUndefined();
  engine.commitBrushStroke();
  expect(engine.save().difficultTerrain).toEqual([{ gridX: 1, gridY: 0 }]);
  expect(engine.save().heights).toEqual(heights);
  engine.undo();
  expect(engine.save().difficultTerrain).toBeUndefined();
  engine.redo();
  const reopened = new TerrainEngine(1, 1);
  reopened.load(engine.save());
  expect(
    reopened.geometry.movementTerrain.lineCost({ x: 0, y: 0, z: 2.5 }, { x: 10, y: 0, z: 2.5 })
  ).toBe(15);
  reopened.setTool('clear-difficult');
  reopened.applyBrushAt(1, 0);
  expect(reopened.save().difficultTerrain).toBeUndefined();
  expect(reopened.save().heights).toEqual(heights);
});

test('map clearing and shrinking do not leave invalid or invisible difficult-terrain cells', () => {
  const engine = new TerrainEngine(4, 2);
  engine.setBrushSize(1);
  engine.setTool('difficult');
  engine.applyBrushAt(1, 0);
  engine.applyBrushAt(3, 0);
  engine.resize(2, 2);
  expect(engine.save().difficultTerrain).toEqual([{ gridX: 1, gridY: 0 }]);
  expect(engine.clearMap()).toBe(true);
  expect(engine.save().difficultTerrain).toBeUndefined();
  engine.undo();
  expect(engine.save().difficultTerrain).toEqual([{ gridX: 1, gridY: 0 }]);
});

test('the real physical walking planner clips to the measured mixed-terrain allowance', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 5,
    getTerrainHeightFeet: () => 0,
    difficultTerrain: [{ gridX: 1, gridY: 0 }],
  });
  const result = planPhysicalSurfaceMovement({
    geometry,
    start: { x: 2.5, y: 0, z: 2.5 },
    goal: { x: 12.5, y: 0, z: 2.5 },
    allowanceFeet: 8.25,
    mapId: 'map-main',
  });
  expect(result.requestedCostFeet).toBeCloseTo(15, 7);
  expect(result.endpoint.x).toBeCloseTo(7.875, 7);
  expect(result.costFeet).toBeCloseTo(8.25, 7);
});

test('a cheaper clear route around difficult ground is considered before stopping short', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 15,
    getTerrainHeightFeet: () => 0,
    difficultTerrain: [{ gridX: 1, gridY: 0 }],
  });
  const goal = { x: 12.5, y: 0, z: 2.5 };
  const result = planPhysicalSurfaceMovement({
    geometry,
    start: { x: 2.5, y: 0, z: 2.5 },
    goal,
    allowanceFeet: 13,
    mapId: 'map-main',
  });
  expect(result.status).toBe('complete');
  expect(result.endpoint).toEqual(goal);
  expect(result.costFeet).toBeGreaterThan(11);
  expect(result.costFeet).toBeLessThan(13);
  expect(result.segments.some(({ to }) => to.z >= 5)).toBe(true);
});

test('grid-measured surface navigation retains its rounding while charging marked ground', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 5,
    getTerrainHeightFeet: () => 0,
    difficultTerrain: [{ gridX: 1, gridY: 0 }],
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 30,
  });
  expect(getSurfaceRoute(range, 2, 0).at(-1).cost).toBe(15);
});

test('checkpoint query forks preserve paint costs without sharing later edits', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 5,
    getTerrainHeightFeet: () => 0,
    difficultTerrain: [{ gridX: 1, gridY: 0 }],
  });
  const fork = geometry.cloneQuery();
  geometry.setDifficultTerrain([]);
  const options = {
    start: { x: 2.5, y: 0, z: 2.5 },
    goal: { x: 12.5, y: 0, z: 2.5 },
    allowanceFeet: 30,
    mapId: 'map-main',
  };
  expect(planPhysicalSurfaceMovement({ ...options, geometry: fork }).costFeet).toBeCloseTo(15, 7);
  expect(planPhysicalSurfaceMovement({ ...options, geometry }).costFeet).toBeCloseTo(10, 7);
});

test('grid movement charges entered terrain, not the normal cell being reached after leaving it', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 5,
    getTerrainHeightFeet: () => 0,
    difficultTerrain: [{ gridX: 0, gridY: 0 }],
  });
  const surface = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 30,
  });
  const legacy = buildMovementRange({
    cols: 4,
    rows: 1,
    startGridX: 0,
    startGridY: 0,
    speed: 30,
    tileWorldSize: 5,
    elevationUnit: 1,
    getHeight: () => 0,
    movementTerrain: geometry.movementTerrain,
  });
  expect(getSurfaceRoute(surface, 1, 0).at(-1).cost).toBe(5);
  expect(getMovementRoute(legacy, 1, 0).at(-1).cost).toBe(5);
});

test('paint retains legacy wall routes and does not add a vertical climbing penalty', () => {
  const options = {
    cols: 4,
    rows: 1,
    startGridX: 0,
    startGridY: 0,
    speed: 40,
    tileWorldSize: 5,
    elevationUnit: 1,
    getHeight: (x) => (x >= 2 ? 4 : 0),
  };
  const baseline = buildMovementRange(options);
  const rough = buildMovementRange({
    ...options,
    movementTerrain: context({ cells: [{ gridX: 1, gridY: 0 }] }),
  });
  expect(rough.walls.get('1,0>2,0').bands.length).toBeGreaterThan(0);
  expect(getMovementRoute(rough, 3, 0).at(-1).cost).toBe(
    getMovementRoute(baseline, 3, 0).at(-1).cost + 5
  );
});
test('a terrain-producing spell retains an effect-owned cost tag, map and normal duration', () => {
  const profile = validateTargetingProfile({
    version: 1,
    kind: 'area',
    rangeFeet: 60,
    shape: 'square',
    sizeFeet: 10,
    lingerTurns: 10,
    difficultTerrain: true,
  });
  const area = {
    shape: 'square',
    origin: { x: 7.5, y: 0, z: 2.5 },
    direction: { x: 1, y: 0, z: 0 },
    size: 10,
    width: 5,
    height: 5,
  };
  const effect = actionTargetingEffect(
    { turn: 1, getLocationId: () => 'site' },
    { id: 'caster', characterSheetId: 'character', mapId: 'map-main' },
    {
      kind: 'spell',
      label: 'Grease',
      spellId: 'owned-grease',
      spellEntryId: 'spell:grease',
      targeting: profile,
    },
    { manual: false, area },
    'grease-effect'
  );
  expect(effect.difficultTerrain).toBe(true);
  expect(effect.mapId).toBe('map-main');
  expect(effect.remainingTurns).toBe(10);
  expect(validateTargetingEffect(effect)).toEqual(effect);
  expect(() => validateTargetingEffect({ ...effect, difficultTerrain: 'yes' })).toThrow(
    /spell area/i
  );
});

test('ordinary visual areas and speed-only reminders do not become difficult terrain', () => {
  const profile = validateTargetingProfile({
    version: 1,
    kind: 'area',
    rangeFeet: 60,
    shape: 'sphere',
    sizeFeet: 10,
    lingerTurns: 10,
  });
  const area = {
    shape: 'sphere',
    origin: { x: 7.5, y: 0, z: 2.5 },
    direction: { x: 1, y: 0, z: 0 },
    size: 10,
    width: 5,
    height: 5,
  };
  const effect = actionTargetingEffect(
    { turn: 1 },
    { id: 'caster', characterSheetId: 'character' },
    {
      kind: 'spell',
      label: 'Fog Cloud',
      spellId: 'owned-fog',
      spellEntryId: 'spell:fog-cloud',
      targeting: profile,
    },
    { manual: false, area },
    'fog-effect'
  );
  expect(effect.difficultTerrain).toBeUndefined();
  expect(() =>
    validateTargetingProfile({
      version: 1,
      kind: 'tokens',
      rangeFeet: 60,
      difficultTerrain: true,
    })
  ).toThrow(/targeting/i);
});

function terrainGameManager() {
  return {
    cols: 4,
    rows: 1,
    campaignMapId: 'map-main',
    spatial: { tileWorldSize: 1, elevationUnit: 0.25 },
    terrainEngine: new TerrainEngine(4, 1),
    placedTokens: [],
    characterServices: { combat: { effects: [] } },
  };
}

const localSpell = () => ({
  id: 'terrain-spell',
  difficultTerrain: true,
  mapId: 'map-main',
  area: {
    shape: 'square',
    origin: { x: 1.5, y: 0, z: 0.5 },
    direction: { x: 1, y: 0, z: 0 },
    size: 1,
    width: 1,
    height: 1,
  },
});

test('live spell terrain changes the shared navigation query without deleting permanent paint', () => {
  const gm = terrainGameManager();
  gm.terrainEngine.geometry.setDifficultTerrain([{ gridX: 2, gridY: 0 }]);
  const geometry = navigationGeometry(gm);
  const from = { x: 0, y: 0, z: 2.5 },
    to = { x: 15, y: 0, z: 2.5 };
  const before = geometry.movementTerrain;
  expect(before.lineCost(from, to)).toBe(20);
  gm.characterServices.combat.effects = [localSpell()];
  const active = geometry.movementTerrain;
  expect(active).not.toBe(before);
  expect(active.lineCost(from, to)).toBeCloseTo(25, 8);
  expect(geometry.movementTerrain).toBe(active);
  gm.characterServices.combat.effects = [];
  expect(geometry.movementTerrain.lineCost(from, to)).toBe(20);
  expect(gm.terrainEngine.save().difficultTerrain).toEqual([{ gridX: 2, gridY: 0 }]);
});

test('spell terrain respects its targeted map and location in rotated campaign coordinates', () => {
  const gm = terrainGameManager();
  gm.campaignWorld = {
    mapRevision: 0,
    getMapSnapshot: () => ({ terrain: {} }),
    listLocationMaps: () => [{ id: 'map-main' }],
    getObstacles: () => [],
    getLocationId: () => 'site',
    toMapPosition: (_mapId, point) => ({
      x: (point.z - 200) / 5,
      y: (point.y - 30) / 5,
      z: (100 - point.x) / 5,
    }),
  };
  const effect = {
    ...localSpell(),
    locationId: 'site',
    area: {
      ...localSpell().area,
      origin: { x: 97.5, y: 30, z: 207.5 },
      direction: { x: 0, y: 0, z: 1 },
      size: 5,
      width: 5,
      height: 5,
    },
  };
  gm.characterServices.combat.effects = [
    { ...effect, id: 'other-floor', mapId: 'upper' },
    { ...effect, id: 'other-site', locationId: 'elsewhere' },
  ];
  const geometry = navigationGeometry(gm);
  const from = { x: 0, y: 0, z: 2.5 },
    to = { x: 10, y: 0, z: 2.5 };
  expect(geometry.movementTerrain.lineCost(from, to)).toBe(10);
  gm.characterServices.combat.effects = [...gm.characterServices.combat.effects, effect];
  expect(geometry.movementTerrain.lineCost(from, to)).toBe(15);
});

test('public navigation uses authorized compiled terrain even with an empty local effect ledger', () => {
  const gm = terrainGameManager();
  let areas = [
    {
      id: 'public-terrain',
      area: {
        ...localSpell().area,
        origin: { x: 7.5, y: 0, z: 2.5 },
        size: 5,
        width: 5,
        height: 5,
      },
    },
  ];
  gm.publicPlayerPresentation = {};
  gm.campaignWorld = {
    getDifficultTerrainAreas: () => areas,
    getMapSnapshot: () => ({ terrain: {} }),
    listLocationMaps: () => [{ id: 'map-main' }],
    getObstacles: () => [],
  };
  const geometry = navigationGeometry(gm);
  const from = { x: 0, y: 0, z: 2.5 },
    to = { x: 10, y: 0, z: 2.5 };
  const first = geometry.movementTerrain;
  expect(first.lineCost(from, to)).toBe(15);
  areas = JSON.parse(JSON.stringify(areas));
  expect(geometry.movementTerrain).toBe(first);
  areas = [];
  expect(geometry.movementTerrain.lineCost(from, to)).toBe(10);
});

test('worker snapshots carry pure compiled terrain areas, not private spell effect records', () => {
  const gm = terrainGameManager();
  gm.characterServices.combat.effects = [localSpell()];
  const snapshot = physicalAreaSnapshot(gm, { world: { x: 0.5, y: 0, z: 0.5 } });
  expect(snapshot.difficultTerrainAreas).toEqual([
    {
      id: 'terrain-spell',
      area: {
        ...localSpell().area,
        origin: { x: 7.5, y: 0, z: 2.5 },
        size: 5,
        width: 5,
        height: 5,
      },
    },
  ]);
  expect(snapshot).not.toHaveProperty('effects');
});
