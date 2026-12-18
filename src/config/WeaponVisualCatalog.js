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

export function isMeleeWeaponVisual(value) {
  return (
    value === 'pick' ||
    ONE_HANDED_BLADE_VISUALS.includes(value) ||
    HEAVY_BLADE_VISUALS.includes(value)
  );
}

export function weaponVisualForEntry(entry) {
  const proficiency = entry?.weapon?.proficiency;
  if (['daggers', 'weapon:dagger'].includes(proficiency)) return 'dagger';
  if (['greatswords', 'weapon:greatsword'].includes(proficiency)) return 'greatsword';
  if (
    [
      'longswords',
      'shortswords',
      'scimitars',
      'rapiers',
      'weapon:longsword',
      'weapon:shortsword',
      'weapon:scimitar',
      'weapon:rapier',
    ].includes(proficiency)
  )
    return 'sword';
  if (['handaxes', 'weapon:handaxe'].includes(proficiency)) return 'handaxe';
  if (['battleaxes', 'weapon:battleaxe'].includes(proficiency)) return 'axe';
  if (['greataxes', 'weapon:greataxe'].includes(proficiency)) return 'greataxe';
  if (['war-picks', 'weapon:war-pick'].includes(proficiency)) return 'pick';
  if (['shortbows', 'longbows', 'weapon:shortbow', 'weapon:longbow'].includes(proficiency))
    return 'bow';
  return null;
}

export function equippedWeaponItem(character, catalog) {
  if (!character || !catalog) return null;
  const weapons = character.equipment.filter(
    (item) => item.equipped && catalog.get(item.entryId)?.weapon
  );
  return weapons.find((item) => item.id === character.visualWeaponId) ?? weapons[0] ?? null;
}

export function equippedWeaponEntry(character, catalog) {
  const selected = equippedWeaponItem(character, catalog);
  return selected ? catalog.get(selected.entryId) : null;
}

export function equippedWeaponVisual(character, catalog) {
  return weaponVisualForEntry(equippedWeaponEntry(character, catalog));
}

export function stowedWeaponMount(style) {
  if (style === 'dagger') return 'hip';
  return ONE_HANDED_BLADE_VISUALS.includes(style) || HEAVY_BLADE_VISUALS.includes(style)
    ? 'back'
    : null;
}

export function unarmedStrikeLimb(character, catalog) {
  return character.equipment.some((item) => item.equipped && catalog.get(item.entryId)?.weapon)
    ? 'kick'
    : 'right';
}

export function combatStanceForCharacter(character, library, { weaponDrawn = true } = {}) {
  if (!character) return 'unarmed';
  if (
    character.hp.current === 0 ||
    character.conditions.some((condition) =>
      ['prone', 'unconscious', 'petrified', 'paralyzed'].includes(condition)
    )
  )
    return null;
  const weapon = weaponDrawn ? equippedWeaponEntry(character, library.catalog)?.weapon : null;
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
  return typeof value === 'string' && Object.hasOwn(WEAPON_VISUALS, value);
}
