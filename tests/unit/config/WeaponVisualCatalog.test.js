import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import {
  combatStanceForCharacter,
  weaponAppearanceForEntry,
  weaponCarrySlot,
} from '../../../src/config/WeaponVisualCatalog.js';
import snapshot from '../../../assets/data/srd2014.json';
import legacy from '../../../assets/data/resources/srd-2014-5.1-seed.3.json';
import revised from '../../../assets/data/resources/srd-2024-5.2.1-seed.3.json';

test.each([legacy, revised])(
  '$ruleset Compendium weapon variants use the base carry slot and recognizable appearance',
  (pack) => {
    const weapons = pack.entries.filter((entry) => entry.kind === 'item' && entry.weapon);
    for (const entry of weapons) {
      expect(weaponCarrySlot(entry)).not.toBeNull();
      expect(weaponAppearanceForEntry(entry)).not.toBeNull();
      const base = weapons.find(
        (other) =>
          !other.name.includes('+') && other.weapon.proficiency === entry.weapon.proficiency
      );
      expect(weaponAppearanceForEntry(entry)).toBe(weaponAppearanceForEntry(base));
    }
    const visual = (name) => weaponAppearanceForEntry(weapons.find((entry) => entry.name === name));
    expect([visual('Longsword'), visual('Shortsword'), visual('Spear'), visual('Sling')]).toEqual([
      'longsword',
      'shortsword',
      'spear',
      'sling',
    ]);
  }
);

test('combat guards follow selected equipment before class and reject incapable poses', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Stance profiles');
  const stance = () => combatStanceForCharacter(library.get(id), library);
  expect(stance()).toBe('unarmed');
  library.edit(id, { classId: 'wizard' });
  expect(stance()).toBe('magic');
  library.add(id, 'item:longsword', { equip: true });
  expect(stance()).toBe('melee');
  library.add(id, 'item:shield', { equip: true });
  expect(stance()).toBe('shield');
  const greatsword = library.add(id, 'item:greatsword', { equip: true });
  library.edit(id, { visualWeaponId: greatsword });
  expect(stance()).toBe('heavy');
  const bow = library.add(id, 'item:longbow', { equip: true });
  library.edit(id, { visualWeaponId: bow });
  expect(stance()).toBe('ranged');
  library.edit(id, { conditions: ['unconscious'] });
  expect(stance()).toBeNull();
});
