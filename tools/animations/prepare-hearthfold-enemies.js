const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const T = require('three');
const { GLTFLoader } = require('three/examples/jsm/loaders/GLTFLoader.js');
const { extractAnimationBundle } = require('../build-locomotion-bundle.js');
const {
  bossFits,
  remainingBossFits,
  regaliaRegions,
  hangingPanel,
} = require('./hearthfold-boss-fits.js');
const encounterFits = require('./hearthfold-encounter-fits.js');
const { meshTopology, attachmentMask, softenFitSeams } = require('./hearthfold-attachments.js');
const {
  attachmentWeights,
  addAttachments,
  bindAttachments,
  flightTakes,
  flyingPose,
  wingRotation,
  adjustBody,
  featherArmPose,
  flexWingFan,
} = require('./hearthfold-wing-rig.js');
const rosterFits = require('./hearthfold-roster-fits.json');
const {
  digits,
  links,
  distributeFingerWeights,
  fitRigidPalms,
} = require('./hearthfold-hand-skin.js');

const hash = (b) => createHash('sha256').update(b).digest('hex');
const motions = { Idle: 'Idle_Loop', Walk: 'Walk_Loop', Run: 'Sprint_Loop' };
const spectralGaits = {
  Idle: { name: 'Spectral_Idle', duration: 3.2 },
  Walk: { name: 'Glide', duration: 2.45 },
  Run: { name: 'Glide_Fast', duration: 1.225 },
};
const motionHash = '69591853d817488edaa8fd9bf8fc1d821eaeaf789f8627b3cd23b41c4ed67997';
const fits = {
  Bandit: {
    hash: 'bcc689cb360d3e5665da0ce03a8dbb078f88b24431eec857d6010ebb03908932',
    hip: 0.875,
    knee: 0.49,
    neck: 1.49,
    head: 1.57,
    shoulder: [0.211, 1.411, -0.071],
    elbow: [0.495, 1.399, -0.074],
    wrist: [0.771, 1.4, -0.057],
    fingers: [
      [
        [0.849, 1.411, -0.02],
        [0.954, 1.397, -0.018],
      ],
      [
        [0.85, 1.416, -0.052],
        [0.968, 1.395, -0.052],
      ],
      [
        [0.846, 1.411, -0.084],
        [0.958, 1.391, -0.087],
      ],
      [
        [0.836, 1.401, -0.11],
        [0.925, 1.387, -0.119],
      ],
      [
        [0.789, 1.386, -0.001],
        [0.847, 1.344, 0.047],
      ],
    ],
    ankle: [0.165, 0.108, -0.078],
    hem: 0,
  },
  Cultist: {
    hash: 'e0d980c5d90eb2af88190c21add3cd11af012f6751751725176336bc177c2430',
    hip: 0.882,
    knee: 0.495,
    neck: 1.49,
    head: 1.565,
    shoulder: [0.204, 1.417, -0.08],
    elbow: [0.492, 1.422, -0.08],
    wrist: [0.749, 1.427, -0.069],
    fingers: [
      [
        [0.822, 1.439, -0.033],
        [0.923, 1.424, -0.024],
      ],
      [
        [0.823, 1.444, -0.062],
        [0.937, 1.43, -0.061],
      ],
      [
        [0.82, 1.444, -0.087],
        [0.93, 1.43, -0.089],
      ],
      [
        [0.812, 1.437, -0.11],
        [0.904, 1.425, -0.126],
      ],
      [
        [0.766, 1.42, -0.017],
        [0.819, 1.392, 0.037],
      ],
    ],
    ankle: [0.164, 0.106, -0.075],
    hem: 0.41,
  },
  DarkKnight: {
    hash: '3f2850b308058ea9316d9e49f1f2e3603326fa4779715dbc9c1f766c994e0684',
    hip: 0.91,
    knee: 0.512,
    neck: 1.511,
    head: 1.59,
    shoulder: [0.227, 1.465, -0.087],
    elbow: [0.533, 1.428, -0.088],
    wrist: [0.804, 1.414, -0.06],
    fingers: [
      [
        [0.884, 1.409, -0.014],
        [0.979, 1.382, -0.019],
      ],
      [
        [0.885, 1.414, -0.05],
        [1.006, 1.385, -0.056],
      ],
      [
        [0.883, 1.408, -0.079],
        [0.97, 1.383, -0.079],
      ],
      [
        [0.87, 1.401, -0.101],
        [0.96, 1.383, -0.105],
      ],
      [
        [0.813, 1.386, 0.005],
        [0.853, 1.35, 0.073],
      ],
    ],
    ankle: [0.168, 0.113, -0.091],
    hem: 0.52,
    pauldrons: true,
  },
};

function joints(fit) {
  const result = [];
  function add(name, parent, x, y, z) {
    result.push({
      name,
      parent: parent == null ? -1 : result.findIndex((j) => j.name === parent),
      p: new T.Vector3(x, y, z),
    });
    return result.at(-1);
  }
  add('pelvis', null, 0, fit.hip, -0.055);
  add('spine_01', 'pelvis', 0, fit.hip + 0.12, -0.045);
  add('spine_02', 'spine_01', 0, 1.15, -0.042);
  add('spine_03', 'spine_02', 0, 1.29, -0.047);
  add('neck_01', 'spine_03', 0, fit.neck, fit.neckZ ?? -0.064);
  add('Head', 'neck_01', 0, fit.head, fit.headZ ?? -0.064);
  for (const [side, sign] of [
    ['l', 1],
    ['r', -1],
  ]) {
    const limb = (name, parent, point) =>
      add(name + '_' + side, parent, point[0] * sign, point[1], point[2]);
    limb('clavicle', 'spine_03', [0.045, fit.shoulder[1] + 0.017, -0.015]);
    limb('upperarm', 'clavicle_' + side, fit.shoulder);
    limb('lowerarm', 'upperarm_' + side, fit.elbow);
    limb('hand', 'lowerarm_' + side, fit.wrist);
    for (const [i, [start, end]] of fit.fingers.entries()) {
      let parent = 'hand_' + side;
      for (const [k, t] of links.entries()) {
        const name = `${(fit.digitNames ?? digits)[i]}_0${k + 1}${k === 3 ? '_leaf' : ''}`;
        limb(
          name,
          parent,
          start.map((v, axis) => T.MathUtils.lerp(v, end[axis], t))
        );
        parent = name + '_' + side;
      }
    }
    limb('thigh', 'pelvis', [fit.thighXZ?.[0] ?? 0.102, fit.hip, fit.thighXZ?.[1] ?? -0.057]);
    limb('calf', 'thigh_' + side, [fit.kneeXZ?.[0] ?? 0.14, fit.knee, fit.kneeXZ?.[1] ?? -0.04]);
    limb('foot', 'calf_' + side, fit.ankle);
    limb('ball', 'foot_' + side, [fit.ankle[0], 0.035, fit.toeZ ?? 0.062]);
    if (fit.stoneShoulders) {
      limb('shoulder_plate', 'clavicle_' + side, fit.shoulder);
      result.at(-1).plate = side;
    }
  }
  if (fit.regalia?.skirt) {
    for (const [name, direction] of [
      ['drape_front', 1],
      ['drape_back', -1],
    ]) {
      add(name, 'pelvis', 0, fit.hip, -0.055);
      result.at(-1).drape = direction;
    }
  }
  addAttachments(add, fit);
  return result;
}

function influences(point, fit, regalia, wing, tail, garment, armRegion = 0) {
  const { x, y, z } = point,
    ax = Math.abs(x),
    s = T.MathUtils.smoothstep;
  const weights = new Map([['pelvis', 1]]);
  function blend(bone, w) {
    if (w <= 0) return;
    for (const [k, v] of weights) weights.set(k, v * (1 - w));
    weights.set(bone, (weights.get(bone) || 0) + w);
  }
  blend('spine_01', s(y, fit.hip + 0.08, fit.hip + 0.2));
  blend('spine_02', s(y, 1.075, 1.22));
  blend('spine_03', s(y, 1.21, 1.345));
  const skull = 0.13 + 0.08 * s(y, fit.head + 0.035, fit.head + 0.2);
  const head = s(y, fit.neck - 0.045, fit.head + 0.025) * (1 - s(ax, skull, skull + 0.055));
  blend('neck_01', head);
  blend('Head', head * s(y, fit.head - 0.095, fit.head + 0.015));
  const side = x >= 0 ? '_l' : '_r';
  const armHeight = fit.slopedArms
    ? y +
      (Math.max(0, ax - fit.shoulder[0]) * (fit.shoulder[1] - fit.wrist[1])) /
        (fit.wrist[0] - fit.shoulder[0])
    : y;
  const arm = Math.max(
    armRegion,
    s(ax, fit.shoulder[0] - 0.095, fit.shoulder[0] + 0.078) * s(armHeight, 1.2, 1.35) * (1 - head)
  );
  blend('clavicle' + side, arm);
  const plate = fit.pauldrons ? s(y, 1.438, 1.53) * (1 - s(ax, 0.44, 0.53)) * s(ax, 0.15, 0.23) : 0;
  const upper = s(ax, fit.shoulder[0] - 0.052, fit.shoulder[0] + 0.108);
  blend('upperarm' + side, arm * T.MathUtils.lerp(upper, 0.55, plate));
  blend('lowerarm' + side, arm * s(ax, fit.elbow[0] - 0.058, fit.elbow[0] + 0.062));
  blend('hand' + side, arm * s(ax, fit.wrist[0] - 0.034, fit.wrist[0] + 0.042));
  if (ax > fit.wrist[0])
    distributeFingerWeights(
      weights,
      new T.Vector3(ax, y, z),
      side,
      fit.fingers,
      fit.fingerSigma ?? (fit.pauldrons ? 0.015 : 0.009),
      fit.digitNames,
      fit.fingerRadius
    );
  if (fit.mantleZ !== undefined && y > fit.hip - 0.1) {
    const back =
      (1 - s(z, fit.mantleZ - 0.025, fit.mantleZ + 0.055)) *
      (1 - s(ax, 0.43, 0.58)) *
      (1 - s(y, 1.56, 1.73));
    blend('spine_02', back * s(y, fit.hip - 0.1, 1.1));
    blend('spine_03', back * s(y, 1.1, 1.33));
  }
  if (fit.stoneShoulders) {
    const cluster = s(ax, 0.26, 0.38) * (1 - s(ax, 0.61, 0.7)) * s(y, 1.32, 1.5);
    blend('shoulder_plate' + side, cluster);
  }
  if (regalia && y > fit.regalia.cut) {
    const rigid = s(y, fit.regalia.cut, fit.regalia.cut + 0.085) * (1 - armRegion);
    if (regalia === 'shoulder') {
      if (fit.stoneShoulders) blend('shoulder_plate' + side, rigid);
      else {
        blend('clavicle' + side, rigid);
        blend('upperarm' + side, 0.48 * rigid);
      }
      if (fit.muzzle) {
        const { front, lower } = fit.muzzle;
        blend(
          'Head',
          s(z, front - 0.06, front + 0.045) * s(y, lower - 0.06, lower) * (1 - s(ax, 0.17, 0.27))
        );
      }
    } else blend(regalia, rigid);
  }
  const leg = (1 - s(y, fit.hip - 0.12, fit.hip + 0.048)) * (1 - armRegion);
  if (leg > 0) {
    // Let a continuous tabard or robe panel share both thighs rather than tearing at the centre.
    let cloth = fit.hem ? s(y, fit.hem - 0.045, fit.hem + 0.06) : 0;
    if (regalia === 'leg') cloth *= s(y, fit.regalia.skirt - 0.13, fit.regalia.skirt);
    const span = 0.024 + cloth * 0.135 + 0.07 * s(y, fit.hip - 0.22, fit.hip - 0.075);
    const left = s(x, -span, span);
    for (const [k, v] of weights) weights.set(k, v * (1 - leg));
    const calf = (1 - s(y, fit.knee - 0.07, fit.knee + 0.076)) * (1 - 0.5 * cloth);
    const foot = 1 - s(y, fit.ankle[1] - 0.045, fit.ankle[1] + 0.052);
    const toe = fit.rigidSole
      ? 0
      : foot *
        (1 - s(y, 0.066, 0.104)) *
        (fit.toeZ ? s(z, fit.toeZ - 0.047, fit.toeZ + 0.038) : s(z, 0.015, 0.1));
    for (const [suffix, amount] of [
      ['_l', left],
      ['_r', 1 - left],
    ]) {
      for (const [part, w] of [
        ['thigh', (1 - calf) * (1 - foot)],
        ['calf', calf * (1 - foot)],
        ['foot', foot - toe],
        ['ball', toe],
      ])
        weights.set(part + suffix, w * amount * leg);
    }
    const centerPanel =
      fit.panel &&
      s(y, fit.panel.floor - 0.035, fit.panel.floor) *
        Math.max(
          s(z, fit.panel.depth - 0.065, fit.panel.depth),
          fit.panel.back === undefined ? 0 : 1 - s(z, fit.panel.back, fit.panel.back + 0.045)
        ) *
        (1 - s(ax, fit.panel.width, fit.panel.width + 0.09));
    if (garment === undefined && (regalia === 'drape' || centerPanel > 0)) {
      const drape =
        (regalia === 'drape' ? 1 : centerPanel) * (1 - s(y, fit.hem + 0.13, fit.regalia.skirt));
      const front = s(z, -0.17, 0.075);
      for (const [bone, w] of weights) weights.set(bone, w * (1 - drape));
      weights.set('drape_front', drape * front);
      weights.set('drape_back', drape * (1 - front));
    }
    if (garment > 0) {
      const hang = 1 - s(y, fit.sweptHem ? fit.hip - 0.18 : fit.hem, fit.garmentWaist);
      const front = fit.sweptHem ? s(z, -0.27, 0.15) : s(z, -0.23, 0.15);
      // The side seam follows its own thigh; the front and back must clear both legs.
      if (fit.sweptHem)
        garment *=
          1 -
          (fit.sweptHem.side ?? 0.6) * s(ax, 0.1, 0.26) * (1 - s(Math.abs(z + 0.06), 0.04, 0.19));
      for (const [k, v] of weights) weights.set(k, v * (1 - garment));
      weights.set('pelvis', (weights.get('pelvis') ?? 0) + garment * (1 - hang));
      weights.set('drape_front', garment * hang * front);
      weights.set('drape_back', garment * hang * (1 - front));
    }
  }
  if (regalia === 'pelt') {
    // The full rear sheet hangs from the torso; opposite thighs must not split it at the waist.
    blend('pelvis', 1);
    blend('spine_01', s(y, fit.hip + 0.08, fit.hip + 0.2));
    blend('spine_02', s(y, 1.075, 1.22));
    blend('spine_03', s(y, 1.21, 1.345));
    blend('drape_back', 1 - s(y, fit.hem + 0.14, fit.hip + 0.055));
  }
  if (wing || tail) bindAttachments(weights, point, fit, wing, tail);
  const top = [...weights]
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const total = top.reduce((a, [, w]) => a + w, 0);
  return top.map(([bone, w]) => [bone, w / total]);
}

function pack(doc, parts) {
  const chunks = [Buffer.from(JSON.stringify(doc)), Buffer.concat(parts)];
  const header = Buffer.alloc(12);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  const out = [header];
  for (const [i, b] of chunks.entries()) {
    const pad = Buffer.alloc((4 - (b.length % 4)) % 4, i === 0 ? 32 : 0),
      h = Buffer.alloc(8);
    h.writeUInt32LE(b.length + pad.length);
    h.writeUInt32LE(i === 0 ? 0x4e4f534a : 0x004e4942, 4);
    out.push(h, b, pad);
  }
  header.writeUInt32LE(
    out.reduce((n, b) => n + b.length, 0),
    8
  );
  return Buffer.concat(out);
}

function rig(bytes, fit, source) {
  const end = 20 + bytes.readUInt32LE(12),
    doc = JSON.parse(bytes.toString('utf8', 20, end)),
    binary = bytes.subarray(end + 8);
  const prim = doc.meshes[0].primitives[0],
    a = doc.accessors[prim.attributes.POSITION],
    v = doc.bufferViews[a.bufferView];
  const points = Array.from({ length: a.count }, (_, i) => {
    const p = (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * (v.byteStride ?? 12);
    return new T.Vector3(
      binary.readFloatLE(p),
      binary.readFloatLE(p + 4),
      binary.readFloatLE(p + 8)
    );
  });
  const bones = joints(fit),
    names = new Map(bones.map((b, i) => [b.name, i]));
  const scale = fit.fitScale ?? 1;
  const normalized =
    scale === 1 && !fit.originZ
      ? points
      : points.map((p) => {
          const q = p.clone().divideScalar(scale);
          if (fit.originZ) q.z -= fit.originZ;
          return q;
        });
  for (const bone of bones) {
    if (fit.originZ) bone.p.z += fit.originZ;
    bone.p.multiplyScalar(scale);
  }
  let topology,
    regions,
    garment,
    attachments = {};
  if (fit.regalia || fit.wings || fit.tail) {
    const index = doc.accessors[prim.indices],
      view = doc.bufferViews[index.bufferView];
    if (index.componentType !== 5123 || view.byteStride || index.sparse)
      throw new Error('Unexpected index layout in the pinned boss mesh.');
    const indices = new Uint16Array(
      binary.buffer,
      binary.byteOffset + (view.byteOffset ?? 0) + (index.byteOffset ?? 0),
      index.count
    );
    topology = meshTopology(normalized, indices);
    if (fit.regalia) regions = regaliaRegions(topology, fit.regalia, fit.peltCut);
    if (fit.garmentWaist) {
      // Below the cut, legs reach the floor and garment panels do not. Feather the
      // panels up to the belt along connected fabric, not across the gap to a shin.
      const { skirt } = fit.regalia;
      garment = attachmentMask(
        topology,
        (p) => p.y >= skirt && p.y < fit.garmentWaist,
        (b) => b.top < skirt && hangingPanel(b, fit.regalia),
        (p) => (p.y < skirt ? -1 : 1)
      );
    }
    attachments = attachmentWeights(topology, fit);
  }
  const parts = [binary];
  let offset = binary.length;
  function accessor(values, type, componentType, target) {
    const ar = componentType === 5123 ? Uint16Array.from(values) : Float32Array.from(values);
    const bytes = Buffer.from(ar.buffer);
    const view = doc.bufferViews.length;
    doc.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: bytes.length,
      ...(target ? { target } : {}),
    });
    const pad = Buffer.alloc((4 - (bytes.length % 4)) % 4);
    parts.push(bytes, pad);
    offset += bytes.length + pad.length;
    const field = {
      bufferView: view,
      componentType,
      count: ar.length / { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type],
      type,
    };
    if (type === 'SCALAR') {
      field.min = [Math.min(...ar)];
      field.max = [Math.max(...ar)];
    }
    doc.accessors.push(field);
    return doc.accessors.length - 1;
  }
  const js = [],
    ws = [],
    soles = [];
  let rows = normalized.map((p, i) =>
    influences(
      p,
      fit,
      regions?.[i],
      attachments.wings?.[i],
      attachments.tail?.[i],
      garment?.[i],
      attachments.arms?.[i]
    )
  );
  if (fit.garmentWaist || fit.tailAxis === 'z' || fit.collarBlend)
    rows = softenFitSeams(topology, rows, fit);
  normalized.forEach((p, i) => {
    const w = rows[i];
    for (let k = 0; k < 4; k++) {
      if (k < w.length && !names.has(w[k][0])) throw new Error(`Unknown skin joint: ${w[k][0]}`);
      js.push(k < w.length ? names.get(w[k][0]) : 0);
      ws.push(k < w.length ? w[k][1] : 0);
    }
    if (p.y < fit.knee - 0.08 && !(attachments.tail?.[i] > 0.1)) soles.push(i);
  });
  prim.attributes.JOINTS_0 = accessor(js, 'VEC4', 5123, 34962);
  prim.attributes.WEIGHTS_0 = accessor(ws, 'VEC4', 5126, 34962);
  const first = doc.nodes.length;
  for (const [i, b] of bones.entries()) {
    // The Lich's extra outer finger has its own joints and skin; follow the donor's little finger.
    if (!b.drape && !b.attachment && !b.plate) {
      b.src = source.scene.getObjectByName(b.name.replace(/^outer_/, 'pinky_'));
      if (!b.src) throw new Error(`Missing licensed motion joint: ${b.name}`);
      b.srcRest = b.src.getWorldQuaternion(new T.Quaternion()).invert();
      b.srcOrigin = b.src.getWorldPosition(new T.Vector3());
    }
    b.offset = b.p.clone();
    if (b.parent >= 0) b.offset.sub(bones[b.parent].p);
    const children = bones.flatMap((c, j) => (c.parent === i ? [first + j] : []));
    doc.nodes.push({
      name: b.name,
      translation: b.offset.toArray(),
      ...(children.length ? { children } : {}),
    });
  }
  if (fit.slopedArms) {
    // The Goblin is sculpted in an A-pose. Align each arm segment with the donor's
    // bind direction before applying its motion, rather than dropping the arm twice.
    for (const [i, b] of bones.entries()) {
      if (!/^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_/.test(b.name)) continue;
      const child = b.name.startsWith('hand_')
        ? bones[names.get('middle_01_' + b.name.at(-1))]
        : bones.find((joint) => joint.parent === i);
      if (child)
        b.armAlignment = new T.Quaternion().setFromUnitVectors(
          child.p.clone().sub(b.p).normalize(),
          child.srcOrigin.clone().sub(b.srcOrigin).normalize()
        );
    }
  }
  doc.skins = [
    {
      joints: bones.map((_, i) => first + i),
      skeleton: first,
      inverseBindMatrices: accessor(
        bones.flatMap(({ p }) => new T.Matrix4().makeTranslation(-p.x, -p.y, -p.z).toArray()),
        'MAT4',
        5126
      ),
    },
  ];
  doc.nodes[0].skin = 0;
  doc.scenes[0].nodes = [doc.nodes.push({ name: 'EnemyRig', children: [0, first] }) - 1];
  doc.animations = [];
  const takes = Object.entries(motions).map(([name, sourceName]) => ({
    name,
    sourceName: fit.spectral ? motions.Idle : sourceName,
  }));
  for (const take of flightTakes(
    fit.wings ?? (fit.spectral && { hoverPeriod: 2.6, flyPeriod: 1.9 })
  ))
    takes.push({ ...take, sourceName: motions.Idle, airborne: true });
  let neutralRootY;
  for (const { name, sourceName, duration: flightDuration, airborne } of takes) {
    const clip = source.animations.find((c) => c.name === sourceName),
      mix = new T.AnimationMixer(source.scene);
    const action = mix.clipAction(clip).play();
    action.paused = true;
    const weighty = name === 'Walk' || name === 'Run' ? fit.weighty : null;
    const duration =
      flightDuration ??
      (fit.spectral ? spectralGaits[name].duration : clip.duration * (weighty?.period ?? 1));
    const frames = Math.round(duration * (name === 'Idle' ? 30 : name === 'Run' ? 120 : 60)),
      times = [],
      translations = [],
      tracks = bones.map(() => []);
    const rot = bones.map(() => new T.Quaternion()),
      pos = bones.map(() => new T.Vector3());
    const whole = bones.map(() => new T.Matrix4()),
      tmp = new T.Vector3(),
      q = new T.Quaternion();
    const pitchAxis = new T.Vector3(1, 0, 0);
    const skirtRoom = fit.sweptHem && new T.Vector3(...(fit.sweptHem.room ?? [1.1, 1, 1.2]));
    const centers = weighty ? bones.map(() => new T.Quaternion()) : null;
    if (centers)
      for (let k = 0; k < 12; k++) {
        action.time = (clip.duration * k) / 12;
        mix.update(0);
        source.scene.updateMatrixWorld(true);
        bones.forEach((b, j) => {
          if (b.src)
            centers[j].slerp(
              b.src.getWorldQuaternion(q).multiply(b.srcRest).normalize(),
              1 / (k + 1)
            );
        });
      }
    for (let f = 0; f <= frames; f++) {
      const t = f / frames,
        phase = f === frames ? 0 : t;
      const flight = airborne ? flyingPose(name, t) : null;
      times.push(t * duration);
      action.time = phase * clip.duration;
      mix.update(0);
      source.scene.updateMatrixWorld(true);
      for (const [j, b] of bones.entries()) {
        if (b.plate) {
          rot[j]
            .copy(rot[names.get('clavicle_' + b.plate)])
            .slerp(rot[names.get('upperarm_' + b.plate)], 0.45);
        } else if (b.attachment) {
          if (b.attachment.part === 'wing_fan' && fit.wings.linkedFan)
            flexWingFan(rot[b.parent], b.attachment.sign, t, flight, rot[j]);
          else wingRotation(b.attachment, name, t, flight, rot, names, rot[j]);
        } else if (b.drape) {
          // A continuous panel follows the leading or trailing leg, not two opposite shin rotations.
          const inverse = q.copy(rot[0]).invert(),
            reach = (fit.knee - fit.hem) / (fit.knee - fit.ankle[1]);
          let sweep = 0;
          for (const side of ['l', 'r']) {
            const knee = pos[names.get('calf_' + side)],
              ankle = pos[names.get('foot_' + side)],
              hip = pos[names.get('thigh_' + side)];
            for (const fraction of [0, reach]) {
              tmp.copy(knee).lerp(ankle, fraction).sub(hip).applyQuaternion(inverse);
              sweep = Math.max(sweep, Math.atan2(b.drape * tmp.z, -tmp.y));
            }
          }
          rot[j]
            .copy(rot[0])
            .multiply(
              q.setFromAxisAngle(
                pitchAxis,
                -b.drape *
                  Math.min(
                    sweep *
                      (fit.sweptHem
                        ? (fit.sweptHem.swing ?? 1.16)
                        : fit.garmentWaist
                          ? 0.65
                          : 0.86),
                    fit.sweptHem ? 1.35 : Math.PI / 3
                  )
              )
            );
        } else {
          b.src.getWorldQuaternion(rot[j]).multiply(b.srcRest).normalize();
          if (centers) rot[j].slerp(centers[j], 1 - weighty.swing);
          if (fit.sweptHem && /^(thigh|calf|foot|ball)_/.test(b.name))
            rot[j].slerp(
              rot[0],
              name === 'Run' ? (fit.sweptHem.runDamping ?? 0.2) : (fit.sweptHem.restDamping ?? 0.13)
            );
          if (b.armAlignment) rot[j].multiply(b.armAlignment);
          if (fit.armRoom || flight) adjustBody(rot[j], b.name, fit, flight);
          if (flight && fit.armWings) featherArmPose(b, name, t, flight, rot, names, rot[j]);
        }
        if (fit.spectral && !flight) {
          // A glide trails the legs and robe behind the torso without inserting a footfall.
          const pace = name === 'Run' ? 1 : name === 'Walk' ? 0.48 : 0;
          const trailing = b.drape || /^(thigh|calf|foot|ball)_/.test(b.name);
          const lean = /^(Head|neck_01)$/.test(b.name) ? 0.25 : 1;
          const pitch =
            pace * (trailing ? 0.59 : 0.25) +
            (trailing ? 0.036 : 0.014) * Math.sin(2 * Math.PI * phase);
          rot[j].premultiply(q.setFromAxisAngle(pitchAxis, pitch * lean));
        }
        if (b.parent < 0)
          pos[j]
            .copy(b.src.getWorldPosition(tmp))
            .sub(b.srcOrigin)
            .multiplyScalar(b.p.y / b.srcOrigin.y)
            .add(b.p);
        else pos[j].copy(b.offset).applyQuaternion(rot[b.parent]).add(pos[b.parent]);
        q.copy(rot[j]);
        if (b.parent >= 0) q.premultiply(rot[b.parent].clone().invert());
        const track = tracks[j];
        if (track.length && q.dot(new T.Quaternion().fromArray(track, track.length - 4)) < 0)
          q.set(-q.x, -q.y, -q.z, -q.w);
        track.push(...q.toArray());
        whole[j]
          .makeRotationFromQuaternion(rot[j])
          .setPosition(tmp.copy(b.p).applyQuaternion(rot[j]).negate().add(pos[j]));
        if (b.drape && skirtRoom)
          whole[j]
            .scale(skirtRoom)
            .setPosition(
              tmp.copy(b.p).multiply(skirtRoom).applyQuaternion(rot[j]).negate().add(pos[j])
            );
      }
      let floor = Infinity;
      for (const i of soles) {
        let y = 0;
        for (let k = 0; k < 4; k++)
          if (ws[i * 4 + k])
            y += tmp.copy(points[i]).applyMatrix4(whole[js[i * 4 + k]]).y * ws[i * 4 + k];
        floor = Math.min(floor, y);
      }
      let clearance = 0;
      if (name === 'Run' && !fit.spectral) {
        clearance = Infinity;
        for (const id of ['foot_l', 'foot_r', 'ball_l', 'ball_r']) {
          const b = bones[names.get(id)];
          clearance = Math.min(clearance, b.src.getWorldPosition(tmp).y - b.srcOrigin.y);
        }
        clearance =
          ((Math.max(0, clearance) * bones[0].p.y) / bones[0].srcOrigin.y) * (weighty?.lift ?? 1);
      }
      let rootY = pos[0].y + clearance - floor;
      if (name === 'Idle' && f === 0) neutralRootY = rootY;
      if (flight) rootY = T.MathUtils.lerp(rootY, neutralRootY + scale * flight.bob, flight.air);
      if (fit.spectral)
        rootY += scale * (0.13 + (name === 'Run' ? 0.012 : 0.025) * Math.sin(phase * 2 * Math.PI));
      translations.push(pos[0].x, rootY, pos[0].z);
    }
    mix.stopAllAction();
    mix.uncacheRoot(source.scene);
    source.scene.updateMatrixWorld(true);
    const time = accessor(times, 'SCALAR', 5126),
      samplers = [],
      channels = [];
    const add = (node, path, values, type) => {
      samplers.push({ input: time, output: accessor(values, type, 5126), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path } });
    };
    add(first, 'translation', translations, 'VEC3');
    tracks.forEach((track, j) => add(first + j, 'rotation', track, 'VEC4'));
    if (skirtRoom)
      bones.forEach((b, j) => {
        if (b.drape)
          add(
            first + j,
            'scale',
            times.flatMap(() => skirtRoom.toArray()),
            'VEC3'
          );
      });
    doc.animations.push({
      name: fit.spectral ? (spectralGaits[name]?.name ?? name) : name,
      samplers,
      channels,
    });
  }
  doc.buffers[0].byteLength = offset;
  return pack(doc, parts);
}

async function writeVariant(dir, filename, result) {
  const output = path.join(dir, filename);
  try {
    await fs.writeFile(output, result, { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    if (!(await fs.readFile(output)).equals(result))
      throw new Error(`Move the previous private variant before rebuilding ${filename}`);
  }
  console.log(`${filename}: ${hash(result)}`);
}

async function main() {
  const input = process.argv[2];
  if (!input || !path.isAbsolute(input))
    throw new Error('Specify an absolute private source directory.');
  const dir = await fs.realpath(input),
    root = await fs.realpath(path.resolve(__dirname, '../..'));
  const rel = path.relative(root, dir);
  if (!path.isAbsolute(rel) && !rel.startsWith('..' + path.sep))
    throw new Error('Character originals and fitted GLBs must remain outside the checkout.');
  if (process.argv[3] === '--existing-hands') {
    const {
      files,
    } = require('../../assets/animated-sprites/source-packs/characters/HEARTHFOLD-PILOT.json');
    for (const id of ['hearthfold-mummy', 'hearthfold-zombie']) {
      const entry = files.find((f) => f.assetId === id);
      const bytes = await fs.readFile(path.join(dir, entry.source));
      if (hash(bytes) !== entry.sourceSha256)
        throw new Error(`Unexpected animated source for ${id}`);
      await writeVariant(
        dir,
        entry.source.replace('_Anim.glb', '_FingerFit.glb'),
        fitRigidPalms(bytes)
      );
    }
    return;
  }
  const groups = new Map([
    [undefined, fits],
    ['--encounter-enemies', encounterFits],
    ['--bosses', bossFits],
    ['--remaining-bosses', remainingBossFits],
    ['--complete-roster', rosterFits],
  ]);
  if (!groups.has(process.argv[3])) throw new Error('Unknown enemy preparation mode.');
  const motion = await fs.readFile(path.join(dir, 'UAL1_Standard.glb'));
  if (hash(motion) !== motionHash)
    throw new Error('Unexpected Quaternius in-place Standard source.');
  const subset = extractAnimationBundle(motion, Object.values(motions), { rigOnly: true });
  const source = await new GLTFLoader().parseAsync(Uint8Array.from(subset).buffer, '');
  source.scene.updateMatrixWorld(true);
  for (const [name, fit] of Object.entries(groups.get(process.argv[3]))) {
    const stem = `HF_Chr_${name}_01`,
      raw = await fs.readFile(path.join(dir, stem + '.glb'));
    if (hash(raw) !== fit.hash) throw new Error(`Unexpected static source for ${name}`);
    try {
      await writeVariant(dir, stem + '_PilotRig.glb', rig(raw, fit, source));
    } catch (error) {
      throw new Error(`${name}: ${error.message}`, { cause: error });
    }
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
