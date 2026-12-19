const origin = Object.freeze([0, 0, 0]);
const up = Object.freeze([0, 1, 0]);
const left = Object.freeze([-1, 0, 0]);
const front = Object.freeze([0, 0, 1]);
const identity = Object.freeze([0, 0, 0, 1]);
const turn = Object.freeze([0, 1, 0, 0]);
// Source +Y is the bolt rail and +Z is its top. Keep the top up, not underneath.
const rail = Object.freeze([0, Math.SQRT1_2, Math.SQRT1_2, 0]);

function weapon(slug, source, path, handleEnd, gripRadius, min, max, options = {}) {
  return Object.freeze({
    id: `hearthfold-weapon-${slug}`,
    source,
    sourcePack: options.sourcePack ?? 'hearthfold-weapons-shields',
    path,
    format: 'GLB',
    protectedKeyId: 'hearthfold-v1',
    sourceFrame: Object.freeze({
      pivot: options.pivot ?? origin,
      quaternion: options.rotation ?? identity,
    }),
    // All equipment measurements are in the returned model's grip-local metres.
    equipment: Object.freeze({
      grip: origin,
      gripRadius,
      handleAxis: options.handleAxis ?? up,
      handleEnd,
      forward: options.forward ?? left,
      restBounds: Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) }),
      ...(options.attachments && { attachments: options.attachments }),
    }),
  });
}

export const HEARTHFOLD_WEAPON_ASSETS = Object.freeze([
  weapon(
    'longsword',
    'HF_Wep_Sword_Long_Iron_01',
    'assets/protected/hearthfold-weapon-longsword.ttasset',
    0.084,
    0.01935,
    [-0.19, -0.17, -0.0304],
    [0.19, 0.96, 0.0304]
  ),
  weapon(
    'shortsword',
    'HF_Wep_Sword_Short_Iron_01',
    'assets/protected/hearthfold-weapon-shortsword.ttasset',
    0.0451,
    0.02,
    [-0.1, -0.113, -0.0204],
    [0.1, 0.6147, 0.0204]
  ),
  weapon(
    'greatsword',
    'HF_Wep_Sword_Great_Iron_01',
    'assets/protected/hearthfold-weapon-greatsword.ttasset',
    0.103,
    0.02071,
    [-0.22, -0.226, -0.0434],
    [0.22, 1.268, 0.0434]
  ),
  weapon(
    'dagger',
    'HF_Wep_Dagger_Iron_01',
    'assets/protected/hearthfold-weapon-dagger.ttasset',
    0.0511,
    0.0176,
    [-0.0368, -0.0872, -0.0372],
    [0.0368, 0.2928, 0.0372]
  ),
  weapon(
    'sabre',
    'HF_Wep_Sabre_01',
    'assets/protected/hearthfold-weapon-sabre.ttasset',
    0.0628,
    0.01717,
    [-0.0855, -0.0898, -0.0226],
    [0.1182, 0.8405, 0.0226],
    { rotation: turn }
  ),
  weapon(
    'handaxe',
    'HF_Wep_Axe_Hand_Iron_01',
    'assets/protected/hearthfold-weapon-handaxe.ttasset',
    0.074,
    0.02467,
    [-0.1633, -0.12, -0.0215],
    [0.046, 0.5375, 0.0215],
    { rotation: turn }
  ),
  weapon(
    'greataxe',
    'HF_Wep_Axe_Great_Iron_01',
    'assets/protected/hearthfold-weapon-greataxe.ttasset',
    0.095,
    0.02593,
    [-0.28, -0.151, -0.0335],
    [0.058, 1.19, 0.0335],
    { rotation: turn }
  ),
  weapon(
    'spear',
    'HF_Wep_Spear_Iron_01',
    'assets/protected/hearthfold-weapon-spear.ttasset',
    0.0947,
    0.01929,
    [-0.098, -0.882, -0.0228],
    [0.098, 1.2, 0.0228],
    { forward: up }
  ),
  weapon(
    'glaive',
    'HF_Wep_Glaive_01',
    'assets/protected/hearthfold-weapon-glaive.ttasset',
    0.099,
    0.01949,
    [-0.0939, -0.84, -0.0275],
    [0.094, 1.137, 0.0227],
    { rotation: turn }
  ),
  weapon(
    'halberd',
    'HF_Wep_Halberd_01',
    'assets/protected/hearthfold-weapon-halberd.ttasset',
    0.099,
    0.0186,
    [-0.186, -0.84, -0.0292],
    [0.146, 1.138, 0.0292],
    { rotation: turn }
  ),
  weapon(
    'warhammer',
    'HF_Wep_Hammer_War_Iron_01',
    'assets/protected/hearthfold-weapon-warhammer.ttasset',
    0.089,
    0.01923,
    [-0.1064, -0.123, -0.04],
    [0.1766, 0.653, 0.04],
    { rotation: turn }
  ),
  weapon(
    'mace',
    'HF_Wep_Mace_Iron_01',
    'assets/protected/hearthfold-weapon-mace.ttasset',
    0.07,
    0.0194,
    [-0.0738, -0.121, -0.0738],
    [0.0738, 0.583, 0.0738],
    { forward: up }
  ),
  weapon(
    'flail',
    'HF_Wep_Flail_01',
    'assets/protected/hearthfold-weapon-flail.ttasset',
    0.072,
    0.02136,
    [-0.249, -0.113, -0.071],
    [0.0262, 0.4377, 0.071],
    { rotation: turn }
  ),
  weapon(
    'staff',
    'HF_Wep_Staff_Iron_01',
    'assets/protected/hearthfold-weapon-staff.ttasset',
    0.105,
    0.0262,
    [-0.0289, -0.88, -0.0302],
    [0.2274, 0.7253, 0.0385],
    { forward: up }
  ),
  weapon(
    'bow',
    'HF_Wep_Bow_Iron_01',
    'assets/protected/hearthfold-weapon-bow.ttasset',
    0.0495,
    0.02946,
    [-0.0503, -0.7423, -0.1782],
    [0.0503, 0.7423, 0.0491],
    {
      forward: front,
      attachments: Object.freeze({
        nock: Object.freeze([0, 0, -0.156]),
        upperString: Object.freeze([0, 0.677, -0.156]),
        lowerString: Object.freeze([0, -0.677, -0.156]),
      }),
    }
  ),
  weapon(
    'crossbow',
    'HF_Wep_Crossbow_Iron_01',
    'assets/protected/hearthfold-weapon-crossbow.ttasset',
    0.058,
    0.03795,
    [-0.3139, -0.1082, -0.2692],
    [0.3139, 0.0575, 0.5992],
    {
      rotation: rail,
      forward: front,
      handleAxis: front,
      attachments: Object.freeze({
        nock: Object.freeze([0, 0.039, 0.167]),
        leftString: Object.freeze([-0.293, 0.039, 0.386]),
        rightString: Object.freeze([0.293, 0.039, 0.386]),
      }),
    }
  ),
  weapon(
    'pick',
    'HF_Min_Pickaxe_01',
    'assets/protected/hearthfold-weapon-pick.ttasset',
    0.0681,
    0.0265,
    [-0.3307, -0.1208, -0.029],
    [0.2708, 0.8, 0.029],
    {
      sourcePack: 'hearthfold-mines-caves-ruins',
      pivot: Object.freeze([0.00427, -0.046, 0]),
      rotation: turn,
    }
  ),
]);
