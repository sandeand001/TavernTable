import { getHearthfoldAsset, HEARTHFOLD_SCENERY_ASSETS } from './HearthfoldAssets.js';

// Reuse the checked manor originals (including their non-central pivots).
const manor = {
  feast: 'HF_Cas_Table_Feast_Long_01',
  seat: 'HF_Fur_Chair_LadderBack_01',
  bench: 'HF_Fur_Bench_Settle_01',
  stool: 'HF_Fur_Stool_Round_01',
  arm: 'HF_Fur_Armchair_Wingback_01',
  throne: 'HF_Cas_Throne_Royal_01',
  dais: 'HF_Cas_Dais_Throne_01',
  map: 'HF_Cas_War_Table_Map_01',
  banner: 'HF_Cas_Tapestry_Heraldic_01',
  double: 'HF_Fur_Bed_Double_01',
  single: 'HF_Fur_Bed_Single_01',
  robe: 'HF_Fur_Wardrobe_Carved_01',
  wash: 'HF_Int_Wash_Stand_Basin_01',
  desk: 'HF_Fur_Desk_Writing_01',
  quill: 'HF_Int_Desk_Set_Quill_01',
  case: 'HF_Fur_Bookshelf_Full_01',
  safe: 'HF_Int_Chest_IronBound_Noble_01',
  oven: 'HF_Cft_BakeOven_Dome_01',
  jars: 'HF_Int_Larder_Shelf_Jars_01',
  cask: 'HF_Int_Cask_Standing_Large_01',
  grain: 'HF_Mkt_Grain_Sack_Open_01',
  show: 'HF_Int_Table_Sales_Planked_01',
  board: 'HF_Fur_Bread_Board_01',
  bales: 'HF_Mkt_ClothBolts_Crate_01',
  short: 'HF_Fur_Crate_Storage_01',
  tools: 'HF_Cft_ToolChest_Open_01',
  work: 'HF_Cft_Workbench_Crafting_T1_01',
  armour: 'HF_Dsp_Armor_Stand_Dressed_01',
  holy: 'HF_Tmp_Altar_Holy_01',
  bell: 'HF_Cas_Bell_Alarm_Frame_01',
};

// Other originals used by the occupied ranges. Mesh measurements in metres:
// pivot to footprint centre X/Z, half depth for wall rows, lowest vertex Y.
const household = {
  lord: ['HF_Cas_Chair_Lord_01', 0, 0.019, 0.361],
  fire: ['HF_Cas_Fireplace_Grand_01', 0, 0.739, 0.799],
  knight: ['HF_Cas_Statue_Knight_01', 0, -0.001948, 0.551948],
  royal: ['HF_Cas_Bed_Royal_Canopy_01', 0, -0.012496, 1.349504],
  poster: ['HF_Int_Bed_FourPoster_Drapes_01', -0.18155, 0.07841, 1.26341, -0.00137],
  bunk: ['HF_Fur_Bed_Bunk_01', 0.003265, 0, 1.031847, 0.000031],
  night: ['HF_Fur_Nightstand_Cupboard_01', 0, 0.005, 0.215],
  trunk: ['HF_Fur_Chest_Blanket_01', 0, 0.011217, 0.316217],
  oak: ['HF_Int_Desk_Noble_Carved_01', 0, 0.01, 0.37],
  books: ['HF_Fur_Books_Stack_Mixed_01', 0, -0.000001, 0.106637],
  glass: ['HF_Fur_Cabinet_Glass_01', 0, 0.0191, 0.2791],
  press: ['HF_Cft_BookPress_Screw_01', 0, 0, 0.4],
  table: ['HF_Fur_Table_Trestle_01', 0.001883, -0.000097, 0.420374],
  tea: ['HF_Fur_Table_Round_01', 0.001361, 0.002481, 0.5593],
  sofa: ['HF_Fur_Sofa_Cottage_01', 0.0025, 0.006905, 0.438095],

  stove: ['HF_Fur_Stove_Iron_01', 0.029471, -0.05553, 0.391095],
  hearth: ['HF_Fur_Hearth_Stone_01', 0.000385, 0, 0.616723],
  sink: ['HF_Fur_Sink_Stone_01', 0, 0.0045, 0.2845, 0.00004],
  pan: ['HF_Fur_Barrel_Pantry_01', -0.033857, -0.030104, 0.334671, 0.00006],
  beer: ['HF_Int_Keg_Rack_Three_01', 0.002157, 0.098184, 0.461816],
  water: ['HF_Vil_Barrel_Water_03', -0.015976, 0.002166, 0.397924],
  till: ['HF_Int_Counter_Store_Till_01', -0.004993, -0.06375, 0.46375],
  stock: ['HF_Mkt_Crate_Stack_Four_01', 0.000307, 0.019704, 0.27936],
  freight: ['HF_Int_Crate_Delivery_Unpacked_01', -0.055542, 0.075965, 0.434821],
  barrels: ['HF_Mkt_Barrel_Stack_Three_01', -0.000796, 0.011723, 0.469906],
  apples: ['HF_Mkt_Crate_Apples_01', -0.000132, 0.005098, 0.2894],
  greens: ['HF_Mkt_Basket_Veg_01', 0.005248, -0.003043, 0.2419],
  bread: ['HF_Mkt_Bread_Pile_01', -0.002945, 0, 0.1598],
  cheese: ['HF_Mkt_Cheese_Wheel_01', 0, 0, 0.244],
  fish: ['HF_Mkt_Fish_Tray_01', 0, 0.000001, 0.2036, 0.000016],
  roast: ['HF_Int_Roast_Platter_01', 0, 0, 0.165],
  jug: ['HF_Int_Jug_Stoneware_01', 0.009486, 0, 0.0853],
  bowls: ['HF_Fur_Bowls_Set_01', 0.015161, -0.002497, 0.1643],
  mugs: ['HF_Fur_Mugs_Set_01', -0.015081, 0.013978, 0.1834],

  forge: ['HF_Cft_Forge_Hearth_Brick_01', -0.00053, 0.001826, 0.59551],
  anvil: ['HF_Vil_Anvil_Iron_01', 0.05828, 0.004757, 0.294729],
  lathe: ['HF_Cft_Lathe_Pole_01', 0, -0.587798, 1.228528],
  trough: ['HF_Cft_QuenchTrough_Stone_01', -0.009462, 0.006735, 0.458935, -0.000092],
  nails: ['HF_Int_Barrel_Open_Nails_01', 0.031319, 0.035833, 0.244421],
  saw: ['HF_Cft_Sawhorse_Log_01', 0.240439, 0.009981, 0.419601],
  carpenter: ['HF_Cft_Workbench_Carpentry_01', -0.013, 0.0825, 0.3875],
  grind: ['HF_Cft_Grindstone_Treadle_01', 0.0825, 0.010282, 0.510282],
  wheel: ['HF_Cft_SpinningWheel_Saxony_01', 0.014496, -0.0003, 0.230433],
  loom: ['HF_Cft_Loom_Floor_01', 0, 0.224865, 0.914865],
  tailor: ['HF_Cft_Tailor_Table_01', 0, 0.017268, 0.437268],
  arms: ['HF_Mkt_WeaponRack_Wood_01', 0, 0, 0.23],
  boots: ['HF_Int_Boot_Rack_Boots_01', -0.060566, 0.134123, 0.294743],

  votive: ['HF_Tmp_Candle_Rack_Votive_01', 0, -0.01, 0.365513, 0.000174],
  pew: ['HF_Tmp_Pew_Long_01', 0, -0.042339, 0.34412],
  font: ['HF_Tmp_Font_Holy_Water_01', 0, 0, 0.53585],
  lectern: ['HF_Tmp_Lectern_Book_01', 0, 0, 0.249448],
  light: ['HF_Tmp_Candlestick_Floor_Tall_01', 0, -0.07125, 0.253694],
  candle: ['HF_Fur_Candle_Set_Table_Trio_01', 0, 0, 0.157266],
  sconce: ['HF_Fur_Sconce_Wall_Brass_01', 0, 0.091462, 0.100462],
  lantern: ['HF_Int_Lantern_Wall_Bracket_01', 0, 0.240329, 0.240329],
  ring: ['HF_Cas_Chandelier_Iron_Ring_01', 0, 0, 0.825, -1.988966],
};

function fitting(asset, source, x, z, halfDepth, bottom = 0) {
  if (!asset?.groundPivot || asset.unitScale !== 0.5 || asset.source !== source)
    throw new Error(`Missing native Minster fixture: ${source}`);
  return { modelKey: asset.id, x, z, halfDepth, bottom };
}

export function minsterFurnishingKit(source) {
  const kit = {};
  const models = new Map(source.models.map((model) => [model.source, model]));
  for (const [key, name] of Object.entries(manor)) {
    const model = models.get(name);
    if (!model) throw new Error(`The manor packet is missing ${name}`);
    const { min, max, modelKey } = model;
    kit[key] = fitting(
      getHearthfoldAsset(modelKey),
      name,
      (min[0] + max[0]) / 2,
      (min[2] + max[2]) / 2,
      (max[2] - min[2]) / 2,
      min[1]
    );
  }
  const bySource = new Map(HEARTHFOLD_SCENERY_ASSETS.map((asset) => [asset.source, asset]));
  for (const [key, [name, ...metrics]] of Object.entries(household))
    kit[key] = fitting(bySource.get(name), name, ...metrics);
  return kit;
}
