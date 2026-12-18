import CampaignMapControls from '../../../src/ui/campaigns/CampaignMapControls.js';
import MapCreationControls from '../../../src/ui/terrain/MapCreationControls.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { captureCampaignScene, restoreCampaignScene } from '../../../src/campaigns/SceneWorld.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { sceneState } from '../../helpers/sceneState.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { ThreeSceneManager } from '../../../src/scene/ThreeSceneManager.js';
import { reconcileCavernScene } from '../../../src/campaigns/CavernAssembly.js';
import { reconcileBuildingScene } from '../../../src/campaigns/BuildingAssembly.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import {
  addBlankLocationMap,
  ensureCampaignLocations,
} from '../../../src/campaigns/CampaignLocations.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let gm, controls, creation;

beforeEach(async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const scene = sceneState();
  scene.terrain.heights = scene.terrain.heights.map((row) => row.map(() => 0));
  const world = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
  world.addMap({
    id: 'inside',
    name: 'Interior',
    originFeet: { x: 10, y: 0, z: 0 },
    quarterTurns: 0,
    base: 'floor',
    grid: { ...scene.grid },
    terrain: { ...scene.terrain },
  });
  const saved = world.save();
  saved.view.focusTokenId = 'token-1';
  saved.creatures.push({
    ...saved.creatures[0],
    id: 'token-2',
    instanceNumber: 2,
    name: 'Inside Scout',
    mapId: 'inside',
    gridX: 3,
    gridY: 2,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 2.5 } },
  });
  saved.tokenCounters.nextId = 2;
  saved.tokenCounters.types[0][1] = 2;
  gm = createCampaignBoard(library);
  await restoreCampaignScene(gm, saved, library, gm.characterServices.combat);
  controls = new CampaignMapControls({ gameManager: gm });
  document.body.append(controls.root);
  const root = document.createElement('section');
  document.body.append(root);
  creation = new MapCreationControls({ root, gameManager: gm });
});

afterEach(() => {
  controls?.dispose();
  creation?.dispose();
  for (const token of [...gm.placedTokens]) gm.tokenManager.removeToken(token);
  gm.token3DAdapter.disposeMovementRange();
  document.body.replaceChildren();
});

test('physical walking is an explicit saved choice that does not move existing actors', async () => {
  gm.sceneAutosave = {
    ready: true,
    flush: jest.fn().mockResolvedValue(undefined),
    changed: jest.fn(),
  };
  controls.render();
  const actors = gm.placedTokens.map((token) => ({ id: token.id, world: { ...token.world } }));
  await controls.changeWalkingMetric('physical');
  expect(gm.campaignWorld.getMovementRules().walking).toBe('physical');
  expect(gm.sceneAutosave.changed).toHaveBeenCalledWith('movement measurement rules');
  expect(gm.placedTokens.map((token) => ({ id: token.id, world: { ...token.world } }))).toEqual(
    actors
  );
});

test('walking rules cannot change during combat or an unfinished move', async () => {
  gm.sceneAutosave = { ready: true, flush: jest.fn(), changed: jest.fn() };
  gm.characterServices.combat.active = true;
  const report = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  try {
    controls.render();
    expect(controls.walking.disabled).toBe(true);
    await controls.changeWalkingMetric('physical');
    expect(gm.campaignWorld.getMovementRules().walking).toBe('grid');
    expect(controls.status.textContent).toMatch(/combat/i);
  } finally {
    report.mockRestore();
  }
});

test('a failed walking-rule save restores the previous rule instead of reporting success', async () => {
  const failure = new Error('Save denied');
  gm.sceneAutosave = {
    ready: true,
    flush: jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure),
    changed: jest.fn(),
  };
  const report = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  try {
    await controls.changeWalkingMetric('physical');
    expect(gm.campaignWorld.getMovementRules().walking).toBe('grid');
    expect(controls.status.textContent).toContain('Save denied');
    expect(report).toHaveBeenCalled();
  } finally {
    report.mockRestore();
  }
});

test('ordinary save notifications refresh controls without cloning the full campaign again', () => {
  const save = jest.spyOn(gm.campaignWorld, 'save');
  for (let index = 0; index < 10; index++) {
    controls.render();
    creation.render();
  }
  expect(save).not.toHaveBeenCalled();
  expect(controls.focus.value).toBe('token-1');
});

test('site selectors refresh after map additions and location-only renames', () => {
  const world = gm.campaignWorld;
  world.addMap({ ...world.getMap('inside'), id: 'new-floor', name: 'New floor' });
  controls.render();
  expect([...controls.map.options].map((option) => option.textContent)).toContain('New floor');
  const scene = world.save();
  ensureCampaignLocations(scene);
  scene.locations[0].name = 'Renamed location';
  world.acceptCheckpoint(scene);
  controls.render();
  expect(controls.location.options[0].textContent).toBe('Renamed location');
});

test('the map selector browses the actual interior without moving or copying any creature', async () => {
  const actors = [...gm.placedTokens];
  const selector = controls.root.querySelector('[aria-label="Viewed area"]');
  expect([...selector.options].map((option) => option.textContent)).toEqual([
    'Main map',
    'Interior',
  ]);
  selector.value = 'inside';
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(gm.campaignMapId).toBe('inside');
  expect(gm.campaignView.focusTokenId).toBeNull();
  expect(gm.placedTokens[0]).toBe(actors[0]);
  expect(gm.placedTokens[1]).toBe(actors[1]);
  expect(controls.root.querySelector('[aria-label="Map view status"]').textContent).toContain(
    'Interior'
  );
});

test('one site groups planned rooms and floors while a separate castle stays a separate location', async () => {
  const library = gm.characterServices.library;
  const context = { ruleset: '2014', library };
  const original = sceneState();
  original.creatures = [];
  original.selection = null;
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const scene = CampaignWorld.fromScene(original, context).save();
  const plan = {
    version: 1,
    floors: [
      { id: 'ground', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      {
        id: 'entry',
        name: 'Entry',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
      {
        id: 'vault',
        name: 'Vault',
        floorId: 'ground',
        xFeet: 35,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
      {
        id: 'loft',
        name: 'Loft',
        floorId: 'upper',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 5 },
          { areaId: 'vault', side: 'west', offsetFeet: 5 },
        ],
      },
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['entry', 'loft'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const castleId = addBlankLocationMap(prepared.scene, prepared.scene.maps[0], 'Castle');
  const castleLocation = prepared.scene.maps.find(({ id }) => id === castleId).locationId;
  const loftId = prepared.areas.find(({ areaId }) => areaId === 'loft').mapId;
  prepared.scene.logicalPassages.push({
    version: 4,
    id: 'castle-portal',
    kind: 'portal',
    bidirectional: true,
    ends: [
      { mapId: loftId, xFeet: 0, zFeet: 0 },
      { mapId: castleId, xFeet: 10, zFeet: 10 },
    ],
  });
  await restoreCampaignScene(gm, prepared.scene, library, gm.characterServices.combat);
  controls.render();
  const location = controls.root.querySelector('[aria-label="Viewed location"]');
  expect([...location.options].map((option) => option.textContent)).toEqual([
    'Main location',
    'Castle',
  ]);
  expect([...controls.map.options].map((option) => option.textContent)).toEqual([
    'Entry - Floor 1',
    'Vault - Floor 1',
    'Loft - Floor 2',
  ]);
  const vaultId = prepared.areas.find(({ areaId }) => areaId === 'vault').mapId;
  controls.map.value = vaultId;
  controls.map.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(gm.campaignMapId).toBe(vaultId);
  expect(location.value).toBe('location-main');
  expect(controls.map.options).toHaveLength(3);
  await controls.openOverview();
  expect([...controls.overview.location.options].map((option) => option.textContent)).toEqual([
    'Main location',
    'Castle',
  ]);
  controls.overview.close();
  location.value = castleLocation;
  location.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(gm.campaignMapId).toBe(castleId);
  expect([...controls.map.options].map((option) => option.textContent)).toEqual(['Castle']);
});

test('map browsing has no passage list or creation controls', () => {
  expect(controls.root.querySelector('[data-logical-passage-list]')).toBeNull();
  expect(controls.root.querySelector('form')).toBeNull();
  expect(creation.root.querySelector('[aria-label="Add map"]')).not.toBeNull();
});

test('the access legend is minimizable and visible only to a DM in top-down mode', () => {
  const world = gm.campaignWorld;
  world.addLocation({
    id: 'upper-location',
    name: 'Upper location',
    map: {
      ...world.getMap('map-main'),
      id: 'upper-map',
      name: 'Upper room',
      originFeet: { x: 0, y: 10, z: 0 },
    },
  });
  world.addLogicalPassage({
    version: 3,
    id: 'ladder',
    kind: 'ladder',
    ends: [
      { mapId: 'map-main', xFeet: 5, zFeet: 5 },
      { mapId: 'upper-map', xFeet: 5, zFeet: 5 },
    ],
  });
  gm.threeSceneManager._topDownView = false;
  controls.render();
  expect(controls.legend.hidden).toBe(true);
  gm.threeSceneManager._topDownView = true;
  window.dispatchEvent(new CustomEvent('viewmode:changed', { detail: { mode: 'topdown' } }));
  expect(controls.legend.hidden).toBe(false);
  expect(controls.legend.textContent).toMatch(/ladder/i);
  controls.legend.open = false;
  gm.threeSceneManager._topDownView = false;
  window.dispatchEvent(new CustomEvent('viewmode:changed', { detail: { mode: 'isometric' } }));
  expect(controls.legend.hidden).toBe(true);
  gm.threeSceneManager._topDownView = true;
  window.dispatchEvent(new CustomEvent('viewmode:changed', { detail: { mode: 'topdown' } }));
  expect(controls.legend.open).toBe(false);
  gm.playerInput = {};
  controls.render();
  expect(controls.legend.hidden).toBe(true);
});

test('the DM overview browses locations without moving creatures or changing their maps', async () => {
  const original = gm.campaignWorld.save().maps.find((map) => map.id === 'map-main');
  gm.campaignWorld.addLocation({
    id: 'location-other',
    name: 'Other location',
    map: {
      ...original,
      id: 'other-map',
      name: 'Other map',
      locationId: 'location-other',
    },
  });
  const creatures = gm.placedTokens.map((token) => ({
    token,
    mapId: token.mapId,
    gridX: token.gridX,
    gridY: token.gridY,
  }));
  await controls.openOverview();
  const dialog = controls.overview.root;
  expect(dialog.hidden).toBe(false);
  expect(
    [...dialog.querySelectorAll('[data-overview-map]')]
      .map((node) => node.getAttribute('data-overview-map'))
      .sort()
  ).toEqual(['inside', 'map-main']);
  expect(
    [...dialog.querySelectorAll('[data-overview-creature]')]
      .map((node) => node.getAttribute('data-overview-creature'))
      .sort()
  ).toEqual(['token-1', 'token-2']);
  gm.placedTokens[0].name = 'Updated Rook';
  await controls.overview.refresh();
  expect(dialog.querySelector('[data-overview-creature="token-1"] title').textContent).toBe(
    'Updated Rook'
  );
  const select = dialog.querySelector('[aria-label="Overview location"]');
  select.value = 'location-other';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  expect(dialog.querySelector('[data-overview-map]').getAttribute('data-overview-map')).toBe(
    'other-map'
  );
  expect(gm.campaignMapId).toBe('map-main');
  for (const before of creatures)
    expect(before.token).toMatchObject({
      mapId: before.mapId,
      gridX: before.gridX,
      gridY: before.gridY,
    });
  dialog.querySelector('[data-overview-areas] button').click();
  await settle();
  expect(gm.campaignMapId).toBe('other-map');
  expect(dialog.hidden).toBe(true);
  for (const before of creatures)
    expect(before.token).toMatchObject({
      mapId: before.mapId,
      gridX: before.gridX,
      gridY: before.gridY,
    });
});

test('the overview distinguishes connected building floors with labeled stairs', async () => {
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure({
    id: 'house',
    kind: 'building',
    xFeet: 60,
    zFeet: 60,
    heightFeet: 30,
    lengthFeet: 30,
    widthFeet: 25,
    building: { roof: 'gable' },
  });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  scene.creatures = [];
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  const library = gm.characterServices.library;
  const assembled = reconcileBuildingScene(scene, { ruleset: library.ruleset, library });
  await restoreCampaignScene(gm, assembled, library, gm.characterServices.combat);
  await controls.openOverview();
  const dialog = controls.overview.root;
  expect(dialog.querySelectorAll('[data-overview-map]')).toHaveLength(4);
  expect(dialog.querySelectorAll('[data-kind="stairs"]')).toHaveLength(4);
  expect(dialog.textContent).toContain('Level +10 ft');
  expect(dialog.textContent).toContain('Level +20 ft');
  expect(dialog.textContent).toMatch(/stairs to/i);
});

test('the overview labels a real ladder between a building and its cellar', async () => {
  const engine = new TerrainEngine(30, 30);
  engine.placeStructure({
    id: 'hall',
    kind: 'building',
    xFeet: 60,
    zFeet: 60,
    heightFeet: 30,
    lengthFeet: 40,
    widthFeet: 30,
    building: { stairs: false },
  });
  engine.placeStructure({
    id: 'cellar',
    kind: 'cellar',
    xFeet: 70,
    zFeet: 70,
    heightFeet: 20,
    lengthFeet: 60,
    widthFeet: 60,
    building: {
      access: { kind: 'ladder', structureId: 'hall', xFeet: 0, zFeet: 0 },
    },
  });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 30, rows: 30, tileWorldSize: 1 };
  scene.creatures = [];
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  const library = gm.characterServices.library;
  const assembled = reconcileBuildingScene(scene, { ruleset: library.ruleset, library });
  await restoreCampaignScene(gm, assembled, library, gm.characterServices.combat);
  await controls.openOverview();
  const dialog = controls.overview.root;
  expect(dialog.querySelectorAll('[data-kind="ladder"]')).toHaveLength(2);
  expect(dialog.textContent).toContain('Ladder');
  expect(dialog.textContent).toContain('Level -10 ft');
});

test('the overview renders dungeon walls and actual door openings', async () => {
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('dungeon', { seed: 42, dungeonRoomCount: 6 });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  scene.creatures = [];
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  scene.terrain.biome = 'dungeon';
  const library = gm.characterServices.library;
  const world = CampaignWorld.fromScene(scene, { ruleset: library.ruleset, library });
  await restoreCampaignScene(gm, world.save(), library, gm.characterServices.combat);
  await controls.openOverview();
  expect(controls.error).toBeNull();
  const map = controls.overview.root.querySelector('[data-overview-map]');
  expect(map.querySelector('.overview-map-wall')?.getAttribute('d').length).toBeGreaterThan(0);
  expect(map.querySelectorAll('[data-overview-door]').length).toBeGreaterThan(0);
});

test('focusing and selecting creatures consistently open their canonical maps', async () => {
  const selector = controls.root.querySelector('[aria-label="Focused creature"]');
  selector.value = 'token-2';
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(gm.campaignMapId).toBe('inside');
  expect(gm.campaignView.focusTokenId).toBe('token-2');
  expect(gm.token3DAdapter.getSelectedToken()).toBe(gm.placedTokens[1]);
  await gm.token3DAdapter.setSelectedToken(gm.placedTokens[0]);
  expect(gm.campaignMapId).toBe('map-main');
  expect(gm.campaignView.focusTokenId).toBe('token-1');
  expect(selector.value).toBe('token-1');
});

test('the focus list names a creature without a map suffix when it has no map', () => {
  delete gm.placedTokens[0].mapId;
  controls.render();
  const labels = [...controls.focus.options].map((option) => option.textContent);
  expect(labels.join('|')).not.toContain('undefined');
  expect(labels).toContain('Inside Scout - Interior');
});

test.each(['token-1', 'token-2'])(
  'DM view detaches %s while preserving its map, camera and creature state',
  async (tokenId) => {
    await controls.change({ focusTokenId: tokenId });
    const before = await captureCampaignScene(gm, gm.characterServices.library);
    const actors = [...gm.placedTokens];
    const button = controls.root.querySelector('[aria-label="Switch to DM view"]');
    expect(button).not.toBeNull();
    button.click();
    await settle();

    expect(controls.error).toBeNull();
    expect(gm.campaignMapId).toBe(before.view.mapId);
    expect(gm.campaignView.focusTokenId).toBeNull();
    expect(gm.token3DAdapter.getSelectedToken()).toBeNull();
    expect(gm.threeSceneManager.snapshotView()).toEqual(before.view.camera);
    expect(controls.focus.value).toBe('');
    expect(gm.placedTokens).toEqual(actors);
    const after = await captureCampaignScene(gm, gm.characterServices.library);
    expect(after.creatures).toEqual(before.creatures);
    expect(after.combat).toEqual(before.combat);
    expect(after.maps).toEqual(before.maps);
    expect(after.view.focusTokenId).toBeNull();
  }
);

test('DM view detaches a single-map campaign without creating connected maps', async () => {
  const scene = sceneState();
  scene.selection = 'token-1';
  await restoreCampaignScene(gm, scene, gm.characterServices.library, gm.characterServices.combat);
  gm.characterServices.library.saveScene = jest.fn();
  gm.sceneAutosave = {
    ready: true,
    flush: jest.fn(async () => {}),
    changed: jest.fn(),
  };
  controls.render();
  const before = await captureCampaignScene(gm, gm.characterServices.library);
  controls.root.querySelector('[aria-label="Switch to DM view"]').click();
  await settle();

  expect(controls.error).toBeNull();
  expect(gm.campaignWorld).toBeNull();
  expect(gm.campaignView).toBeNull();
  expect(gm.token3DAdapter.getSelectedToken()).toBeNull();
  const after = await captureCampaignScene(gm, gm.characterServices.library);
  expect(after.creatures).toEqual(before.creatures);
  expect(after.combat).toEqual(before.combat);
  expect(after.camera).toEqual(before.camera);
  expect(after.selection).toBeNull();
  expect(gm.sceneAutosave.changed).toHaveBeenCalledWith('map view');
});

test('a failed single-map DM view save restores character selection and reports the error', async () => {
  const scene = sceneState();
  scene.selection = 'token-1';
  await restoreCampaignScene(gm, scene, gm.characterServices.library, gm.characterServices.combat);
  gm.characterServices.library.saveScene = jest.fn();
  gm.sceneAutosave = {
    ready: true,
    changed: jest.fn(),
    flush: jest.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('View save failed')),
  };
  const notification = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  try {
    controls.render();
    controls.root.querySelector('[aria-label="Switch to DM view"]').click();
    await settle();
    expect(gm.token3DAdapter.getSelectedToken()).toBe(gm.placedTokens[0]);
    expect(controls.error.message).toBe('View save failed');
    expect(controls.status.textContent).toContain('View save failed');
    expect(notification).toHaveBeenCalled();
    expect(gm.campaignViewBusy).toBe(false);
  } finally {
    notification.mockRestore();
  }
});

test('the DM view switch and map centering are unavailable to players', () => {
  gm.characterServices.sessionRole = 'player';
  controls.render();
  for (const label of ['Switch to DM view', 'Center map']) {
    const button = controls.root.querySelector(`[aria-label="${label}"]`);
    expect(button.hidden).toBe(true);
    expect(button.disabled).toBe(true);
    button.click();
  }
  expect(gm.campaignView.focusTokenId).toBe('token-1');
});

test.each([false, true])(
  'Center map pans to the scaled midpoint of the current area without changing focus (focused=%s)',
  async (focused) => {
    const scene = gm.campaignWorld.save();
    const inside = scene.maps.find(({ id }) => id === 'inside');
    inside.grid = { cols: 8, rows: 6, tileWorldSize: 2 };
    inside.terrain.heights = Array.from({ length: 6 }, () => Array(8).fill(0));
    const scout = scene.creatures.find(({ mapId }) => mapId === 'inside');
    scout.pose.world = { x: 7, y: 0, z: 5 };
    const { library, combat } = gm.characterServices;
    await restoreCampaignScene(gm, scene, library, combat);
    await controls.change(focused ? { focusTokenId: scout.id } : { mapId: 'inside' });
    const original = gm.threeSceneManager;
    const camera = new ThreeSceneManager(gm);
    camera.three = original.three;
    camera.scene = original.scene;
    gm.threeSceneManager = camera;
    camera.restoreView({
      ...original.snapshotView(),
      target: { x: 1, y: 3, z: 2 },
      yaw: 1.2,
      pitch: 0.45,
      zoom: 1.6,
    });
    const before = camera.snapshotView();
    const selected = gm.token3DAdapter.getSelectedToken();
    gm.sceneAutosave = { ready: true, changed: jest.fn() };
    const button = controls.root.querySelector('[aria-label="Center map"]');
    expect(button.disabled).toBe(false);
    button.click();
    await settle();

    expect(controls.error).toBeNull();
    expect(camera.snapshotView()).toEqual({ ...before, target: { x: 8, y: 0, z: 6 } });
    expect(gm.campaignMapId).toBe('inside');
    expect(gm.campaignView.focusTokenId).toBe(focused ? scout.id : null);
    expect(gm.token3DAdapter.getSelectedToken()).toBe(selected);
    expect(gm.sceneAutosave.changed).not.toHaveBeenCalled();
  }
);

test.each(['token-1', 'token-2'])(
  'Center selected creature centers %s even without viewing focus',
  async (tokenId) => {
    await controls.change({ focusTokenId: tokenId });
    const selected = gm.token3DAdapter.getSelectedToken();
    gm.campaignView.focus(null);
    gm.threeSceneManager.restoreView({
      ...gm.threeSceneManager.snapshotView(),
      target: { x: 0, y: 2, z: 0 },
      yaw: 1.2,
      pitch: 0.45,
      zoom: 1.6,
    });
    controls.render();
    const before = await captureCampaignScene(gm, gm.characterServices.library);
    const button = controls.root.querySelector('[aria-label="Center selected creature"]');
    expect(button).not.toBeNull();
    expect(button.disabled).toBe(false);
    button.click();
    await settle();

    expect(controls.error).toBeNull();
    expect(gm.threeSceneManager.snapshotView()).toEqual({
      ...before.view.camera,
      target: selected.world,
    });
    expect(gm.token3DAdapter.getSelectedToken()).toBe(selected);
    const after = await captureCampaignScene(gm, gm.characterServices.library);
    expect(after.creatures).toEqual(before.creatures);
    expect(after.combat).toEqual(before.combat);
  }
);

test('Center selected creature works on a single-map campaign and preserves camera angles', async () => {
  const scene = sceneState();
  scene.selection = 'token-1';
  Object.assign(scene.camera, {
    target: { x: 4.5, y: 2, z: 0.5 },
    yaw: 1.2,
    pitch: 0.45,
    zoom: 1.6,
  });
  await restoreCampaignScene(gm, scene, gm.characterServices.library, gm.characterServices.combat);
  gm.characterServices.library.saveScene = jest.fn();
  gm.sceneAutosave = { ready: true, changed: jest.fn(), flush: jest.fn(async () => {}) };
  controls.render();
  const selected = gm.token3DAdapter.getSelectedToken();
  const before = await captureCampaignScene(gm, gm.characterServices.library);
  const button = controls.root.querySelector('[aria-label="Center selected creature"]');
  expect(button).not.toBeNull();
  expect(button.disabled).toBe(false);
  button.click();
  await settle();

  expect(controls.error).toBeNull();
  expect(gm.campaignWorld).toBeNull();
  expect(gm.threeSceneManager.snapshotView()).toEqual({
    ...before.camera,
    target: selected.world,
  });
  expect(gm.token3DAdapter.getSelectedToken()).toBe(selected);
  const after = await captureCampaignScene(gm, gm.characterServices.library);
  expect(after.creatures).toEqual(before.creatures);
  expect(after.combat).toEqual(before.combat);
});

test('Center selected creature availability follows selection changes immediately', async () => {
  const button = controls.root.querySelector('[aria-label="Center selected creature"]');
  expect(button).not.toBeNull();
  await gm.token3DAdapter.setSelectedToken(null);
  expect(button.disabled).toBe(true);
  await gm.token3DAdapter.setSelectedToken(gm.placedTokens[1]);
  expect(button.disabled).toBe(false);
});

test('a failed map change reports its error and restores the map selector', async () => {
  const notification = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  gm.ensureInstancing = () => ({
    restorePlacements: async () => {
      if (gm.campaignMapId === 'inside') throw new Error('Interior assets unavailable');
    },
  });
  try {
    const selector = controls.root.querySelector('[aria-label="Viewed area"]');
    selector.value = 'inside';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(selector.value).toBe('map-main');
    expect(gm.campaignMapId).toBe('map-main');
    expect(controls.root.querySelector('[aria-label="Map view status"]').textContent).toContain(
      'Interior assets unavailable'
    );
    expect(notification).toHaveBeenCalled();
    expect(selector.disabled).toBe(false);
  } finally {
    notification.mockRestore();
  }
});

test('legacy single-board campaigns do not expose nonfunctional connected-map controls', () => {
  gm.campaignWorld = null;
  controls.render();
  expect(controls.root.hidden).toBe(true);
});

test('cavern area controls appear only in an interior and disable already connected sides', async () => {
  expect(creation.physical.hidden).toBe(true);
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('cavern', { seed: 42 });
  const scene = sceneState();
  scene.version = 2;
  scene.creatures = [];
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  Object.assign(scene.terrain, {
    heights: engine.save().heights,
    geometry: engine.geometry.save(),
    cavern: engine.cavern,
    biome: 'cavern',
  });
  const library = gm.characterServices.library;
  await restoreCampaignScene(
    gm,
    reconcileCavernScene(scene, { ruleset: library.ruleset, library }, { regenerate: true }),
    library,
    gm.characterServices.combat
  );
  creation.render();
  expect(creation.physical.hidden).toBe(false);
  const sides = creation.physical.querySelector('[aria-label="Cavern passage side"]');
  const connectedSides = new Set(
    gm.campaignWorld.getConnections(gm.campaignMapId).map((connection) => connection.cavern.side)
  );
  expect(
    [...sides.options].filter((option) => option.disabled).map((option) => option.value)
  ).toEqual(
    [...sides.options].map((option) => option.value).filter((side) => connectedSides.has(side))
  );
  expect(sides.selectedOptions[0].disabled).toBe(false);
});

test('a remaining main entrance can add a blank linked chamber without regenerating the map', async () => {
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('cavern', { seed: 42 });
  const scene = sceneState();
  scene.version = 2;
  scene.creatures = [];
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  Object.assign(scene.terrain, {
    heights: engine.save().heights,
    geometry: engine.geometry.save(),
    cavern: engine.cavern,
    biome: 'cavern',
  });
  const library = gm.characterServices.library;
  const saved = reconcileCavernScene(
    scene,
    { ruleset: library.ruleset, library },
    { regenerate: true }
  );
  saved.maps = [saved.maps[0]];
  saved.connections = [];
  await restoreCampaignScene(gm, saved, library, gm.characterServices.combat);
  library.saveScene = jest.fn(async (capture) => ({ captured: await capture(library) }));
  library.flush = jest.fn(async () => {});
  creation.render();
  expect(creation.logical.hidden).toBe(false);
  const before = gm.terrainEngine.save();
  const side = creation.logical.querySelector('[aria-label="Linked cavern entrance"]');
  const selected = side.value;
  creation.logical.querySelector('[aria-label="Linked area name"]').value = 'New chamber';
  await creation.submit({ target: creation.logical, preventDefault: () => {} });
  expect(gm.terrainEngine.save()).toEqual(before);
  expect(gm.campaignWorld.listMaps()).toHaveLength(2);
  expect(gm.campaignWorld.getLogicalPassages('map-main')[0].ends[0].side).toBe(selected);
  expect([...side.options].find((option) => option.value === selected).disabled).toBe(true);
});

test('the outside destination control can link two entrances to the same blank map', async () => {
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('cavern', { seed: 42, cavernExitCount: 3 });
  const scene = sceneState();
  scene.version = 2;
  scene.creatures = [];
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  Object.assign(scene.terrain, {
    heights: engine.save().heights,
    geometry: engine.geometry.save(),
    cavern: engine.cavern,
    biome: 'cavern',
  });
  const library = gm.characterServices.library;
  const saved = reconcileCavernScene(
    scene,
    { ruleset: library.ruleset, library },
    { regenerate: true }
  );
  saved.maps = [saved.maps[0]];
  saved.connections = [];
  await restoreCampaignScene(gm, saved, library, gm.characterServices.combat);
  let persisted;
  library.saveScene = jest.fn(async (capture) => {
    persisted = await capture(library);
    return { captured: persisted };
  });
  library.flush = jest.fn(async () => {});
  creation.render();
  const type = creation.logical.querySelector('[aria-label="Linked area type"]');
  type.value = 'outside';
  type.dispatchEvent(new Event('change', { bubbles: true }));
  const destination = creation.logical.querySelector('[aria-label="Linked outside destination"]');
  expect(destination.parentElement.hidden).toBe(false);
  await creation.submit({ target: creation.logical, preventDefault: () => {} });
  const outsideId = gm.campaignWorld.getLogicalPassages('map-main')[0].ends[1].mapId;
  expect([...destination.options].some((option) => option.value === outsideId)).toBe(true);
  destination.value = outsideId;
  await creation.submit({ target: creation.logical, preventDefault: () => {} });
  const passages = gm.campaignWorld.getLogicalPassages('map-main');
  expect(gm.campaignWorld.listMaps()).toHaveLength(2);
  expect(passages).toHaveLength(2);
  expect(passages.every((passage) => passage.ends[1].mapId === outsideId)).toBe(true);
  expect(new Set(passages.map((passage) => passage.ends[1].side)).size).toBe(2);
  expect(persisted.scene.logicalPassages).toEqual(passages);
});

test('creating and browsing an independent location does not move, recreate or reset existing actors', async () => {
  const actors = [...gm.placedTokens];
  const before = gm.campaignWorld.save().creatures;
  let persisted;
  gm.characterServices.library.saveScene = jest.fn(async (capture) => {
    persisted = capture();
    return { captured: persisted, receipt: { revision: 1 } };
  });
  creation.render();
  creation.mapForm.querySelector('input').value = 'Separate dungeon';
  await creation.submit({ target: creation.mapForm, preventDefault: () => {} });
  expect(persisted.scene.locations).toHaveLength(2);
  expect(persisted.scene.creatures).toMatchObject(before);
  expect(gm.placedTokens).toEqual(actors);
  const remote = gm.campaignWorld
    .listLocations()
    .find((location) => location.name === 'Separate dungeon');
  const selector = controls.root.querySelector('[aria-label="Viewed location"]');
  selector.value = remote.id;
  selector.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(gm.campaignWorld.getLocationId(gm.campaignMapId)).toBe(remote.id);
  expect(gm.campaignView.focusTokenId).toBeNull();
  expect(gm.placedTokens[0]).toBe(actors[0]);
  expect(gm.placedTokens[1]).toBe(actors[1]);
  expect(gm.placedTokens.map((token) => token.mapId)).toEqual(before.map((token) => token.mapId));
  expect([...controls.map.options].map((option) => option.textContent)).toEqual(['Main area']);
});

test('a failed location save leaves the current world and actors unchanged and reports the error', async () => {
  const notification = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  const before = gm.campaignWorld.save();
  gm.characterServices.library.saveScene = jest.fn(async () => {
    throw new Error('Host disk unavailable');
  });
  creation.mapForm.querySelector('input').value = 'Must not appear';
  try {
    await creation.submit({ target: creation.mapForm, preventDefault: () => {} });
    expect(gm.campaignWorld.save()).toEqual(before);
    expect(gm.campaignViewBusy).toBe(false);
    expect(creation.status.textContent).toContain('Host disk unavailable');
    expect(notification).toHaveBeenCalled();
  } finally {
    notification.mockRestore();
  }
});
