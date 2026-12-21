import { HEARTHFOLD_CHARACTER_PACK } from './CharacterAppearancePacks.js';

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

function appearance(category, slug, label, icon, clips, gestures = []) {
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
    category,
    icon,
    color: 0xa2c8a9,
    scale: 1,
    aliases: [],
    emotes,
    model: {
      format: 'GLB',
      rig: 'native-creature',
      normalization: 'metres',
      protectedKeyId: HEARTHFOLD_CHARACTER_PACK,
      path: `assets/protected/${id}.ttasset`,
      retargetAnimations: false,
      animations,
    },
  };
}

const walking = { idle: 'Idle', walk: 'Walk' };
const creature = (...args) => appearance('Creatures', ...args);
const enemy = (...args) => appearance('Enemies', ...args);
const boss = (...args) => appearance('Bosses', ...args);
const walkingAndRunning = { ...walking, run: 'Run' };
const restingCanineGaits = {
  ...walkingAndRunning,
  idle: { embeddedClip: 'Idle', restingCanine: true },
};
const rootAround = ['Root', 'Root around', '\u{1f443}'];
const graze = ['Graze', 'Graze', '\u{1f33f}'];
const roar = ['Roar', 'Roar', '\u{1f50a}'];

export const HEARTHFOLD_PACK_CREATURES = [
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
  boss(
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
  boss('spider-queen', 'Spider Queen', '\u{1f578}', walkingAndRunning, [
    ['Roar_Summon', 'Threat display', '\u{1f50a}'],
  ]),
  enemy('ghoul', 'Ghoul', '\u{1f47b}', walking),
  enemy('mummy', 'Mummy', '\u{1fa79}', walking),
  enemy('zombie', 'Zombie (Hearthfold)', '\u{1f9df}', walking),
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

export const HEARTHFOLD_FITTED_ENEMIES = [
  enemy('bandit', 'Bandit', '\u{1f9e3}', walkingAndRunning),
  enemy('cultist', 'Cultist', '\u{1f52e}', walkingAndRunning),
  enemy('dark-knight', 'Dark Knight', '\u{1f6e1}', walkingAndRunning),
];

export const HEARTHFOLD_FIRST_BOSS_PAIR = [
  boss('lich', 'Lich', '\u{1f451}', walkingAndRunning),
  boss('undead-knight', 'Undead Knight', '\u{1f6e1}', walkingAndRunning),
];

const wingedGaits = {
  ...walkingAndRunning,
  takeoff: 'TakeOff',
  hover: 'Fly_Hover',
  fly: 'Fly_Forward',
  land: 'Land',
};
export const HEARTHFOLD_REMAINING_BOSSES = [
  boss('demon-lord', 'Demon Lord', '\u{1f608}', wingedGaits),
  boss('forest-guardian', 'Forest Guardian', '\u{1f333}', walkingAndRunning),
  boss('giant', 'Giant', '\u{1f5fb}', walkingAndRunning),
  boss('goblin-warchief', 'Goblin Warchief', '\u{1f451}', walkingAndRunning),
  boss('golem-titan', 'Golem Titan', '\u{1f48e}', walkingAndRunning),
  boss('vampire-lord', 'Vampire Lord', '\u{1f987}', wingedGaits),
];

export const HEARTHFOLD_ENCOUNTER_ENEMIES = [
  enemy('goblin', 'Goblin', '\u{1f47a}', walkingAndRunning),
  enemy('kobold', 'Kobold', '\u{1f98e}', walkingAndRunning),
  enemy('skeleton', 'Skeleton', '\u{1f480}', walkingAndRunning),
  enemy('necromancer', 'Necromancer', '\u{1f52e}', walkingAndRunning),
  enemy('ogre', 'Ogre', '\u{1f479}', walkingAndRunning),
];

export const HEARTHFOLD_REMAINING_ENEMIES = [
  enemy('animated-armour', 'Animated Armour', '\u{1f6e1}', walkingAndRunning),
  enemy('demon', 'Demon', '\u{1f608}', walkingAndRunning),
  enemy('drowned-pirate', 'Drowned Pirate', '\u{1f3f4}', walkingAndRunning),
  enemy('fishman', 'Fishman', '\u{1f41f}', walkingAndRunning),
  enemy('gargoyle', 'Gargoyle', '\u{1faa8}', wingedGaits),
  enemy('ghost', 'Ghost', '\u{1f47b}', {
    ...wingedGaits,
    idle: 'Spectral_Idle',
    walk: 'Glide',
    run: 'Glide_Fast',
  }),
  enemy('harpy', 'Harpy', '\u{1fab6}', wingedGaits),
  enemy('imp', 'Imp (Hearthfold)', '\u{1f987}', wingedGaits),
  enemy('lizardman', 'Lizardman', '\u{1f98e}', walkingAndRunning),
  enemy('minotaur', 'Minotaur', '\u{1f402}', walkingAndRunning),
  enemy('mushroom-man', 'Mushroom Man', '\u{1f344}', walkingAndRunning),
  enemy('orc', 'Orc (Hearthfold)', '\u{1f479}', walkingAndRunning),
  enemy('ratman', 'Ratman', '\u{1f400}', walkingAndRunning),
  enemy('scarecrow', 'Scarecrow', '\u{1f33e}', walkingAndRunning),
  enemy('stone-golem', 'Stone Golem', '\u{1faa8}', walkingAndRunning),
  enemy('troll', 'Troll', '\u{1f9cc}', walkingAndRunning),
  enemy('vampire', 'Vampire', '\u{1f9db}', walkingAndRunning),
  enemy('werewolf', 'Werewolf', '\u{1f43a}', walkingAndRunning),
  enemy('witch', 'Witch', '\u{1f9f9}', walkingAndRunning),
];

export const HEARTHFOLD_TOWNSFOLK = [
  ['blacksmith', 'Blacksmith'],
  ['child', 'Child'],
  ['craftswoman', 'Craftswoman'],
  ['fisherman', 'Fisherman'],
  ['guard', 'Guard'],
  ['innkeeper', 'Innkeeper'],
  ['king', 'King'],
  ['lumberjack', 'Lumberjack'],
  ['merchant', 'Merchant'],
  ['miner', 'Miner'],
  ['peasant-man', 'Peasant Man'],
  ['peasant-woman', 'Peasant Woman'],
  ['priest', 'Priest'],
  ['queen', 'Queen'],
].map(([id, label]) => appearance('Townsfolk', id, label, '\u{1f3e1}', walkingAndRunning));

export const HEARTHFOLD_HEROES = [
  ['barbarian', 'Barbarian'],
  ['cleric', 'Cleric'],
  ['druid', 'Druid'],
  ['knight', 'Knight (Hearthfold)'],
  ['mage', 'Mage'],
  ['monk', 'Monk'],
  ['paladin', 'Paladin'],
  ['ranger', 'Ranger'],
  ['rogue', 'Rogue'],
  ['sorceress', 'Sorceress'],
].map(([id, label]) => appearance('Heroes', id, label, '\u{1f9ed}', walkingAndRunning));

export const HEARTHFOLD_CHARACTERS = [
  ...HEARTHFOLD_PACK_CREATURES,
  ...HEARTHFOLD_FITTED_ENEMIES,
  ...HEARTHFOLD_FIRST_BOSS_PAIR,
  ...HEARTHFOLD_REMAINING_BOSSES,
  ...HEARTHFOLD_ENCOUNTER_ENEMIES,
  ...HEARTHFOLD_REMAINING_ENEMIES,
  ...HEARTHFOLD_TOWNSFOLK,
  ...HEARTHFOLD_HEROES,
];
export const NATIVE_CREATURE_ACTIONS = HEARTHFOLD_CHARACTERS.flatMap(({ emotes }) => emotes);
