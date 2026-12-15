export function aimChild(joint, child, goal, three) {
  const parent = joint.parent;
  const from = parent
    .worldToLocal(child.getWorldPosition(new three.Vector3()))
    .sub(joint.position)
    .normalize();
  const to = parent.worldToLocal(goal.clone()).sub(joint.position).normalize();
  joint.quaternion.premultiply(new three.Quaternion().setFromUnitVectors(from, to));
  joint.updateWorldMatrix(false, true);
}

export function reachWithArm(upper, forearm, hand, goal, three, bendDirection = null) {
  const shoulder = upper.getWorldPosition(new three.Vector3());
  const elbow = forearm.getWorldPosition(new three.Vector3());
  const wrist = hand.getWorldPosition(new three.Vector3());
  const a = shoulder.distanceTo(elbow);
  const b = elbow.distanceTo(wrist);
  const axis = goal.clone().sub(shoulder);
  const distance = axis.length();
  if (!(a > 0 && b > 0 && distance > 0)) throw new Error('The reaching arm has no usable length');
  axis.divideScalar(distance);
  const length = Math.min(a + b, Math.max(Math.abs(a - b) + 1e-8, distance));
  const pole = (bendDirection?.clone() ?? elbow.clone().sub(shoulder)).projectOnPlane(axis);
  if (pole.lengthSq() < 1e-10) pole.set(0, -1, 0).projectOnPlane(axis);
  if (pole.lengthSq() < 1e-10) pole.set(1, 0, 0).projectOnPlane(axis);
  const arc = (a * a + length * length - b * b) / (2 * length);
  const bend = Math.sqrt(Math.max(0, a * a - arc * arc));
  aimChild(
    upper,
    forearm,
    shoulder.clone().addScaledVector(axis, arc).addScaledVector(pole.normalize(), bend),
    three
  );
  aimChild(forearm, hand, shoulder.addScaledVector(axis, length), three);
}

const combatRigs = new WeakMap();

export function combatArmRig(root) {
  if (!combatRigs.has(root)) {
    const bone = (name) => {
      const joint = root.getObjectByName(`mixamorig${name}`);
      if (!joint?.isBone) throw new Error(`The combat grip needs a ${name} joint`);
      return joint;
    };
    const arm = (side) => ['Arm', 'ForeArm', 'Hand'].map((part) => bone(side + part));
    combatRigs.set(root, {
      left: arm('Left'),
      right: arm('Right'),
      spine: bone('Spine'),
      chest: bone('Spine2'),
    });
  }
  return combatRigs.get(root);
}

export function chestFrame(rig, three) {
  const center = rig.chest.getWorldPosition(new three.Vector3());
  const side = rig.left[0]
    .getWorldPosition(new three.Vector3())
    .sub(rig.right[0].getWorldPosition(new three.Vector3()));
  const halfWidth = side.length() * 0.5;
  side.normalize();
  const up = center
    .clone()
    .sub(rig.spine.getWorldPosition(new three.Vector3()))
    .projectOnPlane(side)
    .normalize();
  return { center, side, up, front: side.clone().cross(up), halfWidth };
}

export function handGripFrame(hand, three) {
  const joint = (name) => hand.getObjectByName(hand.name + name);
  const local = (bone) => hand.worldToLocal(bone.getWorldPosition(new three.Vector3()));
  const first = joint('Index1');
  const last = joint('Pinky1') || joint('Ring1');
  if (!first?.isBone || !last?.isBone) {
    // Some supported rigs skin the entire off hand to the wrist.
    return {
      position: new three.Vector3(0, hand.position.length() * 0.18, 0),
      across: new three.Vector3(-1, 0, 0),
      forward: new three.Vector3(0, 1, 0),
    };
  }
  const index = local(first);
  const outer = local(last);
  const across = index.clone().sub(outer).normalize();
  const position = index.add(outer).multiplyScalar(0.5);
  const forward = position.clone().projectOnPlane(across).normalize();
  const inside = joint('Middle3') || joint('Index3');
  if (inside?.isBone) position.lerp(local(inside), 0.35);
  return { position, across, forward };
}

export function setWorldRotation(bone, rotation, three) {
  bone.quaternion.copy(
    bone.parent.getWorldQuaternion(new three.Quaternion()).invert().multiply(rotation)
  );
  bone.updateWorldMatrix(false, true);
}
