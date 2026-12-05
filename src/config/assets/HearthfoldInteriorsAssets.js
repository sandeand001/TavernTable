export const HEARTHFOLD_INTERIORS_KIT = Object.freeze({
  cookingHearth: 'hearthfold-interiors-cooking-hearth',
  parlourHearth: 'hearthfold-interiors-parlour-hearth',
  nobleFireplace: 'hearthfold-interiors-noble-fireplace',
  dresser: 'hearthfold-interiors-crockery-dresser',
  larder: 'hearthfold-interiors-larder-shelf',
  potRack: 'hearthfold-interiors-hanging-pot-rack',
  onions: 'hearthfold-interiors-hanging-onions',
  bootRack: 'hearthfold-interiors-boot-rack',
  washLine: 'hearthfold-interiors-wash-line',
  washStand: 'hearthfold-interiors-wash-stand',
  nobleBed: 'hearthfold-interiors-noble-bed',
  nobleDesk: 'hearthfold-interiors-noble-desk',
  deskSet: 'hearthfold-interiors-desk-set',
  nobleChest: 'hearthfold-interiors-noble-chest',
  tapestry: 'hearthfold-interiors-wall-tapestry',
  scrollRack: 'hearthfold-interiors-wall-scroll-rack',
});

const K = HEARTHFOLD_INTERIORS_KIT;
export const HEARTHFOLD_INTERIORS_ASSETS = Object.freeze(
  [
    [K.cookingHearth, 'HF_Int_Hearth_Cooking_PotHook_01'],
    [K.parlourHearth, 'HF_Int_Hearth_Parlour_Small_01'],
    [K.nobleFireplace, 'HF_Int_Fireplace_Noble_01'],
    [K.dresser, 'HF_Int_Dresser_Crockery_01'],
    [K.larder, 'HF_Int_Larder_Shelf_Jars_01'],
    [K.potRack, 'HF_Int_Pot_Rack_Hanging_01'],
    [K.onions, 'HF_Int_Onion_Strings_Hanging_01'],
    [K.bootRack, 'HF_Int_Boot_Rack_Boots_01'],
    [K.washLine, 'HF_Int_Wash_Line_Indoor_01'],
    [K.washStand, 'HF_Int_Wash_Stand_Basin_01'],
    [K.nobleBed, 'HF_Int_Bed_FourPoster_Drapes_01'],
    [K.nobleDesk, 'HF_Int_Desk_Noble_Carved_01'],
    [K.deskSet, 'HF_Int_Desk_Set_Quill_01'],
    [K.nobleChest, 'HF_Int_Chest_IronBound_Noble_01'],
    [K.tapestry, 'HF_Int_Tapestry_Wall_01'],
    [K.scrollRack, 'HF_Int_Scroll_Rack_Wall_01'],
  ].map(([id, source]) =>
    Object.freeze({
      id,
      source,
      path: `assets/protected/${id}.ttasset`,
      sourcePack: 'hearthfold-interiors',
      kind: 'furniture',
      category: 'prop',
      biomes: Object.freeze(['town', 'city']),
      generatedBiomes: Object.freeze(['town', 'city']),
      generatedOnly: true,
      groundPivot: true,
      unitScale: 0.5,
    })
  )
);
