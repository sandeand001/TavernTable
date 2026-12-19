function expression(type, name, label, icon) {
  const key = `native${name}`;
  return {
    id: `${type}-${name.toLowerCase().replaceAll('_', '-')}`,
    group: 'emotes',
    nativeType: type,
    label,
    icon,
    description: `${label} in place. Does not change the character sheet.`,
    animation: { key, embeddedClip: name, loop: 'once', clampWhenFinished: true },
    playback: { force: true, fadeIn: 0.15, fadeOut: 0.18, inPlace: true, releaseOnMovement: true },
    revertTo: 'idle',
  };
}

function creature(slug, label, icon, clips, gestures = []) {
  const id = `hearthfold-${slug}`;
  const emotes = gestures.map(([name, title, symbol]) => expression(id, name, title, symbol));
  const animations = Object.fromEntries(
    Object.entries(clips).map(([key, source]) => [
      key,
      {
        ...(typeof source === 'string' ? { embeddedClip: source } : source),
        loop: ['takeoff', 'land'].includes(key) ? 'once' : 'repeat',
      },
    ])
  );
  for (const action of emotes) animations[action.animation.key] = action.animation;
  return {
    id,
    label,
    icon,
    color: 0xa2c8a9,
    scale: 1,
    aliases: [],
    emotes,
    model: {
      format: 'GLB',
      rig: 'native-creature',
      normalization: 'metres',
      protectedKeyId: 'hearthfold-v1',
      path: `assets/protected/${id}.ttasset`,
      retargetAnimations: false,
      animations,
    },
  };
}

const walking = { idle: 'Idle', walk: 'Walk' };
const walkingAndRunning = { ...walking, run: 'Run' };
const restingCanineGaits = {
  ...walkingAndRunning,
  idle: { embeddedClip: 'Idle', restingCanine: true },
};
const rootAround = ['Root', 'Root around', '\u{1f443}'];
const graze = ['Graze', 'Graze', '\u{1f33f}'];
const roar = ['Roar', 'Roar', '\u{1f50a}'];

export const HEARTHFOLD_CREATURE_PILOT = [
  creature('wolf', 'Wolf', '\u{1f43a}', restingCanineGaits, [
    ['Howl', 'Howl', '\u263d'],
    ['Sniff', 'Sniff', '\u{1f443}'],
  ]),
  creature('bat', 'Bat', '\u{1f987}', {
    idle: 'Fly_Hover',
    walk: 'Fly_Forward',
    hover: 'Fly_Hover',
    fly: 'Fly_Forward',
  }),
  creature('mimic', 'Mimic Chest', '\u{1f4e6}', { idle: 'Idle_Closed', walk: 'Hop_Move' }, [
    ['Reveal', 'Reveal', '\u{1f441}'],
  ]),
  creature(
    'dragon',
    'Dragon',
    '\u{1f409}',
    {
      idle: 'Idle',
      walk: 'Walk',
      run: 'Run_Charge',
      hover: 'Wing_Flap_Hover',
      fly: 'Flight_Forward',
      takeoff: 'TakeOff',
      land: 'Land',
    },
    [roar]
  ),
  creature('bear', 'Bear', '\u{1f43b}', { ...walking, run: 'Run_Charge' }, [roar]),
  creature('boar', 'Boar', '\u{1f417}', walkingAndRunning, [rootAround]),
  creature('chicken', 'Chicken', '\u{1f414}', walkingAndRunning, [['Peck', 'Peck', '\u{1f423}']]),
  creature('cow', 'Cow', '\u{1f404}', walkingAndRunning),
  creature('dog', 'Dog', '\u{1f415}', restingCanineGaits, [
    ['Bark', 'Bark', '\u{1f50a}'],
    ['Sniff', 'Sniff', '\u{1f443}'],
    ['Tail_Wag', 'Wag tail', '\u2194'],
    ['Sit', 'Sit', '\u{1f43e}'],
  ]),
  creature('horse', 'Horse', '\u{1f40e}', { ...walking, run: 'Gallop' }, [
    graze,
    ['Rear', 'Rear up', '\u2191'],
  ]),
  creature('pig', 'Pig', '\u{1f416}', walkingAndRunning, [rootAround]),
  creature('sheep', 'Sheep', '\u{1f411}', walkingAndRunning, [graze]),
  creature('spider-queen', 'Spider Queen', '\u{1f578}', walkingAndRunning, [
    ['Roar_Summon', 'Threat display', '\u{1f50a}'],
  ]),
  creature('ghoul', 'Ghoul', '\u{1f47b}', walking),
  creature('mummy', 'Mummy', '\u{1fa79}', walking),
  creature('zombie', 'Zombie (Hearthfold)', '\u{1f9df}', walking),
  creature('giant-rat', 'Giant Rat', '\u{1f400}', { idle: 'Idle', walk: 'Scurry', run: 'Run' }, [
    ['SitUp_Sniff', 'Sit up and sniff', '\u{1f443}'],
    ['Squeal', 'Squeal', '\u{1f50a}'],
  ]),
  creature(
    'giant-snake',
    'Giant Snake',
    '\u{1f40d}',
    { idle: 'Idle_Coiled', walk: 'Slither', run: 'Slither_Fast' },
    [['Rear_Threat', 'Threat display', '\u2191']]
  ),
  creature('giant-spider', 'Giant Spider', '\u{1f577}', walkingAndRunning),
  creature('slime', 'Slime', '\u{1f7e2}', { idle: 'Idle', walk: 'Hop_Move' }),
];

export const NATIVE_CREATURE_ACTIONS = HEARTHFOLD_CREATURE_PILOT.flatMap(({ emotes }) => emotes);
