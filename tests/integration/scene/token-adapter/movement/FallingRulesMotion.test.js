import * as three from 'three';
import { DEFAULT_CHARACTER_ID } from '../../../../../src/config/CharacterCatalog.js';
import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import {
  linkTokenCharacter,
  setTokenMovementSettings,
} from '../../../../../src/entities/creatures/TokenMovement.js';
import { connectCharacterServices } from '../../../../../src/ui/characters/characterServices.js';
import data from '../../../../../assets/data/srd2014.json';
import { GameErrors } from '../../../../../src/utils/error/ErrorHandler.js';
import * as dice from '../../../../../src/systems/dice/dice.js';
import { TerrainEngine } from '../../../../../src/terrain/TerrainEngine.js';
import {
  createHumanoidFixture,
  humanoidBounds,
  humanoidBodyHeading,
  installHumanoidAssetFiles,
  stepHumanoid,
  testedHumanoidTypes,
} from '../../../../helpers/humanoid-fixture.js';

let restoreFiles;
let diceSpy;
let diceValue;
const realRoll = dice.rollDiceExpression;
const errorSpies = [];
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
beforeEach(() => {
  localStorage.clear();
  diceValue = 0.5;
  diceSpy = jest
    .spyOn(dice, 'rollDiceExpression')
    .mockImplementation((request) => realRoll(request, { random: () => diceValue }));
});
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    f.services?.falling.dispose();
    f.adapter.disposeMovementRange();
  }
  diceSpy.mockRestore();
  for (const spy of errorSpies.splice(0)) spy.mockRestore();
  document.body.replaceChildren();
});
afterAll(() => restoreFiles());

async function setup(type = 'mannequin', levels = 9) {
  const f = await createHumanoidFixture({ type, height: 0, elevationUnit: 0.3 });
  fixtures.push(f);
  f.gm.getTerrainHeight = (x) => (x <= 4 ? levels : 0);
  f.token.gridX = 3;
  f.token.gridY = 3;
  f.adapter._syncTokenAndMeshWorld(
    { token: f.token, mesh: f.mesh },
    { x: 3.5, y: levels * 0.3, z: 3.5 }
  );
  f.mesh.updateMatrixWorld(true);
  f.library = new CharacterLibrary({
    ruleset: '2014',
    storage: localStorage,
    catalog: data.entries,
    classes: data.classes,
  });
  const id = f.library.create(type);
  f.library.edit(id, { hp: { max: 100, current: 100 }, speed: 30 });
  linkTokenCharacter(f.token, f.library, id);
  f.services = connectCharacterServices(f.gm, {
    library: f.library,
    catalog: { ruleset: '2014', classes: data.classes },
  });
  setTokenMovementSettings(f.token, { mode: 'run' });
  return f;
}

async function until(f, predicate, observe = () => {}, limit = 2400) {
  for (let frame = 0; frame < limit && !predicate(); frame++) {
    stepHumanoid(f, 1 / 30);
    await Promise.resolve();
    observe();
  }
  expect(predicate()).toBe(true);
}

async function finish(f, observe = () => {}) {
  await until(f, () => !f.adapter.isMovementInProgress(f.token), observe);
  for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 30);
}

test.each(
  testedHumanoidTypes.filter((type) => [DEFAULT_CHARACTER_ID, 'quaternius-puglin'].includes(type))
)(
  '%s: a real ledge fall resolves HP after landing presentation, stops the route and stands for half movement',
  async (type) => {
    const f = await setup(type);
    const idleHeight = humanoidBounds(f).getSize(new f.gm.threeSceneManager.three.Vector3()).y;
    f.services.combat.startTurn(f.token);
    const request = f.adapter.requestMoveToGrid(f.token, 9, 3);
    expect(request.cost).toBe(30);
    const rolls = [];
    diceSpy.mockImplementation((request) => {
      const action = f.data.actions.proneLanding;
      rolls.push({
        world: { ...f.token.world },
        time: action.time,
        duration: action.getClip().duration,
      });
      return realRoll(request, { random: () => diceValue });
    });
    let unresolvedLandingFrames = 0;
    let landingHeading = null;
    await finish(f, () => {
      if (f.data.current === 'proneLanding') {
        const action = f.data.actions.proneLanding;
        if (action.time < action.getClip().duration - 1e-3) {
          unresolvedLandingFrames++;
          expect(f.library.get(f.token.characterSheetId).hp.current).toBe(100);
          expect(rolls).toHaveLength(0);
        }
        if (action.time >= action.getClip().duration - 0.1) landingHeading = humanoidBodyHeading(f);
      }
    });
    expect(unresolvedLandingFrames).toBeGreaterThan(0);
    expect(rolls).toHaveLength(1);
    expect(rolls[0].world).toEqual({ x: 5.5, y: 0, z: 3.5 });
    expect(rolls[0].time).toBeGreaterThanOrEqual(rolls[0].duration - 1e-3);
    expect(f.token.world).toEqual({ x: 5.5, y: 0, z: 3.5 });
    expect(f.library.get(f.token.characterSheetId)).toMatchObject({
      hp: { current: 96 },
      conditions: ['prone'],
      lastFall: { dice: 1, damage: 4 },
    });
    expect(f.library.get(f.token.characterSheetId).lastFall.distanceFeet).toBeCloseTo(13.5, 8);
    expect(f.data.current).toBe('prone');
    expect(landingHeading).not.toBeNull();
    expect(landingHeading.angleTo(humanoidBodyHeading(f))).toBeLessThan(Math.PI / 18);
    expect(f.token.facingAngle).toBeCloseTo(0);
    const proneBounds = humanoidBounds(f);
    expect(proneBounds.min.y).toBeCloseTo(0, 2);
    if (type === 'quaternius-puglin') {
      const skeleton = f.skins[0].skeleton;
      const head = skeleton.getBoneByName('mixamorigHead').getWorldPosition(new three.Vector3());
      const feet = skeleton
        .getBoneByName('mixamorigLeftToeBase')
        .getWorldPosition(new three.Vector3())
        .add(skeleton.getBoneByName('mixamorigRightToeBase').getWorldPosition(new three.Vector3()))
        .multiplyScalar(0.5);
      const body = head.sub(feet);
      expect(Math.abs(body.y)).toBeLessThan(body.length() * 0.5);
      expect(proneBounds.max.y).toBeLessThan(idleHeight);
    } else {
      expect(proneBounds.max.y).toBeLessThan(idleHeight * 0.65);
    }
    for (let frame = 0; frame < 90; frame++) stepHumanoid(f, 1 / 30);
    expect(f.data.current).toBe('prone');
    expect(f.services.combat.status(f.token)).toMatchObject({
      movement: { spent: 10, remaining: 20 },
      actions: 1,
      bonusActions: 1,
      reactions: 1,
    });
    const placement = f.adapter.getStablePlacement(f.token);
    const combat = f.services.combat.snapshot();
    await f.adapter.restoreStablePlacement(f.token, placement);
    f.services.combat.restore(combat, [f.token]);
    expect(f.data.current).toBe('prone');
    await f.services.falling.stand(f.token);
    expect(f.data.current).toBe('standUp');
    await finish(f);
    expect(f.data.current).toBe('idle');
    expect(f.token.world).toEqual({ x: 5.5, y: 0, z: 3.5 });
    expect(f.services.combat.status(f.token)).toMatchObject({
      movement: { spent: 25, remaining: 5 },
      actions: 1,
      bonusActions: 1,
      reactions: 1,
    });
    expect(f.library.get(f.token.characterSheetId).conditions).not.toContain('prone');
  },
  30000
);

test.each([
  ['mannequin', 'x', 'wall'],
  ['quaternius-elf-female', 'x', 'wall'],
  ['mannequin', 'z', 'wall'],
  ['quaternius-elf-female', 'z', 'wall'],
  ['mannequin', 'corner', 'wall'],
  ['quaternius-elf-female', 'x', 'cover'],
])(
  '%s: a prone landing beside %s %s keeps the animated body outside the building',
  async (type, side, source) => {
    const f = await setup(type, 0);
    f.gm.terrainEngine = new TerrainEngine(f.gm.cols, f.gm.rows);
    const axes = side === 'corner' ? ['x', 'z'] : [side];
    const covers = [];
    for (const axis of axes) {
      const bounds =
        axis === 'x'
          ? { min: { x: 20, y: 0, z: 0 }, max: { x: 21, y: 30, z: 40 } }
          : { min: { x: 0, y: 0, z: 20 }, max: { x: 60, y: 30, z: 21 } };
      if (source === 'wall') f.gm.terrainEngine.addVolume({ id: `landing-wall-${axis}`, bounds });
      else
        covers.push({
          min: { x: bounds.min.x / 5, y: bounds.min.y / 5, z: bounds.min.z / 5 },
          max: { x: bounds.max.x / 5, y: bounds.max.y / 5, z: bounds.max.z / 5 },
        });
    }
    if (covers.length)
      f.gm.placeableMeshPool = { _revision: 0, targetingCoverBounds: () => covers };
    const origin = { x: axes.includes('x') ? 3.8 : 3.5, y: 3.4, z: axes.includes('z') ? 3.8 : 3.5 };
    const angle = side === 'corner' ? -Math.PI / 4 : side === 'x' ? 0 : -Math.PI / 2;
    f.token.gridX = 3;
    f.token.gridY = 3;
    f.adapter._syncTokenAndMeshWorld({ token: f.token, mesh: f.mesh }, origin);
    f.token.facingAngle = angle;
    f.adapter._applyOrientationImmediate(f.token, angle);
    f.library.edit(f.token.characterSheetId, { fallTraits: { flySpeed: 60 } });
    f.token.flightActive = true;
    await f.adapter.applyFlightCommand(f.token, 'drop');
    await finish(f);
    expect(f.library.get(f.token.characterSheetId).conditions).toContain('prone');
    expect(f.token.world.x).toBeCloseTo(origin.x, 7);
    expect(f.token.world.z).toBeCloseTo(origin.z, 7);
    expect(f.token.world.y).toBeCloseTo(0, 7);
    expect(f.token.facingAngle).toBeCloseTo(angle, 7);
    expect(f.library.get(f.token.characterSheetId).lastFall.distanceFeet).toBeCloseTo(17, 7);
    for (const axis of axes) expect(humanoidBounds(f).max[axis]).toBeLessThanOrEqual(4.001);
    if (covers.length) {
      covers[0].min.x = 3.9;
      f.gm.placeableMeshPool._revision++;
      for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 30);
      expect(humanoidBounds(f).max.x).toBeLessThanOrEqual(3.901);
      expect(f.token.world.x).toBeCloseTo(origin.x, 7);
    }
    if (type === 'mannequin' && side === 'x') {
      f.token.facingAngle = Math.PI;
      f.adapter._applyOrientationImmediate(f.token, Math.PI);
      f.adapter._neutralizeRootMotion(f.token);
      f.mesh.updateMatrixWorld(true);
      const visualStart = f.mesh.position.x;
      f.gm.playerInput = { movementMetric: () => 'physical', movementAllowance: () => 30 };
      const crawl = f.adapter.requestMoveToSurface(f.token, {
        kind: 'floor',
        point: { x: 2.8, y: 0, z: origin.z },
        normal: { x: 0, y: 1, z: 0 },
      });
      expect(crawl.cost).toBeCloseTo(10, 7);
      await until(f, () => f.token.world.x < origin.x - 0.05);
      expect(f.mesh.position.x).toBeLessThan(visualStart);
      await finish(f);
      expect(f.token.world.x).toBeCloseTo(2.8, 7);
      expect(humanoidBounds(f).max.x).toBeLessThanOrEqual(4.001);
    }
    const resting = { ...f.token.world };
    await f.services.falling.stand(f.token);
    await finish(f);
    expect(f.data.current).toBe('idle');
    expect(f.mesh.userData.__ttProneClearanceOffset).toBeUndefined();
    expect(f.token.world).toEqual(resting);
  },
  60000
);

test('Slow Fall pauses at the ledge, doubles airborne animation time and softens landing even with damage left', async () => {
  diceValue = 0.99;
  const f = await setup('mannequin', 28);
  f.library.edit(f.token.characterSheetId, { classId: 'monk', level: 4 });
  f.services.combat.startTurn(f.token);
  f.adapter.requestMoveToGrid(f.token, 9, 3);
  await until(f, () => !!document.querySelector('.sheet-fall-prompt'));
  const held = { ...f.token.world };
  for (let frame = 0; frame < 90; frame++) stepHumanoid(f, 1 / 30);
  expect(f.token.world).toEqual(held);
  expect(f.library.get(f.token.characterSheetId).hp.current).toBe(100);
  [...document.querySelectorAll('.sheet-fall-prompt button')]
    .find((button) => button.textContent === 'Use Slow Fall (reaction)')
    .click();
  await until(f, () => f.adapter._movementStates.get(f.token)?.phase === 'fall');
  const state = f.adapter._movementStates.get(f.token);
  expect(state.fallTrajectory.duration).toBeCloseTo(2 * Math.sqrt((2 * 42) / 32.174), 4);
  expect(f.data.actions.fallLoop.getEffectiveTimeScale()).toBeLessThan(
    f.data.profile.fallLoopTimeScale
  );
  let soft = false;
  await finish(f, () => {
    const state = f.adapter._movementStates.get(f.token);
    if (state?.phase === 'fall' && state.fallMode === 'landing') {
      expect(state.fallLandingKey).toBe('fall');
      expect(f.data.current).toBe(state.fallLandingKey);
      expect(f.data.actions[state.fallLandingKey].getEffectiveTimeScale()).toBeCloseTo(0.7);
      expect(f.library.get(f.token.characterSheetId).hp.current).toBe(100);
      soft = true;
    }
  });
  expect(soft).toBe(true);
  expect(f.library.get(f.token.characterSheetId)).toMatchObject({
    hp: { current: 96 },
    conditions: ['prone'],
    lastFall: { rawDamage: 24, reduction: 20, damage: 4 },
  });
  expect(f.services.combat.status(f.token)).toMatchObject({
    actions: 1,
    bonusActions: 1,
    reactions: 0,
  });
}, 30000);

test.each([
  {
    type: 'mannequin',
    axis: 'x',
    goal: { x: 6, y: 3 },
    landing: { x: 5.5, y: 0, z: 3.5 },
  },
  {
    type: 'quaternius-elf-female',
    axis: 'z',
    goal: { x: 3, y: 6 },
    landing: { x: 3.5, y: 0, z: 5.5 },
  },
])(
  '$type: a crawling creature falling along $axis never gets a free upright landing or stand',
  async ({ type, axis, goal, landing }) => {
    const inputErrors = jest.spyOn(GameErrors, 'input');
    const stateErrors = jest.spyOn(GameErrors, 'gameState');
    errorSpies.push(inputErrors, stateErrors);
    const f = await setup(type);
    f.gm.getTerrainHeight = (x, z) => ((axis === 'x' ? x : z) <= 4 ? 9 : 0);
    f.library.edit(f.token.characterSheetId, { conditions: ['prone'] });
    f.adapter.syncProneState(f.token);
    f.services.combat.startTurn(f.token);
    expect(f.adapter.requestMoveToGrid(f.token, goal.x, goal.y).cost).toBe(30);
    await finish(f, () => {
      expect(f.data.current).not.toBe('proneLanding');
      expect(f.library.get(f.token.characterSheetId).conditions).toContain('prone');
    });
    expect(
      [...inputErrors.mock.calls, ...stateErrors.mock.calls].map(([error]) => error.message)
    ).toEqual([]);
    expect(f.token.world).toEqual(landing);
    expect(f.data.current).toBe('prone');
    expect(f.library.get(f.token.characterSheetId)).toMatchObject({
      hp: { current: 96 },
      conditions: ['prone'],
      lastFall: { damage: 4 },
    });
    const placement = f.adapter.getStablePlacement(f.token);
    expect(placement.pose).toMatchObject({ kind: 'ground', world: landing });
    await f.adapter.restoreStablePlacement(f.token, placement);
    for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 30);
    expect(f.token.world).toEqual(landing);
    expect(f.data.current).toBe('prone');
    expect(humanoidBounds(f).min.y).toBeCloseTo(0, 2);
    expect(diceSpy).toHaveBeenCalledTimes(1);
    expect(f.services.combat.status(f.token).movement.spent).toBe(20);
  },
  30000
);

test.each([
  ['southeast', { x: 3, y: 3 }, { x: 4, y: 4 }, (x, y) => x + y <= 7],
  ['northwest', { x: 6, y: 6 }, { x: 5, y: 5 }, (x, y) => x + y >= 11],
  ['northeast', { x: 3, y: 6 }, { x: 4, y: 5 }, (x, y) => x - y <= -2],
  ['southwest', { x: 6, y: 3 }, { x: 5, y: 4 }, (x, y) => x - y >= 2],
])(
  'an irregular diagonal %s ledge applies one fall at the supported landing',
  async (_, start, goal, high) => {
    const f = await setup();
    f.gm.getTerrainHeight = (x, y) => (high(x, y) ? 9 : 0);
    f.token.gridX = start.x;
    f.token.gridY = start.y;
    f.adapter._syncTokenAndMeshWorld(
      { token: f.token, mesh: f.mesh },
      { x: start.x + 0.5, y: 2.7, z: start.y + 0.5 }
    );
    f.services.combat.startTurn(f.token);

    expect(f.adapter.requestMoveToGrid(f.token, goal.x, goal.y).cost).toBe(10);
    await finish(f);

    expect(f.token.world).toEqual({ x: goal.x + 0.5, y: 0, z: goal.y + 0.5 });
    expect(f.library.get(f.token.characterSheetId)).toMatchObject({
      hp: { current: 96 },
      conditions: ['prone'],
      lastFall: { dice: 1, damage: 4 },
    });
    expect(f.library.get(f.token.characterSheetId).lastFall.distanceFeet).toBeCloseTo(13.5, 8);
    expect(f.services.combat.status(f.token).movement.spent).toBe(10);
  },
  30000
);

test.each([
  ['northeast', { x: 3, y: 6 }, { x: 4, y: 5 }, { x: 4, y: 6 }, (x, y) => x - y <= -3],
  ['southwest', { x: 6, y: 3 }, { x: 5, y: 4 }, { x: 5, y: 3 }, (x, y) => x - y >= 3],
])(
  'an earlier %s drop stops the route at the actual damaging landing',
  async (_, start, goal, landing, high) => {
    const f = await setup();
    f.gm.getTerrainHeight = (x, y) => (high(x, y) ? 9 : 0);
    f.token.gridX = start.x;
    f.token.gridY = start.y;
    f.adapter._syncTokenAndMeshWorld(
      { token: f.token, mesh: f.mesh },
      { x: start.x + 0.5, y: 2.7, z: start.y + 0.5 }
    );
    f.services.combat.startTurn(f.token);

    expect(f.adapter.requestMoveToGrid(f.token, goal.x, goal.y).cost).toBe(10);
    await finish(f);

    expect(f.token.world).toEqual({ x: landing.x + 0.5, y: 0, z: landing.y + 0.5 });
    expect(f.library.get(f.token.characterSheetId)).toMatchObject({
      hp: { current: 96 },
      conditions: ['prone'],
      lastFall: { dice: 1, damage: 4 },
    });
    expect(f.services.combat.status(f.token).movement.spent).toBe(5);
  },
  30000
);

test('a redirect during an irregular diagonal fall waits for contact and uses the latest target', async () => {
  const f = await setup('mannequin', 4);
  f.gm.getTerrainHeight = (x, y) => (x + y <= 7 ? 4 : 0);
  f.services.combat.startTurn(f.token);
  expect(f.adapter.requestMoveToGrid(f.token, 7, 7)).toBeTruthy();
  await until(f, () => f.adapter._movementStates.get(f.token)?.phase === 'fall');
  const landing = { ...f.adapter._movementStates.get(f.token).activeStep.targetWorld };

  expect(f.adapter.requestMoveToGrid(f.token, 7, 3)).toMatchObject({ queued: true });
  expect(f.adapter.requestMoveToGrid(f.token, 5, 6)).toMatchObject({ queued: true });
  let airborneSamples = 0;
  await finish(f, () => {
    if (f.adapter._movementStates.get(f.token)?.phase === 'fall' && f.token.world.y > 0) {
      expect(f.adapter._movementStates.get(f.token).activeStep.targetWorld).toEqual(landing);
      airborneSamples++;
    }
  });

  expect(airborneSamples).toBeGreaterThan(0);
  expect(f.token.world).toEqual({ x: 5.5, y: 0, z: 6.5 });
  expect(f.library.get(f.token.characterSheetId)).toMatchObject({
    hp: { current: 100 },
    conditions: [],
  });
  expect(f.services.combat.status(f.token).movement.spent).toBe(20);
}, 30000);

test('a redirect after a damaging diagonal fall continues prone with the remaining movement', async () => {
  const f = await setup();
  f.gm.getTerrainHeight = (x, y) => (x + y <= 7 ? 9 : 0);
  f.services.combat.startTurn(f.token);
  expect(f.adapter.requestMoveToGrid(f.token, 7, 7)).toBeTruthy();
  await until(f, () => f.adapter._movementStates.get(f.token)?.phase === 'fall');

  expect(f.adapter.requestMoveToGrid(f.token, 4, 5)).toMatchObject({ queued: true });
  await finish(f);

  expect(f.token.world).toEqual({ x: 4.5, y: 0, z: 5.5 });
  expect(f.library.get(f.token.characterSheetId)).toMatchObject({
    hp: { current: 96 },
    conditions: ['prone'],
    lastFall: { dice: 1, damage: 4 },
  });
  expect(f.services.combat.status(f.token).movement.spent).toBe(20);
}, 30000);
