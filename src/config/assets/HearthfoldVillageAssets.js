export const HEARTHFOLD_VILLAGE_SUPPORT = Object.freeze({
  storehouse: Object.freeze({
    version: 'hearthfold-receiving-storehouse-v1',
    name: 'Storehouse',
    length: 12,
    width: 10,
    heightFeet: 10,
    origin: Object.freeze({ x: 0, z: 3 }),
    mode: 'separate',
    doorU: 6.1 / 12,
    doorWidth: 2.34,
    doorHeight: 8,
  }),
  covered: Object.freeze({
    version: 'hearthfold-rotunda-shrine-v1',
    name: 'Columned Rotunda Shrine',
    length: 7.3,
    width: 7.3,
    heightFeet: 15,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: 'open',
  }),
  shrine: Object.freeze({
    version: 'hearthfold-apsidal-shrine-v1',
    name: 'Apsidal Neighborhood Shrine',
    length: 7.72,
    width: 8,
    heightFeet: 30,
    floorMetres: 0.21,
    origin: Object.freeze({ x: 1.86, z: 0 }),
    mode: 'separate',
    doorU: 2 / 7.72,
    doorWidth: 2.08,
    doorHeight: (2.26 * 10) / 3,
  }),
  wayside: Object.freeze({
    version: 'hearthfold-cairn-altar-v1',
    name: 'Ribboned Cairn Wayside Altar',
    length: 3,
    width: 3,
    heightFeet: 10,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: 'open',
  }),
  watch: Object.freeze({
    version: 'hearthfold-native-watch-post-v1',
    name: 'Stone and Timber Watch Post',
    length: 3.2,
    width: 3.2,
    heightFeet: 30,
    floorMetres: 0.1749,
    origin: Object.freeze({ x: 0.6718028, z: -0.292044 }),
    mode: 'separate',
    doorU: 0.53125,
    doorWidth: 1,
    doorHeight: ((1.953 - 0.1749) * 10) / 3,
    deckMetres: 5.810849666595459,
  }),
  lookout: Object.freeze({
    version: 'hearthfold-palisade-lookout-v1',
    name: 'Palisade Lookout',
    length: 4,
    width: 3,
    heightFeet: 25,
    origin: Object.freeze({ x: 0, z: -0.8 }),
    mode: 'open',
    deckMetres: 4.2,
  }),
  checkpoint: Object.freeze({
    version: 'hearthfold-gate-checkpoint-v1',
    name: 'Gate and Shelter Checkpoint',
    length: 12,
    width: 8,
    heightFeet: 10,
    origin: Object.freeze({ x: 0, z: 0 }),
    mode: 'open',
  }),
});

export const HEARTHFOLD_VILLAGE_SUPPORT_VERSIONS = Object.freeze(
  Object.values(HEARTHFOLD_VILLAGE_SUPPORT).map(({ version }) => version)
);

export function getHearthfoldVillageSupport(spec) {
  return Object.values(HEARTHFOLD_VILLAGE_SUPPORT).find(
    ({ version }) => version === spec?.appearance?.kit
  );
}

export function hearthfoldVillageNativeLevels(spec) {
  const profile = getHearthfoldVillageSupport(spec);
  return profile?.deckMetres
    ? [
        {
          id: 1,
          elevationFeet: ((profile.deckMetres - (profile.floorMetres ?? 0)) * 10) / 3,
          openings: [],
        },
      ]
    : [];
}

export const HEARTHFOLD_CARGO_PLANKS = Object.freeze(
  Array.from({ length: 8 }, (_, row) =>
    Object.freeze([1, 2, 3, 4].map((quarters) => `hearthfold-cargo-plank-${row}-${quarters}`))
  )
);

export const HEARTHFOLD_VILLAGE_KIT = Object.freeze({
  cargoDoor: 'hearthfold-cargo-loading-door-wall',
  cargoFloor: 'hearthfold-cargo-interior-floor',
  hoist: 'hearthfold-cargo-gable-hoist',
  rotunda: 'hearthfold-rotunda-source',
  rotundaBase: 'hearthfold-rotunda-colonnade',
  rotundaRoof: 'hearthfold-rotunda-dome',
  cairn: 'hearthfold-ribboned-cairn',
  apse: 'hearthfold-apse-source',
  apseWall: 'hearthfold-apse-sanctuary',
  apseRoof: 'hearthfold-apse-roof',
  watch: 'hearthfold-watchtower-source',
  watchRoofless: 'hearthfold-watchtower-roofless',
  watchRoof: 'hearthfold-watchtower-roof',
  lookout: 'hearthfold-palisade-lookout-source',
  lookoutRoofless: 'hearthfold-palisade-lookout-roofless',
  lookoutRoof: 'hearthfold-palisade-lookout-roof',
  gate: 'hearthfold-palisade-gate-source',
  gateFrame: 'hearthfold-palisade-gate-frame',
  palisade: 'hearthfold-palisade-wall',
  canopy: 'hearthfold-checkpoint-canopy',
  campTable: 'hearthfold-camp-folding-table',
  campChair: 'hearthfold-camp-officer-chair',
  campaignChest: 'hearthfold-camp-campaign-chest',
  roadSign: 'hearthfold-camp-road-sign',
  hitchingPost: 'hearthfold-camp-hitching-post',
  tarp: 'hearthfold-camp-covered-supplies',
  bench: 'hearthfold-outdoor-plank-bench',
  offering: 'hearthfold-tripod-offering-bowl',
  cargoMainWest: 'hearthfold-cargo-valley-main-west',
  cargoMainEast: 'hearthfold-cargo-valley-main-east',
  cargoHeadEast: 'hearthfold-cargo-valley-head-east',
  cargoHeadWest: 'hearthfold-cargo-valley-head-west',
  cargoRidge: 'hearthfold-cargo-joining-ridge',
  apseShoulderNorth: 'hearthfold-apse-shoulder-north',
  apseShoulderSouth: 'hearthfold-apse-shoulder-south',
  apseJoiningGable: 'hearthfold-apse-joining-gable',
});

const source = (id, model, sourcePack, kind = 'construction-piece') => ({
  id,
  source: model,
  path: `assets/protected/${id}.ttasset`,
  sourcePack,
  kind,
});
const derivative = (id, original, options) => ({
  ...original,
  id,
  protectedAssetId: original.id,
  geometrySource: original.id,
  ...options,
});
const K = HEARTHFOLD_VILLAGE_KIT;
const rotunda = source(K.rotunda, 'HF_Tmp_Temple_Rotunda_Open_01', 'hearthfold-temple-graveyard');
const apse = source(K.apse, 'HF_Tmp_Chapel_Apse_Round_01', 'hearthfold-temple-graveyard');
const watch = source(K.watch, 'HF_Vil_Building_Watchtower_01', 'hearthfold-village');
const lookout = source(
  K.lookout,
  'HF_Cmp_Palisade_Lookout_Tower_01',
  'hearthfold-camps-siege-travel'
);
const gate = source(K.gate, 'HF_Cmp_Palisade_Gate_01', 'hearthfold-camps-siege-travel');
const eave = source(
  'hearthfold-log-home-slate-eave',
  'HF_Mod_Roof_Slate_Slope_Eave_2m_01',
  'hearthfold-modular-building'
);
const ridge = source(
  'hearthfold-log-home-slate-ridge',
  'HF_Mod_Roof_Slate_Ridge_2m_01',
  'hearthfold-modular-building'
);
const chapelWall = source(
  'hearthfold-chapel-wall',
  'HF_Tmp_Chapel_Wall_Plain_01',
  'hearthfold-temple-graveyard'
);
const chapelGable = source(
  'hearthfold-chapel-rose-gable',
  'HF_Tmp_Chapel_Gable_Rose_01',
  'hearthfold-temple-graveyard'
);
const timberFloor = source(
  'hearthfold-cottage-floor',
  'HF_Mod_Floor_Storey_Timber_2x2_01',
  'hearthfold-modular-building'
);
const plane = (x, z, distance) => ({ normal: { x, y: 0, z }, distance });
const watchDoor = Object.freeze({
  minX: 0.13,
  maxX: 0.642,
  minY: 0,
  maxY: 0.987,
  minZ: 0.51,
  maxZ: 0.65,
});
const cargoPlankSurface = {
  meshClipY: { side: 'above', height: 0 },
  // Raised nail heads must not be collapsed onto the plank faces.
  meshComponentExclusions: [{ minX: 0, maxX: 1, minY: 0, maxY: 0.01, minZ: -1, maxZ: 0 }],
  flattenGround: true,
  flattenTopFacesOnly: true,
};

export const HEARTHFOLD_VILLAGE_ASSETS = Object.freeze(
  [
    source(K.cargoDoor, 'HF_Mod_Wall_Timber_DoorBarn_4m_01', 'hearthfold-modular-building'),
    source(K.hoist, 'HF_Mod_Gable_HoistBeam_01', 'hearthfold-modular-building'),
    derivative(K.cargoFloor, timberFloor, cargoPlankSurface),
    ...HEARTHFOLD_CARGO_PLANKS.flatMap((keys, row) =>
      keys.map((id, width) =>
        derivative(id, timberFloor, {
          ...cargoPlankSurface,
          meshClipPlanes: [
            plane(1, 0, (width + 1) / 4),
            plane(0, 1, -row / 8),
            plane(0, -1, (row + 1) / 8),
          ],
          meshOffsetZ: row / 8,
        })
      )
    ),
    rotunda,
    derivative(K.rotundaBase, rotunda, { meshClipY: { side: 'below', height: 1.96 } }),
    derivative(K.rotundaRoof, rotunda, { meshClipY: { side: 'above', height: 1.96 } }),
    source(K.cairn, 'HF_Tmp_Shrine_Cairn_Ribbons_01', 'hearthfold-temple-graveyard'),
    apse,
    derivative(K.apseWall, apse, { meshClipY: { side: 'below', height: 2.39 } }),
    derivative(K.apseRoof, apse, { meshClipY: { side: 'above', height: 2.39 } }),
    watch,
    derivative(K.watchRoofless, watch, {
      meshComponentExclusions: [watchDoor],
      meshClipY: { side: 'below', height: 3.8765 },
    }),
    derivative(K.watchRoof, watch, { meshClipY: { side: 'above', height: 3.8765 } }),
    lookout,
    derivative(K.lookoutRoofless, lookout, { meshClipY: { side: 'below', height: 3.1 } }),
    derivative(K.lookoutRoof, lookout, { meshClipY: { side: 'above', height: 3.1 } }),
    gate,
    derivative(K.gateFrame, gate, {
      meshComponentExclusions: [
        { minX: -0.76, maxX: 0.76, minY: 0, maxY: 1.51, minZ: -0.35, maxZ: 0.3 },
      ],
    }),
    source(K.palisade, 'HF_Cmp_Palisade_Wall_01', 'hearthfold-camps-siege-travel'),
    source(K.canopy, 'HF_Mkt_Awning_Frame_Green_01', 'hearthfold-market'),
    ...[
      [K.campTable, 'HF_Cmp_Table_Folding_Camp_01'],
      [K.campChair, 'HF_Cmp_Chair_Folding_Officer_01'],
      [K.campaignChest, 'HF_Cmp_Chest_Campaign_01'],
      [K.roadSign, 'HF_Cmp_Sign_Board_Stake_01'],
      [K.hitchingPost, 'HF_Cmp_Hitching_Post_01'],
      [K.tarp, 'HF_Cmp_Supply_Pile_Tarp_01'],
    ].map(([id, model]) => source(id, model, 'hearthfold-camps-siege-travel', 'furniture')),
    source(K.bench, 'HF_Fur_Bench_Plank_01', 'hearthfold-furniture-interior', 'furniture'),
    source(
      K.offering,
      'HF_Tmp_Offering_Bowl_Tripod_01',
      'hearthfold-temple-graveyard',
      'furniture'
    ),
    derivative(K.cargoMainWest, eave, { meshClipPlanes: [plane(1, 1, 0)] }),
    derivative(K.cargoMainEast, eave, { meshClipPlanes: [plane(-1, 1, -1)] }),
    derivative(K.cargoHeadEast, eave, {
      meshClipPlanes: [plane(1, 1, 0), plane(1, -1, 2)],
    }),
    derivative(K.cargoHeadWest, eave, {
      meshClipPlanes: [plane(-1, -1, 1), plane(-1, 1, -1)],
    }),
    derivative(K.cargoRidge, ridge, {
      meshClipPlanes: [plane(1, 1, 1), plane(1, -1, 1), plane(1, 0, 0.875)],
    }),
    derivative(K.apseShoulderNorth, chapelWall, { meshClipPlanes: [plane(-1, 0, -0.45)] }),
    derivative(K.apseShoulderSouth, chapelWall, { meshClipPlanes: [plane(1, 0, -0.45)] }),
    derivative(K.apseJoiningGable, chapelGable, {
      meshClipY: { side: 'above', height: 2.5 },
      meshClipPlanes: [{ normal: { x: 0, y: 1, z: 0 }, distance: 5.331 }],
    }),
  ].map((asset) =>
    Object.freeze({
      ...asset,
      category: 'prop',
      biomes: Object.freeze(['town']),
      generatedBiomes: Object.freeze(['town']),
      generatedOnly: true,
      groundPivot: true,
      unitScale: 0.5,
    })
  )
);
