import PublicPlayerRuntime from '../../../src/ui/sessions/PublicPlayerRuntime.js';
import { webcrypto } from 'node:crypto';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { sceneState } from '../../helpers/sceneState.js';
import * as three from 'three';
import { TerrainRebuilder } from '../../../src/scene/terrain/TerrainRebuilder.js';
import { TerrainMeshBuilder } from '../../../src/scene/terrain/TerrainMeshBuilder.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { PlaceableMeshPool } from '../../../src/scene/terrain/PlaceableMeshPool.js';
import TerrainSightMask from '../../../src/scene/terrain/TerrainSightMask.js';
import { buildSceneryVisibilityMask } from '../../../src/scene/terrain/SceneryVisibilityMask.js';
import { getBiomeColorWithHydrology } from '../../../src/config/biome/BiomePalettes.js';
import { PLAYER_DICE_DEFAULT_COLOR } from '../../../src/config/PlayerDiceCatalog.js';
import PlayerInputController from '../../../src/ui/sessions/PlayerInputController.js';
import PlayerCommandAdapter from '../../../src/ui/sessions/PlayerCommandAdapter.js';
import { InteractionManager } from '../../../src/managers/InteractionManager.js';
import { PickingService } from '../../../src/scene/picking/PickingService.js';
import { resolvePointerTarget } from '../../../src/managers/interaction-manager/internals/target-resolution.js';
import { movePlayerActor } from '../../../src/campaigns/ServerGameplay.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import {
  cavernRockColor,
  getCavernSurfaceColor,
} from '../../../src/terrain/generation/CavernInteriors.js';

test('a player runtime rejects the old marker-only snapshot instead of pretending it is a playable scene', async () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const gameManager = createCampaignBoard(library);
  const runtime = new PublicPlayerRuntime({ gameManager });
  await expect(
    runtime.update({ view: { id: 'map-main', terrain: null, tokens: [] } })
  ).rejects.toThrow('interactive player snapshot');
  expect(gameManager.placedTokens).toEqual([]);
});

function fixture() {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const ownedId = library.create('Scout');
  const gameManager = createCampaignBoard(library);
  const runtime = new PublicPlayerRuntime({ gameManager });
  const terrain = sceneState().terrain;
  terrain.biome = 'grassland';
  terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  terrain.heights[2][2] = 1;
  const map = {
    id: 'main',
    name: 'Wilderness',
    locationId: 'site',
    originFeet: { x: 0, y: 0, z: 0 },
    quarterTurns: 0,
    base: 'ground',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain,
  };
  const actors = [
    {
      id: 'canonical-scout',
      name: 'Scout',
      type: 'female-archer',
      mapId: 'main',
      gridX: 1,
      gridY: 1,
      owned: true,
      characterId: ownedId,
      portraitImage: null,
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
      facingAngle: 0,
      movement: { mode: 'walk', type: 'default' },
      flags: { prone: false, flightActive: false },
    },
    {
      id: 'visible-foreign',
      name: 'Guard',
      type: 'knight',
      mapId: 'main',
      gridX: 3,
      gridY: 1,
      owned: false,
      characterId: null,
      portraitImage: null,
      pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
      facingAngle: 0.4,
      movement: { mode: 'walk', type: 'default' },
      flags: { prone: false, flightActive: false },
    },
  ];
  const state = {
    campaign: { id: 'campaign', ruleset: '2014' },
    scene: null,
    observerTokenId: 'canonical-scout',
    publicScene: {
      version: 1,
      assetKey: 'public-assets-1',
      assets: { location: { id: 'site', name: 'Wilderness' }, maps: [map], connections: [] },
      presentation: { mapId: 'main', focusTokenId: 'canonical-scout' },
      actors,
      updates: [],
    },
    gameplay: {
      version: 1,
      commands: ['move'],
      ownedTokens: [
        {
          tokenId: 'canonical-scout',
          mapId: 'main',
          availability: { move: { allowed: true, code: 'allowed' } },
          movement: { spentFeet: 0, remainingFeet: 30, allowanceFeet: 30 },
          economy: {},
          availableActions: [],
          canUndo: false,
        },
      ],
      turn: null,
    },
    sceneRevision: 2,
    revision: 1,
  };
  return { library, ownedId, gameManager, runtime, state };
}

test.each([
  ['ground', 'tiny', 0.3, true],
  ['ground', 'large', 1.9, false],
  ['flight', 'tiny', 0.3, true],
  ['flight', 'large', 1.9, false],
])('host %s validation uses a %s body through a %s-foot gap', async (kind, size, gap, allowed) => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Sized scout');
  try {
    library.edit(characterId, { speed: 60, fallTraits: { flySpeed: 60 } });
    const source = sceneState({ characterId, name: 'Sized scout' });
    const engine = new TerrainEngine(10, 5);
    for (const [minZ, maxZ] of [
      [0, 12.5 - gap / 2],
      [12.5 + gap / 2, 25],
    ])
      engine.addVolume({
        id: `body-gap-${minZ}`,
        bounds: { min: { x: 20, y: 0, z: minZ }, max: { x: 21, y: 25, z: maxZ } },
      });
    source.version = 2;
    source.grid = { cols: 10, rows: 5, tileWorldSize: 1 };
    source.terrain.heights = engine.save().heights;
    source.terrain.geometry = engine.geometry.save();
    source.movementRules = { version: 1, walking: 'physical' };
    const actor = source.creatures[0];
    const height = kind === 'flight' ? 1 : 0;
    actor.creatureSize = size;
    actor.gridX = 2;
    actor.gridY = 2;
    actor.pose = { kind, world: { x: 2.5, y: height, z: 2.5 } };
    source.creatures = [actor];
    const move = movePlayerActor(source, library, actor.id, {
      mapId: 'map-main',
      gridX: 6,
      gridY: 2,
      surface: { id: kind === 'flight' ? 'flight' : 'terrain', x: 32.5, y: height * 5, z: 12.5 },
    });
    if (allowed) {
      const result = await move;
      expect(result.receipt.placement.pose.world).toEqual({ x: 6.5, y: height, z: 2.5 });
    } else await expect(move).rejects.toMatchObject({ code: 'unreachable' });
  } finally {
    library.delete(characterId);
  }
});

test('visible weapon appearances update and clear without exposing a foreign sheet', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  const refresh = jest
    .spyOn(gameManager.token3DAdapter, 'refreshTokenWeapon')
    .mockResolvedValue(true);
  try {
    state.publicScene.actors[1].weaponVisual = 'axe';
    state.publicScene.actors[1].weaponDrawn = false;
    await runtime.update(state);
    const foreign = gameManager.placedTokens.find(({ id }) => id === 'visible-foreign');
    expect(foreign.publicWeaponVisual).toBe('axe');
    expect(foreign.characterSheetId).toBeFalsy();
    expect(foreign.publicWeaponDrawn).toBe(false);
    expect(refresh).toHaveBeenCalledWith(foreign, null, { settle: true });
    state.publicScene.actors[1].weaponDrawn = true;
    state.sceneRevision++;
    await runtime.update(state);
    expect(foreign.publicWeaponDrawn).toBe(true);
    delete state.publicScene.actors[1].weaponVisual;
    delete state.publicScene.actors[1].weaponDrawn;
    state.sceneRevision++;
    await runtime.update(state);
    expect(foreign.publicWeaponVisual).toBeNull();
    expect(foreign.publicWeaponDrawn).toBeUndefined();
    state.publicScene.actors[1].weaponVisual = 'assets/private.glb';
    state.sceneRevision++;
    await expect(runtime.update(state)).rejects.toThrow();
    expect(foreign.publicWeaponVisual).toBeNull();
  } finally {
    refresh.mockRestore();
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('real and connected-room actors swap and clear weapon slots without replacing their tokens', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  const visible = state.publicScene.actors[1];
  const connected = {
    id: 'connected-guard',
    name: 'Doorway guard',
    type: 'knight',
    allegiance: 'hostile',
    world: { x: 6.5, y: 0, z: 1.5 },
    facingAngle: 0,
    poseKind: 'ground',
    prone: false,
    sizeMultiplier: 1,
  };
  state.publicScene.glimpses = [
    { positions: '', colors: '', normals: '', constructionMaterials: '', actors: [connected] },
  ];
  const adapter = gameManager.token3DAdapter;
  jest.spyOn(adapter, 'refreshTokenWeapon').mockResolvedValue(true);
  jest
    .spyOn(adapter, 'isLaggedMovementCheckpoint')
    .mockImplementation(({ id }) => id === visible.id);
  const sword = { slot: 'back', appearance: 'longsword', active: true, drawn: true };
  const dagger = { slot: 'hip', appearance: 'dagger', active: false, drawn: false };
  try {
    visible.weaponLoadout = connected.weaponLoadout = [sword, dagger];
    await runtime.update(state);
    const realToken = gameManager.placedTokens.find(({ id }) => id === visible.id);
    const projectedToken = [...runtime.logicalActors.values()][0].token;
    for (const token of [realToken, projectedToken]) {
      expect(token.publicWeaponLoadout).toEqual([sword, dagger]);
      expect(token.characterSheetId).toBeFalsy();
    }
    for (const loadout of [
      [
        { ...sword, active: false, drawn: false },
        { ...dagger, active: true, drawn: true },
      ],
      [],
    ]) {
      visible.weaponLoadout = connected.weaponLoadout = loadout;
      state.sceneRevision++;
      await runtime.update(state);
      expect(realToken.publicWeaponLoadout).toEqual(loadout);
      expect(projectedToken.publicWeaponLoadout).toEqual(loadout);
    }
    for (const actor of [visible, connected]) {
      delete actor.weaponLoadout;
      actor.weaponVisual = 'axe';
      actor.weaponDrawn = false;
    }
    state.sceneRevision++;
    await runtime.update(state);
    for (const token of [realToken, projectedToken]) {
      expect(token).not.toHaveProperty('publicWeaponLoadout');
      expect(token.publicWeaponVisual).toBe('axe');
      expect(token.publicWeaponDrawn).toBe(false);
    }
    connected.weaponDrawn = true;
    state.sceneRevision++;
    await runtime.update(state);
    expect(projectedToken.publicWeaponDrawn).toBe(true);
  } finally {
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('visible creature sizes are applied without exposing a foreign character sheet', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  try {
    state.publicScene.actors[0].creatureSize = 'small';
    state.publicScene.actors[1].creatureSize = 'large';
    await runtime.update(state);
    const own = gameManager.placedTokens.find(({ id }) => id === 'canonical-scout');
    const foreign = gameManager.placedTokens.find(({ id }) => id === 'visible-foreign');
    expect(own.creatureSize).toBe('small');
    expect(foreign.creatureSize).toBe('large');
    expect(foreign.characterSheetId).toBeFalsy();
    state.publicScene.actors[0].creatureSize = 'large';
    state.sceneRevision++;
    await runtime.update(state);
    expect(own.creatureSize).toBe('large');
  } finally {
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('public size updates resize a visible foreign creature and restore its model without exposing its sheet', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  try {
    state.publicScene.actors[1].sizeMultiplier = 2;
    await runtime.update(state);
    const foreign = gameManager.placedTokens.find(({ id }) => id === 'visible-foreign');
    const mesh = foreign.__threeMesh;
    expect(mesh.scale.toArray()).toEqual([2, 2, 2]);
    expect(foreign.characterSheetId).toBeFalsy();
    delete state.publicScene.actors[1].sizeMultiplier;
    state.sceneRevision++;
    await runtime.update(state);
    gameManager.token3DAdapter.syncAll();
    expect(foreign.__threeMesh).toBe(mesh);
    expect(mesh.scale.toArray()).toEqual([1, 1, 1]);
  } finally {
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('authorized connected-room models update and disappear without becoming local actors', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  gameManager.threeSceneManager.setPlayerSightBounds = jest.fn();
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'local-wall',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 5, z: 1 } },
  });
  state.publicScene.assets.maps[0].terrain.geometry = geometry.save();
  const connected = {
    id: 'connected-guard',
    name: 'Doorway guard',
    type: 'knight',
    allegiance: 'hostile',
    world: { x: 6.5, y: 0, z: 1.5 },
    facingAngle: 0.3,
    poseKind: 'ground',
    prone: false,
    sizeMultiplier: 1,
  };
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [connected],
    },
  ];
  const adapter = gameManager.token3DAdapter;
  const addToken = adapter.onTokenAdded.bind(adapter);
  const hold = jest.spyOn(adapter, 'syncSurfaceGripVisual').mockReturnValue(true);
  jest.spyOn(adapter, 'onTokenAdded').mockImplementation(async (token, ...args) => {
    const mesh = await addToken(token, ...args);
    if (token.id === connected.id) adapter.updateTokenOrientation(token);
    return mesh;
  });
  try {
    await runtime.update(state);
    const root = gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalActors');
    const mesh = root.getObjectByName('Token3D:connected-guard');
    expect(mesh).toBeDefined();
    expect(mesh.userData.logicalTargetId).toBe('connected-guard');
    expect(mesh.position.x).toBeCloseTo(6.5);
    expect(gameManager.threeSceneManager.setPlayerSightBounds).toHaveBeenLastCalledWith({
      min: { x: 4.5, y: -2, z: -0.5 },
      max: { x: 8.5, y: 2, z: 3.5 },
    });
    expect(gameManager.placedTokens.some(({ id }) => id === connected.id)).toBe(false);
    connected.world.x = 7.5;
    connected.prone = true;
    state.sceneRevision++;
    await runtime.update(state);
    expect(root.getObjectByName('Token3D:connected-guard')).toBe(mesh);
    expect(mesh.position.x).toBeCloseTo(7.5);
    const projected = [...runtime.logicalActors.values()][0].token;
    expect(adapter._statusBadges.get(projected)?.conditions).toEqual(['prone']);
    connected.sizeMultiplier = 2;
    state.sceneRevision++;
    await runtime.update(state);
    expect(root.getObjectByName('Token3D:connected-guard').scale.toArray()).toEqual([2, 2, 2]);
    connected.sizeMultiplier = 0.5;
    state.sceneRevision++;
    await runtime.update(state);
    expect(root.getObjectByName('Token3D:connected-guard').scale.toArray()).toEqual([
      0.5, 0.5, 0.5,
    ]);
    connected.poseKind = 'grip';
    connected.hold = { clip: 'climbWall', time: 0.25 };
    state.sceneRevision++;
    await runtime.update(state);
    expect(hold).toHaveBeenCalledWith(
      expect.objectContaining({ id: connected.id, presentationOnly: true }),
      'climbWall',
      0.25
    );
    connected.poseKind = 'ground';
    delete connected.hold;
    state.sceneRevision++;
    await runtime.update(state);
    expect([...runtime.logicalActors.values()][0].token.surfaceHold).toBeUndefined();
    state.publicScene.glimpses = [];
    state.sceneRevision++;
    await runtime.update(state);
    expect(
      gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalActors')
    ).toBeUndefined();
    expect(runtime.logicalActors.size).toBe(0);
    expect(adapter._statusBadges.has(projected)).toBe(false);
    expect(gameManager.threeSceneManager.setPlayerSightBounds).toHaveBeenLastCalledWith(null);
  } finally {
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test.each(['success', 'failure'])(
  'a late connected-room model %s cannot reappear after its view is revoked',
  async (outcome) => {
    const { gameManager, runtime, state, library, ownedId } = fixture();
    state.publicScene.glimpses = [
      {
        positions: '',
        colors: '',
        normals: '',
        constructionMaterials: '',
        actors: [
          {
            id: 'late-guard',
            name: 'Late guard',
            type: 'knight',
            allegiance: 'hostile',
            world: { x: 6.5, y: 0, z: 1.5 },
            facingAngle: 0,
            poseKind: 'ground',
            prone: false,
            sizeMultiplier: 1,
          },
        ],
      },
    ];
    let release;
    let markStarted;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });
    const adapter = gameManager.token3DAdapter;
    const original = adapter.onTokenAdded.bind(adapter);
    jest.spyOn(adapter, 'onTokenAdded').mockImplementation(async (token, ...args) => {
      if (token.id === 'late-guard') {
        markStarted();
        await gate;
        if (outcome === 'failure') throw new Error('The old model access was revoked');
      }
      return original(token, ...args);
    });
    try {
      const old = runtime.update(state);
      await started;
      const next = JSON.parse(JSON.stringify(state));
      next.sceneRevision++;
      next.publicScene.glimpses = [];
      const current = runtime.update(next);
      expect(gameManager.threeSceneManager.scene.visible).toBe(false);
      release();
      expect((await old).applied).toBe(false);
      expect((await current).applied).toBe(true);
      expect(
        gameManager.threeSceneManager.scene.getObjectByName('Token3D:late-guard')
      ).toBeUndefined();
      expect(runtime.logicalActors.size).toBe(0);
    } finally {
      release();
      await runtime.destroy();
      library.delete(ownedId);
    }
  }
);

test('authorized scenery uses local assets and disappears when its connected-room view closes', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  const model = new three.Mesh(
    new three.BoxGeometry(0.5, 1, 0.5),
    new three.MeshStandardMaterial()
  );
  model.updateMatrixWorld(true);
  gameManager.modelAssetCache = {
    getModel: jest.fn(async () => model),
    whenModelReady: jest.fn(async () => {}),
  };
  const entry = {
    type: 'plant',
    modelKey: 'fixture-prop',
    biomeKey: null,
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6.5, 1, 1.5, 1],
    bounds: { min: { x: 6.25, y: 0.5, z: 1.25 }, max: { x: 6.75, y: 1.5, z: 1.75 } },
  };
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [],
      scenery: [entry],
    },
  ];
  try {
    await runtime.update(state);
    const root = gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery');
    const instance = root.getObjectByName('Placeables:fixture-prop');
    const matrix = new three.Matrix4();
    instance.getMatrixAt(0, matrix);
    expect(matrix.elements).toEqual(entry.matrix);
    expect(gameManager.modelAssetCache.getModel).toHaveBeenCalledWith('fixture-prop');
    expect(gameManager.modelAssetCache.whenModelReady).toHaveBeenCalledWith('fixture-prop');
    state.sceneRevision++;
    await runtime.update(state);
    expect(gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery')).toBe(
      root
    );
    state.publicScene.glimpses = [];
    state.sceneRevision++;
    await runtime.update(state);
    expect(
      gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery')
    ).toBeUndefined();
  } finally {
    await runtime.destroy();
    model.geometry.dispose();
    model.material.dispose();
    library.delete(ownedId);
  }
});

test('a different local scenery asset cannot exceed host-authorized visibility bounds', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  const model = new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshStandardMaterial());
  model.updateMatrixWorld(true);
  gameManager.modelAssetCache = { getModel: async () => model };
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [],
      scenery: [
        {
          type: 'plant',
          modelKey: 'fixture-prop',
          biomeKey: null,
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6.5, 1, 1.5, 1],
          bounds: { min: { x: 6.4, y: 0.9, z: 1.4 }, max: { x: 6.6, y: 1.1, z: 1.6 } },
        },
      ],
    },
  ];
  try {
    await expect(runtime.update(state)).rejects.toThrow(/host-authorized bounds/);
    expect(gameManager.threeSceneManager.scene.visible).toBe(false);
    expect(
      gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery')
    ).toBeUndefined();
  } finally {
    await runtime.destroy();
    model.geometry.dispose();
    model.material.dispose();
    library.delete(ownedId);
  }
});

test('partially visible connected scenery renders only authorized surfaces and is disposed when hidden', async () => {
  const previousCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  const { gameManager, runtime, state, library, ownedId } = fixture();
  const model = new three.Mesh(
    new three.BoxGeometry(2, 2, 2),
    new three.MeshStandardMaterial({ side: three.DoubleSide })
  );
  model.updateMatrixWorld(true);
  gameManager.modelAssetCache = { getModel: async () => model };
  const { mask } = await buildSceneryVisibilityMask({
    three,
    geometry: model.geometry,
    material: model.material,
    sight: new TerrainSightMask({ three, unrestricted: true }),
    clipPlanes: [{ normal: { x: 1, y: 0, z: 0 }, distance: 0 }],
    crypto: webcrypto,
  });
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [],
      scenery: [
        {
          type: 'rock',
          modelKey: 'fixture-prop',
          biomeKey: null,
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6.5, 1, 1.5, 1],
          bounds: { min: { x: 5.5, y: 0, z: 0.5 }, max: { x: 6.5, y: 2, z: 2.5 } },
          mask,
        },
      ],
    },
  ];
  const glimpse = state.publicScene.glimpses[0];
  try {
    await runtime.update(state);
    const root = gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery');
    const partial = root.getObjectByName('PartialLogicalScenery');
    const instance = root.getObjectByName('Placeables:fixture-prop');
    const hiddenMatrix = new three.Matrix4();
    instance.getMatrixAt(0, hiddenMatrix);
    expect(new three.Vector3().setFromMatrixScale(hiddenMatrix).toArray()).toEqual([0, 0, 0]);
    expect(partial).toBeDefined();
    expect(partial.geometry.boundingBox.min.x).toBeCloseTo(-1);
    expect(partial.geometry.boundingBox.max.x).toBeCloseTo(0);
    const dispose = jest.spyOn(partial.geometry, 'dispose');
    state.publicScene.glimpses = [];
    state.sceneRevision++;
    await runtime.update(state);
    expect(dispose).toHaveBeenCalled();
    expect(
      gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery')
    ).toBeUndefined();
    model.geometry.getAttribute('position').setX(0, 0.9);
    state.publicScene.glimpses = [glimpse];
    state.sceneRevision++;
    await expect(runtime.update(state)).rejects.toThrow(/model has changed/i);
    expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  } finally {
    await runtime.destroy();
    model.geometry.dispose();
    model.material.dispose();
    library.delete(ownedId);
    if (previousCrypto) Object.defineProperty(globalThis, 'crypto', previousCrypto);
  }
});

test('connected-room scenery reports unavailable asset access instead of rendering a placeholder', async () => {
  const { runtime, state, library, ownedId } = fixture();
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [],
      scenery: [
        {
          type: 'rock',
          modelKey: 'fixture-prop',
          biomeKey: null,
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6.5, 1, 1.5, 1],
          bounds: { min: { x: 6, y: 0.5, z: 1 }, max: { x: 7, y: 1.5, z: 2 } },
        },
      ],
    },
  ];
  try {
    await expect(runtime.update(state)).rejects.toThrow(/asset provider is unavailable/);
  } finally {
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test.each(['success', 'failure'])(
  'a late scenery download %s cannot appear after its connected-room view is revoked',
  async (outcome) => {
    const { gameManager, runtime, state, library, ownedId } = fixture();
    const model = new three.Mesh(
      new three.BoxGeometry(0.5, 1, 0.5),
      new three.MeshStandardMaterial()
    );
    model.updateMatrixWorld(true);
    let release;
    let markStarted;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });
    gameManager.modelAssetCache = {
      getModel: async () => {
        markStarted();
        await gate;
        if (outcome === 'failure') throw new Error('The old scenery access was revoked');
        return model;
      },
    };
    state.publicScene.glimpses = [
      {
        positions: '',
        colors: '',
        normals: '',
        constructionMaterials: '',
        actors: [],
        scenery: [
          {
            type: 'plant',
            modelKey: 'fixture-prop',
            biomeKey: null,
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6.5, 1, 1.5, 1],
            bounds: { min: { x: 6.25, y: 0.5, z: 1.25 }, max: { x: 6.75, y: 1.5, z: 1.75 } },
          },
        ],
      },
    ];
    try {
      const old = runtime.update(state);
      await started;
      const next = JSON.parse(JSON.stringify(state));
      next.sceneRevision++;
      next.publicScene.glimpses = [];
      const current = runtime.update(next);
      expect(gameManager.threeSceneManager.scene.visible).toBe(false);
      release();
      expect((await old).applied).toBe(false);
      expect((await current).applied).toBe(true);
      expect(
        gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalScenery')
      ).toBeUndefined();
    } finally {
      release();
      await runtime.destroy();
      model.geometry.dispose();
      model.material.dispose();
      library.delete(ownedId);
    }
  }
);

test('a visible moving DM sprite remains selectable without becoming player-authoritative', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  await runtime.update(state);
  const commands = new PlayerCommandAdapter({
    connection: { call: jest.fn() },
    getState: () => state,
  });
  const input = new PlayerInputController({ gameManager, commands });
  const manager = new InteractionManager(gameManager);
  try {
    const owned = gameManager.placedTokens.find(({ id }) => id === state.observerTokenId);
    const foreign = gameManager.placedTokens.find(({ id }) => id === 'visible-foreign');
    expect(gameManager.token3DAdapter.getSelectedToken()).toBe(owned);
    jest
      .spyOn(gameManager.token3DAdapter, 'isMovementInProgress')
      .mockImplementation((token) => token === foreign);
    const send = jest.spyOn(commands, 'send').mockResolvedValue({ applied: true });
    await manager._selectTokenEntry(foreign);
    expect(gameManager.token3DAdapter.getSelectedToken()).toBe(foreign);
    await input.requestMove(foreign, { gridX: 4, gridY: 1 });
    expect(send).toHaveBeenCalledWith('move', state.observerTokenId, {
      target: { mapId: 'main', gridX: 4, gridY: 1 },
      diceColor: PLAYER_DICE_DEFAULT_COLOR,
    });
  } finally {
    input.destroy();
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('player movement uses the assigned observer after selecting a DM sprite or hitting a wall face', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  await runtime.update(state);
  const send = jest.fn();
  const input = new PlayerInputController({
    gameManager,
    commands: {
      getState: () => state,
      send,
    },
  });
  try {
    const foreign = { id: 'visible-foreign' };
    input.requestMove(foreign, {
      gridX: 4,
      gridY: 1,
      wallSurface: { kind: 'wall', mapId: 'main' },
    });
    expect(send).toHaveBeenCalledWith('move', state.observerTokenId, {
      target: { mapId: 'main', gridX: 4, gridY: 1 },
      closest: true,
      diceColor: PLAYER_DICE_DEFAULT_COLOR,
    });
  } finally {
    input.destroy();
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('player movement preserves the selected supported surface', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  await runtime.update(state);
  const send = jest.fn();
  const input = new PlayerInputController({
    gameManager,
    commands: { getState: () => state, send },
  });
  try {
    input.requestMove(gameManager.placedTokens[0], {
      gridX: 4,
      gridY: 1,
      wallSurface: {
        kind: 'floor',
        mapId: 'main',
        surfaceId: 'stair-step',
        point: { x: 4.5, y: 1.5, z: 1.5 },
      },
    });
    expect(send).toHaveBeenCalledWith('move', state.observerTokenId, {
      target: {
        mapId: 'main',
        gridX: 4,
        gridY: 1,
        surface: { id: 'stair-step', x: 22.5, y: 7.5, z: 7.5 },
      },
      diceColor: PLAYER_DICE_DEFAULT_COLOR,
    });
  } finally {
    input.destroy();
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('player edge actions request a fall or a climb only when chosen', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  await runtime.update(state);
  const send = jest.fn();
  const input = new PlayerInputController({
    gameManager,
    commands: { getState: () => state, availability: () => ({ allowed: true }), send },
  });
  try {
    const token = gameManager.placedTokens.find(({ id }) => id === state.observerTokenId);
    state.gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id).walkingMetric =
      'physical';
    token.world.y = 6;
    const surface = {
      kind: 'floor',
      surfaceId: 'terrain',
      mapId: token.mapId,
      point: { x: 4.5, y: 0, z: 1.5 },
      normal: { x: 0, y: 1, z: 0 },
    };
    input.requestMove(token, { gridX: 4, gridY: 1, wallSurface: surface });
    expect(send.mock.lastCall[0]).toBe('move');
    expect(send.mock.lastCall[2]).not.toHaveProperty('fallFromEdge');
    input.requestEdgeFall(token, surface);
    expect(send).toHaveBeenLastCalledWith('move', token.id, {
      target: {
        mapId: 'main',
        gridX: 4,
        gridY: 1,
        surface: { id: 'terrain', x: 22.5, y: 0, z: 7.5 },
      },
      fallFromEdge: true,
      useSlowFall: false,
      diceColor: PLAYER_DICE_DEFAULT_COLOR,
    });
    input.requestSurfaceClimb(token, surface);
    expect(send).toHaveBeenLastCalledWith('surface.climb', token.id, {
      surface: {
        kind: 'floor',
        point: { x: 4.5, y: 0, z: 1.5 },
        normal: { x: 0, y: 1, z: 0 },
        surfaceId: 'terrain',
      },
    });
  } finally {
    input.destroy();
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('late authorized portraits update existing visuals without replaying placements or interrupting an in-flight route', async () => {
  const { gameManager, runtime, state, library, ownedId } = fixture();
  state.publicScene.actors.forEach((actor) => {
    actor.type = 'mannequin';
  });
  await runtime.update(state);
  try {
    const token = gameManager.placedTokens[0];
    const mesh = token.__threeMesh;
    token.gridX = 2;
    token.world.x = 2.5;
    mesh.position.x = 2.5;
    const artwork = JSON.parse(JSON.stringify(state));
    artwork.publicScene.actors[0].portraitImage = 'data:image/png;base64,cG9ydHJhaXQ=';
    expect(runtime.updateArtwork(artwork)).toEqual({ applied: true });
    expect(token.publicPortraitImage).toBe(artwork.publicScene.actors[0].portraitImage);
    expect(token.gridX).toBe(2);
    expect(token.world.x).toBe(2.5);
    expect(token.__threeMesh).toBe(mesh);
    expect(mesh.position.x).toBe(2.5);
    artwork.sceneRevision--;
    artwork.publicScene.actors[0].portraitImage = null;
    expect(runtime.updateArtwork(artwork)).toEqual({
      applied: false,
      reason: 'superseded-artwork',
    });
    expect(token.publicPortraitImage).not.toBeNull();
  } finally {
    await runtime.destroy();
    library.delete(ownedId);
  }
});

test('public hydration uses the real terrain engine and canonical visible models without creating foreign character records', async () => {
  const { library, ownedId, gameManager, runtime, state } = fixture();
  await runtime.update(state);
  expect(gameManager.terrainEngine.biomeKey).toBe('grassland');
  expect(gameManager.getTerrainHeight(2, 2)).toBe(1);
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual([
    'canonical-scout',
    'visible-foreign',
  ]);
  expect(gameManager.placedTokens.map(({ type }) => type)).toEqual(['female-archer', 'knight']);
  expect(gameManager.placedTokens.every((actor) => actor.__threeMesh)).toBe(true);
  expect(gameManager.placedTokens[0].characterSheetId).toBe(ownedId);
  expect(gameManager.placedTokens[1].characterSheetId).toBeUndefined();
  expect(gameManager.placedTokens[1].movementSettings).not.toHaveProperty('speed');
  expect(library.list().map(({ id }) => id)).toEqual([ownedId]);
  expect(gameManager.token3DAdapter.getSelectedToken()?.id).toBe('canonical-scout');
  expect(gameManager.sceneAutosave).toBeUndefined();
  await runtime.destroy();
});

test('native player projections retain the authorized map and sight fences and clear them with the viewpoint', async () => {
  const { gameManager, runtime, state } = fixture();
  const door = { min: { x: 10, y: 0, z: 10 }, max: { x: 11, y: 7, z: 15 } };
  state.publicScene.assets.doorPanels = [{ id: 'door', mapIds: ['main'], cells: [door] }];
  await runtime.update(state);
  expect(gameManager.playerVisibleMapIds).toEqual(new Set(['main']));
  expect(gameManager.playerSightObstacles).toContainEqual(door);
  expect(gameManager.threeSceneManager.scene.getObjectByName('MapDoors:door')).toBeTruthy();
  await runtime.clear();
  expect(gameManager.playerVisibleMapIds.size).toBe(0);
  expect(gameManager.playerSightObstacles).toEqual([]);
  await runtime.destroy();
  expect(gameManager).not.toHaveProperty('playerVisibleMapIds');
  expect(gameManager).not.toHaveProperty('playerSightObstacles');
});

test('native cavern terrain uses the shared rock palette without receiving the private generation recipe', async () => {
  const { gameManager, runtime, state } = fixture();
  const terrain = state.publicScene.assets.maps[0].terrain;
  terrain.biome = 'cavern';
  terrain.renderStyle = 'cavern';
  const rebuilder = new TerrainRebuilder({
    gameManager,
    builder: new TerrainMeshBuilder({ tileWorldSize: 1, elevationUnit: 0.3 }),
  });
  gameManager.notifyTerrainHeightsChanged = () => rebuilder.rebuild({ three });
  await runtime.update(state);
  const mesh = gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh');
  const expected = getCavernSurfaceColor(0, 0, 0, { materialColor: cavernRockColor('cavern') });
  expect(new three.Color().fromBufferAttribute(mesh.geometry.attributes.color, 0).getHex()).toBe(
    new three.Color(expected).getHex()
  );
  expect(terrain.cavern).toBeUndefined();
  await runtime.destroy();
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('routine public updates retain loaded actors, the player camera and selected target while removing revoked sightings', async () => {
  const { gameManager, runtime, state } = fixture();
  await runtime.update(state);
  const scout = gameManager.placedTokens[0];
  const guard = gameManager.placedTokens[1];
  const mesh = guard.__threeMesh;
  await gameManager.token3DAdapter.setSelectedToken(guard);
  const camera = { ...gameManager.threeSceneManager.snapshotView(), zoom: 1.8 };
  gameManager.threeSceneManager.restoreView(camera);
  state.publicScene.assets = null;
  state.sceneRevision++;
  state.publicScene.actors[0].pose.world.x = 2.5;
  state.publicScene.actors[0].gridX = 2;
  await runtime.update(state);
  expect(gameManager.placedTokens[0]).toBe(scout);
  expect(gameManager.placedTokens[1]).toBe(guard);
  expect(guard.__threeMesh).toBe(mesh);
  expect(gameManager.token3DAdapter.getSelectedToken()?.id).toBe(guard.id);
  expect(gameManager.threeSceneManager.snapshotView()).toEqual(camera);
  state.sceneRevision++;
  state.publicScene.actors = state.publicScene.actors.slice(0, 1);
  await runtime.update(state);
  expect(gameManager.placedTokens).toEqual([scout]);
  expect(gameManager.token3DAdapter.getTokenVisual(guard)).toBeNull();
  await runtime.destroy();
});

test('unrelated snapshots preserve a visible peer position that is still animating', async () => {
  const { gameManager, runtime, state } = fixture();
  await runtime.update(state);
  const scout = gameManager.placedTokens[0];
  const guard = gameManager.placedTokens[1];
  guard.gridX = 3;
  guard.world.x = 3.75;
  const moving = jest
    .spyOn(gameManager.token3DAdapter, 'isMovementInProgress')
    .mockImplementation((token) => token === guard);
  const reconcile = jest
    .spyOn(gameManager.token3DAdapter, 'reconcileApprovedMovement')
    .mockImplementation((token) => token === guard);
  const restore = jest.spyOn(gameManager.token3DAdapter, 'restoreStablePlacement');
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision++;
  next.publicScene.assets = null;
  Object.assign(next.publicScene.actors[0], {
    gridX: 2,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
  });
  Object.assign(next.publicScene.actors[1], {
    gridX: 4,
    pose: { kind: 'ground', world: { x: 4.5, y: 0, z: 1.5 } },
  });
  await runtime.update(next);
  expect(scout.world.x).toBe(2.5);
  expect(guard.world.x).toBe(3.75);
  expect(restore.mock.calls.some(([token]) => token === guard)).toBe(false);
  moving.mockRestore();
  reconcile.mockRestore();
  restore.mockRestore();
  await runtime.destroy();
});

test('a streamed continuation is retained while the peer is still animating', async () => {
  const { gameManager, runtime, state } = fixture();
  await runtime.update(state);
  const guard = gameManager.placedTokens[1];
  guard.world.x = 3.75;
  const moving = jest
    .spyOn(gameManager.token3DAdapter, 'isMovementInProgress')
    .mockImplementation((token) => token === guard);
  const continuation = jest
    .spyOn(gameManager.token3DAdapter, 'canContinueApprovedMovement')
    .mockImplementation((token) => token === guard);
  const restore = jest.spyOn(gameManager.token3DAdapter, 'restoreStablePlacement');
  const from = {
    mapId: guard.mapId,
    gridX: guard.gridX,
    gridY: guard.gridY,
    facingAngle: guard.facingAngle,
    pose: { kind: 'ground', world: { ...guard.world, x: 3.5 } },
  };
  const target = {
    ...from,
    gridX: 4,
    pose: { kind: 'ground', world: { x: 4.5, y: 0, z: 1.5 } },
  };
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision++;
  next.publicScene.assets = null;
  Object.assign(next.publicScene.actors[1], target);
  next.publicScene.updates = [
    {
      commandId: '00000000-0000-4000-8000-000000000301',
      tokenId: guard.id,
      kind: 'move',
      sceneRevision: next.sceneRevision,
      charactersRevision: next.revision,
      motion: { kind: 'walk', completed: true, from, route: [target] },
    },
  ];
  const result = await runtime.update(next);
  expect(result.sharedMovements).toHaveLength(1);
  expect(guard.world.x).toBe(3.75);
  expect(restore.mock.calls.some(([token]) => token === guard)).toBe(false);
  moving.mockRestore();
  continuation.mockRestore();
  restore.mockRestore();
  await runtime.destroy();
});

test('a host appearance change replaces the old visual without changing actor identity or player selection', async () => {
  const { gameManager, runtime, state } = fixture();
  await runtime.update(state);
  const token = gameManager.placedTokens[0];
  const oldVisual = token.__threeMesh;
  state.publicScene.assets = null;
  state.publicScene.actors[0].type = 'knight';
  state.sceneRevision++;
  await runtime.update(state);
  expect(gameManager.placedTokens[0]).toBe(token);
  expect(token.creature.type).toBe('knight');
  expect(token.__threeMesh).not.toBe(oldVisual);
  expect(oldVisual.parent).toBeNull();
  expect(gameManager.token3DAdapter.getSelectedToken()).toBe(token);
  await runtime.destroy();
});

test('a versioned no-observer snapshot clears the old map and actors without creating a world token for assigned sheets', async () => {
  const { gameManager, runtime, library, state } = fixture();
  const records = library.list();
  await runtime.update(state);
  state.sceneRevision++;
  state.observerTokenId = null;
  state.publicScene = {
    version: 1,
    assetKey: null,
    assets: null,
    presentation: { mapId: null, focusTokenId: null },
    actors: [],
    updates: [],
  };
  state.gameplay = { version: 1, commands: [], ownedTokens: [], turn: null };
  expect(await runtime.update(state)).toEqual({ applied: true });
  expect(gameManager.placedTokens).toEqual([]);
  expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  expect(gameManager.campaignWorld).toBeNull();
  expect(library.list()).toEqual(records);
  await runtime.destroy();
});

test('a newer snapshot supersedes unfinished hydration without restoring its revoked actors or old pose', async () => {
  const { gameManager, runtime, state } = fixture();
  const newer = JSON.parse(JSON.stringify(state));
  newer.sceneRevision++;
  newer.publicScene.actors = [newer.publicScene.actors[0]];
  newer.publicScene.actors[0].gridX = 2;
  newer.publicScene.actors[0].pose.world.x = 2.5;
  const first = runtime.update(state);
  const latest = runtime.update(newer);
  expect(await first).toEqual({ applied: false, reason: 'superseded-snapshot' });
  expect(await latest).toEqual({ applied: true });
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  expect(gameManager.placedTokens[0].world.x).toBe(2.5);
  expect(
    gameManager.threeSceneManager.scene.getObjectByName('Token3D:visible-foreign')
  ).toBeUndefined();
  await runtime.destroy();
});

test('player terrain colors and saved flora use the same production pipelines as the DM, without regenerating assets on actor updates', async () => {
  const { gameManager, runtime, state } = fixture();
  const model = new three.Mesh(
    new three.BoxGeometry(0.5, 5, 0.5),
    new three.MeshStandardMaterial({ color: 0x755130 })
  );
  model.geometry.translate(0, 2.5, 0);
  gameManager.modelAssetCache = { getModel: async () => model };
  const pool = new PlaceableMeshPool({ gameManager });
  gameManager.placeableMeshPool = pool;
  gameManager.ensureInstancing = () => pool;
  const rebuilder = new TerrainRebuilder({
    gameManager,
    builder: new TerrainMeshBuilder({ tileWorldSize: 1, elevationUnit: 0.3 }),
  });
  gameManager.notifyTerrainHeightsChanged = () => rebuilder.rebuild({ three });
  state.publicScene.assets.maps[0].terrain.placeables = [
    {
      type: 'plant',
      placeableId: 'tree-oak',
      modelKey: 'common-broadleaf-1',
      gridX: 4,
      gridY: 4,
      heightOffset: 0,
      renderProfile: 'model',
      persistedScale: { x: 1, y: 1, z: 1 },
    },
  ];
  await runtime.update(state);
  const terrainMesh = gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh');
  expect(terrainMesh).toBeTruthy();
  const colors = terrainMesh.geometry.attributes.color;
  const expected = new three.Color(getBiomeColorWithHydrology('grassland', 0));
  expect(new three.Color().fromBufferAttribute(colors, 0).getHex()).toBe(expected.getHex());
  const flora = gameManager.threeSceneManager.scene.children.find(
    (object) => object.isInstancedMesh && object.name.startsWith('Placeables:')
  );
  expect(flora?.count).toBe(1);
  const matrix = new three.Matrix4();
  flora.getMatrixAt(0, matrix);
  expect(new three.Vector3().setFromMatrixPosition(matrix).toArray()).toEqual([4.5, 0, 4.5]);
  state.publicScene.assets = null;
  state.sceneRevision++;
  await runtime.update(state);
  expect(gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh')).toBe(terrainMesh);
  expect(gameManager.threeSceneManager.scene.getObjectByName(flora.name)).toBe(flora);
  await runtime.destroy();
  pool.dispose();
  model.geometry.dispose();
  model.material.dispose();
  terrainMesh.geometry.dispose();
  terrainMesh.material.dispose();
});

test('a real map click sends a host movement intent without moving the sprite until the host accepts it', async () => {
  const { gameManager, runtime, state } = fixture();
  await runtime.update(state);
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  gameManager.getEventCanvas = () => canvas;
  gameManager.threeSceneManager.canvas = canvas;
  const camera = new three.OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 100);
  camera.up.set(0, 0, -1);
  camera.position.set(2.5, 10, 2.5);
  camera.lookAt(2.5, 0, 2.5);
  camera.updateMatrixWorld(true);
  gameManager.threeSceneManager.camera = camera;
  gameManager.pickingService = new PickingService({ gameManager });
  const manager = new InteractionManager(gameManager);
  gameManager.interactionManager = manager;
  const sent = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const accepted = JSON.parse(JSON.stringify(state));
  accepted.sceneRevision++;
  accepted.publicScene.assets = null;
  accepted.publicScene.actors[0].gridX = 2;
  accepted.publicScene.actors[0].pose.world.x = 2.5;
  const commandId = '00000000-0000-4000-8000-000000000011';
  const commands = new PlayerCommandAdapter({
    connection: {
      call: async (...args) => {
        sent.push(args);
        return gate;
      },
    },
    getState: () => state,
    createCommandId: () => commandId,
    onReceipt: ({ state: acknowledged }) => runtime.update(acknowledged),
  });
  const input = new PlayerInputController({ gameManager, commands });
  const before = { ...gameManager.placedTokens[0].world };
  const point = new three.Vector3(2.5, 0, 1.5).project(camera);
  manager.handleLeftClick({
    button: 0,
    clientX: (point.x + 1) * 400,
    clientY: (1 - point.y) * 300,
  });
  for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  expect(sent).toHaveLength(1);
  expect(sent[0][1][1].payload).toEqual({
    target: { mapId: 'main', gridX: 2, gridY: 1 },
    diceColor: PLAYER_DICE_DEFAULT_COLOR,
  });
  expect(gameManager.placedTokens[0].world).toEqual(before);
  release({
    version: 1,
    commandId,
    outcome: 'applied',
    applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
    receipt: {
      kind: 'move',
      tokenId: 'canonical-scout',
      costFeet: 5,
      budget: {
        movementSpentFeet: 5,
        movementRemainingFeet: 25,
        movementAllowanceFeet: 30,
      },
      route: [
        {
          mapId: 'main',
          gridX: 2,
          gridY: 1,
          facingAngle: 0,
          pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
        },
      ],
    },
    state: accepted,
  });
  for (let tick = 0; tick < 40; tick++) await Promise.resolve();
  expect(gameManager.placedTokens[0].world).toEqual({ x: 2.5, y: 0, z: 1.5 });
  input.destroy();
  await runtime.destroy();
});

test.each(['hearthfold-cottage-chair', 'hearthfold-cottage-bed'])(
  'flat %s clicks preserve distinct same-cell furniture through the player receipt and reload',
  async (modelKey) => {
    const { gameManager, runtime, state, library, ownedId } = fixture();
    const source = sceneState({ characterId: ownedId, name: 'Scout' });
    source.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
    source.terrain.placeables = [-0.3, 0.25].map((gridOffsetX) => ({
      type: 'structure',
      modelKey,
      placeableId: modelKey,
      gridX: 2,
      gridY: 1,
      gridOffsetX,
      gridOffsetY: -0.3,
      angleRadians: 0,
      heightOffset: 0,
      persistedScale: { x: 1, y: 1, z: 1 },
      renderProfile: 'model',
    }));
    const map = state.publicScene.assets.maps[0];
    map.id = 'map-main';
    map.terrain.heights = source.terrain.heights;
    state.observerTokenId = source.creatures[0].id;
    state.publicScene.presentation.mapId = map.id;
    state.publicScene.presentation.focusTokenId = state.observerTokenId;
    state.publicScene.actors = [
      { ...state.publicScene.actors[0], id: state.observerTokenId, mapId: map.id },
    ];
    state.gameplay.ownedTokens[0].tokenId = state.observerTokenId;
    state.gameplay.ownedTokens[0].mapId = map.id;
    const model = new three.Mesh(
      new three.BoxGeometry(0.2, 0.6, 0.2).translate(0, 0.3, 0),
      new three.MeshStandardMaterial()
    );
    model.geometry.computeBoundingBox();
    const pool = new PlaceableMeshPool({ gameManager });
    gameManager.placeableMeshPool = pool;
    const send = jest.fn();
    let input;
    try {
      await runtime.update(state);
      expect(gameManager.terrainEngine.geometry.hasVolumes).toBe(false);
      pool._three = three;
      const mesh = new three.InstancedMesh(model.geometry, model.material, 2);
      const metadata = new Map();
      for (const [index, placement] of source.terrain.placeables.entries()) {
        mesh.setMatrixAt(
          index,
          new three.Matrix4().compose(
            new three.Vector3(2.5 + placement.gridOffsetX, 0, 1.2),
            new three.Quaternion(),
            new three.Vector3(1, 1, 1)
          )
        );
        metadata.set(index, { source: placement });
      }
      gameManager.threeSceneManager.scene.add(mesh);
      pool._groups.set('visible-furniture', { instancedMesh: mesh, profile: 'model' });
      pool._metadata.set('visible-furniture', metadata);
      pool._revision++;
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 600;
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
      gameManager.getEventCanvas = () => canvas;
      gameManager.threeSceneManager.canvas = canvas;
      const camera = new three.OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 100);
      camera.up.set(0, 0, -1);
      camera.position.set(2.5, 10, 2.5);
      camera.lookAt(2.5, 0, 2.5);
      camera.updateMatrixWorld(true);
      gameManager.threeSceneManager.camera = camera;
      gameManager.pickingService = new PickingService({ gameManager });
      const manager = new InteractionManager(gameManager);
      input = new PlayerInputController({
        gameManager,
        commands: { getState: () => state, send },
      });
      source.terrain.coverBounds = pool.targetingCoverBounds();
      source.terrain.sceneryVisibility = {
        version: 2,
        sightOwners: [],
        models: [
          {
            modelKey,
            supportMinY: 0,
            bounds: {
              min: { ...model.geometry.boundingBox.min },
              max: { ...model.geometry.boundingBox.max },
            },
          },
        ],
      };
      const actor = gameManager.placedTokens[0];
      for (const floor of [
        { x: 2.2, y: 0, z: 1.2 },
        { x: 2.75, y: 0, z: 1.2 },
      ]) {
        const point = new three.Vector3(floor.x, 0.3, floor.z).project(camera);
        const destination = await resolvePointerTarget(manager, {
          clientX: (point.x + 1) * 400,
          clientY: (1 - point.y) * 300,
        });
        expect(destination.furnitureId).toBeTruthy();
        await input.requestMove(actor, destination);
        const payload = send.mock.calls.at(-1)[2];
        expect(payload.target.surface.x).toBeCloseTo(floor.x * 5);
        expect(payload.target.surface.z).toBeCloseTo(floor.z * 5);
        const result = await movePlayerActor(source, library, actor.id, payload.target, {
          ownerFreeRoam: true,
        });
        expect(result.receipt.route.at(-1).pose.world).toEqual(floor);
        expect(result.receipt.costFeet).toBeGreaterThan(0);
        expect(result.receipt.costFeet % 5).toBe(0);
        const restored = decodeScene(encodeScene(result.scene, { ruleset: '2014', library }), {
          ruleset: '2014',
          library,
        });
        expect(restored.creatures[0].pose.world).toEqual(floor);
        expect(actor.world).toEqual({ x: 1.5, y: 0, z: 1.5 });
      }
    } finally {
      input?.destroy();
      await runtime.destroy();
      pool.dispose();
      model.geometry.dispose();
      model.material.dispose();
      library.delete(ownedId);
    }
  }
);

test('visible foreign-floor models use their physical map transform and the host visibility set, not camera-derived disclosure', async () => {
  const { gameManager, runtime, state } = fixture();
  gameManager.characterServices.sessionRole = 'player';
  const main = state.publicScene.assets.maps[0];
  state.publicScene.assets.maps.push({
    ...main,
    id: 'upper',
    name: 'Upper floor',
    originFeet: { x: 25, y: 10, z: 0 },
    base: 'floor',
    terrain: {
      ...main.terrain,
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      geometry: { version: 1, volumes: [] },
    },
  });
  const guard = state.publicScene.actors[1];
  guard.mapId = 'upper';
  guard.gridX = 0;
  guard.pose.world.x = 0.5;
  await runtime.update(state);
  const token = gameManager.placedTokens.find(({ id }) => id === guard.id);
  expect(gameManager.token3DAdapter.getTokenVisual(token)?.visible).toBe(true);
  expect(gameManager.token3DAdapter.getTokenViewPosition(token)).toEqual({
    x: 5.5,
    y: 2,
    z: 1.5,
  });
  expect(gameManager.campaignWorld.findLocalSupport('upper', token.world).heightWorld).toBe(0);
  state.publicScene.assets = null;
  state.sceneRevision++;
  state.publicScene.actors = state.publicScene.actors.slice(0, 1);
  await runtime.update(state);
  expect(gameManager.token3DAdapter.getTokenVisual(token)).toBeNull();
  await runtime.destroy();
});

test('an older public response cannot rewind an acknowledged pose or reveal its revoked actor list', async () => {
  const { gameManager, runtime, state } = fixture();
  const old = JSON.parse(JSON.stringify(state));
  await runtime.update(state);
  state.publicScene.assets = null;
  state.sceneRevision += 2;
  state.publicScene.actors = state.publicScene.actors.slice(0, 1);
  state.publicScene.actors[0].pose.world.x = 2.5;
  state.publicScene.actors[0].gridX = 2;
  await runtime.update(state);
  const result = await runtime.update(old);
  expect(result).toEqual({ applied: false, reason: 'stale-snapshot' });
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  expect(gameManager.placedTokens[0].world.x).toBe(2.5);
  await runtime.destroy();
});
