const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readSource, prepare } = require('./prepare-melee.js');

const root = path.resolve(__dirname, '..', '..');
const disk = (file) => path.join(root, ...file.split('/'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const packs = [
  {
    pack: 'universal-animation-library-quaternius',
    name: 'UAL1',
    clips: ['Sword_Idle', 'PunchKick_Enter', 'Spell_Simple_Idle_Loop'],
  },
  {
    pack: 'universal-animation-library-2-quaternius',
    name: 'UAL2',
    clips: ['Sword_Heavy_A', 'Bow_Aim_Neutral', 'Idle_Shield_Loop'],
  },
];

assert(
  process.argv.slice(2).every((argument) => argument === '--check'),
  'Use --check or no arguments'
);
for (const pack of packs) {
  const sourcePath = `assets/animated-sprites/source-packs/animations/${pack.pack}/contents/Source/Unreal-Godot/${pack.name}.glb`;
  const output = `assets/animated-sprites/${pack.name}-CombatStances.glb`;
  const source = readSource(disk(sourcePath));
  const result = prepare(
    source,
    pack.clips.map((name) => [name, [name]])
  );
  const manifest = Buffer.from(
    JSON.stringify(
      {
        schemaVersion: 1,
        license: 'CC0-1.0',
        source: sourcePath,
        sourceSha256: sha256(source.bytes),
        output,
        bytes: result.bytes.length,
        sha256: sha256(result.bytes),
        clips: result.catalog,
      },
      null,
      2
    ) + '\n'
  );
  const manifestPath = output.replace(/\.glb$/, '.manifest.json');
  if (process.argv.includes('--check')) {
    assert(result.bytes.equals(fs.readFileSync(disk(output))), `${output} needs regeneration`);
    assert(
      manifest.equals(fs.readFileSync(disk(manifestPath))),
      `${manifestPath} needs regeneration`
    );
  } else {
    fs.writeFileSync(disk(output), result.bytes);
    fs.writeFileSync(disk(manifestPath), manifest);
  }
  console.log(
    `${pack.name} combat stances ${process.argv.includes('--check') ? 'verified' : 'prepared'}: ${result.catalog.length} source motions; ${result.bytes.length} bytes`
  );
}
