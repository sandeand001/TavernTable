import { reachWithLimb, setWorldRotation } from './LimbPose.js';

const legs = new WeakMap();
const eased = (amount) => {
  const t = Math.max(0, Math.min(1, amount));
  return t * t * (3 - 2 * t);
};

function joints(root) {
  if (!legs.has(root)) {
    const bone = (name) => {
      const joint = root.getObjectByName(`mixamorig${name}`);
      if (!joint?.isBone) throw new Error(`The planted attack step needs a ${name} joint`);
      return joint;
    };
    legs.set(root, {
      hips: bone('Hips'),
      legs: ['Left', 'Right'].map((side) =>
        ['UpLeg', 'Leg', 'Foot'].map((part) => bone(side + part))
      ),
    });
  }
  return legs.get(root);
}

export function stepAnkles(root, three) {
  return joints(root).legs.map(([, , ankle]) => ({
    point: ankle.getWorldPosition(new three.Vector3()),
    rotation: ankle.getWorldQuaternion(new three.Quaternion()),
  }));
}

export function attackStepPhase(plan, time) {
  if (plan.combo?.keepReach && !plan.exit && time >= plan.alignmentEnd) return 1;
  return Math.min(
    1,
    Math.max(
      0,
      time <= plan.recoveryStart
        ? (time - plan.alignmentStart) / (plan.alignmentEnd - plan.alignmentStart)
        : (plan.duration - time) / (plan.duration - plan.recoveryStart)
    )
  );
}

export function plantAttackStep(root, plan, time) {
  const step = plan.footwork;
  if (!step) return null;
  const phase = attackStepPhase(plan, time);
  if (!(phase > 0 && phase < 1)) return null;
  const { three, start, approach, retreat, end, origin, tile } = step;
  const returning = time > plan.recoveryStart;
  const first = returning ? end : start;
  const last = returning ? retreat : approach;
  const axis = new three.Vector3(0, 1, 0);
  const turn = new three.Quaternion().setFromAxisAngle(axis, plan.yawDelta);
  const anchor = returning ? plan.exit : null;
  const baseline = anchor?.world ?? origin;
  const baselineTurn = new three.Quaternion().setFromAxisAngle(
    axis,
    anchor ? anchor.yaw - plan.yaw : 0
  );
  const originAtStrike = origin.clone().add(plan.worldOffset);
  const targets = first.map((foot, index) => {
    const plant = first[index].point.clone().applyQuaternion(baselineTurn).add(baseline);
    const land = last[index].point.clone().applyQuaternion(turn).add(originAtStrike);
    return [
      { point: plant, rotation: foot.rotation.clone().premultiply(baselineTurn) },
      { point: land, rotation: last[index].rotation.clone().premultiply(turn) },
    ];
  });
  return plantFeet(root, targets, phase, tile, three);
}

export function plantAttackHandoff(root, plan, elapsed) {
  const bridge = plan.handoff;
  const phase = elapsed / plan.prepareDuration;
  if (!bridge || !(phase > 0 && phase < 1)) return null;
  return plantFeet(
    root,
    bridge.targets,
    phase,
    bridge.tile,
    bridge.three,
    bridge.rightFirst,
    0.045
  );
}

function plantFeet(root, targets, phase, tile, three, rightFirst = false, lift = 0.075) {
  const { hips, legs: rig } = joints(root);
  const previous = rig.map((chain) => chain.map((joint) => joint.quaternion.clone()));
  const height = hips.position.clone();
  let lower = 0;
  const goals = rig.map(([thigh, knee, ankle], index) => {
    // One foot lands before the other lifts, including during a change of stance.
    const swing = eased(2 * phase - (rightFirst ? 1 - index : index));
    const [start, end] = targets[index];
    const goal = start.point.clone().lerp(end.point, swing);
    goal.y += tile * lift * Math.sin(swing * Math.PI);
    const rotation = start.rotation.clone().slerp(end.rotation, swing);
    const top = thigh.getWorldPosition(new three.Vector3());
    const middle = knee.getWorldPosition(new three.Vector3());
    const bottom = ankle.getWorldPosition(new three.Vector3());
    const length = top.distanceTo(middle) + middle.distanceTo(bottom) - tile * 0.004;
    const horizontal = Math.hypot(top.x - goal.x, top.z - goal.z);
    lower = Math.max(lower, top.y - goal.y - Math.sqrt(Math.max(0, length ** 2 - horizontal ** 2)));
    return { goal, rotation, pole: middle.sub(top) };
  });
  if (lower > 0) {
    const point = hips.getWorldPosition(new three.Vector3());
    point.y -= lower;
    hips.position.copy(hips.parent.worldToLocal(point));
    hips.updateWorldMatrix(false, true);
  }
  for (const [index, [thigh, knee, ankle]] of rig.entries()) {
    const { goal, rotation, pole } = goals[index];
    reachWithLimb(thigh, knee, ankle, goal, three, pole);
    setWorldRotation(ankle, rotation, three);
  }
  return () => {
    hips.position.copy(height);
    rig.forEach((chain, index) =>
      chain.forEach((joint, part) => joint.quaternion.copy(previous[index][part]))
    );
  };
}
