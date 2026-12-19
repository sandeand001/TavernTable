import { WEAPON_VISUALS } from './WeaponVisualCatalog.js';

export const THROWN_PROJECTILES = Object.freeze({
  dagger: WEAPON_VISUALS.dagger,
  handaxe: { ...WEAPON_VISUALS.handaxe, tumble: true },
  'light-hammer': { length: 0.34, tumble: true },
  dart: { length: 0.23 },
  javelin: { length: 0.88 },
  spear: { length: 1.02 },
  trident: { length: 1.02 },
});

export const SPELL_PROJECTILE_COLORS = Object.freeze({
  acid: 0x9de849,
  bludgeoning: 0xc3aa8c,
  cold: 0x85e2ff,
  fire: 0xff7034,
  force: 0xb99aff,
  lightning: 0x72adff,
  necrotic: 0xb088d7,
  piercing: 0xc1d4df,
  poison: 0x55cb72,
  psychic: 0xf185eb,
  radiant: 0xffdc73,
  slashing: 0xe7e7ea,
  thunder: 0x9ba5ec,
});

export const DAMAGE_TYPES = Object.freeze(Object.keys(SPELL_PROJECTILE_COLORS));

export function isThrownProjectileStyle(style) {
  return typeof style === 'string' && Object.hasOwn(THROWN_PROJECTILES, style);
}

export function isSpellProjectileDamage(type) {
  return typeof type === 'string' && Object.hasOwn(SPELL_PROJECTILE_COLORS, type);
}

export function thrownProjectileForEntry(entry) {
  const proficiency = entry?.weapon?.proficiency;
  if (!entry?.weapon?.properties.includes('thrown') || typeof proficiency !== 'string') return null;
  const style = proficiency.replace(/^weapon:/, '').replace(/s$/, '');
  return isThrownProjectileStyle(style) ? style : null;
}

export function spellDamageTypes(entry) {
  const parts = (entry?.damage ?? []).map(({ damage_type: damage }) =>
    (damage?.index ?? damage?.name ?? '').toLowerCase()
  );
  return parts.every(isSpellProjectileDamage) ? [...new Set(parts)] : [];
}

export function spellProjectileDamage(entry) {
  const types = spellDamageTypes(entry);
  return types.length === 1 ? types[0] : null;
}
