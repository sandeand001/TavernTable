/** @jest-environment node */
import path from 'node:path';
import { cloudTestFiles } from '../../../tools/cloud/run-emulator-tests.js';

const root = path.resolve(__dirname, '..', '..', '..');

test('automatic cloud discovery contains only service integration files, never manual workloads', () => {
  const selected = cloudTestFiles(root);
  expect(selected.length).toBeGreaterThan(0);
  expect(new Set(selected).size).toBe(selected.length);
  for (const file of selected) {
    expect(path.relative(path.join(root, 'tests', 'cloud'), file)).not.toMatch(/^\.\./);
    expect(file).toMatch(/\.test\.js$/);
  }
  for (const profile of ['live-play', 'recovery', 'capacity']) {
    const manual = cloudTestFiles(root, profile);
    expect(manual).toHaveLength(1);
    expect(manual[0]).toMatch(/\.manual\.js$/);
    expect(selected).not.toContain(manual[0]);
  }
});

test('an unknown manual profile fails rather than falling back to an automatic or empty success', () => {
  expect(() => cloudTestFiles(root, 'unknown')).toThrow('Choose a manual cloud profile');
});
