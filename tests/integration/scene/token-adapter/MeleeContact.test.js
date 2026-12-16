import * as three from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { TOKEN_3D_MODELS } from '../../../../src/config/token-adapter/MannequinConfig.js';
import { getManualAction } from '../../../../src/config/HumanoidActionCatalog.js';
import CampaignWorld from '../../../../src/campaigns/CampaignWorld.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../../helpers/sceneState.js';
import * as EvasionMotion from '../../../../src/scene/token-adapter/StationaryEvasion.js';
import { verifyStationaryEvasion } from '../../../../src/scene/token-adapter/MeleeContact.js';
import { playAttackVisuals } from '../../../../src/scene/token-adapter/AttackCombination.js';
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
  const axe = ['axe', 'handaxe', 'greataxe', 'pick'].includes(weapon.userData.weaponVisual);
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
  const rays =
    attackerPosition &&
    points.map((point) => {
      const origin = new three.Vector3(attackerPosition.x, point.y, attackerPosition.z);
      return new three.Ray(origin, point.clone().sub(origin).normalize());
    });
  const triangleBounds = new three.Box3();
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
      triangleBounds.setFromPoints([triangle.a, triangle.b, triangle.c]).expandByScalar(1e-9);
      for (const [at, point] of points.entries()) {
        if (triangleBounds.distanceToPoint(point) < distance)
          distance = Math.min(
            distance,
            triangle.closestPointToPoint(point, closest).distanceTo(point)
          );
        if (
          rays &&
          rays[at].intersectBox(triangleBounds, intersection) &&
          rays[at].intersectTriangle(triangle.a, triangle.b, triangle.c, false, intersection)
        )
          first[at] = Math.min(first[at], intersection.distanceTo(rays[at].origin));
      }
    }
  });
  return {
    gap: distance,
    penetrating:
      rays &&
      first.some((surface, index) => {
        const length = points[index].distanceTo(rays[index].origin);
        return length >= surface - 1e-6 && length - surface < 0.015;
      }),
  };
}

async function pair(type, weaponStyle, defenderType = 'mannequin') {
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
    type: defenderType,
    gridX: f.token.gridX + 1,
    gridY: f.token.gridY,
    facingAngle: Math.PI,
    world: { ...f.token.world, x: f.token.world.x + 1 },
  };
  f.gm.placedTokens.push(target);
  const config = TOKEN_3D_MODELS[defenderType];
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

async function reviewPair(oppositeSide, targetStance = 'unarmed') {
  const f = await pair('knight', 'sword');
  const scene = sceneState({ ruleset: '2024' });
  scene.creatures = [];
  scene.tokenCounters = { nextId: 0, types: [] };
  scene.grid = { cols: 11, rows: 7, tileWorldSize: 1 };
  scene.terrain.heights = Array.from({ length: 7 }, () => Array(11).fill(0));
  const library = new CharacterLibrary({ ruleset: '2024', catalog: [], storage: localStorage });
  f.gm.campaignWorld = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
  f.gm.campaignMapId = 'map-main';
  f.gm.terrainEngine = { geometry: f.gm.campaignWorld.getMapGeometry('map-main') };
  for (const [token, x] of [
    [f.token, oppositeSide ? 3.5 : 1.5],
    [f.target, 2.5],
  ]) {
    token.mapId = 'map-main';
    token.world = { x, y: 0, z: 3.5 };
    token.gridX = Math.floor(x);
    token.gridY = 3;
    f.adapter._positionMesh(token.__threeMesh, token);
  }
  if (oppositeSide) {
    f.token.facingAngle = -Math.PI;
    f.adapter.updateTokenOrientation(f.token, { record: false });
  }
  f.token.publicCombatStance = 'melee';
  f.target.publicCombatStance = targetStance;
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 30; frame++) {
    stepHumanoid(f, 1 / 60);
    f.adapter._neutralizeRootMotion(f.target);
  }
  return f;
}

function strikingSkin(root, limb) {
  const prefix =
    limb === 'head'
      ? 'Head'
      : limb === 'left-hand'
        ? 'LeftHand'
        : limb === 'right-hand'
          ? 'RightHand'
          : limb === 'right-knee'
            ? 'RightLeg'
            : 'RightFoot';
  const knee = limb === 'right-knee' ? root.getObjectByName('mixamorigRightLeg') : null;
  const kneePoint = knee?.getWorldPosition(new three.Vector3());
  const kneeReach = kneePoint
    ? kneePoint.distanceTo(
        root.getObjectByName('mixamorigRightFoot').getWorldPosition(new three.Vector3())
      ) * 0.55
    : 0;
  const points = [];
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const bones = new Set(
      mesh.skeleton.bones.flatMap((bone, index) =>
        bone.name.startsWith(`mixamorig${prefix}`) ||
        (knee && bone.name === 'mixamorigRightUpLeg') ||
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
      if (influence < 0.5) continue;
      if (
        knee &&
        mesh
          .localToWorld(mesh.getVertexPosition(index, new three.Vector3()))
          .distanceTo(kneePoint) > kneeReach
      )
        continue;
      points.push({ mesh, index });
    }
  });
  return points;
}

test.each([
  ['combat-blade-heavy-a', 'dodge', 'greatsword', 'knight'],
  ['combat-blade-heavy-a', 'dodge', 'greatsword', 'female-archer'],
  ['combat-blade-heavy-a', 'dodge', 'greataxe', 'mutant'],
  ['combat-blade-heavy-a', 'whiff', 'greatsword', 'female-archer'],
  ['combat-blade-heavy-a', 'whiff', 'greataxe', 'mutant'],
  ['combat-blade-heavy-b', 'dodge', 'greataxe', 'knight'],
  ['combat-blade-heavy-b', 'dodge', 'greataxe', 'mutant'],
  ['combat-blade-heavy-b', 'dodge', 'greatsword', 'female-archer'],
  ['combat-blade-heavy-c', 'dodge', 'greatsword', 'knight'],
  ['combat-blade-heavy-c', 'dodge', 'greatsword', 'female-archer'],
  ['combat-blade-heavy-c', 'dodge', 'greataxe', 'mutant'],
  ['combat-unarmed-hook', 'dodge', null, 'knight'],
  ['combat-unarmed-kick', 'dodge', null, 'knight'],
  ['combat-unarmed-kick', 'dodge', 'sword', 'knight'],
  ['combat-cast-touch', 'dodge', null, 'knight'],
])(
  '%s uses a checked stationary %s without a fake hit (%s, %s)',
  async (id, response, style, type) => {
    const f = await pair(type, style);
    const command = getManualAction(id);
    f.token.publicCombatStance = command.strike.weapons ? 'heavy' : style ? 'melee' : 'unarmed';
    if (type !== 'knight') f.target.publicCombatStance = 'unarmed';
    await f.adapter.syncCombatStances();
    const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
    const placement = contact(f, style);
    if (command.strike.limb) {
      delete placement.weapon;
      placement.limb = command.strike.limb;
    }
    const profile = response === 'whiff' ? 'whiff' : command.strike.evasion;
    await f.adapter.playTokenAction(f.token, id, {
      approved: true,
      defence: {
        ...placement,
        result: 'miss',
        actionId: command.strike.defence,
        profile,
      },
    });
    const { combatPlacement: plan } = f.adapter._getManualAnimationState(f.token);
    expect(plan.defence.kind).toMatch(profile === 'whiff' ? /^sway/ : /^(hop|sway)/);
    const action = f.data.actions[plan.key];
    const head = f.target.__threeMesh.getObjectByName('mixamorigHead');
    const neutral = head.getWorldPosition(new three.Vector3());
    let responseDistance = 0;
    for (let frame = 0; plan.playing && frame < 360; frame++) {
      stepHumanoid(f, 1 / 120);
      if (plan.playing)
        responseDistance = Math.max(
          responseDistance,
          head.getWorldPosition(new three.Vector3()).distanceTo(neutral)
        );
      if (id.startsWith('combat-blade-heavy-')) {
        if (action.time === 0) expect(f.mesh.position.distanceTo(plan.position)).toBeLessThan(1e-6);
        if (profile !== 'whiff')
          expect(f.mesh.position.x).toBeGreaterThanOrEqual(plan.position.x - 1e-6);
      }
      expect(f.targetData.current).not.toMatch(/^combatHitReaction/);
    }
    expect(plan.playing).toBe(false);
    expect(plan.impacted).toBe(true);
    expect(responseDistance).toBeGreaterThan(0.06);
    expect(f.token.world).toEqual(before.attacker);
    expect(f.target.world).toEqual(before.target);
  },
  120000
);

test('a heavy cut faces a side target before the wind-up without turning the saved token', async () => {
  const f = await pair('knight', 'greatsword');
  f.token.publicCombatStance = 'heavy';
  f.target.gridX = f.token.gridX;
  f.target.gridY = f.token.gridY + 1;
  f.target.world = { ...f.token.world, z: f.token.world.z + 1 };
  f.target.facingAngle = -Math.PI / 2;
  f.adapter._positionMesh(f.target.__threeMesh, f.target);
  f.adapter.updateTokenOrientation(f.target, { record: false });
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
  const anchor = { ...f.token.world };
  const facing = f.token.facingAngle;
  await f.adapter.playTokenAction(f.token, 'combat-blade-heavy-b', {
    approved: true,
    contact: contact(f, 'greatsword'),
  });
  const state = f.adapter._getManualAnimationState(f.token);
  while (state.preparation && state.preparation.elapsed + 1 / 120 < state.preparation.duration) {
    stepHumanoid(f, 1 / 120);
  }
  const at = (name) =>
    f.mesh.getObjectByName(`mixamorig${name}`).getWorldPosition(new three.Vector3());
  const side = at('LeftArm').sub(at('RightArm')).normalize();
  const front = side.cross(at('Spine2').sub(at('Spine')).normalize()).normalize();
  expect(front.z).toBeGreaterThan(0.75);
  const action = f.data.actions.combatBladeHeavyB;
  const plan = state.combatPlacement;
  expect(action.time).toBeCloseTo(0, 6);
  let aimed;
  for (let frame = 0; plan.playing && frame < 360; frame++) {
    stepHumanoid(f);
    if (action.time > 0 && action.time <= plan.recoveryStart) {
      aimed ??= f.mesh.rotation.y;
      expect(f.mesh.rotation.y).toBeCloseTo(aimed, 5);
    }
  }
  expect(plan.impacted).toBe(true);
  expect(f.token.world).toEqual(anchor);
  expect(f.token.facingAngle).toBe(facing);
}, 30000);

test.each([-1, 1])('a high sway leans across the swing path (travel: %s)', async (travel) => {
  const f = await pair('knight', 'sword');
  const targetMesh = f.target.__threeMesh;
  const bonePosition = (root, name) =>
    root.getObjectByName(`mixamorig${name}`).getWorldPosition(new three.Vector3());
  const command = getManualAction('combat-blade-cycle-b');
  const plan = {
    target: f.target,
    targetMesh,
    targetData: f.targetData,
    contact: { origin: f.target.world, profile: 'upper' },
    attackerWorld: f.token.world,
    strikeHeight: bonePosition(targetMesh, 'Spine').y + 0.15,
    strikeTravel: new three.Vector3(0, 0, travel * 0.2),
    impactTime: command.strike.impactTime,
    recoveryStart: command.strike.recoveryStart,
    duration: 1.5,
  };
  const [sway] = await EvasionMotion.stationaryEvasionOptions(f.adapter, plan, command, three);
  expect(sway.kind).toMatch(/^sway/);
  const start = bonePosition(sway.preview, 'Head');
  sway.pose(sway.preview, sway.peak);
  const movement = bonePosition(sway.preview, 'Head').sub(start);
  expect(movement.z * travel).toBeGreaterThan(0.05);
  expect(movement.x).toBeGreaterThan(0);
});

test.each([
  ['shield', 'sword', 'combat-blade-cycle-a'],
  ['ward', 'sword', 'combat-blade-cycle-a'],
  ['shield', 'greataxe', 'combat-blade-heavy-b'],
])(
  'a %s-attributed miss intercepts the %s edge instead of crossing skin',
  async (profile, style, action) => {
    const f = await pair('knight', style);
    if (style === 'greataxe') f.token.publicCombatStance = 'heavy';
    f.target.publicCombatStance = profile === 'shield' ? 'shield' : 'magic';
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 24; frame++) stepHumanoid(f, 1 / 60);
    const vertices = bladeVertices(f.mesh.getObjectByName('EquippedWeapon'));
    await f.adapter.playTokenAction(f.token, action, {
      approved: true,
      defence: {
        ...contact(f, style),
        result: 'miss',
        actionId: 'combat-evasion',
        profile,
      },
    });
    const { combatPlacement: plan } = f.adapter._getManualAnimationState(f.token);
    const before = { ...f.target.world };
    for (let frame = 0; !plan.impacted && frame < 200; frame++) stepHumanoid(f, 1 / 120);
    expect(plan.impacted).toBe(true);
    const ward = profile === 'ward';
    const shield = f.target.__threeMesh.getObjectByName(ward ? 'CombatWard' : 'EquippedShield');
    expect(shield).toBeDefined();
    const edgeOnPlate = vertices.some(({ mesh, local }) => {
      const point = shield.worldToLocal(local.clone().applyMatrix4(mesh.matrixWorld));
      return Math.hypot(point.x, point.y) < (ward ? 0.325 : 0.275) && Math.abs(point.z) < 0.035;
    });
    expect(edgeOnPlate).toBe(true);
    if (!ward) {
      const wrist = f.target.__threeMesh
        .getObjectByName('mixamorigLeftHand')
        .getWorldPosition(new three.Vector3());
      const handle = shield.getObjectByName('ShieldHandle').getWorldPosition(new three.Vector3());
      expect(shield.worldToLocal(wrist.clone()).z).toBeLessThan(-0.04);
      expect(handle.distanceTo(wrist)).toBeLessThan(0.075);
    }
    expect(f.targetData.current).not.toMatch(/^combatHitReaction/);
    expect(f.target.world).toEqual(before);
    if (style === 'greataxe') {
      for (let frame = 0; plan.playing && frame < 180; frame++) stepHumanoid(f, 1 / 120);
      expect(plan.playing).toBe(false);
      expect(f.data.current).toBe('combatHeavyIdle');
      expect(f.target.world).toEqual(before);
    } else {
      f.adapter._cancelCombatContact(f.token);
    }
    if (ward) expect(f.target.__threeMesh.getObjectByName('CombatWard')).toBeUndefined();
  },
  120000
);

test.each([
  ['combat-ranged-bow', 'bow', 'arrow', 'hit', {}],
  ['combat-ranged-bow', 'bow', 'arrow', 'miss', {}],
  ['combat-ranged-throw', 'dagger', 'thrown', 'hit', { projectileWeapon: 'dagger' }],
  ['combat-ranged-throw', 'handaxe', 'thrown', 'hit', { projectileWeapon: 'handaxe' }],
  ['combat-ranged-throw', 'handaxe', 'thrown', 'miss', { projectileWeapon: 'handaxe' }],
  ['combat-ranged-throw', null, 'thrown', 'hit', { projectileWeapon: 'javelin' }],
  ['action-cast-quick', null, 'bolt', 'hit', { damageType: 'fire' }],
  ['combat-cast-double', null, 'bolt', 'miss', { damageType: 'cold' }],
])(
  '%s with %s renders a %s for a finalized %s without moving either actor',
  async (id, style, projectile, result, visual) => {
    const f = await pair('knight', style);
    f.target.world.x = 8.5;
    f.target.gridX = 8;
    f.adapter._positionMesh(f.target.__threeMesh, f.target);
    const start = { ...f.token.world };
    const destination = { ...f.target.world };
    const placement = {
      targetId: f.target.id,
      result,
      origin: destination,
      mapId: 'map-main',
      facingAngle: f.target.facingAngle,
      projectile,
      ...visual,
    };
    await f.adapter.playTokenAction(f.token, id, {
      approved: true,
      ...(result === 'hit'
        ? { contact: placement }
        : { defence: { ...placement, actionId: 'combat-evasion', profile: 'upper' } }),
    });
    const { combatPlacement: plan } = f.adapter._getManualAnimationState(f.token);
    const { prop } = plan.delivery;
    if (visual.projectileWeapon === 'handaxe')
      expect(prop.getObjectByName('Axe_Bronze')).toBeDefined();
    if (visual.damageType === 'fire')
      expect(prop.material.color.r).toBeGreaterThan(prop.material.color.b);
    if (visual.damageType === 'cold')
      expect(prop.material.color.b).toBeGreaterThan(prop.material.color.r);
    let launched = false;
    let reacted = false;
    let firstRotation;
    let rotationChange = 0;
    let releaseChecked = false;
    const { releaseTime } = getManualAction(id).strike;
    const action = f.data.actions[plan.key];
    const handaxe = visual.projectileWeapon === 'handaxe';
    const travel = plan.delivery
      .position(plan.impactTime)
      .sub(plan.delivery.position(releaseTime))
      .normalize();
    const tumbleAxis = new three.Vector3(0, 1, 0).cross(travel).normalize();
    let previousShaft;
    let forwardTumble = Infinity;
    let impactPosition;
    let impactRotation;
    let edgeGap;
    let postImpactTravel = 0;
    let lastVisible = 0;
    let flyingAfterImpact = true;
    for (let frame = 0; plan.playing && frame < 480; frame++) {
      stepHumanoid(f, frame % 2 ? 1 / 80 : 1 / 120);
      launched ||= !!prop.parent && prop.position.x > start.x + 0.6;
      reacted ||= f.targetData.current.startsWith('combatHitReaction');
      if (prop.parent && action.time >= releaseTime && action.time < plan.impactTime) {
        firstRotation ??= prop.quaternion.clone();
        rotationChange = Math.max(rotationChange, prop.quaternion.angleTo(firstRotation));
        if (handaxe) {
          const shaft = new three.Vector3(0, 1, 0).applyQuaternion(prop.quaternion);
          if (previousShaft)
            forwardTumble = Math.min(forwardTumble, previousShaft.cross(shaft).dot(tumbleAxis));
          previousShaft = shaft;
        }
        if (id === 'action-cast-quick' && !releaseChecked) {
          const hand = f.mesh
            .getObjectByName('mixamorigLeftHand')
            .getWorldPosition(new three.Vector3());
          expect(prop.position.distanceTo(hand)).toBeLessThan(0.005);
          releaseChecked = true;
        }
      }
      if (handaxe && prop.parent && plan.impacted) {
        if (!impactPosition) {
          impactPosition = prop.position.clone();
          impactRotation = prop.quaternion.clone();
          if (result === 'hit') {
            const edge = bladeVertices(prop).map(({ local, mesh }) => mesh.localToWorld(local));
            edgeGap = measureBodyContact(edge, f.target.__threeMesh).gap;
          }
        } else if (result === 'hit') {
          expect(prop.position.distanceTo(impactPosition)).toBeLessThan(1e-6);
          expect(prop.quaternion.angleTo(impactRotation)).toBeLessThan(1e-6);
        } else {
          const distance = prop.position.clone().sub(impactPosition).dot(travel);
          flyingAfterImpact &&= distance > postImpactTravel;
          postImpactTravel = distance;
        }
        lastVisible = action.time;
      }
    }
    if (id === 'action-cast-quick') expect(releaseChecked).toBe(true);
    if (handaxe) {
      if (result === 'hit') expect(edgeGap).toBeLessThan(0.02);
      expect(rotationChange).toBeGreaterThan(Math.PI / 2);
      expect(forwardTumble).toBeGreaterThan(0);
      expect(lastVisible - plan.impactTime).toBeGreaterThan(0.06);
      expect(lastVisible - plan.impactTime).toBeLessThan(0.25);
      if (result === 'miss') {
        expect(flyingAfterImpact).toBe(true);
        expect(postImpactTravel).toBeGreaterThan(0.25);
        expect(plan.defence.kind).toMatch(/^sway/);
      }
    }
    if (visual.projectileWeapon === 'javelin') {
      const direction = plan.delivery
        .position(plan.impactTime)
        .sub(plan.delivery.position(releaseTime))
        .normalize();
      expect(
        new three.Vector3(0, 1, 0).applyQuaternion(firstRotation).dot(direction)
      ).toBeGreaterThan(0.999);
      expect(rotationChange).toBeLessThan(1e-6);
    }
    expect(launched).toBe(true);
    expect(plan.impacted).toBe(true);
    expect(reacted).toBe(result === 'hit');
    expect(prop.parent).toBeNull();
    expect(f.token.world).toEqual(start);
    expect(f.target.world).toEqual(destination);
  },
  120000
);

test.each([
  ['knight', 'sword', 'hit', ['combat-blade-cycle-a', 'combat-blade-cycle-b']],
  ['mutant', 'sword', 'hit', ['combat-blade-cycle-a', 'combat-blade-cycle-b']],
  ['knight', 'sword', 'whiff', ['combat-blade-cycle-a', 'combat-blade-cycle-b']],
  ['knight', 'sword', 'hit', ['combat-blade-light-a', 'combat-blade-light-c']],
  ['knight', 'greatsword', 'hit', ['combat-blade-heavy-a', 'combat-blade-heavy-b']],
  ['knight', 'dagger', 'hit', ['combat-blade-cycle-a', 'combat-blade-cycle-a']],
  ['knight', 'handaxe', 'hit', ['combat-blade-cycle-a', 'combat-blade-cycle-a']],
  ['knight', 'axe', 'hit', ['combat-blade-cycle-a', 'combat-blade-cycle-b']],
  ['knight', 'pick', 'hit', ['combat-blade-cycle-a', 'combat-blade-cycle-a']],
])(
  '%s %s %s followed by a hit links the motions without inventing a contact (%j)',
  async (type, weapon, firstOutcome, strikes) => {
    const f = await pair(type, weapon);
    const world = { ...f.token.world };
    const targetWorld = { ...f.target.world };
    const placement = {
      mapId: 'map-main',
      gridX: f.token.gridX,
      gridY: f.token.gridY,
      facingAngle: f.token.facingAngle,
      pose: { kind: 'ground', world },
    };
    const entries = strikes.map((actionId, index) => ({
      kind: 'emote',
      tokenId: f.token.id,
      commandId: `authored-combo-cut-${index}`,
      actionId,
      animationKey: getManualAction(actionId).animation.key,
      attackSeries: true,
      combo: { batch: 'authored-combo-test', index, size: 2 },
      placement,
      ...(index === 0 && firstOutcome === 'whiff'
        ? {
            resolution: { targetId: f.target.id, result: 'miss' },
            defence: {
              ...contact(f, weapon),
              result: 'miss',
              actionId: 'combat-evasion',
              profile: 'whiff',
            },
          }
        : { resolution: { targetId: f.target.id, result: 'hit' }, contact: contact(f, weapon) }),
    }));
    let done = false;
    const playing = playAttackVisuals(f.gm, entries, (entry, flow) =>
      f.adapter.playApprovedVisual(f.token, entry, flow)
    ).finally(() => {
      done = true;
    });
    const cuts = new Set();
    const impacts = new Set();
    const impactFrames = [];
    const reactions = new Set();
    const toes = ['LeftToeBase', 'RightToeBase'].map((name) =>
      f.mesh.getObjectByName(`mixamorig${name}`)
    );
    const feet = () => toes.map((toe) => toe.getWorldPosition(new three.Vector3()));
    let previousFeet = feet();
    let previousRoot = f.mesh.position.clone();
    let openingSlide = 0;
    for (let frame = 0; frame < 500 && !done; frame++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      stepHumanoid(f, 1 / 120);
      if (f.data.current.startsWith('combatRegularComboCut')) cuts.add(f.data.current);
      const plan = f.adapter._combatContacts?.get(f.token);
      const currentFeet = feet();
      const root = f.mesh.position.clone();
      if (
        plan?.playing &&
        !plan.impacted &&
        impacts.size === 0 &&
        root.distanceTo(previousRoot) > 0.0002
      ) {
        openingSlide += Math.min(
          ...currentFeet.map((foot, index) =>
            Math.hypot(foot.x - previousFeet[index].x, foot.z - previousFeet[index].z)
          )
        );
      }
      previousFeet = currentFeet;
      previousRoot = root;
      if (plan?.impacted && !impacts.has(plan)) {
        impacts.add(plan);
        impactFrames.push(frame);
        if (plan.contact.result === 'hit') {
          expect(plan.reaction || plan.hitResponse).toBeTruthy();
          reactions.add(plan);
          const edge = bladeVertices(f.mesh.getObjectByName('EquippedWeapon')).map(
            ({ mesh, local }) => mesh.localToWorld(local)
          );
          expect(measureBodyContact(edge, f.target.__threeMesh).gap).toBeLessThan(0.02);
        } else expect(f.targetData.current).not.toMatch(/^combatHitReaction/);
      }
      if (impacts.size === 1) expect(f.data.current).not.toBe('idle');
    }
    expect(done).toBe(true);
    expect(await playing).toEqual([{ completed: true }, { completed: true }]);
    expect(impacts.size).toBe(2);
    expect(reactions.size).toBe(firstOutcome === 'hit' ? 2 : 1);
    expect([...reactions].every(({ responseShown }) => responseShown)).toBe(true);
    const shortBlade = ['dagger', 'handaxe'].includes(weapon);
    if (firstOutcome === 'hit' && strikes[0].includes('-cycle-') && !shortBlade) {
      expect([...cuts]).toEqual(['combatRegularComboCut0', 'combatRegularComboCut1']);
      expect(impactFrames[1] - impactFrames[0]).toBeLessThan(95);
    } else expect([...cuts]).toEqual([]);
    if (shortBlade || strikes[0].includes('-light-') || weapon === 'greatsword') {
      const source = weapon === 'greatsword' ? 'Sword_Heavy_Combo' : 'Sword_Light_Combo';
      expect([...impacts].map((plan) => f.data.actions[plan.key].getClip().name)).toEqual([
        source,
        source,
      ]);
      expect(impactFrames[1] - impactFrames[0]).toBeLessThan(114);
      if (source === 'Sword_Light_Combo') expect(openingSlide).toBeLessThan(0.025);
    }
    expect(f.token.world).toEqual(world);
    expect(f.target.world).toEqual(targetWorld);
  },
  30000
);

test('the Greatsword B-C-B miss queue links defenses without a full reset after each swing', async () => {
  const f = await pair('female-archer', 'greatsword');
  f.token.facingAngle = Math.PI / 4;
  f.adapter.updateTokenOrientation(f.token, { record: false });
  f.token.publicCombatStance = 'heavy';
  f.target.publicCombatStance = 'unarmed';
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
  const world = { ...f.token.world };
  const targetWorld = { ...f.target.world };
  const placement = {
    mapId: 'map-main',
    gridX: f.token.gridX,
    gridY: f.token.gridY,
    facingAngle: f.token.facingAngle,
    pose: { kind: 'ground', world },
  };
  const strikes = ['combat-blade-heavy-b', 'combat-blade-heavy-c', 'combat-blade-heavy-b'];
  const entries = strikes.map((actionId, index) => {
    const action = getManualAction(actionId);
    return {
      kind: 'emote',
      tokenId: f.token.id,
      commandId: `greatsword-miss-cut-${index}`,
      actionId,
      animationKey: action.animation.key,
      attackSeries: true,
      combo: { batch: 'greatsword-miss-combo', index, size: strikes.length },
      placement,
      resolution: { targetId: f.target.id, result: 'miss' },
      defence: {
        ...contact(f, 'greatsword'),
        result: 'miss',
        actionId: action.strike.defence,
        profile: action.strike.evasion,
      },
    };
  });
  let done = false;
  const plans = new Map();
  const playing = playAttackVisuals(f.gm, entries, (entry, flow) =>
    f.adapter.playApprovedVisual(f.token, entry, flow)
  ).finally(() => {
    done = true;
  });
  const head = f.target.__threeMesh.getObjectByName('mixamorigHead');
  const deadline = Date.now() + 90000;
  for (let frame = 0; frame < 900 && !done && Date.now() < deadline;) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const plan = f.adapter._combatContacts?.get(f.token);
    if (!plan?.playing) continue;
    stepHumanoid(f, 1 / 60);
    frame++;
    if (plan?.playing && !plans.has(plan))
      plans.set(plan, { start: head.getWorldPosition(new three.Vector3()) });
    const sample = plans.get(plan);
    if (plan?.impacted && sample && sample.beat === undefined) {
      sample.beat = frame / 60;
      sample.travel = head.getWorldPosition(new three.Vector3()).distanceTo(sample.start);
    }
    expect(f.targetData.current).not.toMatch(/^combatHitReaction/);
  }
  expect(done).toBe(true);
  expect(await playing).toEqual(entries.map(() => ({ completed: true })));
  const beats = [...plans.values()];
  expect(beats).toHaveLength(3);
  expect(beats.every(({ travel }) => travel > 0.06)).toBe(true);
  expect([...plans.keys()].map((plan) => plan.combo?.keepReach)).toEqual([true, true, false]);
  expect([...plans.keys()].map((plan) => f.data.actions[plan.key].getClip().name)).toEqual(
    strikes.map(() => 'Sword_Heavy_Combo')
  );
  expect(beats[1].beat - beats[0].beat).toBeLessThan(0.95);
  expect(beats[2].beat - beats[1].beat).toBeLessThan(0.95);
  expect(f.token.world).toEqual(world);
  expect(f.target.world).toEqual(targetWorld);
}, 120000);

test.each([
  {
    name: 'repeated committed kicks retain the checked kick-to-kick',
    strikes: ['kick', 'kick', 'hook', 'kick', 'hook'],
    retained: [true, true, false, true, false],
    limbs: ['right-foot', 'right-foot', 'right-hand', 'right-foot', 'right-hand'],
  },
  {
    name: 'the authored knee, cross and uppercut connect straight into two more strikes',
    strikes: ['kick', 'hook', 'kick', 'hook', 'kick'],
    retained: [true, true, true, true, false],
    limbs: ['right-knee', 'right-hand', 'left-hand', 'right-hand', 'right-foot'],
  },
  {
    name: 'a miss-hit-miss-hit-miss string still shows the fifth defense from the close stance',
    strikes: ['hook', 'kick', 'hook', 'kick', 'hook'],
    retained: [true, true, true, true, false],
    limbs: ['right-knee', 'right-hand', 'left-hand', 'right-foot', 'right-hand'],
    mixed: true,
  },
])(
  'five unarmed beats: $name',
  async ({ strikes, retained, limbs, mixed }) => {
    const f = await pair('knight', null);
    f.token.publicCombatStance = 'unarmed';
    f.target.publicCombatStance = 'unarmed';
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
    const placement = {
      mapId: 'map-main',
      gridX: f.token.gridX,
      gridY: f.token.gridY,
      facingAngle: f.token.facingAngle,
      pose: { kind: 'ground', world: { ...f.token.world } },
    };
    const entries = strikes.map((strike, index) => {
      const actionId = `combat-unarmed-${strike}`;
      const action = getManualAction(actionId);
      const hit = !mixed || index % 2 !== 0;
      const result = hit ? 'hit' : 'miss';
      const pin = {
        targetId: f.target.id,
        origin: { ...f.target.world },
        facingAngle: f.target.facingAngle,
        mapId: 'map-main',
        result,
        limb: action.strike.limb,
      };
      return {
        kind: 'emote',
        tokenId: f.token.id,
        commandId: `flurry-presentation-${index}`,
        actionId,
        animationKey: action.animation.key,
        attackSeries: true,
        combo: { batch: 'flurry-presentation', index, size: 5 },
        placement,
        resolution: { targetId: f.target.id, result },
        ...(hit
          ? { contact: pin }
          : {
              defence: { ...pin, actionId: action.strike.defence, profile: action.strike.evasion },
            }),
      };
    });
    const started = [];
    const impacted = new Map();
    const beatTimes = [];
    let time = 0;
    let done = false;
    const play = (entry, flow) => {
      started.push(flow.prepared?.contact);
      return f.adapter.playApprovedVisual(f.token, entry, flow);
    };
    const playing = playAttackVisuals(f.gm, entries, play).finally(() => (done = true));
    const duplicate = playAttackVisuals(f.gm, entries, play);
    const deadline = Date.now() + 45000;
    for (let frame = 0; frame < 700 && !done && Date.now() < deadline;) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const plan = f.adapter._combatContacts?.get(f.token);
      if (!plan?.playing) continue;
      const delta = [1 / 60, 1 / 25, 0.095][frame++ % 3];
      stepHumanoid(f, delta);
      time += delta;
      if (plan?.impacted && !impacted.has(plan)) {
        const direction = f.target.__threeMesh
          .getWorldPosition(new three.Vector3())
          .sub(f.mesh.getWorldPosition(new three.Vector3()))
          .normalize();
        const points = strikingSkin(f.mesh, plan.contact.limb)
          .map(({ mesh, index }) =>
            mesh.localToWorld(mesh.getVertexPosition(index, new three.Vector3()))
          )
          .sort((a, b) => b.dot(direction) - a.dot(direction))
          .slice(0, 24);
        impacted.set(plan, measureBodyContact(points, f.target.__threeMesh).gap);
        beatTimes.push(time);
      }
    }
    expect(done).toBe(true);
    expect(await playing).toEqual(entries.map(() => ({ completed: true })));
    expect(await duplicate).toEqual(
      entries.map(() => ({ completed: false, reason: 'duplicate-presentation' }))
    );
    expect(started.map((plan) => plan?.combo.keepReach)).toEqual(retained);
    expect(started.map((plan) => plan?.contact.limb)).toEqual(limbs);
    if (limbs[0] === 'right-knee') {
      expect(started.slice(0, 3).map((plan) => f.data.actions[plan.key].getClip().name)).toEqual([
        'Melee_Combo',
        'Melee_Combo',
        'Melee_Combo',
      ]);
      expect(beatTimes[4] - beatTimes[3]).toBeLessThan(1.18);
    }
    expect([...impacted.keys()]).toEqual(started);
    for (const [plan, gap] of impacted) {
      if (plan.contact.result === 'hit') {
        expect(gap).toBeLessThan(0.02);
        expect(plan.responseShown).toBe(true);
      } else {
        expect(gap).toBeGreaterThan(0.02);
        expect(plan.defence.kind).toMatch(/^(hop|sway)/);
        expect(plan.hitResponse).toBeUndefined();
      }
    }
    expect(f.token.world).toEqual(placement.pose.world);
    expect(f.target.world).toEqual((entries[0].contact ?? entries[0].defence).origin);
  },
  60000
);

test('sequenced unarmed motions wait for contact and defender recovery before the next dodge', async () => {
  const f = await pair('knight', null);
  f.token.publicCombatStance = 'unarmed';
  f.target.publicCombatStance = 'unarmed';
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
  const pin = {
    targetId: f.target.id,
    origin: { ...f.target.world },
    mapId: 'map-main',
    facingAngle: f.target.facingAngle,
  };
  const events = [];
  const hook = {
    kind: 'emote',
    tokenId: f.token.id,
    commandId: 'approved-series-hook',
    actionId: 'combat-unarmed-hook',
    animationKey: 'combatUnarmedHook',
    attackSeries: true,
    placement: {
      mapId: 'map-main',
      gridX: f.token.gridX,
      gridY: f.token.gridY,
      facingAngle: f.token.facingAngle,
      pose: { kind: 'ground', world: { ...f.token.world } },
    },
    resolution: { targetId: f.target.id, result: 'hit' },
    contact: { ...pin, result: 'hit', limb: 'right-hand' },
  };
  const first = f.adapter.playApprovedVisual(f.token, hook);
  const duplicate = f.adapter.playApprovedVisual(f.token, hook);
  let duplicateFinished = false;
  const repeated = duplicate.then((result) => {
    duplicateFinished = true;
    return result;
  });
  let done = false;
  const playing = (async () => {
    try {
      expect(await first).toEqual({ completed: true });
      expect(await repeated).toEqual({ completed: false, reason: 'duplicate-presentation' });
      events.push('hook recovered');
      expect(f.adapter._getManualAnimationState(f.target)).toBeNull();
      expect(
        await f.adapter.playTokenAction(f.token, 'combat-unarmed-kick', {
          approved: true,
          waitForFinish: true,
          defence: {
            ...pin,
            result: 'miss',
            limb: 'right-foot',
            actionId: 'combat-evasion',
            profile: 'low',
          },
        })
      ).toBe(true);
      events.push('kick recovered');
    } finally {
      done = true;
    }
  })();
  for (let frame = 0; frame < 650 && !done; frame++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    stepHumanoid(f, 1 / 60);
    if (f.data.current === 'combatUnarmedHook') {
      expect(events).toHaveLength(0);
      expect(duplicateFinished).toBe(false);
    }
    if (f.data.current === 'combatUnarmedKick') expect(events).toEqual(['hook recovered']);
  }
  expect(done).toBe(true);
  await playing;
  expect(events).toEqual(['hook recovered', 'kick recovered']);
  expect(f.target.world).toEqual(pin.origin);
}, 30000);

test('the shove attempt braces and recovers without moving or animating the target', async () => {
  const f = await pair('knight', null);
  const origin = { ...f.token.world };
  const target = { ...f.target.world };
  const previous = f.targetData.current;
  await f.adapter.playTokenAction(f.token, 'action-shove-attempt', { approved: true });
  expect(f.data.current).toBe('combatShoveAttempt');
  for (let frame = 0; frame < 180; frame++) stepHumanoid(f, 1 / 60);
  expect(f.data.current).toBe('idle');
  expect(f.targetData.current).toBe(previous);
  expect(f.token.world).toEqual(origin);
  expect(f.target.world).toEqual(target);
});

test.each([
  ['knight', 'sword', 'combat-blade-cycle-a', 1, 'hop'],
  ['knight', 'sword', 'combat-blade-cycle-b', 1, 'hop'],
  ['knight', 'sword', 'combat-blade-b', 1, 'hop'],
  ['knight', 'sword', 'combat-blade-c', 1, 'hop'],
  ['mutant', 'axe', 'combat-blade-b', 1, 'hop'],
  ['knight', 'dagger', 'combat-blade-cycle-a', 1, 'hop'],
  ['knight', 'sword', 'combat-blade-cycle-b', 0.75, 'sway'],
  ['knight', 'sword', 'combat-blade-c', 1, 'wide miss'],
])(
  '%s %s %s uses an in-place response against a %s-scale defender (%s)',
  async (type, style, command, defenderScale, expectedKind) => {
    const f = await pair(type, style);
    f.target.__threeMesh.scale.multiplyScalar(defenderScale);
    f.target.__threeMesh.updateMatrixWorld(true);
    const guard = cloneSkeleton(f.target.__threeMesh);
    guard.updateMatrixWorld(true);
    const head = f.target.__threeMesh.getObjectByName('mixamorigHead');
    const height = head.getWorldPosition(new three.Vector3()).y;
    const root = f.target.__threeMesh.getObjectByName('mixamorigHips');
    const rootOrigin = root.getWorldPosition(new three.Vector3());
    const chest = f.target.__threeMesh.getObjectByName('mixamorigSpine2');
    const chestStartInverse = chest.getWorldQuaternion(new three.Quaternion()).invert();
    const knee = f.target.__threeMesh.getObjectByName('mixamorigLeftLeg');
    const kneeStart = knee.quaternion.clone();
    const headSkin = strikingSkin(f.target.__threeMesh, 'head')[0];
    expect(headSkin).toBeDefined();
    const surfaceOrigin = headSkin.mesh
      .getVertexPosition(headSkin.index, new three.Vector3())
      .applyMatrix4(headSkin.mesh.matrixWorld);
    const feet = ['LeftToeBase', 'RightToeBase'].map((name) =>
      f.target.__threeMesh.getObjectByName(`mixamorig${name}`)
    );
    const planted = feet.map((bone) => bone.getWorldPosition(new three.Vector3()));
    const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
    await f.adapter.playTokenAction(f.token, command, {
      approved: true,
      defence: {
        targetId: f.target.id,
        result: 'miss',
        origin: { ...f.target.world },
        mapId: 'map-main',
        facingAngle: f.target.facingAngle,
        weapon: style,
        actionId: getManualAction(command).strike.defence,
        profile: expectedKind === 'wide miss' ? 'whiff' : getManualAction(command).strike.evasion,
      },
    });
    const active = f.adapter._getManualAnimationState(f.token);
    const plan = active.combatPlacement;
    expect(plan.defence.kind).toMatch(
      new RegExp(`^${expectedKind === 'wide miss' ? 'sway' : expectedKind}`)
    );
    let maximumEvasion = 0;
    let maximumFootMotion = 0;
    let hipLoad = 0;
    let kneeFlex = 0;
    let impactTurn = 0;
    let verticalMotion = 0;
    let surfaceMotion = 0;
    let clearance = Infinity;
    let standingContact = Infinity;
    let measuredImpact = false;
    const cutting = bladeVertices(f.mesh.getObjectByName('EquippedWeapon'));
    const stride = Math.max(1, Math.ceil(cutting.length / 24));
    const stencil = cutting.filter((_, index) => index % stride === 0);
    const impactTime = getManualAction(command).strike.impactTime;
    const probes = [impactTime - 0.1, impactTime, impactTime + 0.1];
    let probe = 0;
    for (let frame = 0; frame < 480; frame++) {
      stepHumanoid(f, 1 / 120);
      f.adapter._neutralizeRootMotion(f.target);
      f.target.__threeMesh.updateMatrixWorld(true);
      const rootPosition = root.getWorldPosition(new three.Vector3());
      verticalMotion = Math.max(verticalMotion, rootPosition.y - rootOrigin.y);
      surfaceMotion = Math.max(
        surfaceMotion,
        headSkin.mesh
          .getVertexPosition(headSkin.index, new three.Vector3())
          .applyMatrix4(headSkin.mesh.matrixWorld)
          .distanceTo(surfaceOrigin)
      );
      if (expectedKind === 'sway') {
        for (const [index, bone] of feet.entries())
          maximumFootMotion = Math.max(
            maximumFootMotion,
            bone.getWorldPosition(new three.Vector3()).distanceTo(planted[index])
          );
        hipLoad = Math.max(hipLoad, rootOrigin.y - rootPosition.y);
        kneeFlex = Math.max(kneeFlex, knee.quaternion.angleTo(kneeStart));
      }
      maximumEvasion = Math.max(
        maximumEvasion,
        Math.hypot(rootPosition.x - rootOrigin.x, rootPosition.z - rootOrigin.z)
      );
      const manual = f.adapter._getManualAnimationState(f.token);
      const action = manual && f.data.actions[manual.key];
      if (action?.time >= probes[probe]) {
        probe++;
        const points = stencil.map((point) =>
          point.local.clone().applyMatrix4(point.mesh.matrixWorld)
        );
        const metal = new three.Box3().setFromObject(
          f.mesh.getObjectByName('EquippedWeapon'),
          true
        );
        const body = new three.Box3().setFromObject(f.target.__threeMesh, true);
        const gap = Math.hypot(
          ...['x', 'y', 'z'].map((axis) =>
            Math.max(0, metal.min[axis] - body.max[axis], body.min[axis] - metal.max[axis])
          )
        );
        clearance = Math.min(
          clearance,
          gap > 0.02 ? gap : measureBodyContact(points, f.target.__threeMesh).gap
        );
        if (manual.combatPlacement?.impacted && !measuredImpact) {
          standingContact = measureBodyContact(
            cutting.map((point) => point.local.clone().applyMatrix4(point.mesh.matrixWorld)),
            guard
          ).gap;
          if (expectedKind === 'sway') {
            const rotation = chest
              .getWorldQuaternion(new three.Quaternion())
              .multiply(chestStartInverse);
            impactTurn = 2 * Math.atan2(rotation.y * Math.sign(rotation.w), Math.abs(rotation.w));
          }
          measuredImpact = true;
        }
      }
      expect(f.targetData.current).not.toMatch(/^combatHitReaction/);
      expect(f.token.world).toEqual(before.attacker);
      expect(f.target.world).toEqual(before.target);
    }
    expect(maximumEvasion).toBeLessThan(0.001);
    if (expectedKind === 'sway') {
      expect(maximumFootMotion).toBeLessThan(0.001);
      expect(surfaceMotion).toBeGreaterThan(0.08);
      expect(Math.abs(plan.strikeTravel.z)).toBeGreaterThan(0.025);
      expect(impactTurn * Math.sign(plan.strikeTravel.z)).toBeGreaterThan(0.12);
      expect(kneeFlex).toBeGreaterThan(0.08);
      expect(hipLoad).toBeGreaterThan(0.012);
      expect(hipLoad).toBeLessThan(0.07);
    } else if (expectedKind === 'hop') {
      expect(verticalMotion).toBeGreaterThan(0.3);
      expect(verticalMotion).toBeLessThanOrEqual(0.601);
    } else {
      expect(verticalMotion).toBeLessThan(0.001);
      expect(surfaceMotion).toBeGreaterThan(0.06);
    }
    expect(clearance).toBeGreaterThan(0.02);
    expect(standingContact).toBeLessThan(0.2);
    expect(head.getWorldPosition(new three.Vector3()).y).toBeCloseTo(height, 2);
    expect(f.targetData.mixer.timeScale).toBe(1);
    expect(f.adapter._combatContacts?.size ?? 0).toBe(0);
  },
  120000
);

test('review-world guarded low miss has a coordinated hop and bounded preparation work', async () => {
  const f = await reviewPair(true, 'magic');
  const body = f.target.__threeMesh;
  const bone = (name) => body.getObjectByName(`mixamorig${name}`);
  const point = (name) => bone(name).getWorldPosition(new three.Vector3());
  const hip = point('Hips');
  const torso = bone('Spine').quaternion.clone();
  const sides = ['Left', 'Right'];
  const wrists = sides.map((side) => point(`${side}Hand`).sub(hip));
  expect(f.targetData.current).toBe('combatMagicIdle');
  const obstacles = jest.spyOn(f.gm.campaignWorld, 'getObstacles');
  const command = 'combat-blade-cycle-a';
  const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
  await f.adapter.playTokenAction(f.token, command, {
    resolution: { targetId: f.target.id, result: 'miss' },
    defence: {
      targetId: f.target.id,
      result: 'miss',
      origin: { ...f.target.world },
      mapId: 'map-main',
      facingAngle: f.target.facingAngle,
      weapon: 'sword',
      actionId: getManualAction(command).strike.defence,
      profile: getManualAction(command).strike.evasion,
    },
  });
  const sceneQueries = obstacles.mock.calls.length;
  obstacles.mockRestore();
  const plan = f.adapter._getManualAnimationState(f.token).combatPlacement;
  const action = f.data.actions[plan.key];
  let compression = 0;
  for (let frame = 0; action.time < plan.impactTime - 1e-6 && frame < 240; frame++) {
    stepHumanoid(f);
    compression = Math.max(compression, hip.y - point('Hips').y);
  }
  const atPeak = point('Hips');
  const armTravel = sides.map((side, index) =>
    point(`${side}Hand`).sub(atPeak).distanceTo(wrists[index])
  );
  const torsoTurn = bone('Spine').quaternion.angleTo(torso);
  let landingCompression = 0;
  for (let frame = 0; plan.playing && frame < 240; frame++) {
    stepHumanoid(f);
    if (plan.playing) landingCompression = Math.max(landingCompression, hip.y - point('Hips').y);
  }
  expect(plan.defence.kind).toBe('hop');
  expect(Math.hypot(atPeak.x - hip.x, atPeak.z - hip.z)).toBeLessThan(0.001);
  expect(atPeak.y - hip.y).toBeGreaterThan(0.3);
  expect(Math.min(...armTravel)).toBeGreaterThan(0.06);
  expect(torsoTurn).toBeGreaterThan(0.12);
  expect(compression).toBeGreaterThan(0.02);
  expect(landingCompression).toBeGreaterThan(0.02);
  expect(sceneQueries).toBeLessThanOrEqual(4);
  expect(f.adapter._combatContacts.size).toBe(0);
  expect(f.targetData.current).toBe('combatMagicIdle');
  expect(f.targetData.mixer.timeScale).toBe(1);
  expect(f.token.world).toEqual(before.attacker);
  expect(f.target.world).toEqual(before.target);
}, 120000);

test('the standing cut clears the neutral caster on the real map facing the attacker', async () => {
  const f = await reviewPair(true, 'magic');
  f.target.facingAngle = 0;
  f.adapter.updateTokenOrientation(f.target, { record: false });
  const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
  await f.adapter.playTokenAction(f.token, 'combat-blade-cycle-b', {
    resolution: { targetId: f.target.id, result: 'miss' },
    defence: {
      ...contact(f, 'sword'),
      result: 'miss',
      actionId: 'combat-evasion',
      profile: 'upper',
    },
  });
  const { combatPlacement: plan } = f.adapter._getManualAnimationState(f.token);
  expect(plan.defence.kind).toMatch(/^(?:hop|sway)/);
  for (let frame = 0; plan.playing && frame < 240; frame++) stepHumanoid(f, 1 / 120);
  expect(plan.playing).toBe(false);
  expect(f.targetData.current).toBe('combatMagicIdle');
  expect(f.token.world).toEqual(before.attacker);
  expect(f.target.world).toEqual(before.target);
}, 120000);

test.each(['a', 'b', 'c'])(
  'light sword cut %s clears the facing caster and returns to guard without a hit reaction',
  async (variant) => {
    const f = await reviewPair(true, 'magic');
    f.target.facingAngle = 0;
    f.adapter.updateTokenOrientation(f.target, { record: false });
    const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
    const command = getManualAction(`combat-blade-light-${variant}`);
    await f.adapter.playTokenAction(f.token, command.id, {
      resolution: { targetId: f.target.id, result: 'miss' },
      defence: {
        ...contact(f, 'sword'),
        result: 'miss',
        actionId: command.strike.defence,
        profile: command.strike.evasion,
      },
    });
    const { combatPlacement: plan } = f.adapter._getManualAnimationState(f.token);
    expect(plan.defence.kind).toMatch(/^(?:hop|sway)/);
    const cutting = bladeVertices(f.mesh.getObjectByName('EquippedWeapon'));
    const stride = Math.max(1, Math.ceil(cutting.length / 24));
    const stencil = cutting.filter((_, index) => index % stride === 0);
    const probes = [
      0.08,
      plan.prepareDuration,
      plan.defence.peak - 1 / 60,
      plan.defence.peak,
      plan.defence.peak + 1 / 60,
      plan.prepareDuration + plan.recoveryStart,
    ].sort((a, b) => a - b);
    let minimumGap = Infinity;
    let probe = 0;
    for (let frame = 0; plan.playing && frame < 360; frame++) {
      stepHumanoid(f, 1 / 120);
      expect(f.targetData.current).not.toMatch(/^combatHitReaction/);
      const manual = f.adapter._getManualAnimationState(f.token);
      const action = f.data.actions[plan.key];
      const time = manual?.preparation?.elapsed ?? plan.prepareDuration + action.time;
      if (time >= probes[probe]) {
        probe++;
        f.target.__threeMesh.updateMatrixWorld(true);
        const points = stencil.map(({ local, mesh }) =>
          local.clone().applyMatrix4(mesh.matrixWorld)
        );
        minimumGap = Math.min(minimumGap, measureBodyContact(points, f.target.__threeMesh).gap);
      }
    }
    expect(probe).toBe(probes.length);
    expect(minimumGap).toBeGreaterThan(0.02);
    expect(plan.impacted).toBe(true);
    expect(plan.playing).toBe(false);
    expect(f.data.current).toBe('combatMeleeIdle');
    expect(f.targetData.current).toBe('combatMagicIdle');
    expect(f.targetData.mixer.timeScale).toBe(1);
    expect(f.token.world).toEqual(before.attacker);
    expect(f.target.world).toEqual(before.target);
  },
  120000
);

test.each(
  ['cycle-a', 'cycle-b', 'b', 'c', 'light-a', 'light-b', 'light-c'].flatMap((variant) => [
    [variant, false],
    [variant, true],
  ])
)(
  'review-world blade %s hit produces its target reaction (opposite side: %s)',
  async (variant, reversed) => {
    const f = await reviewPair(reversed);
    await f.adapter.playTokenAction(f.token, `combat-blade-${variant}`, {
      contact: contact(f, 'sword'),
      resolution: { targetId: f.target.id, result: 'hit' },
    });
    let reacted = false;
    for (let frame = 0; frame < 240; frame++) {
      stepHumanoid(f, 1 / 120);
      f.adapter._neutralizeRootMotion(f.target);
      reacted ||= f.targetData.current.startsWith('combatHitReaction');
    }
    expect(reacted).toBe(true);
  }
);

test.each([
  ['knight', 'sword', 'left', 'left-hand'],
  ['knight', null, 'right', 'right-hand'],
  ['knight', null, 'kick', 'right-foot'],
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
  ['knight', 'sword', 'light-a', 1 / 41, 'unarmed'],
  ['mutant', 'sword', 'light-b', 0.047, 'unarmed'],
  ['female-archer', 'sword', 'light-c', 0.071, 'unarmed'],
  ['knight', 'greatsword', 'heavy-a', 1 / 41, 'unarmed'],
  ['mutant', 'greataxe', 'heavy-a', 1 / 41, 'unarmed'],
  ['mutant', 'greataxe', 'heavy-b', 0.047, 'unarmed'],
  ['mutant', 'greataxe', 'heavy-c', 0.047, 'unarmed'],
  ['female-archer', 'greatsword', 'heavy-b', 0.047, 'unarmed'],
  ['female-archer', 'greatsword', 'heavy-c', 0.071, 'unarmed'],
  ['knight', 'axe', 'heavy-b', 1 / 41, 'unarmed'],
])(
  '%s %s cut %s makes real blade/body contact with %s-second frames',
  async (type, style, variant, delta, defenderStance = null) => {
    const f = await pair(type, style);
    const heavyGuard = variant.startsWith('heavy-') && style !== 'axe';
    if (defenderStance) {
      f.token.publicCombatStance = heavyGuard ? 'heavy' : 'melee';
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
    expect(f.data.current).toBe(
      heavyGuard ? 'combatHeavyIdle' : defenderStance ? 'combatMeleeIdle' : 'idle'
    );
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

test.each([
  ['female-archer', 'greatsword', 'a'],
  ['mutant', 'greataxe', 'a'],
  ['mutant', 'greataxe', 'b'],
  ['knight', 'axe', 'c'],
])('%s %s cut %s carries its edge through an unblocked hit', async (type, style, variant) => {
  const f = await pair(type, style);
  f.token.publicCombatStance = style === 'axe' ? 'melee' : 'heavy';
  f.target.publicCombatStance = 'unarmed';
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
  const weapon = f.mesh.getObjectByName('EquippedWeapon');
  const command = getManualAction(`combat-blade-heavy-${variant}`);
  const { impactTime, recoveryStart } = command.strike;
  await f.adapter.playTokenAction(f.token, command.id, {
    approved: true,
    contact: contact(f, style),
  });
  const action = f.data.actions[command.animation.key];
  const chest = f.mesh.getObjectByName('mixamorigSpine2');
  const poseAt = (time) => {
    for (let frame = 0; action.time < time - 1e-7 && frame < 300; frame++) stepHumanoid(f, 1 / 240);
    expect(action.time).toBeGreaterThanOrEqual(time - 1e-7);
    return {
      edge: weapon.localToWorld(new three.Vector3(0, weapon.userData.bladeSpan, 0)),
      shaft: new three.Vector3(0, 1, 0)
        .transformDirection(weapon.matrixWorld)
        .applyQuaternion(chest.getWorldQuaternion(new three.Quaternion()).invert()),
    };
  };
  const incoming = poseAt(impactTime - 1 / 60);
  const impact = poseAt(impactTime);
  const immediate = poseAt(impactTime + 1 / 60);
  const exit = [1 / 3, 2 / 3, 1].map((fraction) =>
    poseAt(impactTime + (recoveryStart - impactTime) * fraction)
  );
  const followThrough = exit.at(-1);
  const sweep = exit.reduce(
    (distance, pose, index) =>
      distance + pose.edge.distanceTo(index ? exit[index - 1].edge : impact.edge),
    0
  );
  const travel = impact.edge.clone().sub(incoming.edge).normalize();
  const projection = ({ edge }) => edge.clone().sub(impact.edge).dot(travel);
  expect({
    crossesImpact: projection(immediate) > 0.009,
    continuesPastImpact: sweep > 0.15,
    swingsRelativeToChest: impact.shaft.angleTo(followThrough.shaft) > Math.PI / 12,
  }).toEqual({ crossesImpact: true, continuesPastImpact: true, swingsRelativeToChest: true });
});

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

test.each([
  ['combat-blade-cycle-a', 'dagger'],
  ['combat-unarmed-left', 'dagger'],
  ['combat-unarmed-right', null],
])(
  '%s retreat retraces the authored approach instead of opposing its feet',
  async (commandId, style) => {
    const f = await pair('female-archer', style);
    if (style === 'greatsword') {
      f.token.publicCombatStance = 'heavy';
      await f.adapter.syncCombatStances();
      for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
    }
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
      : contact(f, style);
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

test.each([
  ['combat-unarmed-hook', 'right-hand'],
  ['combat-unarmed-kick', 'right-foot'],
])(
  '%s steps to contact and back without dragging its grounded support foot',
  async (id, limb) => {
    const f = await pair('knight', null);
    f.token.publicCombatStance = 'unarmed';
    f.target.publicCombatStance = 'unarmed';
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 24; frame++) stepHumanoid(f, 1 / 60);
    const toes = ['Left', 'Right'].map((side) => f.mesh.getObjectByName(`mixamorig${side}ToeBase`));
    const feet = () => toes.map((toe) => toe.getWorldPosition(new three.Vector3()));
    const start = f.mesh.position.clone();
    const canonical = { ...f.token.world };
    await f.adapter.playTokenAction(f.token, id, {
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
    const plan = f.adapter._combatContacts.get(f.token);
    let previousFeet = feet();
    let previousRoot = start;
    const drift = { approach: 0, return: 0 };
    const movingFrames = { approach: 0, return: 0 };
    for (let frame = 0; plan.playing && frame < 550; frame++) {
      stepHumanoid(f, 1 / 120);
      const currentFeet = feet();
      const root = f.mesh.position.clone();
      if (plan.playing && root.distanceTo(previousRoot) > 0.0002) {
        const direction = plan.impacted ? 'return' : 'approach';
        const travel = currentFeet.map((foot, index) =>
          Math.hypot(foot.x - previousFeet[index].x, foot.z - previousFeet[index].z)
        );
        drift[direction] += Math.min(...travel);
        movingFrames[direction]++;
      }
      previousFeet = currentFeet;
      previousRoot = root;
    }
    expect(plan.impacted).toBe(true);
    expect(movingFrames.approach).toBeGreaterThan(8);
    expect(movingFrames.return).toBeGreaterThan(8);
    expect(drift.approach).toBeLessThan(0.025);
    expect(drift.return).toBeLessThan(0.025);
    expect(f.mesh.position.distanceTo(start)).toBeLessThan(1e-6);
    expect(f.token.world).toEqual(canonical);
  },
  30000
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

test.each(['hit', 'miss'])(
  'cancelling a modular %s preparation releases the defender and allows the cut to play again',
  async (outcome) => {
    const f = await pair('knight', 'sword');
    await f.adapter.playTokenAction(f.token, 'combat-blade-b', {
      approved: true,
      [outcome === 'hit' ? 'contact' : 'defence']: {
        ...contact(f, 'sword'),
        result: outcome,
        ...(outcome === 'miss' ? { actionId: 'action-dodge' } : {}),
      },
    });
    stepHumanoid(f, 0.1);
    const manual = f.adapter._getManualAnimationState(f.token);
    expect(f.data.actions[manual.key].time).toBe(0);
    expect(f.targetData.mixer.timeScale).toBe(0);
    f.adapter.releaseTokenVisual(f.target);
    expect(f.targetData.mixer.timeScale).toBe(1);
    expect(f.adapter._combatContacts.size).toBe(0);
    expect(f.data.current).toBe('idle');
    await f.adapter.playTokenAction(f.token, 'combat-blade-b', { approved: true });
    for (let frame = 0; frame < 60; frame++) stepHumanoid(f);
    expect(f.data.actions.combatBladeRegularB.time).toBeGreaterThan(0);
  },
  60000
);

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

test.each(['hit', 'miss'])(
  'shared %s metadata uses canonical placements and stale target snapshots are discarded',
  async (outcome) => {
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
      [outcome === 'hit' ? 'contact' : 'defence']: {
        ...contact(f, 'sword'),
        result: outcome,
        ...(outcome === 'miss' ? { actionId: 'action-dodge' } : {}),
      },
      resolution: { targetId: f.target.id, result: outcome },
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
    expect(published[0].resolution).toEqual({ targetId: f.target.id, result: outcome });
    expect(published[0][outcome === 'hit' ? 'contact' : 'defence'].origin).toEqual(f.target.world);
    expect(published[0].placement.pose.world).toEqual(f.token.world);
    scene.creatures[1].pose.world.x += 1;
    expect(f.adapter.getSharedPresentations(scene)).toEqual([]);
    expect(f.adapter._sharedVisualPresentations.size).toBe(0);
    f.adapter._cancelCombatContact(f.token);
  },
  60000
);

test('a low ceiling rejects an unsafe hop without moving or reserving either actor', async () => {
  const f = await pair('knight', 'sword');
  const before = { attacker: { ...f.token.world }, target: { ...f.target.world } };
  f.gm.placeableMeshPool = {
    targetingCoverBounds: () => [{ min: { x: 6, y: 0.95, z: 4 }, max: { x: 7, y: 1.8, z: 5 } }],
  };
  const actual = EvasionMotion.stationaryEvasionOptions;
  const probe = jest
    .spyOn(EvasionMotion, 'stationaryEvasionOptions')
    .mockImplementation(async (...args) =>
      (await actual(...args)).filter((option) => option.kind === 'hop')
    );
  try {
    await expect(
      f.adapter.playTokenAction(f.token, 'combat-blade-cycle-a', {
        approved: true,
        defence: { ...contact(f, 'sword'), result: 'miss', actionId: 'action-dodge' },
      })
    ).rejects.toThrow(/clear supported space.*stationary evasion/);
    expect(f.adapter._combatContacts.size).toBe(0);
    expect(f.targetData.mixer.timeScale).toBe(1);
    expect(f.token.world).toEqual(before.attacker);
    expect(f.target.world).toEqual(before.target);
  } finally {
    probe.mockRestore();
  }
}, 60000);

test('a new obstruction after planning starts is rechecked before the dodge plays', async () => {
  const f = await pair('knight', 'sword');
  let obstructed = false;
  f.gm.placeableMeshPool = {
    targetingCoverBounds: () =>
      obstructed ? [{ min: { x: 6, y: 0.4, z: 4 }, max: { x: 7, y: 1.8, z: 5 } }] : [],
  };
  const original = EvasionMotion.stationaryEvasionOptions;
  const probe = jest
    .spyOn(EvasionMotion, 'stationaryEvasionOptions')
    .mockImplementation(async (...args) => {
      const options = await original(...args);
      obstructed = true;
      return options;
    });
  try {
    await expect(
      f.adapter.playTokenAction(f.token, 'combat-blade-cycle-a', {
        approved: true,
        defence: { ...contact(f, 'sword'), result: 'miss', actionId: 'action-dodge' },
      })
    ).rejects.toThrow(/melee space changed/);
    expect(f.adapter._combatContacts.size).toBe(0);
    expect(f.targetData.mixer.timeScale).toBe(1);
    expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  } finally {
    probe.mockRestore();
  }
}, 60000);

test('a response that clears impact but returns through the follow-through is rejected', async () => {
  const f = await pair('knight', 'sword');
  await f.adapter.playTokenAction(f.token, 'combat-blade-cycle-a', {
    approved: true,
    defence: { ...contact(f, 'sword'), result: 'miss', actionId: 'action-dodge' },
  });
  const plan = f.adapter._getManualAnimationState(f.token).combatPlacement;
  const original = plan.defence;
  const preview = new three.Group();
  f.mesh.matrixWorld.decompose(preview.position, preview.quaternion, preview.scale);
  const model = await f.adapter._cloneTemplate(f.data.templateRoot);
  preview.add(model);
  model
    .getObjectByName('mixamorigRightHand')
    .add(f.mesh.getObjectByName('EquippedWeapon').clone(true));
  const bad = {
    ...original,
    pose: (root, elapsed) => {
      if (elapsed > original.peak + 0.001 && elapsed < original.peak + 0.05) {
        original.restore(root);
        root.getObjectByName('mixamorigSpine').scale.multiplyScalar(3);
        root.updateMatrixWorld(true);
      } else original.pose(root, elapsed);
    },
    poseKey: (elapsed) =>
      elapsed > original.peak + 0.001 && elapsed < original.peak + 0.05
        ? 'unsafe-return'
        : original.poseKey(elapsed),
  };
  try {
    expect(await verifyStationaryEvasion(f.adapter, plan, preview, bad, three)).toMatch(
      /full weapon sweep/
    );
  } finally {
    f.adapter._cancelCombatContact(f.token);
  }
  expect(f.adapter._combatContacts.size).toBe(0);
  expect(f.targetData.mixer.timeScale).toBe(1);
}, 60000);
