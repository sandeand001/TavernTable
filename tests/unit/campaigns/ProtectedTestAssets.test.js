/** @jest-environment node */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { configureProtectedTestAssets } from '../../../tools/ci-protected-assets.js';
import { HEARTHFOLD_KEY_ID } from '../../../src/config/assets/HearthfoldAssets.js';

let directory;
let environment;

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-ci-assets-test-'));
  environment = {
    RUNNER_TEMP: directory,
    GITHUB_ENV: path.join(directory, 'github.env'),
    HEARTHFOLD_KEY: randomBytes(32).toString('base64'),
    QUATERNIUS_CHARACTER_KEY: randomBytes(32).toString('base64'),
  };
});

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true });
});

test('trusted CI exposes only a validated private key-file path and cleans up the file', async () => {
  const filename = await configureProtectedTestAssets('prepare', environment);
  const document = JSON.parse(await fs.readFile(filename, 'utf8'));
  expect(document.keys[HEARTHFOLD_KEY_ID]).toBe(environment.HEARTHFOLD_KEY);
  expect(document.keys['quaternius-character-v1']).toBe(environment.QUATERNIUS_CHARACTER_KEY);
  const exported = await fs.readFile(environment.GITHUB_ENV, 'utf8');
  expect(exported).toBe(`TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE=${filename}\n`);
  expect(exported).not.toContain(environment.HEARTHFOLD_KEY);
  expect(exported).not.toContain(environment.QUATERNIUS_CHARACTER_KEY);
  await configureProtectedTestAssets('cleanup', environment);
  await expect(fs.access(filename)).rejects.toMatchObject({ code: 'ENOENT' });
});

test.each(['', 'invalid-key'])(
  'an unavailable or invalid licensed key fails explicitly without leaving a private file (%s)',
  async (key) => {
    environment.HEARTHFOLD_KEY = key;
    await expect(configureProtectedTestAssets('prepare', environment)).rejects.toThrow();
    expect(await fs.readdir(directory)).toEqual([]);
  }
);

test('a Hearthfold-only CI keyring fails before protected character tests are enabled', async () => {
  delete environment.QUATERNIUS_CHARACTER_KEY;
  await expect(configureProtectedTestAssets('prepare', environment)).rejects.toThrow(
    'TAVERNTABLE_QUATERNIUS_CHARACTER_KEY'
  );
  expect(await fs.readdir(directory)).toEqual([]);
});

test('a pre-existing runner key file is neither overwritten nor removed after preparation fails', async () => {
  const filename = path.join(directory, 'taverntable-asset-keyring.json');
  await fs.writeFile(filename, 'another owner', { flag: 'wx' });
  await expect(configureProtectedTestAssets('prepare', environment)).rejects.toMatchObject({
    code: 'EEXIST',
  });
  expect(await fs.readFile(filename, 'utf8')).toBe('another owner');
});
