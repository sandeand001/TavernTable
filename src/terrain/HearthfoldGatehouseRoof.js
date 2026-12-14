import {
  HEARTHFOLD_GATEHOUSE_ROOF as ROOF,
  gatehouseRoofDoorCut,
  gatehouseRoofHatchCut,
} from '../config/assets/HearthfoldGatehouseRoof.js';
import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import { buildingLocalToFeet } from './BuildingModel.js';

export function gatehouseRoofPoint(spec, point) {
  const module = getHearthfoldVillageSupport(spec)?.sourceModules?.find(
    (part) => part.modelKey === ROOF.modelKey
  );
  if (!module) throw new Error('The roof access requires its original native gatehouse module');
  const cosine = Math.cos(module.angle),
    sine = Math.sin(module.angle);
  return buildingLocalToFeet(spec, {
    x: (module.position[0] + point.x * cosine + point.z * sine) / 0.3,
    y: (module.position[1] + point.y) / 0.3,
    z: (module.position[2] - point.x * sine + point.z * cosine) / 0.3,
  });
}

export function gatehouseRoofVolume(
  spec,
  name,
  min,
  max,
  { subtract = false, layer = 'ground', role = 'masonry', visible = false } = {}
) {
  const vertices = [min.y, max.y].flatMap((y) =>
    [
      [min.x, min.z],
      [max.x, min.z],
      [max.x, max.z],
      [min.x, max.z],
    ].map(([x, z]) => gatehouseRoofPoint(spec, { x, y, z }))
  );
  return {
    id: `${spec.id}-${visible ? '' : 'native-'}roof-${name}`,
    structureId: spec.id,
    materialRole: role,
    source: spec.source,
    operation: subtract ? 'subtract' : 'add',
    layerId: layer,
    bounds: {
      min: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.min(...vertices.map((p) => p[axis]))])
      ),
      max: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.max(...vertices.map((p) => p[axis]))])
      ),
    },
    shape: {
      kind: 'polyhedron',
      vertices,
      faces: [
        [3, 2, 1, 0],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
      ],
    },
  };
}

export function gatehouseRoofVolumes(spec) {
  if (spec.building?.nativeRoofAccess !== ROOF.version) return [];
  const localSpec = { ...spec, xFeet: 0, zFeet: 0, angleRadians: 0 };
  const volumes = [
    gatehouseRoofVolume(
      localSpec,
      'house-floor',
      ROOF.house.min,
      { ...ROOF.house.max, y: ROOF.floorMetres },
      { role: 'timber' }
    ),
  ];
  for (const [name, min, max] of [
    ['west-wall', { x: 2.565, y: 8.5, z: 2.9 }, { x: 2.635, y: 10.43, z: 6.615 }],
    ['east-wall', { x: -2.635, y: 8.5, z: 2.9 }, { x: -2.565, y: 10.43, z: 6.615 }],
    ['front-wall', { x: -2.635, y: 8.5, z: 2.84 }, { x: 2.635, y: 10.43, z: 2.96 }],
    ['rear-wall', { x: -2.635, y: 8.5, z: 6.545 }, { x: 2.635, y: 10.43, z: 6.615 }],
  ])
    volumes.push(gatehouseRoofVolume(localSpec, `house-${name}`, min, max, { role: 'timber' }));
  const ceiling = gatehouseRoofVolume(
    localSpec,
    'house-roof',
    { x: -2.97, y: 10.43, z: 2.84 },
    { x: 2.97, y: 12.078, z: 7.06 },
    { layer: 'roof', role: 'roof' }
  );
  ceiling.shape = {
    kind: 'polyhedron',
    vertices: [
      { x: -2.97, y: 10.43, z: 2.84 },
      { x: 2.97, y: 10.43, z: 2.84 },
      { x: 2.97, y: 10.43, z: 7.06 },
      { x: -2.97, y: 10.43, z: 7.06 },
      { x: -2.97, y: 12.078, z: 4.95 },
      { x: 2.97, y: 12.078, z: 4.95 },
    ].map((point) => gatehouseRoofPoint(localSpec, point)),
    faces: [
      [0, 3, 2, 1],
      [0, 1, 5, 4],
      [3, 4, 5, 2],
      [0, 4, 3],
      [1, 2, 5],
    ],
  };
  volumes.push(ceiling);
  for (const turret of ROOF.turrets) {
    const p = ROOF.parapet;
    for (let index = 0; index < 24; index++) {
      const a = (index * Math.PI) / 12,
        b = ((index + 1) * Math.PI) / 12;
      const points = [
        [p.innerRadius, a],
        [p.outerRadius, a],
        [p.outerRadius, b],
        [p.innerRadius, b],
      ].map(([r, angle]) => ({
        x: turret.x + r * Math.cos(angle),
        z: turret.z + r * Math.sin(angle),
      }));
      volumes.push(
        roofPrism(localSpec, `turret-${turret.id}-parapet-${index}`, points, p.bottom, p.top)
      );
    }
    for (let index = 0; index < 6; index++) {
      const angle = (index * Math.PI) / 3,
        c = Math.cos(angle),
        s = Math.sin(angle);
      const points = [
        [-0.35, -0.8081],
        [0.35, -0.8081],
        [0.35, 0.8081],
        [-0.35, 0.8081],
      ].map(([radial, along]) => ({
        x: turret.x + (2.4 + radial) * c - along * s,
        z: turret.z + (2.4 + radial) * s + along * c,
      }));
      volumes.push(
        roofPrism(localSpec, `turret-${turret.id}-merlon-${index}`, points, p.top, p.merlonTop)
      );
    }
  }
  for (const [id, min, max] of [
    ['front', { x: -6.05, y: 8.2, z: -2.05 }, { x: 6.05, y: 9.2, z: -1.45 }],
    ['west-return', { x: 5.45, y: 8.2, z: -1.45 }, { x: 6.05, y: 9.2, z: 0.44 }],
    ['east-return', { x: -6.05, y: 8.2, z: -1.45 }, { x: -5.45, y: 9.2, z: 0.44 }],
  ])
    volumes.push(gatehouseRoofVolume(localSpec, `outer-parapet-${id}`, min, max));
  for (const [index, [x0, z0, x1, z1]] of [
    [5.45, -1.39624, 6.05, 0.43976],
    [3.48965, -2.05, 5.32564, -1.45],
    [0.56298, -2.05, 2.39898, -1.45],
    [-2.36369, -2.05, -0.52769, -1.45],
    [-5.29036, -2.05, -3.45435, -1.45],
    [-6.05, -1.43153, -5.45, 0.40447],
  ].entries())
    volumes.push(
      gatehouseRoofVolume(
        localSpec,
        `outer-merlon-${index}`,
        { x: x0, y: 9.2, z: z0 },
        { x: x1, y: 10.33, z: z1 }
      )
    );
  for (const door of ROOF.doors) {
    const cut = gatehouseRoofDoorCut(door);
    volumes.push(
      gatehouseRoofVolume(localSpec, `door-${door.id}-opening`, cut.min, cut.max, {
        subtract: true,
      })
    );
    if (door.normal.x) {
      const reveal = gatehouseRoofDoorCut(door, 0.65);
      volumes.push(
        gatehouseRoofVolume(localSpec, `door-${door.id}-parapet-opening`, reveal.min, reveal.max, {
          subtract: true,
        })
      );
    }
    for (let index = 0; index < 3; index++) {
      const { normal: n, center: c } = door;
      const near = index * 0.3,
        far = near + 0.3;
      const corners = [near, far].flatMap((distance) =>
        [-0.7, 0.7].map((across) => ({
          x: c.x + n.x * distance - n.z * across,
          z: c.z + n.z * distance + n.x * across,
        }))
      );
      volumes.push(
        gatehouseRoofVolume(
          localSpec,
          `step-${door.id}-${index}`,
          {
            x: Math.min(...corners.map((p) => p.x)),
            y: 8.05,
            z: Math.min(...corners.map((p) => p.z)),
          },
          {
            x: Math.max(...corners.map((p) => p.x)),
            y: ROOF.deckMetres + (0.4 * (3 - index)) / 3,
            z: Math.max(...corners.map((p) => p.z)),
          },
          { visible: true }
        )
      );
    }
  }
  for (const hatch of ROOF.hatches) {
    const cut = gatehouseRoofHatchCut(hatch);
    volumes.push(
      gatehouseRoofVolume(localSpec, `hatch-${hatch.id}-opening`, cut.min, cut.max, {
        subtract: true,
        layer: 'floor',
      })
    );
  }
  return volumes;
}

function roofPrism(spec, name, points, bottom, top) {
  const volume = gatehouseRoofVolume(
    spec,
    name,
    { x: Math.min(...points.map((p) => p.x)), y: bottom, z: Math.min(...points.map((p) => p.z)) },
    { x: Math.max(...points.map((p) => p.x)), y: top, z: Math.max(...points.map((p) => p.z)) }
  );
  const n = points.length;
  volume.shape = {
    kind: 'polyhedron',
    vertices: [bottom, top].flatMap((y) =>
      points.map((point) => gatehouseRoofPoint(spec, { ...point, y }))
    ),
    faces: [
      Array.from({ length: n }, (_, i) => n - 1 - i),
      Array.from({ length: n }, (_, i) => n + i),
      ...Array.from({ length: n }, (_, i) => [i, (i + 1) % n, ((i + 1) % n) + n, i + n]),
    ],
  };
  return volume;
}

export function gatehouseRoofCrownPoints(spec) {
  if (spec.building?.nativeRoofAccess !== ROOF.version) return [];
  return ROOF.turrets.flatMap((turret) =>
    ['coping', 'battlement'].flatMap((kind) =>
      Array.from({ length: 6 }, (_, index) => {
        const west = turret.x > 0;
        const angle =
          (kind === 'coping' ? (west ? Math.PI / 6 : (5 * Math.PI) / 6) : west ? 0 : Math.PI) +
          (index * Math.PI) / 3;
        const y = kind === 'coping' ? ROOF.parapet.top : ROOF.parapet.merlonTop;
        const point = (radius) =>
          gatehouseRoofPoint(spec, {
            x: turret.x + radius * Math.cos(angle),
            y,
            z: turret.z + radius * Math.sin(angle),
          });
        return {
          id: `${turret.id}:${kind}${index ? `-${index}` : ''}`,
          kind,
          pointFeet: point(kind === 'coping' ? 2.45 : 2.4),
          stepOffFeet: { inside: point(1.3), outside: point(3.1) },
        };
      })
    )
  );
}

export function gatehouseRoofNavigationPoints(spec) {
  if (spec.building?.nativeRoofAccess !== ROOF.version) return [];
  const points = ROOF.doors.flatMap(({ center: c, normal: n }) =>
    Array.from({ length: 5 }, (_, index) =>
      gatehouseRoofPoint(spec, {
        x: c.x + n.x * (index === 0 ? -0.3 : index === 1 ? 0.22 : (index - 0.5) * 0.3),
        y:
          index < 2
            ? ROOF.floorMetres
            : index === 4
              ? ROOF.deckMetres
              : ROOF.deckMetres + (0.4 * (4 - index)) / 3,
        z: c.z + n.z * (index === 0 ? -0.3 : index === 1 ? 0.22 : (index - 0.5) * 0.3),
      })
    )
  );
  for (const hatch of ROOF.hatches)
    for (const [x, z] of [
      [-1, -1],
      [-1, 0],
      [-1, 1],
      [0, -1],
      [0, 1],
      [1, -1],
      [1, 0],
      [1, 1],
    ])
      points.push(
        gatehouseRoofPoint(spec, {
          x: hatch.center.x + x * 1.2,
          y: ROOF.deckMetres,
          z: hatch.center.z + z * 1.2,
        })
      );
  for (const [x, y] of [
    [-2.55, 8.1],
    [-2, 8.2],
    [-1.45, 8.085],
    [0, 8.085],
    [1.45, 8.085],
    [2, 8.2],
    [2.55, 8.1],
  ])
    points.push(gatehouseRoofPoint(spec, { x, y, z: -0.174 }));
  points.push(...gatehouseRoofCrownPoints(spec).map(({ pointFeet }) => pointFeet));
  return points;
}
