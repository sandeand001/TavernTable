/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectViolations } from '../../../tools/check-layering.js';

let root;
const write = (relative, source) => {
  const filename = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return filename;
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'taverntable-layering-'));
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

test('checks actual import, re-export, alias, dynamic and require edges without matching comments', () => {
  write('src/ui/View.js', 'export const render = () => {};');
  write(
    'src/domain/State.js',
    `export { render } from '../ui/View.js'; export const view = () => import('@/ui/View.js');`
  );
  write(
    'src/terrain/TerrainEngine.js',
    `import { Color } from 'three'; export const renderer = () => require('pixi.js');`
  );
  expect(
    collectViolations({ root })
      .map((entry) => entry.importSource)
      .sort()
  ).toEqual(['../ui/View.js', '@/ui/View.js', 'three', 'pixi.js'].sort());
  write('src/domain/State.js', '// import View from "../ui/View.js";\nexport const state = {};');
  write('src/terrain/TerrainEngine.js', `export const label = "from 'three' and PixiStub";`);
  expect(collectViolations({ root })).toEqual([]);
});

test('source parse and read failures cannot produce a clean layering result', () => {
  const filename = write('src/terrain/TerrainEngine.js', 'export const = ;');
  expect(() => collectViolations({ root })).toThrow(SyntaxError);
  write('src/terrain/TerrainEngine.js', 'export const state = {};');
  const read = fs.readFileSync;
  jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
    if (file === filename) throw new Error('fixture source unreadable');
    return read(file, ...args);
  });
  expect(() => collectViolations({ root })).toThrow('fixture source unreadable');
});
