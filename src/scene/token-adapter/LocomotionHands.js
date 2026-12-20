import { MathUtils, Quaternion, Vector3 } from 'three';

const digits = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb', 'Outer'];
const relaxed = ['idle', 'walk', 'walkBackward'];
const running = ['run', 'runBackward', 'sprint', 'runStop'];
const radians = MathUtils.degToRad;
const worldPosition = (bone) => bone.getWorldPosition(new Vector3());
const worldRotation = (bone) => bone.getWorldQuaternion(new Quaternion());
const occupied = (node) => node.userData.__ttTokenEquipment || node.userData.weaponVisual;

function fingerChain(hand, digit, suffix) {
  const native = digit.toLowerCase();
  return [1, 2, 3, 4].map(
    (n) =>
      hand.getObjectByName(`${hand.name}${digit}${n}`) ??
      hand.getObjectByName(`${native}_0${n}_${suffix}`) ??
      hand.getObjectByName(`${native}_0${n}_leaf_${suffix}`)
  );
}

function fitHand(root, left, native) {
  const side = left ? 'Left' : 'Right',
    suffix = left ? 'l' : 'r';
  const hand =
    root.getObjectByName(`mixamorig${side}Hand`) ?? root.getObjectByName(`hand_${suffix}`);
  const elbow =
    root.getObjectByName(`mixamorig${side}ForeArm`) ?? root.getObjectByName(`lowerarm_${suffix}`);
  if (!hand?.isBone || !elbow?.isBone) return null;
  const chains = digits.map((digit) => fingerChain(hand, digit, suffix));
  const knuckles = chains
    .slice(0, 4)
    .map(([first]) => first)
    .filter(Boolean);
  // The Mutant's left appendage is skinned to its forearm and has no separate moving palm.
  if (knuckles.length < 2) return null;
  const local = (bone) => hand.worldToLocal(worldPosition(bone));
  const forward = knuckles.reduce((sum, bone) => sum.add(local(bone)), new Vector3()).normalize();
  const across = local(knuckles[0])
    .sub(local(knuckles.at(-1)))
    .projectOnPlane(forward)
    .normalize();
  const palm = forward
    .clone()
    .cross(across)
    .multiplyScalar(left ? 1 : -1)
    .normalize();
  const forearm = worldPosition(hand)
    .sub(worldPosition(elbow))
    .applyQuaternion(worldRotation(hand.parent).invert())
    .normalize();
  const inverse = worldRotation(hand).invert();
  const fingers = [];
  for (const [i, chain] of chains.entries()) {
    if (!chain[0] || !chain[1]) continue;
    const thumb = i === 4;
    const fan = MathUtils.clamp(
      local(chain[1]).sub(local(chain[0])).normalize().dot(across),
      -0.25,
      0.25
    );
    const straight = forward
      .clone()
      .addScaledVector(across, fan * 0.65)
      .normalize();
    const axis = straight.clone().cross(palm).normalize();
    const parentTargets = new Map();
    for (let j = 0; j < 3 && chain[j]; j++) {
      const bone = chain[j],
        child = chain[j + 1];
      const segment = child
        ? local(child).sub(local(bone)).normalize()
        : local(bone)
            .sub(local(chain[j - 1]))
            .normalize();
      const bind = inverse.clone().multiply(worldRotation(bone));
      const parent = inverse.clone().multiply(worldRotation(bone.parent));
      const targets = (native ? ['rest', 'run', 'grip'] : ['rest', 'run']).map((mode, k) => {
        const fast = mode !== 'rest';
        let direction;
        if (thumb) {
          const opening = radians(
            (mode === 'grip' ? [28, 0, -27] : fast ? [35, 4, -15] : [44, 21, 3])[j]
          );
          const flex = radians(
            (mode === 'grip' ? [30, 52, 72] : fast ? [21, 39, 55] : [14, 24, 35])[j]
          );
          direction = forward
            .clone()
            .multiplyScalar(Math.cos(opening))
            .addScaledVector(across, Math.sin(opening))
            .multiplyScalar(Math.cos(flex))
            .addScaledVector(palm, Math.sin(flex));
        } else {
          const rank = Math.min(i, 3);
          const curl =
            mode === 'grip'
              ? [42, 105, 159]
              : fast
                ? [35 + rank * 3, 80 + rank * 6, 102 + rank * 8]
                : [16 + rank * 3, 40 + rank * 6, 53 + rank * 8];
          direction = straight.clone().applyAxisAngle(axis, radians(curl[j]));
        }
        const absolute = new Quaternion().setFromUnitVectors(segment, direction).multiply(bind);
        const relative = (parentTargets.get(bone.parent)?.[k] ?? parent)
          .clone()
          .invert()
          .multiply(absolute);
        return { absolute, relative };
      });
      parentTargets.set(
        bone,
        targets.map((t) => t.absolute)
      );
      fingers.push({
        bone,
        rest: targets[0].relative,
        run: targets[1].relative,
        grip: targets[2]?.relative,
        saved: new Quaternion(),
      });
    }
  }
  let weaponGrip;
  if (native) {
    const grasp = chains.slice(0, 4).filter(([first, second]) => first && second);
    const reach =
      grasp.reduce((sum, chain) => {
        const points = chain.filter(Boolean).map(local);
        return sum + points.slice(1).reduce((length, p, i) => length + p.distanceTo(points[i]), 0);
      }, 0) / grasp.length;
    if (!(reach > 0) || !Number.isFinite(reach))
      throw new Error(`The native weapon grip needs articulated fingers on ${hand.name}`);
    const center = knuckles
      .reduce((sum, joint) => sum.add(local(joint)), new Vector3())
      .divideScalar(knuckles.length);
    weaponGrip = {
      pose: fingers.map(({ bone, grip }) => ({
        bone,
        grip,
        source: new Quaternion(),
        applied: false,
      })),
      socket: {
        position: center.addScaledVector(palm, reach * 0.28).addScaledVector(forward, reach * 0.06),
        axis: across,
        u: forward,
        normal: forward.clone().cross(across).normalize(),
        span: local(knuckles[0]).distanceTo(local(knuckles.at(-1))),
        radius: reach * 0.19,
      },
    };
  }
  return {
    hand,
    weaponGrip,
    forward,
    forearm,
    fingers,
    center: new Quaternion(),
    saved: new Quaternion(),
    applied: false,
  };
}

function wristCenter(action, hand) {
  const clip = action.getClip();
  const track = clip.tracks.find((t) => t.name === hand.name + '.quaternion');
  if (!track) return hand.quaternion.clone();
  const interpolant = track.createInterpolant(),
    sample = new Quaternion(),
    result = new Quaternion();
  for (let i = 0; i < 12; i++) {
    sample.fromArray(interpolant.evaluate((clip.duration * i) / 12)).normalize();
    result.slerp(sample, 1 / (i + 1));
  }
  return result;
}

export function prepareLocomotionHands(root, actions) {
  const native = !root.getObjectByName('mixamorigHips');
  if (native && !(root.getObjectByName('clavicle_l') && root.getObjectByName('thigh_l')))
    return null;
  root.updateMatrixWorld(true);
  const sides = [fitHand(root, true, native), fitHand(root, false, native)].filter(Boolean);
  if (!sides.length) return null;
  const gaits = [...relaxed, ...running]
    .filter((key) => actions[key])
    .map((key) => ({
      action: actions[key],
      fast: running.includes(key),
      centers: sides.map(({ hand }) => wristCenter(actions[key], hand)),
    }));
  const axis = new Vector3(),
    target = new Quaternion(),
    swing = new Quaternion(),
    wrist = new Quaternion();
  return {
    weaponGrips: native
      ? new Map(sides.map(({ hand, weaponGrip }) => [hand.name, weaponGrip]))
      : undefined,
    restore() {
      for (const side of sides) {
        if (!side.applied) continue;
        side.hand.quaternion.copy(side.saved);
        for (const f of side.fingers) f.bone.quaternion.copy(f.saved);
        side.applied = false;
      }
    },
    apply() {
      let total = 0,
        fast = 0;
      for (const gait of gaits) {
        if (!gait.action.enabled || !gait.action.isScheduled()) continue;
        const w = gait.action.getEffectiveWeight();
        if (w <= 0) continue;
        total += w;
        if (gait.fast) fast += w;
        for (let i = 0; i < sides.length; i++) sides[i].center.slerp(gait.centers[i], w / total);
      }
      if (total <= 1e-6) return;
      const blend = Math.min(1, total),
        pace = fast / total;
      for (const side of sides) {
        const { hand, forearm, forward } = side;
        if (hand.children.some(occupied)) continue;
        side.applied = true;
        side.saved.copy(hand.quaternion);
        // Keep this gait's palm orientation, but reduce wrist oscillation independently of the arm swing.
        wrist.copy(side.center).slerp(side.saved, 0.52);
        axis.copy(forward).applyQuaternion(wrist);
        const angle = axis.angleTo(forearm);
        target.copy(wrist);
        if (angle > 1e-6) {
          swing.setFromUnitVectors(axis, forearm);
          target.premultiply(swing).slerp(wrist, Math.min(0.62, radians(14 - 3 * pace) / angle));
        }
        hand.quaternion.slerp(target, blend);
        for (const f of side.fingers) {
          f.saved.copy(f.bone.quaternion);
          target.copy(f.rest).slerp(f.run, pace);
          f.bone.quaternion.slerp(target, 0.9 * blend);
        }
      }
    },
  };
}
