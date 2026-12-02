const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const tar = require('tar');

const run = promisify(execFile);
const root = path.resolve(__dirname, '..');
const destination = path.join(root, 'tools', 'vendor');
const upstreamVersion = '13.1.0';
const patchedVersion = '13.1.0-taverntable.1';
const upstreamIntegrity =
  'sha512-FpNzOLFACKG0oRBYbZ5WOeWD1EqRTIWX90MaRIWTO18lVYPx8fqIjrdS3pihjnCkSmgop6zVGkSqg1vXZLksuw==';

async function main() {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run npm run tooling:rebuild-node-gyp');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-node-gyp-vendor-'));
  const pack = async (cwd, args) => {
    const result = await run(
      process.execPath,
      [npm, 'pack', '--ignore-scripts', '--json', ...args],
      { cwd, maxBuffer: 1024 * 1024 }
    );
    return JSON.parse(result.stdout)[0];
  };
  try {
    const original = await pack(folder, [
      `node-gyp@${upstreamVersion}`,
      '--registry=https://registry.npmjs.org',
      '--pack-destination',
      folder,
    ]);
    const archive = path.join(folder, original.filename);
    const bytes = await fs.readFile(archive);
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    if (integrity !== upstreamIntegrity || original.integrity !== upstreamIntegrity)
      throw new Error('The upstream node-gyp package does not match the reviewed release');
    await tar.extract({ file: archive, cwd: folder });
    const source = path.join(folder, 'package');
    const patch = path.join(destination, 'node-gyp-tar8.patch');
    await run('git', ['apply', '--check', patch], { cwd: source });
    await run('git', ['apply', patch], { cwd: source });
    const result = await pack(source, ['--pack-destination', destination]);
    if (result.version !== patchedVersion)
      throw new Error('The packed build tool does not have the reviewed patched version');
    const manifest = {
      upstream: `https://registry.npmjs.org/node-gyp/-/node-gyp-${upstreamVersion}.tgz`,
      upstreamIntegrity,
      version: patchedVersion,
      archive: result.filename,
      integrity: result.integrity,
      patchSHA256: createHash('sha256')
        .update(await fs.readFile(patch))
        .digest('hex'),
    };
    await fs.writeFile(
      path.join(destination, 'node-gyp.provenance.json'),
      JSON.stringify(manifest, null, 2) + '\n'
    );
    console.log(`${result.filename}: ${result.integrity}`);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('[vendor-node-gyp]', error);
  process.exitCode = 1;
});
