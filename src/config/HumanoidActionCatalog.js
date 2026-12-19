import { HEAVY_BLADE_VISUALS } from './WeaponVisualCatalog.js';
import { NATIVE_CREATURE_ACTIONS } from './HearthfoldCreaturePilot.js';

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
const UAL2_SWORD_LIGHT = 'assets/animated-sprites/UAL2-SwordLight.glb';
const UAL2_HEAVY_CUTS = 'assets/animated-sprites/UAL2-HeavyCuts.glb';
const UAL2_CLOSE_STRIKES = 'assets/animated-sprites/UAL2-CloseStrikes.glb';
const UAL2_ARCHERY = 'assets/animated-sprites/UAL2-Archery.glb';
const UAL2_BLOCKS = 'assets/animated-sprites/UAL2-Blocks.glb';
const UAL1_SPELLCASTS = 'assets/animated-sprites/UAL1-Spellcasts.glb';
const UAL1_COMBAT_EVENTS = 'assets/animated-sprites/UAL1-CombatEvents.glb';
const UAL1_COMBAT_PRACTICE = 'assets/animated-sprites/UAL1-CombatPractice.glb';
const UAL2_COMBAT_PRACTICE = 'assets/animated-sprites/UAL2-CombatPractice.glb';
const UAL1_BLADE_CYCLES = 'assets/animated-sprites/UAL1-BladeCycles.glb';
const UAL1_UNARMED = 'assets/animated-sprites/UAL1-Unarmed.glb';
const UAL1_STANCES = 'assets/animated-sprites/UAL1-CombatStances.glb';
const UAL2_STANCES = 'assets/animated-sprites/UAL2-CombatStances.glb';
const BLADE_IMPACT_TIMES = { a: 8 / 30, b: 8 / 30, c: 20 / 30 };
const UAL_FURNITURE = 'assets/animated-sprites/UAL-Furniture.glb';
const UAL2_FURNITURE = 'assets/animated-sprites/UAL2-Furniture.glb';
const UAL_LOCOMOTION = 'assets/animated-sprites/UAL1-Locomotion.glb';
const UAL1_EMOTIONS = 'assets/animated-sprites/UAL1-Emotions.glb';
const UAL1_HAND_SIGNS = 'assets/animated-sprites/UAL1-HandSigns.glb';
const UAL1_SOCIAL_IDLES = 'assets/animated-sprites/UAL1-SocialIdles.glb';
const UAL1_MIMED_SCENES = 'assets/animated-sprites/UAL1-MimedScenes.glb';
const UAL2_REACTIONS = 'assets/animated-sprites/UAL2-Reactions.glb';
const UAL2_MIMED_SCENES = 'assets/animated-sprites/UAL2-MimedScenes.glb';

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
  melee: {
    ...stanceClip('combatMeleeIdle', UAL1_STANCES, 'Sword_Idle'),
    plantFeet: true,
  },
  heavy: {
    ...stanceClip('combatHeavyIdle', UAL2_STANCES, 'Sword_Heavy_A'),
    holdAt: 'start',
  },
  unarmed: {
    ...stanceClip('combatUnarmedIdle', UAL1_STANCES, 'PunchKick_Enter'),
    holdAt: 'end',
  },
  magic: stanceClip('combatMagicIdle', UAL1_STANCES, 'Idle_Loop'),
  ranged: stanceClip('combatRangedIdle', UAL1_STANCES, 'Sword_Idle'),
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

function emote(id, label, icon, path, name, description) {
  const repeat = name.endsWith('_Loop');
  const key = `emote${name.replaceAll('_', '')}`;
  return {
    id: `emote-${id}`,
    group: 'emotes',
    label,
    description,
    icon,
    animation: (repeat ? stanceClip : combatClip)(key, path, name),
    playback: VISUAL_PLAYBACK,
    ...(repeat ? {} : { revertTo: 'idle' }),
  };
}

const SOURCE_EMOTES = [
  emote('celebration', 'Celebration', '🎉', UAL1_EMOTIONS, 'Celebration', 'Celebrate in place.'),
  emote('crying', 'Crying', '😢', UAL1_EMOTIONS, 'Crying', 'Act out a sob.'),
  emote('dance', 'Dance', '🕺', UAL1_EMOTIONS, 'Dance_Loop', 'Keep dancing in place.'),
  emote(
    'drink',
    'Drink',
    '🥤',
    UAL1_MIMED_SCENES,
    'Drink',
    'Sip from an imaginary cup. No drink is consumed.'
  ),
  emote(
    'look-around',
    'Look Around',
    '👀',
    UAL1_SOCIAL_IDLES,
    'Idle_LookAround_Loop',
    'Glance around without making a Perception check.'
  ),
  emote(
    'paper',
    'Paper',
    '✋',
    UAL1_HAND_SIGNS,
    'Idle_Paper',
    'Show an open hand for paper in rock-paper-scissors.'
  ),
  emote(
    'rock',
    'Rock',
    '✊',
    UAL1_HAND_SIGNS,
    'Idle_Rock',
    'Make a fist for rock in rock-paper-scissors.'
  ),
  emote(
    'scissors',
    'Scissors',
    '✌️',
    UAL1_HAND_SIGNS,
    'Idle_Scissors',
    'Show two fingers for scissors in rock-paper-scissors.'
  ),
  emote(
    'talking',
    'Talking',
    '💬',
    UAL1_SOCIAL_IDLES,
    'Idle_Talking_Loop',
    'Gesture as though in conversation.'
  ),
  emote(
    'tired',
    'Tired',
    '🥱',
    UAL1_SOCIAL_IDLES,
    'Idle_Tired_Loop',
    'Look tired without gaining Exhaustion.'
  ),
  emote(
    'torch',
    'Hold Torch',
    '🔥',
    UAL1_MIMED_SCENES,
    'Idle_Torch_Loop',
    'Mime holding a torch. No torch is equipped or light cast.'
  ),
  emote(
    'seated-nod',
    'Seated Nod',
    '🪑',
    UAL1_MIMED_SCENES,
    'Sitting_Nodding_Loop',
    'Nod as if seated. No seat is needed or occupied.'
  ),
  emote(
    'seated-talk',
    'Seated Talk',
    '💬',
    UAL1_MIMED_SCENES,
    'Sitting_Talking_Loop',
    'Converse as if seated. No seat is needed or occupied.'
  ),
  emote(
    'fold-arms',
    'Fold Arms',
    '🙅',
    UAL2_REACTIONS,
    'Idle_FoldArms_Loop',
    'Stand with arms folded.'
  ),
  emote(
    'lantern',
    'Hold Lantern',
    '🏮',
    UAL2_MIMED_SCENES,
    'Idle_Lantern_Loop',
    'Mime carrying a lantern. No lantern is equipped or light cast.'
  ),
  emote('no', 'No', '↔️', UAL2_REACTIONS, 'Idle_No_Loop', 'Shake the head from side to side.'),
  emote(
    'rail-call',
    'Call from Rail',
    '📣',
    UAL2_MIMED_SCENES,
    'Idle_Rail_Call',
    'Call out from an imaginary rail. No railing is needed or placed.'
  ),
  emote(
    'rail-lean',
    'Lean on Rail',
    '🛤️',
    UAL2_MIMED_SCENES,
    'Idle_Rail_Loop',
    'Lean against an imaginary rail. No railing is needed or placed.'
  ),
  emote(
    'surprise',
    'Surprise',
    '😮',
    UAL2_REACTIONS,
    'Surprise',
    'Act startled without applying a condition.'
  ),
  emote('yes', 'Yes', '👍', UAL2_REACTIONS, 'Yes', 'Nod in agreement.'),
  emote(
    'phone',
    'Phone Call',
    '📞',
    UAL2_MIMED_SCENES,
    'Idle_TalkingPhone_Loop',
    'Mime a phone conversation. No phone is equipped.'
  ),
];

export const LIGHT_SWORD_ACTIONS = Object.freeze(
  [
    { variant: 'A', impact: 7.5, recovery: 11, approach: 4, evasion: 'upper', ready: 0.18 },
    { variant: 'B', impact: 7.25, recovery: 13, approach: 4, evasion: 'low', ready: 0.24 },
    { variant: 'C', impact: 14, recovery: 26, approach: 9, evasion: 'upper', ready: 0.22 },
  ].map(({ variant, impact, recovery, approach, evasion, ready }) => ({
    id: `combat-blade-light-${variant.toLowerCase()}`,
    group: 'actions',
    hidden: true,
    label: `Light sword strike ${variant}`,
    description: 'A committed one-handed sword cut with its authored recovery.',
    animation: combatClip(
      `combatBladeLight${variant}`,
      UAL2_SWORD_LIGHT,
      `Sword_Light_${variant}_WithRecovery`
    ),
    strike: {
      weapons: ['sword'],
      impactTime: impact / 30,
      alignmentStart: approach / 30,
      recoveryStart: recovery / 30,
      defence: COMBAT_EVASION.id,
      evasion,
    },
    playback: { ...VISUAL_PLAYBACK, fadeIn: ready, prepareDuration: ready },
    revertTo: 'idle',
  }))
);

export const HEAVY_BLADE_ACTIONS = Object.freeze(
  [
    { key: 'A', impact: 14.5, recovery: 22, approach: 9, evasion: 'low' },
    { key: 'B', impact: 11, recovery: 15, approach: 6, entry: 0.2, evasion: 'upper' },
    { key: 'C', impact: 15, recovery: 21, approach: 9, entry: 0.2, evasion: 'low' },
  ].map(({ key, impact, recovery, approach, entry = 0, evasion }) => ({
    id: `combat-blade-heavy-${key.toLowerCase()}`,
    group: 'actions',
    hidden: true,
    label: `Heavy blade strike ${key}`,
    description: 'Committed greatsword or greataxe cut and recovery.',
    animation: combatClip(
      `combatBladeHeavy${key}`,
      UAL2_HEAVY_CUTS,
      `Sword_Heavy_${key}_WithRecovery`
    ),
    strike: {
      weapons: [...HEAVY_BLADE_VISUALS, 'axe'],
      entryDuration: entry,
      impactTime: entry + impact / 30,
      alignmentStart: entry + approach / 30,
      recoveryStart: entry + recovery / 30,
      defence: COMBAT_EVASION.id,
      evasion,
    },
    playback: { ...VISUAL_PLAYBACK, fadeIn: 0.28, fadeOut: 0.28, prepareDuration: 0.28 },
    revertTo: 'idle',
  }))
);

export const UNARMED_STRIKE_ACTIONS = Object.freeze(['combat-unarmed-hook', 'combat-unarmed-kick']);

const EXTRA_COMBAT_PREVIEWS = [
  ['light-d', 'Thrust practice', 'combatLightThrustPreview', UAL2_CLOSE_STRIKES, 'Sword_Light_D'],
  [
    'heavy-d',
    'Heavy overhead practice',
    'combatHeavyOverheadPreview',
    UAL2_HEAVY_CUTS,
    'Sword_Heavy_D',
  ],
  ['uppercut', 'Uppercut practice', 'combatUppercutPreview', UAL2_CLOSE_STRIKES, 'Melee_Uppercut'],
  [
    'knee',
    'Knee strike practice',
    'combatKneePreview',
    UAL2_CLOSE_STRIKES,
    'Melee_Knee_WithRecovery',
  ],
  ['aim-high', 'Bow aim high', 'combatBowAimUp', UAL2_ARCHERY, 'Bow_Aim_Up'],
  ['aim-low', 'Bow aim low', 'combatBowAimDown', UAL2_ARCHERY, 'Bow_Aim_Down'],
  ['rapid-bow', 'Rapid bow practice', 'combatBowRapidPreview', UAL2_ARCHERY, 'Bow_RapidShoot_Loop'],
  ['shield', 'Shield practice', 'combatShieldPreview', UAL2_BLOCKS, 'Shield_OneShot'],
  ['parry', 'Sword parry practice', 'combatSwordParry', UAL2_BLOCKS, 'Sword_Block'],
  ['draw', 'Draw weapon practice', 'combatReadyWeapon', UAL1_COMBAT_EVENTS, 'Sword_Enter'],
  ['sheathe', 'Sheathe weapon practice', 'combatStowWeapon', UAL1_COMBAT_EVENTS, 'Sword_Exit'],
  ['chest-hit', 'Chest hit practice', 'combatChestHitPreview', UAL1_COMBAT_EVENTS, 'Hit_Chest'],
  ['head-hit', 'Head hit practice', 'combatHeadHitPreview', UAL1_COMBAT_EVENTS, 'Hit_Head'],
  ['body-hit', 'Body hit practice', 'combatBodyHitPreview', UAL1_COMBAT_EVENTS, 'Hit_Stomach'],
  [
    'left-hit',
    'Left shoulder hit practice',
    'combatLeftHitPreview',
    UAL1_COMBAT_EVENTS,
    'Hit_Shoulder_L',
  ],
  [
    'right-hit',
    'Right shoulder hit practice',
    'combatRightHitPreview',
    UAL1_COMBAT_EVENTS,
    'Hit_Shoulder_R',
  ],
  ['collapse-a', 'Collapse A practice', 'combatCollapseA', UAL1_COMBAT_EVENTS, 'Death01'],
  ['collapse-b', 'Collapse B practice', 'combatCollapseB', UAL1_COMBAT_EVENTS, 'Death02'],
].map(([id, label, key, path, source]) => ({
  id: `action-${id}-preview`,
  group: path === UAL1_COMBAT_EVENTS ? 'combat-poses' : 'combat-practice',
  label,
  description: 'Preview an authored combat motion without applying any attack or movement.',
  animation: combatClip(key, path, source),
  playback: VISUAL_PLAYBACK,
  revertTo: 'idle',
}));

const SOURCE_PRACTICE_ACTIONS = [
  [
    'stand-down',
    'Unarmed stand-down',
    'combatStandDownPreview',
    UAL1_COMBAT_PRACTICE,
    'PunchKick_Exit',
  ],
  [
    'hold-cast',
    'Brief one-hand channel',
    'combatHoldCastPreview',
    UAL1_COMBAT_PRACTICE,
    'Spell_Simple_Idle_Loop',
  ],
  [
    'hold-double',
    'Brief two-hand channel',
    'combatHoldDoublePreview',
    UAL1_COMBAT_PRACTICE,
    'Spell_Double_Idle_Loop',
  ],
  [
    'knockback',
    'Knockback pose in place',
    'combatKnockbackPreview',
    UAL2_COMBAT_PRACTICE,
    'Hit_Knockback',
  ],
  [
    'shield-break',
    'Shield break practice',
    'combatShieldBreakPreview',
    UAL2_COMBAT_PRACTICE,
    'Idle_Shield_Break',
  ],
  [
    'melee-combo',
    'Close-strike combo',
    'combatMeleeComboPreview',
    UAL2_COMBAT_PRACTICE,
    'Melee_Combo',
  ],
  [
    'shield-dash',
    'Shield dash in place',
    'combatShieldDashPreview',
    UAL2_COMBAT_PRACTICE,
    'Shield_Dash',
  ],
  [
    'shield-run',
    'Shield sprint in place',
    'combatShieldRunPreview',
    UAL2_COMBAT_PRACTICE,
    'Sprint_Shield_Loop',
  ],
  [
    'sword-dash',
    'Sword dash in place',
    'combatSwordDashPreview',
    UAL2_COMBAT_PRACTICE,
    'Sword_Dash',
  ],
  [
    'light-combo',
    'Light sword combo',
    'combatLightComboPreview',
    UAL2_COMBAT_PRACTICE,
    'Sword_Light_Combo',
  ],
  [
    'regular-combo',
    'Regular sword combo',
    'combatRegularComboPreview',
    UAL2_COMBAT_PRACTICE,
    'Sword_Regular_Combo',
  ],
].map(([id, label, key, path, source], index) => ({
  id: `action-${id}-preview`,
  group: index < 5 ? 'combat-poses' : 'combat-practice',
  label,
  description: 'Play one authored motion in place without spending resources or resolving combat.',
  animation: combatClip(key, path, source),
  playback: VISUAL_PLAYBACK,
  revertTo: 'idle',
}));

const PROJECTILE_ACTIONS = [
  ['combat-ranged-bow', 'combatBowShot', UAL2_ARCHERY, 'Bow_Shot_WithNotch', 'arrow', 2.76, 3, 1.6],
  [
    'combat-ranged-throw',
    'combatOverhandThrow',
    UAL2_CLOSE_STRIKES,
    'OverhandThrow',
    'thrown',
    0.59,
    0.97,
    1,
  ],
  [
    'action-cast-quick',
    'actionCastQuick',
    UAL1_SPELLCASTS,
    'Cast_Simple',
    'bolt',
    0.85,
    1.26,
    1,
    'Left',
  ],
  ['combat-cast-double', 'combatCastDouble', UAL1_SPELLCASTS, 'Cast_Double', 'bolt', 0.88, 1.33, 1],
].map(
  ([
    id,
    key,
    path,
    source,
    projectile,
    releaseTime,
    impactTime,
    timeScale,
    releaseHand = 'Right',
  ]) => ({
    id,
    group: 'actions',
    hidden: id !== 'action-cast-quick',
    label: id === 'action-cast-quick' ? 'Quick Spell' : source.replaceAll('_', ' '),
    description: 'Present the authored preparation, release and recovery.',
    animation: combatClip(key, path, source),
    strike: {
      projectile,
      releaseHand,
      releaseTime,
      impactTime,
      evasion: 'upper',
      defence: COMBAT_EVASION.id,
    },
    playback: { ...VISUAL_PLAYBACK, timeScale },
    revertTo: 'idle',
  })
);

const SHOVE_ACTIONS = [false, true].map((armed) => ({
  id: armed ? 'action-shove-braced' : 'action-shove-attempt',
  group: 'actions',
  hidden: armed,
  label: 'Shove attempt',
  description: 'Present the shove attempt. Resolve the contest or save and any push manually.',
  animation: combatClip(
    armed ? 'combatShoveBraced' : 'combatShoveAttempt',
    UAL1_COMBAT_EVENTS,
    'Shove_Attempt'
  ),
  ...(armed ? { holdArms: ['Left', 'Right'] } : {}),
  playback: { ...VISUAL_PLAYBACK, fadeIn: 0.2, fadeOut: 0.25, prepareDuration: 0.2 },
  revertTo: 'idle',
}));

const UNARMED_STEP_END = 13 / 30;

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
      stepApproach: {
        ...combatClip('unarmedStepSource', UAL1_BLADE_CYCLES, 'Sword_Attack'),
        end: UNARMED_STEP_END,
        keepStrikeStance: limb === 'kick',
      },
    },
    strike: {
      limb: limb === 'left' ? 'left-hand' : limb === 'right' ? 'right-hand' : 'right-foot',
      impactTime: UNARMED_STEP_END + (limb === 'kick' ? 16 : limb === 'left' ? 6 : 12) / 30,
      alignmentStart: 0,
      alignmentEnd: UNARMED_STEP_END,
      defence: COMBAT_EVASION.id,
      evasion: limb === 'kick' ? 'low' : 'upper',
    },
    holdArms: limb === 'kick' ? ['Left', 'Right'] : [limb === 'left' ? 'Right' : 'Left'],
    playback: { ...VISUAL_PLAYBACK, fadeIn: 0.2, fadeOut: 0.2, prepareDuration: 0.2 },
    revertTo: 'idle',
  })),
  {
    id: 'combat-unarmed-hook',
    group: 'actions',
    hidden: true,
    label: 'Unarmed hook',
    description: 'A committed empty-handed hook with its authored recovery.',
    animation: {
      ...combatClip('combatUnarmedHook', UAL2_CLOSE_STRIKES, 'Melee_Hook_WithRecovery'),
      stepApproach: {
        ...combatClip('unarmedStepSource', UAL1_BLADE_CYCLES, 'Sword_Attack'),
        end: UNARMED_STEP_END,
      },
    },
    strike: {
      limb: 'right-hand',
      impactTime: 20 / 30,
      alignmentStart: 0,
      alignmentEnd: UNARMED_STEP_END,
      defence: COMBAT_EVASION.id,
      evasion: 'upper',
    },
    holdArms: ['Left'],
    playback: { ...VISUAL_PLAYBACK, fadeIn: 0.2, fadeOut: 0.2, prepareDuration: 0.2 },
    revertTo: 'idle',
  },
  {
    id: 'emote-defeated',
    group: 'emotes',
    label: 'Defeated',
    description: 'Take a defeated pose without changing health or conditions.',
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
  ...PROJECTILE_ACTIONS,
  {
    id: 'combat-cast-touch',
    group: 'actions',
    hidden: true,
    label: 'Touch spell',
    description: 'Present a committed touch spell at the caster hand.',
    animation: combatClip('combatCastTouch', UAL1_SPELLCASTS, 'Cast_Simple'),
    strike: {
      limb: 'right-hand',
      // Preserve the saved receipt; the source cast extends the other hand.
      presentationLimb: 'left-hand',
      impactTime: 0.86,
      alignmentStart: 0.32,
      recoveryStart: 1.02,
      plantedSteps: 3,
      defence: COMBAT_EVASION.id,
      evasion: 'upper',
    },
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
  ...LIGHT_SWORD_ACTIONS,
  ...HEAVY_BLADE_ACTIONS,
  ...EXTRA_COMBAT_PREVIEWS,
  ...SOURCE_PRACTICE_ACTIONS,
  ...SHOVE_ACTIONS,
  ...SOURCE_EMOTES,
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

export const HUMANOID_MOTION_FILE = 'assets/animated-sprites/humanoid-motion.bin';
export const HUMANOID_MOTION_PATHS = new Set(
  Object.values(HUMANOID_ANIMATIONS)
    .filter(({ lazy, format = 'FBX', rig }) => !lazy && format === 'FBX' && !rig)
    .map(({ path }) => path)
);

const manualActions = new Map(
  [...MANUAL_ACTIONS, ...NATIVE_CREATURE_ACTIONS].map((action) => [action.id, action])
);

export const RADIAL_EMOTES = Object.freeze([
  ...['action-wave', 'emote-rumba', 'emote-fancy-pose', 'emote-dynamic-pose', 'emote-defeated'].map(
    (id) => manualActions.get(id)
  ),
  ...SOURCE_EMOTES,
]);

export function getManualAction(commandId) {
  return manualActions.get(commandId === 'emote-jump' ? 'emote-rumba' : commandId) || null;
}

export function matchesStrikePlacement(strike, { limb, weapon, projectile }) {
  return (
    !!strike &&
    limb === strike.limb &&
    projectile === strike.projectile &&
    (!strike.weapons || strike.weapons.includes(weapon))
  );
}
