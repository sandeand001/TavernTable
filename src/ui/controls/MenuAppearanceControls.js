import {
  defaultMenuAppearance,
  MENU_COLOR_FIELDS,
  MENU_FEATURES,
  MENU_MATERIAL_OPACITY,
  MENU_MODES,
  MENU_PRESETS,
  MenuAppearanceError,
  menuColorContrast,
  menuOpacity,
  validateMenuAppearance,
  validateMenuAppearanceReceipt,
} from '../../config/MenuAppearance.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { sameJsonValue as same } from '../../utils/JsonValue.js';

const variableNames = [
  '--appearance-background',
  '--appearance-surface',
  '--appearance-raised',
  '--appearance-text',
  '--appearance-muted',
  '--appearance-border',
  '--appearance-accent',
  '--appearance-on-accent',
  '--appearance-shadow',
  '--appearance-material',
  '--appearance-surface-material',
  '--appearance-raised-material',
  '--appearance-heading',
  '--appearance-on-heading',
  '--appearance-secondary',
  '--appearance-on-secondary',
  '--appearance-tertiary',
  '--appearance-on-tertiary',
  '--menu-control-background',
  '--menu-control-hover',
  '--menu-control-color',
  '--menu-border-color',
  '--menu-accent-color',
  '--menu-selected-background',
];

const featureAttribute = (name) => `menu${name[0].toUpperCase()}${name.slice(1)}`;
const hexAlpha = (value) => Math.round(value).toString(16).padStart(2, '0');

function mix(first, second, amount) {
  const channels = (color) => color.match(/[a-f0-9]{2}/gi).map((part) => parseInt(part, 16));
  const target = channels(second);
  return (
    '#' +
    channels(first)
      .map((channel, index) =>
        Math.round(channel + (target[index] - channel) * amount)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}

export function applyMenuAppearance(value, dark = false, root = document.documentElement) {
  const appearance = validateMenuAppearance(value);
  const mode = appearance.mode === 'system' ? (dark ? 'dark' : 'light') : appearance.mode;
  const custom = appearance.custom.enabled;
  const source = custom ? appearance.custom : MENU_PRESETS[appearance.preset];
  const previousOpacity = Number(root.dataset.menuOpacity);
  const opacity = menuOpacity(appearance);
  root.dataset.menuStyle = custom ? 'custom' : appearance.preset;
  root.dataset.menuPreset = appearance.preset;
  root.dataset.menuMode = mode;
  root.dataset.menuAppearance = 'customized';
  root.dataset.menuOpacity = String(opacity);
  for (const [name, id] of Object.entries(source.features))
    root.dataset[featureAttribute(name)] = id;
  const palette = source[mode];
  const { background, surface, text, accent, border } = palette;
  const raised = mix(surface, background, 0.3);
  const muted = mix(text, surface, 0.1);
  const alpha = hexAlpha((opacity * 255) / 100);
  const insetAlpha = hexAlpha(
    (0x24 * opacity) / MENU_MATERIAL_OPACITY[source.features.transparency]
  );
  const variables = {
    '--appearance-background': background,
    '--appearance-surface': surface,
    '--appearance-raised': raised,
    '--appearance-text': text,
    '--appearance-muted':
      custom ||
      (opacity === 100 &&
        Math.min(menuColorContrast(muted, surface), menuColorContrast(muted, background)) >= 4.5)
        ? muted
        : text,
    '--appearance-border': border,
    '--appearance-accent': accent,
    '--appearance-on-accent': palette.onAccent,
    '--appearance-heading': palette.heading,
    '--appearance-on-heading': palette.onHeading,
    '--appearance-secondary': palette.secondary,
    '--appearance-on-secondary': palette.onSecondary,
    '--appearance-tertiary': palette.tertiary,
    '--appearance-on-tertiary': palette.onTertiary,
    '--appearance-material': `${background}${alpha}`,
    '--appearance-surface-material': `${surface}${insetAlpha}`,
    '--appearance-raised-material': `${raised}${insetAlpha}`,
    '--appearance-shadow': mode === 'light' ? '#00000024' : '#00000070',
    '--menu-control-background': surface,
    '--menu-control-hover': raised,
    '--menu-control-color': text,
    '--menu-border-color': border,
    '--menu-accent-color':
      custom ||
      (opacity === 100 &&
        Math.min(menuColorContrast(accent, surface), menuColorContrast(accent, background)) >= 4.5)
        ? accent
        : text,
    '--menu-selected-background': accent,
  };
  for (const [name, color] of Object.entries(variables)) root.style.setProperty(name, color);
  if (root === document.documentElement && previousOpacity < 100 !== opacity < 100)
    window.dispatchEvent(new Event('resize'));
}

const options = (entries) =>
  entries.map(({ id, label }) => `<option value="${id}">${label}</option>`).join('');
const presetOptions = options(
  Object.entries(MENU_PRESETS).map(([id, preset]) => ({ id, label: preset.label }))
);

export default class MenuAppearanceControls {
  constructor({ connection, host = document.getElementById('settings-panel') }) {
    if (!host || !connection?.getAppearance || !connection?.saveAppearance)
      throw new Error('Appearance settings require an authenticated account connection.');
    this.connection = connection;
    this.receipt = null;
    this.draft = defaultMenuAppearance();
    this.busy = false;
    this.invalid = false;
    this.needsReload = false;
    this.destroyed = false;
    this.root = document.createElement('details');
    this.root.className = 'section appearance-settings';
    this.root.id = 'appearance-settings';
    this.root.innerHTML = `<summary>Appearance</summary>
      <form aria-label="Menu appearance">
        <label>Preset<select name="preset" aria-label="Preset">${presetOptions}</select></label>
        <label>Mode<select name="mode" aria-label="Mode">${options(MENU_MODES)}</select></label>
        <label class="appearance-opacity">
          <span class="appearance-opacity-label">Opacity<span data-appearance-opacity-value aria-hidden="true">100%</span></span>
          <span class="appearance-opacity-controls">
            <input type="range" name="opacity" aria-label="Opacity" min="0" max="100" step="1">
            <button type="button" data-appearance-opacity-default aria-label="Use default opacity">Default</button>
          </span>
        </label>
        <details class="appearance-custom"><summary>Custom</summary>
          <label class="appearance-custom-toggle"><input type="checkbox" name="custom-enabled">Use custom</label>
          <button type="button" data-appearance-start>Start from preset</button>
          <div class="appearance-custom-fields">
          <label>Style<select name="custom-style" aria-label="Custom style"><option value="" disabled>Mixed</option>${presetOptions}</select></label>
          <label>Colors<select name="custom-colors" aria-label="Custom colors"><option value="" disabled>Custom colors</option>${presetOptions}</select></label>
          ${Object.entries(MENU_FEATURES)
            .map(
              ([name, feature]) =>
                `<label>${feature.label}<select name="feature-${name}" aria-label="${feature.label}">${options(feature.options)}</select></label>`
            )
            .join('')}
          ${['light', 'dark']
            .map(
              (mode) =>
                `<details class="appearance-colors"${mode === 'dark' ? ' open' : ''}><summary>${mode === 'light' ? 'Light' : 'Dark'}</summary><div>${MENU_COLOR_FIELDS.map(
                  ({ id: field, label }) =>
                    `<label>${label}<input type="color" name="${mode}-${field}" aria-label="${mode === 'light' ? 'Light' : 'Dark'} ${label.toLowerCase()}"></label>`
                ).join('')}</div></details>`
            )
            .join('')}</div></details>
        <div class="appearance-actions">
          <button type="submit">Save</button>
          <button type="button" data-appearance-revert>Revert</button>
          <button type="button" data-appearance-reload>Reload</button>
        </div>
        <output role="status" aria-live="polite" aria-label="Appearance status"></output>
      </form>`;
    this.form = this.root.querySelector('form');
    this.status = this.root.querySelector('output');
    this.custom = this.root.querySelector('.appearance-custom-fields');
    this.customSection = this.root.querySelector('.appearance-custom');
    this.styleSource = this.form.elements.namedItem('custom-style');
    this.colorSource = this.form.elements.namedItem('custom-colors');
    this.opacityInput = this.form.elements.namedItem('opacity');
    this.opacityValue = this.root.querySelector('[data-appearance-opacity-value]');
    this.opacityDefaultButton = this.root.querySelector('[data-appearance-opacity-default]');
    this.startButton = this.root.querySelector('[data-appearance-start]');
    this.saveButton = this.root.querySelector('[type="submit"]');
    this.revertButton = this.root.querySelector('[data-appearance-revert]');
    this.reloadButton = this.root.querySelector('[data-appearance-reload]');
    this.media = window.matchMedia?.('(prefers-color-scheme: dark)');
    this.form.querySelector('[name="mode"] option[value="system"]').disabled = !this.media;
    this.systemChanged = () => {
      if (this.draft.mode === 'system') this.apply(this.draft);
    };
    this.media?.addEventListener('change', this.systemChanged);
    this.change = (event) => this.preview(event.target.name);
    this.input = (event) => {
      if (
        event.target instanceof HTMLInputElement &&
        ['color', 'range'].includes(event.target.type)
      )
        this.preview();
    };
    this.submit = (event) => {
      event.preventDefault();
      void this.save();
    };
    this.revert = () => {
      this.draft = validateMenuAppearance(this.receipt.appearance);
      this.invalid = false;
      this.populate();
      this.apply(this.draft);
      this.status.textContent = '';
      this.sync();
    };
    this.reload = () => void this.load();
    this.resetOpacity = () => {
      if (this.busy || !this.receipt || this.destroyed) return;
      this.draft.opacity = null;
      this.opacityInput.value = String(menuOpacity(this.draft));
      this.preview();
    };
    this.start = () => {
      if (this.busy || !this.receipt || this.destroyed) return;
      const preset = MENU_PRESETS[this.form.elements.namedItem('preset').value];
      this.form.elements.namedItem('custom-enabled').checked = true;
      this.populateFeatures(preset.features);
      this.populateColors(preset);
      this.preview();
    };
    this.form.addEventListener('change', this.change);
    this.form.addEventListener('input', this.input);
    this.form.addEventListener('submit', this.submit);
    this.revertButton.addEventListener('click', this.revert);
    this.reloadButton.addEventListener('click', this.reload);
    this.startButton.addEventListener('click', this.start);
    this.opacityDefaultButton.addEventListener('click', this.resetOpacity);
    this.stopInvalidation = connection.subscribePrivateInvalidation?.(() => this.destroy());
    this.populate();
    this.apply(this.draft);
    this.sync();
    host.append(this.root);
  }

  apply(appearance) {
    if (appearance.mode === 'system' && !this.media)
      throw new Error('System color mode is unavailable in this browser.');
    applyMenuAppearance(appearance, this.media?.matches === true);
  }

  populate() {
    for (const name of ['preset', 'mode'])
      this.form.elements.namedItem(name).value = this.draft[name];
    this.opacityInput.value = String(menuOpacity(this.draft));
    this.form.elements.namedItem('custom-enabled').checked = this.draft.custom.enabled;
    this.populateFeatures(this.draft.custom.features);
    this.populateColors(this.draft.custom);
    if (this.draft.custom.enabled) this.customSection.open = true;
  }

  populateFeatures(features) {
    for (const [name, id] of Object.entries(features))
      this.form.elements.namedItem(`feature-${name}`).value = id;
  }

  populateColors(source) {
    for (const mode of ['light', 'dark'])
      for (const [field, color] of Object.entries(source[mode]))
        this.form.elements.namedItem(`${mode}-${field}`).value = color;
  }

  read() {
    const appearance = defaultMenuAppearance();
    for (const name of ['preset', 'mode'])
      appearance[name] = this.form.elements.namedItem(name).value;
    const opacity = this.opacityInput.valueAsNumber;
    appearance.opacity =
      this.draft.opacity === null && opacity === menuOpacity(this.draft) ? null : opacity;
    appearance.custom.enabled = this.form.elements.namedItem('custom-enabled').checked;
    for (const name of Object.keys(MENU_FEATURES))
      appearance.custom.features[name] = this.form.elements.namedItem(`feature-${name}`).value;
    for (const mode of ['light', 'dark'])
      for (const field of Object.keys(appearance.custom[mode]))
        appearance.custom[mode][field] = this.form.elements.namedItem(`${mode}-${field}`).value;
    return validateMenuAppearance(appearance);
  }

  preview(changed) {
    if (this.busy || !this.receipt || this.destroyed) return;
    try {
      if (changed === 'preset') {
        this.form.elements.namedItem('custom-enabled').checked = false;
        this.customSection.open = false;
      }
      if (changed === 'custom-style' || changed === 'custom-colors') {
        const preset =
          MENU_PRESETS[
            changed === 'custom-style' ? this.styleSource.value : this.colorSource.value
          ];
        if (!preset) throw new MenuAppearanceError('Choose a custom starting style or colors.');
        if (changed === 'custom-style') this.populateFeatures(preset.features);
        else this.populateColors(preset);
      }
      this.draft = this.read();
      this.invalid = false;
      this.apply(this.draft);
      this.status.textContent = same(this.draft, this.receipt.appearance) ? '' : 'Unsaved';
    } catch (error) {
      this.invalid = true;
      this.failure(error, 'preview');
    }
    this.sync();
  }

  sync() {
    const locked = this.busy || !this.receipt || this.destroyed;
    const enabled = this.form.elements.namedItem('custom-enabled').checked;
    for (const control of this.form.querySelectorAll('input,select'))
      control.disabled = locked || (!enabled && this.custom.contains(control));
    this.styleSource.value =
      Object.entries(MENU_PRESETS).find(([, preset]) =>
        same(preset.features, this.draft.custom.features)
      )?.[0] ?? '';
    this.colorSource.value =
      Object.entries(MENU_PRESETS).find(([, preset]) =>
        ['light', 'dark'].every((mode) => same(preset[mode], this.draft.custom[mode]))
      )?.[0] ?? '';
    this.startButton.disabled = locked;
    const opacity = menuOpacity(this.draft);
    this.opacityInput.value = String(opacity);
    this.opacityInput.setAttribute('aria-valuetext', `${opacity}%`);
    this.opacityValue.textContent = `${opacity}%`;
    this.opacityDefaultButton.disabled = locked || this.draft.opacity === null;
    this.saveButton.disabled =
      locked || this.invalid || this.needsReload || same(this.draft, this.receipt.appearance);
    this.revertButton.disabled =
      locked || (!this.invalid && same(this.draft, this.receipt.appearance));
    this.reloadButton.disabled = this.busy || this.destroyed;
    this.root.setAttribute('aria-busy', String(this.busy));
    this.status.hidden = !this.status.textContent;
  }

  failure(error, operation) {
    this.status.textContent = error.message;
    GameErrors.input(error, { component: 'MenuAppearanceControls', operation });
  }

  async load() {
    if (this.busy || this.destroyed) return;
    this.busy = true;
    this.status.textContent = 'Loading';
    this.sync();
    try {
      const receipt = validateMenuAppearanceReceipt(await this.connection.getAppearance());
      if (this.destroyed) return;
      this.receipt = receipt;
      this.draft = validateMenuAppearance(receipt.appearance);
      this.invalid = false;
      this.needsReload = false;
      this.populate();
      this.apply(this.draft);
      this.status.textContent = '';
    } catch (error) {
      if (!this.destroyed) this.failure(error, 'load');
    } finally {
      this.busy = false;
      if (!this.destroyed) this.sync();
    }
  }

  async save() {
    if (this.saveButton.disabled || this.destroyed) return;
    let appearance;
    try {
      appearance = this.read();
    } catch (error) {
      this.invalid = true;
      this.failure(error, 'save');
      this.sync();
      return;
    }
    this.busy = true;
    this.status.textContent = 'Saving';
    this.sync();
    try {
      const receipt = validateMenuAppearanceReceipt(
        await this.connection.saveAppearance({ revision: this.receipt.revision, appearance })
      );
      if (this.destroyed) return;
      if (receipt.revision !== this.receipt.revision + 1 || !same(receipt.appearance, appearance))
        throw new Error('The saved appearance could not be confirmed. Reload before saving again.');
      this.receipt = receipt;
      this.draft = validateMenuAppearance(receipt.appearance);
      this.status.textContent = 'Saved';
    } catch (error) {
      if (!this.destroyed) {
        this.needsReload = true;
        this.failure(
          new Error(`Save unconfirmed. Reload account appearance. ${error.message}`, {
            cause: error,
          }),
          'save'
        );
      }
    } finally {
      this.busy = false;
      if (!this.destroyed) this.sync();
    }
  }

  destroy() {
    const translucent = Number(document.documentElement.dataset.menuOpacity) < 100;
    this.destroyed = true;
    this.stopInvalidation?.();
    this.media?.removeEventListener('change', this.systemChanged);
    this.form.removeEventListener('change', this.change);
    this.form.removeEventListener('input', this.input);
    this.form.removeEventListener('submit', this.submit);
    this.revertButton.removeEventListener('click', this.revert);
    this.reloadButton.removeEventListener('click', this.reload);
    this.startButton.removeEventListener('click', this.start);
    this.opacityDefaultButton.removeEventListener('click', this.resetOpacity);
    this.root.remove();
    for (const name of [
      'menuAppearance',
      'menuStyle',
      'menuPreset',
      'menuMode',
      'menuOpacity',
      ...Object.keys(MENU_FEATURES).map(featureAttribute),
    ])
      delete document.documentElement.dataset[name];
    for (const name of variableNames) document.documentElement.style.removeProperty(name);
    if (translucent) window.dispatchEvent(new Event('resize'));
  }
}
