import {
  getBiomeGenerationReviewDefaults,
  getBiomeGenerationFamily,
  isBiomeGenerationFieldAvailable,
  normalizeBiomeGenerationChoices,
} from '../../config/biome/BiomeGenerationFamilies.js';
import { escapeHtml } from '../characters/escapeHtml.js';
import { GRID_CONFIG } from '../../config/GameConstants.js';
import {
  CAVERN_BIOME_KEYS,
  DUNGEON_ROOM_COUNT,
  PLANNED_INTERIOR_BIOMES,
  dungeonRoomCapacity,
} from '../../config/biome/BiomeConstants.js';

let activeReview = null;

const optionValue = (option) => option.value ?? option.key;

export function openBiomeGenerationReview({
  biomeKey,
  biomeName,
  generationRecipe = null,
  gridSize = { cols: GRID_CONFIG.DEFAULT_COLS, rows: GRID_CONFIG.DEFAULT_ROWS },
  cavernDefaults = { totalChambers: 1, outsideSides: [], outsideMode: 'separate' },
  structuresEnabled = true,
  protectedAssetsAvailable = false,
  protectedAssetsUnavailableReason = null,
  interiorPlanningAvailable = false,
  addLocationAvailable = false,
}) {
  const family = getBiomeGenerationFamily(biomeKey);
  if (!family) throw new Error('Choose a supported biome family before generating');
  if (
    typeof protectedAssetsAvailable !== 'boolean' ||
    typeof interiorPlanningAvailable !== 'boolean' ||
    typeof addLocationAvailable !== 'boolean' ||
    !gridSize ||
    !Number.isInteger(gridSize.cols) ||
    !Number.isInteger(gridSize.rows) ||
    gridSize.cols < GRID_CONFIG.MIN_COLS ||
    gridSize.cols > GRID_CONFIG.MAX_COLS ||
    gridSize.rows < GRID_CONFIG.MIN_ROWS ||
    gridSize.rows > GRID_CONFIG.MAX_ROWS
  )
    throw new Error('The active map has an invalid grid size');
  activeReview?.cancel();

  const previousFocus = document.activeElement;
  const defaults = getBiomeGenerationReviewDefaults(biomeKey, generationRecipe);
  const fields = family.fields.filter((field) => field.id !== 'footprint');
  const root = document.createElement('div');
  root.className = 'biome-generation-review-backdrop';
  root.dataset.biomeGenerationReview = '';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'biome-generation-review-title');
  root.innerHTML = `
    <section class="biome-generation-review">
      <header>
        <p class="campaign-eyebrow">Generation review</p>
        <h2 id="biome-generation-review-title">${escapeHtml(family.label)}</h2>
        <p>Review and adjust the map before generation. The selected variant becomes the biome saved with this map.</p>
      </header>
      <form>
        <div class="biome-generation-fields">
          <label class="biome-generation-field" data-field="generationDestination" hidden>
            <span>Generate into</span>
            <select name="generationDestination" disabled>
              <option value="replace">Replace current map</option>
              <option value="add">Add separate location</option>
            </select>
            <small>Adding keeps the current map, its creatures and its connections.</small>
          </label>
          <label class="biome-generation-field" data-field="locationName" hidden>
            <span>New location name</span>
            <input name="locationName" maxlength="100" value="${escapeHtml(`${family.label} map`)}" disabled required>
          </label>
          <div class="biome-generation-field" data-floor-dimensions>
            <span data-size-heading>Grid size</span>
            <label class="biome-generation-checkbox" data-floor-size-toggle hidden>
              <input type="checkbox" name="customFloorSizes" disabled>
              <span>Customize each floor size</span>
            </label>
            <small data-floor-size-hint hidden>All floors share the same size unless customized.</small>
            <label data-shared-floor-size>
              <span>Grid width (squares)</span>
              <input type="number" name="gridCols" min="${GRID_CONFIG.MIN_COLS}" max="${GRID_CONFIG.MAX_COLS}" step="1" value="${gridSize.cols}" required>
            </label>
            <label data-shared-floor-size>
              <span>Grid height (squares)</span>
              <input type="number" name="gridRows" min="${GRID_CONFIG.MIN_ROWS}" max="${GRID_CONFIG.MAX_ROWS}" step="1" value="${gridSize.rows}" required>
            </label>
            <div data-custom-floor-sizes hidden></div>
          </div>
          ${fields
            .map((field) => {
              const fallback = defaults[field.id] ?? optionValue(field.options[0]);
              return `
                <label class="biome-generation-field" data-field="${field.id}">
                  <span>${escapeHtml(field.label)}</span>
                  <select name="${field.id}">
                    ${field.options
                      .map((option) => {
                        const value = optionValue(option);
                        return `<option value="${escapeHtml(value)}" ${
                          value === fallback ? 'selected' : ''
                        } ${
                          field.id === 'assetPack' &&
                          value === 'pure-poly' &&
                          !protectedAssetsAvailable
                            ? 'disabled'
                            : ''
                        }>${escapeHtml(option.label)}</option>`;
                      })
                      .join('')}
                  </select>
                  <small>${escapeHtml(
                    field.id === 'assetPack' && !protectedAssetsAvailable
                      ? protectedAssetsUnavailableReason
                        ? `Pure Poly scenery is unavailable: ${protectedAssetsUnavailableReason}. Choose built-in scenery or restore access.`
                        : 'Pure Poly scenery is unavailable until protected-asset access is configured.'
                      : field.description
                  )}</small>
                </label>`;
            })
            .join('')}
          <label class="biome-generation-field" data-field="interiorMode" hidden>
            <span>Room layout</span>
            <select name="interiorMode" disabled>
              <option value="classic">Classic biome generator</option>
              <option value="automatic">Generate connected rooms</option>
              <option value="manual">Build rooms manually</option>
            </select>
            <small>Interior preview replaces the active map and preserves other maps.</small>
          </label>
          <label class="biome-generation-field" data-field="interiorDensity" hidden>
            <span>Interior dressing density</span>
            <select name="interiorDensity" disabled>
              <option value="sparse">Sparse</option>
              <option value="balanced" selected>Moderate</option>
              <option value="dense">Dense</option>
            </select>
            <small>Controls generated torches in constructed rooms. Doorways and floor connections stay clear.</small>
          </label>
          <div class="biome-generation-field" data-interior-floors hidden>
            <label>
              <span>Number of floors</span>
              <input type="number" name="interiorFloorCount" min="1" max="128" step="1" value="1" disabled required>
            </label>
            <div data-interior-room-counts></div>
          </div>
          <label class="biome-generation-field" data-field="interiorConnector" hidden>
            <span>Automatic floor connector</span>
            <select name="interiorConnector" disabled>
              <option value="stairs">Stairs</option>
              <option value="spiral-stairs">Spiral stairs</option>
              <option value="ladder">Ladder</option>
              <option value="rope">Rope shaft</option>
              <option value="ramp">Ramp</option>
              <option value="trap-door">Trap door</option>
            </select>
            <small>Stairs and ramps require enough clear room on both floors.</small>
          </label>
          <div class="biome-generation-field" data-field="cavernNetwork" hidden>
            <label>
                <span>Total chambers</span>
                <input type="number" name="totalChambers" min="1" max="128" step="1" value="${cavernDefaults.totalChambers}" required>
            </label>
            <small>Includes this map. Additional chambers start as separate blank grids.</small>
            <fieldset>
                <legend>Entrances leading outside</legend>
                ${['north', 'east', 'south', 'west']
                  .map(
                    (side) => `
                      <label class="biome-generation-checkbox">
                        <input type="checkbox" name="outsideSide" value="${side}" ${
                          cavernDefaults.outsideSides.includes(side) ? 'checked' : ''
                        }>
                        <span>${side[0].toUpperCase() + side.slice(1)}</span>
                      </label>`
                  )
                  .join('')}
            </fieldset>
            <label>
                <span>Outside destinations</span>
                <select name="outsideMode">
                  <option value="separate" ${cavernDefaults.outsideMode === 'separate' ? 'selected' : ''}>Separate outside maps</option>
                  <option value="shared" ${cavernDefaults.outsideMode === 'shared' ? 'selected' : ''}>One shared outside map</option>
                </select>
            </label>
            <small>Unselected entrances remain available for other chambers or later connections.</small>
          </div>
        </div>
        <output class="biome-generation-summary" aria-live="polite"></output>
        <footer>
          <button type="button" data-cancel>Cancel</button>
          <button type="submit" class="primary-button">Generate ${escapeHtml(
            biomeName || family.label
          )}</button>
        </footer>
      </form>
    </section>`;
  document.body.appendChild(root);

  let resolveReview;
  const pending = new Promise((resolve) => {
    resolveReview = resolve;
  });
  const form = root.querySelector('form');
  const interiorMode = form.elements.namedItem('interiorMode');
  const floorCount = form.elements.namedItem('interiorFloorCount');
  const floorContainer = root.querySelector('[data-interior-floors]');
  const roomCounts = root.querySelector('[data-interior-room-counts]');
  const interiorConnector = form.elements.namedItem('interiorConnector');
  const sharedCols = form.elements.namedItem('gridCols');
  const sharedRows = form.elements.namedItem('gridRows');
  const customFloorSizes = form.elements.namedItem('customFloorSizes');
  const customSizes = root.querySelector('[data-custom-floor-sizes]');
  const generationDestination = form.elements.namedItem('generationDestination');
  const locationName = form.elements.namedItem('locationName');
  const floorValues = new Map();
  const floorSizes = new Map();
  let roomCountEdited = false;
  let reliefEdited = false;
  let assetPackEdited = false;
  let connectorEdited = false;
  const updateAvailableFields = () => {
    const variant = form.elements.namedItem('variant')?.value;
    const packSelect = form.elements.namedItem('assetPack');
    if (packSelect && !assetPackEdited) {
      const saved = generationRecipe?.version === 1 && generationRecipe.biomeKey === variant;
      packSelect.value = saved
        ? getBiomeGenerationReviewDefaults(variant, generationRecipe).assetPack
        : protectedAssetsAvailable
          ? 'pure-poly'
          : 'standard';
    }
    const assetPack = form.elements.namedItem('assetPack')?.value || 'standard';
    for (const field of fields) {
      const select = form.elements.namedItem(field.id);
      const available =
        (!field.variants || isBiomeGenerationFieldAvailable(field, variant, assetPack)) &&
        (field.id !== 'dungeonRoomCount' || structuresEnabled);
      select.disabled = !available;
      select.closest('[data-field]')?.toggleAttribute('hidden', !available);
    }
    packSelect?.setCustomValidity(
      !packSelect.disabled && packSelect.value === 'pure-poly' && !protectedAssetsAvailable
        ? 'Protected scenery is unavailable. Configure access or choose built-in scenery.'
        : ''
    );
    const roomCount = form.elements.namedItem('dungeonRoomCount');
    const planningAvailable =
      interiorPlanningAvailable &&
      PLANNED_INTERIOR_BIOMES.includes(variant) &&
      (structuresEnabled || CAVERN_BIOME_KEYS.includes(variant));
    interiorMode.disabled = !planningAvailable;
    interiorMode.closest('[data-field]').hidden = !planningAvailable;
    interiorMode.closest('[data-field]').querySelector('small').textContent =
      CAVERN_BIOME_KEYS.includes(variant)
        ? 'Interior preview replaces the active unlinked map with separate natural chambers; linked areas and active area effects are not supported. Open passages show visible terrain and creature markers; scenery appears on entry. New floor connectors have physical openings; stairs and ramps require clear space on both floors.'
        : 'Interior preview replaces the active unlinked map with separate rooms and simple torch dressing, not exterior structures; linked areas and active area effects are not supported. Open passages show visible terrain and creature markers; scenery appears on entry. New floor connectors have physical openings; stairs and ramps require clear space on both floors.';
    const planning = planningAvailable && interiorMode.value !== 'classic';
    const destinationAvailable = addLocationAvailable && !planning;
    generationDestination.disabled = !destinationAvailable;
    generationDestination.closest('[data-field]').hidden = !destinationAvailable;
    const adding = destinationAvailable && generationDestination.value === 'add';
    locationName.disabled = !adding;
    locationName.closest('[data-field]').hidden = !adding;
    locationName.setCustomValidity(
      adding && !locationName.value.trim() ? 'Choose a location name.' : ''
    );
    root.querySelector('[data-size-heading]').textContent = planning ? 'Floor size' : 'Grid size';
    customFloorSizes.disabled = !planning;
    customFloorSizes.closest('[data-floor-size-toggle]').hidden = !planning;
    root.querySelector('[data-floor-size-hint]').hidden = !planning;
    const custom = planning && customFloorSizes.checked;
    for (const label of root.querySelectorAll('[data-shared-floor-size]')) {
      label.hidden = custom;
      label.querySelector('input').disabled = custom;
    }
    const interiorDensity = form.elements.namedItem('interiorDensity');
    const constructedPlanning = planning && !CAVERN_BIOME_KEYS.includes(variant);
    interiorDensity.disabled = !constructedPlanning;
    interiorDensity.closest('[data-field]').hidden = !constructedPlanning;
    if (planning)
      for (const name of [
        'layout',
        'outskirts',
        'entrances',
        ...(!CAVERN_BIOME_KEYS.includes(variant) ? ['density', 'assetPack'] : []),
      ]) {
        const select = form.elements.namedItem(name);
        if (!select) continue;
        select.disabled = true;
        select.closest('[data-field]').hidden = true;
      }
    if (roomCount) {
      if (
        variant === 'dungeon' &&
        !roomCountEdited &&
        generationRecipe?.version === 1 &&
        generationRecipe.biomeKey === 'dungeon' &&
        generationRecipe.values?.dungeonRoomCount !== undefined
      ) {
        const saved = generationRecipe.values.dungeonRoomCount;
        if (
          !Number.isInteger(saved) ||
          saved < DUNGEON_ROOM_COUNT.min ||
          saved > DUNGEON_ROOM_COUNT.max
        )
          throw new Error('The saved Dungeon room count is invalid');
        roomCount.value = String(saved);
      }
      const cols = Number(form.elements.namedItem('gridCols').value);
      const rows = Number(form.elements.namedItem('gridRows').value);
      const maximum = dungeonRoomCapacity(cols, rows);
      const guidance = roomCount.closest('[data-field]').querySelector('small');
      const message =
        maximum === 0
          ? `Dungeon rooms need at least a ${DUNGEON_ROOM_COUNT.minimumGrid} x ${DUNGEON_ROOM_COUNT.minimumGrid} grid.`
          : `This grid fits up to ${maximum} rooms. Choose a larger grid or fewer rooms if needed.`;
      guidance.textContent = message;
      roomCount.setCustomValidity(
        variant === 'dungeon' &&
          structuresEnabled &&
          (maximum === 0 || Number(roomCount.value) > maximum)
          ? message
          : ''
      );
      if (planning) {
        roomCount.disabled = true;
        roomCount.closest('[data-field]').hidden = true;
      }
    }
    floorContainer.hidden = !planning;
    floorCount.disabled = !planning;
    for (const [index, input] of [...roomCounts.querySelectorAll('input')].entries())
      floorValues.set(index, input.value);
    for (const [index, section] of [...customSizes.children].entries())
      floorSizes.set(index, {
        cols: section.querySelector('[name="interiorFloorCols"]').value,
        rows: section.querySelector('[name="interiorFloorRows"]').value,
      });
    const floors = Number(floorCount.value);
    const automatic = planning && interiorMode.value === 'automatic';
    if (custom && Number.isInteger(floors) && floors >= 1 && floors <= 128) {
      while (customSizes.children.length < floors) {
        const index = customSizes.children.length;
        const section = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = `Floor ${index + 1}`;
        section.append(legend);
        for (const [dimension, name, shared] of [
          ['width', 'interiorFloorCols', sharedCols],
          ['height', 'interiorFloorRows', sharedRows],
        ]) {
          const label = document.createElement('label');
          const title = document.createElement('span');
          title.textContent = `Floor ${index + 1} ${dimension} (squares)`;
          const input = document.createElement('input');
          input.type = 'number';
          input.name = name;
          input.min = String(dimension === 'width' ? GRID_CONFIG.MIN_COLS : GRID_CONFIG.MIN_ROWS);
          input.max = String(dimension === 'width' ? GRID_CONFIG.MAX_COLS : GRID_CONFIG.MAX_ROWS);
          input.step = '1';
          input.required = true;
          input.value =
            floorSizes.get(index)?.[dimension === 'width' ? 'cols' : 'rows'] ?? shared.value;
          label.append(title, input);
          section.append(label);
        }
        customSizes.append(section);
      }
      while (customSizes.children.length > floors) customSizes.lastElementChild.remove();
    }
    customSizes.hidden = !custom;
    for (const input of customSizes.querySelectorAll('input')) input.disabled = !custom;
    if (automatic && Number.isInteger(floors) && floors >= 1 && floors <= 128) {
      while (roomCounts.children.length < floors) {
        const index = roomCounts.children.length;
        const label = document.createElement('label');
        const title = document.createElement('span');
        title.textContent = `Rooms on floor ${index + 1}`;
        const input = document.createElement('input');
        input.type = 'number';
        input.name = 'interiorRoomCount';
        input.min = String(DUNGEON_ROOM_COUNT.min);
        input.max = String(DUNGEON_ROOM_COUNT.max);
        input.step = '1';
        input.required = true;
        input.value = floorValues.get(index) || String(DUNGEON_ROOM_COUNT.default);
        label.append(title, input);
        roomCounts.append(label);
      }
      while (roomCounts.children.length > floors) roomCounts.lastElementChild.remove();
    } else if (!automatic) roomCounts.replaceChildren();
    const cols = Number(form.elements.namedItem('gridCols').value);
    const rows = Number(form.elements.namedItem('gridRows').value);
    const cavern = CAVERN_BIOME_KEYS.includes(variant);
    if (!connectorEdited) interiorConnector.value = cavern ? 'ramp' : 'stairs';
    interiorConnector.disabled = !automatic || !Number.isInteger(floors) || floors < 2;
    interiorConnector.closest('[data-field]').hidden = interiorConnector.disabled;
    for (const [index, input] of [...roomCounts.querySelectorAll('input')].entries()) {
      const section = customSizes.children[index];
      const floorCols = custom
        ? Number(section?.querySelector('[name="interiorFloorCols"]')?.value)
        : cols;
      const floorRows = custom
        ? Number(section?.querySelector('[name="interiorFloorRows"]')?.value)
        : rows;
      const maximum = cavern
        ? Math.min(128, floorCols * floorRows)
        : dungeonRoomCapacity(floorCols, floorRows);
      input.max = String(cavern ? 128 : DUNGEON_ROOM_COUNT.max);
      input.parentElement.querySelector('span').textContent =
        `${cavern ? 'Chambers' : 'Rooms'} on floor ${index + 1}`;
      input.disabled = !automatic;
      input.parentElement.classList.toggle('is-disabled', !automatic);
      input.setCustomValidity(
        automatic && (maximum === 0 || Number(input.value) > maximum)
          ? maximum
            ? `This grid fits up to ${maximum} rooms per floor.`
            : `Dungeon rooms need at least a ${DUNGEON_ROOM_COUNT.minimumGrid} x ${DUNGEON_ROOM_COUNT.minimumGrid} grid.`
          : ''
      );
    }
    const network = root.querySelector('[data-field="cavernNetwork"]');
    const available = CAVERN_BIOME_KEYS.includes(variant) && !planning;
    network.hidden = !available;
    for (const input of network.querySelectorAll('input,select')) input.disabled = !available;
  };
  const finish = (result) => {
    if (activeReview?.root !== root) return;
    activeReview = null;
    root.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
    resolveReview(result);
  };
  const selectedSummary = () => {
    const data = new FormData(form);
    const values = Object.fromEntries(data);
    const assetPack = form.elements.namedItem('assetPack')?.value || 'standard';
    const choices = fields
      .filter(
        (field) =>
          isBiomeGenerationFieldAvailable(field, values.variant, assetPack) &&
          !form.elements.namedItem(field.id)?.disabled
      )
      .map((field) => {
        const value = field.id === 'assetPack' ? assetPack : values[field.id];
        const option = field.options.find((entry) => optionValue(entry) === value);
        return `${field.label}: ${option?.label ?? value}`;
      })
      .join(' · ');
    const network =
      CAVERN_BIOME_KEYS.includes(values.variant) && values.totalChambers !== undefined
        ? ` · Chambers: ${values.totalChambers} · Outside: ${data.getAll('outsideSide').join(', ') || 'none'}`
        : '';
    const interior =
      values.interiorMode && values.interiorMode !== 'classic'
        ? ` · ${values.interiorMode === 'manual' ? 'Manual layout' : 'Connected rooms'} · Floors: ${values.interiorFloorCount}${values.interiorConnector ? ` · Connector: ${values.interiorConnector}` : ''}${values.interiorDensity ? ` · Interior dressing: ${values.interiorDensity}` : ''}`
        : '';
    const sizes =
      !customFloorSizes.disabled && customFloorSizes.checked
        ? [...customSizes.children]
            .map(
              (section) =>
                `${section.querySelector('[name="interiorFloorCols"]').value} × ${section.querySelector('[name="interiorFloorRows"]').value}`
            )
            .join(', ')
        : `${sharedCols.value} × ${sharedRows.value}`;
    const sizeLabel =
      interiorMode.disabled || interiorMode.value === 'classic' ? 'Grid' : 'Floor size';
    return `${sizeLabel}: ${sizes} · ${choices}${network}${interior}`;
  };
  const updateSummary = () => {
    updateAvailableFields();
    const variant = form.elements.namedItem('variant')?.value;
    const label = family.variants.find((entry) => entry.key === variant)?.label;
    const name = label || biomeName || family.label;
    form.querySelector('button[type="submit"]').textContent =
      interiorMode.disabled || interiorMode.value === 'classic'
        ? `Generate ${name}`
        : interiorMode.value === 'manual'
          ? `Plan ${name}`
          : `Generate connected ${name}`;
    root.querySelector('.biome-generation-summary').textContent = selectedSummary();
  };
  activeReview = { root, cancel: () => finish(null) };
  const networkDraft = () => ({
    totalChambers: form.elements.namedItem('totalChambers').value,
    outsideSides: [...root.querySelectorAll('[name="outsideSide"]:checked')].map(
      (input) => input.value
    ),
    outsideMode: form.elements.namedItem('outsideMode').value,
  });
  const networkDrafts = {
    replace: networkDraft(),
    add: { totalChambers: '1', outsideSides: [], outsideMode: 'separate' },
  };
  let destinationDraft = 'replace';
  const onChange = (event) => {
    if (event.target.name === 'generationDestination' && event.target.value !== destinationDraft) {
      networkDrafts[destinationDraft] = networkDraft();
      destinationDraft = event.target.value;
      const next = networkDrafts[destinationDraft];
      form.elements.namedItem('totalChambers').value = next.totalChambers;
      for (const input of root.querySelectorAll('[name="outsideSide"]'))
        input.checked = next.outsideSides.includes(input.value);
      form.elements.namedItem('outsideMode').value = next.outsideMode;
    }
    if (event.target.name === 'dungeonRoomCount') roomCountEdited = true;
    if (event.target.name === 'relief') reliefEdited = true;
    if (event.target.name === 'assetPack') assetPackEdited = true;
    if (event.target.name === 'interiorConnector') connectorEdited = true;
    updateSummary();
  };
  form.addEventListener('change', onChange);
  form.addEventListener('input', onChange);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.checkValidity()) return;
    const values = Object.fromEntries(new FormData(form));
    const options = normalizeBiomeGenerationChoices(family.key, values, generationRecipe);
    if (
      biomeKey === 'saltFlats' &&
      options.biomeKey === 'saltFlats' &&
      generationRecipe?.version === 1 &&
      generationRecipe.biomeKey === 'saltFlats' &&
      generationRecipe.values?.relief !== undefined &&
      !reliefEdited
    )
      options.relief = generationRecipe.values.relief;
    delete options.canvasScale;
    if (options.biomeKey === 'dungeon' && !structuresEnabled) delete options.dungeonRoomCount;
    if (
      PLANNED_INTERIOR_BIOMES.includes(options.biomeKey) &&
      interiorPlanningAvailable &&
      interiorMode.value !== 'classic'
    ) {
      const counts = [...roomCounts.querySelectorAll('input')];
      const custom = !customFloorSizes.disabled && customFloorSizes.checked;
      const sizes = Array.from({ length: Number(floorCount.value) }, (_, index) => {
        const section = customSizes.children[index];
        return {
          cols: Number(
            custom ? section.querySelector('[name="interiorFloorCols"]').value : sharedCols.value
          ),
          rows: Number(
            custom ? section.querySelector('[name="interiorFloorRows"]').value : sharedRows.value
          ),
        };
      });
      options.interiorPlanning = {
        mode: interiorMode.value,
        ...(interiorMode.value === 'automatic' && counts.length > 1
          ? { connectorKind: values.interiorConnector }
          : {}),
        floors: Array.from({ length: Number(floorCount.value) }, (_, index) => ({
          id: `floor-${index + 1}`,
          elevationFeet: index * 10,
          gridSize: sizes[index],
          ...(interiorMode.value === 'automatic' ? { roomCount: Number(counts[index].value) } : {}),
        })),
      };
      delete options.dungeonRoomCount;
      delete options.layoutFamily;
      delete options.outerWards;
      delete options.cavernExitCount;
      if (!CAVERN_BIOME_KEYS.includes(options.biomeKey)) {
        options.densityMultiplier = {
          sparse: 0.55,
          balanced: 1,
          dense: 1.65,
        }[values.interiorDensity];
        delete options.assetPack;
      }
    }
    if (CAVERN_BIOME_KEYS.includes(options.biomeKey) && !options.interiorPlanning) {
      const data = new FormData(form);
      options.cavernNetwork = {
        totalChambers: Number(values.totalChambers),
        outsideSides: data.getAll('outsideSide'),
        outsideMode: values.outsideMode,
      };
    }
    finish({
      ...options,
      ...(values.generationDestination === 'add'
        ? { destination: { action: 'add', locationName: values.locationName.trim() } }
        : {}),
      gridSize: options.interiorPlanning
        ? { ...options.interiorPlanning.floors[0].gridSize }
        : { cols: Number(values.gridCols), rows: Number(values.gridRows) },
    });
  });
  root.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
  root.addEventListener('click', (event) => {
    if (event.target === root) finish(null);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(null);
    }
  });
  updateSummary();
  form.querySelector('select')?.focus();
  return pending;
}
