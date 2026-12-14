import { getTokenConditions } from '../../src/entities/creatures/TokenMovement.js';
import { AnimationClip, AnimationMixer } from 'three';

export function installControlledFlightAnimations(adapter, token) {
  const keys = [
    'idle',
    'walk',
    'run',
    'hover',
    'fly',
    'fall',
    'fallLoop',
    'proneLanding',
    'prone',
    'standUp',
  ];
  const mixer = new AnimationMixer(adapter.getTokenVisual(token));
  const data = {
    mixer,
    actions: Object.fromEntries(
      keys.map((key) => [key, mixer.clipAction(new AnimationClip(key, 0.8, []))])
    ),
    clips: Object.fromEntries(keys.map((key) => [key, 0.8])),
    profile: { walkSpeed: 2, runSpeed: 4 },
    landingContactTimes: { fall: 0.15, proneLanding: 0 },
    current: 'idle',
  };
  adapter._tokenAnimationData.set(token, data);
  adapter._setAnimation = jest.fn((entry, key) => {
    data.current = key === 'idle' && getTokenConditions(entry).includes('prone') ? 'prone' : key;
  });
  return data;
}
