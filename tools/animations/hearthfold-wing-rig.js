const { Euler, MathUtils, Quaternion, Vector3 } = require('three');
const { attachmentMask } = require('./hearthfold-attachments.js');

const rad = MathUtils.degToRad;
const pitchAxis = new Vector3(1, 0, 0),
  rollAxis = new Vector3(0, 0, 1);
function attachmentWeights(topology, fit) {
  let arms;
  if (fit.armSeam) {
    const [inner, outer, low, high] = fit.armSeam;
    arms = attachmentMask(
      topology,
      (p) => Math.abs(p.x) > inner && Math.abs(p.x) < outer && p.y > low && p.y < high,
      (b) => (b.minX >= outer || b.maxX <= -outer) && Math.max(b.maxX, -b.minX) > fit.wrist[0]
    );
    if (fit.armWings) return { arms };
  }
  const seam = fit.wings?.seam;
  const wings =
    fit.wings &&
    attachmentMask(
      topology,
      (p) => {
        const x = Math.abs(p.x);
        if (seam)
          return (
            x > seam[0] &&
            x < seam[1] &&
            p.y > seam[2] &&
            p.y < seam[3] &&
            p.z > seam[4] &&
            p.z < seam[5]
          );
        return x > 0.03 && x < 0.31 && p.y > 1.23 && p.y < 1.6 && p.z < -0.15;
      },
      (b) =>
        b.bottom > (seam ? 0.95 : 1.15) &&
        b.top > 1.85 &&
        b.minZ < -0.35 &&
        ((b.minX > 0.1 && b.maxX > (seam ? 0.58 : 0.7)) ||
          (b.maxX < -0.1 && b.minX < (seam ? -0.58 : -0.7)))
    );
  let tail;
  if (fit.tail && fit.tailAxis === 'z') {
    // The Kobold's back-swept tail doubles back in height; separate it behind the hips.
    const floor = fit.tailSeam?.floor ?? fit.tail[0][1] - 0.115;
    const { top = floor + 0.2, halfWidth = 0.15, front = -0.11 } = fit.tailSeam ?? {};
    tail = attachmentMask(
      topology,
      (p) => Math.abs(p.x) < halfWidth && p.y >= floor && p.y < top && p.z < front,
      (b) =>
        b.minZ < fit.tail.at(-1)[2] &&
        b.top < (fit.tailSeam ? top : floor) &&
        b.minX > -0.14 &&
        b.maxX < 0.14
    );
  } else if (fit.tail)
    tail = attachmentMask(
      topology,
      (p) => Math.abs(p.x) < 0.135 && p.y > 0.76 && p.y < 0.93 && p.z < -0.12,
      (b) => b.top < 0.8 && b.minZ < -0.55 && b.minX > -0.1 && b.maxX < 0.1
    );
  return { wings, tail, arms };
}

function addAttachments(add, fit) {
  if (fit.wings && !fit.armWings)
    for (const [suffix, sign] of [
      ['l', 1],
      ['r', -1],
    ]) {
      for (const [part, p, parent] of [
        ['wing', fit.wings.base, 'spine_03'],
        ['wing_fan', fit.wings.joint, `wing_${suffix}`],
      ]) {
        add(`${part}_${suffix}`, parent, sign * p[0], p[1], p[2]).attachment = { part, sign };
      }
    }
  fit.tail?.forEach((p, i) => {
    add(`tail_${i + 1}`, i ? `tail_${i}` : 'pelvis', ...p).attachment = { part: 'tail', link: i };
  });
}

function bindAttachments(weights, p, fit, wing, tail) {
  const s = MathUtils.smoothstep;
  if (wing > 0) {
    const side = p.x > 0 ? 'l' : 'r',
      fan = s(Math.abs(p.x), fit.wings.joint[0] - 0.065, fit.wings.joint[0] + 0.3);
    for (const [k, v] of weights) weights.set(k, v * (1 - wing));
    weights.set('wing_' + side, wing * (1 - fan));
    weights.set('wing_fan_' + side, wing * fan);
  }
  if (tail > 0) {
    for (const [k, v] of weights) weights.set(k, v * (1 - tail));
    let remaining = tail;
    for (let i = fit.tail.length - 1; i > 0; i--) {
      const axis = fit.tailAxis ?? 'y';
      const center = fit.tail[i][axis === 'z' ? 2 : 1],
        w = remaining * (1 - s(p[axis], center - 0.082, center + 0.082));
      weights.set('tail_' + (i + 1), w);
      remaining -= w;
    }
    weights.set('tail_1', remaining);
  }
}

function flightTakes(wings) {
  return wings
    ? [
        { name: 'TakeOff', duration: 1.04 },
        { name: 'Fly_Hover', duration: wings.hoverPeriod },
        { name: 'Fly_Forward', duration: wings.flyPeriod },
        { name: 'Land', duration: 1.02 },
      ]
    : [];
}

function flyingPose(name, t) {
  const up = name === 'TakeOff',
    down = name === 'Land',
    forward = name === 'Fly_Forward';
  const air = up
    ? MathUtils.smootherstep(t, 0.12, 1)
    : down
      ? 1 - MathUtils.smootherstep(t, 0, 0.9)
      : 1;
  const crouch = up
    ? Math.sin(Math.PI * Math.min(1, t / 0.36)) ** 2
    : down
      ? Math.sin(Math.PI * Math.max(0, (t - 0.67) / 0.33)) ** 2
      : 0;
  return {
    air,
    forward: forward ? 1 : 0,
    crouch,
    pitch: rad(air * (forward ? 31 : 6)),
    bob: air * 0.045 * Math.sin(2 * Math.PI * t),
  };
}

function wingRotation(driver, name, t, flight, rot, parentIds, out) {
  const air = flight?.air ?? 0,
    forward = flight?.forward ?? 0,
    cycle = t * 2 * Math.PI;
  if (driver.part === 'tail') {
    const i = driver.link,
      speed = name === 'Run' ? 1 : name === 'Walk' ? 0.55 : 0.2;
    const up = (name === 'Run' ? 23 : name === 'Walk' ? 13 : 7) + i * 3 + air * (20 + forward * 13);
    return out
      .copy(rot[parentIds.get('pelvis')])
      .multiply(
        new Quaternion().setFromEuler(
          new Euler(
            rad(up),
            rad((4 + 3 * i) * (speed + air * 0.65) * Math.sin(cycle - 0.6 * i)),
            rad((2 + i) * Math.cos(cycle - 0.5 * i)),
            'YXZ'
          )
        )
      );
  }
  const fan = driver.part === 'wing_fan',
    sign = driver.sign,
    ground = name === 'Run' ? 8 : name === 'Walk' ? 4 : 2;
  const flex = ground * Math.sin(cycle - (fan ? 0.45 : 0));
  const flap = fan
    ? 28 + (forward ? 28 : 40) * Math.sin(cycle - 0.48)
    : -38 - (forward ? 8 : 0) + (forward ? 18 : 29) * Math.sin(cycle);
  const yaw = MathUtils.lerp(
    fan ? 22 : 14,
    8 + forward * 16 + (fan ? 5 : 3) * Math.cos(cycle),
    air
  );
  const roll = MathUtils.lerp(flex, flap, air);
  return out
    .copy(rot[parentIds.get('spine_03')])
    .multiply(
      new Quaternion().setFromEuler(
        new Euler(
          rad(air * (fan ? 6 : 3) * Math.sin(cycle)),
          rad(sign * yaw),
          rad(sign * roll),
          'YXZ'
        )
      )
    );
}

function adjustBody(rotation, name, fit, flight) {
  const right = name.endsWith('_r'),
    sign = right ? -1 : 1;
  const arm = /^(?:upperarm|lowerarm|hand|index|middle|ring|pinky|outer|thumb)_/.test(name);
  if (arm && (fit.armRoom || flight))
    rotation.premultiply(
      new Quaternion().setFromAxisAngle(
        rollAxis,
        rad(sign * ((fit.armRoom ?? 0) + (flight?.air ?? 0) * (flight?.forward ? 10 : 17)))
      )
    );
  if (!flight) return;
  const { air, pitch, crouch, forward } = flight;
  let delta = pitch;
  if (name === 'Head' || name === 'neck_01') delta *= 0.28;
  if (name.startsWith('thigh_')) delta += rad(air * (forward ? 23 : 9) - 19 * crouch);
  if (/^(?:calf|foot|ball)_/.test(name)) delta += rad(air * (forward ? 58 : 33) + 25 * crouch);
  rotation.premultiply(new Quaternion().setFromAxisAngle(pitchAxis, delta));
}
function flexWingFan(parent, sign, t, flight, out) {
  const air = flight?.air ?? 0;
  const flex = air * (7 + 11 * Math.sin(2 * Math.PI * t - 0.48));
  return out
    .copy(parent)
    .multiply(new Quaternion().setFromEuler(new Euler(0, rad(sign * 4), rad(sign * flex), 'YXZ')));
}

function featherArmPose(bone, name, t, flight, rotations, names, out) {
  const arm = /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_.*([lr])$/.exec(bone.name);
  if (!arm || !flight.air) return;
  const target = new Quaternion();
  const sign = arm[2] === 'l' ? 1 : -1;
  if (arm[1] === 'upperarm')
    wingRotation({ part: 'wing', sign }, name, t, flight, rotations, names, target);
  else if (arm[1] === 'lowerarm') flexWingFan(rotations[bone.parent], sign, t, flight, target);
  else target.copy(rotations[bone.parent]);
  out.slerp(target, flight.air);
}
module.exports = {
  attachmentWeights,
  addAttachments,
  bindAttachments,
  flightTakes,
  flyingPose,
  wingRotation,
  adjustBody,
  featherArmPose,
  flexWingFan,
};
