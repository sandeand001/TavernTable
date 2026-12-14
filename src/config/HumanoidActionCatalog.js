function clip(file, loop = 'repeat', metadata = {}) {
  return {
    path: `assets/animated-sprites/${file}.fbx`,
    loop,
    clampWhenFinished: loop === 'once',
    ...metadata,
  };
}

function visualClip(key, file, loop = 'once') {
  return { key, ...clip(file, loop), lazy: true, retarget: true };
}

function combatClip(key, path, clipName) {
  return {
    key,
    path,
    clipName,
    format: 'GLB',
    rig: 'quaternius',
    loop: 'once',
    clampWhenFinished: true,
    lazy: true,
    retarget: true,
  };
}

function stanceClip(key, path, clipName) {
  return { ...combatClip(key, path, clipName), loop: 'repeat', clampWhenFinished: false };
}

const UAL1_COMBAT = 'assets/animated-sprites/UAL1-Combat.glb';
const UAL2_COMBAT = 'assets/animated-sprites/UAL2-Combat.glb';
const UAL2_MELEE = 'assets/animated-sprites/UAL2-Melee.glb';
const UAL1_BLADE_CYCLES = 'assets/animated-sprites/UAL1-BladeCycles.glb';
const UAL1_UNARMED = 'assets/animated-sprites/UAL1-Unarmed.glb';
const UAL1_STANCES = 'assets/animated-sprites/UAL1-CombatStances.glb';
const UAL2_STANCES = 'assets/animated-sprites/UAL2-CombatStances.glb';
const BLADE_IMPACT_TIMES = { a: 8 / 30, b: 8 / 30, c: 20 / 30 };
const UAL_FURNITURE = 'assets/animated-sprites/UAL-Furniture.glb';
const UAL2_FURNITURE = 'assets/animated-sprites/UAL2-Furniture.glb';
const UAL_LOCOMOTION = 'assets/animated-sprites/UAL1-Locomotion.glb';

const POSTURE_ANIMATIONS = Object.fromEntries(
  [
    ['swim', 'Swim_Fwd_Loop'],
    ['swimIdle', 'Swim_Idle_Loop'],
    ['squeezeWalk', 'Crouch_Fwd_Loop'],
    ['squeezeIdle', 'Crouch_Idle_Loop'],
  ]
    .map(([key, name]) => ({
      ...combatClip(key, UAL_LOCOMOTION, name),
      loop: 'repeat',
      clampWhenFinished: false,
    }))
    .map(({ key, ...descriptor }) => [key, descriptor])
);

export const COMBAT_STANCES = Object.freeze({
  melee: stanceClip('combatMeleeIdle', UAL1_STANCES, 'Sword_Idle'),
  heavy: {
    ...stanceClip('combatHeavyIdle', UAL2_STANCES, 'Sword_Heavy_A'),
    holdAt: 'start',
  },
  unarmed: {
    ...stanceClip('combatUnarmedIdle', UAL1_STANCES, 'PunchKick_Enter'),
    holdAt: 'end',
  },
  magic: stanceClip('combatMagicIdle', UAL1_STANCES, 'Idle_Loop'),
  ranged: stanceClip('combatRangedIdle', UAL2_STANCES, 'Bow_Aim_Neutral'),
  shield: stanceClip('combatShieldIdle', UAL2_STANCES, 'Idle_Shield_Loop'),
});

export const COMBAT_EVASION = Object.freeze({
  id: 'combat-evasion',
});

const FURNITURE_ANIMATIONS = Object.fromEntries(
  [
    combatClip('furnitureSitEnter', UAL_FURNITURE, 'Sitting_Enter'),
    combatClip('furnitureSitExit', UAL_FURNITURE, 'Sitting_Exit'),
    {
      ...combatClip('furnitureSitIdle', UAL_FURNITURE, 'Sitting_Idle_Loop'),
      loop: 'repeat',
      clampWhenFinished: false,
    },
    combatClip('furnitureBedRiseSource', UAL2_FURNITURE, 'LayToIdle'),
    {
      ...combatClip('furnitureCrouchSource', UAL_FURNITURE, 'Crouch_Fwd_Loop'),
      loop: 'repeat',
      clampWhenFinished: false,
      preserveRootMotion: true,
    },
    { ...visualClip('furnitureBunkClimbSource', 'Climbing'), preserveRootMotion: true },
    { ...visualClip('furnitureStepDownSource', 'Jump Down'), preserveRootMotion: true },
  ].map(({ key, ...descriptor }) => [key, descriptor])
);

const LOCOMOTION_ANIMATIONS = {
  idle: clip('Standing Idle'),
  idleVariant2: clip('idle (2)'),
  idleVariant3: clip('idle (3)'),
  idleVariant4: clip('idle (4)'),
  idleVariant5: clip('idle (5)'),
  walk: clip('Walking'),
  walkBackward: clip('Walk Backward'),
  run: clip('running'),
  runBackward: clip('Run Backward', 'repeat', { headingOffset: Math.PI }),
  sprint: clip('Sprint'),
  runStop: clip('run to stop', 'once'),
  hover: clip('Floating', 'repeat', { lazy: true, retarget: true }),
  fly: clip('Flying', 'repeat', { lazy: true, retarget: true }),
  drunkWalk: clip('drunk walk'),
  drunkWalkBackward: clip('drunk walk backwards'),
  drunkRunForward: clip('drunk run forward'),
  drunkRunBackward: clip('drunk run backward'),
  fall: clip('Falling To Landing', 'once', { contactTime: 8 / 30 }),
  climb: clip('Climbing', 'once'),
  climbWall: clip('Climbing Up Wall'),
  climbWallDown: clip('Climbing Down Wall', 'repeat', { preserveRootMotion: true }),
  climbRecover: clip('Crouched To Standing', 'once'),
  hardLanding: clip('Hard Landing', 'once', { contactTime: 3 / 30 }),
  fallToRoll: clip('falling to roll', 'once', { contactTime: 2 / 30 }),
  fallLoop: clip('falling idle'),
  proneLanding: clip('Fall Flat', 'once', { contactTime: 0, retarget: true }),
  prone: clip('Sleeping Idle', 'repeat', {
    contactTime: 0,
    retarget: true,
    matchEndHeading: 'proneLanding',
  }),
  standUp: clip('Getting Up', 'once', { retarget: true }),
  crawl: clip('Prone Forward', 'repeat', { retarget: true }),
  crawlBackward: clip('Crawl Backwards In Prone', 'repeat', { retarget: true }),
  vault: clip('Vault Over Box', 'once', { traversalStart: 0.2, traversalEnd: 1.7 }),
  hopDown: clip('Jump Down', 'once'),
  ...POSTURE_ANIMATIONS,
};

const VISUAL_PLAYBACK = {
  force: true,
  fadeIn: 0.18,
  fadeOut: 0.22,
  allowRootMotion: true,
  inPlace: true,
  movementLockMs: Infinity,
  releaseOnMovement: true,
};

export const MANUAL_ACTIONS = [
  ...[
    ['left', 'Punch_Jab', 'combatUnarmedLeft'],
    ['right', 'Punch_Cross', 'combatUnarmedRight'],
    ['kick', 'Kick', 'combatUnarmedKick'],
  ].map(([limb, clipName, key]) => ({
    id: `combat-unarmed-${limb}`,
    group: 'actions',
    hidden: true,
    label: limb === 'kick' ? 'Unarmed kick' : `${limb === 'left' ? 'Left' : 'Right'}-hand strike`,
    description: 'Committed equipment-compatible unarmed presentation.',
    animation: {
      ...combatClip(key, UAL1_UNARMED, clipName),
      ...(limb === 'kick'
        ? {}
        : {
            stepApproach: {
              ...combatClip('unarmedStepSource', UAL1_BLADE_CYCLES, 'Sword_Attack'),
              end: 13 / 30,
            },
          }),
    },
    strike: {
      limb: limb === 'left' ? 'left-hand' : limb === 'right' ? 'right-hand' : 'right-foot',
      impactTime: limb === 'kick' ? 16 / 30 : 13 / 30 + (limb === 'left' ? 6 / 30 : 12 / 30),
      alignmentStart: limb === 'kick' ? 4 / 30 : 8 / 30,
      alignmentEnd: limb === 'kick' ? 16 / 30 : 13 / 30,
      recoveryStart: limb === 'kick' ? 20 / 30 : 13 / 30 + (limb === 'left' ? 26 / 30 : 1),
      reverseStep: limb !== 'kick',
    },
    holdArms: limb === 'kick' ? ['Left', 'Right'] : [limb === 'left' ? 'Right' : 'Left'],
    playback: { ...VISUAL_PLAYBACK, fadeIn: 0.2, fadeOut: 0.2, prepareDuration: 0.2 },
    revertTo: 'idle',
  })),
  {
    id: 'emote-defeated',
    group: 'emotes',
    label: 'Defeated',
    description: 'Collapse into the defeated pose.',
    icon: '\uD83D\uDC80',
    accent: '#f87171',
    animation: { key: 'defeated', ...clip('Defeated', 'once') },
    playback: {
      force: true,
      fadeIn: 0.22,
      fadeOut: 0.35,
      allowRootMotion: true,
      releaseOnMovement: true,
    },
  },
  {
    id: 'emote-idle',
    group: 'emotes',
    label: 'Idle',
    description: 'Play a relaxed idle animation (random pick).',
    icon: '\uD83D\uDE0C',
    accent: '#facc15',
    choices: ['idle', 'idleVariant2', 'idleVariant3', 'idleVariant4', 'idleVariant5'],
    playback: { force: true },
  },
  {
    id: 'emote-rumba',
    group: 'emotes',
    label: 'Rumba Dance',
    description: 'Loop a flashy rumba dance.',
    icon: '\uD83D\uDC83',
    accent: '#fb7185',
    // Keep the historical dance key separate from the new actual jump.
    animation: {
      key: 'jump',
      ...clip('Rumba Dancing (1)', 'repeat', { preserveRootMotion: true }),
    },
    playback: {
      force: true,
      fadeIn: 0.2,
      fadeOut: 0.3,
      allowRootMotion: true,
      movementLockMs: Infinity,
      autoRevert: false,
      releaseOnMovement: true,
    },
  },
  {
    id: 'emote-fancy-pose',
    group: 'emotes',
    label: 'Fancy Pose',
    description: 'Strike a stylish, poised stance.',
    icon: '\uD83D\uDC83',
    accent: '#e879f9',
    animation: { key: 'fancyPose', ...clip('Female Standing Pose', 'once') },
    playback: {
      force: true,
      fadeIn: 0.25,
      fadeOut: 0.35,
      autoRevert: false,
      movementLockMs: Infinity,
      allowRootMotion: true,
      releaseOnMovement: true,
    },
  },
  {
    id: 'emote-dynamic-pose',
    group: 'emotes',
    label: 'Dynamic Pose',
    description: 'Hold an action-ready dynamic pose.',
    icon: '\uD83D\uDD7A',
    accent: '#34d399',
    animation: { key: 'dynamicPose', ...clip('Female Dynamic Pose', 'once') },
    playback: {
      force: true,
      fadeIn: 0.25,
      fadeOut: 0.35,
      autoRevert: false,
      movementLockMs: Infinity,
      allowRootMotion: true,
      releaseOnMovement: true,
    },
  },
  {
    id: 'action-wave',
    group: 'actions',
    label: 'Wave',
    description: 'Wave until another action or movement is selected.',
    icon: '\uD83D\uDC4B',
    accent: '#facc15',
    animation: visualClip('actionWave', 'Waving', 'repeat'),
    playback: VISUAL_PLAYBACK,
  },
  {
    id: 'action-sit',
    group: 'actions',
    label: 'Sit',
    description: 'Hold a seated idle pose. Visual only; no chair or gameplay effect.',
    icon: '\uD83E\uDE91',
    accent: '#c4b5fd',
    animation: visualClip('actionSit', 'Sitting Idle', 'repeat'),
    playback: VISUAL_PLAYBACK,
  },
  {
    id: 'action-cover',
    group: 'actions',
    label: 'Take Cover',
    description: 'Align to an adjacent wall and crouch. Requires a wall high enough for the pose.',
    icon: '\u2193',
    accent: '#93c5fd',
    animation: visualClip('actionCover', 'stand to cover (2)'),
    requiresWall: true,
    playback: VISUAL_PLAYBACK,
  },
  {
    id: 'action-jump',
    group: 'actions',
    label: 'Jump',
    description: 'Perform a complete jump in place without moving the token.',
    icon: '\u2191',
    accent: '#67e8f9',
    animation: visualClip('actionJump', 'Jumping'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-punch',
    group: 'actions',
    label: 'Punch',
    description: 'Preview an unarmed attack. Does not attack or deal damage.',
    icon: '\uD83D\uDC4A',
    accent: '#fb923c',
    animation: visualClip('actionPunch', 'Punching'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-sword-strike',
    group: 'actions',
    label: 'Sword Strike',
    description: 'Preview a weapon strike. Does not attack or deal damage.',
    icon: '\u2694\uFE0F',
    accent: '#fb923c',
    animation: combatClip('actionSwordStrike', UAL1_BLADE_CYCLES, 'Sword_Attack_Standing'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-sword-heavy',
    group: 'actions',
    label: 'Heavy Sword Combo',
    description: 'Preview a heavy weapon combo. Does not attack or deal damage.',
    icon: '\u2694\uFE0F',
    accent: '#f87171',
    animation: combatClip('actionSwordHeavy', UAL2_COMBAT, 'Sword_Heavy_Combo'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-ranged-attack',
    group: 'actions',
    label: 'Ranged Attack',
    description: 'Preview a generic ranged attack. Does not attack or deal damage.',
    icon: '\uD83C\uDFF9',
    accent: '#fdba74',
    animation: combatClip('actionRangedAttack', UAL1_COMBAT, 'Pistol_Shoot'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-hit',
    group: 'actions',
    label: 'Hit Reaction',
    description: 'Preview a hit reaction without changing health or position.',
    icon: '\u26A1',
    accent: '#fca5a5',
    animation: visualClip('actionHit', 'Standing React Large Gut'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-dodge',
    group: 'actions',
    label: 'Dodge',
    description:
      'Dodge sideways, then step naturally back. Does not evade attacks or change cells.',
    icon: '\u21AA',
    accent: '#6ee7b7',
    animation: visualClip('actionDodge', 'Standing Dodge Left'),
    returnAnimation: visualClip('dodgeRecover', 'right strafe walk'),
    playback: {
      ...VISUAL_PLAYBACK,
      inPlace: false,
      blocksMovement: true,
      releaseOnMovement: false,
    },
    revertTo: 'idle',
  },
  {
    id: 'action-cast',
    group: 'actions',
    label: 'Cast Spell',
    description: 'Preview two-handed spellcasting. No spell effects or rules are applied.',
    icon: '\u2728',
    accent: '#d8b4fe',
    animation: visualClip('actionCast', 'Standing 2H Magic Attack 01'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  {
    id: 'action-cast-quick',
    group: 'actions',
    label: 'Quick Spell',
    description: 'Preview a quick spell gesture. No spell effects or rules are applied.',
    icon: '\u2728',
    accent: '#a78bfa',
    animation: combatClip('actionCastQuick', UAL1_COMBAT, 'Spell_Simple_Shoot'),
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  },
  ...[
    ['a', 'combatBladeRegularA', 'Sword_Regular_A_WithRecovery'],
    ['b', 'combatBladeRegularB', 'Sword_Regular_B_WithRecovery'],
    ['c', 'combatBladeRegularC', 'Sword_Regular_C'],
  ].map(([variant, key, clipName]) => ({
    id: `combat-blade-${variant}`,
    group: 'actions',
    hidden: true,
    label: `Blade strike ${variant.toUpperCase()}`,
    description: 'A committed one-handed blade strike with its authored recovery.',
    animation: combatClip(key, UAL2_MELEE, clipName),
    strike: {
      impactTime: BLADE_IMPACT_TIMES[variant],
      ...(variant !== 'a'
        ? { defence: COMBAT_EVASION.id, evasion: variant === 'b' ? 'low' : 'upper' }
        : {}),
    },
    playback: {
      ...VISUAL_PLAYBACK,
      prepareDuration: variant === 'b' ? 0.4 : 0.3,
      fadeIn: variant === 'b' ? 0.4 : 0.3,
      fadeOut: variant === 'b' ? 0.4 : 0.3,
    },
    revertTo: 'idle',
  })),
  ...[
    ['a', 'combatBladeCycleStep', 'Sword_Attack'],
    ['b', 'combatBladeCycleStanding', 'Sword_Attack_Standing'],
  ].map(([variant, key, clipName]) => ({
    id: `combat-blade-cycle-${variant}`,
    group: 'actions',
    hidden: true,
    label: `Complete blade strike ${variant.toUpperCase()}`,
    description: 'A complete one-handed guard, wind-up, strike and recovery cycle.',
    animation: {
      ...combatClip(key, UAL1_BLADE_CYCLES, clipName),
      ...(variant === 'a' ? { returnStep: { start: 24 / 30, from: 13 / 30 } } : {}),
    },
    strike: {
      impactTime: 13 / 30,
      alignmentStart: 8 / 30,
      recoveryStart: 24 / 30,
      reverseStep: variant === 'a',
      defence: COMBAT_EVASION.id,
      evasion: 'upper',
    },
    playback: VISUAL_PLAYBACK,
    revertTo: 'idle',
  })),
];

export const HUMANOID_ANIMATIONS = {
  ...LOCOMOTION_ANIMATIONS,
  ...FURNITURE_ANIMATIONS,
  ...Object.fromEntries(
    Object.values(COMBAT_STANCES).map(({ key, ...descriptor }) => [key, descriptor])
  ),
  ...Object.fromEntries(
    MANUAL_ACTIONS.flatMap((action) =>
      [action.animation, action.returnAnimation].filter(Boolean)
    ).map(({ key, ...descriptor }) => [key, descriptor])
  ),
};

const manualActions = new Map(MANUAL_ACTIONS.map((action) => [action.id, action]));

export function getManualAction(commandId) {
  return manualActions.get(commandId === 'emote-jump' ? 'emote-rumba' : commandId) || null;
}
