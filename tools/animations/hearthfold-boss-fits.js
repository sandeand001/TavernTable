// Landmarks are in the biped fitter's metre space; the GLBs retain their original world sizes.
const bossFits = {
  BossLich: {
    hash: '66f3583f4d3c3ef28564b04da05b9564528e3cd29d912d00309162d92fb3504c',
    fitScale: 1.32,
    hip: 0.886,
    knee: 0.49,
    neck: 1.49,
    head: 1.565,
    shoulder: [0.211, 1.421, -0.072],
    elbow: [0.507, 1.398, -0.084],
    wrist: [0.772, 1.412, -0.084],
    fingers: [
      [
        [0.862, 1.411, -0.045],
        [0.984, 1.384, -0.031],
      ],
      [
        [0.866, 1.415, -0.067],
        [0.992, 1.386, -0.064],
      ],
      [
        [0.866, 1.412, -0.091],
        [0.984, 1.383, -0.099],
      ],
      [
        [0.858, 1.404, -0.118],
        [0.972, 1.376, -0.132],
      ],
      [
        [0.796, 1.386, -0.03],
        [0.883, 1.35, 0.02],
      ],
      [
        [0.843, 1.391, -0.137],
        [0.942, 1.37, -0.155],
      ],
    ],
    ankle: [0.169, 0.107, -0.07],
    hem: 0.23,
    pauldrons: true,
    fingerSigma: 0.0085,
    regalia: { cut: 1.54, crown: 1.83, collar: 'Head', skirt: 0.7 },
  },
  BossUndeadKnight: {
    hash: '3b84c4624da10a0c320f1b284b5ca3dfc6d3b8a555bc4637cf66c55932ba64bf',
    fitScale: 1.46,
    hip: 0.892,
    knee: 0.49,
    neck: 1.499,
    head: 1.569,
    shoulder: [0.221, 1.433, -0.079],
    elbow: [0.504, 1.394, -0.099],
    wrist: [0.765, 1.407, -0.065],
    fingers: [
      [
        [0.85, 1.414, -0.01],
        [0.963, 1.392, -0.002],
      ],
      [
        [0.858, 1.42, -0.046],
        [0.98, 1.397, -0.04],
      ],
      [
        [0.853, 1.415, -0.08],
        [0.97, 1.393, -0.081],
      ],
      [
        [0.842, 1.407, -0.109],
        [0.953, 1.384, -0.119],
      ],
      [
        [0.782, 1.386, -0.005],
        [0.855, 1.35, 0.067],
      ],
    ],
    ankle: [0.163, 0.111, -0.084],
    hem: 0.29,
    pauldrons: true,
    regalia: { cut: 1.595, crown: 1.76, collar: 'spine_03', skirt: 0.65 },
  },
};

const remainingBossFits = {
  BossDemonLord: {
    hash: '266ad7b4885e292dbcfe62b59a02acbf1581c20d89fd256f683b785e18902599',
    fitScale: 2.13,
    originZ: 0.225,
    hip: 0.895,
    knee: 0.5,
    neck: 1.485,
    head: 1.555,
    shoulder: [0.248, 1.435, -0.07],
    elbow: [0.543, 1.405, -0.084],
    wrist: [0.798, 1.407, -0.072],
    fingers: [
      [
        [0.908, 1.419, -0.027],
        [1.054, 1.386, 0.009],
      ],
      [
        [0.913, 1.425, -0.06],
        [1.078, 1.405, -0.052],
      ],
      [
        [0.909, 1.426, -0.098],
        [1.069, 1.409, -0.104],
      ],
      [
        [0.892, 1.419, -0.128],
        [1.039, 1.408, -0.146],
      ],
      [
        [0.835, 1.388, 0.003],
        [0.943, 1.347, 0.083],
      ],
    ],
    ankle: [0.181, 0.115, -0.08],
    thighXZ: [0.123, -0.053],
    kneeXZ: [0.155, -0.027],
    hem: 0.47,
    pauldrons: true,
    regalia: { cut: 1.62, crown: 1.79, collar: 'spine_03', skirt: 0.7 },
    wings: {
      base: [0.142, 1.445, -0.228],
      joint: [0.352, 1.975, -0.236],
      hoverPeriod: 1.27,
      flyPeriod: 0.94,
    },
    tail: [
      [0, 0.875, -0.19],
      [0, 0.53, -0.216],
      [0, 0.283, -0.324],
      [0, 0.138, -0.5],
    ],
  },
  BossForestGuardian: {
    hash: '6a53636f1a4ec456d39a8424217edc7967e79b555f8e9ad9588fcd6a0a4d19ae',
    fitScale: 2.83,
    originZ: 0.06,
    hip: 0.904,
    knee: 0.5,
    neck: 1.494,
    head: 1.57,
    shoulder: [0.229, 1.432, -0.082],
    elbow: [0.549, 1.411, -0.085],
    wrist: [0.817, 1.412, -0.08],
    fingers: [
      [
        [0.922, 1.424, -0.012],
        [1.105, 1.412, 0.017],
      ],
      [
        [0.931, 1.427, -0.053],
        [1.118, 1.415, -0.05],
      ],
      [
        [0.923, 1.425, -0.103],
        [1.1, 1.419, -0.099],
      ],
      [
        [0.912, 1.414, -0.139],
        [1.067, 1.417, -0.152],
      ],
      [
        [0.839, 1.385, 0.004],
        [0.948, 1.332, 0.115],
      ],
    ],
    ankle: [0.19, 0.112, -0.098],
    thighXZ: [0.123, -0.044],
    kneeXZ: [0.172, -0.04],
    regalia: { cut: 1.61, crown: 1.9, collar: 'spine_03' },
    rigidSole: true,
    weighty: { period: 1.22, swing: 0.7, lift: 0.48 },
    armRoom: 6,
  },
  BossGiant: {
    hash: 'b677e887fb7d763ca52b2f9cb11bb4b933fcbc244e1666a0e0abfcb47286ba39',
    fitScale: 2.71,
    originZ: -0.063,
    hip: 0.858,
    knee: 0.469,
    neck: 1.525,
    head: 1.603,
    shoulder: [0.335, 1.459, -0.078],
    elbow: [0.59, 1.414, -0.1],
    wrist: [0.821, 1.407, -0.07],
    fingers: [
      [
        [0.93, 1.425, -0.015],
        [1.068, 1.4, 0.014],
      ],
      [
        [0.942, 1.432, -0.067],
        [1.099, 1.395, -0.055],
      ],
      [
        [0.928, 1.418, -0.111],
        [1.085, 1.378, -0.11],
      ],
      [
        [0.912, 1.399, -0.151],
        [1.035, 1.359, -0.151],
      ],
      [
        [0.846, 1.391, 0.012],
        [0.956, 1.357, 0.084],
      ],
    ],
    ankle: [0.19, 0.122, -0.056],
    thighXZ: [0.144, -0.015],
    kneeXZ: [0.167, 0.006],
    toeZ: 0.135,
    hem: 0.36,
    pauldrons: true,
    mantleZ: -0.21,
    panel: { floor: 0.535, depth: 0.14, back: -0.185, width: 0.15 },
    peltCut: 1.25,
    regalia: { cut: 1.738, crown: 1.83, collar: 'spine_03', skirt: 0.8 },
    weighty: { period: 1.16, swing: 0.71, lift: 0.5 },
    armRoom: 8,
  },
  BossGoblinWarchief: {
    hash: '962851abb7cd290de751883b48cf425c291479237dcb6fa998c70b6f52684ee2',
    fitScale: 1.19,
    originZ: -0.029,
    hip: 0.81,
    knee: 0.434,
    neck: 1.5,
    head: 1.585,
    shoulder: [0.285, 1.433, -0.079],
    elbow: [0.619, 1.409, -0.108],
    wrist: [0.9, 1.427, -0.066],
    digitNames: ['index', 'middle', 'pinky', 'thumb'],
    fingers: [
      [
        [0.999, 1.443, -0.01],
        [1.146, 1.44, 0.008],
      ],
      [
        [1.005, 1.444, -0.071],
        [1.166, 1.443, -0.074],
      ],
      [
        [0.99, 1.447, -0.13],
        [1.129, 1.446, -0.141],
      ],
      [
        [0.922, 1.413, 0.028],
        [1.031, 1.39, 0.103],
      ],
    ],
    ankle: [0.197, 0.115, -0.056],
    thighXZ: [0.16, -0.02],
    kneeXZ: [0.194, -0.017],
    hem: 0.27,
    pauldrons: true,
    mantleZ: -0.24,
    panel: { floor: 0.27, depth: 0.15, width: 0.145 },
    peltCut: 0.85,
    regalia: { cut: 1.69, crown: 1.9, collar: 'spine_03', skirt: 0.72 },
    armRoom: 5,
  },
  BossGolemTitan: {
    hash: '2fea82fcc68cf9f275c1caba0cb3cf9481d6d7722099d9034cd8e6629e812fc1',
    fitScale: 2.55,
    originZ: 0.01,
    hip: 0.82,
    knee: 0.5,
    neck: 1.59,
    head: 1.67,
    shoulder: [0.37, 1.455, -0.074],
    elbow: [0.656, 1.42, -0.082],
    wrist: [0.949, 1.417, -0.064],
    digitNames: ['index', 'middle', 'pinky', 'thumb'],
    fingers: [
      [
        [1.097, 1.428, -0.003],
        [1.235, 1.425, -0.001],
      ],
      [
        [1.099, 1.43, -0.071],
        [1.248, 1.426, -0.082],
      ],
      [
        [1.087, 1.424, -0.132],
        [1.226, 1.415, -0.142],
      ],
      [
        [0.982, 1.392, 0.015],
        [1.052, 1.363, 0.062],
      ],
    ],
    ankle: [0.266, 0.138, -0.066],
    thighXZ: [0.17, -0.053],
    kneeXZ: [0.238, -0.024],
    pauldrons: true,
    rigidSole: true,
    regalia: { cut: 1.732, crown: 1.88, collar: 'spine_03', shoulderReach: 0.73 },
    weighty: { period: 1.32, swing: 0.58, lift: 0.3 },
    stoneShoulders: true,
    armRoom: 11,
  },
  BossVampireLord: {
    hash: '3127c2ac1612bca5cc64a0052c7549108eece2eb97e3885ba54a40825cfac248',
    fitScale: 1.45,
    originZ: 0.004,
    hip: 0.871,
    knee: 0.495,
    neck: 1.488,
    head: 1.566,
    shoulder: [0.207, 1.414, -0.061],
    elbow: [0.494, 1.393, -0.098],
    wrist: [0.746, 1.403, -0.064],
    fingers: [
      [
        [0.832, 1.411, -0.034],
        [0.952, 1.39, -0.015],
      ],
      [
        [0.836, 1.421, -0.062],
        [0.977, 1.403, -0.06],
      ],
      [
        [0.831, 1.419, -0.091],
        [0.959, 1.393, -0.105],
      ],
      [
        [0.818, 1.41, -0.112],
        [0.914, 1.386, -0.131],
      ],
      [
        [0.763, 1.391, -0.011],
        [0.856, 1.365, 0.044],
      ],
    ],
    ankle: [0.164, 0.106, -0.091],
    thighXZ: [0.102, -0.059],
    kneeXZ: [0.15, -0.062],
    hem: 0.195,
    pauldrons: true,
    regalia: { cut: 1.56, crown: 1.78, collar: 'Head', skirt: 0.79 },
    fingerSigma: 0.009,
    wings: {
      base: [0.134, 1.445, -0.208],
      joint: [0.255, 1.885, -0.278],
      hoverPeriod: 1.13,
      flyPeriod: 0.86,
    },
  },
};

function hangingPanel(bounds, regalia) {
  const trouser =
    regalia.separateTrouserLegs && bounds.bottom < 0.2 && bounds.minX * bounds.maxX > 0;
  return bounds.bottom > 0.1 && !trouser;
}

function regaliaRegions(topology, regalia, peltCut) {
  const { cut, crown, collar, skirt, shoulderReach = 0.48 } = regalia;
  // The cut planes separate the crown, collar and pauldrons above, and the skirt from the boots below.
  // Weld UV seams for connectivity only; do not split or edit the original geometry.
  const bounds = topology.components((p) => (p.y > cut ? 1 : p.y < skirt ? -1 : 0));
  const pelts = peltCut && topology.components((p) => p.y < peltCut);
  return topology.ids.map((id) => {
    const pelt = pelts?.[id];
    if (pelt && pelt.bottom > 0.15 && pelt.maxZ < -0.19 && pelt.minX < -0.2 && pelt.maxX > 0.2)
      return 'pelt';
    if (!bounds[id]) return null;
    const { minX, maxX, top } = bounds[id];
    if (top < skirt) return hangingPanel(bounds[id], regalia) ? 'drape' : 'leg';
    if (minX < 0 && maxX > 0) return top > crown ? 'Head' : collar;
    return Math.min(Math.abs(minX), Math.abs(maxX)) < shoulderReach ? 'shoulder' : null;
  });
}

module.exports = { bossFits, remainingBossFits, regaliaRegions, hangingPanel };
