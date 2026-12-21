import { Quaternion } from 'three';

function trackOf(clip, name) {
  const track = clip?.tracks.find((t) => t.name === name);
  if (!track) throw new Error(`Missing resting canine pose track: ${name}`);
  return track;
}

function bakeLoop(track, valueAt) {
  const width = track.getValueSize();
  for (let i = 0; i < track.times.length - 1; i++)
    track.values.set(valueAt(track.times[i]), i * width);
  track.values.copyWithin(track.values.length - width, 0, width);
}

function fitRestingCanine(clip, source, animations) {
  // Both source idles contain twelve pants, but the dog's loop is shorter.
  const sourcePants = 12;
  const pantPeriod = source.duration / sourcePants;
  const mouthTime = (t) => (t * Math.round(clip.duration)) / sourcePants;
  // Sample the spine and its compensating leg poses together, so the paws stay planted.
  for (const track of clip.tracks) {
    if (
      track.times.length <= 2 ||
      !/^(?:pelvis\.|(?:spine|neck|shoulder|leg|foot)_)/.test(track.name)
    )
      continue;
    const sample = trackOf(source, track.name).createInterpolant();
    bakeLoop(track, (t) =>
      sample.evaluate(
        pantPeriod * (0.45 + 0.04 * (1 - Math.cos((2 * Math.PI * t) / clip.duration)))
      )
    );
  }

  const rotation = new Float32Array(4);
  const blend = (from, to, weight) => {
    Quaternion.slerpFlat(rotation, 0, from, 0, to, 0, weight);
    return rotation;
  };
  // Keep the head's slow lookout motion by sampling it at the same phase of each authored pant.
  const head = trackOf(source, 'head.quaternion');
  const before = head.createInterpolant(),
    after = head.createInterpolant();
  bakeLoop(trackOf(clip, head.name), (t) => {
    const phase = t / pantPeriod,
      start = Math.floor(phase);
    return blend(
      before.evaluate(start * pantPeriod),
      after.evaluate((start + 1) * pantPeriod),
      phase - start
    );
  });

  const jaw = trackOf(source, 'jaw.quaternion').createInterpolant();
  bakeLoop(trackOf(clip, 'jaw.quaternion'), (t) => jaw.evaluate(mouthTime(t)));

  // Sniff supplies a tucked tongue orientation. Keep a little flex, behind the lower teeth.
  const tucked = trackOf(
    animations.find((take) => take.name === 'Sniff'),
    'tongue.quaternion'
  ).values;
  const tongue = trackOf(source, 'tongue.quaternion').createInterpolant();
  bakeLoop(trackOf(clip, 'tongue.quaternion'), (t) =>
    blend(tucked, tongue.evaluate(mouthTime(t)), 0.05)
  );
  const length = trackOf(source, 'tongue.scale').createInterpolant();
  bakeLoop(trackOf(clip, 'tongue.scale'), (t) => {
    const value = length.evaluate(mouthTime(t));
    return [value[0], 0.85 + 0.05 * (value[1] - 1), value[2]];
  });
  const anchor = trackOf(clip, 'tongue.position');
  for (let i = 2; i < anchor.values.length; i += 3) anchor.values[i] -= 0.003;
}

export function nativeCreatureClip(animations, descriptor) {
  const source = animations.find((take) => take.name === descriptor.embeddedClip);
  if (!source) throw new Error(`Missing native creature clip: ${descriptor.embeddedClip}`);
  const clip = source.clone();
  if (descriptor.restingCanine) fitRestingCanine(clip, source, animations);
  return clip;
}
