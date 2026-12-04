const fs = require('node:fs/promises');
const path = require('node:path');

async function configureProtectedTestAssets(command, environment = process.env) {
  if (!['prepare', 'cleanup'].includes(command))
    throw new Error('Choose prepare or cleanup for protected test assets');
  if (typeof environment.RUNNER_TEMP !== 'string' || !path.isAbsolute(environment.RUNNER_TEMP))
    throw new Error('Protected test assets require the explicit runner temporary directory');
  const filename = path.join(environment.RUNNER_TEMP, 'taverntable-asset-keyring.json');
  if (command === 'cleanup') {
    await fs.rm(filename, { force: true });
    return;
  }
  if (!environment.HEARTHFOLD_KEY)
    throw new Error('Configure the private TAVERNTABLE_HEARTHFOLD_KEY Actions secret');
  if (!environment.QUATERNIUS_CHARACTER_KEY)
    throw new Error('Configure the private TAVERNTABLE_QUATERNIUS_CHARACTER_KEY Actions secret');
  if (typeof environment.GITHUB_ENV !== 'string' || !path.isAbsolute(environment.GITHUB_ENV))
    throw new Error('Protected test assets require the explicit Actions environment file');
  const { loadProtectedAssetKeys } = require('./cloud/protected-assets.js');
  const { HEARTHFOLD_KEY_ID } = require('../src/config/assets/HearthfoldAssets.js');
  let created = false;
  let published = false;
  try {
    await fs.writeFile(
      filename,
      JSON.stringify({
        version: 1,
        keys: {
          [HEARTHFOLD_KEY_ID]: environment.HEARTHFOLD_KEY,
          'quaternius-character-v1': environment.QUATERNIUS_CHARACTER_KEY,
        },
      }),
      { mode: 0o600, flag: 'wx' }
    );
    created = true;
    await loadProtectedAssetKeys(path.resolve(__dirname, '..'), filename);
    await fs.appendFile(
      environment.GITHUB_ENV,
      `TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE=${filename}\n`
    );
    published = true;
    return filename;
  } finally {
    if (created && !published) await fs.rm(filename, { force: true });
  }
}

if (require.main === module)
  configureProtectedTestAssets(process.argv[2]).catch((error) => {
    console.error('[ci-protected-assets]', error.message);
    process.exitCode = 1;
  });

module.exports = { configureProtectedTestAssets };
