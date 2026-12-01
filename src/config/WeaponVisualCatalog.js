const SWORD = 'assets/animated-sprites/Weapon-Sword.glb';
const AXE = 'assets/animated-sprites/Weapon-Axe.glb';
const PICK = 'assets/animated-sprites/Weapon-Pickaxe.glb';

export const WEAPON_VISUALS = Object.freeze({
  dagger: { path: SWORD, length: 0.3, grip: -0.12 },
  sword: { path: SWORD, length: 0.62, grip: -0.12 },
  greatsword: { path: SWORD, length: 0.82, grip: -0.12 },
  handaxe: { path: AXE, length: 0.35, grip: -0.26, rotationY: Math.PI },
  axe: { path: AXE, length: 0.6, grip: -0.26, rotationY: Math.PI },
  greataxe: { path: AXE, length: 0.78, grip: -0.26, rotationY: Math.PI },
  pick: { path: PICK, length: 0.6, grip: -0.32 },
});

export function weaponVisualForEntry(entry) {
  const proficiency = entry?.weapon?.proficiency;
  if (proficiency === 'daggers') return 'dagger';
  if (proficiency === 'greatswords') return 'greatsword';
  if (['longswords', 'shortswords', 'scimitars', 'rapiers'].includes(proficiency)) return 'sword';
  if (proficiency === 'handaxes') return 'handaxe';
  if (proficiency === 'battleaxes') return 'axe';
  if (proficiency === 'greataxes') return 'greataxe';
  if (proficiency === 'war-picks') return 'pick';
  return null;
}

export function equippedWeaponVisual(character, catalog) {
  if (!character || !catalog) return null;
  const weapons = character.equipment.filter(
    (item) => item.equipped && catalog.get(item.entryId)?.weapon
  );
  const selected = weapons.find((item) => item.id === character.visualWeaponId) || weapons[0];
  return selected ? weaponVisualForEntry(catalog.get(selected.entryId)) : null;
}

export function isWeaponVisual(value) {
  return typeof value === 'string' && Object.hasOwn(WEAPON_VISUALS, value);
}
