import { escapeHtml } from './escapeHtml.js';
import { showConfirmation } from '../components/ConfirmationDialog.js';

function warningKey(campaignId, character) {
  const id = character.duplicateGroup?.id ?? character.id;
  if (typeof campaignId !== 'string' || !campaignId || typeof id !== 'string' || !id)
    throw new Error('Choose a saved campaign character before changing copy warnings');
  return `taverntable.character.skipDuplicateWarning.${encodeURIComponent(campaignId)}.${encodeURIComponent(id)}`;
}

export function duplicateWarningEnabled(campaignId, character) {
  try {
    const value = localStorage.getItem(warningKey(campaignId, character));
    if (value !== null && value !== 'true')
      throw new Error('Invalid saved copy warning preference');
    return value !== 'true';
  } catch (error) {
    throw new Error('Could not read the character copy warning preference', { cause: error });
  }
}

export function setDuplicateWarningEnabled(campaignId, character, enabled) {
  if (typeof enabled !== 'boolean') throw new Error('Copy warnings must be enabled or disabled');
  try {
    const key = warningKey(campaignId, character);
    if (enabled) localStorage.removeItem(key);
    else localStorage.setItem(key, 'true');
  } catch (error) {
    throw new Error('Could not save the character copy warning preference', { cause: error });
  }
}

export async function chooseDuplicateCharacterPlacement({ campaignId, character, copyName }) {
  if (character?.characterKind !== 'npc' || typeof copyName !== 'string' || !copyName)
    throw new Error('Choose an NPC before making a duplicate');
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review">
      <header><h2 id="character-copy-title">NPC already placed</h2>
      <p id="character-copy-description">${escapeHtml(character.name)} is already on a map.
        Place a copy or move the existing character?</p></header>
      <form>
        <footer><button type="button" data-cancel>Cancel</button>
          <button type="button" data-move-existing>Move existing</button>
          <button type="submit" class="primary-button">Place copy</button></footer>
      </form>
    </section>`,
    'cancel',
    {
      attribute: 'data-character-duplicate-confirmation',
      titleId: 'character-copy-title',
      descriptionId: 'character-copy-description',
    }
  );
  root.querySelector('[data-move-existing]').addEventListener('click', () => finish('move'));
  root.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    finish('copy');
  });
  const choice = await pending;
  if (choice !== 'copy') return choice;
  return confirmCopyWarning({ campaignId, character, copyName });
}

function confirmCopyWarning({ campaignId, character, copyName }) {
  if (!duplicateWarningEnabled(campaignId, character)) return Promise.resolve('copy');
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review">
      <header><h2 id="character-copy-warning-title">Confirm NPC copy</h2>
      <p id="character-copy-warning-description">Create ${escapeHtml(copyName)} with an independent sheet?
        Current HP, resources and conditions will be copied.</p></header>
      <form>
        <label class="biome-generation-checkbox"><input type="checkbox" name="skipWarning">
          <span>Don't warn me again for this creature/character</span></label>
        <p role="alert" hidden></p>
        <footer><button type="button" data-cancel>Cancel</button>
          <button type="submit" class="primary-button">Confirm copy</button></footer>
      </form>
    </section>`,
    'cancel',
    {
      attribute: 'data-character-copy-warning',
      titleId: 'character-copy-warning-title',
      descriptionId: 'character-copy-warning-description',
    }
  );
  root.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (root.querySelector('[name="skipWarning"]').checked) {
      try {
        setDuplicateWarningEnabled(campaignId, character, false);
      } catch (error) {
        const status = root.querySelector('[role="alert"]');
        status.hidden = false;
        status.textContent = `${error.message}. Uncheck the box to continue.`;
        return;
      }
    }
    finish('copy');
  });
  return pending;
}
