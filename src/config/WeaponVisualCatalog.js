const SWORD = 'assets/animated-sprites/Weapon-Sword.glb';
const AXE = 'assets/animated-sprites/Weapon-Axe.glb';
const PICK = 'assets/animated-sprites/Weapon-Pickaxe.glb';

export const WEAPON_VISUALS = Object.freeze({
  dagger: { path: SWORD, length: 0.3, grip: -0.12, handleEnd: 0.06 },
  sword: { path: SWORD, length: 0.62, grip: -0.12, handleEnd: 0.06 },
  greatsword: { path: SWORD, length: 0.82, grip: -0.02, handleEnd: 0.06 },
  handaxe: { path: AXE, length: 0.35, grip: -0.26, handleEnd: 0.24, rotationY: Math.PI },
  axe: { path: AXE, length: 0.6, grip: -0.26, handleEnd: 0.24, rotationY: Math.PI },
  greataxe: { path: AXE, length: 0.78, grip: -0.26, handleEnd: 0.24, rotationY: Math.PI },
  pick: { path: PICK, length: 0.6, grip: -0.32, handleEnd: 0.44 },
  bow: { procedural: true },
});

export const ONE_HANDED_BLADE_VISUALS = Object.freeze(['sword', 'axe', 'handaxe', 'dagger']);
export const HEAVY_BLADE_VISUALS = Object.freeze(['greatsword', 'greataxe']);

// Appearance identifies the model; style identifies compatible combat animations.
const family = (asset, style, slot, length) =>
  Object.freeze({ asset: `hearthfold-weapon-${asset}`, style, slot, length });
const illustrated = (style, slot, length, options = {}) =>
  Object.freeze({ illustrated: true, style, slot, length, grip: 0, handleEnd: 0.075, ...options });
export const WEAPON_APPEARANCES = Object.freeze({
  dagger: family('dagger', 'dagger', 'hip', 0.3),
  shortsword: family('shortsword', 'sword', 'back', 0.48),
  longsword: family('longsword', 'sword', 'back', 0.62),
  greatsword: family('greatsword', 'greatsword', 'back', 0.82),
  scimitar: family('sabre', 'sword', 'back', 0.56),
  handaxe: family('handaxe', 'handaxe', 'hip', 0.35),
  battleaxe: family('handaxe', 'axe', 'back', 0.6),
  greataxe: family('greataxe', 'greataxe', 'back', 0.78),
  'war-pick': family('pick', 'pick', 'back', 0.6),
  spear: family('spear', 'spear', 'back', 1.12),
  javelin: family('spear', 'spear', 'back', 0.88),
  pike: family('spear', 'spear', 'back', 1.38),
  lance: family('spear', 'spear', 'back', 1.32),
  glaive: family('glaive', 'glaive', 'back', 1.18),
  halberd: family('halberd', 'halberd', 'back', 1.18),
  quarterstaff: family('staff', 'staff', 'back', 1.06),
  mace: family('mace', 'mace', 'hip', 0.43),
  flail: family('flail', 'flail', 'hip', 0.45),
  'light-hammer': family('warhammer', 'light-hammer', 'hip', 0.35),
  warhammer: family('warhammer', 'warhammer', 'back', 0.62),
  maul: family('warhammer', 'warhammer', 'back', 0.86),
  shortbow: family('bow', 'bow', 'back', 0.74),
  longbow: family('bow', 'bow', 'back', 0.92),
  'hand-crossbow': family('crossbow', 'hand-crossbow', 'hip', 0.38),
  'light-crossbow': family('crossbow', 'crossbow', 'back', 0.55),
  'heavy-crossbow': family('crossbow', 'crossbow', 'back', 0.72),
  blowgun: illustrated('blowgun', 'back', 0.72),
  club: illustrated('club', 'hip', 0.43),
  dart: illustrated('dart', 'hip', 0.23, { handleEnd: 0.03 }),
  greatclub: illustrated('greatclub', 'back', 0.85),
  morningstar: illustrated('morningstar', 'hip', 0.5),
  musket: illustrated('musket', 'back', 0.85, { stowRoll: Math.PI / 2 }),
  pistol: illustrated('pistol', 'hip', 0.32, { stowRoll: Math.PI / 2 }),
  rapier: illustrated('rapier', 'back', 0.67),
  sickle: illustrated('sickle', 'hip', 0.38),
  sling: illustrated('sling', 'hip', 0.32),
  trident: illustrated('trident', 'back', 1.12),
  whip: illustrated('whip', 'hip', 0.42),
});
const proficiencyAliases = Object.freeze({
  'crossbows-heavy': 'heavy-crossbow',
  'crossbows-light': 'light-crossbow',
});

function weaponFamily(entry) {
  const proficiency = entry?.weapon?.proficiency;
  if (typeof proficiency !== 'string') return null;
  if (proficiency.startsWith('weapon:')) return proficiency.slice(7);
  return Object.hasOwn(proficiencyAliases, proficiency)
    ? proficiencyAliases[proficiency]
    : proficiency.replace(/s$/, '');
}

export function weaponAppearanceForEntry(entry) {
  const key = weaponFamily(entry);
  return key && Object.hasOwn(WEAPON_APPEARANCES, key) ? key : null;
}

export function weaponCarrySlot(entry) {
  return WEAPON_APPEARANCES[weaponAppearanceForEntry(entry)]?.slot ?? null;
}

const styleMounts = new Map(
  Object.values(WEAPON_APPEARANCES).map(({ style, slot }) => [style, slot])
);

export function isMeleeWeaponVisual(value) {
  return (
    value === 'pick' ||
    ONE_HANDED_BLADE_VISUALS.includes(value) ||
    HEAVY_BLADE_VISUALS.includes(value)
  );
}

export function weaponVisualForEntry(entry) {
  return WEAPON_APPEARANCES[weaponAppearanceForEntry(entry)]?.style ?? null;
}

export function equippedWeaponItems(character, catalog) {
  if (!character || !catalog) return [];
  return character.equipment.filter((item) => item.equipped && catalog.get(item.entryId)?.weapon);
}

export function equippedWeaponItem(
  character,
  catalog,
  { itemId, appearance, drawableOnly = false } = {}
) {
  const equipped = equippedWeaponItems(character, catalog);
  const weapons = drawableOnly
    ? equipped.filter((item) => weaponAppearanceForEntry(catalog.get(item.entryId)))
    : equipped;
  return (
    (itemId && weapons.find((item) => item.id === itemId)) ||
    (appearance &&
      weapons.find((item) => weaponAppearanceForEntry(catalog.get(item.entryId)) === appearance)) ||
    weapons.find((item) => item.id === character.visualWeaponId) ||
    weapons[0] ||
    null
  );
}

export function equippedWeaponEntry(character, catalog, selection) {
  const selected = equippedWeaponItem(character, catalog, selection);
  return selected ? catalog.get(selected.entryId) : null;
}

export function equippedWeaponVisual(character, catalog) {
  return weaponVisualForEntry(equippedWeaponEntry(character, catalog));
}

export function stowedWeaponMount(style) {
  return styleMounts.get(style) ?? null;
}

export function unarmedStrikeLimb(character, catalog) {
  return character.equipment.some((item) => item.equipped && catalog.get(item.entryId)?.weapon)
    ? 'kick'
    : 'right';
}

export function combatStanceForCharacter(
  character,
  library,
  { weaponDrawn = true, weaponLoadout, itemId } = {}
) {
  if (!character) return 'unarmed';
  if (
    character.hp.current === 0 ||
    character.conditions.some((condition) =>
      ['prone', 'unconscious', 'petrified', 'paralyzed'].includes(condition)
    )
  )
    return null;
  const appearance = weaponLoadout?.find((row) => row.active)?.appearance;
  const weapon = weaponDrawn
    ? equippedWeaponEntry(character, library.catalog, { itemId, appearance })?.weapon
    : null;
  if (weapon?.range === 'ranged') return 'ranged';
  if (weapon?.properties.includes('two-handed')) return 'heavy';
  if (
    character.equipment.some(
      (item) => item.equipped && library.catalog.get(item.entryId)?.equipmentType === 'shield'
    )
  )
    return 'shield';
  if (weapon) return 'melee';
  return library.stats(character).castingAbility ? 'magic' : 'unarmed';
}

export function isWeaponVisual(value) {
  return styleMounts.has(value);
}
