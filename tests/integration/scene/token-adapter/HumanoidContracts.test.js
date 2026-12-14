import {
  DEFAULT_CHARACTER_ID,
  CHARACTER_DEFINITIONS,
  normalizeCreatureType,
} from '../../../../src/config/CharacterCatalog.js';
import {
  MANUAL_ACTIONS,
  HUMANOID_ANIMATIONS,
} from '../../../../src/config/HumanoidActionCatalog.js';
import { TOKEN_3D_MODELS } from '../../../../src/config/token-adapter/MannequinConfig.js';
import { CREATURE_SCALES } from '../../../../src/config/GameConstants.js';
import { getTokenCommand } from '../../../../src/config/TokenCommandConfig.js';
import { GameValidators } from '../../../../src/utils/Validation.js';
import { GameErrors } from '../../../../src/utils/error/ErrorHandler.js';
import { createCreature } from '../../../../src/entities/creatures/CreatureFactory.js';
import { getCreatureTypeLabel } from '../../../../src/entities/creatures/creatureHelpers.js';
import { setTokenMovementSettings } from '../../../../src/entities/creatures/TokenMovement.js';
import { applyTokenCommand } from '../../../../src/core/game-manager/internals/tokenCommands.js';
import {
  HUMANOID_HIPS,
  cloneHumanoidRig,
  normalizeQuaterniusRig,
} from '../../../../src/scene/token-adapter/HumanoidRig.js';
import { Token3DAdapter } from '../../../../src/scene/Token3DAdapter.js';
import {
  createHumanoidFixture,
  finishHumanoid,
  handPositions,
  humanoidBounds,
  installHumanoidAssetFiles,
  stepHumanoid,
  testedHumanoidTypes,
  wallSurface,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
let fixtures;

beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
beforeEach(() => {
  fixtures = [];
});
afterEach(() => {
  for (const fixture of fixtures) fixture.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

async function fixture(options) {
  const created = await createHumanoidFixture(options);
  fixtures.push(created);
  return created;
}

test('one character definition drives validation, generic creation, labels and model registration', () => {
  expect(Object.keys(CREATURE_SCALES)).toEqual(CHARACTER_DEFINITIONS.map(({ id }) => id));
  for (const character of CHARACTER_DEFINITIONS) {
    const creature = createCreature(character.id);
    expect(creature.type).toBe(character.id);
    expect(creature.sprite).toBeNull();
    expect(GameValidators.creatureType(character.id).isValid).toBe(true);
    expect(getCreatureTypeLabel(character.id)).toBe(character.label);
    expect(TOKEN_3D_MODELS[character.id].path).toBe(character.model.path);
    for (const alias of character.aliases) {
      expect(normalizeCreatureType(alias)).toBe(character.id);
      expect(createCreature(alias).type).toBe(character.id);
      expect(TOKEN_3D_MODELS[alias]).toBe(TOKEN_3D_MODELS[character.id]);
    }
  }
});

test('one action definition supplies the menu, clip and playback metadata without replacing Rumba', () => {
  expect(new Set(MANUAL_ACTIONS.map(({ id }) => id)).size).toBe(MANUAL_ACTIONS.length);
  for (const action of MANUAL_ACTIONS) {
    expect(getTokenCommand(action.id)).toBe(action);
    if (action.animation) {
      expect(HUMANOID_ANIMATIONS[action.animation.key].path).toBe(action.animation.path);
    }
  }
  expect(HUMANOID_ANIMATIONS.jump.path).toContain('Rumba Dancing');
  expect(HUMANOID_ANIMATIONS.actionJump.path).toContain('Jumping.fbx');
});

test('a cold character loads eager animations in bounded parallel batches', async () => {
  const loader = three.FileLoader.prototype.load;
  const original = loader.getMockImplementation();
  const names = [
    'Standing Idle.fbx',
    'Walking.fbx',
    'running.fbx',
    'Run Backward.fbx',
    'Sprint.fbx',
  ];
  const started = [];
  let release;
  let idleStarted;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const firstAnimation = new Promise((resolve) => {
    idleStarted = resolve;
  });
  let idleRequests = 0;
  loader.mockImplementation(function (url, onLoad, onProgress, onError) {
    const name = decodeURIComponent(url).split(/[\\/]/).at(-1);
    if (name === names[0] && ++idleRequests === 1)
      return original.call(this, url, onLoad, onProgress, onError);
    if (!names.includes(name)) return original.call(this, url, onLoad, onProgress, onError);
    started.push(name);
    if (name === names[0]) idleStarted();
    void gate.then(() => original.call(this, url, onLoad, onProgress, onError));
  });
  const creating = createHumanoidFixture({
    type: 'mannequin',
    animationKeys: ['idle', 'walk', 'run', 'runBackward', 'sprint'],
    warmupFrames: 0,
  });
  try {
    await firstAnimation;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toEqual(expect.arrayContaining(names.slice(0, 4)));
    expect(started).not.toContain('Sprint.fbx');
  } finally {
    release();
    try {
      const created = await creating;
      fixtures.push(created);
      expect(created.adapter.hasAnimation(created.token, 'sprint')).toBe(true);
    } finally {
      loader.mockImplementation(original);
    }
  }
});

test('a failed eager animation reports the error and a later character load can retry', async () => {
  const f = await fixture({ type: 'mannequin', animationKeys: ['idle'], warmupFrames: 0 });
  const { adapter, gm } = f;
  const token = {
    id: 'retry-character',
    type: 'mannequin',
    gridX: 4,
    gridY: 4,
    facingAngle: 0,
    world: { x: 4.5, y: 0, z: 4.5 },
    movementSettings: { speed: 30, mode: 'walk', type: 'default' },
  };
  gm.placedTokens.push(token);
  adapter._animationClipCache.clear();
  adapter._animationSourceCache.clear();
  const loader = three.FileLoader.prototype.load;
  const original = loader.getMockImplementation();
  const errors = jest.spyOn(GameErrors, 'rendering').mockImplementation(() => {});
  const definition = TOKEN_3D_MODELS.mannequin;
  const animations = definition.animations;
  definition.animations = Object.fromEntries(
    ['idle', 'walk', 'run', 'runBackward', 'sprint'].map((key) => [key, animations[key]])
  );
  let unavailable = true;
  loader.mockImplementation(function (url, onLoad, onProgress, onError) {
    if (unavailable && decodeURIComponent(url).endsWith('/Walking.fbx')) {
      queueMicrotask(() => onError(new Error('Fixture animation unavailable')));
      return;
    }
    return original.call(this, url, onLoad, onProgress, onError);
  });
  try {
    expect(await adapter.onTokenAdded(token)).toBeNull();
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/Walking\.fbx/) }),
      expect.objectContaining({ operation: 'create3DToken', tokenId: token.id })
    );
    expect(token.__threeMesh).toBeUndefined();
    unavailable = false;
    expect(await adapter.onTokenAdded(token)).toBeTruthy();
    expect(adapter.hasAnimation(token, 'walk')).toBe(true);
    expect(adapter.hasAnimation(token, 'run')).toBe(true);
  } finally {
    definition.animations = animations;
    loader.mockImplementation(original);
    errors.mockRestore();
    adapter.onTokenRemoved(token);
  }
});

(process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE ? test : test.skip)(
  'revoking protected character access during preparation prevents placement',
  async () => {
    const f = await fixture({ type: 'quaternius-elf-female', animationKeys: ['idle'] });
    const cache = f.gm.modelAssetCache;
    const load = cache.loadProtectedGltf.bind(cache);
    let allowed = true;
    let version = 1;
    let started;
    let release;
    const loading = new Promise((resolve) => {
      started = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    cache.hasProtectedAssetKeyProvider = () => allowed;
    Object.defineProperty(cache, 'protectedAccessVersion', { get: () => version });
    cache.loadProtectedGltf = async (...args) => {
      const gltf = await load(...args);
      started();
      await gate;
      return gltf;
    };
    f.adapter._modelCache = new Map();
    const pending = f.adapter.prepareTokenAppearance('quaternius-elf-female');
    await loading;
    allowed = false;
    version++;
    release();
    await expect(pending).rejects.toThrow(/access changed/i);
  },
  120000
);

test('the actual mannequin body is precisely selectable after model setup', async () => {
  const f = await fixture({ type: 'mannequin', height: 0 });
  f.mesh.updateMatrixWorld(true);
  const skin = f.skins[0];
  const points = [0, 1, 2].map((vertex) =>
    skin
      .getVertexPosition(
        skin.geometry.index ? skin.geometry.index.getX(vertex) : vertex,
        new three.Vector3()
      )
      .applyMatrix4(skin.matrixWorld)
  );
  const target = points[0]
    .clone()
    .add(points[1])
    .add(points[2])
    .multiplyScalar(1 / 3);
  const normal = points[1]
    .clone()
    .sub(points[0])
    .cross(points[2].clone().sub(points[0]))
    .normalize();
  const ray = new three.Raycaster(
    target.clone().addScaledVector(normal, 0.02),
    normal.clone().negate()
  );
  expect(f.adapter.pickTokenByRay(ray, { precise: true })?.token.id).toBe(f.token.id);
});

test('unsupported and independent same-named rigs fail explicitly', () => {
  expect(() => cloneHumanoidRig(new three.Group(), three)).toThrow(/missing required/);
  const root = new three.Group();
  for (let i = 0; i < 2; i++) {
    const bone = new three.Bone();
    bone.name = 'mixamorigHips';
    root.add(bone);
  }
  expect(() => cloneHumanoidRig(root, three)).toThrow(/Ambiguous humanoid bone/);
});

test('a Quaternius skeleton maps to the shared humanoid contract and uses its pelvis for motion', () => {
  const container = new three.Group();
  const bone = (name, parent) => {
    const node = new three.Bone();
    node.name = name;
    parent.add(node);
    return node;
  };
  const root = bone('root', container);
  const pelvis = bone('pelvis', root);
  const spine = bone('spine_03', bone('spine_02', bone('spine_01', pelvis)));
  bone('Head', bone('neck_01', spine));
  for (const side of ['l', 'r']) {
    bone(
      `hand_${side}`,
      bone(`lowerarm_${side}`, bone(`upperarm_${side}`, bone(`clavicle_${side}`, spine)))
    );
    bone(`ball_${side}`, bone(`foot_${side}`, bone(`calf_${side}`, bone(`thigh_${side}`, pelvis))));
  }
  normalizeQuaterniusRig(container);
  expect(cloneHumanoidRig(container, three).skeleton.getBoneByName(HUMANOID_HIPS)).toBeTruthy();
  container.userData.__ttMotionRootName = HUMANOID_HIPS;
  const token = { id: 'mapped-root' };
  const adapter = new Token3DAdapter({});
  adapter._registerRootBones(token, container);
  expect(adapter._rootBones.get(token)[0].bone).toBe(pelvis);
  const duplicate = bone('pelvis', container);
  expect(() => normalizeQuaterniusRig(container)).toThrow(/Ambiguous humanoid bone/);
  expect(duplicate.name).toBe('pelvis');
});

describe.each(testedHumanoidTypes.map((id) => [id]))('%s actual-rig contract', (type) => {
  test('has grounded feet, a one-square footprint and the complete shared locomotion family', async () => {
    const f = await fixture({ type });
    const bounds = humanoidBounds(f);
    expect(Math.abs(bounds.min.y - f.token.world.y)).toBeLessThan(0.015);
    expect(bounds.max.y - bounds.min.y).toBeGreaterThan(0.8);
    expect(bounds.max.y - bounds.min.y).toBeLessThan(1.05);
    for (const key of [
      'idle',
      'walk',
      'walkBackward',
      'run',
      'runBackward',
      'drunkWalk',
      'drunkWalkBackward',
      'drunkRunForward',
      'drunkRunBackward',
      'climb',
      'climbWall',
      'climbWallDown',
      'climbRecover',
      'ledgeHang',
      'fall',
      'fallLoop',
      'hardLanding',
      'fallToRoll',
    ])
      expect(f.adapter.hasAnimation(f.token, key)).toBe(true);
    const collider = f.mesh.userData.__ttSelectionCollider;
    expect(collider.geometry.parameters.radiusTop).toBeCloseTo(0.46);
    expect(collider.geometry.parameters.radiusBottom).toBeCloseTo(0.46);
    if (type !== 'mannequin') {
      expect(
        f.skins.some((skin) => [].concat(skin.material).some((material) => material.map))
      ).toBe(true);
    }
  });

  test('preserves movement allowance, real-time style changes and exact flat-grid arrival', async () => {
    const f = await fixture({ type, height: 0 });
    const { adapter, token } = f;
    setTokenMovementSettings(token, { speed: 10 });
    expect(adapter.requestMoveToGrid(token, 2, 4)).toBeNull();
    expect(adapter.requestMoveToGrid(token, 3, 4).cost).toBe(10);
    expect(adapter.requestMoveToGrid(token, 4, 4)).toMatchObject({ queued: true });
    for (let frame = 0; frame < 20; frame++) stepHumanoid(f);
    setTokenMovementSettings(token, { mode: 'run', type: 'drunk' });
    adapter.applyMovementStyle(token);
    const keys = new Set();
    finishHumanoid(f, () => {
      const key = adapter._movementStates.get(token)?.loopActionKey;
      if (key) keys.add(key);
    });
    expect(keys.has('drunkRunForward')).toBe(true);
    expect(token.world).toEqual({ x: 4.5, y: 0, z: 4.5 });
    expect([token.gridX, token.gridY]).toEqual([4, 4]);
    expect(token.__ttWorldLock).toBeUndefined();
    expect(Math.abs(humanoidBounds(f).min.y)).toBeLessThan(0.025);
  });

  test('charges double vertical distance, holds still and resumes up/down without a pose jump', async () => {
    const f = await fixture({ type, height: 40 });
    const { adapter, token, data } = f;
    setTokenMovementSettings(token, { speed: 50 });
    expect(adapter.requestMoveToSurface(token, wallSurface(2)).cost).toBe(25);
    finishHumanoid(f);
    const held = handPositions(f);
    for (let frame = 0; frame < 120; frame++) stepHumanoid(f);
    expect(handPositions(f).every((hand, i) => hand.distanceTo(held[i]) < 1e-8)).toBe(true);
    expect(adapter.requestMoveToSurface(token, wallSurface(7.1))).toBeNull();
    expect(adapter.requestMoveToSurface(token, wallSurface(7)).cost).toBe(50);
    finishHumanoid(f);
    expect(token.world.y).toBeCloseTo(7);
    expect(adapter.isWallAttached(token)).toBe(true);
    expect(adapter.requestMoveToSurface(token, wallSurface(6)).cost).toBeCloseTo(10, 8);
    finishHumanoid(f);
    expect(token.world.y).toBeCloseTo(6);
    expect(data.current).toBe('climbWallDown');
    await expect(applyTokenCommand(f.gm, token, 'action-wave')).rejects.toThrow(/movement|climb/);
    expect(token.quickCommand).toBeUndefined();
  });

  test('hangs with both hands at the lip, then finishes on top rather than stopping mid-crouch', async () => {
    const f = await fixture({ type, high: true });
    const { adapter, token, data } = f;
    expect(adapter.requestMoveToSurface(token, wallSurface(7))).toBeTruthy();
    finishHumanoid(f);
    expect(data.current).toBe('ledgeHang');
    for (const hand of handPositions(f)) {
      expect(Math.abs(hand.x - 6)).toBeLessThan(0.025);
      expect(Math.abs(hand.y - 7.2)).toBeLessThan(0.025);
    }
    const held = handPositions(f);
    for (let frame = 0; frame < 120; frame++) stepHumanoid(f);
    expect(handPositions(f).every((hand, i) => hand.distanceTo(held[i]) < 1e-8)).toBe(true);
    expect(adapter.requestMoveToGrid(token, 6, 4)).toBeTruthy();
    finishHumanoid(f);
    expect(token.world.y).toBeCloseTo(7.2);
    expect(data.current).toBe('idle');
    expect(token.__ttWorldLock).toBeUndefined();
    expect(Math.abs(humanoidBounds(f).min.y - 7.2)).toBeLessThan(0.025);
  });

  test('Run releases a wall hold into the same gravity-driven fall and grounded recovery', async () => {
    const f = await fixture({ type, high: true });
    const { adapter, token, data } = f;
    expect(adapter.requestMoveToSurface(token, wallSurface(4))).toBeTruthy();
    finishHumanoid(f);
    setTokenMovementSettings(token, { mode: 'run' });
    adapter.applyMovementStyle(token);
    expect(adapter.requestMoveToGrid(token, 5, 4).cost).toBe(0);
    for (
      let frame = 0;
      frame < 120 && adapter._movementStates.get(token)?.phase !== 'fall';
      frame++
    ) {
      stepHumanoid(f);
    }
    expect(adapter._movementStates.get(token).phase).toBe('fall');
    await expect(adapter.playTokenAction(token, 'action-punch')).rejects.toThrow(/movement|climb/);
    let airborne = 0;
    while (token.world.y > 1e-8 && airborne < 5) {
      stepHumanoid(f);
      airborne += 1 / 120;
    }
    expect(airborne).toBeGreaterThanOrEqual(Math.sqrt(40 / 32.174) - 1e-9);
    expect(airborne).toBeLessThan(Math.sqrt(40 / 32.174) + 1 / 120);
    finishHumanoid(f);
    expect(token.world).toEqual({ x: 5.5, y: 0, z: 4.5 });
    expect(data.current).toBe('idle');
    expect(token.__ttWorldLock).toBeUndefined();
    expect(Math.abs(humanoidBounds(f).min.y)).toBeLessThan(0.025);
  });

  test.each(MANUAL_ACTIONS.map((action) => [action.id, action]))(
    '%s loads and plays without changing gameplay position or movement settings',
    async (commandId, definition) => {
      const f = await fixture({ type, height: definition.requiresWall ? 24 : 0 });
      const { adapter, token, data } = f;
      const world = { ...token.world };
      const settings = { ...token.movementSettings };
      const before = handPositions(f);
      // A solo preview omits the approach step reserved for paired playback.
      const { animation } = definition;
      const previewKey = animation?.stepApproach ? `${animation.key}InPlace` : animation?.key;
      if (animation?.lazy) expect(adapter.hasAnimation(token, animation.key)).toBe(false);
      if (animation?.stepApproach) expect(adapter.hasAnimation(token, previewKey)).toBe(false);
      await expect(applyTokenCommand(f.gm, token, commandId)).resolves.toBe(true);
      expect(token.quickCommand).toBe(commandId);
      const key = data.current;
      expect(definition.choices || [previewKey]).toContain(key);
      if (animation?.stepApproach) expect(adapter.hasAnimation(token, animation.key)).toBe(false);
      let motion = 0;
      const duration = data.clips[key];
      const preparation = definition.playback?.prepareDuration ?? 0;
      if (preparation) expect(data.actions[key].paused).toBe(true);
      for (let frame = 0; frame < Math.ceil((preparation + duration + 0.3) * 60); frame++) {
        stepHumanoid(f, 1 / 60);
        for (const [i, hand] of handPositions(f).entries()) {
          motion = Math.max(motion, hand.distanceTo(before[i]));
        }
      }
      if (definition.requiresWall) {
        expect(token.world.y).toBe(world.y);
        expect(Math.hypot(token.world.x - world.x, token.world.z - world.z)).toBeLessThan(0.5);
      } else {
        expect(token.world).toEqual(world);
      }
      expect(token.movementSettings).toEqual(settings);
      expect(adapter.isMovementInProgress(token)).toBe(false);
      if (definition.group === 'actions') expect(motion).toBeGreaterThan(0.005);
      if (definition.revertTo) {
        expect(data.current).toBe(definition.revertTo);
        expect(adapter._getManualAnimationState(token)).toBeNull();
      } else if (definition.requiresWall) {
        expect(data.current).toBe('actionCoverHold');
      } else {
        expect(data.current).toBe(key);
      }
    }
  );
});
import * as three from 'three';

describe('shared controller failure and lifecycle contracts', () => {
  const type = DEFAULT_CHARACTER_ID;
  test('a failed retarget is reported, never played raw, and can be retried', async () => {
    const f = await fixture({ type, height: 0 });
    f.adapter._animationClipCache = new Map();
    const retarget = jest
      .spyOn(f.adapter, '_retargetAnimationClip')
      .mockRejectedValueOnce(new Error('Incompatible rig'));
    await expect(applyTokenCommand(f.gm, f.token, 'action-wave')).rejects.toThrow(
      'Incompatible rig'
    );
    expect(f.data.current).toBe('idle');
    expect(f.adapter.hasAnimation(f.token, 'actionWave')).toBe(false);
    expect(f.token.quickCommand).toBeUndefined();
    retarget.mockRestore();
    await expect(applyTokenCommand(f.gm, f.token, 'action-wave')).resolves.toBe(true);
  });

  test.each(['movement', 'removal'])(
    'an action finishing its download after %s cannot interrupt or resurrect the creature',
    async (change) => {
      const f = await fixture({ type, height: 0 });
      const { adapter, token, data } = f;
      adapter._animationClipCache = new Map();
      const source = await adapter._loadAnimationSource(HUMANOID_ANIMATIONS.actionWave.path);
      let complete;
      const pendingSource = new Promise((resolve) => {
        complete = resolve;
      });
      const load = jest.spyOn(adapter, '_loadAnimationSource').mockReturnValue(pendingSource);
      const pending = applyTokenCommand(f.gm, token, 'action-wave');
      await expect(adapter.playTokenAction(token, 'action-punch')).rejects.toThrow(/still loading/);
      if (change === 'movement') {
        expect(adapter.requestMoveToGrid(token, 4, 4).cost).toBe(5);
      } else {
        adapter.onTokenRemoved(token);
      }
      complete(source);
      await expect(pending).rejects.toThrow(change === 'movement' ? /movement|climb/ : /removed/);
      load.mockRestore();
      expect(token.quickCommand).toBeUndefined();
      expect(data.actions.actionWave).toBeUndefined();
      if (change === 'movement') {
        finishHumanoid(f);
        expect(token.world).toEqual({ x: 4.5, y: 0, z: 4.5 });
      } else {
        expect(adapter._tokenAnimationData.has(token)).toBe(false);
        expect(token.__threeMesh).toBeUndefined();
        data.mixer.update(5);
        expect(token.__threeMesh).toBeUndefined();
      }
    }
  );
});
