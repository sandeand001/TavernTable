const { Matrix4, Vector3, MathUtils } = require('three');

const digits = ['index', 'middle', 'ring', 'pinky', 'thumb', 'outer'];
const links = [0, 0.45, 0.76, 1];

function distributeFingerWeights(
  weights,
  vertex,
  side,
  landmarks,
  sigma,
  digitNames = digits,
  radius = 1
) {
  const hand = weights.get('hand' + side);
  if (!(hand > 0)) return false;
  const fingers = landmarks
    .map(([start, end], i) => {
      const base = new Vector3(...start),
        dir = new Vector3(...end).sub(base);
      const t = vertex.clone().sub(base).dot(dir) / dir.lengthSq();
      const d = base.addScaledVector(dir, Math.max(0, Math.min(1, t))).distanceToSquared(vertex);
      return { i, t, d };
    })
    .sort((a, b) => a.d - b.d)
    .slice(0, 2);
  // Blend neighbouring lanes where the mitten or glove web is one continuous surface.
  const other = Math.exp(-(fingers[1].d - fingers[0].d) / (2 * sigma * sigma));
  const s = MathUtils.smoothstep;
  let remaining = hand;
  fingers.forEach(({ i, t, d }, index) => {
    const share = (index ? other : 1) / (1 + other);
    const amount =
      hand * share * s(t, -0.12, 0.15) * (1 - s(Math.sqrt(d), 0.028 * radius, 0.059 * radius));
    const mid = s(t, links[1] - 0.12, links[1] + 0.12),
      end = s(t, links[2] - 0.1, links[2] + 0.1);
    [1 - mid, mid - end, end].forEach((w, k) => {
      const joint = `${digitNames[i]}_0${k + 1}${side}`;
      weights.set(joint, (weights.get(joint) ?? 0) + amount * w);
    });
    remaining -= amount;
  });
  weights.set('hand' + side, remaining);
  return remaining < hand;
}

function fitRigidPalms(source) {
  const bytes = Buffer.from(source),
    end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.toString('utf8', 20, end));
  const skin = doc.skins[0],
    attrs = doc.meshes[0].primitives[0].attributes;
  function attribute(index, Type, components) {
    const a = doc.accessors[index],
      v = doc.bufferViews[a.bufferView];
    if (
      v.byteStride ||
      a.sparse ||
      v.buffer !== 0 ||
      a.componentType !== (Type === Float32Array ? 5126 : 5121)
    )
      throw new Error('Unexpected layout in the pinned Hearthfold skin.');
    return new Type(
      bytes.buffer,
      bytes.byteOffset + end + 8 + (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
      a.count * components
    );
  }
  const positions = attribute(attrs.POSITION, Float32Array, 3),
    joints = attribute(attrs.JOINTS_0, Uint8Array, 4);
  const weights = attribute(attrs.WEIGHTS_0, Float32Array, 4),
    bind = attribute(skin.inverseBindMatrices, Float32Array, 16);
  const names = skin.joints.map((n) => doc.nodes[n].name),
    ids = new Map(names.map((n, i) => [n, i]));
  const at = (name) => {
    if (!ids.has(name)) throw new Error(`Missing hand landmark ${name}`);
    return new Vector3()
      .setFromMatrixPosition(new Matrix4().fromArray(bind, ids.get(name) * 16).invert())
      .toArray();
  };
  for (const side of ['_l', '_r']) {
    const landmarks = digits
      .filter((d) => ids.has(`${d}_01${side}`))
      .map((d) => [at(`${d}_01${side}`), at(`${d}_04_leaf${side}`)]);
    const hand = ids.get('hand' + side),
      v = new Vector3();
    let changed = 0;
    for (let i = 0; i < positions.length / 3; i++) {
      const offset = 4 * i;
      if (!joints.subarray(offset, offset + 4).includes(hand)) continue;
      const row = new Map();
      for (let k = 0; k < 4; k++) {
        const n = names[joints[offset + k]];
        if (weights[offset + k] > 0) row.set(n, (row.get(n) ?? 0) + weights[offset + k]);
      }
      if (!distributeFingerWeights(row, v.fromArray(positions, i * 3), side, landmarks, 0.011))
        continue;
      const top = [...row]
        .filter(([, w]) => w > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);
      const sum = top.reduce((a, [, w]) => a + w, 0);
      for (let k = 0; k < 4; k++) {
        joints[offset + k] = k < top.length ? ids.get(top[k][0]) : 0;
        weights[offset + k] = k < top.length ? top[k][1] / sum : 0;
      }
      changed++;
    }
    if (!changed) throw new Error(`The pinned skin has no ${side} palm vertices to articulate.`);
  }
  return bytes;
}
module.exports = { digits, links, distributeFingerWeights, fitRigidPalms };
