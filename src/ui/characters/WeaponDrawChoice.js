import {
  equippedWeaponItems,
  weaponAppearanceForEntry,
  weaponCarrySlot,
} from '../../config/WeaponVisualCatalog.js';
import { showConfirmation } from '../components/ConfirmationDialog.js';
import { escapeHtml } from './escapeHtml.js';

export function weaponChoiceLabel(entry) {
  const slot = weaponCarrySlot(entry);
  return `${entry.name}${slot ? ` (${slot})` : ''}${weaponAppearanceForEntry(entry) ? '' : ' — no matching Hearthfold model'}`;
}

export function openWeaponDrawChoice(ownerDocument, character, catalog, items) {
  const preferred = items.find((item) => item.id === character.visualWeaponId) ?? items[0];
  const options = items.map((item) => {
    const entry = catalog.get(item.entryId);
    const label = `${weaponChoiceLabel(entry)}${item.id === preferred.id ? ' — default' : ''}`;
    return `<option value="${escapeHtml(item.id)}" ${weaponAppearanceForEntry(entry) ? '' : 'disabled'}>${escapeHtml(label)}</option>`;
  });
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review">
      <header><h2 id="weapon-draw-title">Choose a weapon to draw</h2>
        <p id="weapon-draw-description">Equipment default: ${escapeHtml(catalog.get(preferred.entryId).name)}
          (${character.visualWeaponId ? 'saved preference' : 'Automatic: first equipped in inventory order'}).
          Drawing a different weapon does not change this default.</p></header>
      <form><label class="sheet-field">Equipped weapon<select>${options.join('')}</select></label>
        <footer><button type="button" data-cancel>Cancel</button>
          <button type="submit" class="primary-button">Draw weapon</button></footer></form>
    </section>`,
    null,
    {
      attribute: 'data-weapon-draw-choice',
      titleId: 'weapon-draw-title',
      descriptionId: 'weapon-draw-description',
      ownerDocument,
    }
  );
  const select = root.querySelector('select');
  const firstDrawable = [...select.options].find((option) => !option.disabled);
  select.value = weaponAppearanceForEntry(catalog.get(preferred.entryId))
    ? preferred.id
    : (firstDrawable?.value ?? '');
  root.querySelector('[type="submit"]').disabled = !firstDrawable;
  root.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const option = select.selectedOptions[0];
    if (option && !option.disabled) finish(option.value);
  });
  select.focus();
  return {
    pending,
    close: () => finish(null),
    matches(next) {
      if (next.id !== character.id || next.visualWeaponId !== character.visualWeaponId)
        return false;
      const current = equippedWeaponItems(next, catalog);
      return (
        current.length === items.length &&
        current.every(
          (item, index) => item.id === items[index].id && item.entryId === items[index].entryId
        )
      );
    },
  };
}
