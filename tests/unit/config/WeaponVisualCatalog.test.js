import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { combatStanceForCharacter } from '../../../src/config/WeaponVisualCatalog.js';
import snapshot from '../../../assets/data/srd2014.json';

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
  const sword = library.add(id, 'item:longsword', { equip: true });
  expect(stance()).toBe('melee');
  library.add(id, 'item:shield', { equip: true });
  expect(stance()).toBe('shield');
  const greatsword = library.add(id, 'item:greatsword', { equip: true });
  library.edit(id, { visualWeaponId: greatsword });
  expect(stance()).toBe('heavy');
  const bow = library.add(id, 'item:longbow', { equip: true });
  library.edit(id, { visualWeaponId: bow });
  expect(stance()).toBe('ranged');
  library.edit(id, { visualWeaponId: sword, conditions: ['unconscious'] });
  expect(stance()).toBeNull();
});
