import { readFileSync } from 'node:fs';
import path from 'node:path';
import { deserialize, serialize } from 'node:v8';
import PlayerCommandAdapter from '../../../src/ui/sessions/PlayerCommandAdapter.js';
import SessionConnection from '../../../src/campaigns/SessionConnection.js';
import { validatePlayerCommand } from '../../../src/campaigns/PlayerCommandProtocol.js';
import {
  validatePlayerState,
  validatePlayerCommandResult,
  scopePlayerReceipt,
} from '../../../src/campaigns/PlayerPublicProtocol.js';

const root = process.env.TAVERNTABLE_AUTHORITY_TREE || path.resolve(__dirname, '..', '..', '..');
const wire = JSON.parse(
  readFileSync(path.join(root, 'tests', 'fixtures', 'player-wire-v1.json'), 'utf8')
);

test('the published native-token command and result pass unchanged through the actual client adapter', async () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const result = JSON.parse(JSON.stringify(wire.completedMoveResult));
  expect(validatePlayerState(state)).toBe(state);
  expect(validatePlayerState(wire.actorlessGrantState)).toBe(wire.actorlessGrantState);
  expect(validatePlayerCommand(wire.completedMoveCommand)).toBe(wire.completedMoveCommand);
  expect(validatePlayerCommandResult(result, { cachedAssets: state.publicScene.assets })).toBe(
    result
  );
  let submitted;
  const received = [];
  const adapter = new PlayerCommandAdapter({
    getState: () => state,
    createCommandId: () => wire.completedMoveCommand.commandId,
    connection: {
      call: async (_operation, [, command]) => {
        submitted = command;
        validatePlayerCommand(command);
        return result;
      },
    },
    onReceipt: (receipt, context) => received.push({ receipt, context }),
  });
  await adapter.move(state.observerTokenId, wire.completedMoveCommand.payload.target);
  expect(submitted).toEqual(wire.completedMoveCommand);
  expect(received[0].receipt).toBe(result);
  expect(received[0].context.animate).toBe(true);
  expect(submitted).not.toHaveProperty('actorTokenId');
});

test('public actor size accepts finite positive scaling and rejects invalid dimensions', () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const actor = state.publicScene.actors[0];
  actor.sizeMultiplier = 0.5;
  expect(validatePlayerState(state)).toBe(state);
  for (const multiplier of [0, -1, Infinity, '2']) {
    actor.sizeMultiplier = multiplier;
    expect(() => validatePlayerState(state)).toThrow();
  }
});

test.each(['visible', 'adjoining'])('%s actors accept only public weapon slots', (kind) => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const connected = {
    id: 'visible-guard',
    name: 'Guard',
    type: 'mannequin',
    allegiance: 'hostile',
    world: { x: 7, y: 0, z: 1 },
  };
  state.publicScene.glimpses = [
    { positions: '', colors: '', normals: '', constructionMaterials: '', actors: [connected] },
  ];
  const actor = kind === 'visible' ? state.publicScene.actors[0] : connected;
  const sword = { slot: 'back', appearance: 'longsword', active: true, drawn: true };
  const dagger = { slot: 'hip', appearance: 'dagger', active: false, drawn: false };
  for (const rows of [[], [sword, dagger], [{ ...sword, active: false, drawn: false }, dagger]]) {
    actor.weaponLoadout = rows;
    expect(validatePlayerState(state)).toBe(state);
  }
  for (const rows of [
    undefined,
    null,
    sword,
    [sword, dagger, dagger],
    [sword, { ...sword, active: false, drawn: false }],
    [sword, { ...dagger, active: true }],
    [{ ...dagger, drawn: true }],
    [{ ...sword, slot: 'hand' }],
    [{ ...sword, slot: 'hip' }],
    [{ ...sword, appearance: 'unknown-weapon' }],
    [{ ...sword, appearance: 'constructor' }],
    [{ ...sword, appearance: 'assets/private.glb' }],
    [{ ...sword, itemId: 'private-item' }],
    [{ ...sword, modelPath: 'assets/private.glb' }],
    [{ ...sword, active: 'true' }],
    [{ ...sword, drawn: 1 }],
    [{ slot: 'hip', appearance: 'dagger', active: true }],
  ]) {
    actor.weaponLoadout = rows;
    expect(() => validatePlayerState(state)).toThrow();
  }
  actor.weaponLoadout = [sword];
  actor.weaponVisual = 'sword';
  actor.weaponDrawn = 'true';
  expect(() => validatePlayerState(state)).toThrow();
  actor.weaponDrawn = true;
  actor.weaponVisual = 'assets/private.glb';
  expect(() => validatePlayerState(state)).toThrow();
  delete actor.weaponVisual;
  expect(() => validatePlayerState(state)).toThrow();
});

test('public combat stance intent accepts only reviewed presentation families', () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const actor = state.publicScene.actors[0];
  for (const profile of [null, 'melee', 'heavy', 'unarmed', 'magic', 'ranged', 'shield']) {
    actor.combatStance = profile;
    expect(validatePlayerState(state)).toBe(state);
  }
  for (const profile of ['wizard', '', 1, { classId: 'fighter' }]) {
    actor.combatStance = profile;
    expect(() => validatePlayerState(state)).toThrow();
  }
});

test('a defensive response does not disclose an attacker outside the authorized public scene', () => {
  globalThis.structuredClone ??= (value) => deserialize(serialize(value));
  const receipt = {
    kind: 'action.use',
    tokenId: 'defender',
    attackResponse: {
      tokenId: 'hidden-attacker',
      visual: {
        actionId: 'combat-blade-cycle-a',
        animationKey: 'combatBladeCycleStep',
        resolution: { targetId: 'defender', result: 'miss' },
      },
    },
  };
  const state = { maps: [], publicScene: { actors: [{ id: 'defender' }] } };
  expect(scopePlayerReceipt(receipt, state)).not.toHaveProperty('attackResponse');
  expect(receipt.attackResponse.tokenId).toBe('hidden-attacker');
});

test.each(['doorwayTurn', 'doorwayYaw'])(
  'a doorway receipt carries only a bounded %s at the owned observer’s authorized landing',
  (field) => {
    globalThis.structuredClone ??= (value) => deserialize(serialize(value));
    const result = JSON.parse(JSON.stringify(wire.completedMoveResult));
    const state = result.state;
    const observer = state.publicScene.actors.find(({ id }) => id === state.observerTokenId);
    const placement = result.receipt.placement;
    state.maps = [{ id: placement.mapId, name: 'Room' }];
    const receipt = {
      kind: 'traverse',
      tokenId: observer.id,
      placement,
      [field]: Math.PI / 2,
      route: [placement],
      motion: {
        kind: 'traverse',
        completed: true,
        from: { ...result.receipt.motion.from, mapId: 'no-longer-visible' },
        route: [placement],
      },
    };
    result.receipt = scopePlayerReceipt(receipt, state);
    expect(result.receipt).toEqual({
      kind: 'traverse',
      tokenId: observer.id,
      [field]: Math.PI / 2,
    });
    expect(
      validatePlayerCommandResult(result, { cachedAssets: wire.observerState.publicScene.assets })
    ).toBe(result);
    for (const turn of [Infinity, Math.PI + 0.01, '0', null]) {
      expect(() =>
        validatePlayerCommandResult({ ...result, receipt: { ...result.receipt, [field]: turn } })
      ).toThrow(/doorway/i);
    }
    expect(() =>
      validatePlayerCommandResult({ ...result, receipt: { ...result.receipt, kind: 'move' } })
    ).toThrow(/doorway/i);
    expect(() =>
      validatePlayerCommandResult({
        ...result,
        receipt: { ...result.receipt, doorwayTurn: 0, doorwayYaw: 0 },
      })
    ).toThrow(/doorway/i);
    expect(
      scopePlayerReceipt({ ...receipt, placement: { ...placement, mapId: 'private' } }, state)
    ).not.toHaveProperty(field);
  }
);

test('authorized capstan controls accept bounded public coordinates and reject private or oversized metadata', () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const mapId = state.publicScene.presentation.mapId;
  state.doors = [
    {
      id: 'gate',
      name: 'Gate capstan',
      open: true,
      locked: false,
      control: {
        kind: 'portcullis',
        mapId,
        bounds: { min: { x: 5, y: 0, z: 5 }, max: { x: 13, y: 6, z: 11 } },
      },
    },
  ];
  expect(validatePlayerState(state)).toBe(state);
  state.doors[0].control.structureId = 'private-building';
  expect(() => validatePlayerState(state)).toThrow(/door controls/i);
  delete state.doors[0].control.structureId;
  state.doors[0].control.bounds.max.x = 1000;
  expect(() => validatePlayerState(state)).toThrow(/door controls/i);
});

test('adjoining-room previews reject private map metadata and malformed geometry', () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const encoded = (values) => Buffer.from(new Float32Array(values).buffer).toString('base64');
  state.publicScene.glimpses = [
    {
      positions: encoded([0, 0, 0, 1, 0, 0, 0, 0, 1]),
      colors: encoded([1, 1, 1, 1, 1, 1, 1, 1, 1]),
      normals: encoded([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      constructionMaterials: encoded([0, 0, 0]),
      actors: [],
    },
  ];
  expect(validatePlayerState(state)).toBe(state);
  state.publicScene.glimpses[0].mapId = 'private-room';
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room/i);
  delete state.publicScene.glimpses[0].mapId;
  state.publicScene.glimpses[0].positions = encoded([Number.NaN, 0, 0]);
  expect(() => validatePlayerState(state)).toThrow(/terrain buffer/i);
});

test('connected-room model metadata must be complete and finite', () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const actor = {
    id: 'visible-guard',
    name: 'Guard',
    type: 'mannequin',
    allegiance: 'hostile',
    world: { x: 7, y: 0, z: 1 },
    facingAngle: 0,
    poseKind: 'ground',
    prone: false,
    sizeMultiplier: 1,
    combatStance: 'melee',
  };
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [actor],
    },
  ];
  expect(() => validatePlayerState(state)).not.toThrow();
  actor.combatStance = 'private-class';
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room actor/i);
  actor.combatStance = 'melee';
  delete actor.poseKind;
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room actor/i);
  actor.poseKind = 'ground';
  actor.facingAngle = Number.NaN;
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room actor/i);
  actor.facingAngle = 0;
  actor.poseKind = 'grip';
  actor.hold = { clip: 'climbWall', time: 0.25 };
  expect(() => validatePlayerState(state)).not.toThrow();
  actor.hold.clip = 'unsupported';
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room actor/i);
});

test('connected-room scenery rejects private geometry, unsafe paths and invalid bounds', () => {
  const state = JSON.parse(JSON.stringify(wire.observerState));
  const item = {
    type: 'plant',
    modelKey: 'source-dungeon-torch',
    biomeKey: 'dungeon',
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 6, 1, 1, 1],
    bounds: { min: { x: 5.5, y: 0.5, z: 0.5 }, max: { x: 6.5, y: 1.5, z: 1.5 } },
  };
  state.publicScene.glimpses = [
    {
      positions: '',
      colors: '',
      normals: '',
      constructionMaterials: '',
      actors: [],
      scenery: [item],
    },
  ];
  expect(() => validatePlayerState(state)).not.toThrow();
  const encoded = (values) => Buffer.from(new Float32Array(values).buffer).toString('base64');
  item.mask = {
    geometryKey: 'a'.repeat(64),
    triangles: encoded([0]),
    materials: encoded([0]),
    barycentric: encoded([1, 0, 0, 1, 0, 0]),
  };
  expect(() => validatePlayerState(state)).not.toThrow();
  item.mask.positions = encoded([0, 0, 0]);
  expect(() => validatePlayerState(state)).toThrow(/scenery mask/i);
  delete item.mask.positions;
  item.mask.barycentric = encoded([1, 1, 0, 1, 0, 0]);
  expect(() => validatePlayerState(state)).toThrow(/scenery mask/i);
  delete item.mask;
  item.vertices = [0, 0, 0];
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room scenery/i);
  delete item.vertices;
  item.modelKey = '../../private';
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room scenery/i);
  item.modelKey = 'source-dungeon-torch';
  item.bounds.max.x = -100;
  expect(() => validatePlayerState(state)).toThrow(/adjoining-room scenery/i);
});

test.each(Object.entries(wire.denials))(
  'published %s denial is preserved without private state or invented aliases',
  async (_name, { status, body }) => {
    const connection = new SessionConnection({
      identity: { role: 'player', csrf: 'synthetic-test-token' },
      fetch: async () => ({ ok: false, status, json: async () => body }),
    });
    try {
      await connection.call('playerState', [{ presentationVersion: 1 }]);
      throw new Error('Expected the published HTTP denial');
    } catch (error) {
      expect(error.status).toBe(status);
      expect(error.message).toBe(body.error);
      expect(error.code).toBe(body.code);
      expect(error.current).toEqual(body.current);
      expect(error).not.toHaveProperty('state');
      expect(error).not.toHaveProperty('scene');
    } finally {
      connection.close();
    }
  }
);
