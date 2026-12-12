const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readSource, prepare } = require('./prepare-melee.js');

const root = path.resolve(__dirname, '..', '..');
const sourcePath =
  'assets/animated-sprites/source-packs/animations/universal-animation-library-quaternius/contents/Source/Unreal-Godot/UAL1.glb';
const output = 'assets/animated-sprites/UAL1-BladeCycles.glb';
const disk = (file) => path.join(root, ...file.split('/'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
assert(
  process.argv.slice(2).every((argument) => argument === '--check'),
  'Use --check or no arguments'
);
const source = readSource(disk(sourcePath));
const result = prepare(
  source,
  ['Sword_Attack', 'Sword_Attack_Standing'].map((name) => [name, [name]])
);
const manifest = Buffer.from(
  JSON.stringify(
    {
      schemaVersion: 1,
      license: 'CC0-1.0',
      source: sourcePath,
      sourceSha256: hash(source.bytes),
      output,
      bytes: result.bytes.length,
      sha256: hash(result.bytes),
      clips: result.catalog,
    },
    null,
    2
  ) + '\n'
);
const manifestPath = output.replace(/\.glb$/, '.manifest.json');
if (process.argv.includes('--check')) {
  assert(result.bytes.equals(fs.readFileSync(disk(output))), 'Blade cycles need regeneration');
  assert(
    manifest.equals(fs.readFileSync(disk(manifestPath))),
    'Blade-cycle manifest needs regeneration'
  );
} else {
  fs.writeFileSync(disk(output), result.bytes);
  fs.writeFileSync(disk(manifestPath), manifest);
}
console.log(
  `Complete blade cycles: ${result.catalog.length} motions; ${result.bytes.length} bytes`
);
