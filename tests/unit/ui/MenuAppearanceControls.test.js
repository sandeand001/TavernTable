import MenuAppearanceControls from '../../../src/ui/controls/MenuAppearanceControls.js';
import {
  defaultMenuAppearance,
  MENU_PRESETS,
  validateMenuAppearanceReceipt,
} from '../../../src/config/MenuAppearance.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';

let controls;
let connection;
let media;
let systemChanged;
let previousMatchMedia;
const select = (name, value) => {
  const control = controls.form.elements.namedItem(name);
  if (control.type === 'checkbox') control.checked = value;
  else control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
};

beforeEach(() => {
  document.body.innerHTML = '<div id="settings-panel"></div>';
  previousMatchMedia = window.matchMedia;
  media = {
    matches: false,
    addEventListener: jest.fn((_event, listener) => {
      systemChanged = listener;
    }),
    removeEventListener: jest.fn(),
  };
  window.matchMedia = () => media;
  let saved = { version: 1, revision: 0, appearance: defaultMenuAppearance() };
  connection = {
    getAppearance: jest.fn(async () => validateMenuAppearanceReceipt(saved)),
    saveAppearance: jest.fn(async (change) => {
      saved = { version: 1, revision: change.revision + 1, appearance: change.appearance };
      return validateMenuAppearanceReceipt(saved);
    }),
  };
  jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
});

afterEach(() => {
  controls?.destroy();
  window.matchMedia = previousMatchMedia;
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

test('presets change the complete appearance without changing mode, custom choices or the account', async () => {
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  select('mode', 'light');
  select('preset', 'retro');
  const custom = JSON.parse(JSON.stringify(controls.draft.custom));
  expect({ ...document.documentElement.dataset }).toMatchObject({
    menuStyle: 'retro',
    menuLayout: 'retro',
    menuTitlebar: 'retro',
    menuMode: 'light',
  });
  expect(document.documentElement.style.getPropertyValue('--appearance-heading')).toBe(
    MENU_PRESETS.retro.light.heading
  );
  expect(controls.form.querySelector('[name="palette"]')).toBeNull();
  expect(controls.root.querySelectorAll('p,small')).toHaveLength(0);
  select('preset', 'aero');
  expect(controls.draft.custom).toEqual(custom);
  expect(document.documentElement.dataset.menuTransparency).toBe('glass');
  expect(connection.saveAppearance).not.toHaveBeenCalled();
  await controls.save();
  expect(connection.saveAppearance).toHaveBeenCalledWith({
    revision: 0,
    appearance: expect.objectContaining({ preset: 'aero', mode: 'light' }),
  });
});

test('opacity previews on input across presets, including zero, without resizing for every drag step', async () => {
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  select('preset', 'aero');
  expect(controls.opacityInput.value).toBe('70');
  expect(controls.opacityDefaultButton.disabled).toBe(true);
  const dispatch = jest.spyOn(window, 'dispatchEvent');
  const input = (value) => {
    controls.opacityInput.value = String(value);
    controls.opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
  };
  input(25);
  expect(controls.draft.opacity).toBe(25);
  expect(controls.opacityValue.textContent).toBe('25%');
  expect(document.documentElement.dataset.menuOpacity).toBe('25');
  expect(document.documentElement.style.getPropertyValue('--appearance-material')).toBe(
    '#172a3940'
  );
  select('preset', 'retro');
  select('mode', 'light');
  expect(controls.opacityInput.value).toBe('25');
  input(0);
  expect(controls.draft.opacity).toBe(0);
  expect(document.documentElement.style.getPropertyValue('--appearance-material')).toMatch(/00$/);
  expect(document.documentElement.style.getPropertyValue('--appearance-surface-material')).toMatch(
    /00$/
  );
  expect(dispatch).not.toHaveBeenCalled();
  input(100);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(connection.saveAppearance).not.toHaveBeenCalled();
  input(0);
  await controls.save();
  expect(connection.saveAppearance.mock.calls[0][0].appearance.opacity).toBe(0);
  controls.opacityDefaultButton.click();
  expect(controls.draft.opacity).toBeNull();
  expect(controls.opacityInput.value).toBe('100');
  select('preset', 'aero');
  expect(controls.opacityInput.value).toBe('70');
  controls.revertButton.click();
  expect(controls.draft.opacity).toBe(0);
  expect(controls.opacityInput.value).toBe('0');
});

test('Custom mixes feature and color sources independently and resumes after choosing a preset', async () => {
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  select('preset', 'retro');
  controls.startButton.click();
  expect(controls.draft.custom).toMatchObject({
    enabled: true,
    features: MENU_PRESETS.retro.features,
    light: MENU_PRESETS.retro.light,
  });
  select('custom-style', 'deco');
  expect(controls.draft.custom.light).toEqual(MENU_PRESETS.retro.light);
  select('custom-colors', 'pastel');
  expect(controls.draft.custom.features).toEqual(MENU_PRESETS.deco.features);
  select('feature-typography', 'mono');
  select('feature-buttons', 'beveled');
  select('feature-borders', 'heavy');
  select('feature-layout', 'pixel');
  select('feature-titlebar', 'aero');
  select('feature-transparency', 'glass');
  expect({ ...document.documentElement.dataset }).toMatchObject({
    menuStyle: 'custom',
    menuTypography: 'mono',
    menuButtons: 'beveled',
    menuBorders: 'heavy',
    menuLayout: 'pixel',
    menuTitlebar: 'aero',
    menuTransparency: 'glass',
  });
  expect(controls.styleSource.value).toBe('');
  expect(controls.colorSource.value).toBe('pastel');
  const custom = JSON.parse(JSON.stringify(controls.draft.custom));
  select('preset', 'windows11');
  expect(controls.draft.custom).toEqual({ ...custom, enabled: false });
  select('custom-enabled', true);
  expect(controls.draft.custom).toEqual(custom);
  await controls.save();
  expect(connection.saveAppearance.mock.calls[0][0].appearance.custom).toEqual(custom);
  select('feature-buttons', 'square');
  controls.revertButton.click();
  expect(controls.draft.custom).toEqual(custom);
});

test('system mode follows live OS changes without changing custom features or saved colors', async () => {
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  select('mode', 'system');
  select('custom-enabled', true);
  select('feature-titlebar', 'retro');
  select('light-accent', '#005577');
  select('dark-accent', '#bbccff');
  expect(document.documentElement.dataset.menuMode).toBe('light');
  expect(document.documentElement.style.getPropertyValue('--appearance-accent')).toBe('#005577');
  media.matches = true;
  systemChanged();
  expect(document.documentElement.dataset.menuMode).toBe('dark');
  expect(document.documentElement.style.getPropertyValue('--appearance-accent')).toBe('#bbccff');
  await controls.save();
  expect(connection.saveAppearance.mock.calls[0][0].appearance).toMatchObject({
    mode: 'system',
    custom: {
      features: { titlebar: 'retro' },
      light: { accent: '#005577' },
      dark: { accent: '#bbccff' },
    },
  });
});

test('all custom color inputs preview on input, with explicit border/text roles and no contrast substitutions', async () => {
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  select('custom-enabled', true);
  select('mode', 'dark');
  const choices = {
    background: '#101b14',
    surface: '#0f0f10',
    text: '#eeeeee',
    accent: '#183f18',
    border: '#234f37',
    onAccent: '#426b44',
    heading: '#7aa984',
    onHeading: '#c4dfc8',
    secondary: '#a43e20',
    onSecondary: '#eeeeee',
    tertiary: '#183f18',
    onTertiary: '#183f18',
  };
  for (const [field, color] of Object.entries(choices)) {
    const input = controls.form.elements.namedItem(`dark-${field}`);
    input.value = color;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(controls.draft.custom.dark[field]).toBe(color);
    const variable = field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    expect(document.documentElement.style.getPropertyValue(`--appearance-${variable}`)).toBe(color);
  }
  expect(document.documentElement.style.getPropertyValue('--menu-border-color')).toBe(
    choices.border
  );
  const light = controls.form.elements.namedItem('light-accent');
  light.value = '#ee55aa';
  light.dispatchEvent(new Event('input', { bubbles: true }));
  expect(document.documentElement.style.getPropertyValue('--appearance-accent')).toBe(
    choices.accent
  );
  expect(controls.colorSource.value).toBe('');
  expect(connection.saveAppearance).not.toHaveBeenCalled();
  await controls.save();
  expect(controls.status.textContent).toBe('Saved');
});

test('loading a legacy receipt opens Custom with original colors without saving it automatically', async () => {
  const legacy = {
    version: 1,
    style: 'forge',
    palette: 'custom',
    mode: 'dark',
    custom: {
      light: { background: '#ffffff', surface: '#eeeeee', text: '#111111', accent: '#a43e20' },
      dark: { background: '#0d0d0d', surface: '#0f0f10', text: '#f4f8ff', accent: '#183f18' },
    },
  };
  connection.getAppearance.mockResolvedValueOnce({ version: 1, revision: 1, appearance: legacy });
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  expect(controls.customSection.open).toBe(true);
  expect(document.documentElement.style.getPropertyValue('--appearance-border')).toBe('#183f18');
  expect(controls.form.elements.namedItem('dark-accent').value).toBe('#183f18');
  expect(controls.saveButton.disabled).toBe(true);
  expect(controls.receipt.revision).toBe(1);
  expect(connection.saveAppearance).not.toHaveBeenCalled();
});

test('unconfirmed saves require reload, and disposal prevents late account settings from applying', async () => {
  controls = new MenuAppearanceControls({ connection });
  await controls.load();
  select('preset', 'retro');
  connection.saveAppearance.mockRejectedValueOnce(new Error('Network unavailable'));
  await controls.save();
  expect(controls.status.textContent).toMatch(/unconfirmed.*reload/i);
  expect(controls.saveButton.disabled).toBe(true);
  await controls.load();
  expect(controls.draft.preset).toBe('monochrome');
  let complete;
  connection.getAppearance.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  const loading = controls.load();
  controls.destroy();
  complete({
    version: 1,
    revision: 2,
    appearance: { ...defaultMenuAppearance(), preset: 'terminal' },
  });
  await loading;
  expect(document.documentElement.dataset.menuStyle).toBeUndefined();
  expect(document.documentElement.dataset.menuLayout).toBeUndefined();
  expect(media.removeEventListener).toHaveBeenCalledWith('change', systemChanged);
});
