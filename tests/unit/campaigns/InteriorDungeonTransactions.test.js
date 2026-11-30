import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import {
  addCampaignBiome,
  addCampaignDungeonInterior,
  editCampaignDungeonInterior,
  replaceCampaignBiome,
  replaceCampaignDungeonInterior,
} from '../../../src/campaigns/CampaignBiomeGeneration.js';
import { captureCampaignScene, restoreCampaignScene } from '../../../src/campaigns/SceneWorld.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { sceneState } from '../../helpers/sceneState.js';
import * as biomePlacements from '../../../src/scene/terrain/PrepareBiomePlacements.js';
import { removeMapCreatures } from '../../../src/campaigns/CampaignBiomePlan.js';
import { createInteriorAreaTerrain } from '../../../src/campaigns/InteriorAreaTerrain.js';
import { createInteriorExteriorWalls } from '../../../src/campaigns/InteriorExteriorWalls.js';

const plan = {
  version: 1,
  floors: [{ id: 'floor', elevationFeet: 0 }],
  areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 }],
  connections: [
    { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
  ],
};

async function fixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const source = sceneState();
  source.creatures = [];
  source.terrain.heights = source.terrain.heights.map((row) => row.map(() => 0));
  const scene = CampaignWorld.fromScene(source, { ruleset: '2014', library }).save();
  const gm = createCampaignBoard(library);
  await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
  library.flush = jest.fn(async () => {});
  return { gm, library };
}

function provideWallModels(gm) {
  const { Mesh, BoxGeometry, MeshBasicMaterial } = gm.threeSceneManager.three;
  const geometry = new BoxGeometry(1, 1.5, 0.2);
  const material = new MeshBasicMaterial();
  const model = new Mesh(geometry, material);
  gm.modelAssetCache = { getModel: jest.fn(async () => model) };
  return () => {
    geometry.dispose();
    material.dispose();
  };
}

function dispose(gm) {
  for (const token of [...gm.placedTokens]) gm.tokenManager.removeToken(token);
  gm.token3DAdapter.disposeMovementRange();
  gm.token3DAdapter.disposeMapProjectionTerrain();
}

test('removing several rooms treats cross-floor flight targets as one removal', () => {
  const scene = {
    creatures: [
      { id: 'caster', mapId: 'lower' },
      { id: 'target', mapId: 'upper' },
      { id: 'other', mapId: 'outside' },
    ],
    combat: {
      activeTokenId: 'caster',
      states: [{ tokenId: 'caster' }, { tokenId: 'target' }, { tokenId: 'other' }],
      effects: [{ kind: 'flight', casterTokenId: 'caster', targetTokenIds: ['target'] }],
    },
    view: { focusTokenId: 'caster' },
  };
  const guarded = JSON.parse(JSON.stringify(scene));
  expect(() => removeMapCreatures(guarded, ['lower'])).toThrow(/flight.*another map/i);
  expect(guarded).toEqual(scene);
  removeMapCreatures(scene, ['lower', 'upper']);
  expect(scene.creatures).toEqual([{ id: 'other', mapId: 'outside' }]);
  expect(scene.combat.effects).toEqual([]);
  expect(scene.view.focusTokenId).toBeNull();
});

test('commits a planned Dungeon and persists its room mapping in the saved scene', async () => {
  const { gm, library } = await fixture();
  let saved;
  library.saveScene = jest.fn(async (capture) => {
    saved = await capture(library);
  });
  try {
    await expect(replaceCampaignDungeonInterior(gm, plan, { seed: 42 })).resolves.toBe(true);
    expect([gm.cols, gm.rows]).toEqual([1, 1]);
    expect(gm.campaignWorld.listMaps()).toHaveLength(2);
    expect(saved.scene.interiorLayouts[0].plan).toEqual(plan);
    expect(gm.campaignWorld.save().interiorLayouts).toEqual(saved.scene.interiorLayouts);
  } finally {
    dispose(gm);
  }
});

test.each([10, 11, 12])(
  'upgrading a version-%s shaped cavern persists atomically and rolls back a failed save',
  async (version) => {
    const { gm, library } = await fixture();
    let saved;
    library.saveScene = jest.fn(async (capture) => {
      saved = await capture(library);
      return { captured: saved };
    });
    const shaped = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        {
          id: 'room',
          floorId: 'floor',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 60,
          depthFeet: 60,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
              { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
            ],
          },
        },
      ],
      connections: [
        {
          id: 'outside',
          kind: 'outside',
          ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }],
        },
      ],
    };
    try {
      await replaceCampaignDungeonInterior(gm, shaped, {
        seed: 42,
        biomeKey: 'cavern',
        densityMultiplier: 0,
      });
      const legacy = gm.campaignWorld.save();
      const map = legacy.maps.find(({ id }) => id === 'map-main');
      const layout = legacy.interiorLayouts[0];
      Object.assign(
        map.terrain,
        createInteriorAreaTerrain(shaped, 'room', {
          biomeKey: 'cavern',
          seed: map.terrain.seed,
          recipeVersion: version,
          feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
          connectorFixtureVersion: layout.connectorFixtureVersion,
        })
      );
      delete map.grid.interiorMask;
      delete map.grid.exteriorWalls;
      await restoreCampaignScene(gm, legacy, library, gm.characterServices.combat);
      const before = await captureCampaignScene(gm, library);
      library.sceneRevision = 1;
      library.savedScene = 'previous-scene';
      library.campaign = { id: 'test-campaign' };
      library.store = {
        readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })),
      };
      const prepare = jest
        .spyOn(biomePlacements, 'prepareBiomePlacements')
        .mockRejectedValueOnce(new Error('Scenery generation failed'));
      const savesBefore = library.saveScene.mock.calls.length;
      try {
        await expect(
          editCampaignDungeonInterior(gm, layout.id, shaped, {
            expectedPlan: shaped,
            upgradeShapedCaverns: true,
          })
        ).rejects.toThrow('Scenery generation failed');
        expect(library.saveScene).toHaveBeenCalledTimes(savesBefore);
        expect(await captureCampaignScene(gm, library)).toEqual(before);
      } finally {
        prepare.mockRestore();
      }
      library.saveScene.mockRejectedValueOnce(
        Object.assign(new Error('Upgrade save failed'), { status: 400 })
      );
      await expect(
        editCampaignDungeonInterior(gm, layout.id, shaped, {
          expectedPlan: shaped,
          upgradeShapedCaverns: true,
        })
      ).rejects.toThrow('Upgrade save failed');
      expect(await captureCampaignScene(gm, library)).toEqual(before);
      await expect(
        editCampaignDungeonInterior(gm, layout.id, shaped, {
          expectedPlan: shaped,
          upgradeShapedCaverns: true,
        })
      ).resolves.toBe(true);
      expect(saved.scene.maps.find(({ id }) => id === 'map-main').terrain.cavern.version).toBe(14);
      expect(gm.campaignWorld.getMap('map-main').terrain.cavern.version).toBe(14);
      expect(saved.scene.interiorLayouts[0].plan).toEqual(shaped);
    } finally {
      dispose(gm);
    }
  }
);

test('a separately added interior can portal back to the previously active map', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  const before = await captureCampaignScene(gm, library);
  const originalMapId = gm.campaignMapId;
  const portalPlan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: false,
        ends: [
          { areaId: 'room', xFeet: 5, zFeet: 5 },
          { mapId: originalMapId, xFeet: 10, zFeet: 10 },
        ],
      },
    ],
  };
  try {
    await addCampaignDungeonInterior(gm, portalPlan, { seed: 1, locationName: 'Portal room' });
    const world = gm.campaignWorld;
    expect(world.getMap(originalMapId)).toEqual(
      expect.objectContaining(before.maps.find(({ id }) => id === originalMapId))
    );
    const portal = world.getLogicalPassages(gm.campaignMapId).find(({ kind }) => kind === 'portal');
    expect(
      world.planLogicalPassage(portal.id, gm.campaignMapId, { x: 1.5, y: 0, z: 1.5 }).targetMapId
    ).toBe(originalMapId);
  } finally {
    dispose(gm);
  }
});

test('a classic generated biome can be added without replacing a planned interior', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const before = await captureCampaignScene(gm, library);
    await addCampaignBiome(
      gm,
      { biomeKey: 'grassland', structures: false, densityMultiplier: 0, seed: 2 },
      { cols: 5, rows: 5 },
      { locationName: 'New meadow' }
    );
    const after = gm.campaignWorld.save();
    for (const map of before.maps) expect(after.maps.find(({ id }) => id === map.id)).toEqual(map);
    expect(after.interiorLayouts).toEqual(before.interiorLayouts);
    expect(after.maps.find(({ id }) => id === after.view.mapId)).toMatchObject({
      name: 'New meadow',
      terrain: { biome: 'grassland' },
    });
  } finally {
    dispose(gm);
  }
});

test('confirmed classic replacement removes the complete interior but keeps its outside map', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const before = await captureCampaignScene(gm, library);
    const outsideId = before.interiorLayouts[0].outsideMaps[0];
    const outside = before.maps.find(({ id }) => id === outsideId);
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'grassland', structures: false, densityMultiplier: 0, seed: 2 },
      { cols: 5, rows: 5 },
      { replaceInterior: true, expectedScene: before }
    );
    const after = gm.campaignWorld.save();
    expect(after.interiorLayouts).toEqual([]);
    expect(after.logicalPassages).toEqual([]);
    expect(after.maps.find(({ id }) => id === outsideId)).toEqual(outside);
    expect(after.maps.find(({ id }) => id === after.view.mapId)).toMatchObject({
      terrain: { biome: 'grassland' },
    });
    expect(
      after.maps.find(({ id }) => id === after.view.mapId).grid.plannedInterior
    ).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test('a stale classic replacement confirmation cannot alter the interior', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const expectedScene = await captureCampaignScene(gm, library);
    gm.terrainEngine.setHeightAt(0, 0, 1);
    const changed = await captureCampaignScene(gm, library);
    const saves = library.saveScene.mock.calls.length;
    await expect(
      replaceCampaignBiome(
        gm,
        { biomeKey: 'grassland', structures: false, densityMultiplier: 0, seed: 2 },
        { cols: 5, rows: 5 },
        { replaceInterior: true, expectedScene }
      )
    ).rejects.toThrow(/changed while confirming/i);
    expect(await captureCampaignScene(gm, library)).toEqual(changed);
    expect(library.saveScene).toHaveBeenCalledTimes(saves);
  } finally {
    dispose(gm);
  }
});

test('replacing an unlinked map clears its contents while preserving other maps and creatures', async () => {
  const { gm, library } = await fixture();
  const context = { ruleset: '2014', library };
  const characterId = library.create('Caster');
  const world = CampaignWorld.fromScene(sceneState({ characterId, name: 'Caster' }), context);
  world.addLocation({
    id: 'other-location',
    name: 'Other location',
    map: { ...world.getMap('map-main'), id: 'other-map', name: 'Other map' },
  });
  const source = world.save();
  source.creatures.push({
    ...source.creatures[0],
    id: 'token-2',
    instanceNumber: 2,
    mapId: 'other-map',
    characterId: null,
    name: 'Remote creature',
    nameMode: 'custom',
    movement: { mode: 'walk', type: 'default', speed: 30 },
  });
  source.tokenCounters.nextId = 2;
  source.tokenCounters.types[0][1] = 2;
  source.view.focusTokenId = 'token-1';
  await restoreCampaignScene(gm, source, library, gm.characterServices.combat);
  gm.characterServices.combat.startTurn(gm.placedTokens.find(({ id }) => id === 'token-1'));
  gm.characterServices.combat.effects = [
    {
      version: 1,
      id: 'effect-1',
      casterTokenId: 'token-1',
      characterId,
      label: 'Shared effect',
      sourceId: 'effect-source',
      remainingTurns: 2,
      expiry: 'end',
      createdTurn: 0,
      lastTickTurn: 0,
      concentrationSpellId: null,
      kind: 'targets',
      targetTokenIds: ['token-1', 'token-2'],
    },
  ];
  const before = await captureCampaignScene(gm, library);
  const character = library.get(characterId);
  let saved;
  library.saveScene = jest.fn(async (capture) => {
    saved = await capture(library);
  });
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    expect(saved.scene.maps.find(({ id }) => id === 'other-map')).toEqual(
      before.maps.find(({ id }) => id === 'other-map')
    );
    expect(saved.scene.creatures).toEqual(before.creatures.filter(({ id }) => id === 'token-2'));
    expect(saved.scene.combat.active).toBe(true);
    expect(saved.scene.combat.activeTokenId).toBeNull();
    expect(saved.scene.combat.effects[0].targetTokenIds).toEqual(['token-2']);
    expect(library.get(characterId)).toEqual(character);
    expect(saved.scene.view.focusTokenId).toBeNull();
    expect(saved.scene.maps.find(({ id }) => id === 'map-main').terrain.heights).toEqual([[0]]);
  } finally {
    dispose(gm);
  }
});

test('a definitively rejected save restores an occupied map and every planned area', async () => {
  const { gm, library } = await fixture();
  const scene = CampaignWorld.fromScene(sceneState(), { ruleset: '2014', library }).save();
  scene.view.focusTokenId = 'token-1';
  await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
  await gm.token3DAdapter.setSelectedToken(gm.placedTokens[0]);
  const before = await captureCampaignScene(gm, library);
  library.sceneRevision = 1;
  library.savedScene = 'previous-scene';
  library.campaign = { id: 'test-campaign' };
  library.store = { readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })) };
  library.saveScene = jest.fn(async () => {
    throw Object.assign(new Error('Storage unavailable'), { status: 400 });
  });
  try {
    await expect(replaceCampaignDungeonInterior(gm, plan, { seed: 42 })).rejects.toThrow(
      'Storage unavailable'
    );
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(gm.campaignWorld.listMaps()).toHaveLength(1);
    expect(gm.token3DAdapter.getSelectedToken()?.id).toBe('token-1');
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test('replacing a linked map is refused without removing its contents or connections', async () => {
  const { gm, library } = await fixture();
  const world = gm.campaignWorld;
  world.addLocation({
    id: 'linked-location',
    name: 'Linked location',
    map: { ...world.getMap('map-main'), id: 'linked-map', name: 'Linked map' },
  });
  world.addLogicalPassage({
    version: 2,
    id: 'existing-passage',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'linked-map', side: 'west', offsetFeet: 0 },
    ],
  });
  const before = await captureCampaignScene(gm, library);
  library.saveScene = jest.fn();
  try {
    await expect(replaceCampaignDungeonInterior(gm, plan, { seed: 42 })).rejects.toThrow(
      /unlinked/i
    );
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(library.saveScene).not.toHaveBeenCalled();
  } finally {
    dispose(gm);
  }
});

test('confirmed interior replacement removes all old rooms but preserves unrelated maps and sheets', async () => {
  const { gm, library } = await fixture();
  const template = gm.campaignWorld.getMap('map-main');
  gm.campaignWorld.addLocation({
    id: 'other-location',
    name: 'Other location',
    map: { ...template, id: 'other-map', name: 'Other map' },
  });
  library.saveScene = jest.fn(async (capture) => capture(library));
  const initial = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
    ],
  };
  try {
    await replaceCampaignDungeonInterior(gm, initial, { seed: 1 });
    const source = gm.campaignWorld.save();
    const old = source.interiorLayouts[0];
    const upperId = old.areas.find(({ areaId }) => areaId === 'b').mapId;
    const sheetId = library.create('Interior explorer');
    const actor = sceneState().creatures[0];
    source.creatures = ['map-main', upperId, 'other-map'].map((mapId, index) => ({
      ...actor,
      id: `token-${index + 1}`,
      instanceNumber: index + 1,
      mapId,
      characterId: index === 0 ? sheetId : null,
      name: index === 0 ? library.get(sheetId).name : `Creature ${index + 1}`,
      nameMode: index === 0 ? 'character' : 'custom',
    }));
    source.tokenCounters.nextId = 3;
    source.tokenCounters.types[0][1] = 3;
    source.view.focusTokenId = 'token-1';
    source.view.cameras = [
      { mapId: 'map-main', camera: JSON.parse(JSON.stringify(source.view.camera)) },
      { mapId: upperId, camera: JSON.parse(JSON.stringify(source.view.camera)) },
    ];
    await restoreCampaignScene(gm, source, library, gm.characterServices.combat);
    const before = await captureCampaignScene(gm, library);
    const sheet = library.get(sheetId);
    await expect(
      replaceCampaignDungeonInterior(gm, plan, { seed: 2, biomeKey: 'cavern' })
    ).rejects.toThrow(/replace.*interior|confirm/i);
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    await replaceCampaignDungeonInterior(gm, plan, {
      seed: 2,
      biomeKey: 'cavern',
      replaceInterior: true,
    });
    const after = gm.campaignWorld.save();
    expect(after.interiorLayouts).toHaveLength(1);
    expect(after.interiorLayouts[0].id).not.toBe(old.id);
    expect(after.maps.some(({ id }) => id === upperId)).toBe(false);
    for (const id of ['other-map', old.outsideMaps[0]])
      expect(after.maps.find((map) => map.id === id)).toEqual(
        before.maps.find((map) => map.id === id)
      );
    expect(after.creatures.map(({ id }) => id)).toEqual(['token-3']);
    expect(after.view.focusTokenId).toBeNull();
    expect(library.get(sheetId)).toEqual(sheet);
    expect(after.maps.find(({ id }) => id === 'map-main').terrain.biome).toBe('cavern');
    expect(
      after.logicalPassages.some(({ id }) =>
        old.connections.some(({ passageId }) => passageId === id)
      )
    ).toBe(false);
    await expect(captureCampaignScene(gm, library)).resolves.toMatchObject({
      view: { mapId: 'map-main' },
    });
  } finally {
    dispose(gm);
  }
});

test('interior replacement rejects extra external links without altering the campaign', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const world = gm.campaignWorld;
    const outside = world.save().interiorLayouts[0].outsideMaps[0];
    world.addLogicalPassage({
      version: 2,
      id: 'external-link',
      kind: 'chamber',
      ends: [
        { mapId: 'map-main', side: 'east', offsetFeet: 0 },
        { mapId: outside, side: 'west', offsetFeet: 0 },
      ],
    });
    const before = await captureCampaignScene(gm, library);
    const calls = library.saveScene.mock.calls.length;
    await expect(
      replaceCampaignDungeonInterior(gm, plan, { seed: 2, replaceInterior: true })
    ).rejects.toThrow(/external.*connection|external.*link/i);
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(library.saveScene).toHaveBeenCalledTimes(calls);
  } finally {
    dispose(gm);
  }
});

test('replacement works while viewing a non-first room and removes its sibling rooms', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  const initial = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  try {
    await replaceCampaignDungeonInterior(gm, initial, { seed: 1 });
    const scene = gm.campaignWorld.save();
    const upperId = scene.interiorLayouts[0].areas.find(({ areaId }) => areaId === 'b').mapId;
    scene.view.cameras = [
      { mapId: 'map-main', camera: JSON.parse(JSON.stringify(scene.view.camera)) },
    ];
    scene.view.mapId = upperId;
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    await replaceCampaignDungeonInterior(gm, plan, {
      seed: 2,
      biomeKey: 'cavern',
      replaceInterior: true,
    });
    const after = await captureCampaignScene(gm, library);
    expect(after.view.mapId).toBe(upperId);
    expect(after.maps.some(({ id }) => id === 'map-main')).toBe(false);
    expect(after.maps.find(({ id }) => id === upperId).terrain.biome).toBe('cavern');
    expect(after.view.cameras.some(({ mapId }) => mapId === 'map-main')).toBe(false);
  } finally {
    dispose(gm);
  }
});

test('adding a named interior retains the existing rooms, connections and creatures', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const source = gm.campaignWorld.save();
    const sheetId = library.create('Explorer');
    source.creatures = [
      {
        ...sceneState().creatures[0],
        mapId: 'map-main',
        gridX: 0,
        gridY: 0,
        pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
        characterId: sheetId,
        name: library.get(sheetId).name,
        nameMode: 'character',
      },
    ];
    source.view.focusTokenId = 'token-1';
    await restoreCampaignScene(gm, source, library, gm.characterServices.combat);
    const before = await captureCampaignScene(gm, library);
    const sheet = library.get(sheetId);
    await addCampaignDungeonInterior(gm, plan, {
      seed: 2,
      biomeKey: 'cavern',
      locationName: 'Crystal Vault',
    });
    const after = gm.campaignWorld.save();
    expect(after.interiorLayouts).toHaveLength(2);
    expect(after.interiorLayouts[0]).toEqual(before.interiorLayouts[0]);
    for (const map of before.maps) expect(after.maps.find(({ id }) => id === map.id)).toEqual(map);
    expect(after.creatures).toEqual(before.creatures);
    for (const passage of before.logicalPassages)
      expect(after.logicalPassages.find(({ id }) => id === passage.id)).toEqual(passage);
    const location = after.locations.find(({ name }) => name === 'Crystal Vault');
    expect(location).toBeDefined();
    const newMap = after.maps.find(({ id }) => id === after.view.mapId);
    expect(newMap.locationId).toBe(location.id);
    expect(newMap.terrain.biome).toBe('cavern');
    expect(gm.campaignMapId).toBe(newMap.id);
    expect(gm.terrainEngine.biomeKey).toBe('cavern');
    expect(after.view.focusTokenId).toBeNull();
    expect(after.view.cameras.find(({ mapId }) => mapId === 'map-main').camera).toEqual(
      before.view.camera
    );
    expect(library.get(sheetId)).toEqual(sheet);
  } finally {
    dispose(gm);
  }
});

test('a rejected addition restores the original map, view and camera history', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const before = await captureCampaignScene(gm, library);
    library.sceneRevision = 1;
    library.savedScene = 'previous-scene';
    library.campaign = { id: 'test-campaign' };
    library.store = { readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })) };
    library.saveScene = jest.fn(async () => {
      throw Object.assign(new Error('Addition save rejected'), { status: 400 });
    });
    await expect(
      addCampaignDungeonInterior(gm, plan, {
        seed: 2,
        biomeKey: 'cavern',
        locationName: 'New cavern',
      })
    ).rejects.toThrow('Addition save rejected');
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(gm.campaignMapId).toBe(before.view.mapId);
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test('a rejected classic-biome addition restores the original interior and camera', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const before = await captureCampaignScene(gm, library);
    library.sceneRevision = 1;
    library.savedScene = 'previous-scene';
    library.campaign = { id: 'test-campaign' };
    library.store = { readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })) };
    library.saveScene = jest.fn(async () => {
      throw Object.assign(new Error('Addition save rejected'), { status: 400 });
    });
    await expect(
      addCampaignBiome(
        gm,
        { biomeKey: 'grassland', structures: false, densityMultiplier: 0, seed: 2 },
        { cols: 5, rows: 5 },
        { locationName: 'New meadow' }
      )
    ).rejects.toThrow('Addition save rejected');
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(gm.campaignMapId).toBe(before.view.mapId);
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test('a rejected whole-interior replacement restores every room and its connections', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  const initial = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'ladder',
        kind: 'ladder',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  try {
    await replaceCampaignDungeonInterior(gm, initial, { seed: 1 });
    const before = await captureCampaignScene(gm, library);
    library.sceneRevision = 1;
    library.savedScene = 'previous-scene';
    library.campaign = { id: 'test-campaign' };
    library.store = { readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })) };
    library.saveScene = jest.fn(async () => {
      throw Object.assign(new Error('Replacement save rejected'), { status: 400 });
    });
    await expect(
      replaceCampaignDungeonInterior(gm, plan, {
        seed: 2,
        biomeKey: 'cavern',
        replaceInterior: true,
      })
    ).rejects.toThrow('Replacement save rejected');
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test.each(['replace', 'add'])(
  'a stale %s confirmation cannot overwrite a newer interior edit',
  async (action) => {
    const { gm, library } = await fixture();
    library.saveScene = jest.fn(async (capture) => capture(library));
    try {
      await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
      const expectedScene = await captureCampaignScene(gm, library);
      gm.terrainEngine.setHeightAt(0, 0, 1);
      const current = await captureCampaignScene(gm, library);
      const calls = library.saveScene.mock.calls.length;
      const request =
        action === 'add'
          ? addCampaignDungeonInterior(gm, plan, {
              seed: 2,
              biomeKey: 'cavern',
              locationName: 'Another cavern',
              expectedScene,
            })
          : replaceCampaignDungeonInterior(gm, plan, {
              seed: 2,
              biomeKey: 'cavern',
              replaceInterior: true,
              expectedScene,
            });
      await expect(request).rejects.toThrow(/changed while confirming/i);
      expect(await captureCampaignScene(gm, library)).toEqual(current);
      expect(library.saveScene).toHaveBeenCalledTimes(calls);
    } finally {
      dispose(gm);
    }
  }
);

test('a missing cavern scenery model leaves the original campaign unchanged', async () => {
  const { gm, library } = await fixture();
  const before = await captureCampaignScene(gm, library);
  library.saveScene = jest.fn();
  const large = JSON.parse(JSON.stringify(plan));
  large.areas[0].widthFeet = 125;
  large.areas[0].depthFeet = 125;
  large.connections[0].ends[0].offsetFeet = 60;
  try {
    await expect(
      replaceCampaignDungeonInterior(gm, large, {
        seed: 42,
        biomeKey: 'cavern',
        densityMultiplier: 1.65,
      })
    ).rejects.toThrow(/model cache/i);
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(library.saveScene).not.toHaveBeenCalled();
  } finally {
    dispose(gm);
  }
});

test('planned Hearthfold walls cannot commit when their protected model is unavailable', async () => {
  const { gm, library } = await fixture();
  const before = await captureCampaignScene(gm, library);
  library.saveScene = jest.fn();
  gm.modelAssetCache = { getModel: jest.fn(async () => null) };
  const prepare = jest.spyOn(biomePlacements, 'prepareBiomePlacements').mockResolvedValue({
    placements: [],
    sightBounds: [],
    coverBounds: [],
    visibilityModels: [],
    visibilityOwners: [],
  });
  try {
    await expect(
      replaceCampaignDungeonInterior(gm, plan, {
        seed: 42,
        biomeKey: 'city',
        densityMultiplier: 1,
        assetPack: 'hearthfold',
      })
    ).rejects.toThrow(/missing construction models.*hearthfold-mod-wall-brick/i);
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(library.saveScene).not.toHaveBeenCalled();
  } finally {
    prepare.mockRestore();
    dispose(gm);
  }
});

test('planned Hearthfold Dungeon rooms retain their floors and wall style after editing and reopening', async () => {
  const { gm, library } = await fixture();
  const disposeWallModels = provideWallModels(gm);
  library.saveScene = jest.fn(async (capture) => capture(library));
  const prepare = jest.spyOn(biomePlacements, 'prepareBiomePlacements').mockResolvedValue({
    placements: [],
    sightBounds: [],
    coverBounds: [],
    visibilityModels: [],
    visibilityOwners: [],
  });
  const dungeon = JSON.parse(JSON.stringify(plan));
  dungeon.areas[0].widthFeet = 60;
  dungeon.areas[0].depthFeet = 60;
  dungeon.connections[0].ends[0].offsetFeet = 25;
  try {
    await replaceCampaignDungeonInterior(gm, dungeon, {
      seed: 42,
      biomeKey: 'dungeon',
      densityMultiplier: 1,
      assetPack: 'hearthfold',
    });
    const staged = prepare.mock.calls[0][1];
    expect(staged.assetPack).toBe('hearthfold');
    expect(
      staged.placements.some(({ modelKey }) => modelKey?.startsWith('hearthfold-dungeon-floor'))
    ).toBe(true);
    const world = gm.campaignWorld;
    const map = world.getMap('map-main');
    const openings = world
      .getLogicalPassages(map.id)
      .flatMap(({ ends }) => ends.filter((end) => end.mapId === map.id && end.side));
    const walls = world.getExteriorInteriorWalls(map.id);
    expect(walls.cells).toEqual(createInteriorExteriorWalls(map, openings).cells);
    expect(
      walls.specs.every(({ appearance }) => appearance.facadeModelKey === 'hearthfold-dungeon-wall')
    ).toBe(true);
    expect(walls.specs.some(({ baseFeet }) => baseFeet === 8)).toBe(true);
    const layout = world.save().interiorLayouts[0];
    const edited = JSON.parse(JSON.stringify(dungeon));
    edited.areas[0].widthFeet = 65;
    prepare.mockClear();
    await editCampaignDungeonInterior(gm, layout.id, edited);
    expect(prepare.mock.calls[0][1].assetPack).toBe('hearthfold');
    const reopened = CampaignWorld.fromScene(gm.campaignWorld.save(), { ruleset: '2014', library });
    expect(
      reopened
        .getExteriorInteriorWalls(map.id)
        .specs.every(({ appearance }) => appearance.facadeModelKey === 'hearthfold-dungeon-wall')
    ).toBe(true);
  } finally {
    prepare.mockRestore();
    disposeWallModels();
    dispose(gm);
  }
});

test.each([
  ['town', 'hearthfold-mod-wall-plaster'],
  ['ruinedTown', 'hearthfold-mod-wall-plaster'],
  ['city', 'hearthfold-mod-wall-brick'],
  ['ruinedUrban', 'hearthfold-mod-wall-brick'],
  ['castle', 'hearthfold-mod-wall-stone'],
  ['cliffsideCastle', 'hearthfold-mod-wall-stone'],
  ['mountainCastle', 'hearthfold-mod-wall-stone'],
  ['ruinedCastle', 'hearthfold-mod-wall-stone'],
])(
  'planned %s rooms use Hearthfold wall cladding without changing their physical walls',
  async (biomeKey, modelKey) => {
    const { gm, library } = await fixture();
    const disposeWallModels = provideWallModels(gm);
    library.saveScene = jest.fn(async (capture) => capture(library));
    const prepare = jest.spyOn(biomePlacements, 'prepareBiomePlacements').mockResolvedValue({
      placements: [],
      sightBounds: [],
      coverBounds: [],
      visibilityModels: [],
      visibilityOwners: [],
    });
    const interior = JSON.parse(JSON.stringify(plan));
    interior.areas[0].widthFeet = 50;
    interior.areas[0].depthFeet = 50;
    interior.connections[0].ends[0].offsetFeet = 20;
    try {
      await replaceCampaignDungeonInterior(gm, interior, {
        seed: 42,
        biomeKey,
        densityMultiplier: 1,
        assetPack: 'hearthfold',
      });
      expect(prepare.mock.calls[0][1].assetPack).toBe('hearthfold');
      expect(prepare.mock.calls[0][1].placements.length).toBeGreaterThan(0);
      expect(
        prepare.mock.calls[0][1].placements.every(
          ({ modelKey }) => modelKey === 'hearthfold-dungeon-torch'
        )
      ).toBe(true);
      const world = gm.campaignWorld;
      const map = world.getMap('map-main');
      const openings = world
        .getLogicalPassages(map.id)
        .flatMap(({ ends }) => ends.filter((end) => end.mapId === map.id && end.side));
      const walls = world.getExteriorInteriorWalls(map.id);
      expect(walls.cells).toEqual(createInteriorExteriorWalls(map, openings).cells);
      expect(walls.specs.length).toBeGreaterThan(0);
      expect(walls.specs.every(({ appearance }) => appearance.facadeModelKey === modelKey)).toBe(
        true
      );
      expect(walls.specs.some(({ baseFeet }) => baseFeet === 8)).toBe(true);
    } finally {
      prepare.mockRestore();
      disposeWallModels();
      dispose(gm);
    }
  }
);

test.each([
  ['pure-poly', 'standard'],
  ['hearthfold', 'hearthfold'],
])(
  'a mixed interior applies %s scenery only to supported rooms',
  async (assetPack, dungeonPack) => {
    const { gm, library } = await fixture();
    const disposeWallModels = assetPack === 'hearthfold' ? provideWallModels(gm) : null;
    library.saveScene = jest.fn(async (capture) => capture(library));
    const prepare = jest.spyOn(biomePlacements, 'prepareBiomePlacements').mockResolvedValue({
      placements: [],
      sightBounds: [],
      coverBounds: [],
      visibilityModels: [],
      visibilityOwners: [],
    });
    const mixed = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        { id: 'cave', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 125, depthFeet: 125 },
        {
          id: 'vault',
          floorId: 'floor',
          xFeet: 135,
          zFeet: 0,
          widthFeet: 20,
          depthFeet: 20,
          biomeKey: 'dungeon',
        },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'cave', side: 'east', offsetFeet: 5 },
            { areaId: 'vault', side: 'west', offsetFeet: 5 },
          ],
        },
      ],
    };
    try {
      await replaceCampaignDungeonInterior(gm, mixed, {
        seed: 42,
        biomeKey: 'cavern',
        densityMultiplier: 1.65,
        assetPack,
      });
      const staged = prepare.mock.calls.map(([, options]) => options);
      const cavern = staged.find(({ biomeKey }) => biomeKey === 'cavern');
      const dungeon = staged.find(({ biomeKey }) => biomeKey === 'dungeon');
      expect(cavern.assetPack).toBe(assetPack);
      expect(cavern.placements.some(({ modelKey }) => modelKey?.startsWith(`${assetPack}-`))).toBe(
        true
      );
      expect(dungeon.assetPack).toBe(dungeonPack);
      expect(
        dungeon.placements.some(({ modelKey }) => modelKey?.startsWith('hearthfold-dungeon-floor'))
      ).toBe(assetPack === 'hearthfold');
      const layout = gm.campaignWorld.save().interiorLayouts[0];
      if (assetPack === 'hearthfold') {
        expect(layout.scenery.constructedAssetPack).toBe('hearthfold');
        const vault = layout.areas.find(({ areaId }) => areaId === 'vault').mapId;
        const previous = gm.campaignWorld.save();
        delete previous.interiorLayouts[0].scenery.constructedAssetPack;
        const legacy = CampaignWorld.fromScene(previous, { ruleset: '2014', library });
        expect(legacy.getExteriorInteriorWalls(vault).specs.length).toBeGreaterThan(0);
        expect(
          legacy
            .getExteriorInteriorWalls(vault)
            .specs.every(({ appearance }) => appearance.facadeModelKey === 'source-dungeon-wall')
        ).toBe(true);
        const invalid = gm.campaignWorld.save();
        invalid.interiorLayouts[0].scenery.constructedAssetPack = 'pure-poly';
        expect(() => CampaignWorld.fromScene(invalid, { ruleset: '2014', library })).toThrow(
          /invalid interior layout/i
        );
      }
      const unchangedCave = (await captureCampaignScene(gm, library)).maps.find(
        ({ id }) => id === 'map-main'
      );
      const editedPlan = JSON.parse(JSON.stringify(mixed));
      editedPlan.areas.find(({ id }) => id === 'vault').biomeKey = 'town';
      prepare.mockClear();
      await editCampaignDungeonInterior(gm, layout.id, editedPlan);
      expect(gm.campaignWorld.getMap('map-main')).toEqual(unchangedCave);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(prepare.mock.calls[0][1]).toMatchObject({
        biomeKey: 'town',
        assetPack: assetPack === 'hearthfold' ? 'hearthfold' : 'standard',
      });
      if (assetPack === 'hearthfold') {
        const previous = gm.campaignWorld.save();
        delete previous.interiorLayouts[0].scenery.constructedAssetPack;
        gm.campaignWorld.acceptCheckpoint(previous);
        const restoredPlan = JSON.parse(JSON.stringify(editedPlan));
        restoredPlan.areas.find(({ id }) => id === 'vault').biomeKey = 'dungeon';
        prepare.mockClear();
        await editCampaignDungeonInterior(gm, layout.id, restoredPlan);
        expect(prepare.mock.calls[0][1]).toMatchObject({
          biomeKey: 'dungeon',
          assetPack: 'standard',
        });
      }
    } finally {
      prepare.mockRestore();
      disposeWallModels?.();
      dispose(gm);
    }
  }
);

test('a protected pack cannot be silently ignored when an interior has no cavern rooms', async () => {
  const { gm, library } = await fixture();
  const before = await captureCampaignScene(gm, library);
  library.saveScene = jest.fn();
  try {
    await expect(
      replaceCampaignDungeonInterior(gm, plan, {
        seed: 42,
        biomeKey: 'dungeon',
        assetPack: 'pure-poly',
      })
    ).rejects.toThrow(/protected.*cavern/i);
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(library.saveScene).not.toHaveBeenCalled();
  } finally {
    dispose(gm);
  }
});

test('a map-load failure restores the original scene before attempting a save', async () => {
  const { gm, library } = await fixture();
  const before = await captureCampaignScene(gm, library);
  const resize = gm.resizeGrid;
  gm.resizeGrid = (...args) => {
    if (args[0] === 1) throw new Error('Room renderer unavailable');
    return resize(...args);
  };
  library.saveScene = jest.fn();
  try {
    await expect(replaceCampaignDungeonInterior(gm, plan, { seed: 42 })).rejects.toThrow(
      'Room renderer unavailable'
    );
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(library.saveScene).not.toHaveBeenCalled();
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test('commits a safe generated-room resize without replacing its passage identity', async () => {
  const { gm, library } = await fixture();
  let saved;
  library.saveScene = jest.fn(async (capture) => {
    saved = await capture(library);
  });
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    const layout = gm.campaignWorld.save().interiorLayouts[0];
    const passageId = layout.connections[0].passageId;
    const next = JSON.parse(JSON.stringify(plan));
    next.areas[0].widthFeet = 10;
    await expect(editCampaignDungeonInterior(gm, layout.id, next)).resolves.toBe(true);
    expect([gm.cols, gm.rows]).toEqual([2, 1]);
    expect(saved.scene.interiorLayouts[0].plan).toEqual(next);
    expect(saved.scene.interiorLayouts[0].connections[0].passageId).toBe(passageId);
  } finally {
    dispose(gm);
  }
});

test('a rejected room-edit save restores the original room and saved plan', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    const layoutId = gm.campaignWorld.save().interiorLayouts[0].id;
    const before = await captureCampaignScene(gm, library);
    library.sceneRevision = 1;
    library.savedScene = 'previous-scene';
    library.campaign = { id: 'test-campaign' };
    library.store = { readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })) };
    library.saveScene = jest.fn(async () => {
      throw Object.assign(new Error('Edit save rejected'), { status: 400 });
    });
    const next = JSON.parse(JSON.stringify(plan));
    next.areas[0].widthFeet = 10;
    await expect(editCampaignDungeonInterior(gm, layoutId, next)).rejects.toThrow(
      'Edit save rejected'
    );
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect([gm.cols, gm.rows]).toEqual([1, 1]);
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});

test('rejects editing a stale layout instead of overwriting newer changes', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  try {
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    const layoutId = gm.campaignWorld.save().interiorLayouts[0].id;
    const first = JSON.parse(JSON.stringify(plan));
    first.areas[0].xFeet = 5;
    await editCampaignDungeonInterior(gm, layoutId, first, { expectedPlan: plan });
    const before = gm.campaignWorld.save();
    const stale = JSON.parse(JSON.stringify(plan));
    stale.areas[0].xFeet = 10;
    await expect(
      editCampaignDungeonInterior(gm, layoutId, stale, { expectedPlan: plan })
    ).rejects.toThrow(/layout.*changed/i);
    expect(gm.campaignWorld.save()).toEqual(before);
  } finally {
    dispose(gm);
  }
});

test('a rejected room-removal save restores the removed map and its connections', async () => {
  const { gm, library } = await fixture();
  library.saveScene = jest.fn(async (capture) => capture(library));
  const initial = JSON.parse(JSON.stringify(plan));
  initial.areas.push({
    id: 'second',
    floorId: 'floor',
    xFeet: 15,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 5,
  });
  initial.connections.push({
    id: 'door',
    kind: 'door',
    ends: [
      { areaId: 'room', side: 'east', offsetFeet: 0 },
      { areaId: 'second', side: 'west', offsetFeet: 0 },
    ],
  });
  try {
    await replaceCampaignDungeonInterior(gm, initial, { seed: 42 });
    const layoutId = gm.campaignWorld.save().interiorLayouts[0].id;
    const before = await captureCampaignScene(gm, library);
    library.sceneRevision = 1;
    library.savedScene = 'previous-scene';
    library.campaign = { id: 'test-campaign' };
    library.store = { readScene: jest.fn(async () => ({ revision: 1, scene: 'previous-scene' })) };
    library.saveScene = jest.fn(async () => {
      throw Object.assign(new Error('Removal save rejected'), { status: 400 });
    });
    await expect(editCampaignDungeonInterior(gm, layoutId, plan)).rejects.toThrow(
      'Removal save rejected'
    );
    expect(await captureCampaignScene(gm, library)).toEqual(before);
    expect(gm.campaignWorld.listMaps()).toHaveLength(3);
    expect(gm.campaignMapFailure).toBeUndefined();
  } finally {
    dispose(gm);
  }
});
