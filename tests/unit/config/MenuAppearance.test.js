import {
  defaultMenuAppearance,
  MENU_PRESETS,
  menuColorContrast,
  menuOpacity,
  validateMenuAppearance,
  validateMenuAppearanceChange,
  validateMenuAppearanceReceipt,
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

test('version-one saved colors migrate losslessly without a write or revision change', () => {
  const legacy = {
    version: 1,
    style: 'forge',
    palette: 'custom',
    mode: 'system',
    custom: {
      light: { background: '#b9d1ff', surface: '#10a305', text: '#055c13', accent: '#049506' },
      dark: { background: '#0d0d0d', surface: '#0f0f10', text: '#f4f8ff', accent: '#183f18' },
    },
  };
  const result = validateMenuAppearanceReceipt({ version: 1, revision: 7, appearance: legacy });
  expect(result.revision).toBe(7);
  expect(result.appearance).toMatchObject({
    version: 3,
    preset: 'terminal',
    mode: 'system',
    custom: { enabled: true, features: MENU_PRESETS.terminal.features },
  });
  for (const mode of ['light', 'dark']) {
    expect(result.appearance.custom[mode]).toMatchObject(legacy.custom[mode]);
    expect(result.appearance.custom[mode].border).toBe(legacy.custom[mode].accent);
    expect(result.appearance.custom[mode].onAccent).toBe(legacy.custom[mode].text);
  }
  result.appearance.custom.dark.accent = '#ffffff';
  expect(legacy.custom.dark.accent).toBe('#183f18');
  expect(() => validateMenuAppearance({ ...legacy, uid: 'another-account' })).toThrow();
});

test('version-two settings retain their material opacity and account revision on upgrade', () => {
  const legacy = { ...defaultMenuAppearance(), version: 2, preset: 'aero' };
  delete legacy.opacity;
  const receipt = validateMenuAppearanceReceipt({ version: 1, revision: 4, appearance: legacy });
  expect(receipt.revision).toBe(4);
  expect(receipt.appearance).toEqual({ ...legacy, version: 3, opacity: null });
  expect(menuOpacity(receipt.appearance)).toBe(70);
  expect(() => validateMenuAppearance({ ...legacy, opacity: 25 })).toThrow();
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

test('colorful presets use separated hues rather than several shades of one hue', () => {
  const hue = (color) => {
    const [red, green, blue] = color.match(/[a-f0-9]{2}/g).map((part) => parseInt(part, 16) / 255);
    const max = Math.max(red, green, blue),
      min = Math.min(red, green, blue),
      delta = max - min;
    if (delta < 0.06 || delta / max < 0.12) return null;
    const angle =
      max === red
        ? (green - blue) / delta
        : max === green
          ? (blue - red) / delta + 2
          : (red - green) / delta + 4;
    return (angle * 60 + 360) % 360;
  };
  for (const [id, preset] of Object.entries(MENU_PRESETS)) {
    if (id === 'monochrome' || id === 'terminal') continue;
    for (const mode of ['light', 'dark']) {
      const hues = ['heading', 'secondary', 'tertiary', 'accent']
        .map((field) => hue(preset[mode][field]))
        .filter((value) => value !== null);
      const separation = hues.some((first) =>
        hues.some((second) => {
          const distance = Math.abs(first - second);
          return Math.min(distance, 360 - distance) >= 50;
        })
      );
      expect({ preset: id, mode, separation }).toMatchObject({ separation: true });
    }
  }
});
