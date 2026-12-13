import * as three from 'three';
import { TOKEN_3D_MODELS } from '../../../../src/config/token-adapter/MannequinConfig.js';
import { getManualAction } from '../../../../src/config/HumanoidActionCatalog.js';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

function bladeVertices(weapon) {
  weapon.updateMatrixWorld(true);
  const model = weapon.children[0];
  const toModel = model.matrixWorld.clone().invert();
  const points = [];
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.getAttribute('position');
    const basis = toModel.clone().multiply(mesh.matrixWorld);
    for (let index = 0; index < positions.count; index++)
      points.push({
        mesh,
        local: new three.Vector3().fromBufferAttribute(positions, index),
        model: new three.Vector3().fromBufferAttribute(positions, index).applyMatrix4(basis),
      });
  });
  const bounds = new three.Box3().setFromPoints(points.map((point) => point.model));
  const axe = ['axe', 'handaxe'].includes(weapon.userData.weaponVisual);
  const cutting = points.filter((point) =>
    axe
      ? point.model.x <= bounds.min.x + (bounds.max.x - bounds.min.x) * 0.05
      : point.model.y >= bounds.min.y + (bounds.max.y - bounds.min.y) * 0.45
  );
  return [
    ...new Map(
      cutting.map((point) => [`${point.mesh.uuid}:${point.local.toArray().join(',')}`, point])
    ).values(),
  ];
}

function measureBodyContact(points, body, attackerPosition) {
  const triangle = new three.Triangle();
  const closest = new three.Vector3();
  const intersection = new three.Vector3();
  const rays = points.map((point) => {
    const origin = new three.Vector3(attackerPosition.x, point.y, attackerPosition.z);
    return new three.Ray(origin, point.clone().sub(origin).normalize());
  });
  const first = points.map(() => Infinity);
  let distance = Infinity;
  body.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const geometry = mesh.geometry;
    const positions = geometry.getAttribute('position');
    const vertices = Array.from({ length: positions.count }, (_, index) =>
      mesh.getVertexPosition(index, new three.Vector3()).applyMatrix4(mesh.matrixWorld)
    );
    const count = geometry.index?.count ?? positions.count;
    const at = (index) => vertices[geometry.index?.getX(index) ?? index];
    for (let index = 0; index < count; index += 3) {
      triangle.set(at(index), at(index + 1), at(index + 2));
      for (const [at, point] of points.entries()) {
        distance = Math.min(
          distance,
          triangle.closestPointToPoint(point, closest).distanceTo(point)
        );
        if (rays[at].intersectTriangle(triangle.a, triangle.b, triangle.c, false, intersection))
          first[at] = Math.min(first[at], intersection.distanceTo(rays[at].origin));
      }
    }
  });
  return {
    gap: distance,
    penetrating: first.some((surface, index) => {
      const length = points[index].distanceTo(rays[index].origin);
      return length >= surface - 1e-6 && length - surface < 0.015;
    }),
  };
}

async function pair(type, weaponStyle) {
  const f = await createHumanoidFixture({
    type,
    height: 0,
    animationKeys: ['idle', 'combatBladeRegularA', 'combatBladeRegularB', 'combatBladeRegularC'],
  });
  fixtures.push(f);
  f.token.publicWeaponVisual = weaponStyle;
  await f.adapter.refreshTokenWeapon(f.token);
  const target = {
    id: 'contact-target',
    type: 'mannequin',
    gridX: f.token.gridX + 1,
    gridY: f.token.gridY,
    facingAngle: Math.PI,
    world: { ...f.token.world, x: f.token.world.x + 1 },
  };
  f.gm.placedTokens.push(target);
  const config = TOKEN_3D_MODELS.mannequin;
  await f.adapter._create3DToken(target, f.gm.threeSceneManager.scene, {
    ...config,
    animations: { idle: config.animations.idle, actionHit: config.animations.actionHit },
  });
  const targetData = f.adapter._tokenAnimationData.get(target);
  for (let frame = 0; frame < 30; frame++) {
    stepHumanoid(f);
    f.adapter._neutralizeRootMotion(target);
    target.__threeMesh.updateMatrixWorld(true);
  }
  targetData.actions.idle.paused = true;
  return { ...f, target, targetData };
}

function strikingSkin(root, limb) {
  const prefix =
    limb === 'left-hand' ? 'LeftHand' : limb === 'right-hand' ? 'RightHand' : 'RightFoot';
  const points = [];
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const bones = new Set(
      mesh.skeleton.bones.flatMap((bone, index) =>
        bone.name.startsWith(`mixamorig${prefix}`) ||
        (limb === 'right-foot' && bone.name.startsWith('mixamorigRightToeBase'))
          ? [index]
          : []
      )
    );
    const indices = mesh.geometry.getAttribute('skinIndex');
    const weights = mesh.geometry.getAttribute('skinWeight');
    for (let index = 0; index < indices.count; index++) {
      let influence = 0;
      for (let slot = 0; slot < 4; slot++)
        if (bones.has(indices.getComponent(index, slot)))
          influence += weights.getComponent(index, slot);
      if (influence >= 0.5) points.push({ mesh, index });
    }
  });
  return points;
}

test.each([
  ['knight', 'sword', 'left', 'left-hand'],
  ['knight', null, 'right', 'right-hand'],
  ['mutant', 'axe', 'kick', 'right-foot'],
])(
  '%s unarmed %s %s makes measured skin contact and one timed hit reaction',
  async (type, style, variant, limb) => {
    const f = await pair(type, style);
    const points = strikingSkin(f.mesh, limb);
    expect(points.length).toBeGreaterThan(0);
    const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
    await f.adapter.playTokenAction(f.token, `combat-unarmed-${variant}`, {
      approved: true,
      contact: {
        targetId: f.target.id,
        result: 'hit',
        origin: { ...f.target.world },
        mapId: 'map-main',
        facingAngle: f.target.facingAngle,
        limb,
      },
    });
    let gap = Infinity;
    let reactions = 0;
    let reacting = false;
    for (let frame = 0; frame < 360; frame++) {
      stepHumanoid(f, 1 / 60);
      f.adapter._neutralizeRootMotion(f.target);
      f.target.__threeMesh.updateMatrixWorld(true);
      const hit = f.targetData.current?.startsWith('combatHitReaction');
      if (hit && !reacting) {
        reactions++;
        const direction = f.target.__threeMesh
          .getWorldPosition(new three.Vector3())
          .sub(f.mesh.getWorldPosition(new three.Vector3()))
          .normalize();
        gap = measureBodyContact(
          points
            .map(({ mesh, index }) =>
              mesh.getVertexPosition(index, new three.Vector3()).applyMatrix4(mesh.matrixWorld)
            )
            .sort((a, b) => b.dot(direction) - a.dot(direction))
            .slice(0, 24),
          f.target.__threeMesh,
          f.mesh.getWorldPosition(new three.Vector3())
        ).gap;
      }
      reacting = hit;
      expect(f.token.world).toEqual(before.attacker);
      expect(f.target.world).toEqual(before.target);
    }
    expect(gap).toBeLessThan(0.015);
    expect(reactions).toBe(1);
    expect(f.data.current).toBe('idle');
  }
);

test.each([
  ...[
    ['knight', 'sword'],
    ['mutant', 'axe'],
    ['female-archer', 'dagger'],
    ['knight', 'dagger'],
    ['knight', 'handaxe'],
  ].flatMap(([type, style]) =>
    ['cycle-a', 'cycle-b'].map((variant) => [type, style, variant, 1 / 30])
  ),
  ['knight', 'sword', 'cycle-a', 1 / 37],
  ['mutant', 'axe', 'cycle-b', 0.047],
  ['female-archer', 'dagger', 'cycle-a', 0.1],
  ['knight', 'sword', 'cycle-b', 0.031, 'shield'],
  ['female-archer', 'dagger', 'cycle-b', 0.047, 'unarmed'],
  ...[
    ['knight', 'sword'],
    ['mutant', 'axe'],
  ].flatMap(([type, style]) =>
    ['a', 'b', 'c']
      .filter((variant) => style !== 'axe' || variant !== 'a')
      .map((variant) => [type, style, variant, 1 / 30, 'unarmed'])
  ),
])(
  '%s %s cut %s makes real blade/body contact with %s-second frames',
  async (type, style, variant, delta, defenderStance = null) => {
    const f = await pair(type, style);
    if (defenderStance) {
      f.token.publicCombatStance = 'melee';
      f.target.publicCombatStance = defenderStance;
      await f.adapter.syncCombatStances();
      for (let frame = 0; frame < 30; frame++) {
        stepHumanoid(f, 1 / 60);
        f.adapter._neutralizeRootMotion(f.target);
        f.target.__threeMesh.updateMatrixWorld(true);
      }
    }
    const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
    const originalPosition = f.mesh.position.clone();
    const originalFacing = f.token.facingAngle;
    const points = bladeVertices(f.mesh.getObjectByName('EquippedWeapon'));
    expect(points.length).toBeGreaterThan(0);
    await f.adapter.playTokenAction(f.token, `combat-blade-${variant}`, {
      approved: true,
      contact: {
        targetId: f.target.id,
        result: 'hit',
        origin: { ...f.target.world },
        mapId: 'map-main',
        facingAngle: f.target.facingAngle,
        weapon: style,
      },
    });
    let minimumGap = Infinity;
    let reactionCount = 0;
    let reacting = false;
    let penetrating = false;
    for (let frame = 0; frame < Math.ceil(3.2 / delta); frame++) {
      stepHumanoid(f, delta);
      f.adapter._neutralizeRootMotion(f.target);
      f.target.__threeMesh.updateMatrixWorld(true);
      const hit = f.targetData.current?.startsWith('combatHitReaction');
      if (hit && !reacting) {
        reactionCount++;
        const measured = measureBodyContact(
          points.map((point) => point.local.clone().applyMatrix4(point.mesh.matrixWorld)),
          f.target.__threeMesh,
          f.mesh.getWorldPosition(new three.Vector3())
        );
        minimumGap = Math.min(minimumGap, measured.gap);
        penetrating ||= measured.penetrating;
      }
      reacting = hit;
      expect(f.token.world).toEqual(before.attacker);
      expect(f.target.world).toEqual(before.target);
      expect(f.adapter.getStablePlacement(f.token).pose.world).toEqual(before.attacker);
      expect(f.adapter.getStablePlacement(f.target).pose.world).toEqual(before.target);
      expect(f.token.facingAngle).toBe(originalFacing);
    }
    expect(minimumGap).toBeLessThan(0.015);
    expect(penetrating).toBe(true);
    expect(reactionCount).toBe(1);
    expect(f.data.current).toBe(defenderStance ? 'combatMeleeIdle' : 'idle');
    expect(f.targetData.current).toBe(
      defenderStance === 'shield'
        ? 'combatShieldIdle'
        : defenderStance
          ? 'combatUnarmedIdle'
          : 'idle'
    );
    expect(f.targetData.mixer.timeScale).toBe(1);
    expect(f.adapter._combatContacts.size).toBe(0);
    expect(f.mesh.position.distanceTo(originalPosition)).toBeLessThan(1e-6);
  }
);

function contact(f, style) {
  return {
    targetId: f.target.id,
    result: 'hit',
    origin: { ...f.target.world },
    mapId: 'map-main',
    facingAngle: f.target.facingAngle,
    weapon: style,
  };
}

test.each(['left', 'right'])(
  '%s misses keep the in-place cut without a fake approach or hit reaction',
  async (variant) => {
    const f = await pair('knight', variant === 'left' ? 'sword' : null);
    const before = f.mesh.position.clone();
    await f.adapter.playTokenAction(f.token, `combat-unarmed-${variant}`, {
      approved: true,
      resolution: { targetId: f.target.id, result: 'miss' },
    });
    expect(f.data.current).toBe(`combatUnarmed${variant === 'left' ? 'Left' : 'Right'}InPlace`);
    for (let frame = 0; frame < 180; frame++) {
      stepHumanoid(f, 1 / 60);
      f.adapter._neutralizeRootMotion(f.target);
      expect(f.mesh.position.distanceTo(before)).toBeLessThan(1e-8);
      expect(f.targetData.current).not.toMatch(/combatHitReaction/);
    }
    expect(f.adapter._combatContacts?.size ?? 0).toBe(0);
  }
);

test('a dagger waits for the authored step instead of gliding through the planted wind-up', async () => {
  const f = await pair('female-archer', 'dagger');
  const position = f.mesh.position.clone();
  await f.adapter.playTokenAction(f.token, 'combat-blade-cycle-a', {
    approved: true,
    contact: contact(f, 'dagger'),
  });
  for (let frame = 0; frame < 8; frame++) {
    stepHumanoid(f, 1 / 30);
    f.adapter._neutralizeRootMotion(f.target);
    expect(f.mesh.position.distanceTo(position)).toBeLessThan(0.02);
  }
  for (let frame = 8; frame < 13; frame++) {
    stepHumanoid(f, 1 / 30);
    f.adapter._neutralizeRootMotion(f.target);
  }
  const planted = f.mesh.position.clone();
  for (let frame = 13; frame < 24; frame++) {
    stepHumanoid(f, 1 / 30);
    f.adapter._neutralizeRootMotion(f.target);
    expect(f.mesh.position.distanceTo(planted)).toBeLessThan(0.02);
  }
  for (let frame = 0; frame < 70; frame++) {
    stepHumanoid(f, 1 / 30);
    f.adapter._neutralizeRootMotion(f.target);
  }
  expect(f.mesh.position.distanceTo(position)).toBeLessThan(1e-6);
});

test.each(['combat-blade-cycle-a', 'combat-unarmed-left', 'combat-unarmed-right'])(
  '%s retreat retraces the authored approach instead of opposing its feet',
  async (commandId) => {
    const f = await pair('female-archer', commandId === 'combat-unarmed-right' ? null : 'dagger');
    const definition = getManualAction(commandId);
    const request = definition.strike.limb
      ? {
          targetId: f.target.id,
          result: 'hit',
          origin: { ...f.target.world },
          mapId: 'map-main',
          facingAngle: f.target.facingAngle,
          limb: definition.strike.limb,
        }
      : contact(f, 'dagger');
    await f.adapter.playTokenAction(f.token, commandId, {
      approved: true,
      contact: request,
    });
    const key = definition.animation.key;
    const action = f.data.actions[key];
    const plan = f.adapter._combatContacts.get(f.token);
    const toes = ['Left', 'Right'].map((side) => f.mesh.getObjectByName(`mixamorig${side}ToeBase`));
    const feet = () => toes.map((toe) => toe.getWorldPosition(new three.Vector3()));
    const forward = [];
    while (action.time < plan.alignmentEnd - 1e-6) {
      stepHumanoid(f, 1 / 240);
      f.adapter._neutralizeRootMotion(f.target);
      forward.push({
        weight: f.mesh.position.distanceTo(plan.position) / plan.offset.length(),
        feet: feet(),
      });
    }
    let mismatch = 0;
    let samples = 0;
    while (f.data.current === key) {
      stepHumanoid(f, 1 / 240);
      f.adapter._neutralizeRootMotion(f.target);
      if (action.time < plan.recoveryStart + 0.1) continue;
      const weight = f.mesh.position.distanceTo(plan.position) / plan.offset.length();
      if (weight < 0.05 || weight > 0.95) continue;
      const matched = forward.reduce((best, sample) =>
        Math.abs(sample.weight - weight) < Math.abs(best.weight - weight) ? sample : best
      );
      const current = feet();
      mismatch = Math.max(
        mismatch,
        ...current.map((position, index) => position.distanceTo(matched.feet[index]))
      );
      samples++;
    }
    expect(samples).toBeGreaterThan(5);
    expect(mismatch).toBeLessThan(0.04);
  }
);

test('a newly obstructed lunge is refused without reserving or moving either participant', async () => {
  const f = await pair('knight', 'dagger');
  const world = { ...f.token.world };
  f.gm.placeableMeshPool = {
    targetingCoverBounds: () => [
      {
        min: { x: world.x + 0.2, y: 0, z: world.z - 0.3 },
        max: { x: world.x + 0.4, y: 2, z: world.z + 0.3 },
      },
    ],
  };
  await expect(
    f.adapter.playTokenAction(f.token, 'combat-blade-a', {
      approved: true,
      contact: contact(f, 'dagger'),
    })
  ).rejects.toThrow(/no clear supported lunge/);
  expect(f.adapter._combatContacts.size).toBe(0);
  expect(f.targetData.mixer.timeScale).toBe(1);
  expect(f.token.world).toEqual(world);
});

test('removing the target during wind-up releases both the animation reservation and its mixer', async () => {
  const f = await pair('knight', 'sword');
  await f.adapter.playTokenAction(f.token, 'combat-blade-b', {
    approved: true,
    contact: contact(f, 'sword'),
  });
  stepHumanoid(f, 1 / 60);
  expect(f.targetData.mixer.timeScale).toBe(0);
  f.adapter.releaseTokenVisual(f.target);
  expect(f.targetData.mixer.timeScale).toBe(1);
  expect(f.adapter._combatContacts.size).toBe(0);
  expect(f.data.current).toBe('idle');
});

test('cancelling a modular preparation releases the defender and allows the cut to play again', async () => {
  const f = await pair('knight', 'sword');
  await f.adapter.playTokenAction(f.token, 'combat-blade-b', {
    approved: true,
    contact: contact(f, 'sword'),
  });
  stepHumanoid(f, 0.1);
  expect(f.data.actions.combatBladeRegularB.time).toBe(0);
  expect(f.targetData.mixer.timeScale).toBe(0);
  f.adapter.releaseTokenVisual(f.target);
  expect(f.targetData.mixer.timeScale).toBe(1);
  expect(f.adapter._combatContacts.size).toBe(0);
  expect(f.data.current).toBe('idle');
  await f.adapter.playTokenAction(f.token, 'combat-blade-b', { approved: true });
  for (let frame = 0; frame < 60; frame++) stepHumanoid(f);
  expect(f.data.actions.combatBladeRegularB.time).toBeGreaterThan(0);
});

test('a target that moves after preparation is not hit at its obsolete position', async () => {
  const f = await pair('knight', 'sword');
  await f.adapter.playTokenAction(f.token, 'combat-blade-b', {
    approved: true,
    contact: contact(f, 'sword'),
  });
  f.target.world.x += 1;
  f.target.gridX += 1;
  f.adapter._positionMesh(f.target.__threeMesh, f.target);
  stepHumanoid(f, 1 / 30);
  expect(f.adapter._combatContacts.size).toBe(0);
  expect(f.targetData.mixer.timeScale).toBe(1);
  expect(f.targetData.current).toBe('idle');
  expect(f.data.current).toBe('idle');
});

test('shared hit metadata uses canonical placements and stale target snapshots are discarded', async () => {
  const f = await pair('knight', 'sword');
  f.gm.sceneAutosave = {
    ready: true,
    changed: jest.fn(),
    library: {
      campaign: { id: 'contact-test' },
      store: { wantsSharedPresentations: () => true },
    },
  };
  await f.adapter.playTokenAction(f.token, 'combat-blade-b', {
    contact: contact(f, 'sword'),
    resolution: { targetId: f.target.id, result: 'hit' },
  });
  for (let frame = 0; frame < 8; frame++) {
    stepHumanoid(f, 1 / 30);
    f.adapter._neutralizeRootMotion(f.target);
  }
  const scene = {
    version: 1,
    creatures: [f.token, f.target].map((token) => ({
      id: token.id,
      gridX: token.gridX,
      gridY: token.gridY,
      facingAngle: token.facingAngle,
      pose: { kind: 'ground', world: { ...token.world } },
    })),
  };
  const published = f.adapter.getSharedPresentations(scene);
  expect(published).toHaveLength(1);
  expect(published[0].resolution).toEqual({ targetId: f.target.id, result: 'hit' });
  expect(published[0].contact.origin).toEqual(f.target.world);
  expect(published[0].placement.pose.world).toEqual(f.token.world);
  scene.creatures[1].pose.world.x += 1;
  expect(f.adapter.getSharedPresentations(scene)).toEqual([]);
  expect(f.adapter._sharedVisualPresentations.size).toBe(0);
  f.adapter._cancelCombatContact(f.token);
});
