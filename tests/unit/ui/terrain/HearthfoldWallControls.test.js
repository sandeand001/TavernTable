import * as three from 'three';
import HearthfoldWallControls from '../../../../src/ui/terrain/HearthfoldWallControls.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { createHearthfoldCityWall } from '../../../../src/terrain/HearthfoldCityWalls.js';

function fixture(specs = []) {
  const engine = new TerrainEngine(80, 80);
  engine.activate();
  for (const spec of specs) engine.placeStructure(spec);
  const root = document.createElement('div');
  document.body.append(root);
  const gm = {
    terrainEngine: engine,
    campaignMapId: 'outside',
    campaignWorld: { getMap: () => ({}) },
    characterServices: { sessionRole: 'dm', library: { saveScene: jest.fn() } },
    sceneAutosave: { ready: true, flush: jest.fn(async () => {}), subscribe: () => () => {} },
    spatial: { tileWorldSize: 1 },
    threeSceneManager: { three, scene: new three.Scene() },
  };
  return { engine, gm, controls: new HearthfoldWallControls({ root, gameManager: gm }) };
}

afterEach(() => document.body.replaceChildren());

test('wall controls extend with a free angle without copying the first native stair', async () => {
  const { engine, gm, controls } = fixture();
  controls.field('new-x').value = '100';
  controls.field('new-z').value = '100';
  controls.root.querySelector('[data-wall-check="new-stair"]').checked = true;
  await controls.perform('place');
  expect(engine.geometry.getStructures()).toHaveLength(1);
  controls.field('turn').value = '17.5';
  await controls.perform('extend');
  const specs = engine.geometry.getStructures();
  expect(specs).toHaveLength(2);
  expect(specs[1].angleRadians).toBeCloseTo((17.5 * Math.PI) / 180);
  expect(specs.filter((spec) => spec.wallStairs)).toHaveLength(1);
  expect(gm.sceneAutosave.flush).toHaveBeenCalledTimes(2);
  expect(controls.status.textContent).toMatch(/saved/);
  controls.dispose();
});

test('wall snap controls show actual immutable geometry and Cancel never saves the preview', async () => {
  const a = createHearthfoldCityWall({ id: 'target', xFeet: 100, zFeet: 100 });
  const b = createHearthfoldCityWall({ id: 'moving', xFeet: 250, zFeet: 250 });
  const { engine, gm, controls } = fixture([a, b]);
  controls.selected.value = b.id;
  controls.selectionSignature = null;
  controls.render();
  const angle = (17 * Math.PI) / 180,
    half = a.lengthFeet / 2;
  controls.field('x').value = String(a.xFeet + half + half * Math.cos(angle) + 2);
  controls.field('z').value = String(a.zFeet + half * Math.sin(angle) - 1);
  controls.field('angle').value = '17';
  controls.target.value = a.id;
  const before = engine.geometry.save();
  await controls.perform('preview');
  expect(controls.preview?.wallRun).toBe(true);
  expect(
    gm.threeSceneManager.scene
      .getObjectByName('HearthfoldWallSnapPreview')
      .geometry.getAttribute('position').count
  ).toBeGreaterThan(0);
  expect(engine.geometry.save()).toEqual(before);
  await controls.perform('cancel');
  expect(gm.sceneAutosave.flush).not.toHaveBeenCalled();
  expect(engine.geometry.save()).toEqual(before);
  expect(gm.threeSceneManager.scene.getObjectByName('HearthfoldWallSnapPreview')).toBeUndefined();
  await controls.perform('preview');
  await controls.perform('apply');
  expect(gm.sceneAutosave.flush).toHaveBeenCalledTimes(1);
  expect(
    engine.geometry.save().volumes.filter((volume) => volume.id.includes('-native-cap-'))
  ).toHaveLength(2);
  controls.dispose();
});
