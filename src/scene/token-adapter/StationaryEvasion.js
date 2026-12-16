import { getManualAction } from '../../config/HumanoidActionCatalog.js';
import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import { aimChild, chestFrame, combatArmRig, reachWithLimb } from './LimbPose.js';
import { makeWard, releaseCombatProp, seatShieldOnHand } from './CombatProps.js';

const smooth = (value) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const hopFrames = [9, 15, 24, 33, 39]; // Load, takeoff, tuck, touchdown, absorb.
const HOP_HEIGHTS = [0.35, 0.5, 0.6];
const HOP_LANDING_SETTLE = 0.16;
const halfHop = (tiles) => Math.sqrt((2 * tiles) / (32.174 / 5));
export const QUICK_HOP_RECOVERY = halfHop(HOP_HEIGHTS[0]) + HOP_LANDING_SETTLE;
const SWAY_RECOVERY = 0.22;
const hopPoses = new WeakMap();
const arms = /^mixamorig(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand)/;

export function allowsActiveEvasion(attacker, target) {
  return ![attacker, target].some((token) =>
    getTokenConditions(token).some((condition) =>
      ['incapacitated', 'stunned', 'restrained', 'grappled'].includes(condition)
    )
  );
}

export function captureBonePose(root) {
  const pose = [];
  root.traverse((bone) => {
    if (bone.isBone)
      pose.push({
        // Imported rigs can contain multiple bones with the same name.
        ordinal: pose.length,
        name: bone.name,
        position: bone.position.clone(),
        quaternion: bone.quaternion.clone(),
        scale: bone.scale.clone(),
      });
  });
  return pose;
}

export function restoreBonePose(root, pose, end = pose, weight = 0) {
  let ordinal = 0;
  root.traverse((bone) => {
    if (!bone.isBone) return;
    const from = pose[ordinal];
    const to = end[ordinal++];
    if (bone.name !== from?.name || bone.name !== to?.name)
      throw new Error(`The evasion rig no longer matches ${bone.name}`);
    bone.position.copy(from.position).lerp(to.position, weight);
    bone.quaternion.copy(from.quaternion).slerp(to.quaternion, weight);
    bone.scale.copy(from.scale).lerp(to.scale, weight);
  });
  if (ordinal !== pose.length || ordinal !== end.length)
    throw new Error('The evasion rig changed its bone count');
}

function rotateInWorld(bone, axis, angle, three) {
  const parent = bone.parent.getWorldQuaternion(new three.Quaternion()).invert();
  const localAxis = axis.clone().applyQuaternion(parent).normalize();
  bone.quaternion.premultiply(new three.Quaternion().setFromAxisAngle(localAxis, angle));
  bone.updateWorldMatrix(false, true);
}

async function loadHopPoses(adapter, plan, three) {
  const data = plan.targetData;
  const { animation } = getManualAction('action-jump');
  await adapter._ensureTokenAnimation(plan.target, animation);
  const clip = data.actions[animation.key].getClip();
  if (hopPoses.has(clip)) return hopPoses.get(clip);
  if (clip.duration < hopFrames.at(-1) / 30)
    throw new Error('The authored jump does not contain its landing pose');
  const root = await adapter._cloneTemplate(data.templateRoot);
  if (!root) throw new Error('The in-place jump poses are unavailable');
  const mixer = new three.AnimationMixer(root);
  const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1).play();
  try {
    const poses = hopFrames.map((frame) => {
      mixer.setTime(frame / 30);
      return captureBonePose(root);
    });
    hopPoses.set(clip, poses);
    return poses;
  } finally {
    action.stop();
    mixer.uncacheRoot(root);
  }
}

function toeHeight(root, three) {
  return Math.min(
    ...['Left', 'Right'].map((side) => {
      const toe = root.getObjectByName(`mixamorig${side}ToeBase`);
      if (!toe?.isBone) throw new Error(`Stationary hopping requires the ${side} toes`);
      return toe.getWorldPosition(new three.Vector3()).y;
    })
  );
}

function legJoints(root) {
  return ['Left', 'Right'].map((side) =>
    ['UpLeg', 'Leg', 'Foot', 'ToeBase'].map((part) => {
      const bone = root.getObjectByName(`mixamorig${side}${part}`);
      if (!bone?.isBone) throw new Error(`Planted evasion requires the ${side} ${part} bone`);
      return bone;
    })
  );
}

function plantedLoad(preview, away, tile, three) {
  const anchors = legJoints(preview).map(([thigh, knee, foot, toe]) => {
    const start = thigh.getWorldPosition(new three.Vector3());
    const middle = knee.getWorldPosition(new three.Vector3());
    const ankle = foot.getWorldPosition(new three.Vector3());
    const axis = ankle.clone().sub(start).normalize();
    const pole = middle.clone().sub(start).projectOnPlane(axis);
    if (pole.lengthSq() < tile * tile * 1e-8)
      pole.copy(toe.getWorldPosition(new three.Vector3())).sub(ankle).projectOnPlane(axis);
    if (pole.lengthSq() < tile * tile * 1e-8) pole.copy(away).negate().projectOnPlane(axis);
    return {
      ankle,
      footRotation: foot.getWorldQuaternion(new three.Quaternion()),
      pole: pole.normalize(),
      upper: start.distanceTo(middle),
      lower: middle.distanceTo(ankle),
    };
  });
  const depth = Math.min(
    tile * 0.035,
    ...anchors.map(({ upper, lower }) => (upper + lower) * 0.075)
  );
  const rigs = new WeakMap();
  return (root, weight) => {
    if (weight <= 0) return;
    let joints = rigs.get(root);
    if (!joints) {
      joints = legJoints(root);
      rigs.set(root, joints);
    }
    const hip = root.getObjectByName('mixamorigHips');
    const position = hip.getWorldPosition(new three.Vector3());
    position.y -= depth * weight;
    hip.position.copy(hip.parent.worldToLocal(position));
    hip.updateWorldMatrix(false, true);
    for (const [index, [thigh, knee, foot]] of joints.entries()) {
      const { ankle, pole, upper, lower, footRotation } = anchors[index];
      const start = thigh.getWorldPosition(new three.Vector3());
      const axis = ankle.clone().sub(start);
      const reach = axis.length();
      const tolerance = tile * 0.00001;
      if (
        !(reach > 0) ||
        reach > upper + lower + tolerance ||
        reach < Math.abs(upper - lower) - tolerance
      )
        throw new Error('Stationary evasion cannot keep the defender foot planted');
      axis.divideScalar(reach);
      // The fixed ankle and the two bone lengths determine the knee bend.
      const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
      const bend = Math.sqrt(Math.max(0, upper * upper - along * along));
      const goal = start
        .addScaledVector(axis, along)
        .addScaledVector(pole.clone().projectOnPlane(axis).normalize(), bend);
      aimChild(thigh, knee, goal, three);
      aimChild(knee, foot, ankle, three);
      foot.quaternion.copy(
        foot.parent.getWorldQuaternion(new three.Quaternion()).invert().multiply(footRotation)
      );
    }
  };
}

function shieldResponse(adapter, plan, definition, preview, base, hipOrigin, away, three) {
  const ward = plan.contact.profile === 'ward';
  const live = plan.targetMesh.getObjectByName('EquippedShield');
  const hand = (root) => root.getObjectByName('mixamorigLeftHand');
  if (!ward && (!live || !hand(preview)?.isBone || live.parent !== hand(plan.targetMesh)))
    throw new Error('The shield contributing to this miss is not ready to block');
  if (!ward) hand(preview).add(live.clone(true));
  const neutral = live?.position.clone();
  const neutralRotation = live?.quaternion.clone();
  const neutralFront = live
    ? new three.Vector3(0, 0, 1).applyQuaternion(live.getWorldQuaternion(new three.Quaternion()))
    : null;
  const tile = adapter.gameManager.spatial.tileWorldSize;
  const load = plantedLoad(preview, away, tile, three);
  const front = away.clone().negate();
  const guard = new three.Quaternion().setFromUnitVectors(new three.Vector3(0, 0, 1), front);
  const preparation = Math.max(definition.playback.prepareDuration ?? 0, 0.18 - plan.impactTime);
  const peak = preparation + plan.impactTime;
  const settle = Math.max(peak + 0.075, preparation + plan.recoveryStart);
  const endAt = Math.min(settle + 0.2, preparation + plan.duration);
  const weightAt = (elapsed) =>
    elapsed <= peak
      ? smooth((elapsed - peak + 0.18) / 0.18)
      : elapsed >= endAt
        ? 0
        : 1 - smooth((elapsed - settle) / Math.max(0.001, endAt - settle));
  const restore = (root) => {
    restoreBonePose(root, base);
    if (ward) {
      releaseCombatProp(root.getObjectByName('CombatWard'));
      root.updateMatrixWorld(true);
      return;
    }
    const shield = root.getObjectByName('EquippedShield');
    if (shield) {
      shield.position.copy(neutral);
      shield.quaternion.copy(neutralRotation);
    }
    root.updateMatrixWorld(true);
    return shield;
  };
  return {
    kind: ward ? 'ward' : 'shield',
    preparation,
    peak,
    settle,
    endAt,
    preview,
    hipOrigin,
    pose(root, elapsed) {
      const weight = weightAt(elapsed);
      const goal = new three.Vector3(
        plan.contact.origin.x,
        Math.min(hipOrigin.y + tile * 0.2, Math.max(hipOrigin.y - tile * 0.18, plan.strikeHeight)),
        plan.contact.origin.z
      ).addScaledVector(front, tile * 0.34);
      if (ward) {
        let field = root.getObjectByName('CombatWard');
        if (!weight) {
          if (field) field.visible = false;
          return;
        }
        if (!field) {
          field = makeWard(tile);
          field.scale.divideScalar(root.getWorldScale(new three.Vector3()).y);
          root.add(field);
        }
        field.visible = true;
        field.position.copy(root.worldToLocal(goal));
        field.quaternion.copy(
          root.getWorldQuaternion(new three.Quaternion()).invert().multiply(guard)
        );
        field.updateMatrixWorld(true);
        return;
      }
      const shield = restore(root);
      if (!shield) throw new Error('The defender removed its shield during playback');
      if (!weight) return;
      load(root, weight);
      const rig = combatArmRig(root);
      const [upper, forearm, wrist] = rig.left;
      const body = chestFrame(rig, three);
      const plateTravel = goal.sub(shield.getWorldPosition(new three.Vector3()));
      reachWithLimb(
        upper,
        forearm,
        wrist,
        wrist.getWorldPosition(new three.Vector3()).addScaledVector(plateTravel, weight),
        three,
        body.side.addScaledVector(body.front, 1).addScaledVector(body.up, -0.5)
      );
      seatShieldOnHand(
        shield,
        new three.Vector3(0, 0, 1).applyQuaternion(
          new three.Quaternion()
            .setFromUnitVectors(new three.Vector3(0, 0, 1), neutralFront)
            .slerp(guard, weight)
        )
      );
      root.updateMatrixWorld(true);
    },
    poseKey: weightAt,
    restore,
  };
}

export async function stationaryEvasionOptions(adapter, plan, definition, three) {
  const profile = plan.contact.profile ?? definition.strike.evasion;
  if (!['upper', 'low', 'shield', 'ward', 'whiff'].includes(profile))
    throw new Error('The committed strike has no stationary evasion profile');
  const sourcePoses = ['upper', 'low'].includes(profile)
    ? await loadHopPoses(adapter, plan, three)
    : [];
  if (!plan.detached) adapter._neutralizeRootMotion(plan.target);
  const targetSample = plan.combo?.targetSample ?? plan.targetMesh;
  targetSample.updateMatrixWorld(true);
  const base = plan.combo?.targetPose ?? captureBonePose(plan.targetMesh);
  const preview = new three.Group();
  const model = await adapter._cloneTemplate(plan.targetData.templateRoot);
  if (!model) throw new Error('The defender cannot be sampled for stationary evasion');
  targetSample.updateWorldMatrix(true, true);
  targetSample.matrixWorld.decompose(preview.position, preview.quaternion, preview.scale);
  preview.add(model);
  restoreBonePose(preview, base);
  preview.updateMatrixWorld(true);
  const originalHip = preview.getObjectByName('mixamorigHips');
  if (!originalHip?.isBone) throw new Error('Stationary evasion requires a humanoid motion root');
  const hipOrigin = originalHip.getWorldPosition(new three.Vector3());
  const liveHip = targetSample
    .getObjectByName('mixamorigHips')
    .getWorldPosition(new three.Vector3());
  if (hipOrigin.distanceTo(liveHip) > adapter.gameManager.spatial.tileWorldSize * 0.00001)
    throw new Error('The evasion preview does not match the entering defender pose');
  const tile = adapter.gameManager.spatial.tileWorldSize;
  const away = new three.Vector3(
    plan.contact.origin.x - plan.attackerWorld.x,
    0,
    plan.contact.origin.z - plan.attackerWorld.z
  ).normalize();
  if (profile === 'shield' || profile === 'ward')
    return [shieldResponse(adapter, plan, definition, preview, base, hipOrigin, away, three)];
  const side = new three.Vector3(-away.z, 0, away.x);
  const up = new three.Vector3(0, 1, 0);
  const spine = preview.getObjectByName('mixamorigSpine');
  if (!spine?.isBone) throw new Error('Stationary evasion requires a torso pivot');
  const torsoHeight = spine.getWorldPosition(new three.Vector3()).y;
  const low =
    Math.abs(plan.strikeHeight - torsoHeight) <= tile * 0.025
      ? profile === 'low'
      : plan.strikeHeight < torsoHeight;
  const groundedToe = sourcePoses.length ? toeHeight(preview, three) : 0;
  const holdingWeapon = !!plan.targetMesh.getObjectByName('EquippedWeapon');
  const hopBody = sourcePoses.map((pose, phase) => {
    // Soften the authored deep crouches for a quick hop; keep the held grip intact.
    const weight = phase === 0 || phase === 4 ? 0.62 : 1;
    return base.map((entry) => {
      const source = pose[entry.ordinal];
      if (source?.name !== entry.name)
        throw new Error(`The authored hop does not match ${entry.name}`);
      if (holdingWeapon && /^mixamorigRightHand\w+/.test(entry.name)) return entry;
      // Bring the arms back toward guard as the knees absorb the landing.
      const jointWeight = phase >= 3 && arms.test(entry.name) ? weight * 0.55 : weight;
      return {
        ...entry,
        position:
          entry.name === 'mixamorigHips'
            ? entry.position
            : entry.position.clone().lerp(source.position, jointWeight),
        quaternion: entry.quaternion.clone().slerp(source.quaternion, jointWeight),
      };
    });
  });
  const crosswise = plan.strikeTravel?.dot(side) ?? 0;
  const turn = Math.abs(crosswise) > tile * 0.025 ? Math.sign(crosswise) : 0;
  const wideMiss = profile === 'whiff';
  const sway = (bias, back, angle) => ({
    kind: back >= 1 ? 'sway-back' : bias > 0 ? 'sway-left' : 'sway-right',
    direction: away.clone().multiplyScalar(back).addScaledVector(side, bias).normalize(),
    angle,
    twist: (Math.sign(bias) || turn || 1) * (back >= 1 ? 0.25 : 0.38) * (wideMiss ? 0.65 : 1),
  });
  const swayAngles = wideMiss ? [Math.PI * 0.14, Math.PI * 0.19] : [Math.PI / 4, Math.PI * 0.3];
  const sways = swayAngles.flatMap((angle) =>
    turn
      ? [sway(turn, 0.55, angle), sway(turn * 0.24, 1, angle), sway(0, 1, angle)]
      : plan.contact.projectile === 'thrown'
        ? [sway(1, 0.55, angle), sway(-1, 0.55, angle), sway(0, 1, angle)]
        : [sway(0, 1, angle), sway(1, 0.55, angle), sway(-1, 0.55, angle)]
  );
  const backSway = sways.find((choice) => choice.kind === 'sway-back');
  let loadLegs;
  const hops = HOP_HEIGHTS.map((height) => ({ kind: 'hop', lift: tile * height }));
  // For a nominally high cut, try a planted sway before escalating to a taller hop.
  const lowChoices =
    profile === 'upper'
      ? [hops[0], backSway, ...hops.slice(1), ...sways.filter((choice) => choice !== backSway)]
      : [...hops, ...sways];
  const choices = wideMiss
    ? allowsActiveEvasion(plan.attacker, plan.target)
      ? sways
      : [{ kind: 'whiff' }]
    : low
      ? lowChoices
      : [...sways, ...hops];
  const linkedEntry = plan.combo?.authored && plan.combo.frame.pose;
  const compact = (plan.combo?.authored || plan.combo?.compactRecovery) && plan.combo.keepReach;
  return choices.flatMap((choice) => {
    const hopping = choice.kind === 'hop';
    const lift = choice.lift ?? 0;
    const halfFlight = halfHop(lift / tile);
    const usualLead = wideMiss ? 0.18 : 0.23;
    const authoredLead = (definition.playback.prepareDuration ?? 0) + plan.impactTime - 0.03;
    if (linkedEntry && hopping && halfFlight + 0.13 > authoredLead) return [];
    const anticipation =
      choice.kind === 'whiff'
        ? 0
        : hopping
          ? halfFlight + 0.13
          : linkedEntry
            ? Math.min(usualLead, Math.max(0.08, authoredLead))
            : usualLead;
    const preparation = Math.max(
      definition.playback.prepareDuration ?? 0,
      anticipation + 0.03 - plan.impactTime
    );
    const peak = preparation + plan.impactTime;
    const takeoff = peak - halfFlight;
    const landing = peak + halfFlight;
    const startAt = peak - anticipation;
    const recovery = compact
      ? peak + Math.min(0.06, Math.max(0, plan.duration - plan.impactTime - 0.13))
      : Math.max(peak + 0.08, preparation + plan.recoveryStart);
    const settle = hopping ? landing + 0.065 : recovery;
    const endAt =
      choice.kind === 'whiff'
        ? preparation + plan.duration
        : hopping
          ? landing + HOP_LANDING_SETTLE
          : compact
            ? Math.min(recovery + SWAY_RECOVERY, preparation + plan.duration)
            : recovery + SWAY_RECOVERY;
    const hopTimes = [startAt, takeoff - 0.05, takeoff, peak, landing, settle, endAt];
    const hopKeys = [base, ...hopBody, base];
    const weightAt = (elapsed) =>
      elapsed <= peak
        ? smooth((elapsed - peak + anticipation) / anticipation)
        : 1 - smooth((elapsed - recovery) / (endAt - recovery));
    const pose = (root, elapsed) => {
      const inHop = hopping && elapsed > startAt && elapsed < endAt;
      if (inHop) {
        const next = hopTimes.findIndex((time) => elapsed < time);
        const transition = (elapsed - hopTimes[next - 1]) / (hopTimes[next] - hopTimes[next - 1]);
        restoreBonePose(root, hopKeys[next - 1], hopKeys[next], smooth(transition));
      } else restoreBonePose(root, base);
      if (hopping) {
        if (inHop) {
          const progress = Math.max(0, Math.min(1, (elapsed - takeoff) / (2 * halfFlight)));
          const hip = root.getObjectByName('mixamorigHips');
          const position = hip.getWorldPosition(new three.Vector3());
          const planted =
            (groundedToe - toeHeight(root, three)) * (1 - Math.sin(Math.PI * progress));
          position.y += lift * 4 * progress * (1 - progress) + planted;
          hip.position.copy(hip.parent.worldToLocal(position));
        }
      } else if (choice.kind !== 'whiff') {
        const axis = up.clone().cross(choice.direction).normalize();
        const weight = weightAt(elapsed);
        if (weight > 0) {
          loadLegs(root, weight);
          for (const [part, lean, twist] of [
            ['Spine', 0.55, 0.25],
            ['Spine1', 0.3, 0.35],
            ['Spine2', 0.15, 0.4],
          ]) {
            const bone = root.getObjectByName(`mixamorig${part}`);
            if (!bone?.isBone) throw new Error(`Stationary evasion requires the ${part} bone`);
            rotateInWorld(bone, axis, choice.angle * lean * weight, three);
            rotateInWorld(bone, up, choice.twist * twist * weight, three);
          }
        }
      }
      root.updateMatrixWorld(true);
    };
    if (!hopping && choice.kind !== 'whiff') loadLegs ??= plantedLoad(preview, away, tile, three);
    return [
      {
        kind: choice.kind,
        preparation,
        peak,
        settle,
        endAt,
        preview,
        hipOrigin,
        pose,
        poseKey: (elapsed) => {
          if (choice.kind === 'whiff') return 0;
          if (!hopping) return weightAt(elapsed);
          return elapsed > startAt && elapsed < endAt ? elapsed : 0;
        },
        restore: (root) => {
          restoreBonePose(root, base);
          root.updateMatrixWorld(true);
        },
      },
    ];
  });
}
