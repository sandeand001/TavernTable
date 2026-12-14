const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '..', '..');
const sourcePath =
  'assets/animated-sprites/source-packs/animations/universal-animation-library-2-quaternius/contents/Source/Unreal-Godot/UAL2.glb';
const outputPath = 'assets/animated-sprites/UAL2-Melee.glb';
const manifestPath = 'assets/animated-sprites/UAL2-Melee.manifest.json';
const definitions = [
  ['Sword_Regular_A_WithRecovery', ['Sword_Regular_A', 'Sword_Regular_A_Rec']],
  ['Sword_Regular_B_WithRecovery', ['Sword_Regular_B', 'Sword_Regular_B_Rec']],
  ['Sword_Regular_C', ['Sword_Regular_C']],
];
const disk = (file) => path.join(root, ...file.split('/'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const align = (size) => Math.ceil(size / 4) * 4;

// -- Source decoding --
function readSource(file = disk(sourcePath)) {
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.readUInt32LE(0), 0x46546c67, 'Expected a GLB');
  assert.equal(bytes.readUInt32LE(4), 2, 'Expected GLB version 2');
  assert.equal(bytes.readUInt32LE(8), bytes.length, 'Invalid GLB length');
  assert.equal(bytes.readUInt32LE(16), 0x4e4f534a, 'Missing JSON chunk');
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + length).trim());
  assert.equal(bytes.readUInt32LE(24 + length), 0x004e4942, 'Missing binary chunk');
  assert.equal(json.buffers.length, 1, 'Expected an embedded buffer');
  assert(!json.images?.length && !json.extensionsRequired?.length, 'Unsupported source resources');
  return { bytes, json, binary: bytes.subarray(28 + length) };
}

function floatValues(source, index) {
  const accessor = source.json.accessors[index];
  assert.equal(accessor.componentType, 5126, 'Animation data must use floats');
  assert(!accessor.sparse && !accessor.normalized, 'Unsupported animation accessor');
  const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type];
  assert(width, 'Unsupported animation track shape');
  const view = source.json.bufferViews[accessor.bufferView];
  const values = [];
  for (let frame = 0; frame < accessor.count; frame++) {
    const offset =
      (view.byteOffset || 0) + (accessor.byteOffset || 0) + frame * (view.byteStride || width * 4);
    for (let component = 0; component < width; component++)
      values.push(source.binary.readFloatLE(offset + component * 4));
  }
  assert(values.every(Number.isFinite), 'Non-finite animation data');
  return { values, width, type: accessor.type };
}

// -- Deterministic GLB preparation --
function prepare(source, subsets = definitions) {
  const json = structuredClone(source.json);
  const originalAccessors = json.accessors;
  const originalViews = json.bufferViews;
  const accessors = [];
  const views = [];
  const chunks = [];
  let binaryLength = 0;
  const copied = new Map();
  const appendView = (bytes, metadata = {}) => {
    const offset = align(binaryLength);
    if (offset > binaryLength) chunks.push(Buffer.alloc(offset - binaryLength));
    chunks.push(bytes);
    binaryLength = offset + bytes.length;
    views.push({ ...metadata, buffer: 0, byteOffset: offset, byteLength: bytes.length });
    return views.length - 1;
  };
  const copyAccessor = (index) => {
    if (copied.has(index)) return copied.get(index);
    const accessor = structuredClone(originalAccessors[index]);
    assert(!accessor.sparse, 'Sparse geometry needs explicit preparation');
    const view = originalViews[accessor.bufferView];
    accessor.bufferView = appendView(
      source.binary.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength),
      view.byteStride ? { byteStride: view.byteStride } : {}
    );
    const result = accessors.push(accessor) - 1;
    copied.set(index, result);
    return result;
  };
  const appendFloats = (values, type) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
    const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
    const result = {
      bufferView: appendView(bytes),
      componentType: 5126,
      count: values.length / width,
      type,
    };
    if (type === 'SCALAR') {
      result.min = [bytes.readFloatLE(0)];
      result.max = [bytes.readFloatLE(bytes.length - 4)];
    }
    return accessors.push(result) - 1;
  };
  for (const node of json.nodes) {
    delete node.mesh;
    delete node.skin;
  }
  delete json.meshes;
  delete json.materials;
  for (const skin of json.skins || [])
    if (skin.inverseBindMatrices !== undefined)
      skin.inverseBindMatrices = copyAccessor(skin.inverseBindMatrices);

  const catalog = [];
  json.animations = subsets.map(([name, parts]) => {
    const animations = parts.map((part) => {
      const animation = source.json.animations.find((entry) => entry.name === part);
      assert(animation, `Missing source clip: ${part}`);
      return animation;
    });
    const durations = animations.map((animation) =>
      Math.max(
        ...animation.samplers.map((sampler) => floatValues(source, sampler.input).values.at(-1))
      )
    );
    const channels = [];
    const samplers = [];
    for (const first of animations[0].channels) {
      const times = [];
      const values = [];
      let offset = 0;
      let type;
      for (const [part, animation] of animations.entries()) {
        const channel = animation.channels.find(
          (entry) =>
            entry.target.node === first.target.node && entry.target.path === first.target.path
        );
        assert(channel, `Recovery is missing a channel: ${name}`);
        const sampler = animation.samplers[channel.sampler];
        assert.equal(sampler.interpolation || 'LINEAR', 'LINEAR');
        const input = floatValues(source, sampler.input).values;
        const output = floatValues(source, sampler.output);
        assert.equal(input[0], 0, 'Expected a zero-based source track');
        assert.equal(input.length * output.width, output.values.length);
        type = output.type;
        if (part > 0) {
          const previous = values.slice(-output.width);
          const next = output.values.slice(0, output.width);
          const direct = Math.max(...previous.map((value, index) => Math.abs(value - next[index])));
          const opposite =
            type === 'VEC4'
              ? Math.max(...previous.map((value, index) => Math.abs(value + next[index])))
              : Infinity;
          assert(Math.min(direct, opposite) < 0.005, `Discontinuous recovery: ${name}`);
        }
        for (let frame = part > 0 ? 1 : 0; frame < input.length; frame++) {
          times.push(input[frame] + offset);
          values.push(...output.values.slice(frame * output.width, (frame + 1) * output.width));
        }
        if (input.at(-1) < durations[part] - 1e-6) {
          times.push(offset + durations[part]);
          values.push(...output.values.slice(-output.width));
        }
        offset += durations[part];
      }
      samplers.push({
        input: appendFloats(times, 'SCALAR'),
        output: appendFloats(values, type),
        interpolation: 'LINEAR',
      });
      channels.push({ sampler: samplers.length - 1, target: structuredClone(first.target) });
    }
    catalog.push({
      name,
      sources: parts,
      sourceDurations: durations,
      duration: durations.reduce((sum, duration) => sum + duration, 0),
    });
    return { name, channels, samplers };
  });
  json.accessors = accessors;
  json.bufferViews = views;
  json.buffers = [{ byteLength: binaryLength }];
  const binary = Buffer.concat(chunks);
  const encoded = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.alloc(align(encoded.length), 0x20);
  encoded.copy(jsonChunk);
  const binChunk = Buffer.alloc(align(binary.length));
  binary.copy(binChunk);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + jsonChunk.length + binChunk.length, 8);
  header.writeUInt32LE(jsonChunk.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return { bytes: Buffer.concat([header, jsonChunk, binHeader, binChunk]), catalog };
}

function main() {
  assert(
    process.argv.slice(2).every((argument) => argument === '--check'),
    'Use --check or no arguments'
  );
  const source = readSource();
  const result = prepare(source);
  const manifest = Buffer.from(
    JSON.stringify(
      {
        schemaVersion: 1,
        license: 'CC0-1.0',
        source: sourcePath,
        sourceSha256: sha256(source.bytes),
        output: outputPath,
        bytes: result.bytes.length,
        sha256: sha256(result.bytes),
        clips: result.catalog,
      },
      null,
      2
    ) + '\n'
  );
  if (process.argv.includes('--check')) {
    assert(result.bytes.equals(fs.readFileSync(disk(outputPath))), 'Melee GLB needs regeneration');
    assert(
      manifest.equals(fs.readFileSync(disk(manifestPath))),
      'Melee manifest needs regeneration'
    );
  } else {
    fs.writeFileSync(disk(outputPath), result.bytes);
    fs.writeFileSync(disk(manifestPath), manifest);
  }
  console.log(
    `Melee subset ${process.argv.includes('--check') ? 'verified' : 'prepared'}: ${result.catalog.length} motions; ${result.bytes.length} bytes`
  );
}

module.exports = { readSource, prepare };
if (require.main === module) main();
