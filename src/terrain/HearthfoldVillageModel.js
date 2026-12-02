import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';

const feet = (metres) => (metres * 10) / 3;

export function hearthfoldVillageSupportVolumes(spec, box) {
  const profile = getHearthfoldVillageSupport(spec);
  if (!profile) throw new Error('Choose a source-backed village-support building');
  const result = [];
  const point = ([x, y, z]) => ({
    x: feet(x - profile.origin.x),
    y: spec.baseFeet + feet(y - (profile.floorMetres ?? 0)),
    z: feet(z - profile.origin.z),
  });
  const add = (name, min, max, { layer = 'ground', subtract = false, shape = null } = {}) => {
    const volume = box(
      spec,
      `native-${name}`,
      point(min),
      point(max),
      subtract ? 'subtract' : 'add',
      layer
    );
    if (shape) volume.shape = shape;
    result.push(volume);
    return volume;
  };
  const cylinder = (name, x, z, radius, bottom, top, layer = 'ground') =>
    add(name, [x - radius, bottom, z - radius], [x + radius, top, z + radius], {
      layer,
      shape: {
        kind: 'cylinder',
        axis: 'y',
        segments: 32,
        center: point([x, (bottom + top) / 2, z]),
        radii: { x: feet(radius), y: feet((top - bottom) / 2), z: feet(radius) },
      },
    });
  const roof = (name, x0, x1, z0, z1, eave, peak, alongX = true) => {
    const vertices = [
      [x0, eave, z0],
      [x1, eave, z0],
      [x1, eave, z1],
      [x0, eave, z1],
      ...(alongX
        ? [
            [x0, peak, (z0 + z1) / 2],
            [x1, peak, (z0 + z1) / 2],
          ]
        : [
            [(x0 + x1) / 2, peak, z0],
            [(x0 + x1) / 2, peak, z1],
          ]),
    ].map(point);
    const faces = alongX
      ? [
          [0, 3, 2, 1],
          [0, 1, 5, 4],
          [3, 4, 5, 2],
          [0, 4, 3],
          [1, 2, 5],
        ]
      : [
          [0, 3, 2, 1],
          [0, 4, 5, 3],
          [1, 2, 5, 4],
          [0, 1, 4],
          [3, 5, 2],
        ];
    return add(name, [x0, eave, z0], [x1, peak, z1], {
      layer: 'roof',
      shape: { kind: 'polyhedron', vertices, faces },
    });
  };
  const rail = (name, x0, z0, x1, z1, bottom, top) => add(name, [x0, bottom, z0], [x1, top, z1]);
  const hip = (name, x0, x1, z0, z1, eave, peak) =>
    add(name, [x0, eave, z0], [x1, peak, z1], {
      layer: 'roof',
      shape: {
        kind: 'polyhedron',
        vertices: [
          [x0, eave, z0],
          [x1, eave, z0],
          [x1, eave, z1],
          [x0, eave, z1],
          [(x0 + x1) / 2, peak, (z0 + z1) / 2],
        ].map(point),
        faces: [
          [0, 3, 2, 1],
          [0, 1, 4],
          [1, 2, 4],
          [2, 3, 4],
          [3, 0, 4],
        ],
      },
    });
  const opening = (name, min, max) => add(name, min, max, { subtract: true });

  if (profile.version.includes('receiving-storehouse')) {
    const walls = [
      ['back', [-6, 0, -2.15], [6, 3, -1.82]],
      ['west', [-6.15, 0, -2], [-5.82, 3, 2]],
      ['east', [5.82, 0, -2], [6.15, 3, 2]],
      ['court-west', [-6, 0, 1.82], [-2, 3, 2.15]],
      ['court-east', [2, 0, 1.82], [6, 3, 2.15]],
      ['head-west', [-2.15, 0, 2], [-1.82, 3, 8]],
      ['head-east', [1.82, 0, 2], [2.15, 3, 8]],
      ['loading-front', [-2, 0, 7.85], [2, 3, 8.18]],
    ];
    for (const [id, min, max] of walls) add(`cargo-wall-${id}`, min, max);
    opening('cargo-loading-opening', [-1.07, 0, 7.6], [1.27, 2.8, 8.4]);
    roof('cargo-roof-wings', -6.2, 6.2, -2.66, 2.66, 2.33, 5.46);
    roof('cargo-roof-head', -2.66, 2.66, 0, 8.2, 2.33, 5.46, false);
    add('cargo-floor-wings', [-6, -0.05, -2], [6, 0, 2]);
    add('cargo-floor-head', [-2, -0.05, 2], [2, 0, 8]);
  } else if (profile.version.includes('rotunda')) {
    cylinder('rotunda-step-low', 0, 0, 3.05, 0, 0.214);
    cylinder('rotunda-step-mid', 0, 0, 2.78, 0.214, 0.434);
    cylinder('rotunda-floor', 0, 0, 2.51, 0.434, 0.66);
    add('rotunda-focus', [-0.62, 0.66, -0.4], [0.62, 0.82, 0.4]);
    for (const [index, [x, z]] of [
      [-2.1, 0],
      [2.1, 0],
      [-1.05, -1.8187],
      [1.05, -1.8187],
      [-1.05, 1.8187],
      [1.05, 1.8187],
    ].entries()) {
      add(`rotunda-column-base-${index}`, [x - 0.3, 0.66, z - 0.3], [x + 0.3, 0.98, z + 0.3]);
      add(`rotunda-column-${index}`, [x - 0.235, 0.98, z - 0.224], [x + 0.235, 3.56, z + 0.224]);
      add(`rotunda-capital-${index}`, [x - 0.35, 3.56, z - 0.35], [x + 0.35, 3.92, z + 0.35]);
    }
    cylinder('rotunda-entablature', 0, 0, 2.66, 3.92, 4.93, 'roof');
    cylinder('rotunda-dome', 0, 0, 2.22, 4.93, 7.2, 'roof');
  } else if (profile.version.includes('apsidal')) {
    add('shrine-north', [-2, 0, -4.4], [2, 5, -3.6]);
    add('shrine-south', [-2, 0, 3.6], [2, 5, 4.4]);
    add('shrine-west', [-2.4, 0, -4], [-1.6, 6, 4]);
    opening('shrine-entry-opening', [-1.04, 0, 3.4], [1.04, 2.26, 4.6]);
    for (const [name, z0, z1] of [
      ['north', -4, -2.9],
      ['south', 2.9, 4],
    ])
      add(`shrine-shoulder-${name}`, [1.6, 0, z0], [2.4, 5, z1]);
    const segments = 20;
    for (let index = 0; index < segments; index++) {
      const a = -Math.PI / 2 + (index * Math.PI) / segments;
      const b = -Math.PI / 2 + ((index + 1) * Math.PI) / segments;
      const polygon = [
        [2.2 + 2.97 * Math.cos(a), 2.97 * Math.sin(a)],
        [2.2 + 2.97 * Math.cos(b), 2.97 * Math.sin(b)],
        [2.2 + 2.4 * Math.cos(b), 2.4 * Math.sin(b)],
        [2.2 + 2.4 * Math.cos(a), 2.4 * Math.sin(a)],
      ];
      const vertices = [0, 5].flatMap((height) => polygon.map(([x, z]) => point([x, height, z])));
      add(
        `apse-wall-${index}`,
        [Math.min(...polygon.map(([x]) => x)), 0, Math.min(...polygon.map(([, z]) => z))],
        [Math.max(...polygon.map(([x]) => x)), 5, Math.max(...polygon.map(([, z]) => z))],
        {
          shape: {
            kind: 'polyhedron',
            vertices,
            faces: [
              [0, 3, 2, 1],
              [4, 5, 6, 7],
              [0, 1, 5, 4],
              [1, 2, 6, 5],
              [2, 3, 7, 6],
              [3, 0, 4, 7],
            ],
          },
        }
      );
    }
    add('shrine-floor', [-2, -0.02, -4], [2.2, 0.21, 4]);
    cylinder('apse-floor', 2.2, 0, 2.4, 0, 0.2);
    roof('shrine-nave-roof', -2.2, 2.2, -4.926, 4.926, 4.38, 10.66);
    cylinder('apse-roof', 2.2, 0, 3.45, 4.78, 9.81, 'roof');
    add('shrine-threshold', [-1.25, 0, 4], [1.25, 0.2, 4.9]).id = `${spec.id}-porch`;
  } else if (profile.version.includes('cairn')) {
    cylinder('cairn-stones', 0, 0, 0.65, 0, 1.05);
    cylinder('cairn-pole', 0, 0, 0.1, 1.05, 2.525);
  } else if (profile.version.includes('native-watch')) {
    const x = 0.6718028;
    const z = -0.292044;
    add('watch-base', [x - 1.6, 0, z - 1.6], [x + 1.6, 2.5031, z + 1.6]).id = `${spec.id}-shell`;
    opening('watch-room', [x - 1.3, 0, z - 1.3], [x + 1.3, 2.3, z + 1.3]);
    opening('watch-entry-opening', [0.2718, 0, 0.7], [1.2718, 1.953, 1.8]);
    add('watch-door-step', [0.0468, 0, 1.6264], [1.4968, 0.1749, 2.1264]).id = `${spec.id}-porch`;
    add('watch-ladder-footing', [-2.6032, 0.0031, -0.602], [-1.8532, 0.1131, -0.282]);
    add('watch-deck', [-1.1902, 5.6031, -2.2493], [2.6537, 5.810849666595459, 1.5932]);
    for (const [index, [x0, z0, x1, z1]] of [
      [-1.2472, -2.3242, -1.0212, -2.1086],
      [-1.2472, 1.4358, -1.0212, 1.6514],
      [2.5128, -2.3242, 2.7388, -2.1086],
      [2.5128, 1.4358, 2.7388, 1.6514],
    ].entries())
      rail(`watch-post-${index}`, x0, z0, x1, z1, 5.75, 7.75);
    rail('watch-rail-north', -1.18, -2.35, 2.75, -2.18, 5.81, 6.8531);
    rail('watch-rail-south', -1.18, 1.51, 2.75, 1.68, 5.81, 6.8531);
    rail('watch-rail-east', 2.58, -2.25, 2.81, 1.59, 5.81, 6.8531);
    rail('watch-rail-west-north', -1.28, -2.25, -1.1, -0.95, 5.81, 6.8531);
    rail('watch-rail-west-south', -1.28, -0.02, -1.1, 1.59, 5.81, 6.8531);
    for (const [index, z] of [-0.7367, -0.1967].entries()) {
      const volume = add(
        `watch-ladder-${index}`,
        [-2.293, 0, z - 0.07],
        [-1.221, 6.8091, z + 0.07]
      );
      volume.shape = {
        kind: 'polyhedron',
        vertices: [
          [-2.293, 0, z - 0.07],
          [-2.293, 0, z + 0.07],
          [-2.153, 0, z - 0.07],
          [-2.153, 0, z + 0.07],
          [-1.361, 6.8091, z - 0.07],
          [-1.361, 6.8091, z + 0.07],
          [-1.221, 6.8091, z - 0.07],
          [-1.221, 6.8091, z + 0.07],
        ].map(point),
        faces: [
          [0, 1, 3, 2],
          [4, 6, 7, 5],
          [0, 4, 5, 1],
          [2, 3, 7, 6],
          [0, 2, 6, 4],
          [1, 5, 7, 3],
        ],
      };
    }
    hip('watch-roof', -1.75, 3.3, -2.87, 2.16, 7.7531, 9.98);
  } else if (profile.version.includes('palisade-lookout')) {
    add('lookout-front', [-2, 0, -0.16], [2, 3.33, 0.16]).id = `${spec.id}-shell`;
    add('lookout-wall-walk', [-2, 1.72, -1.223], [2, 1.9, -0.16]);
    add('lookout-deck', [-1.55, 4.15, -1.975], [1.55, 4.2, 0.015]);
    opening('lookout-hatch', [-0.33, 4.14, -1.976], [0.33, 4.21, -1.485]);
    for (const [index, x] of [-1.25, 1.25].entries())
      for (const [side, z] of [-1.62, -0.3].entries())
        add(
          `lookout-post-${index}-${side}`,
          [x - 0.135, 0, z - 0.135],
          [x + 0.135, 6.35, z + 0.135]
        );
    for (const [index, x] of [-1.55, 1.55].entries())
      rail(`lookout-side-rail-${index}`, x - 0.06, -1.98, x + 0.06, 0.02, 4.2, 5.1);
    rail('lookout-front-rail', -1.57, -0.06, 1.57, 0.06, 4.2, 5.1);
    rail('lookout-back-rail-west', -1.57, -1.98, -0.42, -1.9, 4.2, 5.1);
    rail('lookout-back-rail-east', 0.42, -1.98, 1.57, -1.9, 4.2, 5.1);
    for (const [index, x] of [-0.25, 0.25].entries())
      add(`lookout-ladder-${index}`, [x - 0.0325, 0, -1.973], [x + 0.0325, 5.201, -1.857]);
    hip('lookout-roof', -2, 2, -2.08, 0.16, 6.22, 7.5022);
  } else if (profile.version.includes('gate-checkpoint')) {
    for (const [index, x] of [-1.74, 1.74].entries())
      add(`gate-post-${index}`, [x - 0.225, 0, -0.225], [x + 0.225, 4.4, 0.225]);
    add('gate-header', [-1.98, 3.52, -0.13], [1.98, 3.8, 0.13]);
    opening('gate-opening', [-1.51, 0, -0.7], [1.51, 3, 0.7]);
    for (const [index, x] of [-4, 4].entries()) {
      add(`palisade-${index}`, [x - 2, 0, -0.165], [x + 2, 3.33, 0.165]);
      add(`wall-walk-${index}`, [x - 2, 1.72, -1.223], [x + 2, 1.9, -0.165]);
    }
    for (const [index, x] of [-5.65, -2.75].entries())
      for (const [side, z] of [-4.5, -1.4].entries())
        add(`canopy-post-${index}-${side}`, [x - 0.055, 0, z - 0.055], [x + 0.055, 2.3, z + 0.055]);
    roof('canopy-roof', -5.78, -2.62, -4.65, -1.25, 2.05, 2.51);
  }
  return result;
}

export function isHearthfoldVillageRenderedVolume(spec, id) {
  const profile = getHearthfoldVillageSupport(spec);
  return (
    !!profile &&
    typeof id === 'string' &&
    (id === `${spec.id}-shell` ||
      id.startsWith(`${spec.id}-native-`) ||
      (profile.version.includes('native-watch') && id === `${spec.id}-porch`))
  );
}
