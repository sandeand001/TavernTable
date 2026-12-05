export const HUMANOID_HIPS = 'mixamorigHips';
const REQUIRED_BONES = [
  HUMANOID_HIPS,
  'mixamorigSpine',
  'mixamorigSpine1',
  'mixamorigSpine2',
  'mixamorigNeck',
  'mixamorigHead',
  ...['Left', 'Right'].flatMap((side) =>
    ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map(
      (part) => `mixamorig${side}${part}`
    )
  ),
];

const QUATERNIUS_BONES = {
  pelvis: HUMANOID_HIPS,
  ['spine_01']: 'mixamorigSpine',
  ['spine_02']: 'mixamorigSpine1',
  ['spine_03']: 'mixamorigSpine2',
  ['neck_01']: 'mixamorigNeck',
  Head: 'mixamorigHead',
};
for (const [side, suffix] of [
  ['Left', 'l'],
  ['Right', 'r'],
]) {
  for (const [source, target] of [
    ['clavicle', 'Shoulder'],
    ['upperarm', 'Arm'],
    ['lowerarm', 'ForeArm'],
    ['hand', 'Hand'],
    ['thigh', 'UpLeg'],
    ['calf', 'Leg'],
    ['foot', 'Foot'],
    ['ball', 'ToeBase'],
  ])
    QUATERNIUS_BONES[`${source}_${suffix}`] = `mixamorig${side}${target}`;
  for (const [source, target] of [
    ['index', 'Index'],
    ['middle', 'Middle'],
    ['ring', 'Ring'],
    ['pinky', 'Pinky'],
    ['thumb', 'Thumb'],
  ])
    for (let index = 1; index <= 3; index++)
      QUATERNIUS_BONES[`${source}_0${index}_${suffix}`] = `mixamorig${side}Hand${target}${index}`;
}

export function clipBodyHeading(template, clip, time, rootName, three, { forward = false } = {}) {
  const rig = cloneHumanoidRig(template, three);
  const mixer = new three.AnimationMixer(rig);
  const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  try {
    mixer.setTime(time);
    rig.updateMatrixWorld(true);
    const at = (name) =>
      rig.skeleton.getBoneByName(`mixamorig${name}`).getWorldPosition(new three.Vector3());
    const toes = at('LeftToeBase').add(at('RightToeBase')).multiplyScalar(0.5);
    const parent = rig.skeleton.getBoneByName(rootName).parent;
    const origin = forward ? at('LeftFoot').add(at('RightFoot')).multiplyScalar(0.5) : toes;
    const target = forward ? toes : at('Head');
    const direction = parent.worldToLocal(target).sub(parent.worldToLocal(origin));
    if (
      !Number.isFinite(direction.x) ||
      !Number.isFinite(direction.z) ||
      Math.hypot(direction.x, direction.z) < 1e-6
    )
      throw new Error(`The clip has no usable horizontal heading: ${clip.name}`);
    return Math.atan2(direction.x, direction.z);
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
  }
}

export function normalizeQuaterniusRig(root, { bakeRoot = true, animations = [] } = {}) {
  if (!root?.isObject3D) throw new Error('A complete humanoid hierarchy is required');
  const bones = new Map();
  const changes = [];
  root.traverse((node) => {
    if (!node.isBone) return;
    const name = QUATERNIUS_BONES[node.name] || node.name;
    if (bones.has(name)) throw new Error(`Ambiguous humanoid bone: ${name}`);
    bones.set(name, node);
    if (name !== node.name) changes.push([node, name]);
  });
  const missing = REQUIRED_BONES.filter((name) => !bones.has(name));
  if (missing.length)
    throw new Error(`Humanoid rig is missing required bones: ${missing.join(', ')}`);
  const pelvis = bones.get(HUMANOID_HIPS);
  const parent = pelvis.parent;
  if (bakeRoot && parent?.isBone && parent.name === 'root') {
    parent.updateMatrix();
    const basis = parent.matrix.clone();
    for (const child of parent.children) {
      child.updateMatrix();
      basis.clone().multiply(child.matrix).decompose(child.position, child.quaternion, child.scale);
      child.updateMatrix();
    }
    const updated = new Set();
    root.traverse((node) => {
      if (!node.isSkinnedMesh) return;
      const index = node.skeleton.bones.indexOf(parent);
      const inverse = node.skeleton.boneInverses[index];
      if (index >= 0 && !updated.has(inverse)) {
        inverse.premultiply(basis);
        updated.add(inverse);
      }
    });
    parent.position.set(0, 0, 0);
    parent.quaternion.identity();
    parent.scale.set(1, 1, 1);
    parent.updateMatrix();
    root.updateMatrixWorld(true);
  }
  for (const [bone, name] of changes) {
    for (const clip of animations) {
      for (const track of clip.tracks) {
        if (track.name.startsWith(`${bone.name}.`))
          track.name = name + track.name.slice(bone.name.length);
      }
    }
    bone.name = name;
  }
}

function cloneTransforms(source, three) {
  const node = source.isBone ? new three.Bone() : new three.Group();
  node.name = source.name;
  node.position.copy(source.position);
  node.quaternion.copy(source.quaternion);
  node.scale.copy(source.scale);
  node.matrixAutoUpdate = source.matrixAutoUpdate;
  node.matrix.copy(source.matrix);
  for (const child of source.children) node.add(cloneTransforms(child, three));
  return node;
}

export function cloneHumanoidRig(source, three) {
  if (!source?.isObject3D) throw new Error('A complete humanoid hierarchy is required');
  const root = cloneTransforms(source, three);
  const bones = new Map();
  root.traverse((node) => {
    if (!node.isBone) return;
    const driver = bones.get(node.name);
    if (!driver) {
      bones.set(node.name, node);
      return;
    }
    // FBXLoader adds same-named bind copies underneath the animation-driving bone.
    let ancestor = node.parent;
    while (ancestor && ancestor !== driver) ancestor = ancestor.parent;
    if (!ancestor) throw new Error(`Ambiguous humanoid bone: ${node.name}`);
  });
  const missing = REQUIRED_BONES.filter((name) => !bones.has(name));
  if (missing.length) {
    throw new Error(`Humanoid rig is missing required Mixamo bones: ${missing.join(', ')}`);
  }
  root.updateMatrixWorld(true);
  root.skeleton = new three.Skeleton([...bones.values()]);
  return root;
}

export function retargetHumanoidClip(clip, sourceRig, targetRig, three, skeletonUtils) {
  if (!skeletonUtils?.retargetClip) throw new Error('Humanoid retargeting is unavailable');
  if (!(clip?.duration > 0) || !clip.tracks?.length) {
    throw new Error('A non-empty humanoid animation clip is required');
  }
  const source = cloneHumanoidRig(sourceRig, three);
  const target = cloneHumanoidRig(targetRig, three);
  const sourceBones = new Map(source.skeleton.bones.map((bone) => [bone.name, bone]));
  const sourceHip = sourceBones.get(HUMANOID_HIPS).getWorldPosition(new three.Vector3());
  const targetHip = target.skeleton
    .getBoneByName(HUMANOID_HIPS)
    .getWorldPosition(new three.Vector3());
  const scale = targetHip.y / sourceHip.y;
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid humanoid hip scale');

  const names = {};
  const localOffsets = {};
  for (const bone of target.skeleton.bones) {
    const sourceBone = sourceBones.get(bone.name);
    if (!sourceBone) continue;
    names[bone.name] = sourceBone.name;
    localOffsets[bone.name] = new three.Matrix4()
      .extractRotation(sourceBone.matrixWorld)
      .invert()
      .multiply(new three.Matrix4().extractRotation(bone.matrixWorld));
  }
  const converted = skeletonUtils.retargetClip(target, source, clip, {
    names,
    localOffsets,
    hip: HUMANOID_HIPS,
    scale,
    hipPosition: targetHip.clone().divideScalar(scale).sub(sourceHip),
    useFirstFramePosition: false,
    preserveBonePositions: true,
  });
  for (const track of converted.tracks) {
    const binding = /^\.bones\[(.+)\]\.(position|quaternion)$/.exec(track.name);
    if (!binding || !Array.from(track.values).every(Number.isFinite)) {
      throw new Error(`Invalid retargeted humanoid track: ${track.name}`);
    }
    track.name = `${binding[1]}.${binding[2]}`;
  }
  if (!converted.tracks.some((track) => track.name === `${HUMANOID_HIPS}.position`)) {
    throw new Error('Retargeted humanoid animation has no hip position track');
  }
  if (Math.abs(converted.duration - clip.duration) > 1e-5) {
    throw new Error('Retargeting changed the authored animation duration');
  }
  return converted;
}

export function rotateClipHeading(clip, rootName, radians, three) {
  const track = clip.tracks.find((entry) => entry.name === `${rootName}.quaternion`);
  if (!track) throw new Error(`The humanoid clip has no hip rotation track: ${clip.name}`);
  const rotation = new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 1, 0), radians);
  const sample = new three.Quaternion();
  for (let frame = 0; frame < track.values.length; frame += 4) {
    sample
      .fromArray(track.values, frame)
      .premultiply(rotation)
      .normalize()
      .toArray(track.values, frame);
  }
}
