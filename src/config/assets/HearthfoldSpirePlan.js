// Study 01: exterior metres, +Z towards the Crown. Only enclosed plan coordinates expand.
export const SPIRE_INSIDE = 1.5;
export const SPIRE_RANGES = {
  main: [-6, 0, 6, 22, 12],
  west: [-14, 6, -6, 22, 8],
  east: [6, 6, 14, 22, 12],
  rear: [-6, 22, 6, 26, 8],
  porch: [-2, -4, 2, 0, 4],
};
export const SPIRE_DRUMS = {
  sw: [-8.4, 3.6],
  se: [8.4, 3.6],
  nw: [-8.4, 24.4],
  ne: [8.4, 24.4],
  c: [0, 28.4],
};
export const SPIRE_WARD = {
  name: 'Honour',
  gate: 'honour',
  corners: [
    [-26, -20],
    [26, -20],
    [26, 36],
    [-26, 36],
  ],
};
export const SPIRE_GATE = {
  vaultY: -0.188,
  track: 1.58,
  raised: 4.05,
  top: 9.2,
  halfWidth: 1.76,
  halfDepth: 0.14,
  head: 8.6,
};
export const SPIRE_HALL_ROWS = [14.61, 18.65];

// Clip the circular storey at its adjoining ranges and provide flat opening faces.
function clip(points, axis, sign, offset) {
  const result = [];
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    const u = a[axis] * sign - offset;
    const v = b[axis] * sign - offset;
    if (u <= 0) result.push(a);
    if (u * v < 0) result.push(a.map((n, j) => n + ((b[j] - n) * u) / (u - v)));
  }
  return result;
}

export function spireDrum(key) {
  const [x, z] = SPIRE_DRUMS[key];
  let points = Array.from({ length: 32 }, (_, i) => [
    2.85 * Math.cos((i * Math.PI) / 16),
    2.85 * Math.sin((i * Math.PI) / 16),
  ]);
  for (const axis of [0, 1]) {
    for (const side of [-1, 1]) {
      const joined = key === 'c' ? axis === 1 && side < 0 : side * (axis ? z - 14 : x) < 0;
      const face = joined ? 2.4 : key === 'c' && axis === 1 ? 2.6 : 2.72;
      points = clip(points, axis, side, face);
    }
  }
  return points.map(([a, b]) => [x + a, z + b]);
}

const levels = [
  [
    ['receive', 'Receiving gallery', -6, 0, 6, 10],
    ['staff', 'Staff beds', -14, 6, -9, 12],
    ['wash', 'Staff washroom', -9, 6, -6, 9.2],
    ['staffLobby', 'Linen lobby', -9, 9.2, -6, 12],
    ['dock', 'Delivery and larder', -14, 12, -6, 14],
    ['cook', 'Hot kitchen', -14, 14, -6, 22],
    ['mess', 'Staff mess', -6, 10, -2, 16],
    ['casks', 'Preparation and casks', -6, 16, -2, 22],
    ['pass', 'House passage', -2, 10, 2, 22],
    ['clerk', 'Estate rolls', 2, 10, 6, 16],
    ['issue', 'Duty stores', 2, 16, 6, 22],
    ['sluice', 'Scullery', -6, 22, -2, 26],
    ['post', 'Lower guard', -2, 22, 6, 26],
    ['ready', 'Watch ready room', 6, 6, 14, 10],
    ['bunks', 'Watch beds', 6, 10, 14, 14],
    ['linen', 'Household linen', 6, 14, 10, 18],
    ['lower', 'Garden lobby', 6, 18, 10, 22],
    ['garden', 'Garden entry', 10, 14, 14, 22],
  ],
  [
    ['landing', 'Great landing', -6, 0, 6, 10],
    ['hall', 'Great Hall', -6, 10, 6, 22],
    ['chapel', 'Side chapel', -14, 6, -6, 14],
    ['serve', 'Buttery', -14, 14, -6, 22],
    ['clear', 'Clearing room', -6, 22, -2, 26],
    ['guard', 'Guarded Crown passage', -2, 22, 6, 26],
    ['salon', 'Drawing room', 6, 6, 14, 14],
    ['china', 'Plate room', 6, 14, 10, 18],
    ['private', 'Household lobby', 6, 18, 10, 22],
    ['dine', 'Family dining room', 10, 14, 14, 22],
  ],
  [
    ['guestW', 'West guest chamber', -4, 0, 0, 6],
    ['guestE', 'East guest chamber', 0, 0, 4, 6],
    ['guest', 'Guest gallery', -6, 6, 6, 10],
    ['bed', 'Royal chamber', 6, 6, 14, 14],
    ['robe', 'Dressing and bathing room', 10, 14, 14, 18],
    ['study', 'Private study', 10, 18, 14, 22],
    ['ante', 'Privy gallery', 6, 14, 10, 22],
  ],
];
const rectangle = (l, s, r, n) => [
  [l, s],
  [r, s],
  [r, n],
  [l, n],
];
export const SPIRE_ROOMS = levels.flatMap((level, index) =>
  level.map(([id, name, l, s, r, n]) => ({
    id,
    name,
    elevation: index * 4,
    // Both side returns are open to the gallery, not two extra doors through guest rooms.
    floors:
      id === 'guest'
        ? [rectangle(l, s, r, n), rectangle(l, 0, -4, s), rectangle(4, 0, r, s)]
        : [rectangle(l, s, r, n)],
  }))
);

for (const [key, names] of Object.entries({
  sw: ['Cloakroom', 'Vestry', 'Reading turret'],
  se: ['Guest stair - reception', 'Guest stair - landing', 'Guest stair - gallery'],
  nw: ['Return stair - scullery', 'Return stair - clearing', 'Airing room'],
  ne: ['Household stair - garden', 'Household stair - dining', 'Household stair - chambers'],
  c: [
    'Crown watch office',
    'Crown stair - audience',
    'Crown stair - treasury',
    'Crown stair - maps',
    'Crown lookout',
  ],
})) {
  const drum = spireDrum(key);
  names.forEach((name, i) => {
    const branch =
      key === 'c' &&
      [null, ['audience', 'Private audience'], ['treasury', 'Treasury'], ['maps', 'Map room']][i];
    const elevation = i * 4;
    if (branch)
      SPIRE_ROOMS.push({
        id: branch[0],
        name: branch[1],
        elevation,
        floors: [clip(drum, 1, -1, -28.8)],
      });
    SPIRE_ROOMS.push({
      id: key + i,
      name,
      elevation,
      floors: [branch ? clip(drum, 1, 1, 28.8) : drum],
    });
  });
}

// Metres above the paving at the principal surface of each native tread.
export const SPIRE_STEPS = {
  recess: 0.2,
  depth: 0.5,
  heights: [
    0.242, 0.478, 0.739, 0.98, 1.233, 1.484, 1.73, 1.993, 2.233, 2.481, 2.742, 2.98, 3.226, 3.492,
    3.731, 4,
  ],
};
export const SPIRE_STRAIGHT = [
  { lower: 'receive', upper: 'landing', x: 0, z: 2 + 4 / SPIRE_INSIDE, name: 'Grand stair' },
  { lower: 'cook', upper: 'serve', x: -9.15, z: 18, name: 'Serving stair' },
];
export const SPIRE_SPIRALS = ['nw', 'ne', 'se', 'c'].flatMap((key) =>
  Array.from({ length: key === 'c' ? 4 : 2 }, (_, i) => ({
    lower: key + i,
    upper: key + (i + 1),
    center: key === 'c' ? [-0.56, 28.05] : SPIRE_DRUMS[key],
    yaw: (key === 'c' ? Math.PI : Math.PI / 2) + i * Math.PI,
    sharedLanding: i > 0,
  }))
);

// The leaf opens from the first room into the second. Compass bearings are on the drawings.
const bearings = { N: [0, 1], S: [0, -1], W: [-1, 0], E: [1, 0] };
export const SPIRE_DOORS = [
  [null, 'receive', 0, 0, 'N', 'pair'],
  [null, 'dock', -14, 13, 'E', 'lock', 'R'],
  [null, 'garden', 14, 18, 'W', 'lock'],
  [null, 'c0', 0, 31, 'S', 'iron', 'R'],
  ['receive', 'sw0', -6, 3.6, 'W', 'wood', 'R'],
  ['se0', 'receive', 6, 3.6, 'W', 'lock', 'R'],
  ['receive', 'pass', 0, 10, 'N', 'lock', 'R'],
  ['receive', 'ready', 6, 8, 'E', 'lock', 'R'],
  ['staffLobby', 'staff', -9, 10.86, 'W', 'lock', 'R'],
  ['staffLobby', 'mess', -6, 11, 'E', 'wood', 'R'],
  ['staffLobby', 'wash', -7.37, 9.2, 'S', 'wood'],
  ['dock', 'mess', -6, 13, 'E', 'wood'],
  ['dock', 'cook', -12, 14, 'N', 'wood'],
  ['cook', 'casks', -6, 18.3, 'E', 'wood'],
  ['cook', 'nw0', -8.4, 22, 'N', 'wood'],
  ['nw0', 'sluice', -6, 24.4, 'E', 'wood'],
  ['mess', 'pass', -2, 11.6, 'E', 'wood'],
  ['pass', 'casks', -2, 20, 'W', 'lock', 'R'],
  ['pass', 'clerk', 2, 12.8, 'E', 'wood', 'R'],
  ['pass', 'post', 0, 22, 'N', 'lock'],
  ['post', 'issue', 4, 22, 'S', 'lock'],
  ['c0', 'post', 0, 26, 'S', 'lock', 'R'],
  ['bunks', 'ready', 10, 10, 'S', 'wood'],
  ['lower', 'garden', 10, 20, 'E', 'lock'],
  ['lower', 'linen', 8, 18, 'S', 'wood'],
  ['ne0', 'lower', 8.4, 22, 'S', 'lock'],
  ['ne0', 'post', 6, 24.4, 'W', 'lock'],
  ['landing', 'hall', 0, 10, 'N', 'pair'],
  ['landing', 'chapel', -6, 8.35, 'W', 'wood'],
  ['chapel', 'sw1', -8.4, 6, 'S', 'wood', 'R'],
  ['landing', 'salon', 6, 8.35, 'E', 'wood', 'R'],
  ['se1', 'landing', 6, 3.6, 'W', 'lock', 'R'],
  ['serve', 'hall', -6, 16.6, 'E', 'lock', 'R'],
  ['hall', 'clear', -3.8, 22, 'N', 'lock'],
  ['serve', 'nw1', -8.4, 22, 'N', 'wood'],
  ['nw1', 'clear', -6, 24.4, 'E', 'wood'],
  ['hall', 'guard', 3.8, 22, 'N', 'lock', 'R'],
  ['c1', 'guard', 0, 26, 'S', 'lock'],
  ['ne1', 'guard', 6, 24.4, 'W', 'lock'],
  ['ne1', 'private', 8.4, 22, 'S', 'lock'],
  ['china', 'hall', 6, 16.6, 'W', 'lock'],
  ['china', 'dine', 10, 16.6, 'E', 'wood', 'R'],
  ['dine', 'salon', 12, 14, 'S', 'lock'],
  ['private', 'dine', 10, 20, 'E', 'lock'],
  ['guest', 'guestW', -2, 6, 'S', 'wood', 'R'],
  ['guest', 'guestE', 2, 6, 'S', 'wood'],
  ['guest', 'sw2', -6, 3.6, 'W', 'wood', 'R'],
  ['guest', 'se2', 6, 3.6, 'E', 'wood'],
  ['ne2', 'ante', 8.4, 22, 'S', 'lock'],
  ['ante', 'bed', 8.4, 14, 'S', 'lock', 'R'],
  ['ante', 'robe', 10, 16, 'E', 'wood', 'R'],
  ['ante', 'study', 10, 20, 'E', 'wood'],
  ['c1', 'audience', 1.1, 28.8, 'N', 'lock', 'R'],
  ['c2', 'treasury', 1.1, 28.8, 'N', 'iron', 'R'],
  ['c3', 'maps', 1.1, 28.8, 'N', 'lock', 'R'],
].map(([from, to, x, z, direction, kind, hinge]) => {
  const [dx, dz] = bearings[direction];
  return {
    from,
    to,
    x,
    z,
    dx,
    dz,
    kind,
    right: hinge === 'R',
    locked: kind === 'lock' || kind === 'iron',
  };
});

export const SPIRE_WINDOWS = [];
function lights(room, direction, plane, ...stations) {
  const [dx, dz] = bearings[direction];
  const y = SPIRE_ROOMS.find((r) => r.id === room).elevation;
  const lancet = room === 'hall';
  for (const at of stations)
    SPIRE_WINDOWS.push({
      room,
      x: dx ? plane : at,
      z: dz ? plane : at,
      dx,
      dz,
      y,
      lancet,
      sill: lancet ? (dz ? 10.5 : 9.5) - y : 1.5,
      // The 1.26 m stock frame surrounds 0.8 m of clear glass.
      width: lancet ? 1.1 : 0.8,
      height: lancet ? 2.38 : 1,
    });
}
for (const room of ['receive', 'landing']) lights(room, 'S', 0, -3.8, 3.8);
lights('guestW', 'S', 0, -2.8);
lights('guestE', 'S', 0, 2.8);
lights('staff', 'W', -14, 8.69);
lights('cook', 'W', -14, 16.54);
lights('chapel', 'W', -14, 7.82, 10.36, 12.83);
lights('serve', 'W', -14, 16.54);
lights('ready', 'E', 14, 7.9);
lights('bunks', 'E', 14, 11.28);
lights('garden', 'E', 14, 20.5);
lights('salon', 'E', 14, 8.6, 12.64);
lights('dine', 'E', 14, 17.3);
lights('bed', 'E', 14, 8.65, 12.25);
lights('study', 'E', 14, 20.25);
for (const id of ['staff', 'chapel']) lights(id, 'S', 6, -12);
for (const id of ['salon', 'bed']) lights(id, 'S', 6, 12);
for (const id of ['garden', 'dine', 'study']) lights(id, 'N', 22, 12);
for (const id of ['sluice', 'clear']) lights(id, 'N', 26, -3.8);
for (const id of ['post', 'guard']) lights(id, 'N', 26, 3.8);
lights('hall', 'W', -6, 11.9, 15.9, 19.9);
lights('hall', 'N', 22, -3.8, 3.8);
for (const id of ['sw1', 'sw2', 'se1', 'se2', 'ne1', 'ne2', 'nw0', 'nw2']) {
  const [x, z] = SPIRE_DRUMS[id.slice(0, 2)];
  lights(id, x < 0 ? 'W' : 'E', x + Math.sign(x) * 2.72, z);
}
for (const id of ['audience', 'maps', 'c4']) lights(id, 'N', 31, 0);
lights('c0', 'E', 2.72, 28.4);
lights('c4', 'E', 2.72, 28.4);
lights('c4', 'W', -2.72, 28.4);
