import { readFileSync } from 'node:fs';
import path from 'node:path';
import PlayerCommandAdapter from '../../../src/ui/sessions/PlayerCommandAdapter.js';
import SessionConnection from '../../../src/campaigns/SessionConnection.js';
import { validatePlayerCommand } from '../../../src/campaigns/PlayerCommandProtocol.js';
import {
  validatePlayerState,
  validatePlayerCommandResult,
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
