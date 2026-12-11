import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { createStructure, structureVolumes } from '../../../src/terrain/ConstructionBlueprints.js';
import { sceneState } from '../../helpers/sceneState.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { reconcileBuildingScene } from '../../../src/campaigns/BuildingAssembly.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import PublicPlayerLocation from '../../../src/ui/sessions/PublicPlayerLocation.js';
import { getConnectionTravelOption } from '../../../src/campaigns/CampaignTravel.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { createRopeTravelScene } from '../../helpers/ropeTravelScene.js';

test('a rope publishes only its local visible fixture binding and validates that reference', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const world = CampaignWorld.fromScene(createRopeTravelScene(), { ruleset: '2014', library });
  const rope = world.getLogicalPassages().find(({ kind }) => kind === 'rope');
  const [lower, upper] = rope.ends;
  const assets = playerRenderAssets(world, lower.mapId);
  const passage = assets.logicalPassages.find(({ id }) => id === rope.id);
  const volume = assets.maps
    .find(({ id }) => id === lower.mapId)
    .terrain.geometry.volumes.find(
      ({ id, operation }) => operation === 'add' && id.includes(':shaft:rope:')
    );
  expect(passage.ropeVolumeId).toBe(volume.id);
  expect(JSON.stringify(assets)).not.toContain(upper.mapId);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  for (const change of [{ ropeVolumeId: 'missing-rope' }, { kind: 'ladder' }]) {
    const invalid = JSON.parse(JSON.stringify(assets));
    Object.assign(
      invalid.logicalPassages.find(({ id }) => id === rope.id),
      change
    );
    expect(() => validatePlayerAssets(invalid)).toThrow(/floor connection/i);
  }
  const legacy = JSON.parse(JSON.stringify(assets));
  delete legacy.logicalPassages.find(({ id }) => id === rope.id).ropeVolumeId;
  expect(() => validatePlayerAssets(legacy)).not.toThrow();
});

function fixture() {
  const maps = new Map(
    ['outside', 'room'].map((id) => [
      id,
      {
        id,
        name: id === 'room' ? 'UNENTERED ROOM' : 'Courtyard',
        locationId: 'site',
        originFeet: { x: 0, y: 0, z: 0 },
        quarterTurns: 0,
        base: id === 'room' ? 'floor' : 'ground',
        grid: { cols: 5, rows: 5, tileWorldSize: 1 },
        terrain: {
          ...sceneState().terrain,
          heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
        },
      },
    ])
  );
  const geometries = new Map(
    [...maps].map(([id, map]) => [
      id,
      new TerrainGeometry({
        widthFeet: 25,
        depthFeet: 25,
        terrainThicknessFeet: map.base === 'floor' ? 0.5 : null,
        getTerrainHeightFeet: () => 0,
      }),
    ])
  );
  const world = {
    getLocationId: () => 'site',
    listLocationMaps: () => [...maps.values()].map(({ id, name }) => ({ id, name })),
    listLocations: () => [{ id: 'site', name: 'Site' }],
    getMap: (id) => maps.get(id),
    getMapGeometry: (id) => geometries.get(id),
    getConnections: () => [],
  };
  return { world, maps, geometries };
}

test('public assets exclude rooms outside the active observer visibility set', () => {
  const { world } = fixture();
  const assets = playerRenderAssets(world, 'outside', { visibleMapIds: new Set(['outside']) });
  expect(assets.maps.map(({ id }) => id)).toEqual(['outside']);
  expect(JSON.stringify(assets)).not.toContain('UNENTERED ROOM');
});

test('a clerestory window above an authored doorway publishes without allowing overlapping openings', () => {
  const { world } = fixture();
  const assets = playerRenderAssets(world, 'outside', { visibleMapIds: new Set(['outside']) });
  assets.logicalPassages = [
    {
      id: 'arcade',
      mapId: 'outside',
      side: 'north',
      offsetFeet: 5,
      wallFeet: 0,
      heightFeet: 0,
      kind: 'door',
      open: true,
      door: { widthFeet: 3.5, heightFeet: 7, center: { x: 7.5, y: 0, z: 0 } },
    },
    {
      id: 'clerestory',
      mapId: 'outside',
      side: 'north',
      offsetFeet: 5,
      wallFeet: 0,
      heightFeet: 0,
      kind: 'window',
      window: {
        exterior: false,
        sillFeet: 10,
        heightFeet: 3,
        widthFeet: 3,
        centerFeet: 7.5,
        faceFeet: 0,
        centerNormalFeet: 0,
        insideFaceFeet: 0.5,
        approachFeet: { x: 7.5, z: 2.5 },
      },
    },
  ];
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  assets.logicalPassages[1].window.sillFeet = 2;
  expect(() => validatePlayerAssets(assets)).toThrow(/openings overlap/);
});

test.each([
  ['dungeon', 'hearthfold-dungeon-wall'],
  ['town', 'hearthfold-mod-wall-plaster'],
  ['city', 'hearthfold-mod-wall-brick'],
  ['castle', 'hearthfold-mod-wall-stone'],
])(
  'a visible planned %s publishes only its Hearthfold wall style, not the private layout',
  (biomeKey, modelKey) => {
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    const context = { ruleset: '2014', library };
    const original = sceneState();
    original.creatures = [];
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 },
        {
          id: 'secret-room',
          name: 'SECRET ROOM',
          floorId: 'floor',
          xFeet: 30,
          zFeet: 0,
          widthFeet: 25,
          depthFeet: 25,
        },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'entry', side: 'east', offsetFeet: 5 },
            { areaId: 'secret-room', side: 'west', offsetFeet: 5 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(
      CampaignWorld.fromScene(original, context).save(),
      context,
      plan,
      { mapId: 'map-main', seed: 42, biomeKey }
    );
    prepared.scene.interiorLayouts[0].scenery = {
      densityMultiplier: 1,
      assetPack: 'hearthfold',
      constructedAssetPack: 'hearthfold',
    };
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const assets = playerRenderAssets(world, 'map-main');
    expect(assets.maps[0].terrain.exteriorWallModelKey).toBe(modelKey);
    expect(JSON.stringify(assets)).not.toMatch(/SECRET ROOM|secret-room/);
    expect(JSON.stringify(assets)).not.toContain(prepared.areas[1].mapId);
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const playerWalls = new PublicPlayerLocation(assets).getExteriorInteriorWalls('map-main');
    expect(playerWalls).toEqual(world.getExteriorInteriorWalls('map-main'));
    const malformed = JSON.parse(JSON.stringify(assets));
    malformed.maps[0].terrain.exteriorWallModelKey = 'unapproved-model';
    expect(() => validatePlayerAssets(malformed)).toThrow(/wall presentation/i);
    malformed.maps[0].terrain.exteriorWallModelKey =
      modelKey === 'hearthfold-mod-wall-brick'
        ? 'hearthfold-mod-wall-stone'
        : 'hearthfold-mod-wall-brick';
    expect(() => validatePlayerAssets(malformed)).toThrow(/wall presentation/i);
    malformed.maps[0].terrain.exteriorWallModelKey = modelKey;
    malformed.maps[0].grid.exteriorWalls = false;
    expect(() => validatePlayerAssets(malformed)).toThrow(/wall presentation/i);
  }
);

test('a public closed hatch supports its visible floor without publishing the lower map', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [
      {
        id: 'hatch',
        kind: 'trap-door',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const result = prepareDungeonInteriorScene(
    CampaignWorld.fromScene(original, context).save(),
    context,
    plan,
    {
      mapId: 'map-main',
      seed: 1,
    }
  );
  expect(result.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
  const upperId = result.areas[1].mapId;
  const passageId = result.connections[0].passageId;
  const world = CampaignWorld.fromScene(result.scene, context);
  const hole = world
    .getMap(upperId)
    .terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const point = {
    x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
    y: 0,
    z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
  };
  const assets = playerRenderAssets(world, upperId);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  expect(JSON.stringify(assets)).not.toContain('"map-main"');
  expect(assets.doorPanels).toMatchObject([{ id: passageId, mapIds: [upperId] }]);
  expect(assets.logicalPassages[0].openingId).toBe(hole.id);
  const malformed = JSON.parse(JSON.stringify(assets));
  malformed.logicalPassages[0].openingId = 'unrelated-opening';
  expect(() => validatePlayerAssets(malformed)).toThrow(/floor connection/i);
  const publicWorld = new PublicPlayerLocation(assets);
  expect(
    publicWorld.findLocalSupport(upperId, point, { surfaceId: `hatch:${passageId}` })
  ).toMatchObject({
    id: `hatch:${passageId}`,
    heightWorld: 0,
  });
  expect(
    publicWorld.findSupportBelow(publicWorld.toCampaignPosition(upperId, { ...point, y: 1 }), {
      mapId: upperId,
    })
  ).toMatchObject({ mapId: upperId, surfaceId: `hatch:${passageId}` });
  world.setDoorState(passageId, { open: true });
  const openAssets = playerRenderAssets(world, upperId);
  expect(openAssets.doorPanels).toEqual([]);
  expect(new PublicPlayerLocation(openAssets).findLocalSupport(upperId, point)).toBeNull();
});

test('public planned walls retain only the provenance needed for safe visual cutaways', () => {
  const { world, maps, geometries } = fixture();
  maps.get('outside').grid.plannedInterior = true;
  const geometry = geometries.get('outside');
  geometry.addSolid({
    id: 'room:wall:north',
    source: 'generated',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 25, y: 10, z: 1 } },
  });
  geometry.carve({
    id: 'room:opening:door',
    source: 'generated',
    bounds: { min: { x: 5, y: 0, z: 0 }, max: { x: 10, y: 8, z: 1 } },
  });
  geometry.addSolid({
    id: 'custom:wall:south',
    source: 'manual',
    bounds: { min: { x: 0, y: 0, z: 24 }, max: { x: 25, y: 10, z: 25 } },
  });
  const assets = playerRenderAssets(world, 'outside', { visibleMapIds: new Set(['outside']) });
  const volumes = assets.maps[0].terrain.geometry.volumes;
  expect(volumes.find(({ id }) => id === 'room:wall:north').source).toBe('generated');
  expect(volumes.find(({ id }) => id === 'room:opening:door').source).toBe('generated');
  expect(volumes.find(({ id }) => id === 'custom:wall:south')).not.toHaveProperty('source');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
});

test('public cave assets retain only generated opening provenance needed for cutaways', () => {
  const { world, maps, geometries } = fixture();
  const geometry = geometries.get('outside');
  for (const [id, source] of [
    ['generated-hearthfold-cave-opening-north-lintel', 'generated'],
    ['generated-hearthfold-cave-opening-south-left', 'manual'],
    ['unrelated-generated-solid', 'generated'],
  ])
    geometry.addSolid({
      id,
      source,
      bounds: { min: { x: 1, y: 1, z: 1 }, max: { x: 2, y: 2, z: 2 } },
    });
  maps.get('outside').terrain.placeables.push({
    type: 'plant',
    modelKey: 'hearthfold-cave-wall-a-full',
    gridX: 1,
    gridY: 1,
    persistedScale: { x: 1, y: 1, z: 1 },
    alignedCaveModules: true,
    biomeSeed: 123,
  });
  const assets = playerRenderAssets(world, 'outside', { visibleMapIds: new Set(['outside']) });
  const terrain = assets.maps[0].terrain;
  expect(
    terrain.geometry.volumes.find(
      ({ id }) => id === 'generated-hearthfold-cave-opening-north-lintel'
    ).source
  ).toBe('generated');
  expect(
    terrain.geometry.volumes.find(({ id }) => id === 'generated-hearthfold-cave-opening-south-left')
  ).not.toHaveProperty('source');
  expect(
    terrain.geometry.volumes.find(({ id }) => id === 'unrelated-generated-solid')
  ).not.toHaveProperty('source');
  expect(terrain.placeables[0].alignedCaveModules).toBe(true);
  expect(terrain.placeables[0]).not.toHaveProperty('biomeSeed');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const invalid = JSON.parse(JSON.stringify(assets));
  invalid.maps[0].terrain.placeables[0].alignedCaveModules = 'yes';
  expect(() => validatePlayerAssets(invalid)).toThrow(/placeable/i);
});

test('a public player map preserves a physical through-terrain opening without private maps', () => {
  const { world, geometries } = fixture();
  geometries.get('outside').carve({
    id: 'public-shaft',
    throughTerrain: true,
    bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
  });
  const assets = playerRenderAssets(world, 'outside', { visibleMapIds: new Set(['outside']) });
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  expect(JSON.stringify(assets)).not.toContain('UNENTERED ROOM');
  const playerWorld = new PublicPlayerLocation(assets);
  expect(playerWorld.getMapGeometry('outside').findSupport(2, 2, { belowFeet: 0 })).toBeNull();
});

test('a logical entrance is visible without publishing its hidden destination', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const world = CampaignWorld.fromScene(sceneState(), { ruleset: '2014', library });
  const remote = world.getMap('map-main');
  world.addLocation({
    id: 'hidden-location',
    name: 'SECRET DESTINATION',
    map: { ...remote, id: 'hidden-map', name: 'SECRET CHAMBER' },
  });
  world.addLogicalPassage({
    version: 1,
    id: 'passage-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'hidden-map', side: 'west' },
    ],
  });
  const assets = playerRenderAssets(world, 'map-main');
  expect(assets.logicalPassages).toEqual([{ id: 'passage-1', mapId: 'map-main', side: 'east' }]);
  expect(JSON.stringify(assets)).not.toContain('hidden-map');
  expect(JSON.stringify(assets)).not.toContain('SECRET');
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const publicWorld = new PublicPlayerLocation(assets);
  const actor = {
    id: 'token-1',
    mapId: 'map-main',
    world: { x: 4.5, y: 0, z: 2.5 },
  };
  const gm = {
    campaignWorld: publicWorld,
    campaignMapId: 'map-main',
    placedTokens: [actor],
    terrainEngine: { hasPendingStroke: false, getHeightAt: () => 0 },
    token3DAdapter: { isMovementInProgress: () => false },
    characterServices: { library: { isSaving: false }, combat: { moves: new Map() } },
    playerInput: {
      commands: { pending: false, availability: () => ({ allowed: true }) },
      movementBudget: () => ({ remainingFeet: 30 }),
    },
  };
  expect(getConnectionTravelOption(gm, actor, 'passage-1')).toMatchObject({
    allowed: true,
    targetName: 'another area',
    costFeet: 5,
  });
});

test('positioned entrances expose only the local slots, not their hidden destinations', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const world = CampaignWorld.fromScene(sceneState(), { ruleset: '2014', library });
  const remote = world.getMap('map-main');
  world.addLocation({
    id: 'hidden-location',
    name: 'SECRET DESTINATION',
    map: { ...remote, id: 'hidden-map', name: 'SECRET CHAMBER' },
  });
  for (const [id, offsetFeet] of [
    ['one', 0],
    ['two', 15],
  ]) {
    world.addLogicalPassage({
      version: 2,
      id,
      kind: 'chamber',
      ends: [
        { mapId: 'map-main', side: 'east', offsetFeet },
        { mapId: 'hidden-map', side: 'west', offsetFeet },
      ],
    });
  }
  const assets = playerRenderAssets(world, 'map-main');
  expect(assets.logicalPassages).toEqual([
    { id: 'one', mapId: 'map-main', side: 'east', offsetFeet: 0 },
    { id: 'two', mapId: 'map-main', side: 'east', offsetFeet: 15 },
  ]);
  expect(JSON.stringify(assets)).not.toMatch(/hidden-map|SECRET/);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const actor = { id: 'token-1', mapId: 'map-main', world: { x: 4.5, y: 0, z: 0.5 } };
  const gm = {
    campaignWorld: new PublicPlayerLocation(assets),
    campaignMapId: 'map-main',
    placedTokens: [actor],
    terrainEngine: { hasPendingStroke: false, getHeightAt: () => 0 },
    token3DAdapter: { isMovementInProgress: () => false },
    characterServices: { library: { isSaving: false }, combat: { moves: new Map() } },
    playerInput: {
      commands: { pending: false, availability: () => ({ allowed: true }) },
      movementBudget: () => ({ remainingFeet: 30 }),
    },
  };
  expect(getConnectionTravelOption(gm, actor, 'one')).toMatchObject({ allowed: true, costFeet: 5 });
  expect(getConnectionTravelOption(gm, actor, 'two')).toMatchObject({
    allowed: false,
    reason: 'Approach the entrance first.',
  });
  const malformed = JSON.parse(JSON.stringify(assets));
  malformed.logicalPassages[1].offsetFeet = 0;
  expect(() => validatePlayerAssets(malformed)).toThrow(/entrance/i);
  malformed.logicalPassages[1].offsetFeet = 25;
  expect(() => validatePlayerAssets(malformed)).toThrow(/entrance/i);
});

test('a logical door publishes its local open state without the hidden destination or lock', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const world = CampaignWorld.fromScene(sceneState(), { ruleset: '2014', library });
  world.addLocation({
    id: 'hidden-location',
    name: 'SECRET DESTINATION',
    map: { ...world.getMap('map-main'), id: 'hidden-map', name: 'SECRET CHAMBER' },
  });
  world.addLogicalPassage({
    version: 2,
    id: 'logical-door',
    kind: 'door',
    open: false,
    locked: true,
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'hidden-map', side: 'west', offsetFeet: 5 },
    ],
  });
  const assets = playerRenderAssets(world, 'map-main');
  expect(assets.logicalPassages).toEqual([
    {
      id: 'logical-door',
      mapId: 'map-main',
      side: 'east',
      offsetFeet: 0,
      kind: 'door',
      open: false,
    },
  ]);
  expect(JSON.stringify(assets)).not.toMatch(/hidden-map|SECRET|locked/);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const malformed = JSON.parse(JSON.stringify(assets));
  malformed.logicalPassages[0].locked = true;
  expect(() => validatePlayerAssets(malformed)).toThrow(/entrance/i);
  delete malformed.logicalPassages[0].locked;
  malformed.logicalPassages[0].open = 'true';
  expect(() => validatePlayerAssets(malformed)).toThrow(/entrance/i);
  const actor = { id: 'token-1', mapId: 'map-main', world: { x: 4.5, y: 0, z: 0.5 } };
  const gm = {
    campaignWorld: new PublicPlayerLocation(assets),
    campaignMapId: 'map-main',
    placedTokens: [actor],
    terrainEngine: { hasPendingStroke: false, getHeightAt: () => 0 },
    token3DAdapter: { isMovementInProgress: () => false },
    characterServices: { library: { isSaving: false }, combat: { moves: new Map() } },
    playerInput: {
      commands: { pending: false, availability: () => ({ allowed: true }) },
      movementBudget: () => ({ remainingFeet: 30 }),
    },
  };
  expect(getConnectionTravelOption(gm, actor, 'logical-door')).toMatchObject({
    allowed: false,
    reason: expect.stringMatching(/closed/i),
  });
});

test('a vertical connector exposes only its local position and movement cost, not the hidden floor', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const world = CampaignWorld.fromScene(sceneState(), { ruleset: '2014', library });
  const flat = world.save();
  flat.maps[0].terrain.heights = flat.maps[0].terrain.heights.map((row) => row.map(() => 0));
  world.acceptCheckpoint(flat);
  world.addLocation({
    id: 'hidden-floor',
    name: 'SECRET FLOOR',
    map: {
      ...world.getMap('map-main'),
      id: 'hidden-map',
      name: 'SECRET CHAMBER',
      originFeet: { x: 0, y: 10, z: 0 },
    },
  });
  world.addLogicalPassage({
    version: 3,
    id: 'ladder',
    kind: 'ladder',
    ends: [
      { mapId: 'map-main', xFeet: 5, zFeet: 5 },
      { mapId: 'hidden-map', xFeet: 15, zFeet: 10 },
    ],
  });
  const assets = playerRenderAssets(world, 'map-main');
  expect(assets.logicalPassages).toEqual([
    {
      id: 'ladder',
      mapId: 'map-main',
      kind: 'ladder',
      xFeet: 5,
      zFeet: 5,
      floorDistanceFeet: 10,
      direction: 'up',
    },
  ]);
  expect(JSON.stringify(assets)).not.toMatch(/hidden-map|hidden-floor|SECRET/);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const invalidDirection = JSON.parse(JSON.stringify(assets));
  invalidDirection.logicalPassages[0].direction = 'sideways';
  expect(() => validatePlayerAssets(invalidDirection)).toThrow(/floor connection/i);
  const upper = playerRenderAssets(world, 'hidden-map');
  expect(upper.logicalPassages[0].direction).toBe('down');
  expect(JSON.stringify(upper)).not.toContain('map-main');
  expect(() => validatePlayerAssets(upper)).not.toThrow();
  const actor = { id: 'token-1', mapId: 'map-main', world: { x: 1.5, y: 0, z: 1.5 } };
  const gm = {
    campaignWorld: new PublicPlayerLocation(assets),
    campaignMapId: 'map-main',
    placedTokens: [actor],
    terrainEngine: { hasPendingStroke: false, getHeightAt: () => 0 },
    token3DAdapter: { isMovementInProgress: () => false },
    characterServices: { library: { isSaving: false }, combat: { moves: new Map() } },
    playerInput: {
      commands: { pending: false, availability: () => ({ allowed: true }) },
      movementBudget: () => ({ remainingFeet: 30 }),
    },
  };
  expect(getConnectionTravelOption(gm, actor, 'ladder')).toMatchObject({
    allowed: true,
    costFeet: 20,
  });

  const lowered = world.save();
  lowered.maps.find(({ id }) => id === 'hidden-map').terrain.heights[2][3] = -10;
  world.acceptCheckpoint(lowered);
  expect(playerRenderAssets(world, 'map-main').logicalPassages[0]).toMatchObject({
    floorDistanceFeet: 5,
    direction: 'down',
  });
  lowered.maps.find(({ id }) => id === 'hidden-map').terrain.worldElevationUnit = 0.2;
  world.acceptCheckpoint(lowered);
  const level = playerRenderAssets(world, 'map-main');
  expect(level.logicalPassages[0]).not.toHaveProperty('direction');
  expect(() => validatePlayerAssets(level)).not.toThrow();
});

test('public geometry retains physical support without exposing construction authoring records', () => {
  const { world, maps, geometries } = fixture();
  const spec = createStructure({
    id: 'wall',
    kind: 'wall',
    name: 'PRIVATE CONSTRUCTION NOTES',
    xFeet: 12.5,
    zFeet: 12.5,
    heightFeet: 10,
    lengthFeet: 20,
    widthFeet: 2,
  });
  const saved = { version: 3, structures: [spec], volumes: structureVolumes(spec) };
  maps.get('outside').terrain.geometry = saved;
  geometries.get('outside').load(saved);
  const assets = playerRenderAssets(world, 'outside', { visibleMapIds: new Set(['outside']) });
  const snapshot = assets.maps[0].terrain.geometry;
  expect(snapshot.structures).toBeUndefined();
  expect(snapshot.volumes.every((volume) => volume.structureId === undefined)).toBe(true);
  expect(JSON.stringify(assets)).not.toContain('PRIVATE CONSTRUCTION NOTES');
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.load(snapshot);
  expect(geometry.findSupport(12.5, 12.5, { belowFeet: 100 }).heightFeet).toBeCloseTo(10);
});

test('managed floors expose derived render context and physical door leaves without private building records', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const engine = new TerrainEngine(10, 10);
  engine.placeStructure({
    id: 'inn',
    kind: 'building',
    xFeet: 25,
    zFeet: 25,
    lengthFeet: 20,
    widthFeet: 20,
  });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 10, rows: 10, tileWorldSize: 1 };
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  scene.creatures = [];
  const world = CampaignWorld.fromScene(
    reconcileBuildingScene(scene, { ruleset: '2014', library }),
    { ruleset: '2014', library }
  );
  const floor = world.save().maps.find((map) => map.building);
  const assets = playerRenderAssets(world, floor.id, {
    visibleMapIds: new Set([floor.id, floor.building.ownerMapId]),
  });
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const publicFloor = assets.maps.find(({ id }) => id === floor.id);
  expect(publicFloor.building).toBeUndefined();
  expect(publicFloor.floorContext).toEqual({
    ownerMapId: floor.building.ownerMapId,
    ceilingFeet: expect.any(Number),
    terrainThicknessFeet: 0.5,
    floorAppearance: null,
  });
  expect(assets.maps.every((map) => !map.terrain.geometry.structures)).toBe(true);
  const outside = playerRenderAssets(world, floor.building.ownerMapId);
  expect(() => validatePlayerAssets(outside)).not.toThrow();
  expect(outside.maps).toHaveLength(1);
  expect(outside.connections).toEqual([]);
  expect(outside.doorPanels.length).toBeGreaterThan(0);
  expect(
    outside.doorPanels.every((door) => door.mapIds.every((id) => id === floor.building.ownerMapId))
  ).toBe(true);
  expect(
    outside.doorPanels
      .flatMap((door) => door.cells)
      .every((cell) => !cell.structureId && !cell.name)
  ).toBe(true);
});
