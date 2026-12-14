import MovementMediaControls from '../../../src/ui/terrain/MovementMediaControls.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';

let control, error;
beforeEach(() => {
  error = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
});
afterEach(() => {
  control?.dispose();
  control = null;
  error.mockRestore();
});
const settle = async () => {
  for (let tick = 0; tick < 8; tick++) await Promise.resolve();
};
function fixture(role = 'owner') {
  const root = document.createElement('div');
  const gameManager = {
    placedTokens: [],
    terrainEngine: new TerrainEngine(5, 5),
    characterServices: { sessionRole: role },
    token3DAdapter: { refreshMovementRange: jest.fn() },
    sceneAutosave: { changed: jest.fn(), flush: jest.fn().mockResolvedValue() },
  };
  control = new MovementMediaControls({ root, gameManager });
  return { root, gameManager, form: root.querySelector('form') };
}

test('the DM can save and remove actual map-owned media through the authoring form', async () => {
  const { root, gameManager, form } = fixture();
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(gameManager.terrainEngine.movementMedia.regions).toEqual([
    {
      id: 'media-1',
      kind: 'water',
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 5, y: 10, z: 5 } },
    },
  ]);
  expect(gameManager.sceneAutosave.flush).toHaveBeenCalled();
  root.querySelector('[data-media-id]').click();
  await settle();
  expect(gameManager.terrainEngine.movementMedia).toBeNull();
  expect(error).not.toHaveBeenCalled();
});

test('an empty required coordinate is rejected instead of silently becoming zero', async () => {
  const { gameManager, form } = fixture();
  form.elements.namedItem('xMin').value = '';
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(gameManager.terrainEngine.movementMedia).toBeNull();
  expect(control.status.textContent).toMatch(/bounds/);
  expect(error).toHaveBeenCalled();
});

test('players cannot author map media even if they invoke the form directly', async () => {
  const { gameManager, form } = fixture('player');
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
  expect(gameManager.terrainEngine.movementMedia).toBeNull();
  expect(control.status.textContent).toMatch(/Only the DM/);
  expect(error).toHaveBeenCalled();
});
