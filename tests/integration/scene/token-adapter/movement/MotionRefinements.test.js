import { Quaternion, Vector3 } from 'three';
import { setTokenMovementSettings } from '../../../../../src/entities/creatures/TokenMovement.js';
import { CHARACTER_DEFINITIONS } from '../../../../../src/config/CharacterCatalog.js';
import {
  createHumanoidFixture,
  finishHumanoid,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

async function fixture(options) {
  const created = await createHumanoidFixture(options);
  fixtures.push(created);
  return created;
}

test.each([
  ['walk', 0.5],
  ['walk', 2],
  ['run', 0.5],
  ['run', 2],
])('%s stride distance follows a %sx sprite without changing world speed', async (mode, scale) => {
  const normal = await fixture({ height: 0, animationKeys: ['idle', 'walk', 'run'] });
  const resized = await fixture({ height: 0, animationKeys: ['idle', 'walk', 'run'] });
  resized.token.publicSizeMultiplier = scale;
  resized.adapter._syncTokenSize(resized.token);

  const measure = (f) => {
    setTokenMovementSettings(f.token, { mode, speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 9, 4)).toBeTruthy();
    const action = f.data.actions[mode];
    const duration = action.getClip().duration;
    const start = { ...f.token.world };
    let previousTime = action.time;
    let clipTime = 0;
    for (let frame = 0; frame < 60; frame++) {
      stepHumanoid(f);
      clipTime += action.time - previousTime + (action.time < previousTime ? duration : 0);
      previousTime = action.time;
    }
    return {
      distance: Math.hypot(f.token.world.x - start.x, f.token.world.z - start.z),
      cycles: clipTime / duration,
    };
  };
  const baseline = measure(normal);
  const changed = measure(resized);
  expect(changed.distance).toBeCloseTo(baseline.distance, 8);
  expect(changed.distance / changed.cycles).toBeCloseTo(
    (baseline.distance / baseline.cycles) * scale,
    5
  );
  finishHumanoid(normal);
  finishHumanoid(resized);
});

test('switching from a backward walk to a backward run does not turn the rendered creature around', async () => {
  const f = await fixture({
    height: 0,
    animationKeys: ['idle', 'walk', 'walkBackward', 'run', 'runBackward'],
  });
  const hips = f.adapter._rootBones.get(f.token)[0].bone;
  const expected = new Vector3(0, 0, 1).transformDirection(f.mesh.matrixWorld);
  const localForward = expected
    .clone()
    .applyQuaternion(hips.getWorldQuaternion(new Quaternion()).invert());
  f.adapter.beginBackwardMovement(f.token);
  for (let frame = 0; frame < 60; frame++) stepHumanoid(f);
  f.adapter.setShiftModifier(true);
  let minimumAlignment = 1;
  for (let frame = 0; frame < 120; frame++) {
    stepHumanoid(f);
    const forward = localForward.clone().applyQuaternion(hips.getWorldQuaternion(new Quaternion()));
    forward.y = 0;
    minimumAlignment = Math.min(minimumAlignment, forward.normalize().dot(expected));
  }
  f.adapter.endBackwardMovement(f.token);
  finishHumanoid(f);
  expect(f.token.world.x).toBeLessThan(5.5);
  expect(minimumAlignment).toBeGreaterThan(0.9);
});

test.each([
  { shared: false, redirect: false },
  { shared: true, redirect: false },
  { shared: true, redirect: true },
])(
  'an enlarged run keeps rendered heading and gait continuous; shared=$shared redirect=$redirect',
  async ({ shared, redirect }) => {
    const f = await fixture({ height: 0 });
    f.token.publicSizeMultiplier = 2;
    f.adapter._syncTokenSize(f.token);
    if (shared)
      f.gm.sceneAutosave = {
        ready: true,
        library: {
          campaign: { id: 'running-transitions' },
          store: { storageInfo: { kind: 'host' }, publishLivePresentations: jest.fn() },
        },
        changed: jest.fn(),
        publishLivePresentation: jest.fn(),
      };
    const hips = f.adapter._rootBones.get(f.token)[0].bone;
    const forward = new Vector3(0, 0, 1)
      .transformDirection(f.mesh.matrixWorld)
      .applyQuaternion(hips.getWorldQuaternion(new Quaternion()).invert());
    setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 9, 6)).toBeTruthy();
    const failures = { heading: [], gait: [], jumps: [] };
    const action = f.data.actions.run;
    const duration = action.getClip().duration;
    const delta = 1 / 120;
    for (let frame = 0; frame < 2000 && f.adapter.isMovementInProgress(f.token); frame++) {
      const previous = { ...f.token.world };
      const previousTime = action.time;
      const previousAnimation = f.data.current;
      const rate = action.getEffectiveTimeScale();
      if (redirect && frame === 60)
        expect(f.adapter.requestMoveToGrid(f.token, 5, 6)).toMatchObject({ queued: true });
      stepHumanoid(f, delta);
      const state = f.adapter._movementStates.get(f.token);
      const goal = state?.pathGoal?.world;
      const moved = Math.hypot(f.token.world.x - previous.x, f.token.world.z - previous.z);
      if (goal && moved > 1e-6) {
        const direction = new Vector3(goal.x - f.token.world.x, 0, goal.z - f.token.world.z);
        if (direction.length() > 1e-4) {
          const rendered = forward
            .clone()
            .applyQuaternion(hips.getWorldQuaternion(new Quaternion()));
          rendered.y = 0;
          const alignment = rendered.normalize().dot(direction.normalize());
          if (alignment < 0.9 && failures.heading.length < 3)
            failures.heading.push({
              frame,
              alignment,
              phase: state.phase,
              pendingFacing: state.pendingFacingAngle,
              animation: f.data.current,
              facing: f.token.facingAngle,
              meshYaw: f.mesh.rotation.y,
              world: { ...f.token.world },
              goal: { ...goal },
            });
        }
      }
      if (previousAnimation === 'run' && f.data.current === 'run') {
        const elapsed = action.time - previousTime + (action.time < previousTime ? duration : 0);
        if (Math.abs(elapsed - delta * rate) > 1e-5 && failures.gait.length < 3)
          failures.gait.push({ frame, previousTime, currentTime: action.time, elapsed });
      }
      if (moved > f.data.profile.runSpeed * delta + 1e-4 && failures.jumps.length < 3)
        failures.jumps.push({ frame, moved, phase: state?.phase });
    }
    expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
    expect(failures).toEqual({ heading: [], gait: [], jumps: [] });
    expect(f.token.world).toEqual({ x: redirect ? 5.5 : 9.5, y: 0, z: 6.5 });
  }
);

test('an enlarged run arrives with a fully weighted pose instead of blending through the bind pose', async () => {
  const f = await fixture({ height: 0, animationKeys: ['idle', 'walk', 'run'] });
  f.token.publicSizeMultiplier = 2;
  f.adapter._syncTokenSize(f.token);
  setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
  expect(f.adapter.requestMoveToGrid(f.token, 8, 4)).toBeTruthy();
  for (let frame = 0; frame < 1800 && f.adapter.isMovementInProgress(f.token); frame++)
    stepHumanoid(f);
  expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  let minimumWeight = 1;
  for (let frame = 0; frame < 60; frame++) {
    stepHumanoid(f);
    minimumWeight = Math.min(
      minimumWeight,
      f.data.actions.run.getEffectiveWeight() + f.data.actions.idle.getEffectiveWeight()
    );
    expect(f.token.world).toEqual({ x: 8.5, y: 0, z: 4.5 });
  }
  expect(minimumWeight).toBeGreaterThan(0.995);
});

test('a 4.38-foot Run drop at the captured height scale has an airborne phase', async () => {
  const f = await fixture({ height: 2, high: true, elevationUnit: 0.438 });
  setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
  expect(f.adapter.requestMoveToGrid(f.token, 5, 4)).toBeTruthy();
  const phases = new Set();
  finishHumanoid(f, () => phases.add(f.adapter._movementStates.get(f.token)?.phase));
  expect(phases.has('fall')).toBe(true);
  expect(f.token.world).toEqual({ x: 5.5, y: 0, z: 4.5 });
});

test.each([false, true])('a small step is continuous when descending=%s', async (high) => {
  const f = await fixture({ height: 1, high, elevationUnit: 0.1 });
  setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
  let previousY = f.mesh.position.y;
  let maxJump = 0;
  expect(f.adapter.requestMoveToGrid(f.token, high ? 5 : 6, 4)).toBeTruthy();
  finishHumanoid(f, () => {
    maxJump = Math.max(maxJump, Math.abs(f.mesh.position.y - previousY));
    previousY = f.mesh.position.y;
  });
  expect(maxJump).toBeLessThan(0.02);
  expect(f.token.world.y).toBeCloseTo(high ? 0 : 0.1);
});

test('changing to Walk before a queued vault uses controlled up/down traversal instead', async () => {
  const f = await fixture({ height: 0, elevationUnit: 0.438 });
  f.gm.getTerrainHeight = (x) => (x === 6 ? 1 : 0);
  f.token.gridX = 3;
  f.adapter._syncTokenAndMeshWorld({ token: f.token, mesh: f.mesh }, { x: 3.5, y: 0, z: 4.5 });
  setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
  expect(f.adapter.requestMoveToGrid(f.token, 7, 4)).toBeTruthy();
  for (let frame = 0; frame < 10; frame++) stepHumanoid(f);
  setTokenMovementSettings(f.token, { mode: 'walk' });
  f.adapter.applyMovementStyle(f.token);
  const kinds = new Set();
  finishHumanoid(f, () => {
    const kind = f.adapter._movementStates.get(f.token)?.traversal?.kind;
    if (kind) kinds.add(kind);
  });
  expect(kinds.has('vault')).toBe(false);
  expect(kinds.has('climb-low')).toBe(true);
  expect(kinds.has('lower-low')).toBe(true);
  expect(f.token.world).toEqual({ x: 7.5, y: 0, z: 4.5 });
});

test('a committed vault completes safely after a live switch to Walk', async () => {
  const f = await fixture({ height: 0, elevationUnit: 0.438 });
  f.gm.getTerrainHeight = (x) => (x === 6 ? 1 : 0);
  setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
  f.adapter.requestMoveToGrid(f.token, 7, 4);
  for (let frame = 0; frame < 40; frame++) stepHumanoid(f);
  setTokenMovementSettings(f.token, { mode: 'walk' });
  f.adapter.applyMovementStyle(f.token);
  expect(f.adapter._movementStates.get(f.token).traversal.kind).toBe('vault');
  expect(f.adapter.requestMoveToGrid(f.token, 4, 4)).toMatchObject({ queued: true });
  let furthestX = f.token.world.x;
  finishHumanoid(f, () => {
    furthestX = Math.max(furthestX, f.token.world.x);
  });
  expect(furthestX).toBeCloseTo(7.5);
  expect(f.token.world).toEqual({ x: 4.5, y: 0, z: 4.5 });
  expect(f.token.__ttWorldLock).toBeUndefined();
});

describe.each(CHARACTER_DEFINITIONS.map(({ id }) => id))('%s traversal handoffs', (type) => {
  test('Run carries momentum straight into an already aligned vault', async () => {
    const f = await fixture({ type, height: 0, elevationUnit: 0.402 });
    f.gm.getTerrainHeight = (x) => (x === 6 ? 1 : 0);
    setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 7, 4)).toBeTruthy();
    const initialX = f.token.world.x;
    for (let frame = 0; frame < 12; frame++) stepHumanoid(f);
    expect(f.token.world.x - initialX).toBeGreaterThan(0.03);
  });

  test('Run keeps moving through the approach, vault and continuing route', async () => {
    const f = await fixture({ type, height: 0, elevationUnit: 0.402 });
    f.gm.getTerrainHeight = (x) => (x === 6 ? 1 : 0);
    f.token.gridX = 3;
    f.adapter._syncTokenAndMeshWorld({ token: f.token, mesh: f.mesh }, { x: 3.5, y: 0, z: 4.5 });
    setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 9, 4)).toBeTruthy();
    let previousX = f.token.world.x;
    let pause = 0;
    let longestPause = 0;
    finishHumanoid(f, () => {
      if (f.token.world.x > 4.5 && f.token.world.x < 8.5) {
        pause = Math.abs(f.token.world.x - previousX) < 1e-6 ? pause + 1 / 120 : 0;
        longestPause = Math.max(longestPause, pause);
      }
      previousX = f.token.world.x;
    });
    expect(longestPause).toBeLessThan(0.05);
    expect(f.token.world).toEqual({ x: 9.5, y: 0, z: 4.5 });
  });

  test('Walk does not slide its planted feet through the end of a ledge recovery', async () => {
    const f = await fixture({ type, height: 1, elevationUnit: 0.402 });
    setTokenMovementSettings(f.token, { mode: 'walk', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 6, 4)).toBeTruthy();
    const held = [];
    finishHumanoid(f, () => {
      const motion = f.adapter._movementStates.get(f.token)?.traversal;
      const phase = motion?.phases[motion.index];
      if (
        phase?.key === 'recoverShort' &&
        motion.elapsed >= phase.duration - 0.25 &&
        motion.elapsed <= phase.duration - 0.025
      ) {
        held.push({
          local: motion.sample.feet.map((point) => ({ ...point })),
          world: f.adapter._rootBones.get(f.token)[0].footBones.map((bone) => ({
            x: bone.matrixWorld.elements[12],
            z: bone.matrixWorld.elements[14],
          })),
        });
      }
    });
    expect(held.length).toBeGreaterThan(10);
    const drift = (key) =>
      held[0][key].map((point, index) =>
        Math.hypot(held.at(-1)[key][index].x - point.x, held.at(-1)[key][index].z - point.z)
      );
    expect(Math.min(...drift('local'))).toBeLessThan(0.02);
    expect(Math.min(...drift('world'))).toBeLessThan(0.02);
  });

  test('Walk keeps a supported foot planted while crouching to lower from a ledge', async () => {
    const f = await fixture({ type, height: 1, high: true, elevationUnit: 0.402 });
    setTokenMovementSettings(f.token, { mode: 'walk', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 5, 4)).toBeTruthy();
    let previous;
    let slip = 0;
    let contacts = 0;
    finishHumanoid(f, () => {
      const motion = f.adapter._movementStates.get(f.token)?.traversal;
      const phase = motion?.phases[motion.index];
      if (
        phase?.key !== 'recoverShort' ||
        motion.elapsed < 0.12 ||
        motion.elapsed > phase.duration - 0.025
      ) {
        previous = null;
        return;
      }
      const feet = f.adapter._rootBones.get(f.token)[0].footBones.map((bone) => ({
        x: bone.matrixWorld.elements[12],
        y: bone.matrixWorld.elements[13],
        z: bone.matrixWorld.elements[14],
      }));
      if (previous) {
        const distances = feet.map((point, index) =>
          point.y < 0.427 && previous[index].y < 0.427
            ? Math.hypot(point.x - previous[index].x, point.z - previous[index].z)
            : Infinity
        );
        const planted = Math.min(...distances);
        if (Number.isFinite(planted)) {
          slip += planted;
          contacts++;
        }
      }
      previous = feet;
    });
    expect(contacts).toBeGreaterThan(20);
    expect(slip).toBeLessThan(0.04);
  });

  test('a necessary turn consumes only its own time before traversal continues', async () => {
    const f = await fixture({ type, height: 1, high: true, elevationUnit: 0.402 });
    f.token.facingAngle = Math.PI;
    f.adapter._applyOrientationImmediate(f.token, Math.PI);
    setTokenMovementSettings(f.token, { mode: 'walk', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 5, 4)).toBeTruthy();
    const initialX = f.token.world.x;
    const turn = f.adapter._movementStates.get(f.token).traversal;
    expect(turn.turnDuration).toBeCloseTo(0.18);
    stepHumanoid(f, 0.2);
    expect(f.token.facingAngle).toBeCloseTo(0);
    expect(f.token.world.x).toBeLessThan(initialX - 0.001);
  });

  test('Walk crosses a narrow obstacle with controlled, continuous up/down motion', async () => {
    const f = await fixture({ type, height: 0, elevationUnit: 0.402 });
    f.gm.getTerrainHeight = (x) => (x === 6 ? 1 : 0);
    setTokenMovementSettings(f.token, { mode: 'walk', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 7, 4).cost).toBeCloseTo(18.04);
    const kinds = new Set();
    let previous = { ...f.token.world };
    let jump = 0;
    finishHumanoid(f, () => {
      const kind = f.adapter._movementStates.get(f.token)?.traversal?.kind;
      if (kind) kinds.add(kind);
      jump = Math.max(
        jump,
        Math.hypot(
          f.token.world.x - previous.x,
          f.token.world.y - previous.y,
          f.token.world.z - previous.z
        )
      );
      previous = { ...f.token.world };
      for (const foot of f.adapter._rootBones.get(f.token)[0].footBones) {
        const x = foot.matrixWorld.elements[12];
        if (x > 6.02 && x < 6.98)
          expect(foot.matrixWorld.elements[13]).toBeGreaterThanOrEqual(0.402 - 0.03);
      }
    });
    expect(kinds).toEqual(new Set(['climb-low', 'lower-low']));
    expect(jump).toBeLessThan(0.1);
    expect(f.token.world).toEqual({ x: 7.5, y: 0, z: 4.5 });
    expect(f.token.__ttWorldLock).toBeUndefined();
    expect(f.data.current).toBe('idle');
  });
});

describe.each(CHARACTER_DEFINITIONS.map(({ id }) => id))('%s short authored traversal', (type) => {
  test.each([
    [false, 'walk', 'climb-low'],
    [true, 'walk', 'lower-low'],
    [true, 'run', 'hop-down'],
  ])('uses the correct low-ledge motion from high=%s in %s', async (high, mode, kind) => {
    const f = await fixture({ type, height: 1, high, elevationUnit: 0.438 });
    setTokenMovementSettings(f.token, { mode, speed: 50 });
    const result = f.adapter.requestMoveToGrid(f.token, high ? 5 : 6, 4);
    expect(result.cost).toBeCloseTo(mode === 'run' ? 5 : 5 + 2 * 0.438 * 5);
    expect(f.adapter._movementStates.get(f.token).traversal.kind).toBe(kind);
    let previous = f.token.world.y;
    let jump = 0;
    finishHumanoid(f, () => {
      jump = Math.max(jump, Math.abs(f.token.world.y - previous));
      previous = f.token.world.y;
      for (const foot of f.adapter._rootBones.get(f.token)[0].footBones) {
        if (foot.matrixWorld.elements[12] > 6.02)
          expect(foot.matrixWorld.elements[13]).toBeGreaterThanOrEqual(0.438 - 0.03);
      }
    });
    expect(jump).toBeLessThan(0.06);
    expect(f.token.world).toEqual({ x: high ? 5.5 : 6.5, y: high ? 0 : 0.438, z: 4.5 });
    expect(f.token.__ttWorldLock).toBeUndefined();
    expect(f.data.current).toBe('idle');
  });

  test('vaults completely onto a clear landing without clipping its feet through the box', async () => {
    const f = await fixture({ type, height: 0, elevationUnit: 0.438 });
    f.gm.getTerrainHeight = (x) => (x === 6 ? 1 : 0);
    setTokenMovementSettings(f.token, { mode: 'run', speed: 50 });
    expect(f.adapter.requestMoveToGrid(f.token, 7, 4).cost).toBeCloseTo(14.38);
    expect(f.adapter._movementStates.get(f.token).traversal.kind).toBe('vault');
    let previous = { ...f.token.world };
    let maxJump = 0;
    for (let frame = 0; frame < 3000 && f.adapter.isMovementInProgress(f.token); frame++) {
      stepHumanoid(f);
      const stepDistance = Math.hypot(
        f.token.world.x - previous.x,
        f.token.world.y - previous.y,
        f.token.world.z - previous.z
      );
      maxJump = Math.max(maxJump, stepDistance);
      previous = { ...f.token.world };
      for (const foot of f.adapter._rootBones.get(f.token)[0].footBones) {
        const x = foot.matrixWorld.elements[12],
          y = foot.matrixWorld.elements[13];
        if (x > 6.02 && x < 6.98) expect(y).toBeGreaterThanOrEqual(0.438 - 0.025);
      }
    }
    expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
    expect(maxJump).toBeLessThan(0.1);
    expect(f.token.world).toEqual({ x: 7.5, y: 0, z: 4.5 });
    expect(f.token.__ttWorldLock).toBeUndefined();
  });
});
