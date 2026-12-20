import { HEARTHFOLD_CHARACTERS } from './HearthfoldCharacters.js';
import { QUATERNIUS_CHARACTER_PACK } from './CharacterAppearancePacks.js';

export const DEFAULT_CHARACTER_ID = 'mannequin';
export const CHARACTER_CATEGORIES = ['Heroes', 'Townsfolk', 'Enemies', 'Bosses', 'Creatures'];

export const HUMANOID_CHARACTER_DEFINITIONS = [
  {
    id: 'mannequin',
    label: 'Mannequin',
    category: 'Heroes',
    icon: '\uD83E\uDDDD\u200D\u2640\uFE0F',
    color: 0xcb99ff,
    scale: 0.06,
    aliases: ['defeated-doll', 'female-humanoid'],
    model: {
      path: 'assets/animated-sprites/Standing Idle.fbx',
      normalization: 'footprint',
      retargetAnimations: false,
    },
  },
  {
    id: 'knight',
    label: 'Knight',
    category: 'Heroes',
    icon: '\uD83D\uDEE1\uFE0F',
    color: 0xb7b2c8,
    scale: 0.06,
    aliases: [],
    mixamoName: 'Knight D Pelegrini',
    model: {
      path: 'assets/animated-sprites/Knight T-Pose.fbx',
      normalization: 'height',
      retargetAnimations: true,
    },
  },
  {
    id: 'mutant',
    label: 'Mutant',
    category: 'Enemies',
    icon: '\uD83D\uDC79',
    color: 0x708d4b,
    scale: 0.06,
    aliases: [],
    mixamoName: 'Mutant',
    model: {
      path: 'assets/animated-sprites/Mutant T-Pose.fbx',
      normalization: 'height',
      retargetAnimations: true,
    },
  },
  {
    id: 'female-archer',
    label: 'Female Archer',
    category: 'Heroes',
    icon: '\uD83C\uDFF9',
    color: 0x8eb66a,
    scale: 0.06,
    aliases: [],
    mixamoName: 'Erika Archer',
    model: {
      path: 'assets/animated-sprites/Erika Archer.fbx',
      normalization: 'height',
      retargetAnimations: true,
    },
  },
  {
    id: 'armored-knight',
    label: 'Armored Knight',
    category: 'Heroes',
    icon: '\uD83D\uDEE1\uFE0F',
    color: 0x8797b4,
    scale: 0.06,
    aliases: [],
    mixamoName: 'Paladin J Nordstrom',
    model: {
      path: 'assets/animated-sprites/Paladin J Nordstrom.fbx',
      normalization: 'height',
      retargetAnimations: true,
    },
  },
  {
    // Retain the legacy appearance ID so saved boards keep the same model.
    id: 'monk',
    label: 'Zombie',
    category: 'Enemies',
    icon: '\uD83E\uDDDF',
    color: 0xb88b67,
    scale: 0.06,
    aliases: ['zombie'],
    mixamoName: 'Yaku J Ignite',
    model: {
      path: 'assets/animated-sprites/Yaku J Ignite.fbx',
      normalization: 'height',
      retargetAnimations: true,
    },
  },
  ...[
    {
      id: 'quaternius-elf-female',
      label: 'Elf (female)',
      color: 0x9ccbab,
      path: 'assets/protected/quaternius-elf-female.ttasset',
    },
    {
      id: 'quaternius-elf-male',
      label: 'Elf (male)',
      color: 0x89b3ac,
      path: 'assets/protected/quaternius-elf-male.ttasset',
    },
    {
      id: 'quaternius-orc-female',
      label: 'Orc (female)',
      color: 0x76a86a,
      path: 'assets/protected/quaternius-orc-female.ttasset',
    },
    {
      id: 'quaternius-orc-male',
      label: 'Orc (male)',
      color: 0x6a9659,
      path: 'assets/protected/quaternius-orc-male.ttasset',
    },
    {
      id: 'quaternius-imp',
      label: 'Imp',
      category: 'Enemies',
      color: 0xbb7067,
      path: 'assets/protected/quaternius-imp.ttasset',
    },
    {
      id: 'quaternius-puglin',
      label: 'Puglin',
      category: 'Creatures',
      color: 0xb18a73,
      path: 'assets/protected/quaternius-puglin.ttasset',
    },
  ].map(({ id, label, color, path, category = 'Heroes' }) => ({
    id,
    label,
    category,
    icon: '\uD83E\uDDD9',
    color,
    scale: 0.06,
    aliases: [],
    model: {
      path,
      format: 'GLB',
      protectedKeyId: QUATERNIUS_CHARACTER_PACK,
      rig: 'quaternius',
      motionRootName: 'mixamorigHips',
      normalization: 'height',
      retargetAnimations: true,
    },
  })),
];

export const CHARACTER_DEFINITIONS = [...HUMANOID_CHARACTER_DEFINITIONS, ...HEARTHFOLD_CHARACTERS];

const characters = new Map(CHARACTER_DEFINITIONS.map((entry) => [entry.id, entry]));
const aliases = new Map(
  CHARACTER_DEFINITIONS.flatMap((entry) => entry.aliases.map((alias) => [alias, entry.id]))
);

export function normalizeCreatureType(type) {
  if (typeof type !== 'string') return '';
  const normalized = type.trim().toLowerCase();
  return aliases.get(normalized) || normalized;
}

export function getCharacterDefinition(type) {
  return characters.get(normalizeCreatureType(type)) || null;
}

export function supportsVisualAction(type, action) {
  const definition = getCharacterDefinition(type);
  return definition?.model.rig === 'native-creature'
    ? action.nativeType === definition.id
    : !action.nativeType;
}

export function hasCharacterAppearanceProvider(type, modelAssetCache) {
  const definition = getCharacterDefinition(type);
  return (
    !!definition &&
    (!definition.model.protectedKeyId ||
      modelAssetCache?.hasCharacterModelPack?.(definition.model.protectedKeyId) === true)
  );
}
