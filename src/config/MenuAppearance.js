export const MENU_MODES = Object.freeze([
  { id: 'system', label: 'Follow system' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]);

export const MENU_MATERIAL_OPACITY = Object.freeze({
  opaque: 100,
  glass: 70,
  acrylic: 80,
  mica: 88,
});

export const MENU_FEATURES = Object.freeze({
  typography: {
    label: 'Typography',
    options: [
      { id: 'editorial', label: 'Editorial' },
      { id: 'mono', label: 'Terminal' },
      { id: 'system', label: 'System' },
      { id: 'pixel', label: 'Pixel' },
      { id: 'rounded', label: 'Rounded' },
      { id: 'serif', label: 'Book' },
    ],
  },
  buttons: {
    label: 'Button shape',
    options: [
      { id: 'pill', label: 'Pill' },
      { id: 'text', label: 'Text' },
      { id: 'square', label: 'Square' },
      { id: 'beveled', label: 'Beveled' },
      { id: 'rounded', label: 'Rounded' },
      { id: 'cut', label: 'Cut corners' },
    ],
  },
  borders: {
    label: 'Borders',
    options: [
      { id: 'fine', label: 'Fine' },
      { id: 'heavy', label: 'Heavy' },
      { id: 'double', label: 'Double' },
      { id: 'beveled', label: 'Beveled' },
      { id: 'dashed', label: 'Dashed' },
      { id: 'none', label: 'None' },
    ],
  },
  layout: {
    label: 'Section layout',
    options: [
      { id: 'editorial', label: 'Editorial cards' },
      { id: 'terminal', label: 'Terminal rows' },
      { id: 'desktop', label: 'Desktop windows' },
      { id: 'compact', label: 'Compact rows' },
      { id: 'floating', label: 'Floating cards' },
      { id: 'pixel', label: 'Pixel windows' },
      { id: 'retro', label: 'Retro panels' },
      { id: 'journal', label: 'Journal' },
      { id: 'deco', label: 'Symmetric' },
    ],
  },
  titlebar: {
    label: 'Title bars',
    options: [
      { id: 'editorial', label: 'Editorial' },
      { id: 'terminal', label: 'Terminal' },
      { id: 'aero', label: 'Aero' },
      { id: 'flat', label: 'Windows 10' },
      { id: 'mica', label: 'Windows 11' },
      { id: 'pastel', label: 'Pastel' },
      { id: 'retro', label: 'Retro' },
      { id: 'journal', label: 'Journal' },
      { id: 'deco', label: 'Art Deco' },
    ],
  },
  transparency: {
    label: 'Material',
    options: [
      { id: 'opaque', label: 'Solid' },
      { id: 'glass', label: 'Glass' },
      { id: 'acrylic', label: 'Acrylic' },
      { id: 'mica', label: 'Mica' },
    ],
  },
});

export const MENU_COLOR_FIELDS = Object.freeze([
  { id: 'background', label: 'Background' },
  { id: 'surface', label: 'Surface' },
  { id: 'text', label: 'Text' },
  { id: 'accent', label: 'Accent' },
  { id: 'onAccent', label: 'Accent text' },
  { id: 'heading', label: 'Title' },
  { id: 'onHeading', label: 'Title text' },
  { id: 'secondary', label: 'Secondary' },
  { id: 'onSecondary', label: 'Secondary text' },
  { id: 'tertiary', label: 'Tertiary' },
  { id: 'onTertiary', label: 'Tertiary text' },
  { id: 'border', label: 'Border' },
]);

const features = (typography, buttons, borders, layout, titlebar, transparency = 'opaque') => ({
  typography,
  buttons,
  borders,
  layout,
  titlebar,
  transparency,
});

export const MENU_PRESETS = Object.freeze({
  monochrome: {
    label: 'Monochrome',
    features: features('editorial', 'pill', 'fine', 'editorial', 'editorial'),
    light: {
      background: '#d8d8d8',
      surface: '#fafafa',
      text: '#181818',
      accent: '#181818',
      onAccent: '#fafafa',
      heading: '#181818',
      onHeading: '#fafafa',
      secondary: '#d0d0d0',
      onSecondary: '#181818',
      tertiary: '#424242',
      onTertiary: '#fafafa',
      border: '#656565',
    },
    dark: {
      background: '#181818',
      surface: '#282828',
      text: '#f7f7f7',
      accent: '#e9e9e9',
      onAccent: '#171717',
      heading: '#e2e2e2',
      onHeading: '#151515',
      secondary: '#383838',
      onSecondary: '#f7f7f7',
      tertiary: '#080808',
      onTertiary: '#f7f7f7',
      border: '#a0a0a0',
    },
  },
  terminal: {
    label: 'CRT Terminal',
    features: features('mono', 'text', 'dashed', 'terminal', 'terminal'),
    light: {
      background: '#e5edcf',
      surface: '#f6fbe9',
      text: '#203b17',
      accent: '#315f23',
      onAccent: '#f6fbe9',
      heading: '#203b17',
      onHeading: '#e5f4c8',
      secondary: '#d5e5bb',
      onSecondary: '#203b17',
      tertiary: '#c4d7a4',
      onTertiary: '#203b17',
      border: '#4b6a36',
    },
    dark: {
      background: '#060b07',
      surface: '#091209',
      text: '#a9ec70',
      accent: '#92e650',
      onAccent: '#081108',
      heading: '#0b160a',
      onHeading: '#a9ec70',
      secondary: '#12220d',
      onSecondary: '#a9ec70',
      tertiary: '#172c10',
      onTertiary: '#a9ec70',
      border: '#5d9b40',
    },
  },
  aero: {
    label: 'Aero',
    features: features('system', 'beveled', 'beveled', 'desktop', 'aero', 'glass'),
    light: {
      background: '#e3ebf2',
      surface: '#fffaf2',
      text: '#152b3c',
      accent: '#276294',
      onAccent: '#ffffff',
      heading: '#c7e6fb',
      onHeading: '#163047',
      secondary: '#e0eac9',
      onSecondary: '#263a16',
      tertiary: '#e4d3e8',
      onTertiary: '#3f2a4b',
      border: '#5b7790',
    },
    dark: {
      background: '#172a39',
      surface: '#1e2d38',
      text: '#f1f3ef',
      accent: '#83c8ed',
      onAccent: '#102a38',
      heading: '#335974',
      onHeading: '#ffffff',
      secondary: '#414c32',
      onSecondary: '#f7f9e9',
      tertiary: '#4a3651',
      onTertiary: '#fdf0ff',
      border: '#7a9cac',
    },
  },
  windows10: {
    label: 'Windows 10',
    features: features('system', 'square', 'fine', 'compact', 'flat', 'acrylic'),
    light: {
      background: '#e9e9e9',
      surface: '#ffffff',
      text: '#181818',
      accent: '#0067a8',
      onAccent: '#ffffff',
      heading: '#f5f5f5',
      onHeading: '#181818',
      secondary: '#f0e2c7',
      onSecondary: '#413519',
      tertiary: '#dce9e3',
      onTertiary: '#193d2d',
      border: '#777777',
    },
    dark: {
      background: '#17191b',
      surface: '#252729',
      text: '#f4f4f4',
      accent: '#6bc6f0',
      onAccent: '#092e42',
      heading: '#323538',
      onHeading: '#fafafa',
      secondary: '#494334',
      onSecondary: '#fff4d8',
      tertiary: '#2b4539',
      onTertiary: '#e2ffed',
      border: '#83898d',
    },
  },
  windows11: {
    label: 'Windows 11',
    features: features('system', 'rounded', 'fine', 'floating', 'mica', 'mica'),
    light: {
      background: '#e7e5ed',
      surface: '#fbfaf8',
      text: '#25232c',
      accent: '#284a9f',
      onAccent: '#ffffff',
      heading: '#f7f6fc',
      onHeading: '#25232c',
      secondary: '#cde9d9',
      onSecondary: '#243b33',
      tertiary: '#f1dcc7',
      onTertiary: '#453426',
      border: '#77717e',
    },
    dark: {
      background: '#1d1c24',
      surface: '#2b2932',
      text: '#f6f1f9',
      accent: '#b8c5ff',
      onAccent: '#242740',
      heading: '#36313f',
      onHeading: '#f6f1f9',
      secondary: '#30483d',
      onSecondary: '#e4f9ec',
      tertiary: '#4f3c30',
      onTertiary: '#fff0de',
      border: '#96909f',
    },
  },
  pastel: {
    label: 'Pastel Desktop',
    features: features('pixel', 'beveled', 'heavy', 'pixel', 'pastel'),
    light: {
      background: '#e0d9eb',
      surface: '#fffbf6',
      text: '#332a45',
      accent: '#d9b7f0',
      onAccent: '#37234d',
      heading: '#c9daf8',
      onHeading: '#223857',
      secondary: '#f0c3d6',
      onSecondary: '#53253f',
      tertiary: '#d0e7bb',
      onTertiary: '#2b421c',
      border: '#6b607b',
    },
    dark: {
      background: '#282236',
      surface: '#352d45',
      text: '#f8f0ff',
      accent: '#d6aff5',
      onAccent: '#33213f',
      heading: '#3c4d6d',
      onHeading: '#edf3ff',
      secondary: '#634057',
      onSecondary: '#ffeff9',
      tertiary: '#405237',
      onTertiary: '#f4ffea',
      border: '#aa95b8',
    },
  },
  retro: {
    label: 'Retro Desktop',
    features: features('rounded', 'rounded', 'heavy', 'retro', 'retro'),
    light: {
      background: '#a19a99',
      surface: '#f3e8d8',
      text: '#302b32',
      accent: '#f2bd39',
      onAccent: '#382b1c',
      heading: '#ed7950',
      onHeading: '#31211d',
      secondary: '#eec04a',
      onSecondary: '#382a18',
      tertiary: '#246989',
      onTertiary: '#ffffff',
      border: '#40313b',
    },
    dark: {
      background: '#2c282d',
      surface: '#3b3334',
      text: '#fff1df',
      accent: '#f3bd3e',
      onAccent: '#322613',
      heading: '#d66b43',
      onHeading: '#241917',
      secondary: '#d6aa35',
      onSecondary: '#211a15',
      tertiary: '#255e7a',
      onTertiary: '#f4f7f0',
      border: '#f2d9be',
    },
  },
  botanical: {
    label: 'Botanical Journal',
    features: features('serif', 'text', 'fine', 'journal', 'journal'),
    light: {
      background: '#e6decb',
      surface: '#fffaf0',
      text: '#30392c',
      accent: '#396448',
      onAccent: '#fffaf0',
      heading: '#e5e9d3',
      onHeading: '#30402d',
      secondary: '#efd8c4',
      onSecondary: '#653b28',
      tertiary: '#d9e3e8',
      onTertiary: '#2c4350',
      border: '#6b7257',
    },
    dark: {
      background: '#22291f',
      surface: '#30392b',
      text: '#f7efdb',
      accent: '#b8d0a1',
      onAccent: '#263122',
      heading: '#3f4b35',
      onHeading: '#f4ecd8',
      secondary: '#594135',
      onSecondary: '#ffedda',
      tertiary: '#30474f',
      onTertiary: '#e4f1ef',
      border: '#a4ad8c',
    },
  },
  deco: {
    label: 'Art Deco',
    features: features('serif', 'cut', 'double', 'deco', 'deco'),
    light: {
      background: '#e4ded0',
      surface: '#fff8e6',
      text: '#263637',
      accent: '#29564e',
      onAccent: '#fff8e6',
      heading: '#243a3c',
      onHeading: '#ffe5a7',
      secondary: '#e9cb85',
      onSecondary: '#40351d',
      tertiary: '#c5d9d1',
      onTertiary: '#24423a',
      border: '#7a622d',
    },
    dark: {
      background: '#121d20',
      surface: '#1b2b2d',
      text: '#f7edd1',
      accent: '#edcf83',
      onAccent: '#202c29',
      heading: '#294346',
      onHeading: '#fff0bd',
      secondary: '#493d2a',
      onSecondary: '#ffe7b0',
      tertiary: '#283e39',
      onTertiary: '#e4f0e5',
      border: '#b49a54',
    },
  },
});

export class MenuAppearanceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MenuAppearanceError';
  }
}

export function defaultMenuAppearance() {
  const preset = MENU_PRESETS.monochrome;
  return {
    version: 3,
    preset: 'monochrome',
    mode: 'dark',
    opacity: null,
    custom: {
      enabled: false,
      features: { ...preset.features },
      light: { ...preset.light },
      dark: { ...preset.dark },
    },
  };
}

export function menuOpacity(appearance) {
  const source = appearance.custom.enabled ? appearance.custom : MENU_PRESETS[appearance.preset];
  return appearance.opacity ?? MENU_MATERIAL_OPACITY[source.features.transparency];
}

const hasKeys = (value, names) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === names.slice().sort().join(',');

function luminance(color) {
  const [red, green, blue] = color.match(/[a-f0-9]{2}/gi).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

export function menuColorContrast(first, second) {
  const light = luminance(first);
  const dark = luminance(second);
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
}

export function validateMenuAppearance(value) {
  if (value?.version === 1) return upgradeLegacyAppearance(value);
  if (value?.version === 2) {
    if (!hasKeys(value, ['version', 'preset', 'mode', 'custom']))
      throw new MenuAppearanceError('Stored appearance settings are invalid.');
    return validateMenuAppearance({ ...value, version: 3, opacity: null });
  }
  if (
    !hasKeys(value, ['version', 'preset', 'mode', 'opacity', 'custom']) ||
    value.version !== 3 ||
    !Object.hasOwn(MENU_PRESETS, value.preset) ||
    !MENU_MODES.some(({ id }) => id === value.mode) ||
    (value.opacity !== null &&
      (!Number.isInteger(value.opacity) || value.opacity < 0 || value.opacity > 100)) ||
    !hasKeys(value.custom, ['enabled', 'features', 'light', 'dark']) ||
    typeof value.custom.enabled !== 'boolean' ||
    !hasKeys(value.custom.features, Object.keys(MENU_FEATURES)) ||
    Object.entries(MENU_FEATURES).some(
      ([name, feature]) => !feature.options.some(({ id }) => id === value.custom.features[name])
    )
  )
    throw new MenuAppearanceError('Choose valid preset, mode, custom features and opacity.');
  for (const mode of ['light', 'dark'])
    validateColors(
      value.custom[mode],
      MENU_COLOR_FIELDS.map(({ id }) => id)
    );
  return {
    ...value,
    custom: {
      ...value.custom,
      features: { ...value.custom.features },
      light: { ...value.custom.light },
      dark: { ...value.custom.dark },
    },
  };
}

function validateColors(value, fields) {
  if (
    !hasKeys(value, fields) ||
    Object.values(value).some(
      (color) => typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color)
    )
  )
    throw new MenuAppearanceError('Use six-digit hex colors for each custom palette.');
}

function upgradeLegacyAppearance(value) {
  const replacements = {
    current: 'windows11',
    ledger: 'botanical',
    forge: 'terminal',
    ornamental: 'deco',
    minimal: 'monochrome',
  };
  if (
    !hasKeys(value, ['version', 'style', 'palette', 'mode', 'custom']) ||
    !Object.hasOwn(replacements, value.style) ||
    !['slate', 'ember', 'moss', 'tide', 'plum', 'monochrome', 'custom'].includes(value.palette) ||
    !MENU_MODES.some(({ id }) => id === value.mode) ||
    !hasKeys(value.custom, ['light', 'dark'])
  )
    throw new MenuAppearanceError('Stored appearance settings are invalid.');
  const preset = replacements[value.style];
  const custom = {
    enabled: value.palette === 'custom',
    features: { ...MENU_PRESETS[preset].features },
  };
  for (const mode of ['light', 'dark']) {
    const palette = value.custom[mode];
    validateColors(palette, ['background', 'surface', 'text', 'accent']);
    custom[mode] = {
      ...MENU_PRESETS[preset][mode],
      ...palette,
      onAccent: palette.text,
      heading: palette.accent,
      onHeading: palette.text,
      border: palette.accent,
    };
  }
  return validateMenuAppearance({ version: 2, preset, mode: value.mode, custom });
}

export function validateMenuAppearanceChange(value) {
  if (
    !hasKeys(value, ['revision', 'appearance']) ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    value.revision >= Number.MAX_SAFE_INTEGER
  )
    throw new MenuAppearanceError('Reload the account appearance before saving.');
  return { revision: value.revision, appearance: validateMenuAppearance(value.appearance) };
}

export function validateMenuAppearanceReceipt(value) {
  if (
    !hasKeys(value, ['version', 'revision', 'appearance']) ||
    value.version !== 1 ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0
  )
    throw new MenuAppearanceError('The account returned invalid appearance settings.');
  return {
    version: 1,
    revision: value.revision,
    appearance: validateMenuAppearance(value.appearance),
  };
}
