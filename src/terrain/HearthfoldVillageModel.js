import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { gatehouseRoofVolumes } from './HearthfoldGatehouseRoof.js';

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

  if (profile.sourceVolumes) {
    for (const entry of profile.sourceVolumes) {
      const volume = add(entry.name, entry.min, entry.max, {
        subtract: entry.subtract,
        layer: entry.layer,
        ...(entry.shape
          ? {
              shape: {
                ...entry.shape,
                ...(entry.shape.kind === 'prism'
                  ? {
                      points: entry.shape.points.map(([x, z]) => {
                        const local = point([x, 0, z]);
                        return { x: local.x, z: local.z };
                      }),
                    }
                  : { vertices: entry.shape.vertices.map(point) }),
              },
            }
          : {}),
      });
      if (profile.nativeInterior && entry.subtract) {
        const contains = (at) =>
          at &&
          [0, 2].every(
            (axis) => at[axis] >= entry.min[axis] - 1e-6 && at[axis] <= entry.max[axis] + 1e-6
          );
        const main = profile.sourceDoorPositions.main;
        if (contains([main.x, 0, main.z]) && entry.min[1] < 0.01)
          volume.id = `${spec.id}-entry-door`;
        else {
          const index = profile.sourceWindows.findIndex(
            (window) =>
              contains([window.x, window.sill, window.z]) &&
              window.sill >= entry.min[1] - 1e-6 &&
              window.sill < entry.max[1]
          );
          if (index >= 0) {
            // Grips use the wall faces, not the shopfront's deeper visual reveal cut.
            const window = profile.sourceWindows[index];
            const normal = ['north', 'south'].includes(window.side) ? 'z' : 'x';
            const axis = normal === 'x' ? 0 : 2;
            const sign = ['south', 'east'].includes(window.side) ? 1 : -1;
            const min = [...entry.min],
              max = [...entry.max];
            min[axis] = Math.min(
              window[normal],
              window[normal] - sign * profile.sourceWalls.thickness
            );
            max[axis] = Math.max(
              window[normal],
              window[normal] - sign * profile.sourceWalls.thickness
            );
            const reference = add(`window-reference-${index}`, min, max, { subtract: true });
            reference.id = `${spec.id}-window-native-${index}`;
          }
        }
      }
    }
    for (const door of profile.extraDoors
      ? [
          {
            id: 'main',
            side: profile.doorSide ?? 'south',
            widthFeet: feet(profile.doorWidth),
            floor: 0,
          },
          ...profile.extraDoors,
        ]
      : []) {
      if (door.floor !== 0 || profile.floorMetres <= 0) continue;
      const at = profile.sourceDoorPositions[door.id];
      const normal = ['north', 'south'].includes(door.side) ? 'z' : 'x';
      const along = normal === 'z' ? 'x' : 'z';
      const sign = ['south', 'east'].includes(door.side) ? 1 : -1;
      const addStep = (index, count, min, max) => {
        const volume = add(`step-${door.id}-${index}`, min, max, { layer: 'stairs' });
        volume.id =
          index === count - 1
            ? door.id === 'main'
              ? `${spec.id}-porch`
              : `${spec.id}-porch:${door.id}`
            : `${spec.id}-entrance-step-${door.id}-${index}`;
        volume.materialRole = 'masonry';
        volume.materialColor = 0xa29c8d;
        volume.materialStyle = 'stone';
      };
      const nativeSteps = profile.sourceEntranceSteps?.[door.id];
      if (nativeSteps) {
        if (!Array.isArray(nativeSteps) || !nativeSteps.length)
          throw new Error('A native entrance requires its measured steps and supported threshold');
        for (const [index, step] of nativeSteps.entries())
          addStep(index, nativeSteps.length, step.min, step.max);
        continue;
      }
      for (let index = 0; index < 3; index++) {
        const depth = (3 - index) * 0.3;
        const wall = at[normal] - sign * 0.15;
        const min = {
          [along]: at[along] - 0.85,
          [normal]: wall + sign * (index === 2 ? 0 : depth - 0.15),
          y: 0,
        };
        const max = {
          [along]: at[along] + 0.85,
          [normal]: wall + sign * (depth + 0.15),
          y: (profile.floorMetres * (index + 1)) / 3,
        };
        addStep(
          index,
          3,
          [Math.min(min.x, max.x), 0, Math.min(min.z, max.z)],
          [Math.max(min.x, max.x), max.y, Math.max(min.z, max.z)]
        );
      }
    }
    for (const door of profile.extraDoors.filter(({ floor }) => floor > 0)) {
      // Adjoining wall walks supply these approaches, not a floating porch.
      if (profile.wallWalkEntrances?.includes(door.id)) continue;
      const at = profile.sourceDoorPositions[door.id];
      const normal = ['north', 'south'].includes(door.side) ? 'z' : 'x';
      const sign = ['south', 'east'].includes(door.side) ? 1 : -1;
      const approach = { ...at, [normal]: at[normal] + sign * 0.75 };
      const height = profile.floorMetres + door.floor * 3;
      const landing = profile.sourceVolumes.find(
        (entry) =>
          !entry.subtract &&
          Math.abs(entry.max[1] - height) < 1e-6 &&
          entry.max[1] - entry.min[1] < 0.3 &&
          approach.x > entry.min[0] &&
          approach.x < entry.max[0] &&
          approach.z > entry.min[2] &&
          approach.z < entry.max[2]
      );
      if (!landing) throw new Error('Each upper source doorway needs a supported native landing');
      const volume = result.find(({ id }) => id === `${spec.id}-native-${landing.name}`);
      if (!volume) throw new Error('The authored native landing has no collision geometry');
      volume.id = `${spec.id}-porch:${door.id}`;
    }
  } else if (profile.sourceShell) {
    const { x, z } = profile.origin;
    const x0 = x - profile.length / 2;
    const x1 = x + profile.length / 2;
    const z0 = z - profile.width / 2;
    const z1 = z + profile.width / 2;
    const { bottom, top, thickness } = profile.sourceWalls;
    if (profile.round) {
      const count = 32;
      const radius = Math.min(profile.length, profile.width) / 2;
      for (let index = 0; index < count; index++) {
        const a = (index * Math.PI * 2) / count;
        const b = ((index + 1) * Math.PI * 2) / count;
        const points = [
          [x + radius * Math.cos(a), z + radius * Math.sin(a)],
          [x + radius * Math.cos(b), z + radius * Math.sin(b)],
          [x + (radius - thickness) * Math.cos(b), z + (radius - thickness) * Math.sin(b)],
          [x + (radius - thickness) * Math.cos(a), z + (radius - thickness) * Math.sin(a)],
        ];
        const vertices = [bottom, top].flatMap((height) =>
          points.map(([px, pz]) => point([px, height, pz]))
        );
        add(
          `mill-wall-${index}`,
          [Math.min(...points.map(([px]) => px)), bottom, Math.min(...points.map(([, pz]) => pz))],
          [Math.max(...points.map(([px]) => px)), top, Math.max(...points.map(([, pz]) => pz))],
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
      cylinder('mill-floor', x, z, radius, bottom - 0.15, profile.floorMetres);
      cylinder('mill-cap', x, z, radius + 0.12, top, profile.sourcePeak, 'roof');
    } else {
      add('home-wall-north', [x0, bottom, z0 - thickness / 2], [x1, top, z0 + thickness / 2]);
      add('home-wall-south', [x0, bottom, z1 - thickness / 2], [x1, top, z1 + thickness / 2]);
      add('home-wall-west', [x0 - thickness / 2, bottom, z0], [x0 + thickness / 2, top, z1]);
      add('home-wall-east', [x1 - thickness / 2, bottom, z0], [x1 + thickness / 2, top, z1]);
      add('home-floor', [x0, profile.floorMetres - 0.15, z0], [x1, profile.floorMetres, z1]);
      roof(
        'home-roof',
        x0 - 0.4,
        x1 + 0.4,
        z0 - 0.4,
        z1 + 0.4,
        top,
        profile.sourcePeak,
        profile.roofAlongX !== false
      );
    }
    const doorX = x0 + profile.length * profile.doorU;
    opening(
      'home-entry-opening',
      [doorX - profile.doorWidth / 2, profile.floorMetres, z1 - 0.6],
      [doorX + profile.doorWidth / 2, profile.floorMetres + (profile.doorHeight * 3) / 10, z1 + 0.6]
    );
    add(
      'home-entry-step',
      [doorX - profile.doorWidth / 2 - 0.2, profile.floorMetres / 2, z1],
      [doorX + profile.doorWidth / 2 + 0.2, profile.floorMetres, z1 + 0.6],
      { layer: 'stairs' }
    ).id = `${spec.id}-porch`;
    if (feet(profile.floorMetres) > MAX_STEP_HEIGHT_FEET) {
      const landing = add(
        'entry-landing',
        [doorX - profile.doorWidth / 2 - 0.2, 0, z1 + 0.25],
        [doorX + profile.doorWidth / 2 + 0.2, profile.floorMetres, z1 + 0.95],
        { layer: 'stairs' }
      );
      landing.id = `${spec.id}-entrance-landing`;
      const step = add(
        'entry-approach',
        [doorX - profile.doorWidth / 2 - 0.3, 0, z1 + 0.95],
        [doorX + profile.doorWidth / 2 + 0.3, profile.floorMetres / 2, z1 + 1.4],
        { layer: 'stairs' }
      );
      step.id = `${spec.id}-entrance-approach`;
      for (const volume of [landing, step]) {
        volume.materialRole = 'masonry';
        volume.materialColor = 0xbdb9ad;
        volume.materialStyle = 'stone';
      }
    }
    for (const door of profile.extraDoors ?? []) {
      const horizontal = ['north', 'south'].includes(door.side);
      const along = horizontal ? 'x' : 'z';
      const normal = horizontal ? 'z' : 'x';
      const span = horizontal ? profile.length : profile.width;
      const cross = horizontal ? profile.width : profile.length;
      const sign = ['south', 'east'].includes(door.side) ? 1 : -1;
      const center = profile.origin[along] + (door.u - 0.5) * span;
      const wall = profile.origin[normal] + (sign * cross) / 2;
      const half = door.widthFeet * 0.15;
      const min = { [along]: center - half, y: profile.floorMetres, [normal]: wall - 0.6 };
      const max = {
        [along]: center + half,
        y: profile.floorMetres + door.heightFeet * 0.3,
        [normal]: wall + 0.6,
      };
      opening(`home-${door.id}-opening`, [min.x, min.y, min.z], [max.x, max.y, max.z]);
      const stepMin = {
        [along]: center - half - 0.2,
        y: profile.floorMetres / 2,
        [normal]: Math.min(wall, wall + sign * 0.6),
      };
      const stepMax = {
        [along]: center + half + 0.2,
        y: profile.floorMetres,
        [normal]: Math.max(wall, wall + sign * 0.6),
      };
      add(
        `home-${door.id}-step`,
        [stepMin.x, stepMin.y, stepMin.z],
        [stepMax.x, stepMax.y, stepMax.z],
        { layer: 'stairs' }
      ).id = `${spec.id}-porch:${door.id}`;
    }
  } else if (profile.version.includes('receiving-storehouse')) {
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
  return [...result, ...gatehouseRoofVolumes(spec)];
}

export function isHearthfoldVillageRenderedVolume(spec, id) {
  const profile = getHearthfoldVillageSupport(spec);
  return (
    !!profile &&
    typeof id === 'string' &&
    (id === `${spec.id}-shell` ||
      id.startsWith(`${spec.id}-native-`) ||
      ((profile.version.includes('native-watch') || profile.sourceShell) &&
        (id === `${spec.id}-porch` || id.startsWith(`${spec.id}-porch:`))) ||
      (profile.sourceModules &&
        profile.extraDoors.some((door) => door.floor > 0 && id === `${spec.id}-porch:${door.id}`)))
  );
}
