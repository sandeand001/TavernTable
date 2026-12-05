import { HUMANOID_ANIMATIONS } from '../../config/HumanoidActionCatalog.js';
import { cloneHumanoidRig } from './HumanoidRig.js';
import { facingAngleFromDirection } from '../../entities/creatures/TokenMovement.js';
import { FEET_PER_GRID_SQUARE } from '../../config/TokenMovementConfig.js';

// ── Authored Transition Clips ────────────────────────────────────

function reverseClip(source, name) {
  const clip = source.clone();
  clip.name = name;
  for (const track of clip.tracks) {
    const count = track.times.length;
    const size = track.getValueSize();
    const times = track.times.slice();
    const values = track.values.slice();
    for (let frame = 0; frame < count; frame++) {
      track.times[frame] = clip.duration - times[count - frame - 1];
      for (let value = 0; value < size; value++)
        track.values[frame * size + value] = values[(count - frame - 1) * size + value];
    }
  }
  return clip;
}

function easedClip(source, name, duration, three) {
  const clip = source.clone();
  clip.name = name;
  clip.duration = duration;
  const frames = Math.ceil(duration * 60);
  const times = Array.from({ length: frames + 1 }, (_, index) => (duration * index) / frames);
  for (const track of clip.tracks) {
    const interpolant = track.createInterpolant();
    const values = times.flatMap((time) =>
      Array.from(
        interpolant.evaluate(source.duration * three.MathUtils.smoothstep(time / duration, 0, 1))
      )
    );
    track.times = new Float32Array(times);
    track.values = new Float32Array(values);
  }
  return clip;
}

const profileCache = new WeakMap();

function blendPoses(
  template,
  first,
  firstTime,
  second,
  secondTime,
  name,
  three,
  rollFirst = false
) {
  const rig = cloneHumanoidRig(template, three);
  const mixer = new three.AnimationMixer(rig);
  const pose = (clip, time) => {
    mixer.stopAllAction();
    const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    mixer.setTime(time);
    return rig.skeleton.bones.map((bone) => ({
      name: bone.name,
      position: bone.position.toArray(),
      quaternion: bone.quaternion.toArray(),
    }));
  };
  try {
    const from = pose(first, firstTime);
    const to = pose(second, secondTime);
    const times = Array.from({ length: 37 }, (_, index) => (0.6 * index) / 36);
    const tracks = from.flatMap((bone, index) => {
      const next = to[index];
      const leg = /^mixamorig(?:Left|Right)(?:UpLeg|Leg|Foot|ToeBase)/.test(bone.name);
      // Roll first; curling the knees while still supine would strike the upper berth.
      const position = times.flatMap((time) => {
        const amount = three.MathUtils.smoothstep(time / 0.6, 0, 1);
        return bone.position.map((value, axis) => value + (next.position[axis] - value) * amount);
      });
      const rotation = times.flatMap((time) => {
        const progress = time / 0.6;
        const amount = rollFirst
          ? three.MathUtils.smoothstep(leg ? progress * 2 - 1 : progress * 2, 0, 1)
          : three.MathUtils.smoothstep(progress, 0, 1);
        return new three.Quaternion()
          .fromArray(bone.quaternion)
          .slerp(new three.Quaternion().fromArray(next.quaternion), amount)
          .toArray();
      });
      return [
        new three.VectorKeyframeTrack(`${bone.name}.position`, times, position),
        new three.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, rotation),
      ];
    });
    return new three.AnimationClip(name, 0.6, tracks);
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
  }
}

async function measureBedProfiles(adapter, token, keys, three) {
  const data = adapter._tokenAnimationData.get(token);
  let cache = profileCache.get(data.templateRoot);
  if (!cache) profileCache.set(data.templateRoot, (cache = new Map()));
  const missing = keys.filter((key) => !cache.has(key));
  if (missing.length) {
    const clone = await adapter._cloneTemplate(data.templateRoot);
    const mixer = new three.AnimationMixer(clone);
    const rootName = adapter._rootBones.get(token)[0].bone.name;
    const skins = [];
    clone.traverse((node) => {
      if (node.isSkinnedMesh) skins.push(node);
    });
    const at = (name) =>
      clone.getObjectByName(`mixamorig${name}`).getWorldPosition(new three.Vector3());
    try {
      for (const key of missing) {
        const clip = data.actions[key].getClip();
        const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
        action.clampWhenFinished = true;
        action.play();
        const samples = [];
        for (let frame = 0; frame <= 16; frame++) {
          const time = (clip.duration * frame) / 16;
          mixer.setTime(time);
          clone.updateMatrixWorld(true);
          const bounds = new three.Box3();
          for (const skin of skins) bounds.union(new three.Box3().setFromObject(skin, true));
          if (bounds.isEmpty()) throw new Error(`The furniture clip has no body: ${key}`);
          const hip = clone.getObjectByName(rootName).getWorldPosition(new three.Vector3());
          const head = at('Head');
          const toes = at('LeftToeBase').add(at('RightToeBase')).multiplyScalar(0.5);
          samples.push({
            time,
            hip,
            head,
            ground: bounds.min.y,
            top: bounds.max.y,
            heading: Math.atan2(head.x - toes.x, head.z - toes.z),
            hands: at('LeftHand').add(at('RightHand')).multiplyScalar(0.5),
            forward: new three.Vector3(0, 1, 0)
              .cross(at('RightUpLeg').sub(at('LeftUpLeg')))
              .setY(0)
              .normalize(),
          });
        }
        action.stop();
        cache.set(key, { start: samples[0], end: samples.at(-1), samples });
      }
    } finally {
      mixer.stopAllAction();
      mixer.uncacheRoot(clone);
    }
  }
  return Object.fromEntries(keys.map((key) => [key, cache.get(key)]));
}

function sampledProfile(profile, time, adapter) {
  const samples = profile.samples;
  const index = Math.min(
    samples.length - 2,
    Math.floor((time / samples.at(-1).time) * (samples.length - 1))
  );
  const a = samples[Math.max(0, index)],
    b = samples[Math.max(0, index) + 1];
  const weight = Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time)));
  return {
    hip: adapter._lerp3(a.hip, b.hip, weight),
    ground: a.ground + (b.ground - a.ground) * weight,
    hands: adapter._lerp3(a.hands, b.hands, weight),
  };
}

function installClips(adapter, data, clips, three) {
  for (const [key, clip] of clips) {
    const action = data.mixer.clipAction(clip);
    adapter._configureAction(action, { loop: 'once', clampWhenFinished: true }, three);
    data.actions[key] = action;
    data.clips[key] = clip.duration;
  }
}

async function prepareUpperTransitions(adapter, token, three) {
  const data = adapter._tokenAnimationData.get(token);
  const bed = data.furnitureTransitions.sleep;
  if (bed.upper) return;
  await Promise.all(
    ['furnitureBunkClimbSource', 'furnitureCrouchSource', 'furnitureStepDownSource'].map((key) =>
      adapter._ensureTokenAnimation(token, { key, ...HUMANOID_ANIMATIONS[key] })
    )
  );
  const original = data.actions.furnitureBunkClimbSource.getClip();
  const climb = three.AnimationUtils.subclip(
    original,
    'Climb onto the upper mattress',
    Math.round((original.duration * 30) / 4),
    Math.ceil(original.duration * 30) + 1,
    30
  );
  const crouch = data.actions.furnitureCrouchSource.getClip().clone();
  const turn = crouch.clone();
  const rise = data.actions.furnitureBedRise.getClip();
  const stand = data.actions.furnitureBedRiseSource.getClip().clone();
  const step = data.actions.furnitureStepDownSource.getClip().clone();
  const reach = blendPoses(
    data.templateRoot,
    data.actions.idle.getClip(),
    0,
    climb,
    0,
    'Reach the ladder',
    three
  );
  const clips = [
    ['furnitureBunkClimb', climb],
    ['furnitureBunkDescend', reverseClip(climb, 'Climb off the upper mattress')],
    ['furnitureBunkReach', reach],
    ['furnitureBunkRelease', reverseClip(reach, 'Release the ladder')],
    ['furnitureCrouch', crouch],
    ['furnitureCrouchTurn', turn],
    [
      'furnitureBunkCrouchIn',
      blendPoses(
        data.templateRoot,
        climb,
        climb.duration,
        crouch,
        0,
        'Crouch on the upper mattress',
        three
      ),
    ],
    [
      'furnitureBunkCrouchOut',
      blendPoses(
        data.templateRoot,
        rise,
        rise.duration,
        crouch,
        0,
        'Crouch toward the ladder',
        three
      ),
    ],
    [
      'furnitureBunkLieReady',
      blendPoses(
        data.templateRoot,
        turn,
        0.75,
        rise,
        rise.duration,
        'Lie back in the upper berth',
        three
      ),
    ],
    [
      'furnitureBunkLadderReady',
      blendPoses(data.templateRoot, turn, 0.75, climb, climb.duration, 'Face the ladder', three),
    ],
    ['furnitureBedStand', stand],
    [
      'furnitureBunkStepReady',
      blendPoses(
        data.templateRoot,
        stand,
        stand.duration,
        step,
        0,
        'Stand at the mattress edge',
        three
      ),
    ],
    ['furnitureBunkStepDown', step],
  ];
  installClips(adapter, data, clips, three);
  for (const key of ['furnitureCrouch', 'furnitureCrouchTurn']) {
    data.actions[key].setLoop(three.LoopRepeat, Infinity);
    data.actions[key].clampWhenFinished = false;
  }
  bed.upper = {
    profiles: await measureBedProfiles(
      adapter,
      token,
      clips.map(([key]) => key),
      three
    ),
  };
}

function _areFurnitureTransitionsReady(token, target) {
  const transitions = this._tokenAnimationData.get(token)?.furnitureTransitions?.[target.kind];
  return Boolean(transitions && (target.bunk?.level !== 'upper' || transitions.upper));
}

async function _prepareFurnitureTransitions(token, kind, metrics, target = null) {
  const data = this._tokenAnimationData.get(token);
  if (data.furnitureTransitions?.[kind]) {
    if (target?.bunk?.level === 'upper')
      await prepareUpperTransitions(this, token, await this._getThree());
    return;
  }
  const keys =
    kind === 'sit' ? ['furnitureSitEnter', 'furnitureSitExit'] : ['furnitureBedRiseSource'];
  await Promise.all(
    keys.map((key) => this._ensureTokenAnimation(token, { key, ...HUMANOID_ANIMATIONS[key] }))
  );
  const three = await this._getThree();
  if (kind === 'sit') {
    const clone = await this._cloneTemplate(data.templateRoot);
    const root = this._rootBones.get(token)[0];
    const hip = clone.getObjectByName(root.bone.name);
    const skins = [];
    clone.traverse((node) => {
      if (node.isSkinnedMesh) skins.push(node);
    });
    clone.updateMatrixWorld(true);
    const nativeHip = hip.parent.localToWorld(root.basePosition.clone());
    const mixer = new three.AnimationMixer(clone);
    const profiles = { nativeHip };
    try {
      for (const key of keys) {
        const clip = data.actions[key].getClip();
        const action = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
        action.clampWhenFinished = true;
        action.play();
        const sample = (time) => {
          mixer.setTime(time);
          clone.updateMatrixWorld(true);
          const bounds = new three.Box3();
          for (const skin of skins) bounds.union(new three.Box3().setFromObject(skin, true));
          if (bounds.isEmpty()) throw new Error('The sitting animation has no body contact');
          return { hip: hip.getWorldPosition(new three.Vector3()), ground: bounds.min.y };
        };
        profiles[key] = { start: sample(0), end: sample(clip.duration) };
        action.stop();
      }
    } finally {
      mixer.stopAllAction();
      mixer.uncacheRoot(clone);
    }
    (data.furnitureTransitions ||= {})[kind] = profiles;
    return;
  }
  if (kind === 'sleep') {
    const sit = await this._prepareFurniturePose(token, 'sit');
    await this._prepareFurnitureTransitions(token, 'sit', sit);
    const source = data.actions.furnitureBedRiseSource.getClip();
    const croppedRise = three.AnimationUtils.subclip(
      source,
      'Sit up on a mattress',
      0,
      Math.ceil((source.duration * 30) / 4),
      30
    );
    const rise = easedClip(croppedRise, 'Sit up on a mattress', croppedRise.duration * 2, three);
    const seated = data.actions.furnitureSitIdle.getClip();
    const entering = data.actions.furnitureSitEnter.getClip();
    const lower = three.AnimationUtils.subclip(
      entering,
      'Duck onto the lower mattress',
      0,
      Math.ceil(entering.duration * 30 * 0.65),
      30
    );
    const swing = blendPoses(
      data.templateRoot,
      seated,
      0,
      rise,
      rise.duration,
      'Swing legs onto the mattress',
      three
    );
    const lowerSwing = blendPoses(
      data.templateRoot,
      lower,
      lower.duration,
      rise,
      rise.duration,
      'Swing into the lower berth',
      three
    );
    const settle = blendPoses(
      data.templateRoot,
      rise,
      0,
      data.actions[metrics.key].getClip(),
      0,
      'Settle into sleeping',
      three,
      true
    );
    const clips = [
      ['furnitureBedRise', rise],
      ['furnitureLieDown', reverseClip(rise, 'Lie down on mattress')],
      ['furnitureBedSwingIn', swing],
      ['furnitureBedSwingOut', reverseClip(swing, 'Swing legs off the mattress')],
      ['furnitureLowerSitEnter', lower],
      ['furnitureLowerSitExit', reverseClip(lower, 'Get out of the lower berth')],
      ['furnitureLowerSwingIn', lowerSwing],
      ['furnitureLowerSwingOut', reverseClip(lowerSwing, 'Swing out of the lower berth')],
      ['furnitureSleepSettle', settle],
      ['furnitureSleepWake', reverseClip(settle, 'Wake on the mattress')],
    ];
    installClips(this, data, clips, three);
    const profiles = await measureBedProfiles(
      this,
      token,
      clips.map(([key]) => key),
      three
    );
    data.furnitureTransitions.sleep = {
      profiles,
      heading: profiles.furnitureBedRise.start.heading,
    };
    if (target?.bunk?.level === 'upper') await prepareUpperTransitions(this, token, three);
    return;
  }
}

function _furnitureApproach(token, target, fromWorld = this.getTokenViewPosition(token)) {
  const data = this._tokenAnimationData.get(token);
  const three = this.gameManager.threeSceneManager.three;
  const sleeping = target.kind === 'sleep';
  if (target.bunk?.level === 'upper') {
    const profile = data.furnitureTransitions.sleep.upper.profiles.furnitureBunkClimb;
    const yaw =
      target.ladder.heading - Math.atan2(profile.start.forward.x, profile.start.forward.z);
    const scale = token.__threeMesh.getWorldScale(new three.Vector3());
    const displacement = profile.start.hip
      .clone()
      .sub(profile.start.hands)
      .sub(data.furnitureTransitions.sit.nativeHip)
      .multiply(scale)
      .applyAxisAngle(new three.Vector3(0, 1, 0), yaw);
    return {
      target,
      yaw,
      startWorld: {
        x: target.ladder.point.x + displacement.x,
        y: target.floor.y,
        z: target.ladder.point.z + displacement.z,
      },
    };
  }
  const side = sleeping
    ? (fromWorld.x - target.floor.x) * Math.sin(target.seats[1].heading) +
        (fromWorld.z - target.floor.z) * Math.cos(target.seats[1].heading) >=
      0
      ? 1
      : 0
    : null;
  const seat = sleeping ? target.seats[side] : { point: target.point, heading: target.heading };
  const key = target.bunk?.level === 'lower' ? 'furnitureLowerSitEnter' : 'furnitureSitEnter';
  const profiles =
    sleeping && key !== 'furnitureSitEnter'
      ? data.furnitureTransitions.sleep.profiles
      : data.furnitureTransitions.sit;
  const profile = profiles[key];
  const yaw = seat.heading - data.furnitureMetrics.sit.heading;
  const scale = token.__threeMesh.getWorldScale(new three.Vector3());
  const displacement = profile.start.hip
    .clone()
    .sub(profile.end.hip)
    .sub(data.furnitureTransitions.sit.nativeHip)
    .multiply(scale)
    .applyAxisAngle(new three.Vector3(0, 1, 0), yaw);
  if (target.bunk?.level === 'lower') {
    const away = new three.Vector3(Math.sin(seat.heading), 0, Math.cos(seat.heading));
    const backstep = profile.start.hip
      .clone()
      .sub(profile.end.hip)
      .multiply(scale)
      .applyAxisAngle(new three.Vector3(0, 1, 0), yaw)
      .dot(away);
    displacement.addScaledVector(
      away,
      Math.max(0, this.gameManager.spatial.tileWorldSize * 0.16 - backstep)
    );
  }
  return {
    target,
    seat,
    side,
    key,
    startWorld: {
      x: seat.point.x + displacement.x,
      y: target.floor.y,
      z: seat.point.z + displacement.z,
    },
  };
}

function lieHip(adapter, token, placement) {
  const three = adapter.gameManager.threeSceneManager.three;
  const data = adapter._tokenAnimationData.get(token);
  const bed = data.furnitureTransitions.sleep;
  const yaw = placement.target.heading - bed.heading;
  const scale = token.__threeMesh.getWorldScale(new three.Vector3());
  const profile = bed.profiles.furnitureBedRise;
  const point = profile.end.hip
    .clone()
    .sub(profile.start.head)
    .multiply(scale)
    .applyAxisAngle(new three.Vector3(0, 1, 0), yaw);
  point.x += placement.target.headPoint.x;
  point.z += placement.target.headPoint.z;
  point.y = placement.target.point.y + (profile.end.hip.y - profile.end.ground) * scale.y;
  return { point, yaw };
}

function upperLayout(adapter, token, placement) {
  const three = adapter.gameManager.threeSceneManager.three;
  const data = adapter._tokenAnimationData.get(token);
  const profiles = data.furnitureTransitions.sleep.upper.profiles;
  const profile = profiles.furnitureBunkClimb;
  const scale = token.__threeMesh.getWorldScale(new three.Vector3());
  const yaw =
    placement.target.ladder.heading - Math.atan2(profile.start.forward.x, profile.start.forward.z);
  const rotate = (point) =>
    point
      .clone()
      .multiply(scale)
      .applyAxisAngle(new three.Vector3(0, 1, 0), yaw);
  const origin = new three.Vector3(
    placement.target.ladder.point.x,
    0,
    placement.target.ladder.point.z
  ).sub(rotate(profile.start.hands).setY(0));
  const grip = rotate(profile.start.hip).add(origin);
  grip.y =
    placement.target.ladder.point.y + (profile.start.hip.y - profile.start.hands.y) * scale.y;
  const landing = rotate(profile.end.hip).add(origin);
  landing.y = placement.target.point.y + (profile.end.hip.y - profile.end.ground) * scale.y;
  const crouch = profiles.furnitureCrouch.start;
  const ready = landing.clone();
  ready.y = placement.target.point.y + (crouch.hip.y - crouch.ground) * scale.y;
  return { yaw, origin, grip, landing, ready };
}

function travelPhases(adapter, token, placement, destination, lastKey, lastHip, lastYaw) {
  const profile =
    adapter._tokenAnimationData.get(token).furnitureTransitions.sleep.upper.profiles
      .furnitureCrouch;
  const from =
    lastKey === 'furnitureBunkLieReady'
      ? upperLayout(adapter, token, placement).ready
      : lieHip(adapter, token, placement).point;
  const direction = destination.clone().sub(from).setY(0);
  if (direction.length() < 1e-5) direction.set(Math.sin(lastYaw), 0, Math.cos(lastYaw));
  const yaw =
    Math.atan2(direction.x, direction.z) -
    Math.atan2(profile.start.forward.x, profile.start.forward.z);
  return [
    { key: 'furnitureCrouch', travel: destination, yaw },
    { key: 'furnitureCrouchTurn', duration: 0.75, crouchingTurn: true, yaw: lastYaw },
    { key: lastKey, pivot: true, baked: true, hip: lastHip, yaw: lastYaw },
  ];
}

function bedEntryPhases(adapter, token, placement) {
  const data = adapter._tokenAnimationData.get(token);
  const info = placement.approach ?? adapter._furnitureApproach(token, placement.target);
  placement.entrySide = info.side;
  const lying = lieHip(adapter, token, placement);
  if (placement.target.bunk?.level === 'upper') {
    const layout = upperLayout(adapter, token, placement);
    const travel = travelPhases(
      adapter,
      token,
      placement,
      lying.point,
      'furnitureBunkLieReady',
      lying.point,
      lying.yaw
    );
    return [
      { key: 'idle', duration: 0.25, turn: true, yaw: layout.yaw },
      { key: 'furnitureBunkReach', pivot: true, baked: true, hip: layout.grip, yaw: layout.yaw },
      { key: 'furnitureBunkClimb', mount: true, yaw: layout.yaw },
      {
        key: 'furnitureBunkCrouchIn',
        pivot: true,
        baked: true,
        hip: layout.ready,
        yaw: travel[0].yaw,
      },
      ...travel,
      { key: 'furnitureLieDown', lying: true, yaw: lying.yaw },
      {
        key: 'furnitureSleepSettle',
        headBlend: true,
        baked: true,
        yaw: placement.target.heading - data.furnitureMetrics.sleep.heading,
      },
    ];
  }
  const lower = placement.target.bunk?.level === 'lower';
  return [
    { key: 'idle', duration: 0.25, turn: true, seat: info.seat },
    { key: info.key, seat: info.seat },
    {
      key: lower ? 'furnitureLowerSwingIn' : 'furnitureBedSwingIn',
      pivot: true,
      baked: true,
      hip: lying.point,
      yaw: lying.yaw,
    },
    { key: 'furnitureLieDown', lying: true, yaw: lying.yaw },
    {
      key: 'furnitureSleepSettle',
      headBlend: true,
      baked: true,
      yaw: placement.target.heading - data.furnitureMetrics.sleep.heading,
    },
  ];
}

function bedExitPhases(adapter, token, placement, destination) {
  const data = adapter._tokenAnimationData.get(token);
  const seats = placement.target.seats;
  const right = seats[1].heading;
  const side = destination
    ? (destination.x - placement.target.floor.x) * Math.sin(right) +
        (destination.z - placement.target.floor.z) * Math.cos(right) >=
      0
      ? 1
      : 0
    : (placement.entrySide ?? 1);
  const seat = seats[side];
  const three = adapter.gameManager.threeSceneManager.three;
  const scale = token.__threeMesh.getWorldScale(new three.Vector3());
  const hip = new three.Vector3(
    seat.point.x,
    seat.point.y + data.furnitureMetrics.sit.seatDrop * scale.y,
    seat.point.z
  );
  const yaw = placement.target.heading - data.furnitureTransitions.sleep.heading;
  const lower = placement.target.bunk?.level === 'lower';
  if (placement.target.bunk?.level === 'upper') {
    const layout = upperLayout(adapter, token, placement);
    if (side === 0) {
      const profiles = data.furnitureTransitions.sleep.upper.profiles;
      const crouch = profiles.furnitureCrouch.start;
      const ready = lieHip(adapter, token, placement).point.clone();
      ready.y = placement.target.point.y + (crouch.hip.y - crouch.ground) * scale.y;
      const travel = travelPhases(
        adapter,
        token,
        placement,
        layout.landing,
        'furnitureBunkLadderReady',
        layout.landing,
        layout.yaw
      );
      return [
        { key: 'furnitureSleepWake', headBlend: true, baked: true, yaw },
        { key: 'furnitureBedRise', lying: true, yaw },
        { key: 'furnitureBunkCrouchOut', pivot: true, baked: true, hip: ready, yaw: travel[0].yaw },
        ...travel,
        { key: 'furnitureBunkDescend', mount: true, descending: true, yaw: layout.yaw },
        {
          key: 'furnitureBunkRelease',
          pivot: true,
          baked: true,
          hip: new three.Vector3(
            layout.grip.x,
            placement.target.floor.y + data.furnitureTransitions.sit.nativeHip.y * scale.y,
            layout.grip.z
          ),
          yaw: layout.yaw,
        },
        { key: 'idle', duration: 0.25, turn: true },
      ];
    }
    const profile = data.furnitureTransitions.sleep.upper.profiles.furnitureBunkStepDown;
    const stepYaw = seat.heading - Math.atan2(profile.start.forward.x, profile.start.forward.z);
    const away = new three.Vector3(Math.sin(seat.heading), 0, Math.cos(seat.heading));
    const landing = new three.Vector3(
      placement.target.floor.x,
      placement.target.floor.y,
      placement.target.floor.z
    ).addScaledVector(
      away,
      placement.target.halfWidth + adapter.gameManager.spatial.tileWorldSize * 0.2
    );
    const start = landing.clone().sub(
      profile.end.hip
        .clone()
        .sub(profile.start.hip)
        .multiply(scale)
        .applyAxisAngle(new three.Vector3(0, 1, 0), stepYaw)
    );
    start.add(
      data.furnitureTransitions.sit.nativeHip
        .clone()
        .setY(0)
        .multiply(scale)
        .applyAxisAngle(new three.Vector3(0, 1, 0), stepYaw)
    );
    start.y = placement.target.point.y + (profile.start.hip.y - profile.start.ground) * scale.y;
    const geometry =
      adapter._movementRoutes.get(token)?.range.geometry ??
      adapter.gameManager.terrainEngine?.geometry;
    const unit = FEET_PER_GRID_SQUARE / adapter.gameManager.spatial.tileWorldSize;
    if (
      geometry &&
      !geometry.isSpaceClear({
        min: {
          x: start.x * unit - 0.5,
          y: placement.target.point.y * unit + 1e-5,
          z: start.z * unit - 0.5,
        },
        max: {
          x: start.x * unit + 0.5,
          y:
            (placement.target.point.y +
              Math.max(1, profile.start.top - profile.start.ground) * scale.y) *
            unit,
          z: start.z * unit + 0.5,
        },
      })
    )
      throw new Error('There is not enough headroom to step out on this side. Use the ladder.');
    return [
      { key: 'furnitureSleepWake', headBlend: true, baked: true, yaw },
      { key: 'furnitureBedStand', lying: true, yaw },
      { key: 'furnitureBunkStepReady', pivot: true, baked: true, hip: start, yaw: stepYaw },
      { key: 'furnitureBunkStepDown', stepDown: true, yaw: stepYaw, landing, timeScale: 2 },
      { key: 'idle', duration: 0.25, turn: true },
    ];
  }
  return [
    { key: 'furnitureSleepWake', headBlend: true, baked: true, yaw },
    { key: 'furnitureBedRise', lying: true, yaw },
    {
      key: lower ? 'furnitureLowerSwingOut' : 'furnitureBedSwingOut',
      pivot: true,
      baked: true,
      hip,
      yaw: seat.heading - data.furnitureMetrics.sit.heading,
    },
    { key: lower ? 'furnitureLowerSitExit' : 'furnitureSitExit', seat, exiting: true },
    { key: 'idle', duration: 0.25, turn: true },
  ];
}

// ── Entry / Exit Lifecycle ────────────────────────────────────────

function transition(adapter, token, manual, direction, phases) {
  const placement = manual.furniturePlacement;
  let resolve;
  const current = {
    direction,
    phases,
    index: 0,
    done: new Promise((complete) => {
      resolve = complete;
    }),
    resolve: (completed) => resolve(completed),
  };
  placement.transition = current;
  manual.blocksMovement = true;
  manual.onRelease = () => current.resolve(false);
  adapter._startFurniturePhase(token, manual);
  return current.done;
}

function _beginFurnitureEntry(token, manual, { restored = false } = {}) {
  const placement = manual.furniturePlacement;
  if (restored) {
    this._tokenAnimationData.get(token).mixer.stopAllAction();
    token.__threeMesh.userData.__ttFurnitureYaw =
      placement.target.heading - placement.metrics.heading;
    this._applyOrientationImmediate(token, token.facingAngle ?? 0);
    this._setAnimation(token, placement.metrics.key, {
      force: true,
      immediate: true,
      __manualOverride: true,
    });
    manual.key = placement.metrics.key;
    this._tokenAnimationData.get(token).mixer.update(0);
    this._advanceFurniturePose(token, manual);
    return;
  }
  transition(
    this,
    token,
    manual,
    'enter',
    placement.target.kind === 'sit'
      ? [
          { key: 'idle', duration: 0.25, turn: true },
          { key: 'furnitureSitEnter', contact: 'seat' },
        ]
      : bedEntryPhases(this, token, placement)
  );
}

function leaveFurniture(token, { destination = null } = {}) {
  const manual = this._getManualAnimationState(token);
  const placement = manual?.furniturePlacement;
  if (!placement) return Promise.resolve(true);
  if (placement.transition) {
    if (placement.transition.direction === 'exit') return placement.transition.done;
    return placement.transition.done.then((completed) =>
      completed ? this.leaveFurniture(token, { destination }) : false
    );
  }
  if (destination) {
    const world = this.getTokenViewPosition(token);
    const viewFacing = facingAngleFromDirection(destination.x - world.x, destination.z - world.z);
    token.facingAngle = this._normalizeAngle(viewFacing - this.getTokenViewFacing(token, 0));
  }
  return transition(
    this,
    token,
    manual,
    'exit',
    placement.target.kind === 'sit'
      ? [
          { key: 'furnitureSitExit', contact: 'ground' },
          { key: 'idle', duration: 0.25, turn: true },
        ]
      : bedExitPhases(this, token, placement, destination)
  );
}

function isFurnitureExiting(token) {
  return this._getManualAnimationState(token)?.furniturePlacement?.transition?.direction === 'exit';
}

function _startFurniturePhase(token, manual) {
  const placement = manual.furniturePlacement;
  const current = placement.transition;
  const phase = current.phases[current.index];
  const mesh = token.__threeMesh;
  const three = this.gameManager.threeSceneManager.three;
  mesh.updateMatrixWorld(true);
  current.fromHip = this._rootBones.get(token)[0].bone.getWorldPosition(new three.Vector3());
  current.fromOffset = { x: 0, y: 0, z: 0, ...mesh.userData.__ttFurnitureOffset };
  current.fromYaw = mesh.rotation.y;
  current.loops = 0;
  current.lastClock = 0;
  if (phase.baked) this._tokenAnimationData.get(token).mixer.stopAllAction();
  this._setAnimation(token, phase.key, {
    force: true,
    immediate: phase.baked === true,
    fadeIn: 0.16,
    fadeOut: 0.16,
    timeScale: phase.timeScale ?? 1,
    __manualOverride: true,
  });
  if (phase.baked) this._tokenAnimationData.get(token).mixer.update(0);
  manual.key = phase.key;
}

// ── Frame-by-Frame Contact Alignment ──────────────────────────────

function _furnitureBodyBounds(token) {
  const data = this._tokenAnimationData.get(token);
  const three = this.gameManager.threeSceneManager.three;
  const body = (data.furnitureBounds ||= new three.Box3());
  body.makeEmpty();
  token.__threeMesh.updateMatrixWorld(true);
  for (const skin of data.proneGrounding.skins)
    body.union(data.proneGrounding.bounds.setFromObject(skin, true));
  if (body.isEmpty()) throw new Error('The furniture animation has no measurable body');
  return body;
}

function _advanceFurnitureTransition(token, manual) {
  const placement = manual.furniturePlacement;
  const phase = placement.transition.phases[placement.transition.index];
  if (placement.target.kind === 'sit' || phase.seat || phase.turn) {
    advanceSeatedTransition(this, token, manual);
    return;
  }
  const current = placement.transition;
  const data = this._tokenAnimationData.get(token);
  const mesh = token.__threeMesh;
  const three = this.gameManager.threeSceneManager.three;
  const action = data.actions[phase.key];
  if (phase.duration && action.time > phase.duration) {
    action.time = phase.duration;
    data.mixer.update(0);
  }
  const progress = Math.min(1, action.time / (phase.duration ?? data.clips[phase.key]));
  const smooth = progress * progress * (3 - 2 * progress);
  mesh.userData.__ttFurnitureYaw =
    phase.pivot || phase.headBlend || phase.crouchingTurn
      ? current.fromYaw + this._normalizeAngle(phase.yaw - current.fromYaw) * smooth
      : phase.yaw;
  this._applyOrientationImmediate(token, token.facingAngle ?? 0);
  delete mesh.userData.__ttFurnitureOffset;
  const world = this.getTokenViewPosition(token);
  this._applyMeshWorldPosition(mesh, world);
  mesh.updateMatrixWorld(true);
  const hip = this._rootBones.get(token)[0].bone.getWorldPosition(new three.Vector3());
  const bed = data.furnitureTransitions.sleep;
  const rawProfile = bed.profiles[phase.key] ?? bed.upper?.profiles[phase.key];
  const profile = sampledProfile(rawProfile, action.time, this);
  const scale = mesh.getWorldScale(new three.Vector3());
  const rotate = (point) =>
    new three.Vector3(point.x, point.y, point.z)
      .multiply(scale)
      .applyAxisAngle(new three.Vector3(0, 1, 0), phase.yaw);
  let traveled = false;
  if (phase.pivot) {
    const desired = this._lerp3(current.fromHip, phase.hip, smooth);
    mesh.userData.__ttFurnitureOffset = {
      x: desired.x - hip.x,
      y: desired.y - hip.y,
      z: desired.z - hip.z,
    };
  } else if (phase.mount) {
    const layout = upperLayout(this, token, placement);
    const origin = new three.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    const hands = mesh
      .getObjectByName('mixamorigLeftHand')
      .getWorldPosition(new three.Vector3())
      .add(mesh.getObjectByName('mixamorigRightHand').getWorldPosition(new three.Vector3()))
      .multiplyScalar(0.5);
    const climbing = phase.descending ? 1 - progress : progress;
    const landingProgress = Math.max(0, Math.min(1, (climbing - 0.45) / 0.3));
    const weight = landingProgress * landingProgress * (3 - 2 * landingProgress);
    const grip = placement.target.ladder.point.y - hands.y;
    const landing = placement.target.point.y - hip.y - (profile.ground - profile.hip.y) * scale.y;
    mesh.userData.__ttFurnitureOffset = {
      x: layout.origin.x - origin.x,
      y: grip + (landing - grip) * weight,
      z: layout.origin.z - origin.z,
    };
  } else if (phase.travel || phase.crouchingTurn) {
    if (action.time < current.lastClock) current.loops++;
    current.lastClock = action.time;
    const origin = new three.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    const net = rotate(rawProfile.end.hip.clone().sub(rawProfile.start.hip));
    const delta = hip
      .clone()
      .sub(origin)
      .sub(rotate(rawProfile.start.hip))
      .addScaledVector(net, current.loops);
    const desired = current.fromHip.clone();
    if (phase.travel) {
      desired.add(delta);
      const direction = phase.travel.clone().sub(current.fromHip).setY(0);
      if (
        direction.length() < 1e-5 ||
        delta.dot(direction.clone().normalize()) >= direction.length()
      ) {
        desired.x = phase.travel.x;
        desired.z = phase.travel.z;
        traveled = true;
      }
    }
    mesh.userData.__ttFurnitureOffset = {
      x: desired.x - hip.x,
      y: placement.target.point.y - hip.y - (profile.ground - profile.hip.y) * scale.y,
      z: desired.z - hip.z,
    };
  } else if (phase.stepDown) {
    const origin = new three.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    const anchor = phase.landing
      .clone()
      .sub(rotate(rawProfile.end.hip.clone().sub(data.furnitureTransitions.sit.nativeHip)));
    const startY = placement.target.point.y - rawProfile.start.ground * scale.y;
    const endY = placement.target.floor.y - rawProfile.end.ground * scale.y;
    const falling = Math.max(0, Math.min(1, (progress - 0.6) / 0.4));
    const weight = falling * falling * (3 - 2 * falling);
    mesh.userData.__ttFurnitureOffset = {
      x: anchor.x - origin.x,
      y: startY + (endY - startY) * weight - origin.y,
      z: anchor.z - origin.z,
    };
  } else {
    const offset = {
      y: placement.target.point.y - hip.y - (profile.ground - profile.hip.y) * scale.y,
    };
    if (phase.headBlend) {
      const head = mesh.getObjectByName('mixamorigHead').getWorldPosition(new three.Vector3());
      offset.x = placement.target.headPoint.x - head.x;
      offset.z = placement.target.headPoint.z - head.z;
    } else {
      const anchor = bed.profiles.furnitureBedRise.start.head
        .clone()
        .multiply(scale)
        .applyAxisAngle(new three.Vector3(0, 1, 0), phase.yaw);
      const origin = new three.Vector3().setFromMatrixPosition(mesh.matrixWorld);
      offset.x = placement.target.headPoint.x - origin.x - anchor.x;
      offset.z = placement.target.headPoint.z - origin.z - anchor.z;
    }
    mesh.userData.__ttFurnitureOffset = offset;
  }
  this._applyMeshWorldPosition(mesh, world);
  this._updateSelectionIndicatorTransform(token);
  if (progress < 1 && !traveled) return;
  finishFurniturePhase(this, token, manual);
}

function advanceSeatedTransition(adapter, token, manual) {
  const placement = manual.furniturePlacement;
  const current = placement.transition;
  const phase = current.phases[current.index];
  const data = adapter._tokenAnimationData.get(token);
  const mesh = token.__threeMesh;
  const three = adapter.gameManager.threeSceneManager.three;
  const progress = Math.min(
    1,
    data.actions[phase.key].time / (phase.duration ?? data.clips[phase.key])
  );
  const smooth = progress * progress * (3 - 2 * progress);
  const exiting = phase.exiting ?? current.direction === 'exit';
  const seat = phase.seat ?? { point: placement.target.point, heading: placement.target.heading };
  const metrics = data.furnitureMetrics.sit;
  const yaw = phase.yaw ?? seat.heading - metrics.heading;
  const normalYaw =
    (mesh.userData.__ttBaseYaw || 0) +
    (adapter._getGlobalFacingRight() ? 0 : Math.PI) +
    adapter.getTokenViewFacing(token, token.facingAngle ?? 0);
  mesh.userData.__ttFurnitureYaw = phase.turn
    ? current.fromYaw +
      adapter._normalizeAngle((exiting ? normalYaw : yaw) - current.fromYaw) * smooth
    : yaw;
  adapter._applyOrientationImmediate(token, token.facingAngle ?? 0);
  if (phase.turn) {
    for (const { bone, basePosition } of adapter._rootBones.get(token)) {
      bone.position.x = basePosition.x;
      bone.position.z = basePosition.z;
    }
    if (exiting) {
      delete mesh.userData.__ttFurnitureOffset;
      adapter._applyMeshWorldPosition(mesh, adapter.getTokenViewPosition(token));
      mesh.updateMatrixWorld(true);
      const hip = adapter._rootBones.get(token)[0].bone.getWorldPosition(new three.Vector3());
      mesh.userData.__ttFurnitureOffset = {
        x: current.fromHip.x - hip.x,
        y: current.fromOffset.y,
        z: current.fromHip.z - hip.z,
      };
    } else mesh.userData.__ttFurnitureOffset = { ...current.fromOffset };
  } else {
    const profile =
      data.furnitureTransitions.sit[phase.key] ??
      data.furnitureTransitions.sleep.profiles[phase.key];
    const scale = mesh.getWorldScale(new three.Vector3());
    const anchor = (exiting ? profile.start.hip : profile.end.hip)
      .clone()
      .multiply(scale)
      .applyAxisAngle(new three.Vector3(0, 1, 0), yaw);
    delete mesh.userData.__ttFurnitureOffset;
    adapter._applyMeshWorldPosition(mesh, adapter.getTokenViewPosition(token));
    mesh.updateMatrixWorld(true);
    const origin = new three.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    const sourceSeat = (exiting ? profile.start.hip.y : profile.end.hip.y) - metrics.seatDrop;
    const startY = exiting
      ? seat.point.y - sourceSeat * scale.y
      : placement.target.floor.y - profile.start.ground * scale.y;
    const endY = exiting
      ? placement.target.floor.y - profile.end.ground * scale.y
      : seat.point.y - sourceSeat * scale.y;
    const startHip = profile.start.hip
      .clone()
      .multiply(scale)
      .applyAxisAngle(new three.Vector3(0, 1, 0), yaw);
    const correction = !exiting
      ? {
          x: current.fromHip.x - (seat.point.x - anchor.x + startHip.x),
          z: current.fromHip.z - (seat.point.z - anchor.z + startHip.z),
        }
      : { x: 0, z: 0 };
    mesh.userData.__ttFurnitureOffset = {
      x: seat.point.x - origin.x - anchor.x + correction.x * (1 - smooth),
      y: startY + (endY - startY) * smooth - origin.y,
      z: seat.point.z - origin.z - anchor.z + correction.z * (1 - smooth),
    };
  }
  adapter._applyMeshWorldPosition(mesh, adapter.getTokenViewPosition(token));
  adapter._updateSelectionIndicatorTransform(token);
  if (progress >= 1) finishFurniturePhase(adapter, token, manual);
}

function finishFurniturePhase(adapter, token, manual) {
  const placement = manual.furniturePlacement;
  const current = placement.transition;
  if (++current.index < current.phases.length) {
    adapter._startFurniturePhase(token, manual);
    return;
  }
  placement.transition = null;
  manual.onRelease = null;
  manual.blocksMovement = false;
  let completed = false;
  try {
    if (current.direction === 'enter') {
      manual.key = placement.metrics.key;
      adapter._tokenAnimationData.get(token).mixer.stopAllAction();
      adapter._setAnimation(token, placement.metrics.key, {
        force: true,
        immediate: true,
        __manualOverride: true,
      });
      adapter._tokenAnimationData.get(token).mixer.update(0);
      adapter._advanceFurniturePose(token, manual);
    } else {
      {
        const gm = adapter.gameManager;
        const world = adapter.getTokenViewPosition(token);
        const offset = token.__threeMesh.userData.__ttFurnitureOffset;
        const view = { x: world.x + offset.x, y: placement.target.floor.y, z: world.z + offset.z };
        const remote = gm.campaignWorld && token.mapId !== gm.campaignMapId;
        const native = remote
          ? gm.campaignWorld.toMapPosition(
              token.mapId,
              gm.campaignWorld.toCampaignPosition(gm.campaignMapId, view)
            )
          : view;
        adapter._updateTokenWorldDuringMovement(token, native);
        if (remote) {
          const tile = gm.campaignWorld.getMapSnapshot(token.mapId).grid.tileWorldSize;
          token.gridX = Math.floor(native.x / tile);
          token.gridY = Math.floor(native.z / tile);
        } else adapter._applyTokenGridFromWorld(token, native);
      }
      delete token.bunk;
      adapter._clearManualAnimationState(token);
      adapter._setAnimation(token, 'idle', { force: true, fadeIn: 0.18, fadeOut: 0.18 });
      if (!adapter._movementRoutes.has(token)) adapter.recordStablePlacement?.(token);
    }
    completed = true;
  } finally {
    current.resolve(completed);
    adapter._movementRangeDirty = true;
  }
}

export function installFurnitureTransitionMethods(prototype) {
  Object.assign(prototype, {
    _prepareFurnitureTransitions,
    _areFurnitureTransitionsReady,
    _furnitureApproach,
    _beginFurnitureEntry,
    leaveFurniture,
    isFurnitureExiting,
    _startFurniturePhase,
    _furnitureBodyBounds,
    _advanceFurnitureTransition,
  });
}
