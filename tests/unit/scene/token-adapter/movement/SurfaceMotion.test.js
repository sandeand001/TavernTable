import { Group } from 'three';
import { Token3DAdapter } from '../../../../../src/scene/Token3DAdapter.js';
import { TerrainEngine } from '../../../../../src/terrain/TerrainEngine.js';
import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../../../../src/entities/creatures/TokenMovement.js';
import FallingController from '../../../../../src/ui/characters/FallingController.js';
import { getTokenCharacter } from '../../../../../src/ui/characters/characterServices.js';
import { rollDiceExpression } from '../../../../../src/systems/dice/dice.js';
import { navigationGeometry } from '../../../../../src/entities/creatures/movement/surfaceGeometry.js';
import {
  buildSurfaceRange,
  getSurfaceRoute,
  SURFACE_BODY_RADIUS_FEET,
} from '../../../../../src/terrain/SurfaceNavigation.js';
import CampaignWorld from '../../../../../src/campaigns/CampaignWorld.js';
import { sceneState } from '../../../../helpers/sceneState.js';
import { boundsIntersectSolid } from '../../../../../src/terrain/ConvexGeometry.js';
import {
  createWalkingSegment,
  sampleWalkingSegment,
} from '../../../../../src/entities/creatures/movement/walkingPath.js';
import {
  createHearthfoldCityWall,
  hearthfoldNativeWallStairLayout,
} from '../../../../../src/terrain/HearthfoldCityWalls.js';
import { createPhysicalSurfaceReachability } from '../../../../../src/entities/creatures/movement/physicalSurfaceMovement.js';

jest.mock('../../../../../src/systems/dice/dice.js', () => ({
  rollDiceExpression: jest.fn(async ({ expression }) => ({
    expression,
    total: 4,
    text: '1d6 = 4',
  })),
}));

beforeEach(() => rollDiceExpression.mockClear());

function fixture() {
  localStorage.clear();
  const engine = new TerrainEngine(10, 5);
  engine.addVolume({
    id: 'bridge',
    layerId: 'bridge',
    bounds: { min: { x: 25, y: 8, z: 5 }, max: { x: 45, y: 9, z: 15 } },
  });
  for (let i = 0; i < 6; i++)
    engine.addVolume({
      id: `step-${i}`,
      layerId: 'bridge',
      bounds: {
        min: { x: i * 5, y: 0, z: 5 },
        max: { x: (i + 1) * 5, y: (i + 1) * 1.5, z: 10 },
      },
    });
  const token = {
    id: 'token-1',
    type: 'mannequin',
    gridX: 0,
    gridY: 0,
    facingAngle: 0,
    world: { x: 0.5, y: 0, z: 0.5 },
    __threeMesh: new Group(),
  };
  const gm = {
    cols: 10,
    rows: 5,
    terrainEngine: engine,
    placedTokens: [token],
    is3DModeActive: () => true,
    getTerrainHeight: (x, y) => engine.getHeightAt(x, y),
    spatial: {
      tileWorldSize: 1,
      elevationUnit: 0.5,
      gridToWorld: (x, z, height) => ({ x, y: height * 0.5, z }),
      worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
    },
  };
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const id = library.create('Bridge Scout');
  library.edit(id, { speed: 100 });
  linkTokenCharacter(token, library, id);
  const adapter = new Token3DAdapter(gm);
  gm.token3DAdapter = adapter;
  const combat = new CombatSession({
    library,
    isMoving: (entry) => adapter.isMovementInProgress(entry),
  });
  gm.characterServices = { library, combat };
  const action = { getClip: () => ({ duration: 1, tracks: [] }), isScheduled: () => false };
  adapter._tokenAnimationData.set(token, {
    actions: { idle: action, walk: action, run: action },
    profile: { walkSpeed: 2, runSpeed: 4 },
  });
  adapter._setAnimation = jest.fn();
  combat.startTurn(token);
  return { gm, engine, token, adapter, combat };
}

function finish({ token, adapter }, observe = () => {}) {
  for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(token); frame++) {
    adapter._updateForwardMovements(1 / 60);
    adapter._updatePlannedMovements();
    observe(token);
  }
  expect(adapter.isMovementInProgress(token)).toBe(false);
}

test.each(['medium', 'large'])(
  'physical adapter ranges keep a Medium blocker at five feet for a %s mover',
  (creatureSize) => {
    const { gm, token, adapter } = fixture();
    token.creatureSize = creatureSize;
    token.gridX = 1;
    token.world = { x: 1.05, y: 0, z: 0.5 };
    token.__threeMesh.position.set(1.05, 0, 0.5);
    const other = {
      id: 'token-2',
      type: token.type,
      creatureSize: 'medium',
      gridX: 1,
      gridY: 0,
      world: { x: 1.6, y: 0, z: 0.5 },
    };
    gm.placedTokens.push(other);
    gm.playerInput = { movementAllowance: () => 30, movementMetric: () => 'physical' };
    try {
      const range = adapter.getTokenMovementRange(token);
      const field = createPhysicalSurfaceReachability(range, { mapId: 'map-main' });
      expect(field.contains({ x: 5.5, y: 0, z: 3.5 })).toBe(true);
      expect(field.contains({ x: 5.501, y: 0, z: 2.5 })).toBe(false);
      delete gm.playerInput;
      const gridRange = adapter.getTokenMovementRange(token);
      expect(gridRange.distanceMetric).toBe('grid');
      expect(getSurfaceRoute(gridRange, 1, 0, { nearFeet: { x: 5.5, y: 0, z: 3.5 } })).toBeNull();
    } finally {
      adapter.disposeMovementRange();
    }
  }
);

test('navigation reuses unchanged partition cuts but refreshes them after geometry edits', () => {
  const context = fixture();
  const geometry = navigationGeometry(context.gm);
  const cuts = jest.spyOn(context.engine.geometry, 'getPartition');
  const first = geometry.getPartition();
  expect(geometry.getPartition()).toBe(first);
  expect(cuts).toHaveBeenCalledTimes(1);
  context.engine.addVolume({
    id: 'new-partition',
    bounds: { min: { x: 1.23, y: 0, z: 1.23 }, max: { x: 2.34, y: 5, z: 2.34 } },
  });
  const revisedCuts = jest.spyOn(context.engine.geometry, 'getPartition');
  const updated = geometry.getPartition();
  expect(updated.x).toContain(1.23);
  expect(updated).not.toBe(first);
  expect(cuts).toHaveBeenCalledTimes(1);
  expect(revisedCuts).toHaveBeenCalledTimes(1);
  context.adapter.disposeMovementRange();
});

function furnishedInterior(coverBounds, start = { x: 0.5, y: 0, z: 0.5 }) {
  const context = fixture();
  const { gm, engine, token } = context;
  engine.geometry.load({ version: 1, volumes: [] });
  token.world = { ...start };
  token.gridX = Math.floor(start.x);
  token.gridY = Math.floor(start.z);
  token.__threeMesh.position.set(start.x, start.y, start.z);
  const scene = sceneState({ characterId: token.characterSheetId, name: 'Bridge Scout' });
  scene.version = 2;
  scene.grid = {
    cols: 10,
    rows: 5,
    tileWorldSize: 1,
    plannedInterior: true,
    exteriorWalls: true,
    interiorMask: Array.from({ length: 5 }, () => Array(10).fill(true)),
  };
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  scene.terrain.coverBounds = coverBounds;
  scene.creatures[0].gridX = token.gridX;
  scene.creatures[0].gridY = token.gridY;
  scene.creatures[0].pose.world = { ...token.world };
  gm.campaignWorld = CampaignWorld.fromScene(scene, {
    ruleset: '2014',
    library: gm.characterServices.library,
  });
  gm.campaignMapId = 'map-main';
  token.mapId = gm.campaignMapId;
  expect(engine.geometry.hasVolumes).toBe(false);
  return context;
}

function physicalStepEdge() {
  const context = furnishedInterior([], { x: 2.5, y: 0, z: 0.5 });
  context.gm.campaignWorld.setWalkingMetric('physical');
  context.engine.addVolume({
    id: 'adjacent-low-step',
    layerId: 'stairs',
    bounds: { min: { x: 13.1, y: 0, z: 0 }, max: { x: 18, y: 1, z: 5 } },
  });
  const goal = { point: { x: 2.54, y: 0, z: 0.5 }, normal: { x: 0, y: 1, z: 0 } };
  return { ...context, goal };
}

test.each([
  ['tiny', 0.3, true],
  ['tiny', 0.2, false],
  ['small', 0.6, true],
  ['medium', 1.2, true],
  ['large', 1.9, false],
  ['large', 2.1, true],
])('physical walking uses the %s body through a %s-foot gap', (size, gap, allowed) => {
  const context = furnishedInterior([], { x: 1.5, y: 0, z: 1.5 });
  const { gm, engine, token, adapter } = context;
  gm.campaignWorld.setWalkingMetric('physical');
  token.creatureSize = size;
  for (const [minZ, maxZ] of [
    [0, 7.5 - gap / 2],
    [7.5 + gap / 2, 25],
  ])
    engine.addVolume({
      id: `body-gap-${minZ}`,
      bounds: { min: { x: 20, y: 0, z: minZ }, max: { x: 21, y: 20, z: maxZ } },
    });
  try {
    const range = adapter.getTokenMovementRange(token);
    const field = createPhysicalSurfaceReachability(range, { mapId: 'map-main' });
    expect(field.contains({ x: 42.5, y: 0, z: 7.5 })).toBe(allowed);
    if (allowed) {
      const point = { x: 8.5, y: 0, z: 1.5 };
      expect(
        adapter.requestMoveToSurface(token, { point, normal: { x: 0, y: 1, z: 0 } }).goal
      ).toBeDefined();
      finish(context);
      expect(token.world).toEqual(point);
    }
  } finally {
    adapter.disposeMovementRange();
  }
});

test.each([
  ['tiny', 1.2, false],
  ['tiny', 1.3, true],
  ['large', 9.9, false],
  ['large', 10.1, true],
])('physical walking uses the %s height below a %s-foot ceiling', (size, clearance, allowed) => {
  const { gm, engine, token, adapter } = furnishedInterior([], { x: 1.5, y: 0, z: 1.5 });
  gm.campaignWorld.setWalkingMetric('physical');
  token.creatureSize = size;
  engine.addVolume({
    id: 'body-ceiling',
    bounds: { min: { x: 20, y: clearance, z: 0 }, max: { x: 21, y: 25, z: 25 } },
  });
  try {
    const field = createPhysicalSurfaceReachability(adapter.getTokenMovementRange(token), {
      mapId: 'map-main',
    });
    expect(field.contains({ x: 42.5, y: 0, z: 7.5 })).toBe(allowed);
  } finally {
    adapter.disposeMovementRange();
  }
});

test('physical playback keeps the planned supported foot clearance beside a legal step', () => {
  const context = physicalStepEdge();
  const { adapter, token, goal } = context;
  const request = adapter.requestMoveToSurface(token, goal);
  expect(request.goal).toBeDefined();
  expect(request.cost).toBeCloseTo(0.2, 8);
  finish(context);
  expect(token.world.x).toBeCloseTo(goal.point.x, 8);
  expect(token.world.y).toBe(0);
  adapter.disposeMovementRange();
});

test.each(['wall', 'ceiling', 'scenery'])(
  'physical step-edge playback still stops when a real %s appears',
  (kind) => {
    const context = physicalStepEdge();
    const { adapter, token, engine, gm, goal, combat } = context;
    expect(adapter.requestMoveToSurface(token, goal).goal).toBeDefined();
    const bounds = {
      min: { x: 13.02, y: kind === 'ceiling' ? 5.5 : 0, z: 1.5 },
      max: { x: 14, y: kind === 'scenery' ? 0.5 : 8, z: 3.5 },
    };
    if (kind === 'scenery') {
      const scene = gm.campaignWorld.save();
      scene.maps.find(({ id }) => id === token.mapId).terrain.coverBounds = [
        {
          min: { x: bounds.min.x / 5, y: bounds.min.y / 5, z: bounds.min.z / 5 },
          max: { x: bounds.max.x / 5, y: bounds.max.y / 5, z: bounds.max.z / 5 },
        },
      ];
      gm.campaignWorld.acceptCheckpoint(scene);
    } else engine.addVolume({ id: 'dynamic-step-edge-blocker', bounds });
    finish(context);
    expect(token.world.x).toBeLessThan(goal.point.x);
    expect(combat.moves.size).toBe(0);
    adapter.disposeMovementRange();
  }
);

test.each([false, true])(
  'physical walking keeps its allowance even with no range guide (combat=%s)',
  (active) => {
    const context = furnishedInterior([]);
    const { adapter, token, combat, gm } = context;
    gm.campaignWorld.setWalkingMetric('physical');
    gm.characterServices.library.edit(token.characterSheetId, { speed: 30 });
    if (!active) combat.endCombat();
    adapter._movementRange = null;
    try {
      const result = adapter.requestMoveToSurface(token, {
        point: { x: 8.5, y: 0, z: 0.5 },
        normal: { x: 0, y: 1, z: 0 },
      });
      expect(result).toBeTruthy();
      expect(result.cost).toBeLessThanOrEqual(30);
      expect(result.cost).toBeGreaterThan(29.999);
      finish(context);
      expect(token.world.x).toBeCloseTo(6.5, 6);
      expect(token.world.z).toBeCloseTo(0.5, 6);
      if (active) {
        expect(combat.status(token).movement.spent).toBeCloseTo(30, 6);
        expect(
          adapter.requestMoveToSurface(token, {
            point: { x: 8.5, y: 0, z: 0.5 },
            normal: { x: 0, y: 1, z: 0 },
          })
        ).toBeNull();
      } else expect(combat.freeMovementAllowance(token)).toBe(30);
    } finally {
      adapter.disposeMovementRange();
    }
  }
);

test.each(['endTurn', 'endCombat'])(
  'an exhausted physical movement residue cannot lock %s',
  (ending) => {
    const context = furnishedInterior([], {
      x: 3.577779495304547,
      y: 0,
      z: 4.365715889244398,
    });
    const { adapter, token, gm, combat } = context;
    gm.campaignWorld.setWalkingMetric('physical');
    gm.characterServices.library.edit(token.characterSheetId, { speed: 30 });
    const spent = 30 - 5.315321516263793e-10;
    const previous = combat.beginMovement(token, spent);
    combat.finishMovement(previous, spent);
    const origin = { ...token.world };
    try {
      expect(
        adapter.requestMoveToSurface(token, {
          point: { x: 7.5, y: 0, z: 3.5 },
          normal: { x: 0, y: 1, z: 0 },
        })
      ).toBeNull();
      expect(adapter.isMovementInProgress(token)).toBe(false);
      expect(combat.moves.size).toBe(0);
      expect(token.world).toEqual(origin);
      expect(() => combat[ending]()).not.toThrow();
      expect(combat.activeToken).toBeNull();
    } finally {
      adapter.disposeMovementRange();
      combat.dispose();
    }
  }
);

test('a genuine small fractional allowance still moves and releases the active turn', () => {
  const context = furnishedInterior([]);
  const { adapter, token, gm, combat } = context;
  gm.campaignWorld.setWalkingMetric('physical');
  gm.characterServices.library.edit(token.characterSheetId, { speed: 30 });
  const spent = 30 - 0.0001;
  const previous = combat.beginMovement(token, spent);
  combat.finishMovement(previous, spent);
  const origin = { ...token.world };
  try {
    const move = adapter.requestMoveToSurface(token, {
      point: { x: 7.5, y: 0, z: 0.5 },
      normal: { x: 0, y: 1, z: 0 },
    });
    expect(move.cost).toBeGreaterThan(0.00009);
    expect(move.cost).toBeLessThanOrEqual(0.0001);
    finish(context);
    expect(token.world.x).toBeGreaterThan(origin.x);
    expect(combat.moves.size).toBe(0);
    expect(() => combat.endTurn()).not.toThrow();
  } finally {
    adapter.disposeMovementRange();
    combat.dispose();
  }
});

test('physical walking spends fractional feet and retains its approved playback path', () => {
  const context = furnishedInterior([]);
  const { adapter, token, gm, combat } = context;
  gm.campaignWorld.setWalkingMetric('physical');
  gm.characterServices.library.edit(token.characterSheetId, { speed: 30 });
  try {
    const result = adapter.requestMoveToSurface(token, {
      point: { x: 1.525, y: 0, z: 0.5 },
      normal: { x: 0, y: 1, z: 0 },
    });
    expect(result.cost).toBeCloseTo(5.125, 8);
    expect(adapter._movementRoutes.get(token).points[0].physicalSegment).toBeDefined();
    finish(context);
    expect(token.world.x).toBeCloseTo(1.525, 8);
    expect(combat.status(token).movement.spent).toBeCloseTo(5.125, 8);
  } finally {
    adapter.disposeMovementRange();
  }
});

test.each([false, true])('physical redirects retain one allowance (combat=%s)', (active) => {
  const context = furnishedInterior([]);
  const { adapter, token, combat, gm } = context;
  gm.campaignWorld.setWalkingMetric('physical');
  gm.characterServices.library.edit(token.characterSheetId, { speed: 30 });
  if (!active) combat.endCombat();
  try {
    adapter.requestMoveToSurface(token, {
      point: { x: 8.5, y: 0, z: 0.5 },
      normal: { x: 0, y: 1, z: 0 },
    });
    expect(
      adapter.requestMoveToSurface(token, {
        point: { x: 8.5, y: 0, z: 4.5 },
        normal: { x: 0, y: 1, z: 0 },
      })
    ).toMatchObject({ queued: true });
    let previous = { ...token.world };
    let travelled = 0;
    finish(context, () => {
      travelled +=
        Math.hypot(
          token.world.x - previous.x,
          token.world.y - previous.y,
          token.world.z - previous.z
        ) * 5;
      previous = { ...token.world };
    });
    expect(travelled).toBeLessThanOrEqual(30.001);
    expect(travelled).toBeGreaterThan(29.9);
    if (active) expect(combat.status(token).movement.spent).toBeCloseTo(30, 4);
  } finally {
    adapter.disposeMovementRange();
  }
});

test('a resting creature can leave its own chair without ignoring another furniture collider', () => {
  const own = { min: { x: 1.1, y: 0, z: 1.1 }, max: { x: 1.3, y: 0.6, z: 1.3 } };
  const other = { min: { x: 2.4, y: 0, z: 2.4 }, max: { x: 2.6, y: 0.6, z: 2.6 } };
  const context = furnishedInterior([own, other], { x: 1.2, y: 0, z: 1.2 });
  context.gm.placeableMeshPool = {
    furnitureTargets: () => [
      { kind: 'sit', floor: { x: 1.2, y: 0, z: 1.2 }, heading: 0, bounds: own },
    ],
  };
  try {
    const range = context.adapter.getTokenMovementRange(context.token);
    expect(
      getSurfaceRoute(range, 1, 2, {
        heightFeet: 0,
        nearFeet: { x: 7.5, y: 0, z: 12.5 },
      })
    ).not.toBeNull();
    expect(
      getSurfaceRoute(range, 2, 2, {
        heightFeet: 0,
        nearFeet: { x: 12.6, y: 0, z: 12.5 },
      })
    ).toBeNull();
  } finally {
    context.adapter.disposeMovementRange();
  }
});

test('furniture clearance guides avoid a wide grid detour around a table', () => {
  const context = furnishedInterior(
    [{ min: { x: 2, y: 0, z: 2 }, max: { x: 4, y: 0.6, z: 2.6 } }],
    { x: 1.5, y: 0, z: 2.5 }
  );
  try {
    const range = context.adapter.getTokenMovementRange(context.token);
    const route = getSurfaceRoute(range, 4, 2, {
      heightFeet: 0,
      nearFeet: { x: 22.5, y: 0, z: 12.5 },
    });
    expect(route).not.toBeNull();
    let previous = { x: 7.5, z: 12.5 };
    let length = 0;
    for (const point of route) {
      const next = {
        x: point.xFeet ?? (point.gridX + 0.5) * 5,
        z: point.zFeet ?? (point.gridY + 0.5) * 5,
      };
      length += Math.hypot(next.x - previous.x, next.z - previous.z);
      expect(next.z).toBeLessThan(13.6);
      previous = next;
    }
    expect(length).toBeLessThan(16);
    expect(route.at(-1).cost).toBeCloseTo(15);
  } finally {
    context.adapter.disposeMovementRange();
  }
});

test('an unobstructed floor route has no artificial grid bends and keeps safe-step checkpoints', () => {
  const context = furnishedInterior([]);
  try {
    const range = context.adapter.getTokenMovementRange(context.token);
    const route = getSurfaceRoute(range, 4, 2);
    let previous = { x: 2.5, z: 2.5 };
    for (const point of route) {
      const next = {
        x: point.xFeet ?? (point.gridX + 0.5) * 5,
        z: point.zFeet ?? (point.gridY + 0.5) * 5,
      };
      expect(next.z - 2.5).toBeCloseTo((next.x - 2.5) / 2);
      expect(
        Math.max(Math.abs(next.x - previous.x), Math.abs(next.z - previous.z))
      ).toBeLessThanOrEqual(5 + 1e-7);
      previous = next;
    }
    expect(route.at(-1).cost).toBe(20);
  } finally {
    context.adapter.disposeMovementRange();
  }
});

test('a short redirected journey is rounded once rather than once per destination click', () => {
  const context = furnishedInterior([]);
  const { adapter, token, combat } = context;
  try {
    expect(
      adapter.requestMoveToSurface(token, {
        point: { x: 0.9, y: 0, z: 0.5 },
        normal: { x: 0, y: 1, z: 0 },
      })
    ).toBeTruthy();
    expect(
      adapter.requestMoveToSurface(token, {
        point: { x: 1.1, y: 0, z: 0.5 },
        normal: { x: 0, y: 1, z: 0 },
      })
    ).toMatchObject({ queued: true });
    finish(context);
    expect(token.world).toEqual({ x: 1.1, y: 0, z: 0.5 });
    expect(combat.status(token).movement.spent).toBe(5);
  } finally {
    adapter.disposeMovementRange();
  }
});

test.each(['walk', 'run'])(
  '%s rounds furniture turns without clipping the table or changing movement costs',
  (mode) => {
    const context = furnishedInterior(
      [{ min: { x: 2, y: 0, z: 3 }, max: { x: 4, y: 1.2, z: 5 } }],
      { x: 1.5, y: 0, z: 4.5 }
    );
    const { token, adapter, combat } = context;
    token.movementSettings = { ...token.movementSettings, mode };
    try {
      const request = adapter.requestMoveToGrid(token, 4, 4);
      expect(request?.cost).toBeGreaterThan(0);
      const geometry = adapter._movementRoutes.get(token).range.geometry;
      const positions = [{ ...token.world }];
      finish(context, (actor) => positions.push({ ...actor.world }));
      expect(token.world).toEqual({ x: 4.5, y: 0, z: 4.5 });
      expect(combat.status(token).movement.spent).toBe(request.cost);
      const headings = [];
      for (let index = 1; index < positions.length; index++) {
        const start = positions[index - 1];
        const end = positions[index];
        expect(
          geometry.isSpaceClear({
            min: {
              x: end.x * 5 - SURFACE_BODY_RADIUS_FEET,
              y: 1e-6,
              z: end.z * 5 - SURFACE_BODY_RADIUS_FEET,
            },
            max: {
              x: end.x * 5 + SURFACE_BODY_RADIUS_FEET,
              y: 5 - 1e-6,
              z: end.z * 5 + SURFACE_BODY_RADIUS_FEET,
            },
          })
        ).toBe(true);
        if (Math.hypot(end.x - start.x, end.z - start.z) > 1e-6)
          headings.push(Math.atan2(end.z - start.z, end.x - start.x));
      }
      const turns = headings.slice(1).map((heading, index) => {
        const difference = heading - headings[index];
        return Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference)));
      });
      expect(Math.max(...turns)).toBeLessThan(Math.PI / 12);
    } finally {
      adapter.disposeMovementRange();
    }
  }
);

test('a clearance-limited diagonal turn keeps sprite facing smooth', () => {
  const context = furnishedInterior(
    [{ min: { x: 6.85, y: 0, z: 1.4 }, max: { x: 7.4, y: 1, z: 2.2 } }],
    { x: 6.5, y: 0, z: 1.5 }
  );
  try {
    const geometry = navigationGeometry(context.gm);
    const segment = createWalkingSegment(
      context.token.world,
      { x: 7.5, y: 0, z: 0.5 },
      {
        geometry,
        feetPerWorld: 5,
        speed: 4,
        incomingDirection: { x: 1, z: 0 },
      }
    );
    let previous = sampleWalkingSegment(segment, 0);
    let maximumTurn = 0;
    for (let frame = 1; frame <= Math.ceil(segment.duration * 60); frame++) {
      const sample = sampleWalkingSegment(segment, frame / 60);
      const difference = sample.facingAngle - previous.facingAngle;
      maximumTurn = Math.max(
        maximumTurn,
        Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference)))
      );
      expect(
        geometry.isSpaceClear({
          min: {
            x: sample.world.x * 5 - SURFACE_BODY_RADIUS_FEET,
            y: 1e-6,
            z: sample.world.z * 5 - SURFACE_BODY_RADIUS_FEET,
          },
          max: {
            x: sample.world.x * 5 + SURFACE_BODY_RADIUS_FEET,
            y: 5 - 1e-6,
            z: sample.world.z * 5 + SURFACE_BODY_RADIUS_FEET,
          },
        })
      ).toBe(true);
      previous = sample;
    }
    expect(maximumTurn).toBeLessThan(Math.PI / 12);
    expect(previous.world).toEqual({ x: 7.5, y: 0, z: 0.5 });
  } finally {
    context.adapter.disposeMovementRange();
  }
});

test('nearly coincident supported clearance anchors still reach their exact destination', () => {
  const context = furnishedInterior([]);
  const target = { x: 0.5000001, y: 0, z: 0.5 };
  try {
    const segment = createWalkingSegment(context.token.world, target, {
      geometry: navigationGeometry(context.gm),
      feetPerWorld: 5,
      speed: 4,
      incomingDirection: { x: 0, z: -1 },
    });
    expect(sampleWalkingSegment(segment, segment.duration).world).toEqual(target);
  } finally {
    context.adapter.disposeMovementRange();
  }
});

test('a turn too tight for a curve pivots before walking without clipping adjacent furniture', () => {
  const start = { x: 1.5, y: 0, z: 1.5 };
  const target = { x: 3.5, y: 0, z: 1.5 };
  const context = furnishedInterior(
    [{ min: { x: 0.5, y: 0, z: 0.5 }, max: { x: 4.5, y: 1, z: 1.4 } }],
    start
  );
  try {
    const geometry = navigationGeometry(context.gm);
    const segment = createWalkingSegment(start, target, {
      geometry,
      feetPerWorld: 5,
      speed: 2,
      incomingDirection: { x: 0, z: -1 },
    });
    let previous = sampleWalkingSegment(segment, 0);
    let pivoted = false;
    let maximumTurn = 0;
    for (let frame = 1; frame <= Math.ceil(segment.duration * 60); frame++) {
      const sample = sampleWalkingSegment(segment, frame / 60);
      const distance = Math.hypot(
        sample.world.x - previous.world.x,
        sample.world.z - previous.world.z
      );
      const difference = sample.facingAngle - previous.facingAngle;
      const turn = Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference)));
      maximumTurn = Math.max(maximumTurn, turn);
      if (distance < 1e-6 && turn > 1e-6) pivoted = true;
      if (distance > 1e-6) expect(Math.abs(sample.facingAngle)).toBeLessThan(1e-5);
      expect(sample.world.z).toBeCloseTo(start.z);
      expect(
        geometry.isSweptSpaceClear(
          { x: previous.world.x * 5, y: 0, z: previous.world.z * 5 },
          { x: sample.world.x * 5, y: 0, z: sample.world.z * 5 },
          SURFACE_BODY_RADIUS_FEET,
          0,
          5
        )
      ).toBe(true);
      previous = sample;
    }
    expect(pivoted).toBe(true);
    expect(maximumTurn).toBeLessThan(Math.PI / 12);
    expect(previous.world).toEqual(target);
  } finally {
    context.adapter.disposeMovementRange();
  }
});

test('click-to-walk in a flat furnished interior uses collision-aware movement even without terrain volumes', () => {
  const cover = { min: { x: 1.1, y: 0, z: 0.1 }, max: { x: 1.9, y: 0.6, z: 0.9 } };
  const context = furnishedInterior([cover]);
  const { token, adapter } = context;
  let crossedFurniture = false;
  try {
    expect(adapter.requestMoveToGrid(token, 3, 0)).toBeTruthy();
    finish(context, (actor) => {
      const body = {
        min: { x: actor.world.x - 0.1, y: actor.world.y + 1e-6, z: actor.world.z - 0.1 },
        max: { x: actor.world.x + 0.1, y: actor.world.y + 1, z: actor.world.z + 0.1 },
      };
      if (boundsIntersectSolid(body, cover)) crossedFurniture = true;
    });
    expect(crossedFurniture).toBe(false);
    expect(token.world).toEqual({ x: 3.5, y: 0, z: 0.5 });
  } finally {
    adapter.disposeMovementRange();
  }
});

test.each([
  [1.2, true],
  [1, true],
  [0.99, false],
])(
  'a %s-foot furniture gap uses physical clearance rather than blocking its whole grid square',
  (gap, passable) => {
    const covers = [
      { min: { x: 0, y: 0, z: 1 }, max: { x: 2, y: 0.6, z: 4 } },
      { min: { x: (10 + gap) / 5, y: 0, z: 1 }, max: { x: 10, y: 0.6, z: 4 } },
    ];
    const x = (10 + gap / 2) / 5;
    const context = furnishedInterior(covers, { x, y: 0, z: 0.5 });
    const { token, adapter } = context;
    try {
      const range = adapter.getTokenMovementRange(token);
      const goal = { x: x * 5, y: 0, z: 12.5 };
      const route = getSurfaceRoute(range, Math.floor(x), 2, { heightFeet: 0, nearFeet: goal });
      if (!passable) {
        expect(route).toBeNull();
        return;
      }
      expect(route).not.toBeNull();
      expect(
        adapter.requestMoveToSurface(token, {
          kind: 'floor',
          point: { x, y: 0, z: 2.5 },
          normal: { x: 0, y: 1, z: 0 },
        })
      ).toBeTruthy();
      let overlap = false;
      finish(context, (actor) => {
        const body = {
          min: { x: actor.world.x - 0.1, y: 1e-6, z: actor.world.z - 0.1 },
          max: { x: actor.world.x + 0.1, y: 1, z: actor.world.z + 0.1 },
        };
        if (covers.some((cover) => boundsIntersectSolid(body, cover))) overlap = true;
      });
      expect(overlap).toBe(false);
      expect(token.world.x).toBeCloseTo(x, 6);
      expect(token.world.z).toBeCloseTo(2.5, 6);
    } finally {
      adapter.disposeMovementRange();
    }
  }
);

test.each([false, true])(
  'surface routes avoid local furniture rather than walking through it on a connected map %s',
  (connected) => {
    const engine = new TerrainEngine(5, 3);
    const coverBounds = [
      {
        min: { x: 2.1, y: 0, z: 1.1 },
        max: { x: 2.9, y: 0.6, z: 1.9 },
      },
    ];
    const map = {
      id: 'floor',
      grid: { cols: 5, rows: 3, tileWorldSize: 1 },
      terrain: { coverBounds },
    };
    const gm = {
      terrainEngine: engine,
      campaignMapId: map.id,
      spatial: { tileWorldSize: 1 },
      ...(connected
        ? {
            campaignWorld: {
              mapRevision: 0,
              getMapSnapshot: () => map,
              listLocationMaps: () => [{ id: map.id }],
              getObstacles: ({ mapId }) => {
                if (mapId !== map.id)
                  throw new Error('Movement must query the authorized active area');
                return [];
              },
              getMapGeometry: () => engine.geometry,
              toCampaignPosition: (_id, point) => ({
                x: point.x * 5,
                y: point.y * 5,
                z: point.z * 5,
              }),
              toCampaignBounds: (_id, bounds) => bounds,
            },
          }
        : { placeableMeshPool: { _revision: 0, targetingCoverBounds: () => coverBounds } }),
    };
    const geometry = navigationGeometry(gm);
    const range = buildSurfaceRange({
      geometry,
      start: { gridX: 0, gridY: 1, heightFeet: 0 },
      speedFeet: 40,
    });
    expect(
      getSurfaceRoute(range, 2, 1, {
        heightFeet: 0,
        nearFeet: { x: 12.5, y: 0, z: 7.5 },
      })
    ).toBeNull();
    const route = getSurfaceRoute(range, 4, 1, { heightFeet: 0 });
    expect(route).not.toBeNull();
    expect(
      route.some((cell) => Math.abs((cell.zFeet ?? (cell.gridY + 0.5) * 5) - 7.5) > 1e-7)
    ).toBe(true);
    let previous = { x: 2.5, y: 0, z: 7.5 };
    for (const cell of route) {
      const next = {
        x: cell.xFeet ?? (cell.gridX + 0.5) * 5,
        y: cell.heightFeet,
        z: cell.zFeet ?? (cell.gridY + 0.5) * 5,
      };
      expect(geometry.isSweptSpaceClear(previous, next, SURFACE_BODY_RADIUS_FEET, 0, 5)).toBe(true);
      previous = next;
    }
    expect(
      geometry.isSweptSpaceClear({ x: 2.5, y: 0, z: 7.5 }, { x: 22.5, y: 0, z: 7.5 }, 0.5, 0, 5)
    ).toBe(false);
    expect(
      geometry.isSpaceClear({
        min: { x: 11, y: 5, z: 6 },
        max: { x: 14, y: 10, z: 9 },
      })
    ).toBe(true);
    coverBounds.length = 0;
    if (connected) gm.campaignWorld.mapRevision++;
    else gm.placeableMeshPool._revision++;
    expect(
      geometry.isSpaceClear({
        min: { x: 11, y: 0.001, z: 6 },
        max: { x: 14, y: 5, z: 9 },
      })
    ).toBe(true);
  }
);

test('a live creature walks the approved stair route, spends its cost and saves upper-floor support', () => {
  const context = fixture();
  const { token, adapter, combat } = context;
  try {
    const request = adapter.requestMoveToSurface(token, {
      kind: 'floor',
      point: { x: 6.5, y: 1.8, z: 2.5 },
      normal: { x: 0, y: 1, z: 0 },
      surfaceId: 'bridge',
    });

    expect(request?.cost).toBeGreaterThan(0);
    finish(context);
    expect(token.world).toEqual({ x: 6.5, y: 1.8, z: 2.5 });
    expect(token.flightActive).not.toBe(true);
    expect(combat.status(token).movement.spent).toBe(request.cost);
    expect(adapter.getStablePlacement(token).pose).toMatchObject({
      kind: 'ground',
      surfaceId: 'bridge',
      world: { y: 1.8 },
    });
  } finally {
    adapter.disposeMovementRange();
  }
});

test('a live normal-sized creature animates up the native outdoor flight for its physical movement cost', () => {
  const context = fixture(),
    { gm, token, adapter, combat } = context;
  const engine = new TerrainEngine(80, 80);
  engine.placeStructure(
    createHearthfoldCityWall({ id: 'native-access', xFeet: 100, zFeet: 100, wallStairs: true })
  );
  gm.terrainEngine = engine;
  gm.cols = gm.rows = 80;
  gm.getTerrainHeight = (x, z) => engine.getHeightAt(x, z);
  const spec = engine.geometry.getStructures()[0],
    stair = hearthfoldNativeWallStairLayout(spec);
  const path = [stair.entry, ...stair.path];
  const distance = path
    .slice(1)
    .reduce(
      (sum, point, index) =>
        sum + Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(point[axis] - path[index][axis]))),
      0
    );
  const budget = Math.ceil(distance / 5 - 1e-6) * 5;
  const world = (point) => ({
    x: (spec.xFeet + point.x) / 5,
    y: point.y / 5,
    z: (spec.zFeet + point.z) / 5,
  });
  token.world = world(stair.entry);
  token.gridX = Math.floor(token.world.x);
  token.gridY = Math.floor(token.world.z);
  token.__threeMesh.position.set(token.world.x, token.world.y, token.world.z);
  const target = world(stair.exit);
  const support = engine.geometry.findSupport(target.x * 5, target.z * 5, {
    belowFeet: target.y * 5 + 1e-5,
    clearanceFeet: 5,
  });
  try {
    const request = adapter.requestMoveToSurface(token, {
      kind: 'floor',
      point: target,
      normal: { x: 0, y: 1, z: 0 },
      surfaceId: support.id,
    });
    expect(request).toBeTruthy();
    expect(request.cost).toBeLessThanOrEqual(budget);
    finish(context);
    expect(token.world.x).toBeCloseTo(target.x);
    expect(token.world.y).toBeCloseTo(target.y);
    expect(token.world.z).toBeCloseTo(target.z);
    expect(combat.status(token).movement.spent).toBe(request.cost);
    expect(adapter.getStablePlacement(token).pose).toMatchObject({
      kind: 'ground',
      surfaceId: support.id,
    });
  } finally {
    adapter.disposeMovementRange();
  }
});

test('a stair route accepts a new destination and changes course on the next supported step', () => {
  const context = fixture();
  const { token, adapter, combat } = context;
  try {
    expect(
      adapter.requestMoveToSurface(token, {
        point: { x: 6.5, y: 1.8, z: 2.5 },
        normal: { x: 0, y: 1, z: 0 },
        surfaceId: 'bridge',
      })
    ).toBeTruthy();
    for (let frame = 0; frame < 1200 && token.world.z <= 0.6; frame++) {
      adapter._updateForwardMovements(1 / 60);
      adapter._updatePlannedMovements();
    }
    expect(token.world.z).toBeGreaterThan(0.6);
    expect(adapter.requestMoveToGrid(token, 0, 3)).toBeTruthy();
    finish(context);
    expect(token.world).toEqual({ x: 0.5, y: 0, z: 3.5 });
    expect(combat.status(token).movement.spent).toBe(15);
    expect(combat.moves.size).toBe(0);
  } finally {
    adapter.disposeMovementRange();
  }
});

test('Drop lands on the next floor, charges no movement and applies damage for only that drop', async () => {
  const context = fixture();
  const { gm, token, adapter, combat } = context;
  const library = gm.characterServices.library;
  library.edit(token.characterSheetId, {
    hp: { max: 40, current: 40 },
    fallTraits: { flySpeed: 60 },
  });
  gm.characterServices.falling = new FallingController({
    gameManager: gm,
    library,
    combat,
    getCharacter: (entry) => getTokenCharacter(gm, entry, gm.characterServices),
    onChanged: jest.fn(),
  });
  const data = adapter._tokenAnimationData.get(token);
  for (const key of ['hover', 'fly', 'fall', 'fallLoop', 'proneLanding', 'prone']) {
    data.actions[key] = {
      time: 0,
      paused: false,
      isScheduled: () => false,
      getClip: () => ({ duration: 0.8, tracks: [] }),
    };
  }
  data.clips = Object.fromEntries(Object.keys(data.actions).map((key) => [key, 0.8]));
  data.landingContactTimes = { fall: 0.15, proneLanding: 0 };
  data.current = 'hover';
  token.gridX = 6;
  token.gridY = 2;
  token.world = { x: 6.5, y: 4, z: 2.5 };
  token.flightActive = true;
  try {
    adapter.recordStablePlacement(token);
    await adapter.applyFlightCommand(token, 'drop');
    for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(token); frame++) {
      adapter._updateForwardMovements(1 / 60);
      adapter._updatePlannedMovements();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(token)).toBe(false);
    expect(token.world.y).toBeCloseTo(1.8);
    expect(rollDiceExpression).toHaveBeenLastCalledWith(
      expect.objectContaining({ expression: '1d6' })
    );
    expect(library.get(token.characterSheetId).hp.current).toBe(36);
    expect(library.get(token.characterSheetId).conditions).toContain('prone');
    expect(combat.status(token).movement.spent).toBe(0);
    expect(adapter.getStablePlacement(token).pose.surfaceId).toBe('bridge');
  } finally {
    adapter.disposeMovementRange();
  }
});

test.each([false, true])(
  'walking off an upper platform resolves falling before any redirect (%s)',
  async (redirect) => {
    const context = fixture();
    const { gm, engine, token, adapter, combat } = context;
    const library = gm.characterServices.library;
    library.edit(token.characterSheetId, { hp: { max: 40, current: 40 } });
    engine.addVolume({
      id: 'high-platform',
      layerId: 'upper',
      bounds: { min: { x: 40, y: 19, z: 10 }, max: { x: 45, y: 20, z: 15 } },
    });
    gm.characterServices.falling = new FallingController({
      gameManager: gm,
      library,
      combat,
      getCharacter: (entry) => getTokenCharacter(gm, entry, gm.characterServices),
      onChanged: jest.fn(),
    });
    const data = adapter._tokenAnimationData.get(token);
    for (const key of ['fall', 'fallLoop', 'proneLanding', 'prone', 'crawl', 'crawlBackward']) {
      data.actions[key] = {
        time: 0,
        paused: false,
        isScheduled: () => false,
        getClip: () => ({ duration: 0.8, tracks: [] }),
      };
    }
    data.clips = Object.fromEntries(Object.keys(data.actions).map((key) => [key, 0.8]));
    data.landingContactTimes = { fall: 0.15, proneLanding: 0 };
    data.current = 'idle';
    token.gridX = 8;
    token.gridY = 2;
    token.world = { x: 8.5, y: 4, z: 2.5 };
    try {
      const request = adapter.requestMoveToGrid(token, 9, 2);
      expect(request?.cost).toBe(5);
      if (redirect) {
        for (
          let frame = 0;
          frame < 1800 && adapter._movementStates.get(token)?.phase !== 'fall';
          frame++
        ) {
          adapter._updateForwardMovements(1 / 60);
          adapter._updatePlannedMovements();
          await Promise.resolve();
        }
        expect(adapter._movementStates.get(token)?.phase).toBe('fall');
        expect(adapter.requestMoveToGrid(token, 9, 4)).toMatchObject({ queued: true });
        expect(token.world.y).toBeGreaterThan(0);
      }
      for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(token); frame++) {
        adapter._updateForwardMovements(1 / 60);
        adapter._updatePlannedMovements();
        await Promise.resolve();
      }
      expect(adapter.isMovementInProgress(token)).toBe(false);
      expect(rollDiceExpression).toHaveBeenLastCalledWith(
        expect.objectContaining({ expression: '2d6' })
      );
      expect(library.get(token.characterSheetId).hp.current).toBe(36);
      expect(library.get(token.characterSheetId).conditions).toContain('prone');
      expect({
        spent: combat.status(token).movement.spent,
        world: token.world,
        redirectPending: adapter._landingMovementRedirects?.has(token) ?? false,
      }).toEqual({
        spent: redirect ? 25 : 5,
        world: { x: 9.5, y: 0, z: redirect ? 4.5 : 2.5 },
        redirectPending: false,
      });
    } finally {
      adapter.disposeMovementRange();
    }
  }
);

test('an explicit wall step-off retains its approved landing through root motion and releases movement', async () => {
  const { gm, engine, token, adapter, combat } = fixture();
  const library = gm.characterServices.library;
  library.edit(token.characterSheetId, {
    hp: { max: 40, current: 40 },
    fallTraits: { featherFall: true },
  });
  engine.addVolume({
    id: 'high-platform',
    layerId: 'upper',
    bounds: { min: { x: 40, y: 19, z: 10 }, max: { x: 45, y: 20, z: 15 } },
  });
  const scene = sceneState();
  scene.version = 2;
  scene.creatures = [];
  scene.grid = { cols: 10, rows: 5, tileWorldSize: 1 };
  scene.terrain = { ...scene.terrain, ...engine.save(), worldElevationUnit: 0.5 };
  gm.campaignMapId = 'map-main';
  gm.campaignWorld = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
  gm.campaignWorld.setWalkingMetric('physical');
  const access = {
    id: 'test-crown',
    kind: 'gate-parapet',
    mapId: 'map-main',
    name: 'Wall crown',
    pointFeet: { x: 42.5, y: 20, z: 12.5 },
    surfaceId: 'high-platform',
    detail: false,
    stepOffFeet: { inside: { x: 46.5, y: 20, z: 12.5 }, outside: { x: 37.5, y: 20, z: 12.5 } },
  };
  jest.spyOn(gm.campaignWorld, 'getOutdoorWalkAccesses').mockReturnValue([access]);
  token.mapId = 'map-main';
  token.gridX = 8;
  token.gridY = 2;
  token.world = { x: 8.5, y: 4, z: 2.5 };
  gm.characterServices.falling = new FallingController({
    gameManager: gm,
    library,
    combat,
    getCharacter: (entry) => getTokenCharacter(gm, entry, gm.characterServices),
    onChanged: jest.fn(),
  });
  const data = adapter._tokenAnimationData.get(token);
  for (const key of ['fall', 'fallLoop', 'proneLanding', 'prone'])
    data.actions[key] = {
      time: 0,
      paused: false,
      isScheduled: () => false,
      getClip: () => ({ duration: 0.8, tracks: [] }),
    };
  data.clips = Object.fromEntries(Object.keys(data.actions).map((key) => [key, 0.8]));
  data.landingContactTimes = { fall: 0.15, proneLanding: 0 };
  data.current = 'idle';
  const drift = jest.spyOn(adapter, '_extractRootMotionOffset').mockReturnValue({
    offsetWorld: { x: 0.01, y: 0, z: 0 },
  });
  try {
    gm.playerInput = {
      movementBudget: () => ({ remainingFeet: 100 }),
      movementMetric: () => 'physical',
    };
    gm.characterServices.combat = null;
    expect(adapter.getWallStepOffOption(token, access.id, 'inside').allowed).toBe(true);
    delete gm.playerInput;
    gm.characterServices.combat = combat;
    expect(adapter.requestWallStepOff(token, access.id, 'inside').cost).toBeCloseTo(4);
    for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(token); frame++) {
      adapter._updateForwardMovements(1 / 60);
      adapter._updatePlannedMovements();
      await Promise.resolve();
    }
    expect(drift).toHaveBeenCalled();
    expect(adapter.isMovementInProgress(token)).toBe(false);
    expect(token.world).toEqual({ x: 9.3, y: 0, z: 2.5 });
    expect(combat.status(token).movement.spent).toBeCloseTo(4);
  } finally {
    delete gm.playerInput;
    gm.characterServices.combat = combat;
    drift.mockRestore();
    adapter.disposeMovementRange();
  }
});

test('a hidden solid with no support below flight altitude blocks its cell without breaking the whole range', () => {
  const { gm, engine, token, adapter } = fixture();
  gm.characterServices.library.edit(token.characterSheetId, { fallTraits: { flySpeed: 60 } });
  engine.addVolume({
    id: 'solid-tower',
    layerId: 'roof',
    bounds: { min: { x: 5, y: 0, z: 0 }, max: { x: 10, y: 30, z: 5 } },
  });
  engine.setVisibleLayers(['ground']);
  token.flightActive = true;
  token.world.y = 1;
  try {
    const range = adapter.getTokenFlightRange(token);
    expect(range.tiles.has('1,0')).toBe(false);
    expect(range.tiles.has('0,1')).toBe(true);
    expect(range.flightWorldY).toBe(1);
  } finally {
    adapter.disposeMovementRange();
  }
});

test('a changed destination stops at the previous safe floor and refunds the untraveled route', () => {
  const { engine, token, adapter, combat } = fixture();
  token.gridX = 6;
  token.gridY = 2;
  token.world = { x: 6.5, y: 1.8, z: 2.5 };
  try {
    expect(
      adapter.requestMoveToSurface(token, {
        kind: 'floor',
        point: { x: 7.5, y: 1.8, z: 2.5 },
        normal: { x: 0, y: 1, z: 0 },
        surfaceId: 'bridge',
      }).cost
    ).toBe(5);
    engine.addVolume(
      {
        id: 'removed-destination',
        layerId: 'bridge',
        bounds: { min: { x: 35, y: 8, z: 10 }, max: { x: 40, y: 10, z: 15 } },
      },
      'subtract'
    );
    adapter._updateForwardMovements(1 / 60);
    adapter._updatePlannedMovements();
    expect(adapter.isMovementInProgress(token)).toBe(false);
    expect(token.world).toEqual({ x: 6.5, y: 1.8, z: 2.5 });
    expect(combat.status(token).movement.spent).toBe(0);
  } finally {
    adapter.disposeMovementRange();
  }
});
