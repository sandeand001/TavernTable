import * as T from 'three';
import { makeThrownProjectile } from './CombatProps.js';

const wood = 0x865333,
  leather = 0x513629,
  iron = 0x657284,
  edge = 0xc3ced8,
  brass = 0xc79c55;

export function makeCompendiumWeapon(style) {
  if (style === 'dart' || style === 'trident') return makeThrownProjectile(style, 1);
  const model = new T.Group();
  const materials = new Map();
  const part = (geometry, color, x = 0, y = 0, z = 0) => {
    if (!materials.has(color))
      materials.set(
        color,
        new T.MeshStandardMaterial({
          color,
          flatShading: true,
          roughness: 0.72,
          metalness: [iron, edge, brass].includes(color) ? 0.28 : 0,
        })
      );
    const mesh = new T.Mesh(geometry, materials.get(color));
    mesh.position.set(x, y, z);
    model.add(mesh);
    return mesh;
  };
  const shaft = (lo, hi, r0, r1, color, x = 0) =>
    part(new T.CylinderGeometry(r1, r0, hi - lo, 8), color, x, (lo + hi) / 2);
  const cord = (points, radius, color) =>
    part(
      new T.TubeGeometry(
        new T.CatmullRomCurve3(points.map(([x, y, z = 0]) => new T.Vector3(x, y, z))),
        points.length * 3,
        radius,
        6,
        false
      ),
      color
    );
  const face = (shape, depth, color) =>
    part(
      new T.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: false,
        curveSegments: 10,
      }),
      color,
      0,
      0,
      -depth / 2
    );
  const grip = (lo = -0.15, hi = 0.09, radius = 0.033, color = leather) => {
    model.userData.gripRadius = radius;
    return part(new T.CylinderGeometry(radius, radius, hi - lo, 8, 24), color, 0, (lo + hi) / 2);
  };
  switch (style) {
    case 'club':
    case 'greatclub': {
      const heavy = style === 'greatclub',
        girth = heavy ? 0.105 : 0.073;
      grip();
      shaft(0.09, 0.48, 0.035, girth, wood);
      shaft(0.48, 0.6, girth, girth * 0.72, wood);
      if (heavy)
        for (const y of [0.38, 0.49]) shaft(y, y + 0.035, girth * 1.03, girth * 1.03, iron);
      break;
    }
    case 'morningstar':
      grip();
      shaft(0.09, 0.48, 0.028, 0.034, wood);
      part(new T.IcosahedronGeometry(0.108), iron, 0, 0.51);
      for (const v of [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [0, 0, -1],
        [0.65, 0.75, 0],
        [-0.65, 0.75, 0],
      ]) {
        const n = new T.Vector3(...v).normalize();
        const mesh = part(
          new T.ConeGeometry(0.032, 0.11, 5),
          edge,
          n.x * 0.135,
          0.51 + n.y * 0.135,
          n.z * 0.135
        );
        mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), n);
      }
      break;
    case 'blowgun':
      grip(-0.33, 0.58, 0.022, wood);
      for (const y of [-0.32, -0.07, 0.065, 0.54]) shaft(y, y + 0.025, 0.028, 0.028, brass);
      break;
    case 'rapier':
      grip();
      shaft(-0.18, -0.145, 0.032, 0.049, brass);
      shaft(0.08, 0.115, 0.079, 0.041, brass);
      part(new T.ConeGeometry(0.027, 0.83, 4), edge, 0, 0.528);
      cord(
        [
          [-0.035, -0.13],
          [-0.089, -0.08],
          [-0.105, 0.052],
          [-0.07, 0.115],
          [0.085, 0.1],
        ],
        0.01,
        brass
      );
      break;
    case 'sickle': {
      grip();
      shaft(0.09, 0.24, 0.034, 0.026, wood);
      const blade = new T.Shape();
      blade.moveTo(-0.025, 0.21);
      blade.quadraticCurveTo(-0.19, 0.54, 0.2, 0.55);
      blade.quadraticCurveTo(0.34, 0.53, 0.37, 0.36);
      blade.quadraticCurveTo(0.29, 0.505, 0.165, 0.495);
      blade.quadraticCurveTo(0.005, 0.485, 0.035, 0.23);
      blade.closePath();
      face(blade, 0.022, edge);
      break;
    }
    case 'sling':
      grip(-0.07, 0.09, 0.02);
      for (const s of [-1, 1])
        cord(
          [
            [0, 0.075],
            [s * 0.055, 0.18],
            [s * 0.115, 0.32],
            [s * 0.052, 0.425],
          ],
          0.012,
          leather
        );
      part(new T.IcosahedronGeometry(1, 0), wood, 0, 0.415).scale.set(0.1, 0.064, 0.034);
      break;
    case 'whip': {
      grip();
      shaft(0.07, 0.11, 0.039, 0.036, brass);
      const coil = [
        [0, 0.1],
        [-0.085, 0.19],
      ];
      for (let i = 0; i <= 30; i++) {
        const a = i * 0.39,
          r = 0.135 - i * 0.0019;
        coil.push([-Math.cos(a) * r, 0.31 + Math.sin(a) * r, i * 0.0015]);
      }
      cord(coil, 0.014, leather);
      break;
    }
    case 'pistol':
    case 'musket': {
      const long = style === 'musket',
        tip = long ? 0.78 : 0.34;
      grip();
      const body = new T.Shape();
      body.moveTo(-0.035, -0.12);
      if (long) {
        body.lineTo(-0.41, -0.08);
        body.lineTo(-0.42, 0.075);
        body.lineTo(-0.21, 0.065);
      } else {
        body.lineTo(-0.105, -0.13);
        body.lineTo(-0.115, -0.095);
      }
      body.lineTo(-0.092, 0.12);
      body.lineTo(long ? 0.54 : 0.22, 0.12);
      body.lineTo(long ? 0.54 : 0.22, 0.078);
      body.lineTo(0.046, 0.051);
      body.closePath();
      face(body, 0.055, wood);
      const barrel = part(
        new T.CylinderGeometry(0.026, 0.03, tip + 0.08, 8),
        iron,
        (tip - 0.08) / 2,
        0.145
      );
      barrel.rotation.z = -Math.PI / 2;
      part(new T.CylinderGeometry(0.033, 0.033, 0.023, 8), brass, tip - 0.035, 0.145).rotation.z =
        -Math.PI / 2;
      break;
    }
    default:
      throw new Error(`Unknown illustrated compendium weapon: ${style}`);
  }
  return model;
}
