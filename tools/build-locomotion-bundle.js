const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const CLIPS = ['Crouch_Fwd_Loop', 'Crouch_Idle_Loop', 'Swim_Fwd_Loop', 'Swim_Idle_Loop'];
const SOURCE = [
  'assets',
  'animated-sprites',
  'source-packs',
  'animations',
  'universal-animation-library-quaternius',
  'contents',
  'Universal Animation Library[Standard]',
  'Unreal-Godot',
  'UAL1_Standard.glb',
];
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const padded = (bytes, fill = 0) =>
  Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, fill)]);

function extractAnimationBundle(bytes, clips, { rigOnly = false } = {}) {
  if (
    bytes.length < 28 ||
    bytes.readUInt32LE(0) !== 0x46546c67 ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length ||
    bytes.readUInt32LE(16) !== 0x4e4f534a
  )
    throw new Error('Animation input must be a complete GLB 2.0 file');
  const jsonLength = bytes.readUInt32LE(12);
  const binaryHeader = 20 + jsonLength;
  if (binaryHeader + 8 > bytes.length || bytes.readUInt32LE(binaryHeader + 4) !== 0x004e4942)
    throw new Error('Animation input needs one embedded binary chunk');
  const document = JSON.parse(bytes.toString('utf8', 20, binaryHeader).trim());
  const binary = bytes.subarray(binaryHeader + 8);
  if (
    document.buffers?.length !== 1 ||
    document.buffers[0].uri ||
    document.extensionsRequired?.length ||
    document.images?.length
  )
    throw new Error('Animation extraction requires a self-contained native export');
  if (rigOnly) {
    for (const node of document.nodes) {
      delete node.mesh;
      delete node.skin;
    }
    delete document.meshes;
    delete document.materials;
  }
  const animations = clips.map((name) => {
    const matches = document.animations.filter((animation) => animation.name === name);
    if (matches.length !== 1) throw new Error(`Expected one authored ${name} animation`);
    return matches[0];
  });
  const used = new Set();
  const remember = (index) => {
    if (!Number.isInteger(index) || !document.accessors[index])
      throw new Error('Animation input has an invalid accessor reference');
    used.add(index);
  };
  for (const mesh of document.meshes ?? [])
    for (const primitive of mesh.primitives) {
      if (primitive.extensions)
        throw new Error('Compressed native geometry is unsupported by animation extraction');
      for (const index of Object.values(primitive.attributes)) remember(index);
      if (primitive.indices !== undefined) remember(primitive.indices);
      for (const target of primitive.targets ?? [])
        for (const index of Object.values(target)) remember(index);
    }
  for (const skin of document.skins ?? [])
    if (skin.inverseBindMatrices !== undefined) remember(skin.inverseBindMatrices);
  for (const animation of animations)
    for (const sampler of animation.samplers) {
      remember(sampler.input);
      remember(sampler.output);
    }
  const accessorIndices = [...used].sort((a, b) => a - b);
  const accessorMap = new Map(accessorIndices.map((old, index) => [old, index]));
  const accessors = accessorIndices.map((index) => document.accessors[index]);
  const viewIndices = new Set();
  for (const accessor of accessors) {
    if (accessor.bufferView !== undefined) viewIndices.add(accessor.bufferView);
    if (accessor.sparse) {
      viewIndices.add(accessor.sparse.indices.bufferView);
      viewIndices.add(accessor.sparse.values.bufferView);
    }
  }
  const views = [...viewIndices].sort((a, b) => a - b);
  const viewMap = new Map(views.map((old, index) => [old, index]));
  const parts = [];
  let offset = 0;
  const bufferViews = views.map((index) => {
    const view = document.bufferViews[index];
    const start = view?.byteOffset ?? 0;
    if (
      !view ||
      view.buffer !== 0 ||
      !Number.isInteger(start) ||
      !Number.isInteger(view.byteLength) ||
      start < 0 ||
      view.byteLength < 0 ||
      start + view.byteLength > binary.length
    )
      throw new Error('Animation input has an invalid embedded buffer view');
    const part = padded(binary.subarray(start, start + view.byteLength));
    const result = { ...view, byteOffset: offset };
    parts.push(part);
    offset += part.length;
    return result;
  });
  for (const accessor of accessors) {
    if (accessor.bufferView !== undefined) accessor.bufferView = viewMap.get(accessor.bufferView);
    if (accessor.sparse) {
      accessor.sparse.indices.bufferView = viewMap.get(accessor.sparse.indices.bufferView);
      accessor.sparse.values.bufferView = viewMap.get(accessor.sparse.values.bufferView);
    }
  }
  for (const mesh of document.meshes ?? [])
    for (const primitive of mesh.primitives) {
      primitive.attributes = Object.fromEntries(
        Object.entries(primitive.attributes).map(([key, index]) => [key, accessorMap.get(index)])
      );
      if (primitive.indices !== undefined) primitive.indices = accessorMap.get(primitive.indices);
      for (const target of primitive.targets ?? [])
        for (const key of Object.keys(target)) target[key] = accessorMap.get(target[key]);
    }
  for (const skin of document.skins ?? [])
    if (skin.inverseBindMatrices !== undefined)
      skin.inverseBindMatrices = accessorMap.get(skin.inverseBindMatrices);
  for (const animation of animations)
    for (const sampler of animation.samplers) {
      sampler.input = accessorMap.get(sampler.input);
      sampler.output = accessorMap.get(sampler.output);
    }
  document.animations = animations;
  document.accessors = accessors;
  document.bufferViews = bufferViews;
  document.buffers = [{ byteLength: offset }];
  const json = padded(Buffer.from(JSON.stringify(document)), 0x20);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + offset, 8);
  header.writeUInt32LE(json.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const binaryChunk = Buffer.alloc(8);
  binaryChunk.writeUInt32LE(offset, 0);
  binaryChunk.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, json, binaryChunk, ...parts]);
}

function locomotionBundle(bytes) {
  return extractAnimationBundle(bytes, CLIPS);
}

async function main() {
  const [mode, sourceArgument] = process.argv.slice(2);
  if (!['--write', '--check'].includes(mode) || process.argv.length > 4)
    throw new Error('Use --write or --check, optionally followed by the native Standard GLB');
  const root = path.resolve(__dirname, '..');
  const source = await fs.readFile(sourceArgument ?? path.join(root, ...SOURCE));
  const bundle = locomotionBundle(source);
  const output = path.join(root, 'assets', 'animated-sprites', 'UAL1-Locomotion.glb');
  const manifest = {
    version: 1,
    creator: 'Quaternius',
    source: SOURCE.join('/'),
    sourceSHA256: digest(source),
    sourceURL: 'https://quaternius.itch.io/universal-animation-library',
    license: 'CC0 1.0 Universal',
    licenseURL: 'https://creativecommons.org/publicdomain/zero/1.0/',
    animations: CLIPS,
    outputSHA256: digest(bundle),
    outputBytes: bundle.length,
  };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  const manifestFile = output.replace(/\.glb$/, '.manifest.json');
  if (mode === '--write') {
    await fs.writeFile(output, bundle);
    await fs.writeFile(manifestFile, text);
  } else if (
    !(await fs.readFile(output)).equals(bundle) ||
    (await fs.readFile(manifestFile, 'utf8')) !== text
  )
    throw new Error('Native locomotion bundle or provenance changed; rebuild and validate');
  console.log(JSON.stringify({ mode, animations: CLIPS, bytes: bundle.length }));
}

if (require.main === module)
  void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

module.exports = { locomotionBundle, extractAnimationBundle };
