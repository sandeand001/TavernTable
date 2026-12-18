import { HUMANOID_HIPS } from './HumanoidRig.js';

function enterHeavyCut(clip, ready, duration, three) {
  const result = clip.clone();
  if (!duration) return result;
  const guard = new Map(ready.tracks.map((track) => [track.name, track]));
  const frames = Math.ceil(duration * 60);
  for (const track of result.tracks) {
    const reference = guard.get(track.name);
    if (!reference || reference.getValueSize() !== track.getValueSize())
      throw new Error(`The heavy cut needs a guard pose for ${track.name}`);
    const start = Array.from(reference.createInterpolant().evaluate(0));
    const first = Array.from(track.createInterpolant().evaluate(0));
    const rotation = track.ValueTypeName === 'quaternion';
    const goal = rotation ? new three.Quaternion().fromArray(first) : null;
    const times = [];
    const values = [];
    for (let frame = 0; frame < frames; frame++) {
      const progress = frame / frames;
      const weight = progress * progress * (3 - 2 * progress);
      times.push(progress * duration);
      if (rotation)
        new three.Quaternion().fromArray(start).slerp(goal, weight).toArray(values, values.length);
      else values.push(...start.map((value, index) => value + (first[index] - value) * weight));
    }
    track.times = new Float32Array([...times, ...track.times.map((time) => time + duration)]);
    track.values = new Float32Array([...values, ...track.values]);
  }
  result.duration += duration;
  return result;
}

export function prepareHeavyAttackBody(clip, ready, model, three, entryDuration = 0) {
  const hips = model.getObjectByName(HUMANOID_HIPS);
  const toes = ['Left', 'Right'].map((side) => model.getObjectByName(`mixamorig${side}ToeBase`));
  // B and C start in the previous cut's pose, so transition into that pose without cutting frames.
  const result = enterHeavyCut(clip, ready, entryDuration, three);
  const position = result.tracks.find(({ name }) => name === `${HUMANOID_HIPS}.position`);
  if (!hips?.isBone || toes.some((toe) => !toe?.isBone) || !position)
    throw new Error('The grounded heavy cut needs hips, toes and an authored hip position');

  const mixer = new three.AnimationMixer(model);
  const at = new three.Vector3();
  const floor = () => Math.min(...toes.map((toe) => toe.getWorldPosition(at).y));
  const guard = mixer.clipAction(ready).play();
  mixer.setTime(0);
  const standingFloor = floor();
  guard.stop();
  const source = mixer.clipAction(result).setLoop(three.LoopOnce, 1);
  source.clampWhenFinished = true;
  const frames = Math.ceil(result.duration * 60);
  const times = new Float32Array(
    Array.from({ length: frames + 1 }, (_, index) => (result.duration * index) / frames)
  );
  const values = new Float32Array(times.length * 3);
  // Seat the lowest foot with a vertical root correction; leave the source turns and steps intact.
  for (const [frame, time] of times.entries()) {
    source.reset().play();
    mixer.setTime(time);
    const height = standingFloor - floor();
    hips.getWorldPosition(at);
    at.y += height;
    hips.parent.worldToLocal(at).toArray(values, frame * 3);
  }
  mixer.uncacheRoot(model);
  position.times = times;
  position.values = values;
  return result;
}
