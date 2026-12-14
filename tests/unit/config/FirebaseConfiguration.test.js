/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import config from '../../../src/config/FirebaseConfig.json';

const root = path.resolve(__dirname, '..', '..', '..');

test('Firebase web settings contain only the public configuration for the selected project', () => {
  expect(Object.keys(config).sort()).toEqual(
    ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'].sort()
  );
  expect(config.authDomain).toBe(`${config.projectId}.firebaseapp.com`);
  expect(config.storageBucket).toBe(`${config.projectId}.firebasestorage.app`);
  expect(config.appId).toMatch(new RegExp(`^1:${config.messagingSenderId}:web:[a-f0-9]+$`));
});

test('Firebase deployment matches the public project and selects the rule files exercised by emulators', () => {
  const project = JSON.parse(fs.readFileSync(path.join(root, '.firebaserc'), 'utf8'));
  const deployment = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  const emulators = JSON.parse(fs.readFileSync(path.join(root, 'firebase.emulators.json'), 'utf8'));
  expect(project.projects.default).toBe(config.projectId);
  expect(deployment.firestore.database).toBe('(default)');
  for (const resource of ['firestore', 'storage']) {
    expect(deployment[resource].rules).toBe(emulators[resource].rules);
    expect(fs.statSync(path.join(root, deployment[resource].rules)).isFile()).toBe(true);
  }
});
