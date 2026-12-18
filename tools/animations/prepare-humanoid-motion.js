const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { resolvePublicFile } = require('../public-files.js');
const {
  HUMANOID_MOTION_FILE,
  HUMANOID_MOTION_PATHS,
} = require('../../src/config/HumanoidActionCatalog.js');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, HUMANOID_MOTION_FILE);
const pin = path.join(root, 'src/config/token-adapter/HumanoidMotionDigest.js');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// FBX rotations involve transcendental functions whose last bits differ between Node and
// Chrome. Compile in the same engine and pinned modules as the playable browser reference.
async function encodeMotion(files) {
  const three = await import('three');
  const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
  const { gzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  const { cloneHumanoidRig } = await import('/src/scene/token-adapter/HumanoidRig.js');
  const { sha256 } = await import('/src/storage/sha256.js');
  const loader = new FBXLoader();
  const reader = new three.FileLoader().setResponseType('arraybuffer');
  const rigs = [];
  const rigIds = new Map();
  const sources = [];
  const frames = [];
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1)
    throw new Error('Little-endian build required');

  function transform(node) {
    if (!node.matrixAutoUpdate) throw new Error('Manual transforms require a new motion format');
    return {
      bone: !!node.isBone,
      name: node.name,
      position: node.position.toArray(),
      quaternion: node.quaternion.toArray(),
      scale: node.scale.toArray(),
      children: node.children.map(transform),
    };
  }

  function packTrack(track) {
    const { name, times, values, ValueTypeName: type } = track;
    if (
      !['quaternion', 'vector'].includes(type) ||
      track.getValueSize() !== (type === 'vector' ? 3 : 4)
    )
      throw new Error(`Unsupported motion track: ${name}`);
    if (!track.validate() || !times.length) throw new Error(`Invalid motion track: ${name}`);
    for (const floats of [times, values]) {
      if (!(floats instanceof Float32Array) || !floats.every(Number.isFinite))
        throw new Error(`Invalid motion samples: ${name}`);
      frames.push(floats);
    }
    return { name, type, interpolation: track.getInterpolation(), count: times.length };
  }

  for (const file of files) {
    if (!/^assets\/animated-sprites\/[^/\\]+\.fbx$/.test(file))
      throw new Error(`Invalid motion source: ${file}`);
    const bytes = await reader.loadAsync(file);
    const model = loader.parse(bytes, '');
    const rig = transform(cloneHumanoidRig(model, three));
    const key = JSON.stringify(rig);
    if (!rigIds.has(key)) rigIds.set(key, rigs.push(rig) - 1);
    const clips = model.animations.map(({ name, duration, blendMode, tracks }) => ({
      name,
      duration,
      blendMode,
      tracks: tracks.map(packTrack),
    }));
    if (!clips.some((clip) => clip.tracks.length && clip.duration > 0))
      throw new Error(`No motion in ${file}`);
    sources.push({ file, sha256: await sha256(bytes), rig: rigIds.get(key), clips });
  }

  // The length-prefixed JSON ends on a float boundary. Track arrays follow in source order.
  const json = new TextEncoder().encode(
    JSON.stringify({ version: 1, three: three.REVISION, rigs, sources })
  );
  const header = new Uint8Array(4 + Math.ceil(json.length / 4) * 4).fill(0x20);
  new DataView(header.buffer).setUint32(0, header.length - 4, true);
  header.set(json, 4);
  const data = await new Blob([header, ...frames]).arrayBuffer();
  return gzipSync(new Uint8Array(data), { level: 9, mtime: 0 }).toBase64();
}

async function prepareHumanoidMotion() {
  const { body } = await resolvePublicFile(root, '/');
  const imports = body.toString().match(/<script type="importmap">[\s\S]*?<\/script>/)?.[0];
  if (!imports) throw new Error('The application import map is missing');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const origin = 'https://motion.invalid';
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: imports });
      const file = await resolvePublicFile(root, decodeURIComponent(url.pathname));
      return route.fulfill({ path: file.filename, contentType: file.contentType });
    });
    await page.goto(origin);
    const encoded = await page.evaluate(encodeMotion, [...HUMANOID_MOTION_PATHS].sort());
    return Buffer.from(encoded, 'base64');
  } finally {
    await browser.close();
  }
}

async function main(mode) {
  if (!['--write', '--check'].includes(mode)) throw new Error('Choose --write or --check');
  const bytes = await prepareHumanoidMotion();
  const source =
    '// Generated by npm run resources:motion.\n' +
    `export const HUMANOID_MOTION_SHA256 =\n  '${sha256(bytes)}';\n`;
  if (mode === '--write') {
    await fs.writeFile(output, bytes);
    await fs.writeFile(pin, source);
  } else if (
    !(await fs.readFile(output)).equals(bytes) ||
    (await fs.readFile(pin, 'utf8')) !== source
  ) {
    throw new Error('Humanoid motion is stale; run npm run resources:motion');
  }
  console.log({
    mode,
    sources: HUMANOID_MOTION_PATHS.size,
    bytes: bytes.length,
    sha256: sha256(bytes),
  });
}

if (require.main === module)
  void main(process.argv[2]).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
