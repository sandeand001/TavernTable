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
const packages = {
  'node-gyp': {
    upstreamVersion: '13.1.0',
    patchedVersion: '13.1.0-taverntable.1',
    upstreamIntegrity:
      'sha512-FpNzOLFACKG0oRBYbZ5WOeWD1EqRTIWX90MaRIWTO18lVYPx8fqIjrdS3pihjnCkSmgop6zVGkSqg1vXZLksuw==',
    patch: 'node-gyp-tar8.patch',
  },
  'firebase-tools': {
    upstreamVersion: '15.37.0',
    patchedVersion: '15.37.0-taverntable.1',
    upstreamIntegrity:
      'sha512-px7Du9nXLHxANs0RzqB5EPnVGNChJju9bTAEJewWniGKtJoFTMYgRIEH30FfA1llYK5LwgYCko3bcl0bIq4BvQ==',
    patch: 'firebase-tools-generation.patch',
  },
};

async function main() {
  const name = process.argv[2];
  if (!Object.hasOwn(packages, name)) throw new Error('Choose a reviewed toolchain package');
  const { upstreamVersion, patchedVersion, upstreamIntegrity, patch: patchName } = packages[name];
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error(`Run npm run tooling:rebuild-${name}`);
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), `taverntable-${name}-vendor-`));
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
      `${name}@${upstreamVersion}`,
      '--registry=https://registry.npmjs.org',
      '--pack-destination',
      folder,
    ]);
    const archive = path.join(folder, original.filename);
    const bytes = await fs.readFile(archive);
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    if (integrity !== upstreamIntegrity || original.integrity !== upstreamIntegrity)
      throw new Error(`The upstream ${name} package does not match the reviewed release`);
    await tar.extract({ file: archive, cwd: folder });
    const source = path.join(folder, 'package');
    const patch = path.join(destination, patchName);
    await run('git', ['apply', '--check', patch], { cwd: source });
    await run('git', ['apply', patch], { cwd: source });
    const result = await pack(source, ['--pack-destination', destination]);
    if (result.version !== patchedVersion)
      throw new Error('The packed tool does not have the reviewed patched version');
    const paths = (value) => value.files.map((file) => file.path).sort();
    if (JSON.stringify(paths(original)) !== JSON.stringify(paths(result)))
      throw new Error('The patched package must retain every upstream file and license');
    const manifest = {
      upstream: `https://registry.npmjs.org/${name}/-/${name}-${upstreamVersion}.tgz`,
      upstreamIntegrity,
      version: patchedVersion,
      archive: result.filename,
      integrity: result.integrity,
      patchSHA256: createHash('sha256')
        .update(await fs.readFile(patch))
        .digest('hex'),
    };
    await fs.writeFile(
      path.join(destination, `${name}.provenance.json`),
      JSON.stringify(manifest, null, 2) + '\n'
    );
    console.log(`${result.filename}: ${result.integrity}`);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('[vendor-package]', error);
  process.exitCode = 1;
});
