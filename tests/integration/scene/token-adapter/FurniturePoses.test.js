import { AnimationMixer, Box3, LoopOnce, Vector3 } from 'three';
import { GameErrors } from '../../../../src/utils/error/ErrorHandler.js';
import { TOKEN_3D_MODELS } from '../../../../src/config/token-adapter/MannequinConfig.js';
import {
  createHumanoidFixture,
  finishHumanoid,
  humanoidBodyHeading,
  humanoidBounds,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../../helpers/humanoid-fixture.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';

let restoreFiles;
const fixtures = [];
jest.setTimeout(60000);
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const f of fixtures.splice(0)) f.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

async function fixture(kind = 'sit', type = 'mannequin', floorY = 0) {
  const f = await createHumanoidFixture({
    type,
    height: floorY / 0.3,
    animationKeys: ['idle', 'walk', 'run', 'proneLanding', 'prone'],
  });
  fixtures.push(f);
  const target = {
    id: 'furniture:0',
    kind,
    modelKey: kind === 'sit' ? 'hearthfold-cottage-chair' : 'hearthfold-cottage-bed',
    floor: { x: 7.3, y: floorY, z: 4.7 },
    point: { x: 7.3, y: floorY + 0.32, z: 4.7 },
    heading: Math.PI / 2,
    ...(kind === 'sleep'
      ? {
          halfWidth: 0.36,
          headPoint: { x: 7.8, y: floorY + 0.32, z: 4.7 },
          seats: [
            { point: { x: 7.3, y: floorY + 0.32, z: 4.43 }, heading: Math.PI },
            { point: { x: 7.3, y: floorY + 0.32, z: 4.97 }, heading: 0 },
          ],
        }
      : {}),
  };
  const pool = { _revision: 1, furnitureTargets: jest.fn(() => [target]) };
  f.gm.placeableMeshPool = pool;
  f.gm.terrainManager = {
    placeables: new Map([
      [
        '7,4',
        [
          {
            type: 'structure',
            modelKey: kind === 'sit' ? 'hearthfold-cottage-chair' : 'hearthfold-cottage-bed',
          },
        ],
      ],
    ]),
  };
  return { ...f, target, pool };
}

function stepAll(f) {
  if (f.approved) f.adapter.advanceApprovedMovement(0.1);
  stepHumanoid(f, 1 / 10);
  f.observedActions ||= new Map();
  for (const token of f.gm.placedTokens) {
    if (token !== f.token && token.__threeMesh) {
      f.adapter._neutralizeRootMotion(token);
      token.__threeMesh.updateMatrixWorld(true);
    }
    if (!f.observedActions.has(token)) f.observedActions.set(token, new Set());
    const data = f.adapter._tokenAnimationData.get(token);
    f.observedActions.get(token).add(data?.current);
    if (token === f.token && f.walkingPositions && ['walk', 'run'].includes(data?.current)) {
      token.__threeMesh.updateMatrixWorld(true);
      f.walkingPositions.push(
        token.__threeMesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3())
      );
    }
    if (data?.current === 'furnitureLieDown') {
      const bounds = humanoidBounds({
        ...f,
        token,
        mesh: token.__threeMesh,
        skins: data.proneGrounding.skins,
      });
      f.maximumLieDownHeight ||= new Map();
      f.maximumLieDownHeight.set(
        token,
        Math.max(f.maximumLieDownHeight.get(token) ?? 0, bounds.max.y - bounds.min.y)
      );
    }
  }
}

async function settle(f, requested = undefined, token = f.token) {
  let ready = false;
  let result;
  let failure;
  Promise.resolve(requested).then(
    (value) => {
      result = value;
      ready = true;
    },
    (error) => {
      failure = error;
      ready = true;
    }
  );
  for (let frame = 0; frame < 1200 && (!ready || f.adapter.isMovementInProgress(token)); frame++) {
    stepAll(f);
    await Promise.resolve();
  }
  if (failure) throw failure;
  if (!ready || f.adapter.isMovementInProgress(token)) {
    const data = f.adapter._tokenAnimationData.get(token);
    throw new Error(
      `Furniture movement did not settle: ${data.current} at ${data.actions[data.current]?.time}/${data.clips[data.current]}`
    );
  }
  expect(ready).toBe(true);
  await f.adapter.syncFurniturePoses();
  for (let frame = 0; frame < 1200 && f.adapter.isMovementInProgress(token); frame++) {
    stepAll(f);
  }
  expect(f.adapter.isMovementInProgress(token)).toBe(false);
  for (let frame = 0; frame < 60; frame++) stepAll(f);
  return result;
}

async function arrive(f) {
  const result = await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 4));
  expect(result).toBeTruthy();
}

test.each(['sit', 'sleep'])(
  'physical movement reaches a measured %s target without treating its collider as an unrelated obstacle',
  async (kind) => {
    const f = await fixture(kind);
    f.target.bedId = f.target.id;
    f.target.bounds = {
      min: { x: 7.05, y: 0, z: 4.4 },
      max: { x: 7.55, y: 0.8, z: 5 },
    };
    f.gm.terrainEngine = new TerrainEngine(f.gm.cols, f.gm.rows);
    let allowance = 200;
    f.gm.playerInput = { movementMetric: () => 'physical', movementAllowance: () => allowance };
    f.token.owned = true;
    const neighbor = {
      ...f.target,
      id: 'other-chair',
      bedId: 'other-chair',
      floor: { x: 7.3, y: 0, z: 4.2 },
      point: { x: 7.3, y: 0.32, z: 4.2 },
      heading: -Math.PI / 2,
      bounds: {
        min: { x: 7.05, y: 0, z: 4 },
        max: { x: 7.55, y: 0.8, z: 4.3 },
      },
    };
    const targets = kind === 'sit' ? [f.target, neighbor] : [f.target];
    f.pool.furnitureTargets.mockReturnValue(targets);
    f.pool.targetingCoverBounds = () => targets.map((target) => target.bounds);
    const result = await settle(
      f,
      f.adapter.requestMoveToSurface(
        f.token,
        { point: { ...f.target.floor }, normal: { x: 0, y: 1, z: 0 } },
        { furnitureId: f.target.bedId }
      )
    );
    expect(result).toBeTruthy();
    const placement = f.adapter._getManualAnimationState(f.token).furniturePlacement;
    expect(placement.target.id).toBe(f.target.id);
    expect(placement.target.kind).toBe(kind);
    expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
    if (kind === 'sit') {
      const floorStop = {
        point: { x: 7.8, y: 0, z: 4.8 },
        normal: { x: 0, y: 1, z: 0 },
      };
      allowance = 0;
      const rejected = await settle(f, f.adapter.requestMoveToSurface(f.token, floorStop));
      expect(rejected).toBeNull();
      expect(f.token.world).toEqual(f.target.floor);
      expect(f.adapter._getManualAnimationState(f.token)?.furniturePlacement.target.id).toBe(
        f.target.id
      );
      allowance = 200;
      expect(f.adapter._findDestinationFurniture(f.token, { surface: floorStop })).toBeUndefined();
      const leaving = await settle(f, f.adapter.requestMoveToSurface(f.token, floorStop));
      expect(leaving).toBeTruthy();
      expect(f.adapter._getManualAnimationState(f.token)?.furniturePlacement).toBeFalsy();
      expect(f.token.world.x).toBeCloseTo(floorStop.point.x, 6);
      expect(f.token.world.z).toBeCloseTo(floorStop.point.z, 6);
      await settle(
        f,
        f.adapter.requestMoveToSurface(
          f.token,
          { point: { ...f.target.floor }, normal: { x: 0, y: 1, z: 0 } },
          { furnitureId: f.target.bedId }
        )
      );
      expect(f.adapter._getManualAnimationState(f.token)?.furniturePlacement.target.kind).toBe(
        'sit'
      );
      const bed = {
        ...f.target,
        id: 'second-bed',
        bedId: 'second-bed',
        kind: 'sleep',
        modelKey: 'hearthfold-cottage-bed',
        floor: { x: 10.3, y: 0, z: 4.7 },
        point: { x: 10.3, y: 0.32, z: 4.7 },
        halfWidth: 0.36,
        headPoint: { x: 10.8, y: 0.32, z: 4.7 },
        seats: [
          { point: { x: 10.3, y: 0.32, z: 4.43 }, heading: Math.PI },
          { point: { x: 10.3, y: 0.32, z: 4.97 }, heading: 0 },
        ],
        bounds: {
          min: { x: 10.05, y: 0, z: 4.4 },
          max: { x: 10.55, y: 0.8, z: 5 },
        },
      };
      targets.push(bed);
      f.pool._revision++;
      f.gm.terrainEngine.addVolume({
        id: 'room-divider',
        bounds: { min: { x: 40, y: 0, z: 0 }, max: { x: 41, y: 10, z: 24 } },
      });
      allowance = 17;
      const transfer = await settle(
        f,
        f.adapter.requestMoveToSurface(
          f.token,
          { point: { ...bed.floor }, normal: { x: 0, y: 1, z: 0 } },
          { furnitureId: bed.bedId }
        )
      );
      expect(transfer).toBeTruthy();
      expect(f.adapter._getManualAnimationState(f.token)?.furniturePlacement.target.id).toBe(
        bed.id
      );
      expect(f.token.world).toEqual(bed.floor);
    }
  }
);

async function bunkFixture() {
  const f = await fixture('sleep');
  const lower = {
    ...f.target,
    id: 'bunk:0:lower',
    bedId: 'bunk:0',
    bunk: { level: 'lower', world: { ...f.target.floor } },
    modelKey: 'hearthfold-inn-bunk-bed',
    clearanceY: 0.45,
    ladder: {
      point: { x: f.target.floor.x - 0.413, y: f.target.floor.y + 1, z: f.target.floor.z - 0.3 },
      heading: 0,
    },
  };
  const upper = {
    ...lower,
    id: 'bunk:0:upper',
    bunk: { level: 'upper', world: { ...f.target.floor } },
    point: { ...f.target.point, y: f.target.floor.y + 0.89 },
    headPoint: { ...f.target.headPoint, y: f.target.floor.y + 0.89 },
    seats: lower.seats.map((seat) => ({
      ...seat,
      point: { ...seat.point, y: f.target.floor.y + 0.89 },
    })),
    clearanceY: null,
  };
  f.pool.furnitureTargets.mockReturnValue([lower, upper]);
  f.gm.terrainManager.placeables.get('7,4')[0].modelKey = 'hearthfold-inn-bunk-bed';
  f.gm.characterServices = { chooseFurnitureBunk: jest.fn(async () => 'lower') };
  return { ...f, lower, upper };
}

test('chair entry changes the joints before settling into its seated idle', async () => {
  const f = await fixture();
  await f.adapter.requestMoveToGrid(f.token, 7, 4);
  finishHumanoid(f);
  await f.adapter.syncFurniturePoses();
  const hip = f.mesh.getObjectByName('mixamorigHips');
  const start = hip.getWorldPosition(new Vector3());
  for (let frame = 0; frame < 5; frame++) stepAll(f);
  expect(hip.getWorldPosition(new Vector3()).distanceTo(start)).toBeGreaterThan(0.001);
});

test('a directly placed creature restores its seated body instead of entering from inside the chair', async () => {
  const f = await fixture();
  f.adapter._syncTokenAndMeshWorld(f.adapter._ensureMovementState(f.token), f.target.floor);
  f.adapter._applyTokenGridFromWorld(f.token, f.target.floor);
  await f.adapter.syncFurniturePoses();
  const placement = f.adapter._getManualAnimationState(f.token).furniturePlacement;
  expect(placement.transition).toBeUndefined();
  f.mesh.updateMatrixWorld(true);
  const hip = f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3());
  const knee = f.mesh.getObjectByName('mixamorigRightLeg').getWorldPosition(new Vector3());
  expect(Math.abs(hip.y - knee.y)).toBeLessThan(0.06);
});

test('a sprite approaches the front of a chair before its authored backwards sitting motion', async () => {
  const f = await fixture();
  Object.assign(f.target.floor, { x: 7.5, z: 4.5 });
  Object.assign(f.target.point, { x: 7.5, z: 4.5 });
  const hip = f.mesh.getObjectByName('mixamorigHips');
  const begin = f.adapter._startFurniturePhase;
  let start;
  f.walkingPositions = [];
  const entryPositions = [];
  jest.spyOn(f.adapter, '_startFurniturePhase').mockImplementation(function (token, manual) {
    const transition = manual.furniturePlacement.transition;
    if (transition.phases[transition.index].key === 'furnitureSitEnter') {
      f.mesh.updateMatrixWorld(true);
      start = hip.getWorldPosition(new Vector3());
    }
    return begin.call(this, token, manual);
  });
  const advance = f.adapter._advanceFurnitureTransition;
  jest.spyOn(f.adapter, '_advanceFurnitureTransition').mockImplementation(function (token, manual) {
    const entering = f.data.current === 'furnitureSitEnter';
    advance.call(this, token, manual);
    if (entering) {
      f.mesh.updateMatrixWorld(true);
      entryPositions.push(hip.getWorldPosition(new Vector3()));
    }
  });
  await arrive(f);
  expect(start.x - f.target.point.x).toBeGreaterThan(0.14);
  expect(Math.abs(start.z - f.target.point.z)).toBeLessThan(0.025);
  expect(
    f.walkingPositions.some(
      (point) =>
        Math.abs(point.x - f.target.point.x) < 0.14 && Math.abs(point.z - f.target.point.z) < 0.14
    )
  ).toBe(false);
  expect(entryPositions.at(-1).x - entryPositions[0].x).toBeLessThan(-0.1);
});

test('an explicitly selected offset chair remains the selected chair after arrival and reload', async () => {
  const f = await fixture();
  Object.assign(f.target, {
    bedId: 'chair:left',
    heading: 0,
    floor: { x: 7.24, y: 0, z: 4.4 },
    point: { x: 7.24, y: 0.32, z: 4.4 },
  });
  const right = {
    ...f.target,
    id: 'chair:right',
    bedId: 'chair:right',
    floor: { x: 7.76, y: 0, z: 4.4 },
    point: { x: 7.76, y: 0.32, z: 4.4 },
  };
  f.pool.furnitureTargets.mockReturnValue([f.target, right]);
  await settle(
    f,
    f.adapter.requestMoveToGrid(f.token, 7, 4, {
      furnitureId: right.bedId,
    })
  );
  expect(f.adapter._getManualAnimationState(f.token).furniturePlacement.target.id).toBe(right.id);
  expect(f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3()).x).toBeCloseTo(
    right.point.x,
    3
  );
  expect(f.token.world).toEqual(right.floor);
  await f.adapter.restoreStablePlacement(f.token, {
    mapId: f.token.mapId,
    gridX: 7,
    gridY: 4,
    facingAngle: f.token.facingAngle,
    pose: { kind: 'ground', world: { ...f.token.world } },
  });
  await f.adapter.syncFurniturePoses();
  expect(f.adapter._getManualAnimationState(f.token).furniturePlacement.target.id).toBe(right.id);
});

test('approved furniture movement approaches outside the chair while retaining its canonical endpoint', async () => {
  const f = await fixture();
  f.approved = true;
  f.token.mapId = 'local';
  Object.assign(f.target.floor, { x: 7.5, z: 4.5 });
  Object.assign(f.target.point, { x: 7.5, z: 4.5 });
  const from = {
    mapId: 'local',
    gridX: f.token.gridX,
    gridY: f.token.gridY,
    facingAngle: f.token.facingAngle,
    pose: { kind: 'ground', world: { ...f.token.world } },
  };
  const target = {
    ...from,
    gridX: 7,
    gridY: 4,
    pose: { kind: 'ground', world: { x: 7.5, y: 0, z: 4.5 } },
  };
  const begin = f.adapter._startFurniturePhase;
  let start;
  jest.spyOn(f.adapter, '_startFurniturePhase').mockImplementation(function (token, manual) {
    const transition = manual.furniturePlacement.transition;
    if (transition.phases[transition.index].key === 'furnitureSitEnter') {
      f.mesh.updateMatrixWorld(true);
      start = f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3());
    }
    return begin.call(this, token, manual);
  });
  await settle(f, f.adapter.playApprovedMovement(f.token, { from, route: [target] }));
  expect(start.x).toBeGreaterThan(f.target.point.x + 0.14);
  expect(f.token.world).toEqual(target.pose.world);
  expect(f.data.current).toBe('furnitureSitIdle');
  const away = { ...target, gridX: 8, pose: { kind: 'ground', world: { x: 8.5, y: 0, z: 4.5 } } };
  const advance = f.adapter.advanceApprovedMovement;
  let departure;
  jest.spyOn(f.adapter, 'advanceApprovedMovement').mockImplementation(function (delta) {
    const job = this._approvedMovements?.get(f.token);
    if (job && !departure) departure = { ...job.start };
    return advance.call(this, delta);
  });
  await settle(f, f.adapter.playApprovedMovement(f.token, { from: target, route: [away] }));
  expect(departure.x).toBeGreaterThan(f.target.point.x + 0.12);
  expect(f.token.world).toEqual(away.pose.world);
});

test('live furniture arrival publishes its actual approach and final walking heading', async () => {
  const f = await fixture('sleep');
  const publishLivePresentation = jest.fn();
  f.gm.sceneAutosave = {
    ready: true,
    closed: false,
    publishLivePresentation,
    changed: jest.fn(),
    library: {
      campaign: { id: 'furniture-test-campaign' },
      store: { storageInfo: { kind: 'host' }, publishLivePresentations: jest.fn() },
    },
  };
  await arrive(f);
  const canonical = f.token.world;
  const motion = publishLivePresentation.mock.calls
    .map(([entry]) => entry.motion)
    .find(
      (motion) =>
        motion?.continuing &&
        ['x', 'y', 'z'].every((axis) => motion.route.at(-1).pose.world[axis] === canonical[axis])
    );
  expect(motion.route.at(-1).facingAngle).toBeCloseTo(f.token.facingAngle, 6);
  const approach = f.adapter._getManualAnimationState(f.token).furniturePlacement.approach;
  expect(motion.route.at(-2).pose.world).toEqual(approach.startWorld);
});

test('bed leg-swing and lying stages ease their real limb motion at both ends', async () => {
  const f = await fixture('sleep');
  const metrics = await f.adapter._prepareFurniturePose(f.token, 'sleep');
  await f.adapter._prepareFurnitureTransitions(f.token, 'sleep', metrics, f.target);
  const clone = await f.adapter._cloneTemplate(f.data.templateRoot);
  const mixer = new AnimationMixer(clone);
  try {
    for (const [key, name] of [
      ['furnitureBedSwingIn', 'LeftFoot'],
      ['furnitureLieDown', 'Head'],
    ]) {
      const clip = f.data.actions[key].getClip();
      const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      const bone = clone.getObjectByName(`mixamorig${name}`);
      const sample = (fraction) => {
        mixer.setTime(clip.duration * fraction);
        clone.updateMatrixWorld(true);
        return bone.getWorldPosition(new Vector3());
      };
      const start = sample(0).distanceTo(sample(0.1));
      const middle = sample(0.45).distanceTo(sample(0.55));
      const end = sample(0.9).distanceTo(sample(1));
      expect(start).toBeLessThan(middle * 0.5);
      expect(end).toBeLessThan(middle * 0.5);
      action.stop();
    }
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(clone);
  }
});

test('a bed is entered from clear floor and can be exited on the opposite clear side', async () => {
  const f = await fixture('sleep');
  for (const point of [
    f.target.floor,
    f.target.point,
    f.target.headPoint,
    ...f.target.seats.map((s) => s.point),
  ]) {
    point.x += 0.2;
    point.z -= 0.2;
  }
  f.token.gridY = 3;
  f.token.world = { x: 5.5, y: 0, z: 3.5 };
  f.adapter._applyMeshWorldPosition(f.mesh, f.token.world);
  f.walkingPositions = [];
  const begin = f.adapter._startFurniturePhase;
  let enteredFrom;
  let exitedFrom;
  jest.spyOn(f.adapter, '_startFurniturePhase').mockImplementation(function (token, manual) {
    const transition = manual.furniturePlacement.transition;
    const phase = transition.phases[transition.index];
    f.mesh.updateMatrixWorld(true);
    if (transition.direction === 'enter' && !phase.turn && !enteredFrom)
      enteredFrom = f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3());
    if (transition.direction === 'exit' && phase.key === 'furnitureSitExit')
      exitedFrom = f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3());
    return begin.call(this, token, manual);
  });
  await arrive(f);
  expect(enteredFrom.z).toBeLessThan(f.target.floor.z - 0.4);
  expect(
    f.walkingPositions.some(
      (p) => Math.abs(p.x - f.target.floor.x) < 0.7 && Math.abs(p.z - f.target.floor.z) < 0.35
    )
  ).toBe(false);
  expect(f.mesh.getObjectByName('mixamorigHead').getWorldPosition(new Vector3()).x).toBeCloseTo(
    f.target.headPoint.x,
    1
  );
  await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 5));
  expect(exitedFrom.z).toBeGreaterThan(f.target.floor.z + 0.2);
  expect(f.token.world).toEqual({ x: 7.5, y: 0, z: 5.5 });
  expect(f.token.conditions || []).not.toContain('prone');
});

test('bed transitions do not repeatedly scan the full skinned body', async () => {
  const f = await fixture('sleep');
  const scans = jest.spyOn(f.adapter, '_furnitureBodyBounds');
  await arrive(f);
  expect(scans.mock.calls.length).toBeLessThanOrEqual(2);
});

test('lower-bunk entry keeps the animated body out of the upper mattress', async () => {
  const f = await bunkFixture();
  const ceiling = new Box3(
    new Vector3(f.target.floor.x - 0.64, 0.79, f.target.floor.z - 0.27),
    new Vector3(f.target.floor.x + 0.64, 0.89, f.target.floor.z + 0.33)
  );
  const vertex = new Vector3();
  let penetration = 0;
  const advance = f.adapter._advanceFurnitureTransition;
  jest.spyOn(f.adapter, '_advanceFurnitureTransition').mockImplementation(function (token, manual) {
    advance.call(this, token, manual);
    f.mesh.updateMatrixWorld(true);
    for (const skin of f.skins)
      for (let index = 0; index < skin.geometry.attributes.position.count; index++) {
        skin.getVertexPosition(index, vertex).applyMatrix4(skin.matrixWorld);
        if (ceiling.containsPoint(vertex)) {
          const depth = Math.min(vertex.y - ceiling.min.y, ceiling.max.y - vertex.y);
          penetration = Math.max(penetration, depth);
        }
      }
  });
  await arrive(f);
  expect(penetration).toBeLessThan(0.003);
});

test('the upper berth is approached at its ladder rather than through the mattress', async () => {
  const f = await bunkFixture();
  f.gm.characterServices.chooseFurnitureBunk.mockResolvedValue('upper');
  const begin = f.adapter._startFurniturePhase;
  let start;
  jest.spyOn(f.adapter, '_startFurniturePhase').mockImplementation(function (token, manual) {
    const transition = manual.furniturePlacement.transition;
    if (transition.direction === 'enter' && !transition.phases[transition.index].turn && !start) {
      f.mesh.updateMatrixWorld(true);
      start = f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3());
    }
    return begin.call(this, token, manual);
  });
  await arrive(f);
  expect(Math.abs(start.x - f.upper.ladder.point.x)).toBeLessThan(0.08);
  expect(start.z).toBeLessThan(f.upper.ladder.point.z - 0.15);
  expect(f.observedActions.get(f.token)).toContain('furnitureBunkClimb');
  expect(f.token.bunk.level).toBe('upper');
  expect(Math.abs(humanoidBounds(f).min.y - f.upper.point.y)).toBeLessThan(0.005);
});

test('stepping out of the upper berth preserves displacement until walking resumes', async () => {
  const f = await bunkFixture();
  f.gm.characterServices.chooseFurnitureBunk.mockResolvedValue('upper');
  await arrive(f);
  const hip = f.mesh.getObjectByName('mixamorigHips');
  const advance = f.adapter._advanceFurnitureTransition;
  let previous;
  let largestStep = 0;
  jest.spyOn(f.adapter, '_advanceFurnitureTransition').mockImplementation(function (token, manual) {
    advance.call(this, token, manual);
    f.mesh.updateMatrixWorld(true);
    const point = hip.getWorldPosition(new Vector3());
    if (previous)
      largestStep = Math.max(largestStep, Math.hypot(point.x - previous.x, point.z - previous.z));
    previous = point;
  });
  await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 5));
  expect(f.observedActions.get(f.token)).toContain('furnitureBunkStepDown');
  expect(largestStep).toBeLessThan(0.25);
  expect(f.token.world).toEqual({ x: 7.5, y: 0, z: 5.5 });
  expect(f.token.bunk).toBeUndefined();
});

test('a held sleeping pose does not reskin the full character mesh on every frame', async () => {
  const f = await fixture('sleep');
  await f.adapter.restoreStablePlacement(f.token, {
    gridX: 7,
    gridY: 4,
    facingAngle: 0,
    pose: { kind: 'ground', world: { x: 7.5, y: 0, z: 4.5 } },
  });
  await f.adapter.syncFurniturePoses();
  for (let frame = 0; frame < 8; frame++) stepAll(f);
  const scans = f.skins.map((skin) =>
    jest.spyOn(skin, 'getVertexPosition').mockImplementation(() => {
      throw new Error('A held furniture pose rescanned a skinned mesh vertex');
    })
  );
  try {
    for (let frame = 0; frame < 6; frame++) stepAll(f);
    for (const scan of scans) expect(scan).not.toHaveBeenCalled();
  } finally {
    for (const scan of scans) scan.mockRestore();
  }
});

test('sleeping breathing remains supported on the mattress over a complete idle cycle', async () => {
  const f = await fixture('sleep');
  await f.adapter.restoreStablePlacement(f.token, {
    gridX: 7,
    gridY: 4,
    facingAngle: 0,
    pose: { kind: 'ground', world: { x: 7.5, y: 0, z: 4.5 } },
  });
  await f.adapter.syncFurniturePoses();
  const frames = Math.ceil(f.data.clips.prone * 10) + 1;
  for (let frame = 0; frame < frames; frame++) {
    stepAll(f);
    if (frame % 10 === 0) {
      const bounds = humanoidBounds(f);
      expect(Math.abs(bounds.min.y - f.target.point.y)).toBeLessThan(0.005);
    }
  }
});

test('a chair destination seats the actual animated body at the seat without moving its gameplay position', async () => {
  const f = await fixture();
  await arrive(f);
  expect(f.observedActions.get(f.token)).toContain('furnitureSitEnter');
  expect(f.data.current).toBe('furnitureSitIdle');
  expect(f.adapter._getManualAnimationState(f.token).furniturePlacement.target).toBe(f.target);
  expect(f.token.world).toEqual({ x: 7.5, y: 0, z: 4.5 });
  const hip = f.mesh.getObjectByName('mixamorigHips').getWorldPosition(new Vector3());
  expect(hip.x).toBeCloseTo(f.target.point.x, 4);
  expect(hip.z).toBeCloseTo(f.target.point.z, 4);
  expect(hip.y).toBeGreaterThan(f.target.point.y);
  expect(hip.y - f.target.point.y).toBeLessThan(0.2);
  const skeleton = f.skins[0].skeleton;
  const at = (name) => skeleton.getBoneByName(`mixamorig${name}`).getWorldPosition(new Vector3());
  const forward = at('LeftToeBase').sub(at('LeftFoot')).setY(0).normalize();
  expect(forward.x).toBeGreaterThan(0.9);
  expect(f.token.conditions || []).not.toContain('prone');

  const manual = f.adapter._getManualAnimationState(f.token);
  const actionTime = f.data.actions.furnitureSitIdle.time;
  f.pool._revision++;
  f.pool.furnitureTargets.mockReturnValue([
    { ...f.target, floor: { ...f.target.floor }, point: { ...f.target.point } },
  ]);
  await f.adapter.syncFurniturePoses();
  expect(f.adapter._getManualAnimationState(f.token)).toBe(manual);
  expect(f.data.actions.furnitureSitIdle.time).toBe(actionTime);

  f.adapter._applyOrientationImmediate(f.token, -Math.PI / 2);
  expect(f.mesh.rotation.y).toBeCloseTo(f.target.heading - f.data.furnitureMetrics.sit.heading);
  f.token.facingAngle += Math.PI * 2;
  f.adapter.updateTokenOrientation(f.token);
  await f.adapter.syncFurniturePoses();
  expect(f.adapter._getManualAnimationState(f.token)).toBe(manual);
  expect(await settle(f, f.adapter.requestMoveToGrid(f.token, 8, 4))).toBeTruthy();
  expect(f.observedActions.get(f.token)).toContain('furnitureSitExit');
  expect(f.token.world).toEqual({ x: 8.5, y: 0, z: 4.5 });
  expect(f.mesh.userData.__ttFurnitureOffset).toBeUndefined();
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  expect(humanoidBounds(f).min.y).toBeGreaterThan(-0.02);
});

test('a rotated bed supports the sleeping body and head direction without applying Prone', async () => {
  const f = await fixture('sleep', 'female-archer');
  const standing = humanoidBounds(f);
  const standingHeight = standing.max.y - standing.min.y;
  await arrive(f);
  expect(f.observedActions.get(f.token)).toContain('furnitureSitEnter');
  expect(f.observedActions.get(f.token)).toContain('furnitureBedSwingIn');
  expect(f.observedActions.get(f.token)).toContain('furnitureLieDown');
  expect(f.maximumLieDownHeight.get(f.token)).toBeLessThan(standingHeight * 0.85);
  expect(f.data.current).toBe('furnitureSleepIdle');
  const bounds = humanoidBounds(f);
  expect(Math.abs(bounds.min.y - f.target.point.y)).toBeLessThan(0.005);
  const head = f.mesh.getObjectByName('mixamorigHead').getWorldPosition(new Vector3());
  expect(head.x).toBeCloseTo(f.target.headPoint.x, 3);
  expect(head.z).toBeCloseTo(f.target.headPoint.z, 3);
  expect(humanoidBodyHeading(f).x).toBeGreaterThan(0.95);
  expect(f.token.world.y).toBe(0);
  expect(f.token.conditions || []).not.toContain('prone');

  expect((await settle(f, f.adapter.requestMoveToGrid(f.token, 8, 4))).cost).toBe(10);
  expect(f.observedActions.get(f.token)).toContain('furnitureBedRise');
  expect(f.observedActions.get(f.token)).toContain('furnitureSitExit');
  expect(f.token.world).toEqual({ x: 8.5, y: 0, z: 4.5 });
  expect(f.mesh.userData.__ttFurnitureOffset).toBeUndefined();
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  expect(humanoidBounds(f).min.y).toBeGreaterThan(-0.02);

  await arrive(f);
  const resting = f.adapter._getManualAnimationState(f.token);
  f.token.facingAngle += Math.PI / 2;
  f.adapter.updateTokenOrientation(f.token);
  await f.adapter.syncFurniturePoses();
  await settle(f);
  expect(f.data.current).toBe('furnitureSleepIdle');
  expect(f.mesh.userData.__ttFurnitureOffset).toBeDefined();
  expect(f.adapter._getManualAnimationState(f.token)).toBe(resting);
});

test('removing the furniture releases the pose, including on an elevated supported floor', async () => {
  const f = await fixture('sleep', 'mannequin', 0.6);
  f.token.gridX = 7;
  f.token.world = { x: 7.5, y: 0.6, z: 4.5 };
  await f.adapter.syncFurniturePoses();
  await settle(f);
  expect(Math.abs(humanoidBounds(f).min.y - 0.92)).toBeLessThan(0.005);
  f.pool.furnitureTargets.mockReturnValue([]);
  f.pool._revision++;
  await f.adapter.syncFurniturePoses();
  expect(f.data.current).toBe('idle');
  expect(f.mesh.userData.__ttFurnitureOffset).toBeUndefined();
  expect(f.token.world).toEqual({ x: 7.5, y: 0.6, z: 4.5 });
});

test('two sprites independently occupy the selected bunks, auto-use the free one and reject a full bed', async () => {
  const f = await bunkFixture();
  const first = await f.adapter.prepareFurnitureDestination(f.token, { gridX: 7, gridY: 4 });
  expect(first.bunk.level).toBe('lower');
  await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 4, { bunk: first.bunk }));
  expect(f.token.bunk.level).toBe('lower');
  const second = {
    id: 'second-sleeper',
    type: 'mannequin',
    gridX: 5,
    gridY: 5,
    facingAngle: 0,
    world: { x: 5.5, y: 0, z: 5.5 },
    movementSettings: { speed: 30, mode: 'walk', type: 'default' },
  };
  f.gm.placedTokens.push(second);
  const config = TOKEN_3D_MODELS.mannequin;
  await f.adapter._create3DToken(second, f.gm.threeSceneManager.scene, {
    ...config,
    animations: Object.fromEntries(
      ['idle', 'walk', 'run', 'proneLanding', 'prone'].map((key) => [key, config.animations[key]])
    ),
  });
  const destination = await f.adapter.prepareFurnitureDestination(second, { gridX: 7, gridY: 4 });
  expect(destination.bunk.level).toBe('upper');
  expect(f.gm.characterServices.chooseFurnitureBunk).toHaveBeenCalledTimes(1);
  await settle(f, f.adapter.requestMoveToGrid(second, 7, 4, { bunk: destination.bunk }), second);
  expect(second.bunk.level).toBe('upper');
  expect(second.world).toEqual(f.token.world);
  const bounds = new Box3();
  second.__threeMesh.traverse((node) => {
    if (node.isSkinnedMesh) bounds.union(new Box3().setFromObject(node, true));
  });
  expect(Math.abs(bounds.min.y - f.upper.point.y)).toBeLessThan(0.005);
  expect(f.adapter.getStablePlacement(second).pose.bunk).toEqual(destination.bunk);
  const third = { id: 'third-sleeper', world: { x: 4.5, y: 0, z: 4.5 } };
  f.gm.placedTokens.push(third);
  await expect(
    f.adapter.prepareFurnitureDestination(third, { gridX: 7, gridY: 4 })
  ).rejects.toThrow(/both bunks are occupied/i);
  f.gm.placedTokens.pop();

  const checkpoint = f.adapter.getStablePlacement(second);
  f.adapter._clearManualAnimationState(second);
  await f.adapter.restoreStablePlacement(second, checkpoint);
  await f.adapter.syncFurniturePoses();
  expect(f.adapter._getManualAnimationState(second).furniturePlacement.transition).toBeUndefined();
  expect(f.adapter._getManualAnimationState(second).furniturePlacement.target.bunk.level).toBe(
    'upper'
  );
});

test('changing berths in the same bed gets out before climbing into the other mattress', async () => {
  const f = await bunkFixture();
  await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 4, { furnitureId: f.lower.bedId }));
  const publishLivePresentation = jest.fn();
  const canonical = { ...f.token.world };
  f.gm.sceneAutosave = {
    ready: true,
    closed: false,
    publishLivePresentation,
    changed: jest.fn(),
    library: {
      campaign: { id: 'furniture-test-campaign' },
      store: { storageInfo: { kind: 'host' }, publishLivePresentations: jest.fn() },
    },
  };
  f.observedActions.get(f.token).clear();
  f.gm.characterServices.chooseFurnitureBunk.mockResolvedValue('upper');
  await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 4, { furnitureId: f.upper.bedId }));
  expect(f.observedActions.get(f.token)).toContain('furnitureLowerSwingOut');
  expect(f.observedActions.get(f.token)).toContain('furnitureBunkClimb');
  expect(f.token.bunk.level).toBe('upper');
  const motion = publishLivePresentation.mock.calls
    .map(([entry]) => entry.motion)
    .find((motion) => motion.continuing && motion.route.at(-1).pose.bunk?.level === 'upper');
  expect(motion).toBeDefined();
  expect(motion.route.at(-1).pose.world).toEqual(canonical);
});

test('canceling a bunk choice leaves the sprite and both berths untouched', async () => {
  const f = await bunkFixture();
  f.gm.characterServices.chooseFurnitureBunk.mockResolvedValue(null);
  const before = { ...f.token.world };
  expect(await f.adapter.prepareFurnitureDestination(f.token, { gridX: 7, gridY: 4 })).toBeNull();
  expect(f.token.world).toEqual(before);
  expect(f.token.bunk).toBeUndefined();
  expect(f.adapter.getBunkAvailability(f.token, f.lower.bunk)).toEqual(['lower', 'upper']);
});

test('removing a bunk during entry releases its berth and cancels a waiting destination', async () => {
  const f = await bunkFixture();
  await f.adapter.requestMoveToGrid(f.token, 7, 4, { bunk: f.upper.bunk });
  for (
    let frame = 0;
    frame < 1200 && !f.adapter._getManualAnimationState(f.token)?.furniturePlacement?.transition;
    frame++
  ) {
    stepAll(f);
    await f.adapter.syncFurniturePoses();
  }
  expect(f.adapter.isMovementInProgress(f.token)).toBe(true);
  const move = f.adapter.requestMoveToGrid(f.token, 8, 4);
  f.pool.furnitureTargets.mockReturnValue([]);
  f.pool._revision++;
  await f.adapter.syncFurniturePoses();
  await expect(move).resolves.toBeNull();
  expect(f.token.bunk).toBeUndefined();
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  expect(f.data.current).toBe('idle');
});

test('an approaching sleeper reserves its berth until the route is canceled', async () => {
  const f = await bunkFixture();
  const first = await f.adapter.prepareFurnitureDestination(f.token, { gridX: 7, gridY: 4 });
  expect(f.adapter.requestMoveToGrid(f.token, 7, 4, { bunk: first.bunk })).toBeTruthy();
  const second = { id: 'approaching-sleeper', world: { x: 4.5, y: 0, z: 4.5 } };
  f.gm.placedTokens.push(second);
  const selected = await f.adapter.prepareFurnitureDestination(second, { gridX: 7, gridY: 4 });
  expect(selected.bunk.level).toBe('upper');
  expect(f.gm.characterServices.chooseFurnitureBunk).toHaveBeenCalledTimes(1);
  f.adapter.disposeMovementRange();
  expect(f.adapter.getBunkAvailability(second, f.lower.bunk)).toEqual(['lower', 'upper']);
  f.gm.placedTokens.pop();
});

test('choosing a bunk can redirect a creature that keeps moving while the prompt is open', async () => {
  const f = await bunkFixture();
  expect(f.adapter.requestMoveToGrid(f.token, 10, 4)).toBeTruthy();
  const before = f.token.world.x;
  f.gm.characterServices.chooseFurnitureBunk.mockImplementation(async () => {
    for (let frame = 0; frame < 12; frame++) stepAll(f);
    return 'upper';
  });
  const selected = await f.adapter.prepareFurnitureDestination(f.token, { gridX: 7, gridY: 4 });
  expect(selected.bunk.level).toBe('upper');
  expect(f.token.world.x).toBeGreaterThan(before);
  await settle(f, f.adapter.requestMoveToGrid(f.token, 7, 4, { bunk: selected.bunk }));
  expect(f.token.gridX).toBe(7);
  expect(f.token.bunk.level).toBe('upper');
  expect(f.adapter._getManualAnimationState(f.token).furniturePlacement.target.id).toBe(f.upper.id);
});

test('a late full-bed rejection still closes its movement ticket and reservation', async () => {
  const f = await bunkFixture();
  f.token.gridX = 7;
  f.token.world = { x: 7.5, y: 0, z: 4.5 };
  f.gm.placedTokens.push(
    { id: 'lower-sleeper', bunk: f.lower.bunk },
    { id: 'upper-sleeper', bunk: f.upper.bunk }
  );
  const ticket = { allowance: 30 };
  const combat = { active: true, finishMovement: jest.fn() };
  f.adapter._movementRoutes.set(f.token, {
    bunkDestination: f.lower.bunk,
    combatMove: ticket,
    combat,
    spent: 5,
    plannedCost: 5,
  });
  f.adapter._reserveBunkDestination(f.token, f.lower.bunk);
  f.adapter.publishSharedMovementFinish = jest.fn();
  expect(() => f.adapter._finishPlannedMovement(f.token)).toThrow(/both bunks are occupied/i);
  expect(combat.finishMovement).toHaveBeenCalledWith(ticket, 5);
  expect(f.adapter._movementRoutes.has(f.token)).toBe(false);
  expect(f.adapter._bunkDestinations.has(f.token)).toBe(false);
  expect(f.adapter.publishSharedMovementFinish).toHaveBeenCalledWith(f.token);
});

test('a bunk taken while choosing automatically switches to the remaining free berth', async () => {
  const f = await bunkFixture();
  f.gm.characterServices.chooseFurnitureBunk.mockImplementation(async () => {
    f.gm.placedTokens.push({ id: 'another-sleeper', bunk: f.lower.bunk });
    return 'lower';
  });
  const result = await f.adapter.prepareFurnitureDestination(f.token, { gridX: 7, gridY: 4 });
  expect(result.bunk.level).toBe('upper');
  f.gm.placedTokens.pop();
});

test('a late pose load cannot seat a creature that has already moved elsewhere', async () => {
  const f = await fixture();
  const metrics = await f.adapter._prepareFurniturePose(f.token, 'sit');
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  jest.spyOn(f.adapter, '_prepareFurniturePose').mockImplementation(async () => {
    await gate;
    return metrics;
  });
  const pending = f.adapter.requestMoveToGrid(f.token, 7, 4);
  await Promise.resolve();
  const replacement = f.adapter.requestMoveToGrid(f.token, 8, 4);
  release();
  await settle(f, replacement);
  await pending;
  expect(f.token.world).toEqual({ x: 8.5, y: 0, z: 4.5 });
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  expect(f.mesh.userData.__ttFurnitureOffset).toBeUndefined();
});

test('passing a chair or standing on a different floor does not trigger a furniture pose', async () => {
  const f = await fixture();
  f.adapter.requestMoveToGrid(f.token, 8, 4);
  for (let frame = 0; frame < 3600 && f.adapter.isMovementInProgress(f.token); frame++) {
    stepHumanoid(f);
    await f.adapter.syncFurniturePoses();
    expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  }
  expect(f.token.world).toEqual({ x: 8.5, y: 0, z: 4.5 });
  f.token.gridX = 7;
  f.token.world = { x: 7.5, y: -0.6, z: 4.5 };
  await f.adapter.syncFurniturePoses();
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
});

test('a failed pose load is reported instead of pretending that the creature sat down', async () => {
  const f = await fixture();
  const error = new Error('Sitting clip unavailable');
  jest.spyOn(f.adapter, '_prepareFurniturePose').mockRejectedValue(error);
  const report = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  try {
    await f.adapter.requestMoveToGrid(f.token, 7, 4);
    expect(report).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ component: 'TokenMovement', operation: 'queuedLocomotion' })
    );
    expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  } finally {
    report.mockRestore();
  }
});
