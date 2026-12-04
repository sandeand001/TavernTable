import {
  defaultMenuAppearance,
  MENU_PRESETS,
  menuColorContrast,
  menuOpacity,
  validateMenuAppearance,
  validateMenuAppearanceChange,
} from '../../../src/config/MenuAppearance.js';

test('custom features and both color modes survive validation without sharing mutable state', () => {
  const appearance = defaultMenuAppearance();
  appearance.preset = 'retro';
  appearance.mode = 'system';
  appearance.custom.enabled = true;
  appearance.custom.features = {
    ...MENU_PRESETS.aero.features,
    typography: 'serif',
    buttons: 'cut',
  };
  appearance.custom.light.accent = '#a43e20';
  appearance.custom.dark.accent = '#183f18';
  const result = validateMenuAppearanceChange({ revision: 3, appearance });
  expect(result).toEqual({ revision: 3, appearance });
  result.appearance.custom.features.buttons = 'square';
  result.appearance.custom.light.accent = '#000000';
  expect(appearance.custom.features.buttons).toBe('cut');
  expect(appearance.custom.light.accent).toBe('#a43e20');
  expect(result.appearance.custom.dark.accent).toBe('#183f18');
});

test.each([-1, 101, 12.5, '25'])('rejects invalid opacity %p', (opacity) => {
  expect(() => validateMenuAppearance({ ...defaultMenuAppearance(), opacity })).toThrow(/opacity/i);
});

test.each([0, 25, 100])(
  'preserves explicit opacity %s instead of replacing it with a default',
  (opacity) => {
    const appearance = validateMenuAppearance({
      ...defaultMenuAppearance(),
      preset: 'aero',
      opacity,
    });
    expect(menuOpacity(appearance)).toBe(opacity);
  }
);

test.each([
  ['light', 'background', '#fff'],
  ['dark', 'surface', 'white'],
  ['dark', 'onSecondary', 'url(private)'],
])('rejects malformed custom %s %s colors', (mode, field, value) => {
  const appearance = defaultMenuAppearance();
  appearance.custom[mode][field] = value;
  expect(() => validateMenuAppearance(appearance)).toThrow(/hex colors/i);
});

test('custom color contrast is unrestricted for every paired role', () => {
  const appearance = defaultMenuAppearance();
  appearance.custom.enabled = true;
  for (const mode of ['light', 'dark'])
    for (const field of Object.keys(appearance.custom[mode]))
      appearance.custom[mode][field] = '#eeeeee';
  expect(validateMenuAppearance(appearance)).toEqual(appearance);
});

test('invalid feature combinations, identities and revisions are rejected before saving', () => {
  const appearance = defaultMenuAppearance();
  expect(() => validateMenuAppearance({ ...appearance, uid: 'another-account' })).toThrow();
  expect(() => validateMenuAppearance({ ...appearance, preset: 'missing' })).toThrow();
  expect(() =>
    validateMenuAppearanceChange({ revision: Number.MAX_SAFE_INTEGER, appearance })
  ).toThrow();
  appearance.custom.features.transparency = 'url(private)';
  expect(() => validateMenuAppearance(appearance)).toThrow(/custom features/i);
});

test('each preset pairs readable text with every independently colored surface', () => {
  for (const [id, preset] of Object.entries(MENU_PRESETS))
    for (const mode of ['light', 'dark']) {
      const palette = preset[mode];
      for (const [foreground, background] of [
        ['text', 'background'],
        ['text', 'surface'],
        ['onAccent', 'accent'],
        ['onHeading', 'heading'],
        ['onSecondary', 'secondary'],
        ['onTertiary', 'tertiary'],
      ])
        expect({
          preset: id,
          mode,
          foreground,
          background,
          readable: menuColorContrast(palette[foreground], palette[background]) >= 4.5,
        }).toMatchObject({ readable: true });
    }
});
