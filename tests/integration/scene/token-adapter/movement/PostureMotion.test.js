import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import {
  linkTokenCharacter,
  getTokenMovementSettings,
} from '../../../../../src/entities/creatures/TokenMovement.js';
import { connectCharacterServices } from '../../../../../src/ui/characters/characterServices.js';
import { TerrainEngine } from '../../../../../src/terrain/TerrainEngine.js';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
  humanoidBounds,
} from '../../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.services.falling.dispose();
    fixture.adapter.disposeMovementRange();
  }
});
afterAll(() => restoreFiles());

async function fixture() {
  localStorage.clear();
  const f = await createHumanoidFixture({ height: 0 });
  fixtures.push(f);
  f.gm.terrainEngine = new TerrainEngine(f.gm.cols, f.gm.rows);
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  linkTokenCharacter(f.token, library, library.create('Posture actor'));
  f.library = library;
  f.services = connectCharacterServices(f.gm, {
    library,
    catalog: { ruleset: '2014', classes: [] },
  });
  f.services.combat.startTurn(f.token);
  return f;
}

test('standing under a low ceiling is refused without clearing Prone or spending movement', async () => {
  const f = await fixture();
  f.library.edit(f.token.characterSheetId, { conditions: ['prone'] });
  f.adapter.syncProneState(f.token);
  for (let frame = 0; frame < 60; frame++) stepHumanoid(f, 1 / 60);
  f.gm.terrainEngine.addVolume({
    id: 'low-roof',
    bounds: { min: { x: 25, y: 2, z: 20 }, max: { x: 30, y: 3, z: 25 } },
  });
  const position = { ...f.token.world };
  await expect(f.services.falling.stand(f.token)).rejects.toThrow(/room|posture|ceiling/);
  expect(f.library.get(f.token.characterSheetId).conditions).toContain('prone');
  expect(f.services.combat.status(f.token).movement.spent).toBe(0);
  expect(f.token.world).toEqual(position);
});

test('manual squeezing uses native crouch movement and cannot release inside the low passage', async () => {
  const f = await fixture();
  f.gm.terrainEngine.addVolume({
    id: 'low-roof',
    bounds: { min: { x: 30, y: 3.3, z: 0 }, max: { x: 60, y: 4.3, z: 40 } },
  });
  const start = { ...f.token.world };
  await f.adapter.setSqueezing(f.token, true);
  expect(f.token.world).toEqual(start);
  expect(getTokenMovementSettings(f.token).squeezing).toBe(true);
  f.gm.playerInput = { movementMetric: () => 'physical', movementAllowance: () => 30 };
  const request = f.adapter.requestMoveToSurface(f.token, {
    kind: 'floor',
    point: { ...start, x: start.x + 1 },
    normal: { x: 0, y: 1, z: 0 },
  });
  expect(request.cost).toBeCloseTo(10, 8);
  const clips = new Set();
  for (let frame = 0; frame < 240 && f.adapter.isMovementInProgress(f.token); frame++) {
    stepHumanoid(f, 1 / 60);
    clips.add(f.data.current);
  }
  expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  for (let frame = 0; frame < 40; frame++) stepHumanoid(f, 1 / 60);
  expect(clips.has('squeezeWalk')).toBe(true);
  expect(clips.has('walk') || clips.has('run')).toBe(false);
  expect(f.data.current).toBe('squeezeIdle');
  expect(humanoidBounds(f).min.y).toBeCloseTo(0, 2);
  expect(f.token.world).toEqual({ ...start, x: start.x + 1 });
  delete f.gm.playerInput;
  const stopped = { ...f.token.world };
  await expect(f.adapter.setSqueezing(f.token, false)).rejects.toThrow(/room|posture|ceiling/);
  expect(getTokenMovementSettings(f.token).squeezing).toBe(true);
  expect(f.token.world).toEqual(stopped);
  expect(f.services.combat.status(f.token).movement.spent).toBeCloseTo(10, 8);
  f.gm.terrainEngine = new TerrainEngine(f.gm.cols, f.gm.rows);
  await f.adapter.setSqueezing(f.token, false);
  expect(getTokenMovementSettings(f.token).squeezing === true).toBe(false);
  expect(f.token.world).toEqual(stopped);
  expect(f.data.current).toBe('idle');
}, 60000);
