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

export function stepAnkles(root, three, withToes = false) {
  return joints(root).legs.map(([, , ankle], index) => {
    const foot = {
      point: ankle.getWorldPosition(new three.Vector3()),
      rotation: ankle.getWorldQuaternion(new three.Quaternion()),
    };
    if (withToes) {
      const toe = root.getObjectByName(`mixamorig${index ? 'Right' : 'Left'}ToeBase`);
      if (!toe?.isBone) throw new Error('The planted pivot needs both forefoot joints');
      foot.toe = toe.getWorldPosition(new three.Vector3());
    }
    return foot;
  });
}

export function prepareAttackPivot(before, after, origin, impactOffset, tile, three, bodyTurn) {
  const cost = (index) => {
    const shift = before[index].toe.clone().sub(after[index].toe);
    return (
      shift.setY(0).distanceTo(impactOffset) +
      Math.abs(before[index].toe.y - after[index].toe.y) * 3
    );
  };
  const support = cost(0) <= cost(1) ? 0 : 1;
  const free = 1 - support;
  const anchor = before[support].toe;
  const destination = after[support].toe;
  const start = before[free].toe.clone().sub(anchor);
  // Carry the planted landing into the lunge instead of orbiting the whole body out of range.
  const endOffset = anchor
    .clone()
    .sub(destination)
    .setY(0)
    .clampLength(0, tile * 0.045);
  const authoredSpan = after[free].toe.clone().sub(destination).setY(0);
  const end = authoredSpan.clone().normalize();
  const reach = after[free].toe.clone().add(endOffset).sub(anchor).dot(end);
  end.multiplyScalar(Math.max(reach, authoredSpan.length() * 0.57));
  const angle = Math.atan2(end.x, end.z) - Math.atan2(start.x, start.z);
  const shortest = Math.atan2(Math.sin(angle), Math.cos(angle));
  const arc =
    Math.abs(shortest) > Math.PI - 0.5 && bodyTurn && Math.sign(shortest) !== Math.sign(bodyTurn)
      ? shortest + Math.sign(bodyTurn) * 2 * Math.PI
      : shortest;
  const axis = new three.Vector3(0, 1, 0);
  const undo = new three.Quaternion().setFromAxisAngle(axis, -arc);
  const weightShift = anchor.clone().sub(origin).setY(0).multiplyScalar(0.24);
  const relativeFeet = before.map(({ toe, point, rotation }) =>
    toe.clone().sub(point).applyQuaternion(rotation.clone().invert())
  );
  const endRotations = after.map(({ rotation }) => rotation.clone().premultiply(undo));
  end.applyQuaternion(undo);
  const turn = (weight) => new three.Quaternion().setFromAxisAngle(axis, arc * weight);
  const pivot = {
    support,
    offsetAt(phase, point) {
      const weight = eased(phase);
      return point
        .copy(endOffset)
        .multiplyScalar(weight)
        .addScaledVector(weightShift, Math.sin(Math.PI * weight));
    },
    feetAt(phase) {
      const weight = eased(phase);
      const yaw = turn(weight);
      const lift = Math.sin(Math.PI * weight);
      return before.map((foot, index) => {
        const rotation = foot.rotation.clone().slerp(endRotations[index], weight).premultiply(yaw);
        const toe = anchor.clone();
        if (index === free) {
          const stride = start.clone().lerp(end, weight).applyQuaternion(yaw);
          stride.multiplyScalar(1 - 0.16 * lift);
          toe.add(stride);
        }
        toe.y = three.MathUtils.lerp(foot.toe.y, after[index].toe.y, weight);
        if (index === free) toe.y += tile * 0.065 * lift;
        const goal = toe.clone().sub(relativeFeet[index].clone().applyQuaternion(rotation));
        const steer = index === support ? lift * 0.68 + weight * 0.2 : lift * 0.5 + weight * 0.62;
        return { goal, rotation, forward: toe.sub(goal).setY(0).normalize(), steer };
      });
    },
  };
  return { ...pivot, landing: pivot.feetAt(1) };
}

export function preparePlantedStance(clip, root, tile, three) {
  if (!(clip.duration > 0)) throw new Error('The planted combat stance needs a looping clip');
  const { hips, legs: rig } = joints(root);
  const result = clip.clone();
  const mixer = new three.AnimationMixer(root);
  const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
  action.clampWhenFinished = true;
  const base = hips.position.clone();
  const frames = Math.ceil(clip.duration * 60);
  const times = new Float32Array(
    Array.from({ length: frames + 1 }, (_, index) => (clip.duration * index) / frames)
  );
  const sample = (time) => {
    action.reset().play();
    mixer.setTime(time);
    hips.position.x = base.x;
    hips.position.z = base.z;
    root.updateMatrixWorld(true);
  };
  const tracks = [[hips, 'position'], ...rig.flat().map((bone) => [bone, 'quaternion'])].map(
    ([bone, property]) => {
      const track = result.tracks.find(({ name }) => name === `${bone.name}.${property}`);
      if (!track) throw new Error(`The planted stance needs a ${bone.name} ${property} track`);
      return { track, joint: bone[property], size: track.getValueSize() };
    }
  );
  try {
    sample(0);
    const anchors = stepAnkles(root, three).map(({ point, rotation }) => ({
      goal: point,
      rotation,
    }));
    for (const { track, size } of tracks) {
      track.times = times;
      track.values = new Float32Array(times.length * size);
    }
    // Keep the source breathing and weight shift; only solve the legs back onto their anchors.
    for (const [index, time] of times.entries()) {
      sample(time);
      solveFeet(root, anchors, tile, three);
      for (const { track, joint, size } of tracks) joint.toArray(track.values, index * size);
    }
  } finally {
    mixer.uncacheRoot(root);
  }
  return result;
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

export function authoredAttackTravel(hip, action, alignmentEnd, recovery, duration, three) {
  if (!hip?.isBone) throw new Error('The authored attack needs a hip joint');
  const track = action.getClip().tracks.find(({ name }) => name === `${hip.name}.position`);
  if (!track) throw new Error('The authored attack needs a hip position track');
  const sample = track.createInterpolant();
  const basis = new three.Matrix3().setFromMatrix4(hip.parent.matrixWorld);
  const curve = (time, point) => {
    point.fromArray(sample.evaluate(time));
    point.y = 0;
    point.applyMatrix3(basis);
    point.y = 0;
    return point;
  };
  const start = curve(0, new three.Vector3());
  const end = curve(alignmentEnd, new three.Vector3()).sub(start);
  const settle = curve(recovery, new three.Vector3()).sub(start).sub(end);
  const direction = end.clone().normalize();
  return {
    at(time, weight, point) {
      if (time > recovery)
        return point
          .copy(settle)
          .multiplyScalar(1 - eased((time - recovery) / (duration - recovery)));
      curve(time, point).sub(start).addScaledVector(end, -weight);
      // Preserve the source weight shift without pushing past the checked impact approach.
      const lead = time < alignmentEnd ? point.dot(direction) : 0;
      if (lead > 0) point.addScaledVector(direction, -lead);
      return point;
    },
  };
}

export function plantAttackStep(root, plan, time) {
  const step = plan.footwork;
  if (!step) return null;
  const phase = attackStepPhase(plan, time);
  const { three, start, approach, retreat, end, origin, tile, steps } = step;
  const returning = time > plan.recoveryStart;
  const pivot = returning ? null : plan.handoff?.pivot;
  if (!(phase > 0 && phase < 1))
    return pivot && phase === 0 ? solveFeet(root, pivot.landing, tile, three) : null;
  const progress = phase * steps;
  const completed = Math.floor(progress);
  const first = returning ? end : start;
  const last = returning ? retreat : approach;
  const axis = new three.Vector3(0, 1, 0);
  const turn = new three.Quaternion().setFromAxisAngle(axis, plan.yawDelta);
  const anchor = returning ? plan.exit : null;
  const baseline = anchor?.world ?? origin;
  const baselineTurn = new three.Quaternion().setFromAxisAngle(
    axis,
    anchor
      ? anchor.yaw - plan.yaw
      : !returning && plan.combo?.turnFrom
        ? (plan.approachYaw ?? plan.yawDelta)
        : 0
  );
  const originAtStrike = origin.clone().add(plan.worldOffset);
  const targets = first.map((foot, index) => {
    const plant = pivot?.landing[index] ?? {
      goal: foot.point.clone().applyQuaternion(baselineTurn).add(baseline),
      rotation: foot.rotation.clone().premultiply(baselineTurn),
    };
    const land = last[index].point.clone().applyQuaternion(turn).add(originAtStrike);
    return [
      { ...plant, point: plant.goal },
      { point: land, rotation: last[index].rotation.clone().premultiply(turn) },
    ];
  });
  // Follow the pivot by shifting onto the new plant before moving the old support foot.
  if (steps === 1) {
    const lift = pivot ? 0.075 * Math.min(1, (plan.alignmentEnd - plan.alignmentStart) * 6) : 0.075;
    return plantFeet(root, targets, phase, tile, three, pivot?.support === 1, lift);
  }
  const interpolate = (from, to, fraction) => ({
    point: from.point.clone().lerp(to.point, fraction),
    rotation: from.rotation.clone().slerp(to.rotation, fraction),
  });
  const pair = targets.map(([from, to]) => [
    interpolate(from, to, completed / steps),
    interpolate(from, to, (completed + 1) / steps),
  ]);
  // The retreat retraces this sequence, so the rear foot moves first on the way back.
  const [left, right] = targets.map(
    ([from, to]) => from.point.dot(plan.worldOffset) + to.point.dot(plan.worldOffset)
  );
  return plantFeet(root, pair, progress - completed, tile, three, right > left);
}

export function plantAuthoredKnee(root, plan, time) {
  const step = plan.footwork;
  if (!step?.knee || time >= plan.impactTime) return null;
  const { knee, three, origin, tile } = step;
  const turn = new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 1, 0), plan.yawDelta);
  const destination = step.approach[0];
  const landing = destination.point.clone().applyQuaternion(turn).add(origin).add(plan.worldOffset);
  const start = step.start[0];
  const progress = eased(time / knee.landsAt);
  const goal = start.point.clone().add(origin).lerp(landing, progress);
  goal.y += tile * 0.075 * Math.sin(progress * Math.PI);
  const ankle = destination.rotation.clone().premultiply(turn);
  const rotation = start.rotation.clone().slerp(ankle, progress);
  // Keep the authored knee and hips together; only its support leg is solved here.
  return solveFeet(root, [{ goal, rotation }, null], tile, three, { lowerHips: false });
}

export function plantAttackHandoff(root, plan, elapsed) {
  const bridge = plan.handoff;
  const phase = elapsed / plan.prepareDuration;
  if (!bridge || !(phase > 0 && phase <= 1)) return null;
  if (bridge.pivot) return solveFeet(root, bridge.pivot.feetAt(phase), bridge.tile, bridge.three);
  if (phase === 1) return null;
  const progress = phase * bridge.stages.length;
  const stage = Math.floor(progress);
  return plantFeet(
    root,
    bridge.stages[stage],
    progress - stage,
    bridge.tile,
    bridge.three,
    bridge.rightFirst,
    0.045
  );
}

function plantFeet(root, targets, phase, tile, three, rightFirst = false, lift = 0.075) {
  return solveFeet(
    root,
    targets.map(([start, end], index) => {
      // One foot lands before the other lifts, including during a change of stance.
      const swing = eased(2 * phase - (rightFirst ? 1 - index : index));
      const goal = start.point.clone().lerp(end.point, swing);
      goal.y += tile * lift * Math.sin(swing * Math.PI);
      const rotation = start.rotation.clone().slerp(end.rotation, swing);
      const forward = start.forward
        ?.clone()
        .applyQuaternion(start.rotation.clone().invert())
        .applyQuaternion(rotation)
        .setY(0)
        .normalize();
      return forward
        ? { goal, rotation, forward, steer: start.steer * (1 - eased(phase)) }
        : { goal, rotation };
    }),
    tile,
    three
  );
}

export function solveFeet(root, targets, tile, three, { lowerHips = true } = {}) {
  const { hips, legs: rig } = joints(root);
  const previous = rig.map((chain) => chain.map((joint) => joint.quaternion.clone()));
  const height = hips.position.clone();
  let lower = 0;
  const goals = rig.map(([thigh, knee, ankle], index) => {
    const target = targets[index];
    if (!target) return null;
    const { goal, rotation, forward, steer } = target;
    const top = thigh.getWorldPosition(new three.Vector3());
    const middle = knee.getWorldPosition(new three.Vector3());
    const bottom = ankle.getWorldPosition(new three.Vector3());
    const length = top.distanceTo(middle) + middle.distanceTo(bottom) - tile * 0.004;
    const horizontal = Math.hypot(top.x - goal.x, top.z - goal.z);
    lower = Math.max(lower, top.y - goal.y - Math.sqrt(Math.max(0, length ** 2 - horizontal ** 2)));
    const pole = middle.sub(top);
    if (forward) pole.normalize().lerp(forward, steer);
    return { goal, rotation, pole };
  });
  if (lowerHips && lower > 0) {
    const point = hips.getWorldPosition(new three.Vector3());
    point.y -= lower;
    hips.position.copy(hips.parent.worldToLocal(point));
    hips.updateWorldMatrix(false, true);
  }
  for (const [index, [thigh, knee, ankle]] of rig.entries()) {
    if (!goals[index]) continue;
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
