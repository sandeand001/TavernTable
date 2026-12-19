// Minster Ward, study 01. All positions are in site metres, +Z north.
// Expand the enclosed plan, not the street, storey heights, fittings or apertures.
export const MINSTER_INSIDE = 1.5;
export const MINSTER_START = [65, -28];

const box = ([l, s, r, n]) => [
  [l, s],
  [r, s],
  [r, n],
  [l, n],
];
const axes = { N: [0, 1], E: [1, 0], S: [0, -1], W: [-1, 0] };
const wallSide = { N: 'south', E: 'east', S: 'north', W: 'west' };
const dimensions = (poly) => {
  const x = poly.map((p) => p[0]),
    z = poly.map((p) => p[1]);
  return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)];
};

// Cut one flat bay in the drum. At the central watch it faces the market,
// between (not into) the two curtains.
function drum(x, z, centre = false) {
  const points = Array.from({ length: 32 }, (_, i) => [
    2.85 * Math.cos((i * Math.PI) / 16),
    2.85 * Math.sin((i * Math.PI) / 16),
  ]);
  const gap = ([a, b]) => (centre ? (a - b) * Math.SQRT1_2 - 2.6 : b - 2.4);
  const outline = [];
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    const da = gap(a),
      db = gap(b);
    if (da <= 0) outline.push(a);
    if (da * db < 0) outline.push(a.map((u, j) => u + ((b[j] - u) * da) / (da - db)));
  }
  return outline.map(([u, v]) => [x + u, z + v]);
}

const nave = [
  [-46, -48],
  [-38, -48],
  [-38, -28],
  ...Array.from({ length: 13 }, (_, i) => [
    -42 + 3.5 * Math.cos((i * Math.PI) / 12),
    -27.8 + 3.5 * Math.sin((i * Math.PI) / 12),
  ]),
  [-46, -28],
];

const plots = [
  ['nave', 'L', 'minster-chapel-door', 'Minster', 'minster', 5, 'apse', nave],
  ['bell', 'L', 'tower--48--40', 'Belfry', 'bell', 12, 'pyramid', [-50.67, -42.67, -46, -37.33]],
  [
    'script',
    'L',
    'minster-scriptorium',
    'Scriptorium',
    'library',
    6,
    'slate',
    [-18, -48, -12, -32],
  ],
  ['rectory', 'L', 'minster-rectory', 'Rectory', 'rectory', 6, 'slate', [-12, -38, -4, -32]],
  ['pilgrim', 'L', 'pilgrim-hall', 'Pilgrim hall', 'pilgrim', 6, 'tile', [-50, -18, -42, -6]],
  ['soup', 'L', 'pilgrim-service', 'Pilgrim kitchen', 'pilgrim', 3, 'slate', [-42, -14, -36, -6]],
  ['school', 'L', 'minster-school', 'School', 'school', 6, 'slate', [-18, -24, -12, -12]],
  ['reader', 'L', 'school-reading-wing', 'Reading room', 'school', 3, 'tile', [-12, -18, -6, -12]],
  ['alms', 'L', 'minster-almshouse', 'Almshouse', 'alms', 6, 'tile', [-14, -12, -6, -8]],
  ['court', 'C', 'minster-town-hall', 'Town court', 'town', 8, 'slate', [8, -48, 20, -36]],
  ['clerk', 'C', 'town-chancery', 'Chancery', 'chancery', 6, 'slate', [20, -44, 24, -36]],
  [
    'civic',
    'C',
    'tower-14--36',
    'Council stair',
    'town',
    16,
    'pyramid',
    [11.33, -36, 16.67, -30.93],
  ],
  ['guild', 'C', 'guildhall', 'Guildhall', 'guild', 6, 'tile', [35, -41, 51, -33]],
  ['receive', 'C', 'guild-receiving', 'Receiving', 'guild', 3, 'slate', [41, -47, 51, -41]],
  ['market', 'C', 'market-hall', 'Market hall', 'market', 6, 'tile', [8, -24, 14, -12]],
  ['count', 'C', 'counting-house', 'Counting house', 'cash', 9, 'slate', [14, -16, 18, -8]],
  ['bake', 'C', 'bakehouse', 'Bakehouse', 'baker', 3, 'slate', [44, -24, 50, -14]],
  ['store', 'C', 'market-stores', 'Market stores', 'store', 3, 'tile', [36, -24, 42, -10]],
  ['hall', 'H', 'manor-great-hall', 'Great Hall', 'hall', 8, 'slate', [-42, 8, -30, 20]],
  ['hot', 'H', null, 'Hot kitchen', 'service', 4, 'tile', [-50, 8, -42, 16.4]],
  ['return', 'H', null, 'Buttery', 'service', 4, 'tile', [-50, 16.4, -42, 20]],
  ['solar', 'H', 'manor-solar', 'Household', 'family', 6, 'tile', [-30, 13, -22, 21]],
  ['house', 'H', 'tower-1-3.5', 'Manor stair', 'family', 16, 'cone', drum(-26, 10.6)],
  ['bulk', 'H', 'manor-kitchen', 'Bulk kitchen', 'bulk', 3, 'slate', [-48, 35, -42, 47]],
  ['laundry', 'H', 'manor-laundry', 'Laundry', 'bulk', 3, 'tile', [-42, 35, -34, 41]],
  ['guest', 'H', 'guest-chambers', 'Guest mews', 'mews', 9, 'slate', [-15, 14, -3, 20]],
  ['staff', 'H', 'servants-wing', 'Attendants', 'mews', 3, 'tile', [-9, 8, -3, 14]],
  ['loom', 'H', 'weaving-house', 'Weaving house', 'weaver', 6, 'tile', [-32, 38, -28, 48]],
  ['grain', 'K', 'raised-granary', 'Granary', 'grain', 6, 'slate', [10, 8, 16, 22]],
  ['forge', 'K', 'smithy', 'Smithy', 'forge', 4, 'battlement', [34, 8, 42, 20]],
  ['arms', 'K', 'armourer', 'Armourer', 'forge', 6, 'tile', [42, 12, 48, 20]],
  ['cart', 'K', 'cartwright', 'Cartwright', 'cart', 6, 'tile', [34, 36, 42, 48]],
  ['parts', 'K', 'cartwright-store', 'Parts store', 'cart', 3, 'tile', [42, 42, 50, 48]],
  ['watch', 'K', 'tower-50-43', 'Craft watch', 'watch', 12, 'battlement', drum(48, 39.6)],
  ['guard', 'K', 'ready-guard', 'Ready guard', 'guard', 6, 'tile', [8, 34, 14, 46]],
  ['hub', 'X', 'tower-0-0', 'Central watch', 'hub', 20.2, 'battlement', drum(0, 0, true)],
];
export const MINSTER_PLOTS = plots.map(([id, letter, key, name, group, rise, roof, extent]) => {
  const poly = Array.isArray(extent[0]) ? extent : box(extent);
  return { id, letter, key, name, group, rise, roof, poly, box: dimensions(poly) };
});
const byHost = new Map(MINSTER_PLOTS.map((p) => [p.id, p]));

// Each list comprises just the zones sharing a continuous floor. A three-metre
// timber range is never joined to an adjacent four-metre watch landing.
const ground = [
  ['nave'],
  ['bell'],
  ['script'],
  ['rectory'],
  ['pilgrim', 'soup'],
  ['school', 'reader'],
  ['alms'],
  ['court', 'civic'],
  ['clerk'],
  ['guild', 'receive'],
  ['market'],
  ['count'],
  ['bake'],
  ['store'],
  ['hall'],
  ['hot', 'return'],
  ['solar', 'house'],
  ['bulk', 'laundry'],
  ['guest', 'staff'],
  ['loom'],
  ['grain'],
  ['forge', 'arms'],
  ['cart', 'parts', 'watch'],
  ['guard'],
  ['hub'],
];
const upper = [
  [3, 'script', 'rectory'],
  [3, 'school', 'alms'],
  [3, 'pilgrim'],
  [3, 'market', 'count'],
  [3, 'guild'],
  [3, 'clerk'],
  [3, 'solar'],
  [3, 'guest'],
  [3, 'loom'],
  [3, 'grain'],
  [3, 'arms'],
  [3, 'cart'],
  [3, 'guard'],
  [4, 'court', 'civic'],
  [4, 'house'],
  [4, 'hub'],
  [4, 'bell'],
  [4, 'watch'],
  [6, 'count'],
  [6, 'guest'],
  [8, 'civic'],
  [8, 'house'],
  [8, 'hub'],
  [8, 'bell'],
  [8, 'watch'],
  [12, 'civic'],
  [12, 'house'],
  [12, 'hub'],
  [16, 'hub'],
];
const rooms = {
  nave: 'Nave and sanctuary',
  bell: 'Bell stair',
  court: 'Public court',
  civic: 'Tower stair',
  pilgrim: 'Pilgrim refectory',
  count: 'Tellers',
  return: 'Buttery and wash',
  guest: 'Guest reception',
  staff: 'Servants',
  watch: 'Watch stair',
  house: 'House watch',
  hub: 'Council watch',
  alms3: 'Quiet ward',
  clerk3: 'Registrar',
  count3: 'Counting clerks',
  grain3: 'Grain loft',
  arms3: 'Issue and fit',
  cart3: 'Foreman',
  bell4: 'Rope landing',
  bell8: 'Alarm bell',
  watch4: 'Yard guard',
  watch8: 'Craft lookout',
  civic4: 'Council stair',
  civic8: 'Record guard',
  civic12: 'Civic watch',
  house4: 'House guard',
  house8: 'Relief',
  house12: 'Manor watch',
  hub4: 'Duty clerk',
  hub8: 'Signal stores',
  hub12: 'Map room',
  hub16: 'Lookout',
};
const guestFloor = (h) => [
  ['inn' + h, h === 3 ? 'Sitting gallery' : 'Linen gallery', -15, 14, -3, 16.55],
  ['west' + h, h === 3 ? 'Guest suite' : 'Attendants', -15, 16.55, -9, 20],
  ['east' + h, h === 3 ? 'Guest pair' : 'Household', -9, 16.55, -3, 20],
];
const partitions = {
  school: [
    ['school', 'Schoolroom', -18, -24, -12, -15.8],
    ['landing', 'School stair', -18, -15.8, -12, -12],
  ],
  solar: [
    ['solar', 'Sitting room', -30, 13, -22, 17],
    ['dine', 'Private dining', -30, 17, -22, 21],
  ],
  script3: [
    ['sWalk', 'Library gallery', -14.7, -48, -12, -32],
    ['sRef', 'Reference', -18, -48, -14.7, -40],
    ['sCat', 'Archivist', -18, -40, -14.7, -32],
  ],
  rectory3: [
    ['rStudy', 'Book room', -12, -38, -8.8, -32],
    ['rBed', 'Rector', -8.8, -38, -4, -32],
  ],
  pilgrim3: [
    ['pWalk', 'Wash landing', -44.7, -18, -42, -6],
    ['p1', 'Pilgrims I', -50, -18, -44.7, -12],
    ['p2', 'Pilgrims II', -50, -12, -44.7, -6],
  ],
  school3: [
    ['tWalk', 'Stair and library', -14.7, -24, -12, -12],
    ['tStudy', 'Lessons', -18, -24, -14.7, -18],
    ['tBooks', 'Reading', -18, -18, -14.7, -12],
  ],
  court4: [
    ['cWalk', 'Council lobby', 8, -38.8, 20, -36],
    ['council', 'Council', 8, -48, 15.5, -38.8],
    ['dispatch', 'Burgess clerks', 15.5, -48, 20, -38.8],
  ],
  guild3: [
    ['gWalk', 'Meeting gallery', 35, -41, 51, -38.3],
    ['masters', 'Guild council', 35, -38.3, 44, -33],
    ['gClerk', 'Master and dispatch', 44, -38.3, 51, -33],
  ],
  market3: [
    ['mWalk', 'Clerks', 11.3, -24, 14, -12],
    ['weights', 'Weights', 8, -24, 11.3, -18],
    ['accounts', 'Accounts', 8, -18, 11.3, -12],
  ],
  count6: [
    ['cash6', 'Private rolls', 14, -12.8, 18, -8],
    ['keeper', 'Keeper', 14, -16, 18, -12.8],
  ],
  solar3: [
    ['dress', 'Dressing', -30, 13, -22, 15.85],
    ['lord', 'Lord and lady', -30, 15.85, -24.8, 21],
    ['child', 'Family', -24.8, 15.85, -22, 21],
  ],
  guest3: guestFloor(3),
  guest6: guestFloor(6),
  loom3: [
    ['patterns', 'Patterns', -32, 38, -28, 43.6],
    ['weaver', 'Weaver', -32, 43.6, -28, 48],
  ],
  guard3: [
    ['guard3', 'Relief beds', 8, 34, 14, 42.1],
    ['wash', 'Wash and kit', 8, 42.1, 14, 46],
  ],
};
const keyAt = (host, h) => host + (h || '');
export const MINSTER_FLOORS = [...ground.map((hosts) => [0, ...hosts]), ...upper].map(
  ([h, ...hosts]) => {
    const id = keyAt(hosts[0], h);
    const elevation = h + (hosts[0] === 'hub' ? 0.2 : 0);
    const zones = hosts.flatMap((host) => {
      const plot = byHost.get(host);
      const key = keyAt(host, h);
      const parts = partitions[key] ?? [[key, rooms[key] ?? plot.name]];
      return parts.map(([zone, name, ...extent]) => ({
        host,
        id: zone,
        name,
        poly: extent.length ? box(extent) : plot.poly,
      }));
    });
    return { id, hosts, elevation, zones };
  }
);

const seams = [
  ['bell', 'nave', -46, -40, 'E', 'lock', true, -1],
  ['script', 'rectory', -12, -35.7, 'E', 'lock'],
  ['pilgrim', 'soup', -42, -11, 'E'],
  ['school', 'reader', -12, -16.86, 'E'],
  ['school', 'landing', -15.4, -15.8, 'N', 'plain', false],
  ['landing', 'alms', -13, -12, 'N'],
  ['reader', 'alms', -8, -12, 'N', 'lock', false],
  ['sRef', 'sWalk', -14.7, -44.2, 'E', 'lock', false],
  ['sCat', 'sWalk', -14.7, -37, 'E', 'lock', false],
  ['sWalk', 'rStudy', -12, -36.65, 'E', 'lock'],
  ['rStudy', 'rBed', -8.8, -34.5, 'E', 'lock'],
  ['p1', 'pWalk', -44.7, -15, 'E', 'plain', false],
  ['p2', 'pWalk', -44.7, -9.9, 'E', 'plain', false],
  ['tStudy', 'tWalk', -14.7, -20.6, 'E', 'plain', false],
  ['tBooks', 'tWalk', -14.7, -16.4, 'E', 'plain', false],
  ['tWalk', 'alms3', -13.1, -12, 'N', 'lock'],
  ['court', 'clerk', 20, -40.3, 'E', 'lock'],
  ['court', 'civic', 14, -36, 'N', 'lock', false],
  ['cWalk', 'civic4', 14, -36, 'N', 'arch'],
  ['council', 'cWalk', 12, -38.8, 'N', 'plain', false],
  ['dispatch', 'cWalk', 17.7, -38.8, 'N', 'plain', false],
  ['receive', 'guild', 45.1, -41, 'N', 'lock', false],
  ['gWalk', 'masters', 40, -38.3, 'N'],
  ['gWalk', 'gClerk', 45.4, -38.3, 'N'],
  ['market', 'count', 14, -14.35, 'E', 'lock'],
  ['weights', 'mWalk', 11.3, -21, 'E', 'plain', false],
  ['accounts', 'mWalk', 11.3, -16, 'E', 'plain', false],
  ['mWalk', 'count3', 14, -15, 'E', 'lock'],
  ['keeper', 'cash6', 16, -12.8, 'N', 'lock', false],
  ['hot', 'hall', -42, 14.7, 'E', 'lock', false],
  ['return', 'hall', -42, 18.3, 'E', 'lock', false],
  ['hot', 'return', -44.45, 16.4, 'N', 'arch'],
  ['hall', 'solar', -30, 14.7, 'E', 'lock'],
  ['solar', 'dine', -26, 17, 'N'],
  ['house', 'solar', -26.25, 13, 'N', 'lock', false, -1],
  ['dress', 'lord', -27.6, 15.85, 'N', 'lock'],
  ['dress', 'child', -23.7, 15.85, 'N'],
  ['bulk', 'laundry', -42, 38.2, 'E'],
  ['staff', 'guest', -6.7, 14, 'N', 'lock', false],
  ...[3, 6].flatMap((h) => [
    ['inn' + h, 'west' + h, -12.8, 16.55, 'N', 'lock'],
    ['inn' + h, 'east' + h, -7.35, 16.55, 'N', 'lock'],
  ]),
  ['patterns', 'weaver', -30, 43.6, 'N', 'lock'],
  ['forge', 'arms', 42, 15.5, 'E'],
  ['cart', 'parts', 42, 45, 'E', 'lock'],
  ['watch', 'parts', 48, 42, 'N', 'lock', false, -1],
  ['guard3', 'wash', 11, 42.1, 'N', 'plain', false],
];

export const MINSTER_JOINS = seams.map(
  ([a, b, x, z, direction, kind = 'plain', inB = true, hinge = 1]) => {
    const [dx, dz] = axes[direction];
    return { a, b, x, z, dx, dz, inB, hinge, locked: kind === 'lock', arch: kind === 'arch' };
  }
);

const streets = [
  ['nave', 'S', -42, 'pair'],
  ['nave', 'E', -40],
  ['bell', 'S', -48.4, 'lock'],
  ['script', 'S', -15],
  ['rectory', 'S', -7, 'lock'],
  ['pilgrim', 'S', -45],
  ['soup', 'S', -39, 'lock'],
  ['school', 'S', -15],
  ['reader', 'S', -9],
  ['alms', 'W', -10],
  ['court', 'S', 14, 'pair'],
  ['clerk', 'S', 22, 'lock'],
  ['civic', 'E', -33.35, 'lock'],
  ['guild', 'W', -38],
  ['receive', 'W', -44, 'lock'],
  ['market', 'S', 11],
  ['market', 'E', -20],
  ['count', 'S', 16],
  ['bake', 'S', 47],
  ['store', 'S', 39, 'lock'],
  ['hall', 'N', -36, 'pair'],
  ['return', 'N', -46, 'lock'],
  ['solar', 'E', 16.03, 'lock'],
  ['bulk', 'S', -45, 'lock'],
  ['laundry', 'S', -39.4, 'lock'],
  ['guest', 'W', 17],
  ['staff', 'W', 11, 'lock'],
  ['loom', 'S', -30],
  ['grain', 'S', 13, 'lock'],
  ['grain', 'E', 16, 'lock'],
  ['forge', 'S', 39],
  ['arms', 'S', 45],
  ['cart', 'S', 39],
  ['parts', 'S', 44, 'lock'],
  ['guard', 'S', 11, 'lock'],
];

// Each pair is a face and its coordinate along the wall. The optional third
// value is the high sill, above the occupied floor rather than the street.
const glazing = {
  nave: [
    ['W', -33.5],
    ['W', -45, 3.1],
    ['W', -35.5, 3.1],
    ['W', -30, 3.1],
    ['E', -32.5, 3.1],
    ['E', -30, 3.1],
  ],
  bell: [['W', -40.00333]],
  bell4: [['W', -40.00333]],
  bell8: [
    ['N', -48.33667],
    ['S', -48.33667],
  ],
  script: [
    ['W', -39.5],
    ['E', -40.5],
    ['S', -16.66667],
  ],
  rectory: [
    ['E', -35],
    ['S', -9],
  ],
  pilgrim: [
    ['W', -12],
    ['S', -47],
    ['N', -44.5],
  ],
  soup: [['E', -8]],
  school: [
    ['W', -17.83333],
    ['S', -13.33333],
  ],
  reader: [['E', -14.5]],
  alms: [
    ['N', -8],
    ['N', -12.5],
  ],
  sWalk: [['E', -39]],
  sRef: [['W', -44]],
  sCat: [['W', -36]],
  rStudy: [['S', -10]],
  rBed: [
    ['E', -35],
    ['N', -5.13333],
  ],
  pWalk: [['E', -15]],
  p1: [
    ['W', -15],
    ['S', -46.33333],
  ],
  p2: [
    ['W', -9],
    ['N', -46.33333],
  ],
  tStudy: [['W', -20.5]],
  alms3: [
    ['N', -10.16667],
    ['E', -10.5],
  ],
  court: [
    ['W', -42],
    ['S', 12],
    ['E', -45],
    ['S', 16],
  ],
  clerk: [['E', -39.5]],
  civic: [['N', 14.83]],
  guild: [
    ['N', 43],
    ['E', -37.5],
    ['W', -36],
  ],
  receive: [['S', 49]],
  market: [
    ['W', -18],
    ['S', 12.66667],
    ['W', -15.33333],
  ],
  count: [['E', -14]],
  bake: [
    ['W', -20.5],
    ['E', -20.5],
  ],
  store: [
    ['N', 38.5],
    ['E', -18.5],
  ],
  council: [
    ['W', -43.5],
    ['S', 11.5],
    ['W', -46.16667],
  ],
  dispatch: [
    ['E', -45],
    ['S', 17.5],
  ],
  clerk3: [['E', -40]],
  gWalk: [['S', 40]],
  masters: [
    ['N', 39.5],
    ['W', -35.13333],
  ],
  gClerk: [['N', 47.5]],
  weights: [['W', -19.5]],
  accounts: [['W', -13.5]],
  count3: [['E', -12]],
  cash6: [['N', 16]],
  keeper: [['E', -15]],
  civic4: [['E', -33.5]],
  civic8: [
    ['W', -33.5],
    ['E', -33.5],
  ],
  civic12: [
    ['E', -33.5],
    ['N', 14.83],
  ],
  hall: [
    ['N', -39],
    ['N', -32.83333],
    ['E', 12.16667],
    ['N', -39.75, 5.7],
    ['N', -36, 5.7],
    ['N', -32.25, 5.7],
    ['S', -39.75, 5.7],
    ['S', -32.25, 5.7],
  ],
  hot: [['S', -44]],
  solar: [['E', 14.33333]],
  dine: [['E', 17.83333]],
  bulk: [
    ['W', 40],
    ['W', 44.5],
  ],
  laundry: [
    ['S', -37.5],
    ['N', -36.16667],
  ],
  guest: [
    ['N', -9],
    ['S', -12],
  ],
  staff: [
    ['S', -7],
    ['W', 12.66667],
  ],
  loom: [['W', 41]],
  lord: [['N', -27.5]],
  child: [['E', 18.35]],
  west3: [['N', -11.83333]],
  east3: [['N', -5.83333]],
  west6: [['N', -11.83333]],
  east6: [['N', -5.83333]],
  patterns: [['E', 41]],
  weaver: [
    ['E', 45.76667],
    ['W', 45.43333],
  ],
  forge: [
    ['W', 13],
    ['W', 15.5],
  ],
  arms: [['E', 16.5]],
  cart: [
    ['N', 38],
    ['W', 41.5],
  ],
  parts: [
    ['N', 45],
    ['E', 43],
  ],
  guard: [
    ['E', 40],
    ['W', 37.5],
  ],
  grain3: [['N', 14]],
  arms3: [
    ['E', 16],
    ['N', 45],
  ],
  cart3: [
    ['S', 38],
    ['W', 43],
    ['E', 38.5],
  ],
  guard3: [
    ['E', 39],
    ['E', 36.5],
  ],
  house4: [['E', 10.6]],
  house8: [['W', 10.6]],
  house12: [
    ['E', 10.6],
    ['W', 10.6],
  ],
  watch4: [['W', 39.6]],
  watch8: [
    ['E', 39.6],
    ['W', 39.6],
  ],
  hub8: [['N', 0]],
  hub12: [
    ['N', 0],
    ['W', 0],
  ],
  hub16: [
    ['E', 0],
    ['N', 0],
    ['W', 0],
  ],
};

function bay(room, face, along, window, mode, index) {
  const floor = MINSTER_FLOORS.find((f) => f.zones.some((zone) => zone.id === room));
  const { host } = floor.zones.find((zone) => zone.id === room);
  const [l, s, r, n] = byHost.get(host).box;
  const [dx, dz] = axes[face];
  const slit = window && ['house', 'watch', 'hub'].includes(host);
  const high = window && typeof mode === 'number';
  const grand = !window && mode === 'pair';
  return {
    tag: `${room}-${window ? 'window' : 'entry'}-${index}`,
    room,
    host,
    floor: floor.id,
    x: dx ? (dx < 0 ? l : r) - dx * (slit ? 0.03 : 0) : along,
    z: dz ? (dz < 0 ? s : n) - dz * (slit ? 0.03 : 0) : along,
    y: floor.elevation,
    dx,
    dz,
    side: wallSide[face],
    window,
    high,
    slit,
    grand,
    locked: mode === 'lock',
    width: window ? (slit ? 0.9 : high ? 1.1 : 1.26) : grand ? 2.22 : 1.68,
    height: window ? (slit ? 1.25 : 1.46) : grand ? 2.8 : 2.42,
    sill: window ? (high ? mode : slit ? 1.1 : 0.94) : 0,
  };
}
const bays = Object.entries(glazing).flatMap(([id, windows]) =>
  windows.map(([face, along, y], i) => bay(id, face, along, true, y, i))
);
export const MINSTER_HUB_WINDOWS = bays.filter((b) => b.host === 'hub');
export const MINSTER_OPENINGS = [
  ...streets.map(([id, face, along, kind], i) => bay(id, face, along, false, kind, i)),
  ...bays.filter((b) => b.host !== 'hub'),
];

// The entry alternates across the shaft on successive flights. MU6 is the
// belfry ladder, kept at the original pose rather than replaced with a spiral.
const wells = [
  [1, ['hub', 'hub4', 'hub8', 'hub12', 'hub16'], 0, 0, 'E'],
  [5, ['bell', 'bell4'], -48.1, -38.62, 'W'],
  [7, ['civic', 'civic4', 'civic8', 'civic12'], 14, -33.5, 'W'],
  [10, ['house', 'house4', 'house8', 'house12'], -26, 10.6, 'W'],
  [13, ['watch', 'watch4', 'watch8'], 48, 39.6, 'W'],
  [15, ['script', 'sWalk'], -12.82, -34, 'S'],
  [16, ['pilgrim', 'pWalk'], -42.82, -8, 'S'],
  [17, ['landing', 'tWalk'], -13.91, -13.9, 'S'],
  [18, ['clerk', 'clerk3'], 20.86, -41.97, 'N'],
  [19, ['guild', 'gWalk'], 48.7, -40.17, 'W'],
  [20, ['market', 'mWalk'], 13.17, -17.4, 'S'],
  [21, ['solar', 'dress'], -23.96, 13.84, 'W'],
  [22, ['guest', 'inn3', 'inn6'], -5.35, 14.8, 'W'],
  [23, ['loom', 'patterns'], -30, 40.7, 'W'],
  [24, ['grain', 'grain3'], 14.62, 19.8, 'S'],
  [25, ['arms', 'arms3'], 46.6, 17.7, 'S'],
  [26, ['cart', 'cart3'], 39.84, 46.6, 'W'],
  [27, ['guard', 'wash'], 12.65, 44.05, 'S'],
  [28, ['count3', 'cash6'], 17.1, -10.35, 'S'],
];
export const MINSTER_SPIRALS = wells.flatMap(([number, stack, x, z, entry]) =>
  stack.slice(1).map((upper, i) => {
    const [dx, dz] = axes[entry];
    return {
      lower: stack[i],
      upper,
      point: [x, z],
      id: `MU${number === 22 && i ? 29 : number + i}`,
      yaw: Math.atan2(dz, -dx) + i * Math.PI,
      sharedLanding: i > 0,
    };
  })
);

// Road, patrol and lookout levels have different floor datums. The diagonal
// entrance is on the short chord between the two runs of curtain.
export const MINSTER_HUB_DOORS = [
  [Math.SQRT1_2, -Math.SQRT1_2, 'north'],
  [1, 0, 'east'],
  [0, 1, 'south'],
  [-1, 0, 'west'],
  [0, -1, 'north'],
].map(([dx, dz, side], i) => {
  const room = i ? 'hub4' : 'hub';
  const reach = i ? 2.82 : 2.6;
  return {
    tag: `${room}-entry-${i}`,
    room,
    host: 'hub',
    floor: room,
    dx,
    dz,
    side,
    x: dx * reach,
    z: dz * reach,
    y: i ? 4.2 : 0.2,
    locked: !i,
    grand: false,
    width: i ? 1.2 : 1.68,
    height: i ? 2.15 : 2.42,
  };
});

export const MINSTER_SHAFTS = [
  ['A', 'b1', 'nave', -44.1, -45.7, 'W', 0, 'Crypt'],
  ['B', 'b1', 'receive', 49, -43, 'E', 0, 'Receiving cellar'],
  ['C', 'b1', 'bulk', -43.6, 41, 'N', 0, 'Provision cellar'],
  ['D', 'b1', 'street', 31, 30, 'E', 0, 'Craft yard'],
  ['E', 'b1', 'street', 64.5, 40.5, 'E', 0, 'Service outlet'],
  ['craft', 'watch8', 'street', 48, 39.6, 'E', 12.2, 'Craft watch roof'],
  ['crown', 'hub16', 'street', 0, 0, 'W', 20.2, 'Central watch roof'],
].map(([id, lower, upper, x, z, side, deck, name]) => {
  const [dx, dz] = axes[side];
  const floor = (zone) => MINSTER_FLOORS.find((f) => f.zones.some((r) => r.id === zone));
  const bottom = floor(lower);
  return {
    id,
    lower,
    upper,
    point: [x, z],
    dx,
    dz,
    deck,
    name,
    lowerFloor: bottom?.id ?? lower,
    upperFloor: floor(upper)?.id ?? upper,
    rise: deck - (bottom?.elevation ?? -4),
    yaw: Math.atan2(-dz, dx),
  };
});
