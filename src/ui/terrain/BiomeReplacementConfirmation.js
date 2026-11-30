import { showConfirmation as openConfirmation } from '../components/ConfirmationDialog.js';

export const BIOME_REPLACEMENT_WARNING_KEY = 'taverntable.biome.skipReplacementWarning';

export function replacementWarningEnabled() {
  try {
    return window.localStorage.getItem(BIOME_REPLACEMENT_WARNING_KEY) !== 'true';
  } catch (error) {
    throw new Error('Could not read the map replacement warning preference', { cause: error });
  }
}

export function setReplacementWarningEnabled(enabled) {
  if (typeof enabled !== 'boolean')
    throw new TypeError('The map replacement warning setting must be on or off');
  try {
    if (enabled) window.localStorage.removeItem(BIOME_REPLACEMENT_WARNING_KEY);
    else window.localStorage.setItem(BIOME_REPLACEMENT_WARNING_KEY, 'true');
  } catch (error) {
    throw new Error('Could not save the map replacement warning preference', { cause: error });
  }
}

function showConfirmation(markup, cancelValue) {
  return openConfirmation(markup, cancelValue, {
    attribute: 'data-biome-replacement-confirmation',
    titleId: 'biome-replacement-title',
    descriptionId: 'biome-replacement-description',
  });
}

export function confirmBiomeReplacement() {
  if (!replacementWarningEnabled()) return Promise.resolve(true);
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review biome-replacement-warning">
      <header>
        <h2 id="biome-replacement-title">Replace this map?</h2>
        <p id="biome-replacement-description">Replace this map's terrain, structures, placed scenery and creature tokens?
          Character sheets and other maps will be kept. This cannot be undone.
          Linked areas and connections must remain valid.</p>
      </header>
      <form>
        <label class="biome-generation-checkbox">
          <input type="checkbox" name="skipWarning">
          <span>Don't show me this again</span>
        </label>
        <p role="alert" hidden></p>
        <footer>
          <button type="button" data-cancel>Cancel</button>
          <button type="submit" class="primary-button">Replace map</button>
        </footer>
      </form>
    </section>`,
    false
  );
  root.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (root.querySelector('[name="skipWarning"]').checked) {
      try {
        setReplacementWarningEnabled(false);
      } catch (error) {
        const status = root.querySelector('[role="alert"]');
        status.hidden = false;
        status.textContent = `${error.message}. Uncheck the box to continue without saving it.`;
        return;
      }
    }
    finish(true);
  });
  return pending;
}

export function chooseInteriorGeneration({ entireInterior, defaultName } = {}) {
  if (
    typeof entireInterior !== 'boolean' ||
    typeof defaultName !== 'string' ||
    !defaultName.trim() ||
    defaultName.length > 100
  )
    throw new Error('Choose a valid interior generation destination');
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review biome-replacement-warning">
      <header>
        <h2 id="biome-replacement-title">${entireInterior ? 'Replace this entire interior?' : 'Replace this map?'}</h2>
        <p id="biome-replacement-description">${
          entireInterior
            ? 'Replacing the entire interior removes every room, floor, placed creature, scenery and edit, as well as its connections and portals. Outside maps, other maps and character sheets are kept. Untracked external connections, shared maps and active area effects must be resolved first.'
            : 'Replacing this map removes its terrain, structures, scenery and creature tokens. Character sheets and other maps are kept. Linked areas and connections must remain valid.'
        } This cannot be undone. Add a separate location to preserve the existing area.</p>
      </header>
      <form>
        <label>New location name <input name="locationName" maxlength="100"></label>
        <p role="alert" hidden></p>
        <footer>
          <button type="button" data-cancel>Cancel</button>
          <button type="button" data-replace>${entireInterior ? 'Replace entire interior' : 'Replace map'}</button>
          <button type="submit" class="primary-button">Add separate location</button>
        </footer>
      </form>
    </section>`,
    null
  );
  const name = root.querySelector('[name="locationName"]');
  name.value = defaultName;
  root
    .querySelector('[data-replace]')
    .addEventListener('click', () =>
      finish({ action: 'replace', replaceInterior: entireInterior })
    );
  root.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!name.value.trim() || name.value.trim().length > 100) {
      const status = root.querySelector('[role="alert"]');
      status.hidden = false;
      status.textContent = 'Choose a location name of at most 100 characters.';
      name.focus();
      return;
    }
    finish({ action: 'add', locationName: name.value.trim() });
  });
  return pending;
}
