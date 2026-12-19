const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { GLTFLoader } = require('three/examples/jsm/loaders/GLTFLoader.js');
const { RADIAL_EMOTES } = require('../../src/config/HumanoidActionCatalog.js');
const { packs } = require('../../assets/animated-sprites/source-packs/SOURCE-PACK-MANIFEST.json');
const { extractAnimationBundle } = require('../build-locomotion-bundle.js');

const root = path.resolve(__dirname, '../..');
const sourceFolder = 'assets/animated-sprites/source-packs/animations';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const load = (bytes) => new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');

function signature(clip) {
  const hash = createHash('sha256');
  for (const track of clip.tracks) {
    hash.update(
      JSON.stringify([
        track.name,
        track.ValueTypeName,
        track.getInterpolation(),
        track.times.length,
        track.values.length,
      ])
    );
    for (const array of [track.times, track.values])
      hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  }
  return {
    name: clip.name,
    sources: [clip.name],
    sourceDurations: [clip.duration],
    duration: clip.duration,
    channels: clip.tracks.length,
    tracksSha256: hash.digest('hex'),
  };
}

async function main() {
  const { values } = parseArgs({
    options: { check: { type: 'boolean' }, 'source-dir': { type: 'string' } },
  });
  const sourceDir = values['source-dir'] ?? path.join(root, sourceFolder);
  const emotes = RADIAL_EMOTES.filter(({ animation }) => animation.rig === 'quaternius');
  const bundles = Map.groupBy(emotes, ({ animation }) => animation.path);
  for (const [library, groups] of Map.groupBy(
    [...bundles],
    ([file]) => path.basename(file).split('-')[0]
  )) {
    const pack = packs.find(({ inPlaceGLB }) => inPlaceGLB?.endsWith(`/${library}.glb`));
    assert(pack, `Unknown emote source library: ${library}`);
    const relative = path.posix.relative(sourceFolder, pack.inPlaceGLB);
    const source = await fs.readFile(path.join(sourceDir, relative));
    const sourceSha256 = sha256(source);
    const pin = pack.sourceFiles.find(({ path: file }) => relative === `${pack.id}/${file}`);
    assert.equal(
      sourceSha256,
      pin?.sha256,
      `Expected the verified in-place ${library} Source export`
    );
    const original = await load(source);
    for (const [output, actions] of groups) {
      const names = actions.map(({ animation }) => animation.clipName);
      const bytes = extractAnimationBundle(source, names, { rigOnly: true });
      const derivative = await load(bytes);
      const { meshes, images, textures } = derivative.parser.json;
      assert(
        !meshes?.length && !images?.length && !textures?.length,
        `Unexpected artwork: ${output}`
      );
      const clips = derivative.animations.map(signature);
      assert.deepEqual(
        clips,
        names.map((name) => signature(original.animations.find((clip) => clip.name === name))),
        `Changed source motion in ${output}`
      );
      const manifest =
        JSON.stringify(
          {
            schemaVersion: 1,
            creator: pack.creator,
            license: 'CC0-1.0',
            source: pack.inPlaceGLB,
            sourceURL: pack.source,
            sourceSha256,
            output,
            bytes: bytes.length,
            sha256: sha256(bytes),
            clips,
          },
          null,
          2
        ) + '\n';
      const file = path.join(root, output);
      const record = file.replace(/\.glb$/, '.manifest.json');
      if (values.check) {
        assert(bytes.equals(await fs.readFile(file)), `${output} needs regeneration`);
        assert.equal(await fs.readFile(record, 'utf8'), manifest, `${record} needs regeneration`);
        const entry = pack.runtime.additionalLibraries.find(({ path }) => path === output);
        assert.deepEqual(
          entry?.clips,
          names,
          `Update the source-pack clip inventory for ${output}`
        );
        assert.equal(
          entry.sha256,
          sha256(bytes),
          `Update the source-pack fingerprint for ${output}`
        );
      } else {
        await fs.writeFile(file, bytes);
        await fs.writeFile(record, manifest);
      }
      console.log(`${output}: ${clips.length} verified motions, ${bytes.length} bytes`);
    }
  }
}

if (require.main === module)
  void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
