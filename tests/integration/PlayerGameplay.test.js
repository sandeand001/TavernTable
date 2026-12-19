/** @jest-environment node */
import { createTestWorkspace } from '../helpers/campaignWorkspace.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { webcrypto, randomUUID } from 'node:crypto';
import { promisify, TextDecoder } from 'node:util';

import CombatSession from '../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../src/entities/creatures/TokenMovement.js';
import { testIndexedDB } from '../helpers/indexedDB.js';
import { fetchBundledResource } from '../helpers/bundledResources.js';
import { sceneState } from '../helpers/sceneState.js';
import { createCellarLadderScene } from '../helpers/cellarLadderScene.js';
import { TerrainGeometry } from '../../src/terrain/TerrainGeometry.js';
import { TerrainEngine } from '../../src/terrain/TerrainEngine.js';
import { createDungeonLayout } from '../../src/terrain/generation/DungeonLayouts.js';
import CampaignWorld from '../../src/campaigns/CampaignWorld.js';
import {
  addBlankLocationMap,
  ensureCampaignLocations,
} from '../../src/campaigns/CampaignLocations.js';
import { prepareDungeonInteriorScene } from '../../src/campaigns/InteriorDungeonAssembly.js';
import { prepareDungeonInteriorEdit } from '../../src/campaigns/InteriorDungeonEditing.js';
import { createShapedInteriorAreaWalls } from '../../src/campaigns/InteriorDungeonWalls.js';
import { interiorStairLayout } from '../../src/campaigns/InteriorStairGeometry.js';
import {
  buildingJoinConnections,
  reconcileBuildingScene,
} from '../../src/campaigns/BuildingAssembly.js';
import {
  decodePlayerTerrainBuffer,
  scopePlayerReceipt,
  validatePlayerState,
  validatePlayerCommandResult,
} from '../../src/campaigns/PlayerPublicProtocol.js';
import { facingAngleFromDirection } from '../../src/entities/creatures/TokenMovement.js';
import { validateAuthoritativeRoll } from '../../src/systems/dice/AuthoritativeDiceReplay.js';
import { createStructure, structureVolumes } from '../../src/terrain/ConstructionBlueprints.js';
import { createHearthfoldCityWall } from '../../src/terrain/HearthfoldCityWalls.js';
import { getManualAction, UNARMED_STRIKE_ACTIONS } from '../../src/config/HumanoidActionCatalog.js';

const root = path.resolve(__dirname, '..', '..');
globalThis.TextDecoder ??= TextDecoder;
let dataDirectory;
let child;
let host;

function request(url, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request(
      url,
      { method: body === null ? 'GET' : 'POST', headers, agent: false },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          })
        );
      }
    );
    outgoing.on('error', reject);
    outgoing.end(body === null ? undefined : JSON.stringify(body));
  });
}

function participant(url, cookie, csrf) {
  return {
    url,
    cookie,
    csrf,
    request: (operation, args = []) =>
      request(
        url + '/api/campaigns',
        { operation, args },
        {
          'Content-Type': 'application/json',
          Cookie: cookie,
          'X-TavernTable-Host': csrf,
        }
      ),
  };
}

async function campaignEvents(client) {
  let response;
  let buffer = '';
  const pending = [];
  const outgoing = http.get(client.url + '/api/events', { headers: { Cookie: client.cookie } });
  await new Promise((resolve, reject) => {
    outgoing.once('error', reject);
    outgoing.once('response', (received) => {
      response = received;
      expect(received.statusCode).toBe(200);
      received.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (buffer.includes('\n\n')) {
          const boundary = buffer.indexOf('\n\n');
          const packet = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (packet.startsWith(':')) resolve();
          const data = packet.split('\n').find((line) => line.startsWith('data: '));
          if (!data) continue;
          const event = JSON.parse(data.slice(6));
          for (const waiter of [...pending])
            if (waiter.kind === event.kind) {
              pending.splice(pending.indexOf(waiter), 1);
              clearTimeout(waiter.timer);
              waiter.resolve(event);
            }
        }
      });
      received.on('error', reject);
    });
  });
  return {
    next: (kind) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`No authorized ${kind} event received`)),
          5000
        );
        pending.push({ kind, timer, resolve, reject });
      }),
    close: () => {
      for (const waiter of pending) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('Fixture event stream closed'));
      }
      response.destroy();
      outgoing.destroy();
    },
  };
}

async function startFixtureHost() {
  child = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', dataDirectory],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  const url = await new Promise((resolve, reject) => {
    let stdout = '';
    const timeout = setTimeout(() => reject(new Error(`Fixture host timed out: ${stderr}`)), 15000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Fixture host exited ${code}: ${stderr}`));
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const ready = stdout.split('\n').find((line) => line.startsWith('TavernTable host ready '));
      if (ready) {
        clearTimeout(timeout);
        resolve(JSON.parse(ready.slice('TavernTable host ready '.length)).url);
      }
    });
  });
  const key = (await fs.readFile(path.join(dataDirectory, 'host-access-key'), 'utf8')).trim();
  const login = await request(
    url + '/api/session/host',
    { key },
    { 'Content-Type': 'application/json' }
  );
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const identity = await request(url + '/api/host', null, { Cookie: cookie });
  host = { url, ...participant(url, cookie, identity.body.token) };
}

async function stopFixtureHost() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    await exited;
  }
}

beforeEach(async () => {
  dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-player-authority-'));
  await startFixtureHost();
});

afterEach(async () => {
  await stopFixtureHost();
  await fs.rm(dataDirectory, { recursive: true, force: true });
});

async function table(
  ruleset = '2024',
  {
    geometry,
    conditions = [],
    gridSize = 5,
    npcPosition = { gridX: 4, gridY: 4 },
    npcUpdates = {},
    npcSpells = [],
    characterUpdates = {},
    spells = [],
    equipment = [],
    weaponDrawn = false,
    activeTurn = true,
    placed = true,
    flightHeightFeet = null,
    heroPosition = { gridX: 1, gridY: 1 },
    sceneTransform,
  } = {}
) {
  const baseURL = host.url + '/';
  const workspace = await createTestWorkspace({
    fetch: (input) => fetchBundledResource(input, { baseURL }),
    indexedDB: testIndexedDB(),
    crypto: webcrypto,
    baseURL,
  });
  let records;
  let scene;
  let characterId;
  let npcCharacterId;
  try {
    const campaign = await workspace.create({ name: 'Authority fixture', ruleset });
    const opened = await workspace.open(campaign.id);
    characterId = await opened.library.create('Owned hero');
    if (Object.keys(characterUpdates).length)
      await opened.library.edit(characterId, characterUpdates);
    if (conditions.length) await opened.library.edit(characterId, { conditions });
    for (const entryId of spells) {
      const spellId = await opened.library.add(characterId, entryId);
      await opened.library.prepare(characterId, spellId, true);
    }
    for (const entryId of equipment)
      await opened.library.add(characterId, entryId, { equip: true });
    const privateId = await opened.library.create('Private NPC');
    npcCharacterId = privateId;
    await opened.library.edit(privateId, { notes: 'DM SECRET NOTES', ...npcUpdates });
    for (const entryId of npcSpells) {
      const spellId = await opened.library.add(privateId, entryId);
      await opened.library.prepare(privateId, spellId, true);
    }
    scene = sceneState({ ruleset, characterId, name: 'Owned hero' });
    scene.creatures[0].gridX = heroPosition.gridX;
    scene.creatures[0].gridY = heroPosition.gridY;
    scene.creatures[0].pose.world.x = heroPosition.gridX + 0.5;
    scene.creatures[0].pose.world.z = heroPosition.gridY + 0.5;
    scene.grid.cols = scene.grid.rows = gridSize;
    scene.terrain.heights = Array.from({ length: gridSize }, () => Array(gridSize).fill(0));
    if (flightHeightFeet !== null)
      scene.creatures[0].pose = {
        kind: 'flight',
        world: { x: 1.5, y: flightHeightFeet / 5, z: 1.5 },
      };
    if (geometry) {
      scene.version = 2;
      scene.terrain.geometry = geometry;
    }
    scene.creatures.push({
      ...scene.creatures[0],
      id: 'token-2',
      instanceNumber: 2,
      characterId: privateId,
      name: 'Private NPC',
      gridX: npcPosition.gridX,
      gridY: npcPosition.gridY,
      pose: {
        kind: 'ground',
        world: { x: npcPosition.gridX + 0.5, y: 0, z: npcPosition.gridY + 0.5 },
      },
    });
    scene.tokenCounters = { nextId: 2, types: [['mannequin', 2]] };
    const actor = {
      id: 'token-1',
      world: { ...scene.creatures[0].pose.world },
      movementSettings: { mode: 'walk', type: 'default' },
      flightActive: scene.creatures[0].pose.kind === 'flight',
    };
    linkTokenCharacter(actor, opened.library, characterId);
    const combat = new CombatSession({
      library: opened.library,
      hasToken: (token) => token === actor,
    });
    if (weaponDrawn) combat.setWeaponDrawn(actor, true);
    if (activeTurn) await combat.startTurn(actor);
    if (activeTurn || weaponDrawn) scene.combat = combat.snapshot();
    if (!placed)
      scene.creatures = scene.creatures.filter((entry) => entry.characterId !== characterId);
    if (sceneTransform) scene = sceneTransform(scene, opened.library);
    records = opened.library.engine.storage.snapshot();
  } finally {
    workspace.close();
  }
  const created = await host.request('create', [{ name: 'Authority fixture', ruleset }]);
  const campaignId = created.body.result.id;
  const seeded = await host.request('commitCharacters', [
    campaignId,
    { ruleset, revision: 0, records, scene: { revision: 0, value: JSON.stringify(scene) } },
  ]);
  expect(seeded.status).toBe(200);
  return {
    campaignId,
    characterId,
    npcCharacterId,
    ...(await assignedParticipant(campaignId, characterId)),
  };
}

async function assignedParticipant(campaignId, characterId) {
  const invitation = await host.request('createInvite', [campaignId, { name: 'Mover' }]);
  const { invite, id: playerId } = invitation.body.result;
  expect(
    (await host.request('assignCharacter', [campaignId, playerId, characterId, true])).status
  ).toBe(200);
  const joined = await request(
    host.url + '/api/session/join',
    { invite },
    { 'Content-Type': 'application/json' }
  );
  expect(joined.status).toBe(200);
  const cookie = joined.headers['set-cookie'][0].split(';')[0];
  const session = await request(host.url + '/api/session', null, { Cookie: cookie });
  return {
    playerId,
    invite,
    player: participant(host.url, cookie, session.body.csrf),
  };
}

test('a spell save is reserved for its assigned defender and releases the pending turn once', async () => {
  const { campaignId, player, npcCharacterId } = await table('2024', {
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fireball'],
    gridSize: 8,
    npcPosition: { gridX: 6, gridY: 6 },
  });
  const { player: defender } = await assignedParticipant(campaignId, npcCharacterId);
  const read = async (client, tokenId) => {
    const response = await client.request('playerState', [
      { observerTokenId: tokenId, presentationVersion: 1 },
    ]);
    expect(response.status).toBe(200);
    return response.body.result;
  };
  const command = (state, tokenId, kind, payload) => ({
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: tokenId,
    tokenId,
    kind,
    payload,
  });
  const caster = await read(player, 'token-1');
  const fireball = caster.gameplay.ownedTokens[0].availableActions.find(
    ({ label }) => label === 'Fireball'
  );
  const cast = await player.request('playerCommand', [
    campaignId,
    command(caster, 'token-1', 'action.use', {
      actionId: fireball.id,
      choice: { slotLevel: 3 },
      targeting: { origin: { x: 32.5, y: 0, z: 32.5 } },
    }),
  ]);
  expect(cast.status).toBe(200);
  const waiting = cast.body.result.state;
  const sequence = cast.body.result.receipt.sequence;
  expect(cast.body.result.receipt).toMatchObject({ visualDeferred: true, spellSavesPending: true });
  expect(waiting.gameplay.spellSaveRequests).toEqual([]);
  expect(waiting.gameplay.ownedTokens[0].availability['turn.end']).toMatchObject({
    allowed: false,
    code: 'spell-saves-pending',
  });
  const attemptedEnd = await player.request('playerCommand', [
    campaignId,
    command(waiting, 'token-1', 'turn.end', {}),
  ]);
  expect(attemptedEnd.status).not.toBe(200);
  const view = await read(defender, 'token-2');
  expect(() => validatePlayerState(view)).not.toThrow();
  expect(view.gameplay.spellSaveRequests).toEqual([
    expect.objectContaining({ sequence, tokenId: 'token-2', ability: 'dexterity' }),
  ]);
  const payload = { sequence, mode: 'normal' };
  const forbidden = await player.request('playerCommand', [
    campaignId,
    command(waiting, 'token-2', 'spell.save', payload),
  ]);
  expect(forbidden.status).not.toBe(200);
  const accepted = await settleFallCommand(
    defender,
    campaignId,
    command(view, 'token-2', 'spell.save', payload)
  );
  expect(accepted.body.error).toBeUndefined();
  expect(accepted.status).toBe(200);
  expect(() =>
    validatePlayerCommandResult(accepted.body.result, { cachedAssets: view.publicScene.assets })
  ).not.toThrow();
  const done = await read(player, 'token-1');
  expect(done.gameplay.spellSavesPending).toBeUndefined();
  expect(done.gameplay.ownedTokens[0].availability['turn.end'].allowed).toBe(true);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(
    saved.combat.histories.find(({ characterId }) => characterId === npcCharacterId).entries
  ).toEqual([expect.objectContaining({ type: 'roll', spellSaveFor: sequence })]);
  const duplicate = await defender.request('playerCommand', [
    campaignId,
    accepted.submittedCommand,
  ]);
  expect(duplicate.body.result.outcome).toBe('duplicate');
  const current = await read(defender, 'token-2');
  expect(
    (
      await defender.request('playerCommand', [
        campaignId,
        command(current, 'token-2', 'spell.save', payload),
      ])
    ).status
  ).toBe(409);
}, 30000);

test.each(['2014', '2024'])(
  '%s defensive Shield finalizes the original attack once through separate assigned player sessions',
  async (ruleset) => {
    const { campaignId, player, npcCharacterId, characterId } = await table(ruleset, {
      activeTurn: false,
      npcPosition: { gridX: 2, gridY: 1 },
      npcUpdates: { classId: 'wizard', level: 1 },
      npcSpells: ['spell:shield'],
      characterUpdates: { abilities: { strength: 30 } },
      equipment: ['item:longsword'],
      weaponDrawn: true,
    });
    const defenderProfile = await assignedParticipant(campaignId, npcCharacterId);
    const defender = defenderProfile.player;
    let state = (
      await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
    ).body.result;
    const character = JSON.parse(
      state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    );
    const sword = character.equipment.find((item) => item.entryId === 'item:longsword');
    let pending;
    for (let attempt = 0; attempt < 5; attempt++) {
      const accepted = await settleFallCommand(player, campaignId, {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: `attack:${sword.id}`,
          targeting: { mode: 'melee', targets: [{ tokenId: 'token-2', count: 1 }] },
        },
      });
      expect(accepted.status).toBe(200);
      state = accepted.body.result.state;
      if (accepted.body.result.receipt.visual.resolution.result === 'pending') {
        pending = accepted.body.result;
        break;
      }
    }
    expect(pending).toBeDefined();
    expect(state.gameplay.defenceRequests).toEqual([]);
    expect(
      state.publicScene.updates.some(
        (entry) => entry.kind === 'emote' && entry.commandId === pending.commandId
      )
    ).toBe(false);
    expect(
      (
        await host.request('assignCharacter', [
          campaignId,
          defenderProfile.playerId,
          characterId,
          true,
        ])
      ).status
    ).toBe(200);
    const otherView = (
      await defender.request('playerState', [
        { observerTokenId: 'token-1', presentationVersion: 1 },
      ])
    ).body.result;
    expect(() => validatePlayerState(otherView)).not.toThrow();
    expect(otherView.gameplay.defenceRequests).toEqual([
      expect.objectContaining({ tokenId: 'token-2', characterId: npcCharacterId }),
    ]);
    const own = (
      await defender.request('playerState', [
        { observerTokenId: 'token-2', presentationVersion: 1 },
      ])
    ).body.result;
    const offered = own.gameplay.ownedTokens.find((token) => token.tokenId === 'token-2');
    expect(offered.availability['condition.set']).toMatchObject({
      allowed: false,
      code: 'condition-busy',
    });
    const busy = await defender.request('playerCommand', [
      campaignId,
      actorCommand(own, 'condition.set', { condition: 'blinded', active: true }),
    ]);
    expect(busy).toMatchObject({ status: 422, body: { code: 'condition-busy' } });
    expect(offered.armorClass).toBe(10);
    const shield = offered.availableActions.find(
      (action) => action.defenceFor?.decision === 'shield'
    );
    const command = {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: own.sceneRevision,
      charactersRevision: own.revision,
      observerTokenId: 'token-2',
      tokenId: 'token-2',
      kind: 'action.use',
      payload: {
        actionId: shield.id,
        targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
      },
    };
    const unauthorized = await player.request('playerCommand', [
      campaignId,
      {
        ...command,
        commandId: randomUUID(),
        observerTokenId: 'token-1',
        tokenId: 'token-1',
      },
    ]);
    expect(unauthorized.status).toBe(400);
    const accepted = await defender.request('playerCommand', [campaignId, command]);
    expect(accepted.status).toBe(200);
    const result = accepted.body.result;
    expect(() =>
      validatePlayerCommandResult(result, { cachedAssets: own.publicScene.assets })
    ).not.toThrow();
    expect(result.receipt.attackResponse).toMatchObject({
      tokenId: 'token-1',
      visual: {
        actionId: pending.receipt.visual.actionId,
        resolution: {
          targetId: 'token-2',
          result: pending.receipt.roll.summary.total >= 15 ? 'hit' : 'miss',
        },
      },
    });
    expect(
      result.state.gameplay.ownedTokens.find((token) => token.tokenId === 'token-2')
    ).toMatchObject({
      armorClass: 15,
      economy: { reactions: 1 },
    });
    const duplicate = await defender.request('playerCommand', [campaignId, command]);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.result.outcome).toBe('duplicate');
    expect(duplicate.body.result.receipt.attackResponse).toEqual(result.receipt.attackResponse);
    expect(duplicate.body.result.state.publicScene.updates).toEqual([]);
    const lateDecision = await defender.request('playerCommand', [
      campaignId,
      {
        ...command,
        commandId: randomUUID(),
        sceneRevision: result.state.sceneRevision,
        charactersRevision: result.state.revision,
      },
    ]);
    expect(lateDecision.status).toBe(400);
    const finalized = result.state.publicScene.updates.filter(
      (entry) =>
        entry.kind === 'emote' && [pending.commandId, command.commandId].includes(entry.commandId)
    );
    expect(finalized).toEqual([
      expect.objectContaining({
        commandId: command.commandId,
        tokenId: 'token-1',
        ...result.receipt.attackResponse.visual,
      }),
    ]);
  },
  30000
);

test.each(['climb', 'fly'])(
  'an authenticated player uses real %s movement onto a native exterior wall without an interior or free teleport',
  async (mode) => {
    let access;
    const { campaignId, player } = await table('2024', {
      gridSize: 20,
      npcPosition: { gridX: 19, gridY: 19 },
      characterUpdates: {
        speed: 60,
        ...(mode === 'fly' ? { fallTraits: { flySpeed: 60, hover: true } } : {}),
      },
      sceneTransform: (scene, library) => {
        const spec = createStructure(
          createHearthfoldCityWall({ id: 'outside-wall', xFeet: 32.5, zFeet: 50, bays: 2 })
        );
        scene.version = 2;
        scene.terrain.geometry = {
          version: 4,
          volumes: structureVolumes(spec),
          structures: [spec],
        };
        const saved = CampaignWorld.fromScene(scene, { ruleset: '2024', library }).save();
        const world = CampaignWorld.fromScene(saved, { ruleset: '2024', library });
        access = world.getOutdoorWalkAccesses('map-main')[3];
        const point = {
          x: access.pointFeet.x / 5,
          y: mode === 'fly' ? 1 : 0,
          z: (spec.zFeet - (mode === 'fly' ? 6.6 : 4.6)) / 5,
        };
        Object.assign(saved.creatures[0], {
          gridX: Math.floor(point.x),
          gridY: Math.floor(point.z),
          pose: { kind: mode === 'fly' ? 'flight' : 'ground', world: point },
        });
        saved.view.camera.target = { ...point };
        return saved;
      },
    });
    const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    expect(state.body.error).toBeUndefined();
    expect(state.status).toBe(200);
    const before = state.body.result;
    expect(() => validatePlayerState(before)).not.toThrow();
    expect(
      before.publicScene.assets.outdoorWalkAccesses.some((entry) => entry.id === access.id)
    ).toBe(true);
    const commandId = randomUUID();
    const traverse = (connectionId) =>
      player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId,
          sceneRevision: before.sceneRevision,
          charactersRevision: before.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'traverse',
          payload: { connectionId },
          view: { mapId: 'map-main', assetKey: before.publicScene.assetKey },
        },
      ]);
    const denied = await traverse(`${access.id}-forged`);
    expect(denied.status).toBe(422);
    const moved = await traverse(access.id);
    expect(moved.body.error).toBeUndefined();
    expect(moved.status).toBe(200);
    expect(() => validatePlayerCommandResult(moved.body.result)).not.toThrow();
    const receipt = moved.body.result.receipt;
    expect(receipt.placement).toMatchObject({ mapId: 'map-main', pose: { kind: 'ground' } });
    expect(receipt.placement.pose.world.y * 5).toBeCloseTo(14);
    expect(receipt.costFeet).toBeGreaterThanOrEqual(mode === 'climb' ? 28 : 9);
    expect(receipt.costFeet).toBeLessThanOrEqual(60);
    expect(receipt.motion.route.length).toBeGreaterThan(1);
    expect(
      receipt.motion.route.some(
        (point) => point.pose.kind === (mode === 'climb' ? 'grip' : 'flight')
      )
    ).toBe(true);
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(canonical.maps).toHaveLength(1);
    expect(canonical.creatures.find((actor) => actor.id === 'token-1').pose).toEqual(
      receipt.placement.pose
    );
  },
  30000
);

test('committed blade variants reach player receipts once and survive duplicate requests', async () => {
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    npcPosition: { gridX: 2, gridY: 1 },
    npcUpdates: { acBonus: -10 },
    equipment: ['item:longsword'],
    weaponDrawn: true,
  });
  let state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const records = state.records;
  expect(state.publicScene.actors.every((actor) => actor.combatStance === null)).toBe(true);
  const character = JSON.parse(
    records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  const sword = character.equipment.find((item) => item.entryId === 'item:longsword');
  let assets = state.publicScene.assets;
  let previousVisual;
  for (let index = 0; index < 3; index++) {
    const command = {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.sceneRevision,
      charactersRevision: state.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: {
        actionId: `attack:${sword.id}`,
        choice: {},
        targeting: { mode: 'melee', targets: [{ tokenId: 'token-2', count: 1 }] },
      },
    };
    const accepted = await settleFallCommand(player, campaignId, command);
    expect(accepted.status).toBe(200);
    const result = accepted.body.result;
    expect(() => validatePlayerCommandResult(result, { cachedAssets: assets })).not.toThrow();
    expect(result.receipt).toHaveProperty('visual');
    expect(result.receipt.visual.actionId).toMatch(/^combat-blade-/);
    expect(result.receipt.visual.actionId).not.toBe(previousVisual?.actionId);
    const natural = result.receipt.roll.summary.naturalD20;
    expect(natural).toBeGreaterThanOrEqual(1);
    expect(natural).toBeLessThanOrEqual(20);
    expect(result.receipt.visual.resolution).toEqual({
      targetId: 'token-2',
      result: natural === 1 ? 'miss' : 'hit',
    });
    if (natural === 1) expect(result.receipt.visual.contact).toBeUndefined();
    else
      expect(result.receipt.visual.contact).toEqual({
        targetId: 'token-2',
        result: 'hit',
        origin: { x: 2.5, y: 0, z: 1.5 },
        mapId: 'map-main',
        facingAngle: 0,
        weapon: 'sword',
      });
    expect(
      result.state.publicScene.updates.find(
        (update) => update.kind === 'emote' && update.commandId === result.commandId
      )
    ).toMatchObject(result.receipt.visual);
    expect(result.state.records).toEqual(records);
    const repeated = await player.request('playerCommand', [campaignId, accepted.submittedCommand]);
    expect(repeated.status).toBe(200);
    expect(repeated.body.result.outcome).toBe('duplicate');
    expect(repeated.body.result.receipt.visual).toEqual(result.receipt.visual);
    expect(repeated.body.result.state.publicScene.updates).toEqual([]);
    previousVisual = result.receipt.visual;
    state = result.state;
    assets = state.publicScene.assets || assets;
  }
}, 30000);

test.each(['2014', '2024'])(
  '%s ordinary blade misses persist and share one matched dodge without changing placements or defender resources',
  async (ruleset) => {
    const { campaignId, player, characterId } = await table(ruleset, {
      activeTurn: false,
      npcPosition: { gridX: 2, gridY: 1 },
      npcUpdates: { abilities: { dexterity: 30 } },
      equipment: ['item:dagger'],
      weaponDrawn: true,
    });
    let state = (
      await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
    ).body.result;
    const character = JSON.parse(
      state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    );
    const dagger = character.equipment.find((item) => item.entryId === 'item:dagger');
    const before = state.publicScene.actors.map(({ id, pose }) => ({ id, pose }));
    const records = state.records;
    let assets = state.publicScene.assets;
    let missed;
    for (let attempt = 0; attempt < 8; attempt++) {
      const accepted = await settleFallCommand(player, campaignId, {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: `attack:${dagger.id}`,
          targeting: { mode: 'melee', targets: [{ tokenId: 'token-2', count: 1 }] },
        },
      });
      expect(accepted.status).toBe(200);
      const result = accepted.body.result;
      expect(() => validatePlayerCommandResult(result, { cachedAssets: assets })).not.toThrow();
      state = result.state;
      assets = state.publicScene.assets || assets;
      if (result.receipt.visual.defence && result.receipt.visual.defence.profile !== 'whiff') {
        missed = accepted;
        break;
      }
    }
    expect(missed).toBeDefined();
    const result = missed.body.result;
    const visual = result.receipt.visual;
    expect(visual.resolution).toEqual({ targetId: 'token-2', result: 'miss' });
    expect(visual.contact).toBeUndefined();
    expect(visual.defence).toEqual({
      targetId: 'token-2',
      result: 'miss',
      origin: { x: 2.5, y: 0, z: 1.5 },
      mapId: 'map-main',
      facingAngle: 0,
      weapon: 'dagger',
      actionId: 'combat-evasion',
      profile: 'upper',
    });
    expect(state.publicScene.actors.map(({ id, pose }) => ({ id, pose }))).toEqual(before);
    expect(state.records).toEqual(records);
    expect(
      state.publicScene.updates.find(
        (entry) => entry.kind === 'emote' && entry.commandId === result.commandId
      )
    ).toMatchObject(visual);
    const saved = await host.request('readScene', [campaignId]);
    const scene = JSON.parse(saved.body.result.scene);
    expect(
      scene.combat.histories
        .find((entry) => entry.characterId === characterId)
        .entries.find((entry) => entry.sequence === result.receipt.sequence).visual
    ).toEqual(visual);
    const duplicate = await player.request('playerCommand', [campaignId, missed.submittedCommand]);
    expect(duplicate.body.result.outcome).toBe('duplicate');
    expect(duplicate.body.result.receipt.visual).toEqual(visual);
    expect(duplicate.body.result.state.publicScene.updates).toEqual([]);
  },
  30000
);

test('a dagger drawn instead of the default bow uses its stepping cycle and contact on the authoritative player path', async () => {
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    npcPosition: { gridX: 2, gridY: 1 },
    equipment: ['item:longbow', 'item:dagger'],
  });
  let state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const character = JSON.parse(
    state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  const dagger = character.equipment.find((item) => item.entryId === 'item:dagger');
  const drawn = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.sceneRevision,
      charactersRevision: state.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'weapon.draw',
      payload: { itemId: dagger.id },
    },
  ]);
  expect(drawn.status).toBe(200);
  state = drawn.body.result.state;
  const result = await settleFallCommand(player, campaignId, {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'action.use',
    payload: {
      actionId: `attack:${dagger.id}`,
      choice: {},
      targeting: { mode: 'melee', targets: [{ tokenId: 'token-2', count: 1 }] },
    },
  });
  expect(result.status).toBe(200);
  expect(result.body.result.receipt.visual).toMatchObject({
    actionId: 'combat-blade-cycle-a',
    animationKey: 'combatBladeCycleStep',
  });
  const { contact, defence } = result.body.result.receipt.visual;
  expect(contact ?? defence).toMatchObject({ weapon: 'dagger' });
}, 30000);

test.each([
  ['item:longbow', 'combat-ranged-bow', { projectile: 'arrow' }, 'ranged'],
  [
    'item:handaxe',
    'combat-ranged-throw',
    { projectile: 'thrown', projectileWeapon: 'handaxe' },
    'thrown',
  ],
  ['spell:fire-bolt', 'action-cast-quick', { projectile: 'bolt', damageType: 'fire' }, null],
  ['spell:shocking-grasp', 'combat-cast-touch', { limb: 'right-hand' }, null],
])(
  '%s publishes one authoritative release or touch outcome without applying damage',
  async (entryId, animation, appearance, mode) => {
    const spell = entryId.startsWith('spell:');
    const { campaignId, player } = await table('2024', {
      activeTurn: false,
      npcPosition: { gridX: appearance.projectile ? 4 : 2, gridY: 1 },
      npcUpdates: { acBonus: -10 },
      characterUpdates: spell ? { classId: 'wizard', level: 5 } : {},
      equipment: spell ? [] : [entryId],
      weaponDrawn: mode === 'thrown' || mode === 'ranged',
      spells: spell ? [entryId] : [],
    });
    const state = (
      await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
    ).body.result;
    if (mode === 'ranged') {
      const archer = state.publicScene.actors.find(({ id }) => id === 'token-1');
      expect(archer).toMatchObject({
        weaponVisual: 'bow',
        weaponDrawn: true,
        weaponLoadout: [{ slot: 'back', appearance: 'longbow', active: true, drawn: true }],
      });
      expect(state.gameplay.ownedTokens[0].weaponCarry.drawn).toBe(true);
    }
    const sheet = JSON.parse(
      state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    );
    const owned = (spell ? sheet.spells : sheet.equipment).find((row) => row.entryId === entryId);
    const command = await settleFallCommand(player, campaignId, {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.sceneRevision,
      charactersRevision: state.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: {
        actionId: `${spell ? 'spell' : 'attack'}:${owned.id}`,
        targeting: {
          ...(mode ? { mode } : {}),
          targets: [{ tokenId: 'token-2', count: 1 }],
        },
      },
    });
    expect(command.status).toBe(200);
    const result = command.body.result;
    const expected = result.receipt.roll.summary.naturalD20 === 1 ? 'miss' : 'hit';
    const visual = result.receipt.visual;
    expect(visual.actionId).toBe(animation);
    expect(visual.resolution).toEqual({ targetId: 'token-2', result: expected });
    expect(visual[expected === 'hit' ? 'contact' : 'defence']).toMatchObject({
      targetId: 'token-2',
      ...appearance,
    });
    expect(result.state.records).toEqual(state.records);
    expect(() =>
      validatePlayerCommandResult(result, { cachedAssets: state.publicScene.assets })
    ).not.toThrow();
    const replay = await player.request('playerCommand', [campaignId, command.submittedCommand]);
    expect(replay.body.result.receipt.visual).toEqual(visual);
  },
  30000
);

async function actorState(player, observerTokenId) {
  const response = await player.request('playerState', [
    { observerTokenId, presentationVersion: 1 },
  ]);
  expect(response.status).toBe(200);
  return response.body.result;
}

function actorCommand(state, kind, payload) {
  return {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: state.observerTokenId,
    tokenId: state.observerTokenId,
    kind,
    payload,
  };
}

test.each(['2014', '2024'])(
  '%s assigned condition changes preserve other statuses and cost no action or movement',
  async (ruleset) => {
    const { campaignId, player, characterId, npcCharacterId } = await table(ruleset, {
      activeTurn: ruleset === '2024',
      npcPosition: { gridX: 2, gridY: 1 },
      conditions: ['petrified'],
    });
    const { player: peer } = await assignedParticipant(campaignId, npcCharacterId);
    let state = await actorState(player, 'token-1');
    const submit = (command) => player.request('playerCommand', [campaignId, command]);
    const set = async (condition, active) => {
      const command = actorCommand(state, 'condition.set', { condition, active });
      const response = await submit(command);
      expect(response.status).toBe(200);
      const result = validatePlayerCommandResult(response.body.result);
      expect(result.receipt).toMatchObject({ kind: 'condition.set', tokenId: 'token-1' });
      state = result.state;
      return command;
    };
    const record = (records) =>
      JSON.parse(
        records.find(({ key }) => key === `taverntable.character.v1.${characterId}`).value
      );
    const before = (await host.request('readCharacters', [campaignId])).body.result;
    expect(state.gameplay.ownedTokens[0].availability['condition.set']).toMatchObject({
      allowed: true,
    });
    const changed = await set('grappled', true);
    expect(record(state.records).conditions).toEqual(['petrified', 'grappled']);
    const revision = state.revision;
    expect((await submit(changed)).body.result.outcome).toBe('duplicate');
    const conflict = await submit({
      ...changed,
      payload: { condition: 'grappled', active: false },
    });
    expect(conflict).toMatchObject({ status: 409, body: { code: 'command-id-conflict' } });
    await set('grappled', true);
    expect(state.revision).toBe(revision);
    await set('petrified', false);
    expect(record(state.records).conditions).toEqual(['grappled']);
    expect(state.gameplay.ownedTokens[0].movement.spentFeet).toBe(0);
    const saved = (await host.request('readCharacters', [campaignId])).body.result;
    expect(JSON.parse(saved.scene)).toEqual(JSON.parse(before.scene));
    expect(record(saved.records).conditions).toEqual(['grappled']);
    const seen = await actorState(peer, 'token-2');
    expect(seen.publicScene.actors.find(({ id }) => id === 'token-1')).toMatchObject({
      owned: false,
      characterId: null,
    });
    expect(seen.gameplay.ownedTokens.map(({ tokenId }) => tokenId)).toEqual(['token-2']);
    expect(JSON.stringify(seen)).not.toContain(characterId);
    expect(JSON.stringify(seen)).not.toContain('grappled');
  },
  30000
);

test('a condition intent cannot replace a newer owner edit or edit a foreign or off-turn creature', async () => {
  const { campaignId, player, playerId, characterId, npcCharacterId } = await table('2024', {
    conditions: ['restrained'],
  });
  const { player: peer } = await assignedParticipant(campaignId, npcCharacterId);
  const state = await actorState(player, 'token-1');
  const offTurn = await actorState(peer, 'token-2');
  const change = { condition: 'grappled', active: false };
  const stale = actorCommand(state, 'condition.set', change);
  expect(offTurn.gameplay.ownedTokens[0].availability['condition.set']).toMatchObject({
    allowed: false,
    code: 'not-your-turn',
  });
  const original = (await host.request('readCharacters', [campaignId])).body.result;
  const offTurnResult = await peer.request('playerCommand', [
    campaignId,
    actorCommand(offTurn, 'condition.set', change),
  ]);
  expect(offTurnResult).toMatchObject({ status: 422, body: { code: 'not-your-turn' } });
  const foreign = await player.request('playerCommand', [
    campaignId,
    { ...stale, tokenId: 'token-2' },
  ]);
  expect(foreign).toMatchObject({ status: 403, body: { code: 'actor-forbidden' } });
  const withGrapple = (records) =>
    records.map((row) =>
      row.key === `taverntable.character.v1.${characterId}`
        ? {
            ...row,
            value: JSON.stringify({
              ...JSON.parse(row.value),
              conditions: ['restrained', 'grappled'],
            }),
          }
        : row
    );
  const directEdit = await player.request('playerCommit', [
    campaignId,
    { ruleset: '2024', revision: state.revision, records: withGrapple(state.records) },
  ]);
  expect(directEdit.status).toBe(403);
  expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(original);
  const ownerEdit = await host.request('commitCharacters', [
    campaignId,
    { ruleset: '2024', revision: original.revision, records: withGrapple(original.records) },
  ]);
  expect(ownerEdit.status).toBe(200);
  const updated = (await host.request('readCharacters', [campaignId])).body.result;
  expect(await player.request('playerCommand', [campaignId, stale])).toMatchObject({
    status: 409,
    body: { code: 'stale-revision' },
  });
  expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(updated);
  const assignment = await host.request('assignCharacter', [
    campaignId,
    playerId,
    npcCharacterId,
    true,
  ]);
  expect(assignment.status).toBe(200);
  const both = await actorState(player, 'token-1');
  expect(
    both.gameplay.ownedTokens.find(({ tokenId }) => tokenId === 'token-2').availability[
      'condition.set'
    ]
  ).toMatchObject({ allowed: false, code: 'actor-forbidden' });
  const inactive = { ...actorCommand(both, 'condition.set', change), tokenId: 'token-2' };
  expect(await player.request('playerCommand', [campaignId, inactive])).toMatchObject({
    status: 403,
    body: { code: 'actor-forbidden' },
  });
}, 30000);

test('the host authorizes only the drawn weapon and shares its placement without item ids', async () => {
  const { campaignId, player, npcCharacterId, characterId } = await table('2014', {
    equipment: ['item:longsword', 'item:dagger'],
    activeTurn: false,
    npcPosition: { gridX: 2, gridY: 1 },
  });
  const { player: peer } = await assignedParticipant(campaignId, npcCharacterId);
  const read = async (viewer, tokenId) => {
    const response = await viewer.request('playerState', [
      { observerTokenId: tokenId, presentationVersion: 1 },
    ]);
    expect(response.status).toBe(200);
    return response.body.result;
  };
  let state = await read(player, 'token-1');
  const equipment = JSON.parse(
    state.records.find(({ key }) => key === `taverntable.character.v1.${characterId}`).value
  ).equipment;
  const [first, second] = equipment;
  const own = () => state.gameplay.ownedTokens.find(({ tokenId }) => tokenId === 'token-1');
  const send = async (kind, payload, tokenId = 'token-1') =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId,
        kind,
        payload,
      },
    ]);
  expect(own().weaponCarry).toEqual({ itemId: first.id, drawn: false });
  expect((await send('action.use', { actionId: `attack:${first.id}` })).body.code).toBe(
    'weapon-not-drawn'
  );
  expect((await send('weapon.draw', {}, 'token-2')).status).toBe(403);
  const draw = await send('weapon.draw', {});
  expect(draw.status).toBe(200);
  expect(() => validatePlayerCommandResult(draw.body.result)).not.toThrow();
  state = draw.body.result.state;
  expect(own().weaponCarry).toEqual({ itemId: first.id, drawn: true });
  expect(own().availableActions.map(({ id }) => id)).toContain(`attack:${first.id}`);
  expect((await send('action.use', { actionId: `attack:${second.id}` })).body.code).toBe(
    'weapon-not-drawn'
  );
  const seen = await read(peer, 'token-2');
  expect(seen.publicScene.actors.find(({ id }) => id === 'token-1')).toMatchObject({
    owned: false,
    characterId: null,
    weaponVisual: 'sword',
    weaponDrawn: true,
    weaponLoadout: expect.arrayContaining([
      { slot: 'back', appearance: 'longsword', active: true, drawn: true },
      { slot: 'hip', appearance: 'dagger', active: false, drawn: false },
    ]),
  });
  expect(JSON.stringify(seen)).not.toContain(first.id);
  expect(JSON.stringify(seen)).not.toContain(second.id);
  const stow = await send('weapon.stow', {});
  expect(stow.status).toBe(200);
  state = stow.body.result.state;
  expect(own().weaponCarry).toEqual({ itemId: first.id, drawn: false });
  expect((await read(player, 'token-1')).publicScene.actors[0].weaponDrawn).toBe(false);
  expect((await send('weapon.draw', { itemId: 'not-in-this-inventory' })).body.code).toBe(
    'no-carried-weapon'
  );
  expect((await send('weapon.stow', { itemId: second.id })).status).toBe(400);
  const choice = await send('weapon.draw', { itemId: second.id });
  expect(choice.status).toBe(200);
  state = choice.body.result.state;
  expect(own().weaponCarry).toEqual({ itemId: second.id, drawn: true });
  expect((await send('weapon.draw', { itemId: first.id })).body.code).toBe('already-drawn');
  const observed = (await read(peer, 'token-2')).publicScene.actors.find(
    ({ id }) => id === 'token-1'
  );
  expect(observed.weaponLoadout).toEqual([
    { slot: 'back', appearance: 'longsword', active: false, drawn: false },
    { slot: 'hip', appearance: 'dagger', active: true, drawn: true },
  ]);
  expect(observed.weaponVisual).toBe('dagger');
  expect(JSON.stringify(observed)).not.toContain(second.id);
});

test('the host records Magic Missile damage by dart and masks invisible target ids', async () => {
  const { campaignId, player, characterId } = await table('2024', {
    spells: ['spell:magic-missile'],
    characterUpdates: { classId: 'wizard', level: 5 },
  });
  const state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const spell = state.gameplay.ownedTokens[0].availableActions.find(
    ({ label }) => label === 'Magic Missile'
  );
  const missiles = [{ tokenId: 'token-2', count: 3 }];
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'action.use',
    payload: { actionId: spell.id, targeting: { targets: missiles } },
  };
  const accepted = await player.request('playerCommand', [campaignId, command]);
  expect(accepted.status).toBe(200);
  const result = accepted.body.result;
  expect(result.receipt).not.toHaveProperty('roll');
  expect(result.receipt.followupRolls).toEqual(
    [0, 1, 2].map((part) => ({
      part,
      label: expect.stringContaining(`dart ${part + 1}`),
      expression: '1d4+1',
      targetTokenId: 'token-2',
    }))
  );
  expect(result.receipt.visual).toEqual({
    actionId: 'action-cast-quick',
    animationKey: 'actionCastQuick',
    missiles,
    spellImpact: expect.objectContaining({
      kind: 'direct',
      cues: [0, 1, 2].map((beat) => expect.objectContaining({ beat, targetId: 'token-2' })),
    }),
  });
  expect(() =>
    validatePlayerCommandResult(result, { cachedAssets: state.publicScene.assets })
  ).not.toThrow();
  const occluded = { publicScene: { actors: [state.publicScene.actors[0]] }, maps: state.maps };
  const scoped = scopePlayerReceipt(result.receipt, occluded);
  expect(scoped.visual).not.toHaveProperty('missiles');
  expect(scoped.visual.spellImpact.cues).toEqual([]);
  expect(scoped.followupRolls.map(({ targetTokenId }) => targetTokenId)).toEqual([
    null,
    null,
    null,
  ]);
  const retry = await player.request('playerCommand', [campaignId, command]);
  expect(retry.body.result.outcome).toBe('duplicate');
  expect(retry.body.result.state.publicScene.updates).toEqual([]);
  const sequence = result.receipt.sequence;
  const damage = (part, current) => ({
    ...command,
    commandId: randomUUID(),
    sceneRevision: current.sceneRevision,
    charactersRevision: current.revision,
    kind: 'roll',
    dice3D: false,
    payload: { followupDamage: { sequence, part } },
  });
  let latest = result.state;
  for (const part of [2, 0]) {
    const rolled = await settleFallCommand(player, campaignId, damage(part, latest));
    expect(rolled.status).toBe(200);
    const { state: next, receipt } = rolled.body.result;
    expect(receipt.roll).toMatchObject({
      label: expect.stringContaining(`dart ${part + 1}`),
      expression: '1d4+1',
      showResult: false,
    });
    expect(receipt.roll.values).toHaveLength(1);
    expect(receipt.roll.total).toBe(receipt.roll.values[0] + 1);
    latest = next;
  }
  const repeated = await player.request('playerCommand', [campaignId, damage(2, latest)]);
  expect(repeated.status).not.toBe(200);
  const saved = await host.request('readScene', [campaignId]);
  const history = JSON.parse(saved.body.result.scene).combat.histories.find(
    (entry) => entry.characterId === characterId
  ).entries;
  expect(
    history
      .filter(({ parentSequence }) => parentSequence === sequence)
      .map(({ parentPart }) => parentPart)
  ).toEqual([0, 2]);
}, 30000);

test('the host accepts a Fireball ground point beyond a shallow terrain lip without raising its origin', async () => {
  const { campaignId, player } = await table('2024', {
    gridSize: 8,
    npcPosition: { gridX: 6, gridY: 1 },
    spells: ['spell:fireball'],
    characterUpdates: { classId: 'wizard', level: 5 },
    sceneTransform: (scene) => {
      scene.terrain.heights = scene.terrain.heights.map((row) =>
        row.map((_, x) => (x < 5 ? 1 : 0))
      );
      scene.creatures[0].pose.world.y = scene.terrain.worldElevationUnit;
      return scene;
    },
  });
  const state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const spell = state.gameplay.ownedTokens[0].availableActions.find(
    ({ label }) => label === 'Fireball'
  );
  const origin = { x: 26, y: 0, z: 7.5 };
  const response = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.sceneRevision,
      charactersRevision: state.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: { actionId: spell.id, targeting: { origin } },
    },
  ]);
  expect(response.status).toBe(200);
  const saved = await host.request('readScene', [campaignId]);
  const history = JSON.parse(saved.body.result.scene).combat.histories[0].entries[0];
  expect(history.targetingSelection.area.origin).toEqual(origin);
}, 30000);

test('a player releases their completed attack rolls in order and can roll only confirmed hit damage', async () => {
  const { campaignId, player } = await table('2024', {
    equipment: ['item:longbow'],
    characterUpdates: { classId: 'fighter', level: 5 },
    npcPosition: { gridX: 4, gridY: 1 },
    npcUpdates: { acBonus: -10 },
  });
  let state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const initial = state.records;
  const owned = () => state.gameplay.ownedTokens.find((entry) => entry.tokenId === 'token-1');
  const bow = JSON.parse(
    state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  ).equipment.find((entry) => entry.entryId === 'item:longbow');
  const command = (kind, payload) => ({
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind,
    payload,
  });
  const rolled = [];
  for (let count = 1; count <= 2; count++) {
    const result = await settleFallCommand(
      player,
      campaignId,
      command('action.use', {
        actionId: `attack:${bow.id}`,
        targeting: { mode: 'ranged', targets: [{ tokenId: 'token-2', count: 1 }] },
        queueAttack: true,
      })
    );
    expect(result.status).toBe(200);
    state = result.body.result.state;
    const receipt = result.body.result.receipt;
    expect(receipt.visualDeferred).toBe(true);
    expect(state.publicScene.updates.filter((entry) => entry.kind === 'emote')).toEqual([]);
    expect(owned()).toMatchObject({
      queuedAttacks: count,
      economy: { actions: 0, attacksRemaining: 2 - count },
      availability: {
        'attack.finish': { allowed: true },
        'turn.end': { allowed: true },
        'condition.set': { allowed: false, code: 'condition-busy' },
      },
    });
    expect(owned().attackDamage).toBeUndefined();
    rolled.push(receipt);
    expect(owned().attackRolls).toEqual(
      rolled.map(({ sequence, roll, visual }) =>
        expect.objectContaining({
          sequence,
          rolls: [{ total: roll.summary.total, breakdown: roll.summary.breakdown }],
          targetId: 'token-2',
          result: visual.resolution.result,
        })
      )
    );
  }
  const finish = command('turn.end', {});
  const response = await player.request('playerCommand', [campaignId, finish]);
  expect(response.status).toBe(200);
  const result = response.body.result;
  state = result.state;
  expect(result.receipt.attackVisuals.map(({ commandId }) => commandId)).toEqual(
    rolled.map(({ sequence }) => sequence)
  );
  expect(
    state.publicScene.updates
      .filter((entry) => entry.kind === 'emote')
      .map(({ commandId }) => commandId)
  ).toEqual(rolled.map(({ sequence }) => sequence));
  expect(state.gameplay.turn.tokenId).toBeNull();
  expect(owned().queuedAttacks).toBeUndefined();
  expect(owned().attackRolls).toBeUndefined();
  const hits = rolled.filter((receipt) => receipt.visual.resolution.result === 'hit');
  expect((owned().attackDamage ?? []).map(({ sequence }) => sequence)).toEqual(
    hits.map(({ sequence }) => sequence)
  );
  expect(state.records).toEqual(initial);
  expect(() => validatePlayerCommandResult(result)).not.toThrow();
  const replay = await player.request('playerCommand', [campaignId, finish]);
  expect(replay.body.result.outcome).toBe('duplicate');
  expect(replay.body.result.state.publicScene.updates).toEqual([]);
  if (hits.length) {
    const choice = owned().attackDamage[0];
    const damage = await settleFallCommand(
      player,
      campaignId,
      command('roll', {
        attackDamage: { sequence: choice.sequence, part: choice.part },
      })
    );
    expect(damage.status).toBe(200);
    expect(damage.body.result.receipt.roll).toMatchObject({
      expression: choice.expression,
      showResult: false,
    });
    state = damage.body.result.state;
    expect((owned().attackDamage ?? []).some(({ sequence }) => sequence === choice.sequence)).toBe(
      false
    );
    expect(state.records).toEqual(initial);
    const repeated = await player.request('playerCommand', [
      campaignId,
      command('roll', {
        attackDamage: { sequence: choice.sequence, part: choice.part },
      }),
    ]);
    expect(repeated.status).not.toBe(200);
    const extra = await settleFallCommand(
      player,
      campaignId,
      command('roll', {
        attackDamage: {
          sequence: choice.sequence,
          bonus: { label: 'Eligible extra effect', expression: '1d6' },
        },
      })
    );
    expect(extra.status).toBe(200);
    expect(extra.body.result.receipt.roll).toMatchObject({
      expression: '1d6',
      showResult: false,
    });
    expect(extra.body.result.state.records).toEqual(initial);
  }
}, 30000);

test('a committed two-handed battleaxe use keeps its manual damage and heavy presentation', async () => {
  const { campaignId, player } = await table('2024', {
    equipment: ['item:battleaxe'],
    weaponDrawn: true,
    activeTurn: false,
    npcPosition: { gridX: 2, gridY: 1 },
    npcUpdates: { acBonus: -10 },
  });
  const state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const owned = JSON.parse(
    state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  const axe = owned.equipment.find((item) => item.entryId === 'item:battleaxe');
  const result = await settleFallCommand(player, campaignId, {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'action.use',
    payload: {
      actionId: `attack:${axe.id}:two-handed`,
      targeting: { mode: 'melee', targets: [{ tokenId: 'token-2', count: 1 }] },
    },
  });
  expect(result.status).toBe(200);
  expect(result.body.result.receipt.visual.actionId).toMatch(/^combat-blade-heavy-/);
  expect(result.body.result.state.records).toEqual(state.records);
}, 30000);

test.each([
  ['2014', ['item:longsword'], 'combat-unarmed-kick'],
  ['2024', ['item:longsword'], 'combat-unarmed-kick'],
  ['2014', ['item:longsword', 'item:shield'], 'combat-unarmed-kick'],
  ['2024', ['item:longsword', 'item:shield'], 'combat-unarmed-kick'],
])(
  '%s unarmed attacks with %j commit %s without changing equipment',
  async (ruleset, equipment, actionId) => {
    const { campaignId, player } = await table(ruleset, {
      activeTurn: false,
      npcPosition: { gridX: 2, gridY: 1 },
      equipment,
    });
    const state = (
      await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
    ).body.result;
    const accepted = await settleFallCommand(player, campaignId, {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.sceneRevision,
      charactersRevision: state.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: {
        actionId: 'attack:unarmed',
        targeting: { mode: 'melee', targets: [{ tokenId: 'token-2', count: 1 }] },
      },
    });
    expect(accepted.status).toBe(200);
    const result = accepted.body.result;
    expect(() =>
      validatePlayerCommandResult(result, { cachedAssets: state.publicScene.assets })
    ).not.toThrow();
    expect(result.receipt).toMatchObject({
      actionId: 'attack:unarmed',
      visual: { actionId },
    });
    const rolled = result.receipt.roll.summary;
    const outcome = rolled.naturalD20 === 1 || rolled.total < 10 ? 'miss' : 'hit';
    expect(result.receipt.visual.resolution).toEqual({ targetId: 'token-2', result: outcome });
    if (outcome === 'hit') {
      expect(result.receipt.visual.contact).toMatchObject({
        limb: 'right-foot',
      });
      expect(result.receipt.visual.contact).not.toHaveProperty('weapon');
    } else expect(result.receipt.visual.contact).toBeUndefined();
    expect(result.state.records).toEqual(state.records);
    const repeated = await player.request('playerCommand', [campaignId, accepted.submittedCommand]);
    expect(repeated.status).toBe(200);
    expect(repeated.body.result.outcome).toBe('duplicate');
    expect(repeated.body.result.receipt.visual).toEqual(result.receipt.visual);
    expect(repeated.body.result.state.publicScene.updates).toEqual([]);
  },
  30000
);

test('combat guard intent reaches every visible actor without publishing private class data', async () => {
  const { player } = await table('2024', {
    npcPosition: { gridX: 2, gridY: 1 },
    equipment: ['item:longsword'],
  });
  const response = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(response.status).toBe(200);
  const state = response.body.result;
  expect(validatePlayerState(state)).toBe(state);
  expect(state.publicScene.actors.find((actor) => actor.id === 'token-1')).toMatchObject({
    combatStance: 'melee',
  });
  const defender = state.publicScene.actors.find((actor) => actor.id === 'token-2');
  expect(defender).toMatchObject({ combatStance: 'unarmed' });
  expect(defender).not.toHaveProperty('classId');
  expect(defender).not.toHaveProperty('equipment');
}, 30000);

async function settleFallCommand(player, campaignId, initialCommand) {
  let command = initialCommand;
  for (let attempt = 0; attempt < 12; attempt++) {
    const response = await player.request('playerCommand', [campaignId, command]);
    if (response.status !== 200 || !response.body.result.receipt.rerollRequired)
      return { ...response, submittedCommand: command };
    const current = await player.request('playerState', [
      { observerTokenId: command.observerTokenId },
    ]);
    expect(current.status).toBe(200);
    command = {
      ...command,
      commandId: randomUUID(),
      sceneRevision: current.body.result.sceneRevision,
      charactersRevision: current.body.result.revision,
    };
  }
  throw new Error('Falling dice remained cocked after twelve attempts');
}

test('an assigned active-turn player move is acknowledged with canonical cost and retrievable committed pose', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(before.status).toBe(200);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result).toMatchObject({
    outcome: 'applied',
    receipt: {
      kind: 'move',
      tokenId: 'token-1',
      costFeet: 5,
      placement: {
        mapId: 'map-main',
        gridX: 2,
        gridY: 1,
        pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
      },
    },
  });

  const saved = await host.request('readScene', [campaignId]);
  const canonical = JSON.parse(saved.body.result.scene);
  expect(canonical.creatures.find((actor) => actor.id === 'token-1')).toMatchObject({
    gridX: 2,
    gridY: 1,
    pose: { world: { x: 2.5, y: 0, z: 1.5 } },
  });
  expect(canonical.combat.states.find((state) => state.tokenId === 'token-1').movementSpent).toBe(
    5
  );
  expect(moved.body.result.applied.sceneRevision).toBe(before.body.result.sceneRevision + 1);
}, 30000);

test('an assigned player uses both ends of a same-map portal with no movement remaining', async () => {
  const { campaignId, player } = await table('2024', {
    sceneTransform: (source, library) => {
      const world = CampaignWorld.fromScene(source, { ruleset: '2024', library });
      world.addLogicalPassage({
        version: 4,
        id: 'same-map-portal',
        kind: 'portal',
        bidirectional: true,
        ends: [
          { mapId: 'map-main', xFeet: 5, zFeet: 5 },
          { mapId: 'map-main', xFeet: 10, zFeet: 10 },
        ],
      });
      const scene = world.save();
      scene.combat.states.find(({ tokenId }) => tokenId === 'token-1').movementSpent = 30;
      return scene;
    },
  });
  const state = async () =>
    (await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]))
      .body.result;
  const traverse = (current, connectionId) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: current.sceneRevision,
        charactersRevision: current.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId },
        view: { mapId: 'map-main', assetKey: current.publicScene.assetKey },
      },
    ]);
  const before = await state();
  expect(before.gameplay.ownedTokens[0].movement.remainingFeet).toBe(0);
  expect(before.gameplay.ownedTokens[0].availability.traverse.allowed).toBe(true);
  const outbound = await traverse(before, 'same-map-portal:portal:0');
  expect(outbound.status).toBe(200);
  expect(outbound.body.result.receipt).toMatchObject({
    costFeet: 0,
    placement: { mapId: 'map-main', gridX: 2, gridY: 2 },
  });
  const after = await state();
  const returned = await traverse(after, 'same-map-portal:portal:1');
  expect(returned.status).toBe(200);
  expect(returned.body.result.receipt).toMatchObject({
    costFeet: 0,
    placement: { mapId: 'map-main', gridX: 1, gridY: 1 },
  });
  expect((await state()).gameplay.ownedTokens[0].movement.spentFeet).toBe(30);
}, 30000);

test('a player cannot spoof the reverse direction of a one-way portal', async () => {
  const { campaignId, player } = await table('2024', {
    sceneTransform: (source, library) => {
      const world = CampaignWorld.fromScene(source, { ruleset: '2024', library });
      world.addLogicalPassage({
        version: 4,
        id: 'one-way-portal',
        kind: 'portal',
        bidirectional: false,
        ends: [
          { mapId: 'map-main', xFeet: 5, zFeet: 5 },
          { mapId: 'map-main', xFeet: 15, zFeet: 15 },
        ],
      });
      return world.save();
    },
  });
  const state = async () =>
    (await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]))
      .body.result;
  const traverse = (current, connectionId) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: current.sceneRevision,
        charactersRevision: current.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId },
        view: { mapId: 'map-main', assetKey: current.publicScene.assetKey },
      },
    ]);
  const before = await state();
  const portalIds = before.publicScene.assets.logicalPassages
    .filter(({ kind }) => kind === 'portal')
    .map(({ id }) => id);
  expect(portalIds).toEqual(['one-way-portal:portal:0']);
  const forward = await traverse(before, portalIds[0]);
  expect(forward.status).toBe(200);
  const after = await state();
  expect((await traverse(after, 'one-way-portal:portal:1')).status).toBe(422);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.creatures.find(({ id }) => id === 'token-1')).toMatchObject({ gridX: 3, gridY: 3 });
}, 30000);

test.each(['ladder', 'rope'])(
  'a current multi-floor Dungeon preserves private rooms during %s travel after reopening',
  async (kind) => {
    let shaftId;
    let upperId;
    const { campaignId, player, invite } = await table('2024', {
      characterUpdates: { speed: 60 },
      sceneTransform: (source, library) => {
        const context = { ruleset: '2024', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        original.view.focusTokenId = null;
        const plan = {
          version: 1,
          floors: [
            { id: 'lower', elevationFeet: 0 },
            { id: 'upper', elevationFeet: 10 },
          ],
          areas: [
            {
              id: 'entry',
              name: 'Entry',
              floorId: 'lower',
              xFeet: 0,
              zFeet: 0,
              widthFeet: 5,
              depthFeet: 10,
            },
            {
              id: 'secret',
              name: 'SECRET UPPER ROOM',
              floorId: 'upper',
              xFeet: 0,
              zFeet: 0,
              widthFeet: 10,
              depthFeet: 10,
            },
          ],
          connections: [
            {
              id: 'shaft',
              kind: 'ladder',
              ends: [
                { areaId: 'entry', xFeet: 0, zFeet: 0 },
                { areaId: 'secret', xFeet: 0, zFeet: 0 },
              ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
        });
        if (kind === 'rope') {
          const edited = JSON.parse(JSON.stringify(plan));
          edited.connections[0].kind = 'rope';
          prepared.scene = prepareDungeonInteriorEdit(
            prepared.scene,
            context,
            prepared.scene.interiorLayouts[0].id,
            edited
          );
        }
        shaftId = prepared.connections[0].passageId;
        upperId = prepared.areas[1].mapId;
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: 0,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
        });
        Object.assign(creatures[1], {
          mapId: upperId,
          gridX: 1,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const before = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.body.result)).not.toContain('SECRET UPPER ROOM');
    expect(JSON.stringify(before.body.result)).not.toContain(upperId);
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: shaftId },
        view: { mapId: 'map-main', assetKey: before.body.result.publicScene.assetKey },
      },
    ]);
    expect(moved.body.error).toBeUndefined();
    expect(moved.status).toBe(200);
    const upCost = kind === 'ladder' ? 15 : 0;
    const downCost = kind === 'ladder' ? 10 : 0;
    expect(moved.body.result.receipt.costFeet).toBe(upCost);
    const saved = (await host.request('readScene', [campaignId])).body.result;
    const savedScene = JSON.parse(saved.scene);
    expect(
      savedScene.maps
        .find(({ id }) => id === 'map-main')
        .terrain.geometry.volumes.some(({ id }) => id.includes(`:shaft:${kind}:`))
    ).toBe(true);
    expect(
      savedScene.maps
        .find(({ id }) => id === upperId)
        .terrain.geometry.volumes.some(({ throughTerrain }) => throughTerrain)
    ).toBe(true);
    await stopFixtureHost();
    await startFixtureHost();
    const joined = await request(
      host.url + '/api/session/join',
      { invite },
      { 'Content-Type': 'application/json' }
    );
    expect(joined.status).toBe(200);
    const cookie = joined.headers['set-cookie'][0].split(';')[0];
    const returning = participant(host.url, cookie, joined.body.csrf);
    expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved);
    const after = await returning.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(after.body.result.publicScene.assets.maps[0].id).toBe(upperId);
    expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(upCost);
    const returned = await returning.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: after.body.result.sceneRevision,
        charactersRevision: after.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: shaftId },
        view: { mapId: upperId, assetKey: after.body.result.publicScene.assetKey },
      },
    ]);
    expect(returned.status).toBe(200);
    expect(returned.body.result.receipt.costFeet).toBe(downCost);
    const back = await returning.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(back.body.result.publicScene.assets.maps[0].id).toBe('map-main');
    expect(back.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(upCost + downCost);
  },
  30000
);

test('a player uses the higher climbing allowance on a normal-cost ladder without borrowing ground movement', async () => {
  let ladderId;
  let lowerMapId;
  const { campaignId, player } = await table('2024', {
    characterUpdates: { speed: 3, climbSpeed: 20 },
    sceneTransform: (source, library) => {
      const saved = createCellarLadderScene({
        ruleset: '2024',
        characters: [library.get(source.creatures[0].characterId)],
      });
      saved.combat = source.combat;
      const ladder = saved.connections.find(({ kind }) => kind === 'ladder');
      ladderId = ladder.id;
      lowerMapId = ladder.ends[0].mapId;
      return saved;
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  const traverse = (current, action) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: current.body.result.sceneRevision,
        charactersRevision: current.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: ladderId, action },
        view: {
          mapId: current.body.result.gameplay.ownedTokens[0].mapId,
          assetKey: current.body.result.publicScene.assetKey,
        },
      },
    ]);
  const before = await state();
  const up = await traverse(before, 'up');
  expect(up.body.error).toBeUndefined();
  expect(up.status).toBe(200);
  expect(up.body.result.receipt.costFeet).toBeCloseTo(13, 6);
  const above = await state();
  const movement = above.body.result.gameplay.ownedTokens[0];
  expect(movement.movement.spentFeet).toBeCloseTo(13, 6);
  expect(movement.movement.remainingFeet).toBe(0);
  expect(movement.availability.move.allowed).toBe(false);
  expect(movement.availability.traverse.allowed).toBe(true);
  const down = await traverse(above, 'down');
  expect(down.body.error).toBeUndefined();
  expect(down.status).toBe(200);
  expect(down.body.result.receipt.costFeet).toBeCloseTo(7, 6);
  const after = await state();
  expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBeCloseTo(20, 6);
  expect(after.body.result.gameplay.ownedTokens[0].movement.remainingFeet).toBe(0);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  const held = saved.creatures.find(({ id }) => id === 'token-1');
  expect(held.mapId).toBe(lowerMapId);
  expect(held.pose).toMatchObject({ kind: 'grip', grip: { connectionId: ladderId } });
}, 30000);

test.each(
  ['stairs', 'spiral-stairs', 'ramp'].flatMap((kind) =>
    ['legacy', 'aligned', ...(kind === 'ramp' ? ['fractional'] : [])].flatMap((style) =>
      ['bottom', 'top', 'walk'].map((start) => [kind, style, start])
    )
  )
)(
  'an assigned player traverses physical %s (%s) from %s and returns',
  async (kind, style, start) => {
    let passageId;
    let upperId;
    let fullCost;
    let topTread;
    let topSurfaceId;
    let bottomLanding;
    const modern = style !== 'legacy';
    const { campaignId, player } = await table('2024', {
      characterUpdates: { speed: 120 },
      sceneTransform: (source, library) => {
        const context = { ruleset: '2024', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.view.focusTokenId = null;
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        const plan = {
          version: 1,
          floors: [
            { id: 'lower', elevationFeet: 0 },
            { id: 'upper', elevationFeet: style === 'fractional' ? 7.3 : 10 },
          ],
          areas: [
            {
              id: 'a',
              floorId: 'lower',
              xFeet: 0,
              zFeet: 0,
              widthFeet: modern ? 60 : 30,
              depthFeet: modern ? 60 : 25,
            },
            {
              id: 'b',
              name: 'SECRET UPPER ROOM',
              floorId: 'upper',
              xFeet: modern ? 0 : 100,
              zFeet: 0,
              widthFeet: modern ? 60 : 30,
              depthFeet: modern ? 60 : 25,
            },
          ],
          connections: [
            {
              id: 'flight',
              kind,
              ...(modern ? { downDirection: 'north' } : {}),
              ends: modern
                ? ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 30 }))
                : [
                    { areaId: 'a', xFeet: 0, zFeet: 5 },
                    {
                      areaId: 'b',
                      xFeet: kind === 'ramp' ? 25 : 0,
                      zFeet: kind === 'ramp' ? 5 : 10,
                    },
                  ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 1,
        });
        passageId = prepared.connections[0].passageId;
        upperId = prepared.areas[1].mapId;
        const flight = interiorStairLayout(plan, plan.connections[0]);
        bottomLanding = { x: flight.lowerPath[0].x / 5, z: flight.lowerPath[0].z / 5 };
        topTread = flight.lowerPath.at(-2);
        const point = start === 'top' ? topTread : flight.lowerPath[0];
        const world = { x: point.x / 5, y: point.y / 5, z: point.z / 5 };
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: Math.floor(world.x),
          gridY: Math.floor(world.z),
          pose: { kind: 'ground', world },
        });
        Object.assign(creatures[1], {
          mapId: upperId,
          gridX: modern ? 10 : 4,
          gridY: modern ? 10 : 4,
          pose: {
            kind: 'ground',
            world: modern ? { x: 10.5, y: 0, z: 10.5 } : { x: 4.5, y: 0, z: 4.5 },
          },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.combat = combat;
        const campaign = CampaignWorld.fromScene(prepared.scene, context);
        topSurfaceId = campaign
          .getMapGeometry('map-main')
          .findSupport(topTread.x, topTread.z, { belowFeet: topTread.y + 1e-5 }).id;
        fullCost = campaign.planLogicalPassage(passageId, 'map-main', {
          x: flight.lowerPath[0].x / 5,
          y: 0,
          z: flight.lowerPath[0].z / 5,
        }).costFeet;
        return prepared.scene;
      },
    });
    const state = () =>
      player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
    const traverse = (current, mapId) =>
      player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: current.body.result.sceneRevision,
          charactersRevision: current.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'traverse',
          payload: { connectionId: passageId },
          view: { mapId, assetKey: current.body.result.publicScene.assetKey },
        },
      ]);
    const before = await state();
    expect(before.status).toBe(200);
    expect(JSON.stringify(before.body.result)).not.toContain('SECRET UPPER ROOM');
    expect(JSON.stringify(before.body.result)).not.toContain(upperId);
    let current = before;
    if (start === 'walk') {
      const moveTo = (surface) =>
        player.request('playerCommand', [
          campaignId,
          {
            version: 1,
            commandId: randomUUID(),
            sceneRevision: current.body.result.sceneRevision,
            charactersRevision: current.body.result.revision,
            observerTokenId: 'token-1',
            tokenId: 'token-1',
            kind: 'move',
            payload: {
              target: {
                mapId: 'map-main',
                gridX: Math.floor(topTread.x / 5),
                gridY: Math.floor(topTread.z / 5),
                surface,
              },
            },
            view: { mapId: 'map-main', assetKey: current.body.result.publicScene.assetKey },
          },
        ]);
      const selectedSurface = { id: topSurfaceId, ...topTread };
      if (kind === 'stairs') {
        const savedBefore = (await host.request('readScene', [campaignId])).body.result;
        for (const surface of [
          { ...selectedSurface, id: 'not-a-surface' },
          { ...selectedSurface, x: -5 },
          { ...selectedSurface, y: selectedSurface.y + 50 },
        ]) {
          const invalid = await moveTo(surface);
          expect(invalid.status).toBe(422);
          expect((await host.request('readScene', [campaignId])).body.result).toEqual(savedBefore);
        }
      }
      const move = await moveTo(selectedSurface);
      expect(move.body.error).toBeUndefined();
      expect(move.status).toBe(200);
      expect(move.body.result.receipt.placement.pose.world.y * 5).toBeCloseTo(topTread.y);
      current = await state();
    }
    const up = await traverse(current, 'map-main');
    expect(up.body.error).toBeUndefined();
    expect(up.status).toBe(200);
    expect(up.body.result.receipt.costFeet).toBe(start === 'bottom' ? fullCost : 5);
    const upstairs = await state();
    expect(upstairs.body.result.publicScene.assets.maps[0].id).toBe(upperId);
    const down = await traverse(upstairs, upperId);
    expect(down.body.error).toBeUndefined();
    expect(down.status).toBe(200);
    expect(down.body.result.receipt.costFeet).toBe(fullCost);
    const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    const landed = saved.creatures.find(({ id }) => id === 'token-1').pose.world;
    expect(landed.x).toBeCloseTo(bottomLanding.x);
    expect(landed.z).toBeCloseTo(bottomLanding.z);
    expect((await state()).body.result.publicScene.assets.maps[0].id).toBe('map-main');
  },
  30000
);

test.each(
  ['stairs', 'spiral-stairs', 'ramp'].flatMap((kind) =>
    ['flight.drop', 'flight.lower'].map((action) => [kind, action])
  )
)(
  '%s openings support safe player descent using %s',
  async (kind, action) => {
    let upperId;
    const { campaignId, player } = await table('2014', {
      characterUpdates: { fallTraits: { flySpeed: 60, hover: true, featherFall: true } },
      sceneTransform: (source, library) => {
        const context = { ruleset: '2014', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.view.focusTokenId = null;
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        const plan = {
          version: 1,
          floors: [
            { id: 'lower', elevationFeet: 0 },
            { id: 'upper', elevationFeet: 10 },
          ],
          areas: [
            { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 25 },
            { id: 'b', floorId: 'upper', xFeet: 100, zFeet: 0, widthFeet: 30, depthFeet: 25 },
          ],
          connections: [
            {
              id: 'flight',
              kind,
              ends: [
                { areaId: 'a', xFeet: 0, zFeet: 5 },
                {
                  areaId: 'b',
                  xFeet: kind === 'ramp' ? 25 : 0,
                  zFeet: kind === 'ramp' ? 5 : 10,
                },
              ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 1,
        });
        upperId = prepared.areas[1].mapId;
        const flight = interiorStairLayout(plan, plan.connections[0]);
        const point = flight.lowerPath.at(-3);
        const lowerExit = flight.lowerPath.at(-1);
        const upperExit = flight.upperPath.at(-1);
        const x = (point.x - lowerExit.x + upperExit.x) / 5;
        const z = (point.z - lowerExit.z + upperExit.z) / 5;
        Object.assign(creatures[0], {
          mapId: upperId,
          gridX: Math.floor(x),
          gridY: Math.floor(z),
          pose: { kind: 'flight', world: { x, y: 1, z } },
        });
        Object.assign(creatures[1], {
          mapId: upperId,
          gridX: 4,
          gridY: 4,
          pose: { kind: 'ground', world: { x: 4.5, y: 0, z: 4.5 } },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const before = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(before.status).toBe(200);
    const command = (snapshot, kind, payload) =>
      player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: snapshot.body.result.sceneRevision,
          charactersRevision: snapshot.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind,
          payload,
        },
      ]);
    let current = before;
    if (action === 'flight.lower') {
      const savedBefore = (await host.request('readScene', [campaignId])).body.result;
      const tooFar = await command(current, action, { feet: 15 });
      expect(tooFar.status).toBe(422);
      expect(tooFar.body.error).toMatch(/below the supported floor/i);
      expect((await host.request('readScene', [campaignId])).body.result).toEqual(savedBefore);
      const partial = await command(current, action, { feet: 5 });
      expect(partial.body.error).toBeUndefined();
      expect(partial.status).toBe(200);
      current = await player.request('playerState', [
        { observerTokenId: 'token-1', presentationVersion: 1 },
      ]);
      expect(current.body.result.publicScene.assets.maps[0].id).toBe(upperId);
    }
    const response = await command(current, 'flight.drop', { useSlowFall: false });
    expect(response.body.error).toBeUndefined();
    expect(response.status).toBe(200);
    const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(saved.creatures.find(({ id }) => id === 'token-1')).toMatchObject({
      mapId: 'map-main',
      pose: { kind: 'ground', surfaceId: expect.stringContaining(':stairs:flight:') },
    });
    const after = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(after.body.result.publicScene.assets.maps[0].id).toBe('map-main');
  },
  30000
);

test('moving an ongoing point effect respects its caster range on the host', async () => {
  let privateLocationId;
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    gridSize: 12,
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:mage-hand'],
    sceneTransform: (source, library) => {
      const scene = CampaignWorld.fromScene(source, { ruleset: '2024', library }).save();
      ensureCampaignLocations(scene);
      const privateMapId = addBlankLocationMap(scene, scene.maps[0], 'Private effect location');
      privateLocationId = scene.maps.find(({ id }) => id === privateMapId).locationId;
      return scene;
    },
  });
  const state = () => player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const use = async (actionId, origin) => {
    const snapshot = await state();
    return player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: snapshot.body.result.sceneRevision,
        charactersRevision: snapshot.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: { actionId, targeting: { origin } },
      },
    ]);
  };
  const initial = await state();
  const spell = initial.body.result.gameplay.ownedTokens[0].availableActions.find(
    ({ label }) => label === 'Mage Hand'
  );
  expect(spell).toBeDefined();
  const cast = await use(spell.id, { x: 32.5, y: 0, z: 7.5 });
  expect(cast.status).toBe(200);
  const before = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  const effect = before.combat.effects.find(({ kind }) => kind === 'point');
  expect(effect).toBeDefined();

  const rejected = await use(`effect-move:${effect.id}`, { x: 42.5, y: 0, z: 7.5 });
  expect(rejected.status).not.toBe(200);
  const after = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(after.combat.effects).toEqual(before.combat.effects);

  const allowed = await use(`effect-move:${effect.id}`, { x: 37.5, y: 0, z: 7.5 });
  expect(allowed.status).toBe(200);
  const moved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(moved.combat.effects.find(({ id }) => id === effect.id).origin).toEqual({
    x: 37.5,
    y: 0,
    z: 7.5,
  });
  const saved = (await host.request('readCharacters', [campaignId])).body.result;
  const relocated = JSON.parse(saved.scene);
  relocated.combat.effects.find(({ id }) => id === effect.id).locationId = privateLocationId;
  const committed = await host.request('commitScene', [
    campaignId,
    {
      ruleset: '2024',
      revision: saved.sceneRevision,
      charactersRevision: saved.revision,
      scene: JSON.stringify(relocated),
    },
  ]);
  expect(committed.status).toBe(200);
  const outside = await state();
  expect(
    outside.body.result.gameplay.ownedTokens[0].availableActions.some(
      ({ id }) => id === `effect-move:${effect.id}`
    )
  ).toBe(false);
  expect(JSON.stringify(outside.body.result)).not.toContain(privateLocationId);
  const wrongLocation = await use(`effect-move:${effect.id}`, { x: 32.5, y: 0, z: 7.5 });
  expect(wrongLocation.status).not.toBe(200);
}, 30000);

test('a visible floor below a physical shaft can receive a lasting point effect', async () => {
  let lowerId;
  let lowerLocation;
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    characterUpdates: {
      classId: 'wizard',
      level: 5,
      fallTraits: { flySpeed: 60, hover: true },
    },
    spells: ['spell:mage-hand'],
    sceneTransform: (source, library) => {
      const context = { ruleset: '2024', library };
      const original = CampaignWorld.fromScene(source, context).save();
      const creatures = original.creatures;
      original.creatures = [];
      original.view.focusTokenId = null;
      const plan = {
        version: 1,
        floors: [
          { id: 'lower', elevationFeet: 0 },
          { id: 'upper', elevationFeet: 10 },
        ],
        areas: [
          { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
          { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
        ],
        connections: [
          {
            id: 'shaft',
            kind: 'rope',
            ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
          },
        ],
      };
      const prepared = prepareDungeonInteriorScene(original, context, plan, {
        mapId: 'map-main',
        seed: 42,
      });
      lowerId = prepared.areas[0].mapId;
      const upperId = prepared.areas[1].mapId;
      lowerLocation = prepared.scene.maps.find(({ id }) => id === lowerId).locationId;
      Object.assign(creatures[0], {
        mapId: upperId,
        gridX: 1,
        gridY: 1,
        pose: { kind: 'flight', world: { x: 1.5, y: 1, z: 1.5 } },
      });
      Object.assign(creatures[1], {
        mapId: lowerId,
        gridX: 1,
        gridY: 1,
        pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
      });
      prepared.scene.creatures = creatures;
      return prepared.scene;
    },
  });
  const snapshot = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(snapshot.status).toBe(200);
  const floors = snapshot.body.result.publicScene.glimpses.flatMap(({ positions }) => {
    const values = decodePlayerTerrainBuffer(positions);
    const result = [];
    for (let index = 0; index + 8 < values.length; index += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = values.slice(index, index + 9);
      const normalY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      if (normalY > 1e-8)
        result.push({ x: (ax + bx + cx) / 3, y: (ay + by + cy) / 3, z: (az + bz + cz) / 3 });
    }
    return result;
  });
  expect(floors.length).toBeGreaterThan(0);
  const origin = { x: floors[0].x * 5, y: 0, z: floors[0].z * 5 };
  const spell = snapshot.body.result.gameplay.ownedTokens[0].availableActions.find(
    ({ label }) => label === 'Mage Hand'
  );
  expect(spell).toBeDefined();
  const cast = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: snapshot.body.result.sceneRevision,
      charactersRevision: snapshot.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: {
        actionId: spell.id,
        targeting: { origin, connectedOrigin: true },
      },
    },
  ]);
  if (cast.status !== 200) throw new Error(JSON.stringify(cast.body));
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.combat.effects[0]).toMatchObject({
    kind: 'point',
    mapId: lowerId,
    locationId: lowerLocation,
  });
  for (const axis of ['x', 'y', 'z'])
    expect(saved.combat.effects[0].origin[axis]).toBeCloseTo(origin[axis], 6);
  const projected = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(
    projected.body.result.gameplay.ownedTokens[0].availableActions.some(
      ({ id }) => id === `effect-move:${saved.combat.effects[0].id}`
    )
  ).toBe(true);
  expect(JSON.stringify(projected.body.result)).not.toContain(lowerId);
  expect(JSON.stringify(projected.body.result)).not.toContain(lowerLocation);
}, 30000);

test.each([
  { kind: 'point', entry: 'spell:mage-hand', label: 'Mage Hand' },
  { kind: 'area', entry: 'spell:flaming-sphere', label: 'Flaming Sphere', slotLevel: 2 },
  { kind: 'area', entry: 'spell:moonbeam', label: 'Moonbeam', slotLevel: 2 },
])(
  'a lasting $kind effect can cross an open connected room without revealing its location',
  async ({ kind, entry, label, slotLevel }) => {
    let roomId;
    let doorId;
    let roomLocation;
    let sourceLocation;
    let physicalOrigin;
    let validationLibrary;
    let secondCharacterId;
    const { campaignId, playerId, player } = await table('2024', {
      activeTurn: false,
      characterUpdates: { classId: 'wizard', level: 5 },
      spells: [entry],
      sceneTransform: (source, library) => {
        validationLibrary = library;
        const context = { ruleset: '2024', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        secondCharacterId = creatures[1].characterId;
        original.creatures = [];
        original.view.focusTokenId = null;
        const plan = {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [
            { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
            { id: 'private', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 40, depthFeet: 20 },
          ],
          connections: [
            {
              id: 'door',
              kind: 'door',
              ends: [
                { areaId: 'entry', side: 'east', offsetFeet: 5 },
                { areaId: 'private', side: 'west', offsetFeet: 5 },
              ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
        });
        roomId = prepared.areas[1].mapId;
        doorId = prepared.connections[0].passageId;
        roomLocation = prepared.scene.maps.find(({ id }) => id === roomId).locationId;
        sourceLocation = prepared.scene.maps.find(({ id }) => id === 'map-main').locationId;
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: 3,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
        });
        Object.assign(creatures[1], {
          mapId: 'map-main',
          gridX: 1,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
        });
        prepared.scene.creatures = creatures;
        const world = CampaignWorld.fromScene(prepared.scene, context);
        physicalOrigin = world.toCampaignPosition(roomId, { x: 0.5, y: 0, z: 1.5 });
        return prepared.scene;
      },
    });
    const state = () =>
      player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
    const command = async (kind, payload) => {
      const snapshot = await state();
      return player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: snapshot.body.result.sceneRevision,
          charactersRevision: snapshot.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind,
          payload,
        },
      ]);
    };
    const door = async (open) => {
      const snapshot = await state();
      return player.request('doorState', [
        campaignId,
        {
          doorId,
          open,
          sceneRevision: snapshot.body.result.sceneRevision,
          observerTokenId: 'token-1',
        },
      ]);
    };
    expect((await door(true)).status).toBe(200);
    const opened = await state();
    const spell = opened.body.result.gameplay.ownedTokens[0].availableActions.find(
      (action) => action.label === label
    );
    expect(spell).toBeDefined();
    const cast = await command('action.use', {
      actionId: spell.id,
      ...(slotLevel ? { choice: { slotLevel } } : {}),
      targeting: {
        origin: { x: 22.5, y: 0, z: 7.5 },
        connectedOrigin: true,
        ...(kind === 'area' ? { aim: { x: 22.5, y: 0, z: 8.5 } } : {}),
      },
    });
    expect(cast.status).toBe(200);
    const initial = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    const effect = initial.combat.effects.find((candidate) =>
      kind === 'point' ? candidate.kind === 'point' : candidate.area
    );
    const position = (candidate) => (kind === 'point' ? candidate.origin : candidate.area.origin);
    expect(effect).toMatchObject({ locationId: roomLocation, mapId: roomId });
    expect(position(effect)).toEqual(physicalOrigin);
    if (kind === 'point') {
      const invalid = structuredClone(initial);
      invalid.combat.effects[0].mapId = 'map-main';
      expect(() =>
        CampaignWorld.fromScene(invalid, { ruleset: '2024', library: validationLibrary })
      ).toThrow('spell effect map');
    }

    const visible = await state();
    const moveAction = visible.body.result.gameplay.ownedTokens[0].availableActions.find(
      ({ id }) => id === `effect-move:${effect.id}`
    );
    expect(moveAction.effectOrigin).toEqual({ x: 22.5, y: 0, z: 7.5 });
    expect(moveAction).not.toHaveProperty('effectSnapshot');
    expect(JSON.stringify(visible.body.result)).not.toContain(roomId);
    expect(JSON.stringify(visible.body.result)).not.toContain(roomLocation);
    expect(
      (await host.request('assignCharacter', [campaignId, playerId, secondCharacterId, true]))
        .status
    ).toBe(200);
    const otherView = await player.request('playerState', [
      { observerTokenId: 'token-2', presentationVersion: 1 },
    ]);
    expect(otherView.status).toBe(200);
    const otherCaster = otherView.body.result.gameplay.ownedTokens.find(
      ({ tokenId }) => tokenId === 'token-1'
    );
    expect(otherCaster).toBeDefined();
    expect(otherCaster.availableActions.some(({ id }) => id === moveAction.id)).toBe(false);
    if (kind === 'point') {
      const outOfRange = await command('action.use', {
        actionId: moveAction.id,
        targeting: { origin: { x: 52.5, y: 0, z: 7.5 }, connectedOrigin: true },
      });
      expect(outOfRange.status).not.toBe(200);
      expect(outOfRange.body.error).toContain('within 30 feet of the caster');
      expect(
        JSON.parse((await host.request('readScene', [campaignId])).body.result.scene).combat
          .effects[0]
      ).toEqual(effect);
    }
    const move = await command('action.use', {
      actionId: moveAction.id,
      targeting: { origin: { x: 17.5, y: 0, z: 7.5 } },
    });
    expect(move.status).toBe(200);
    const moved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(moved.combat.effects[0]).toMatchObject({
      locationId: sourceLocation,
      mapId: 'map-main',
      remainingTurns: effect.remainingTurns,
    });
    expect(position(moved.combat.effects[0])).toEqual({ x: 17.5, y: 0, z: 7.5 });
    if (kind === 'area')
      expect(moved.combat.effects[0].area.direction).toEqual(effect.area.direction);
    const otherLocalView = await player.request('playerState', [
      { observerTokenId: 'token-2', presentationVersion: 1 },
    ]);
    const otherLocalCaster = otherLocalView.body.result.gameplay.ownedTokens.find(
      ({ tokenId }) => tokenId === 'token-1'
    );
    expect(otherLocalCaster).toBeDefined();
    expect(otherLocalCaster.availableActions.some(({ id }) => id === moveAction.id)).toBe(false);
    expect((await command('action.undo', {})).status).toBe(200);
    const restored = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(restored.combat.effects[0]).toEqual(effect);
    expect((await door(false)).status).toBe(200);
    const closed = await state();
    expect(
      closed.body.result.gameplay.ownedTokens[0].availableActions.some(
        ({ id }) => id === moveAction.id
      )
    ).toBe(false);
    expect(JSON.stringify(closed.body.result)).not.toContain(roomId);
    expect(JSON.stringify(closed.body.result)).not.toContain(roomLocation);
    expect(
      (
        await command('action.use', {
          actionId: moveAction.id,
          targeting: { origin: { x: 17.5, y: 0, z: 7.5 } },
        })
      ).status
    ).not.toBe(200);
    expect((await door(true)).status).toBe(200);
    expect(
      (
        await command('action.use', {
          actionId: moveAction.id,
          targeting: { origin: { x: 17.5, y: 0, z: 7.5 } },
        })
      ).status
    ).toBe(200);
    const local = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene)
      .combat.effects[0];
    expect(
      (
        await command('action.use', {
          actionId: moveAction.id,
          targeting: { origin: { x: 22.5, y: 0, z: 7.5 }, connectedOrigin: true },
        })
      ).status
    ).toBe(200);
    const returned = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene)
      .combat.effects[0];
    expect(returned).toEqual(effect);
    expect((await command('action.undo', {})).status).toBe(200);
    expect(
      JSON.parse((await host.request('readScene', [campaignId])).body.result.scene).combat
        .effects[0]
    ).toEqual(local);
  },
  30000
);

test.each([
  ...['flight.drop', 'flight.lower'].flatMap((kind) =>
    ['clear', 'lower', 'middle'].map((occupied) => [kind, occupied, 0, false])
  ),
  ['flight.lower', 'lower', 5, false],
  ['flight.lower', 'lower', 10, false],
  ['flight.drop', 'clear', 0, true],
  ['flight.raise', 'clear', 10, false],
  ['flight.raise', 'middle', 10, false],
  ['flight.drop', 'clear', 0, false, true],
  ['flight.drop', 'upper', 0, false, true],
  ['flight.lower', 'clear', 0, false, true],
  ['flight.lower', 'upper', 0, false, true],
  ['flight.drop', 'clear', 0, false, true, true],
  ['flight.drop', 'lower', 0, false, true, true],
])(
  '%s through a physical shaft preserves safety with an occupant at %s, partial descent %s, damage %s, hatch %s, below %s',
  async (kind, occupied, partial, damage, hatch = false, below = false) => {
    let upperId;
    let lowerId;
    const { campaignId, player } = await table('2014', {
      characterUpdates: {
        hp: { max: 60, current: 60 },
        fallTraits: { flySpeed: 60, hover: true, featherFall: !damage },
      },
      npcUpdates: { conditions: ['invisible'] },
      sceneTransform: (source, library) => {
        const context = { ruleset: '2014', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.view.focusTokenId = null;
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        const plan = {
          version: 1,
          floors: [
            { id: 'lower', elevationFeet: 0 },
            { id: 'upper', elevationFeet: 10 },
            ...(occupied === 'middle' ? [{ id: 'middle', elevationFeet: 5 }] : []),
          ],
          areas: [
            { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
            { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
            ...(occupied === 'middle'
              ? [{ id: 'm', floorId: 'middle', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 }]
              : []),
          ],
          connections: (occupied === 'middle'
            ? [
                ['a', 'm'],
                ['m', 'b'],
              ]
            : [['a', 'b']]
          ).map((areas, index) => ({
            id: `shaft-${index}`,
            kind: hatch ? 'trap-door' : 'rope',
            ends: areas.map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
          })),
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
        });
        expect(prepared.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
        lowerId = prepared.areas[0].mapId;
        upperId = prepared.areas[1].mapId;
        const lower = prepared.scene.maps.find(({ id }) => id === lowerId);
        lower.originFeet.x += 50;
        lower.originFeet.z += 30;
        const upper = prepared.scene.maps.find(({ id }) => id === upperId);
        const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
        const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
        const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
        Object.assign(creatures[0], {
          mapId: upperId,
          gridX: 1,
          gridY: 1,
          pose: {
            kind: 'flight',
            world: { x, y: below ? -1.1 : kind === 'flight.raise' ? -1 : 1, z },
          },
        });
        Object.assign(creatures[1], {
          mapId:
            hatch && !below ? upperId : occupied === 'middle' ? prepared.areas[2].mapId : lowerId,
          gridX: occupied === 'clear' ? 2 : 1,
          gridY: occupied === 'clear' ? 2 : 1,
          pose: {
            kind: occupied === 'middle' ? 'flight' : 'ground',
            world:
              occupied === 'middle'
                ? { x, y: 1, z }
                : occupied === 'lower' || occupied === 'upper'
                  ? { x, y: 0, z }
                  : { x: 2.5, y: 0, z: 2.5 },
          },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const before = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(before.body.error).toBeUndefined();
    expect(before.status).toBe(200);
    const publicContent = JSON.stringify({
      publicScene: before.body.result.publicScene,
      view: before.body.result.view,
      records: before.body.result.records,
    });
    expect(publicContent).not.toContain('DM SECRET NOTES');
    if (!hatch) expect(publicContent).not.toContain('Private NPC');
    if (kind === 'flight.drop')
      expect(before.body.result.gameplay.ownedTokens[0].availability[kind].allowed).toBe(
        occupied === 'clear'
      );
    const savedBefore = (await host.request('readScene', [campaignId])).body.result;
    const command = {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind,
      payload:
        kind === 'flight.drop' ? { useSlowFall: false } : { feet: partial || (hatch ? 5 : 15) },
    };
    const dropped = damage
      ? await settleFallCommand(player, campaignId, command)
      : await player.request('playerCommand', [campaignId, command]);
    if (occupied !== 'clear' && (!partial || kind === 'flight.raise')) {
      expect(dropped.status).toBe(422);
      expect(dropped.body.error).toMatch(/landing/i);
      expect(JSON.stringify(dropped.body)).not.toContain('Private NPC');
      expect((await host.request('readScene', [campaignId])).body.result).toEqual(savedBefore);
      const after = await player.request('playerState', [
        { observerTokenId: 'token-1', presentationVersion: 1 },
      ]);
      expect(after.body.result.publicScene.assets.maps[0].id).toBe(upperId);
    } else {
      expect(dropped.body.error).toBeUndefined();
      expect(dropped.status).toBe(200);
      if (kind === 'flight.drop') {
        expect(dropped.body.result.receipt.distanceFeet).toBe(below ? 4.5 : hatch ? 5 : 15);
        if (damage) {
          expect(dropped.body.result.receipt.result).toMatchObject({
            rawDamage: dropped.body.result.receipt.roll.total,
            prone: true,
          });
          expect(dropped.body.result.receipt.roll).toMatchObject({
            mapId: lowerId,
            expression: '1d6',
            physical: true,
          });
        } else expect(dropped.body.result.receipt.result.damage).toBe(0);
      } else expect(dropped.body.result.receipt.costFeet).toBe(partial || (hatch ? 5 : 15));
      const after = await player.request('playerState', [
        { observerTokenId: 'token-1', presentationVersion: 1 },
      ]);
      expect(after.body.result.publicScene.assets.maps[0].id).toBe(
        partial || (hatch && !below) ? upperId : lowerId
      );
      const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
      expect(saved.creatures.find(({ id }) => id === 'token-1')).toMatchObject({
        mapId: partial || (hatch && !below) ? upperId : lowerId,
        pose: { kind: partial ? 'flight' : 'ground' },
      });
      if (hatch && !below)
        expect(saved.creatures.find(({ id }) => id === 'token-1').pose.surfaceId).toMatch(
          /^hatch:/
        );
    }
  },
  30000
);

test.each([
  { label: 'a sighted observer', conditions: [], visible: true },
  { label: 'a blinded observer', conditions: ['blinded'], visible: false },
])(
  'an open planned doorway respects visibility for $label',
  async ({ conditions, visible }) => {
    let roomId;
    let doorId;
    const { campaignId, player } = await table('2024', {
      conditions,
      sceneTransform: (source, library) => {
        const context = { ruleset: '2024', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        original.view.focusTokenId = null;
        const plan = {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [
            { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
            {
              id: 'secret',
              name: 'SECRET ROOM',
              floorId: 'floor',
              xFeet: 35,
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
                { areaId: 'secret', side: 'west', offsetFeet: 5 },
              ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
        });
        roomId = prepared.areas[1].mapId;
        doorId = prepared.connections[0].passageId;
        prepared.scene.maps.find(({ id }) => id === roomId).terrain.sightBounds = [
          { min: { x: 2.4, y: 0, z: 2 }, max: { x: 2.6, y: 2, z: 4 } },
        ];
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: 3,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
        });
        Object.assign(creatures[1], {
          mapId: roomId,
          gridX: 1,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
        });
        creatures.push({
          ...structuredClone(creatures[1]),
          id: 'token-3',
          instanceNumber: 3,
          characterId: null,
          name: 'HIDDEN NPC',
          nameMode: 'custom',
          movement: { mode: 'walk', type: 'default', speed: 30 },
          gridX: 3,
          gridY: 3,
          pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 3.5 } },
        });
        creatures.push({
          ...structuredClone(creatures[2]),
          id: 'token-4',
          instanceNumber: 4,
          name: 'INVISIBLE NPC',
          conditions: ['invisible'],
          gridX: 2,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.tokenCounters = { nextId: 4, types: [['mannequin', 4]] };
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const state = () =>
      player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
    const before = await state();
    expect(before.status).toBe(200);
    expect(before.body.result.publicScene.glimpses ?? []).toEqual([]);
    expect(JSON.stringify(before.body.result)).not.toContain(roomId);
    const change = (snapshot, open) =>
      player.request('doorState', [
        campaignId,
        {
          doorId,
          open,
          sceneRevision: snapshot.body.result.sceneRevision,
          observerTokenId: 'token-1',
        },
      ]);
    expect((await change(before, true)).status).toBe(200);
    const opened = await state();
    expect(opened.status).toBe(200);
    validatePlayerState(opened.body.result);
    const glimpses = opened.body.result.publicScene.glimpses ?? [];
    expect(glimpses).toHaveLength(visible ? 1 : 0);
    if (visible) {
      expect(glimpses[0].positions.length).toBeGreaterThan(0);
      expect(glimpses[0].actors.map(({ id }) => id)).toEqual(['token-2']);
    }
    const payload = JSON.stringify(opened.body.result);
    expect(payload).not.toContain(roomId);
    expect(payload).not.toMatch(/SECRET ROOM|HIDDEN NPC|INVISIBLE NPC|DM SECRET NOTES/);
    expect((await change(opened, false)).status).toBe(200);
    expect((await state()).body.result.publicScene.glimpses ?? []).toEqual([]);
  },
  30000
);

test.each([
  { label: 'visible', conditions: [], npcUpdates: {}, allowed: true },
  { label: 'blinded observer', conditions: ['blinded'], npcUpdates: {}, allowed: false },
  {
    label: 'invisible target',
    conditions: [],
    npcUpdates: { conditions: ['invisible'] },
    allowed: false,
  },
  {
    label: 'a willing spell recipient',
    conditions: [],
    npcUpdates: {},
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fly'],
    allowed: true,
    flight: true,
  },
])(
  'connected-room targeting respects $label',
  async ({ conditions, npcUpdates, characterUpdates, spells, allowed, flight }) => {
    let roomId;
    let doorId;
    const { campaignId, player } = await table('2024', {
      conditions,
      npcUpdates,
      characterUpdates,
      spells,
      sceneTransform: (source, library) => {
        const context = { ruleset: '2024', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        original.view.focusTokenId = null;
        const plan = {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [
            { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
            {
              id: 'private',
              name: 'SECRET TARGET ROOM',
              floorId: 'floor',
              xFeet: 35,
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
                { areaId: 'private', side: 'west', offsetFeet: 5 },
              ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
        });
        roomId = prepared.areas[1].mapId;
        doorId = prepared.connections[0].passageId;
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: 3,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
        });
        Object.assign(creatures[1], {
          mapId: roomId,
          gridX: 0,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
        });
        creatures.push({
          ...structuredClone(creatures[1]),
          id: 'token-3',
          instanceNumber: 3,
          characterId: null,
          name: 'Distant creature',
          nameMode: 'custom',
          movement: { mode: 'walk', type: 'default', speed: 30 },
          gridX: 3,
          pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.tokenCounters = { nextId: 3, types: [['mannequin', 3]] };
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const state = () =>
      player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
    const attack = (snapshot, tokenId) =>
      player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: snapshot.body.result.sceneRevision,
          charactersRevision: snapshot.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'action.use',
          payload: {
            actionId: 'attack:unarmed',
            choice: {},
            targeting: { targets: [{ tokenId, count: 1 }] },
          },
        },
      ]);
    const closed = await state();
    expect(closed.body.result.publicScene.glimpses ?? []).toEqual([]);
    expect((await attack(closed, 'token-2')).status).not.toBe(200);
    expect(
      (
        await player.request('doorState', [
          campaignId,
          {
            doorId,
            open: true,
            sceneRevision: closed.body.result.sceneRevision,
            observerTokenId: 'token-1',
          },
        ])
      ).status
    ).toBe(200);
    const opened = await state();
    const glimpseActors = (opened.body.result.publicScene.glimpses || []).flatMap(
      ({ actors }) => actors
    );
    expect(JSON.stringify(opened.body.result)).not.toMatch(
      new RegExp(`${roomId}|SECRET TARGET ROOM|DM SECRET NOTES`)
    );
    if (!allowed) {
      expect(glimpseActors.map(({ id }) => id)).not.toContain('token-2');
      expect(opened.body.result.gameplay.ownedTokens[0].availableActions).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'attack:unarmed' })])
      );
      expect((await attack(opened, 'token-2')).status).not.toBe(200);
      return;
    }
    expect(glimpseActors.map(({ id }) => id)).toEqual(
      expect.arrayContaining(['token-2', 'token-3'])
    );
    expect(opened.body.result.gameplay.ownedTokens[0].availableActions).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'attack:unarmed' })])
    );
    if (flight) {
      const spell = opened.body.result.gameplay.ownedTokens[0].availableActions.find(
        ({ targeting }) => targeting?.flightGrant
      );
      expect(spell).toBeDefined();
      const cast = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: opened.body.result.sceneRevision,
          charactersRevision: opened.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'action.use',
          payload: {
            actionId: spell.id,
            choice: { slotLevel: 3 },
            targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
          },
        },
      ]);
      expect(cast.body.error).toBeUndefined();
      expect(cast.status).toBe(200);
      const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
      expect(saved.combat.effects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'flight', targetTokenIds: ['token-2'] }),
        ])
      );
      expect(saved.creatures.find(({ id }) => id === 'token-2').mapId).toBe(roomId);
      return;
    }
    expect((await attack(opened, 'token-3')).status).not.toBe(200);
    let result;
    for (let attempt = 0; attempt < 8; attempt++) {
      const snapshot = await state();
      result = await attack(snapshot, 'token-2');
      expect(result.status).toBe(200);
      if (!result.body.result.receipt.rerollRequired) break;
    }
    expect(result.body.result.receipt.rerollRequired).not.toBe(true);
    const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(saved.creatures.find(({ id }) => id === 'token-2').mapId).toBe(roomId);
    expect(saved.combat.states[0].budget.actions).toBe(0);
  },
  30000
);

test.each([
  {
    label: 'an open doorway',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    hit: true,
  },
  {
    label: 'a closed doorway',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: false,
    hit: false,
  },
  {
    label: 'total cover',
    ruleset: '2024',
    spellEntry: 'spell:shatter',
    spellLabel: 'Shatter',
    slotLevel: 2,
    open: true,
    blocked: true,
    hit: false,
  },
  {
    label: 'a blinded caster and open doorway',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    blinded: true,
    hit: true,
  },
  {
    label: 'an origin on visible ground in an open connected room',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    remoteOrigin: true,
    hit: true,
  },
  {
    label: 'a connected origin with independently rotated map coordinates',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    remoteOrigin: true,
    rotated: true,
    hit: true,
  },
  {
    label: 'a rotated connected-room destination beyond a closed doorway',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: false,
    remoteOrigin: true,
    rotated: true,
    accepted: false,
  },
  {
    label: 'a rotated connected-room destination hidden by total cover',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    blocked: true,
    remoteOrigin: true,
    rotated: true,
    accepted: false,
  },
  {
    label: 'a destination beyond a closed doorway',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: false,
    remoteOrigin: true,
    accepted: false,
  },
  {
    label: 'a destination hidden by total cover',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    blocked: true,
    remoteOrigin: true,
    accepted: false,
  },
  {
    label: 'a floating destination in a connected room',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    remoteOrigin: true,
    originY: 3,
    accepted: false,
  },
  {
    label: 'a connected-room destination while blinded',
    ruleset: '2014',
    spellEntry: 'spell:fireball',
    spellLabel: 'Fireball',
    slotLevel: 3,
    open: true,
    blinded: true,
    remoteOrigin: true,
    accepted: false,
  },
])(
  'an area spell respects $label without revealing unseen creatures',
  async ({
    ruleset,
    spellEntry,
    spellLabel,
    slotLevel,
    open,
    blocked,
    blinded,
    hit,
    remoteOrigin = false,
    accepted = true,
    originY = 0,
    rotated = false,
  }) => {
    let roomId;
    let doorId;
    const { campaignId, player } = await table(ruleset, {
      characterUpdates: { classId: 'wizard', level: 5 },
      conditions: blinded ? ['blinded'] : [],
      npcUpdates: { conditions: ['invisible'] },
      spells: [spellEntry],
      sceneTransform: (source, library) => {
        const context = { ruleset, library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        original.view.focusTokenId = null;
        const plan = {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [
            { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
            {
              id: 'private',
              name: 'PRIVATE AREA ROOM',
              floorId: 'floor',
              xFeet: 35,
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
                { areaId: 'private', side: 'west', offsetFeet: 5 },
              ],
            },
          ],
        };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
        });
        roomId = prepared.areas[1].mapId;
        doorId = prepared.connections[0].passageId;
        if (rotated) {
          delete prepared.scene.interiorLayouts;
          // Detached rotated rooms use local walls, not axis-aligned planned exterior walls.
          const localWallPlan = {
            ...plan,
            areas: plan.areas.map((area) => ({
              ...area,
              shape: {
                parts: [
                  {
                    kind: 'rectangle',
                    xFeet: 0,
                    zFeet: 0,
                    widthFeet: area.widthFeet,
                    depthFeet: area.depthFeet,
                  },
                ],
              },
            })),
          };
          for (const { areaId, mapId } of prepared.areas) {
            const map = prepared.scene.maps.find(({ id }) => id === mapId);
            map.terrain.geometry = createShapedInteriorAreaWalls(localWallPlan, areaId, {
              biomeKey: 'dungeon',
            });
            delete map.grid.exteriorWalls;
            delete map.grid.interiorMask;
          }
          Object.assign(
            prepared.scene.maps.find(({ id }) => id === 'map-main'),
            {
              originFeet: { x: 100, y: 0, z: 30 },
              quarterTurns: 1,
            }
          );
          Object.assign(
            prepared.scene.maps.find(({ id }) => id === roomId),
            {
              originFeet: { x: -40, y: 0, z: 80 },
              quarterTurns: 3,
            }
          );
        }
        if (blocked)
          prepared.scene.maps.find(({ id }) => id === roomId).terrain.sightBounds = [
            { min: { x: 0.1, y: 0, z: 1 }, max: { x: 0.2, y: 2, z: 2 } },
          ];
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: 3,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
        });
        Object.assign(creatures[1], {
          mapId: roomId,
          gridX: 0,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const state = () =>
      player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
    const closed = await state();
    if (closed.status !== 200) throw new Error(JSON.stringify(closed.body));
    if (open)
      expect(
        (
          await player.request('doorState', [
            campaignId,
            {
              doorId,
              open: true,
              sceneRevision: closed.body.result.sceneRevision,
              observerTokenId: 'token-1',
            },
          ])
        ).status
      ).toBe(200);
    const opened = await state();
    const spell = opened.body.result.gameplay.ownedTokens[0].availableActions.find(
      ({ label }) => label === spellLabel
    );
    expect(spell).toBeDefined();
    let cast;
    for (let attempt = 0; attempt < 8; attempt++) {
      const snapshot = await state();
      cast = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: snapshot.body.result.sceneRevision,
          charactersRevision: snapshot.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'action.use',
          payload: {
            actionId: spell.id,
            choice: { slotLevel },
            targeting: {
              origin: rotated
                ? { x: 92.5, y: originY, z: 52.5 }
                : { x: remoteOrigin ? 22.5 : 17.5, y: originY, z: 7.5 },
              ...(remoteOrigin ? { connectedOrigin: true } : {}),
            },
          },
        },
      ]);
      if (!accepted) {
        expect(cast.status).toBe(400);
        if (rotated)
          expect(cast.body.error).toBe('Choose a visible connected-room floor destination');
        const after = await state();
        expect(after.body.result.sceneRevision).toBe(snapshot.body.result.sceneRevision);
        const wire = JSON.stringify({ cast: cast.body, state: after.body });
        expect(wire).not.toContain(roomId);
        expect(wire).not.toContain('PRIVATE AREA ROOM');
        return;
      }
      expect(cast.status).toBe(200);
      if (!cast.body.result.receipt.rerollRequired) break;
    }
    expect(cast.body.result.receipt.rerollRequired).not.toBe(true);
    const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    const history = saved.combat.histories.flatMap(({ entries }) => entries);
    const use = history.find(({ id }) => id === spell.id);
    expect(use.targetingSelection.targets.some(({ tokenId }) => tokenId === 'token-2')).toBe(hit);
    if (remoteOrigin)
      expect(use.targetingSelection.targets.some(({ tokenId }) => tokenId === 'token-1')).toBe(
        true
      );
    const playerWire = JSON.stringify({ cast: cast.body, state: (await state()).body });
    expect(playerWire).not.toContain(roomId);
    expect(playerWire).not.toContain('PRIVATE AREA ROOM');
    expect(playerWire).not.toContain('Private NPC');
    expect(playerWire).not.toContain('DM SECRET NOTES');
    if (remoteOrigin) {
      const snapshot = await state();
      const undo = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: snapshot.body.result.sceneRevision,
          charactersRevision: snapshot.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'action.undo',
          payload: {},
        },
      ]);
      expect(undo.status).toBe(200);
      const restored = JSON.parse(
        (await host.request('readScene', [campaignId])).body.result.scene
      );
      expect(
        restored.combat.histories
          .flatMap(({ entries }) => entries)
          .find(({ sequence }) => sequence === use.sequence).undone
      ).toBe(true);
      expect(restored.combat.states[0].budget.actions).toBe(1);
    }
  },
  30000
);

test.each(['dungeon', 'cavern'])(
  'a player sees through multiple open planned %s rooms without exposing blocked rooms',
  async (biomeKey) => {
    let thirdMapId;
    let farMapId;
    let secondDoorId;
    let middleMapId;
    const { campaignId, player } = await table('2024', {
      sceneTransform: (source, library) => {
        const context = { ruleset: '2024', library };
        const original = CampaignWorld.fromScene(source, context).save();
        const creatures = original.creatures;
        const combat = original.combat;
        original.creatures = [];
        original.view.focusTokenId = null;
        original.combat = {
          version: 1,
          active: false,
          turn: 0,
          activeTokenId: null,
          states: [],
          histories: [],
        };
        const plan = {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [
            { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
            { id: 'middle', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
            {
              id: 'third',
              floorId: 'floor',
              xFeet: 70,
              zFeet: 0,
              widthFeet: 20,
              depthFeet: 20,
            },
            {
              id: 'far',
              name: 'SECRET FAR ROOM',
              floorId: 'floor',
              xFeet: 105,
              zFeet: 0,
              widthFeet: 20,
              depthFeet: 20,
            },
          ],
          connections: [
            {
              id: 'first-door',
              kind: 'door',
              ends: [
                { areaId: 'entry', side: 'east', offsetFeet: 5 },
                { areaId: 'middle', side: 'west', offsetFeet: 5 },
              ],
            },
            {
              id: 'second-door',
              kind: 'door',
              ends: [
                { areaId: 'middle', side: 'east', offsetFeet: 5 },
                { areaId: 'third', side: 'west', offsetFeet: 5 },
              ],
            },
            {
              id: 'third-door',
              kind: 'door',
              ends: [
                { areaId: 'third', side: 'east', offsetFeet: 5 },
                { areaId: 'far', side: 'west', offsetFeet: 5 },
              ],
            },
          ],
        };
        if (biomeKey === 'cavern')
          for (const area of plan.areas)
            area.shape = {
              parts: [
                {
                  kind: 'rectangle',
                  xFeet: 0,
                  zFeet: 0,
                  widthFeet: area.widthFeet,
                  depthFeet: area.depthFeet,
                },
              ],
            };
        const prepared = prepareDungeonInteriorScene(original, context, plan, {
          mapId: 'map-main',
          seed: 42,
          biomeKey,
        });
        middleMapId = prepared.areas.find(({ areaId }) => areaId === 'middle').mapId;
        thirdMapId = prepared.areas.find(({ areaId }) => areaId === 'third').mapId;
        farMapId = prepared.areas.find(({ areaId }) => areaId === 'far').mapId;
        secondDoorId = prepared.connections.find(
          ({ connectionId }) => connectionId === 'second-door'
        ).passageId;
        for (const passage of prepared.scene.logicalPassages) passage.open = true;
        const heightAt = (mapId, gridX, gridY) => {
          const terrain = prepared.scene.maps.find(({ id }) => id === mapId).terrain;
          return terrain.heights[gridY][gridX] * terrain.worldElevationUnit;
        };
        Object.assign(creatures[0], {
          mapId: 'map-main',
          gridX: 2,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 2.5, y: heightAt('map-main', 2, 1), z: 1.5 } },
        });
        Object.assign(creatures[1], {
          mapId: farMapId,
          gridX: 1,
          gridY: 1,
          pose: { kind: 'ground', world: { x: 1.5, y: heightAt(farMapId, 1, 1), z: 1.5 } },
        });
        prepared.scene.creatures = creatures;
        prepared.scene.combat = combat;
        return prepared.scene;
      },
    });
    const state = () =>
      player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
    const visible = await state();
    expect(visible.status).toBe(200);
    validatePlayerState(visible.body.result);
    expect(
      visible.body.result.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id))
    ).toContain('token-2');
    expect(JSON.stringify(visible.body.result)).not.toMatch(
      new RegExp(`${middleMapId}|${thirdMapId}|${farMapId}|SECRET FAR ROOM|DM SECRET NOTES`)
    );
    const update = async (change) => {
      const saved = (await host.request('readCharacters', [campaignId])).body.result;
      const scene = JSON.parse(saved.scene);
      change(scene);
      const committed = await host.request('commitScene', [
        campaignId,
        {
          ruleset: '2024',
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(scene),
        },
      ]);
      expect(committed.status).toBe(200);
    };
    await update((scene) => {
      scene.logicalPassages.find(({ id }) => id === secondDoorId).open = false;
    });
    const closed = await state();
    expect(closed.status).toBe(200);
    expect(JSON.stringify(closed.body.result)).not.toContain('Private NPC');
    expect(JSON.stringify(closed.body.result)).not.toContain(farMapId);
    await update((scene) => {
      scene.logicalPassages.find(({ id }) => id === secondDoorId).open = true;
      const terrain = scene.maps.find(({ id }) => id === middleMapId).terrain;
      const floor = terrain.heights[1][2] * terrain.worldElevationUnit;
      terrain.sightBounds = [
        { min: { x: 1.9, y: floor, z: 0 }, max: { x: 2.1, y: floor + 2, z: 4 } },
      ];
    });
    const blocked = await state();
    expect(blocked.status).toBe(200);
    expect(JSON.stringify(blocked.body.result)).not.toContain('Private NPC');
    expect(JSON.stringify(blocked.body.result)).not.toContain(farMapId);
  },
  30000
);

test.each([
  'source-cave-stalagmite',
  'source-cave-column',
  'mushroom-glow',
  'mushroom-giant-cap',
  'pure-poly-grass-01',
  'pure-poly-pebbles-01',
  'pure-poly-money-bag-gems-red',
  'pure-poly-ingot-gold',
])('a player can move through decorative %s scenery', async (modelKey) => {
  const { campaignId, player } = await table('2024', {
    sceneTransform: (scene) => {
      scene.terrain.placeables.push({
        type: 'plant',
        placeableId: modelKey,
        variantKey: modelKey,
        modelKey,
        gridX: 2,
        gridY: 1,
        biomeKey: modelKey.startsWith('mushroom-')
          ? 'fungalGrove'
          : modelKey.startsWith('pure-poly-grass-')
            ? 'grassland'
            : 'cavern',
        persistedScale: { x: 1, y: 1, z: 1 },
      });
      scene.terrain.sightBounds = [];
      return scene;
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(before.body.error).toBeUndefined();
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt.placement).toMatchObject({
    mapId: 'map-main',
    gridX: 2,
    gridY: 1,
  });
});

test.each([
  ['clear floor beside furniture', null, 200],
  ['a solid part away from its interaction anchor', { id: 'terrain', x: 11.25, y: 0, z: 6 }, 422],
  ['the registered furniture interaction', { id: 'terrain', x: 11, y: 0, z: 6 }, 200],
  ['a chair beside another blocking chair', { id: 'terrain', x: 11, y: 0, z: 6 }, 200, true],
])(
  'measured furniture permits %s without blocking its entire tile',
  async (_label, surface, status, blockExit = false) => {
    const { campaignId, player } = await table('2024', {
      sceneTransform: (scene) => {
        scene.terrain.placeables.push({
          type: 'structure',
          modelKey: 'hearthfold-cottage-chair',
          gridX: 2,
          gridY: 1,
          gridOffsetX: -0.3,
          gridOffsetY: -0.3,
          angleRadians: 0,
          persistedScale: { x: 1, y: 1, z: 1 },
        });
        scene.terrain.coverBounds = [
          {
            min: { x: 2.1, y: 0, z: 1.1 },
            max: { x: 2.3, y: 0.6, z: 1.3 },
          },
        ];
        scene.terrain.sceneryVisibility = {
          version: 2,
          sightOwners: [],
          models: [
            {
              modelKey: 'hearthfold-cottage-chair',
              supportMinY: 0,
              bounds: { min: { x: -0.1, y: 0, z: -0.1 }, max: { x: 0.1, y: 0.6, z: 0.1 } },
            },
          ],
        };
        if (blockExit) {
          scene.terrain.placeables.push({
            ...scene.terrain.placeables.at(-1),
            gridX: 2,
            gridY: 2,
            gridOffsetX: 0,
            gridOffsetY: 0,
          });
          scene.terrain.coverBounds.push({
            min: { x: 2.4, y: 0, z: 2.4 },
            max: { x: 2.6, y: 0.6, z: 2.6 },
          });
        }
        return scene;
      },
    });
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: {
          target: { mapId: 'map-main', gridX: 2, gridY: 1, ...(surface ? { surface } : {}) },
        },
      },
    ]);
    expect(moved.status).toBe(status);
    if (surface && status === 200) {
      expect(moved.body.result.receipt.placement.pose.world).toEqual({ x: 2.2, y: 0, z: 1.2 });
      const seated = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
      const savedBeforeDeparture = (await host.request('readScene', [campaignId])).body.result;
      const departed = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: seated.body.result.sceneRevision,
          charactersRevision: seated.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'move',
          payload: {
            target: {
              mapId: 'map-main',
              gridX: 2,
              gridY: 2,
              surface: { id: 'terrain', x: 12.6, y: 0, z: 12.5 },
            },
          },
        },
      ]);
      expect(departed.status).toBe(blockExit ? 422 : 200);
      if (blockExit)
        expect((await host.request('readScene', [campaignId])).body.result).toEqual(
          savedBeforeDeparture
        );
      else expect(departed.body.result.receipt.placement).toMatchObject({ gridX: 2, gridY: 2 });
    }
  }
);

test.each([
  ['source-cave-stalagmite', 'source-cave-stalagmite', 200],
  ['mushroom-giant-cap', 'mushroom-giant-cap', 200],
  ['pure-poly-grass-01', 'pure-poly-grass-01', 200],
  ['pure-poly-pebbles-01', 'pure-poly-pebbles-01', 200],
  ['pure-poly-money-bag-gems-red', 'pure-poly-money-bag-gems-red', 200],
  ['tree-green-deciduous', 'common-broadleaf-1', 422],
])('flying movement respects the solidity of %s', async (placeableId, modelKey, status) => {
  const { campaignId, player } = await table('2024', {
    flightHeightFeet: 5,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
    sceneTransform: (scene) => {
      scene.terrain.placeables.push({
        type: 'plant',
        placeableId,
        variantKey: placeableId,
        modelKey,
        gridX: 2,
        gridY: 1,
        persistedScale: { x: 1, y: 1, z: 1 },
      });
      scene.terrain.sightBounds = [];
      return scene;
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(before.body.error).toBeUndefined();
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(status);
  if (status === 200) expect(moved.body.result.receipt.placement.gridX).toBe(2);
});

test('ordinary tree placeables still block ground movement', async () => {
  const { campaignId, player } = await table('2024', {
    sceneTransform: (scene) => {
      scene.terrain.placeables.push({
        type: 'plant',
        placeableId: 'tree-green-deciduous',
        modelKey: 'common-broadleaf-1',
        gridX: 2,
        gridY: 1,
        persistedScale: { x: 1, y: 1, z: 1 },
      });
      scene.terrain.sightBounds = [];
      return scene;
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(before.body.error).toBeUndefined();
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(422);
});

test.each([2, 42])(
  'an authorized player can walk through a generated Dungeon doorway for seed %i',
  async (seed) => {
    const cols = 18;
    const rows = 18;
    const layout = createDungeonLayout({ cols, rows, seed, roomCount: 6 });
    const doorway = layout.structures.find(
      (structure) => structure.opening && structure.name.endsWith('Room Doorway')
    );
    const normal = { x: -Math.sin(doorway.angleRadians), z: Math.cos(doorway.angleRadians) };
    const cell = (direction) => ({
      gridX: Math.floor((doorway.xFeet + direction * normal.x * 2.5) / 5),
      gridY: Math.floor((doorway.zFeet + direction * normal.z * 2.5) / 5),
    });
    const start = cell(-1);
    const target = cell(1);
    const npcPosition = [start, target].some(({ gridX, gridY }) => gridX === 0 && gridY === 0)
      ? { gridX: cols - 1, gridY: rows - 1 }
      : { gridX: 0, gridY: 0 };
    const engine = new TerrainEngine(cols, rows);
    engine.generateBiomeElevation('dungeon', { seed, dungeonRoomCount: 6 });
    const { campaignId, player } = await table('2024', {
      gridSize: cols,
      heroPosition: start,
      npcPosition,
      sceneTransform: (scene) => {
        scene.version = 2;
        scene.terrain.biome = 'dungeon';
        scene.terrain.geometry = engine.geometry.save();
        return scene;
      },
    });
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: { target: { mapId: 'map-main', ...target } },
      },
    ]);
    expect(moved.status).toBe(200);
    expect(moved.body.result.receipt).toMatchObject({
      kind: 'move',
      costFeet: 5,
      placement: target,
    });
  },
  30000
);

test('an approved player route faces each segment in the direction of travel', async () => {
  const { campaignId, player } = await table('2024', {
    gridSize: 6,
    activeTurn: false,
    npcPosition: { gridX: 5, gridY: 5 },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 3, gridY: 2 } },
    },
  ]);
  expect(moved.status).toBe(200);
  let previous = moved.body.result.receipt.motion.from;
  expect(moved.body.result.receipt.motion.route.length).toBeGreaterThan(1);
  for (const point of moved.body.result.receipt.motion.route) {
    const dx = point.pose.world.x - previous.pose.world.x;
    const dz = point.pose.world.z - previous.pose.world.z;
    expect(point.facingAngle).toBeCloseTo(
      Math.hypot(dx, dz) > 1e-6 ? facingAngleFromDirection(dx, dz) : previous.facingAngle
    );
    previous = point;
  }
}, 30000);

test.each([
  ['2014', 'spell:enlarge-reduce', 'enlarge', 2],
  ['2024', 'spell:enlargereduce', 'reduce', 0.5],
])(
  '%s %s projects the %s recipient size without exposing its private character',
  async (ruleset, entryId, variant, multiplier) => {
    const { campaignId, player } = await table(ruleset, {
      characterUpdates: { classId: 'wizard', level: 5 },
      spells: [entryId],
    });
    const before = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    const own = JSON.parse(
      before.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.'))
        .value
    );
    const cast = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: `spell:${own.spells[0].id}`,
          choice: { slotLevel: 2, variant },
          targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
        },
      },
    ]);
    expect(cast.body.error).toBeUndefined();
    expect(cast.status).toBe(200);
    const after = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(validatePlayerState(after.body.result)).toBe(after.body.result);
    expect(
      after.body.result.publicScene.actors.find((actor) => actor.id === 'token-2')
    ).toMatchObject({
      characterId: null,
      sizeMultiplier: multiplier,
    });
    expect(JSON.stringify(after.body.result)).not.toContain('DM SECRET NOTES');
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(canonical.combat.effects[0]).toMatchObject({
      targetTokenIds: ['token-2'],
      sizeChange: { multiplier },
    });
    expect(canonical.combat.states[0].budget.actions).toBe(0);
  },
  30000
);

test.each(['2014', '2024'])(
  'multiplayer regression: DM switching to freeplay enables assigned movement with a fresh per-route budget (%s)',
  async (ruleset) => {
    const { campaignId, player } = await table(ruleset);
    const saved = await host.request('readCharacters', [campaignId]);
    const scene = JSON.parse(saved.body.result.scene);
    scene.combat = {
      ...scene.combat,
      active: false,
      activeTokenId: null,
      states: [],
    };
    delete scene.combat.weaponCarry;
    const switched = await host.request('commitScene', [
      campaignId,
      {
        ruleset,
        revision: saved.body.result.sceneRevision,
        charactersRevision: saved.body.result.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    expect(switched.status).toBe(200);
    for (const gridX of [2, 3]) {
      const before = await player.request('playerState', [
        { observerTokenId: 'token-1', presentationVersion: 1 },
      ]);
      expect(before.status).toBe(200);
      expect(before.body.result.gameplay.turn).toBeNull();
      expect(before.body.result.gameplay.ownedTokens[0]).toMatchObject({
        availability: { move: { allowed: true } },
        movement: { spentFeet: 0, remainingFeet: 30, allowanceFeet: 30 },
      });
      const moved = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: before.body.result.sceneRevision,
          charactersRevision: before.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'move',
          payload: { target: { mapId: 'map-main', gridX, gridY: 1 } },
        },
      ]);
      expect(moved.status).toBe(200);
      expect(moved.body.result.receipt.costFeet).toBe(5);
      expect(moved.body.result.state.gameplay.ownedTokens[0].movement).toEqual({
        spentFeet: 0,
        remainingFeet: 30,
        allowanceFeet: 30,
      });
    }
  },
  30000
);

test('multiplayer regression: the DM receives the approved player route with the committed scene notice', async () => {
  const { campaignId, player } = await table();
  const events = await campaignEvents(host);
  try {
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const noticed = events.next('playerCommand');
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
      },
    ]);
    expect(moved.status).toBe(200);
    expect((await noticed).presentations).toContainEqual(
      expect.objectContaining({
        commandId: moved.body.result.commandId,
        tokenId: 'token-1',
        motion: moved.body.result.receipt.motion,
      })
    );
  } finally {
    events.close();
  }
}, 30000);

test('multiplayer committed spells present once to the DM and visible players without private action data', async () => {
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    gridSize: 12,
    npcPosition: { gridX: 2, gridY: 1 },
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:mage-hand'],
  });
  const saved = await host.request('readCharacters', [campaignId]);
  const otherCharacterId = JSON.parse(saved.body.result.scene).creatures.find(
    ({ id }) => id === 'token-2'
  ).characterId;
  const invitation = await host.request('createInvite', [campaignId, { name: 'Observer' }]);
  await host.request('assignCharacter', [
    campaignId,
    invitation.body.result.id,
    otherCharacterId,
    true,
  ]);
  const joined = await request(
    host.url + '/api/session/join',
    { invite: invitation.body.result.invite },
    { 'Content-Type': 'application/json' }
  );
  const second = participant(
    host.url,
    joined.headers['set-cookie'][0].split(';')[0],
    joined.body.csrf
  );
  const before = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  const observerBefore = await second.request('playerState', [
    { observerTokenId: 'token-2', presentationVersion: 1 },
  ]);
  const actionId = before.body.result.gameplay.ownedTokens[0].availableActions.find(
    ({ label }) => label === 'Mage Hand'
  ).id;
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'action.use',
    payload: { actionId, targeting: { origin: { x: 7.5, y: 0, z: 12.5 } } },
  };
  const events = await campaignEvents(host);
  try {
    const notice = events.next('playerCommand');
    const used = await player.request('playerCommand', [campaignId, command]);
    expect(used.status).toBe(200);
    expect(
      validatePlayerCommandResult(used.body.result, {
        cachedAssets: before.body.result.publicScene.assets,
      })
    ).toBe(used.body.result);
    const forged = JSON.parse(JSON.stringify(used.body.result));
    forged.receipt.visual = { actionId: 'action-cover', animationKey: 'actionCover' };
    expect(() =>
      validatePlayerCommandResult(forged, { cachedAssets: before.body.result.publicScene.assets })
    ).toThrow(/invalid visual/);
    const presentation = {
      commandId: command.commandId,
      tokenId: 'token-1',
      kind: 'emote',
      actionId: 'action-cast-quick',
      animationKey: 'actionCastQuick',
    };
    expect((await notice).presentations).toContainEqual(expect.objectContaining(presentation));
    const updated = await second.request('playerState', [
      {
        observerTokenId: 'token-2',
        presentationVersion: 1,
        sinceSceneRevision: observerBefore.body.result.sceneRevision,
      },
    ]);
    expect(updated.status).toBe(200);
    const visual = updated.body.result.publicScene.updates.find(
      ({ commandId }) => commandId === command.commandId
    );
    expect(visual).toMatchObject(presentation);
    expect(JSON.stringify(visual)).not.toContain(actionId);
    const retried = await player.request('playerCommand', [campaignId, command]);
    expect(retried.body.result.outcome).toBe('duplicate');
    const refreshed = await second.request('playerState', [
      {
        observerTokenId: 'token-2',
        presentationVersion: 1,
        sinceSceneRevision: updated.body.result.sceneRevision,
      },
    ]);
    expect(refreshed.body.result.publicScene.updates).toEqual([]);
  } finally {
    events.close();
  }
}, 30000);

test('multiplayer regression: a DM route reaches a viewing player without private movement budgets or sheet data', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  const saved = await host.request('readCharacters', [campaignId]);
  const scene = JSON.parse(saved.body.result.scene);
  const actor = scene.creatures.find(({ id }) => id === 'token-2');
  const from = {
    mapId: 'map-main',
    gridX: actor.gridX,
    gridY: actor.gridY,
    facingAngle: actor.facingAngle,
    pose: JSON.parse(JSON.stringify(actor.pose)),
  };
  actor.gridX = 3;
  actor.pose.world.x = 3.5;
  const destination = {
    ...from,
    gridX: actor.gridX,
    pose: actor.pose,
  };
  const presentation = {
    commandId: randomUUID(),
    tokenId: actor.id,
    kind: 'move',
    motion: { kind: 'walk', completed: true, from, route: [destination] },
  };
  const committed = await host.request('commitScene', [
    campaignId,
    {
      ruleset: scene.ruleset,
      revision: saved.body.result.sceneRevision,
      charactersRevision: saved.body.result.revision,
      scene: JSON.stringify(scene),
      presentations: [presentation],
    },
  ]);
  expect(committed.status).toBe(200);
  const updated = await player.request('playerState', [
    {
      observerTokenId: 'token-1',
      presentationVersion: 1,
      sinceSceneRevision: before.body.result.sceneRevision,
    },
  ]);
  expect(updated.status).toBe(200);
  const motion = updated.body.result.publicScene.updates.find(
    ({ tokenId }) => tokenId === actor.id
  );
  expect(motion).toMatchObject(presentation);
  expect(motion).not.toHaveProperty('budget');
  expect(motion).not.toHaveProperty('costFeet');
  expect(updated.body.result.gameplay.ownedTokens.map(({ tokenId }) => tokenId)).toEqual([
    'token-1',
  ]);
  expect(JSON.stringify(updated.body.result)).not.toContain('DM SECRET NOTES');
  expect(validatePlayerState(updated.body.result)).toBe(updated.body.result);
  const refreshed = await player.request('playerState', [
    {
      observerTokenId: 'token-1',
      presentationVersion: 1,
      sinceSceneRevision: updated.body.result.sceneRevision,
    },
  ]);
  expect(refreshed.body.result.publicScene.updates).toEqual([]);
}, 30000);

test('multiplayer regression: another player receives visible player movement without receiving its private budget', async () => {
  const { campaignId, player } = await table();
  const saved = await host.request('readCharacters', [campaignId]);
  const scene = JSON.parse(saved.body.result.scene);
  const otherCharacterId = scene.creatures.find(({ id }) => id === 'token-2').characterId;
  const invitation = await host.request('createInvite', [campaignId, { name: 'Other observer' }]);
  await host.request('assignCharacter', [
    campaignId,
    invitation.body.result.id,
    otherCharacterId,
    true,
  ]);
  const joined = await request(
    host.url + '/api/session/join',
    { invite: invitation.body.result.invite },
    { 'Content-Type': 'application/json' }
  );
  const second = participant(
    host.url,
    joined.headers['set-cookie'][0].split(';')[0],
    joined.body.csrf
  );
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  const updated = await second.request('playerState', [
    {
      observerTokenId: 'token-2',
      presentationVersion: 1,
      sinceSceneRevision: before.body.result.sceneRevision,
    },
  ]);
  expect(updated.status).toBe(200);
  const motion = updated.body.result.publicScene.updates.find(
    ({ tokenId }) => tokenId === 'token-1'
  );
  expect(motion?.motion).toEqual(moved.body.result.receipt.motion);
  expect(motion).not.toHaveProperty('budget');
  expect(motion).not.toHaveProperty('costFeet');
}, 30000);

test('multiplayer regression: a delayed client receives consecutive committed steps as one continuous route', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  let state = before.body.result;
  for (const gridX of [2, 3]) {
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: { target: { mapId: 'map-main', gridX, gridY: 1 } },
      },
    ]);
    expect(moved.status).toBe(200);
    state = moved.body.result.state;
  }
  const updated = await player.request('playerState', [
    {
      observerTokenId: 'token-1',
      presentationVersion: 1,
      sinceSceneRevision: before.body.result.sceneRevision,
    },
  ]);
  expect(updated.status).toBe(200);
  expect(updated.body.result.publicScene.updates).toHaveLength(1);
  const motion = updated.body.result.publicScene.updates[0];
  expect(motion.motion.from.gridX).toBe(1);
  expect(motion.motion.route.map(({ gridX }) => gridX)).toEqual([2, 3]);
  expect(motion.costFeet).toBe(10);
  expect(motion.budget.movementRemainingFeet).toBe(20);
}, 30000);

test('multiplayer regression: invalid DM motion metadata is rejected before any canonical scene write', async () => {
  const { campaignId } = await table();
  const saved = await host.request('readCharacters', [campaignId]);
  const scene = JSON.parse(saved.body.result.scene);
  const actor = scene.creatures[0];
  const from = {
    mapId: 'map-main',
    gridX: actor.gridX,
    gridY: actor.gridY,
    facingAngle: actor.facingAngle,
    pose: JSON.parse(JSON.stringify(actor.pose)),
  };
  actor.gridX = 2;
  actor.pose.world.x = 2.5;
  const presentation = {
    commandId: randomUUID(),
    tokenId: actor.id,
    kind: 'move',
    motion: {
      kind: 'walk',
      completed: true,
      from,
      route: [{ ...from, gridX: 2, pose: actor.pose }],
    },
  };
  const before = await host.request('readScene', [campaignId]);
  for (const corrupt of [
    (entry) => {
      entry.motion.from.pose.world.x = 4.5;
    },
    (entry) => {
      entry.motion.route[0].pose.world.x = 3.5;
    },
    (entry) => {
      entry.motion.route[0].mapId = 'unknown-map';
    },
    (entry) => {
      entry.motion.continuing = 'yes';
    },
    (entry) => {
      entry.budget = { movementRemainingFeet: 10000 };
    },
  ]) {
    const invalid = JSON.parse(JSON.stringify(presentation));
    corrupt(invalid);
    const rejected = await host.request('commitScene', [
      campaignId,
      {
        ruleset: scene.ruleset,
        revision: saved.body.result.sceneRevision,
        charactersRevision: saved.body.result.revision,
        scene: JSON.stringify(scene),
        presentations: [invalid],
      },
    ]);
    expect([400, 422]).toContain(rejected.status);
    expect(rejected.body.code).toMatch(/^invalid-/);
    expect((await host.request('readScene', [campaignId])).body.result).toEqual(before.body.result);
  }
}, 30000);

test('multiplayer regression: a map resize can commit after movement without publishing obsolete out-of-bounds motion', async () => {
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    gridSize: 6,
    heroPosition: { gridX: 5, gridY: 1 },
    npcPosition: { gridX: 0, gridY: 4 },
  });
  const saved = await host.request('readCharacters', [campaignId]);
  const scene = JSON.parse(saved.body.result.scene);
  const actor = scene.creatures[0];
  const from = {
    mapId: 'map-main',
    gridX: actor.gridX,
    gridY: actor.gridY,
    facingAngle: actor.facingAngle,
    pose: JSON.parse(JSON.stringify(actor.pose)),
  };
  actor.gridX = 4;
  actor.pose.world.x = 4.5;
  scene.grid.cols = 5;
  scene.terrain.heights = scene.terrain.heights.map((row) => row.slice(0, 5));
  const committed = await host.request('commitScene', [
    campaignId,
    {
      ruleset: scene.ruleset,
      revision: saved.body.result.sceneRevision,
      charactersRevision: saved.body.result.revision,
      scene: JSON.stringify(scene),
      presentations: [
        {
          commandId: randomUUID(),
          tokenId: actor.id,
          kind: 'move',
          motion: {
            kind: 'walk',
            completed: true,
            from,
            route: [{ ...from, gridX: actor.gridX, pose: actor.pose }],
          },
        },
      ],
    },
  ]);
  expect(committed.status).toBe(200);
  const updated = await player.request('playerState', [
    {
      observerTokenId: 'token-1',
      presentationVersion: 1,
      sinceSceneRevision: saved.body.result.sceneRevision,
    },
  ]);
  expect({ status: updated.status, error: updated.body.error }).toEqual({
    status: 200,
    error: undefined,
  });
  expect(updated.body.result.publicScene.assets.maps[0].grid.cols).toBe(5);
  expect(updated.body.result.publicScene.actors[0].gridX).toBe(4);
  expect(updated.body.result.publicScene.updates).toEqual([]);
}, 30000);

test('multiplayer regression: a newly visible DM creature never reveals its hidden route origin', async () => {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'sight-wall',
    bounds: { min: { x: 9.5, y: 0, z: 0 }, max: { x: 10.5, y: 10, z: 10 } },
  });
  const { campaignId, player } = await table('2024', {
    geometry: geometry.save(),
    npcPosition: { gridX: 3, gridY: 1 },
  });
  const before = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(before.body.result.publicScene.actors.map(({ id }) => id)).toEqual(['token-1']);
  const saved = await host.request('readCharacters', [campaignId]);
  const scene = JSON.parse(saved.body.result.scene);
  const actor = scene.creatures.find(({ id }) => id === 'token-2');
  const from = {
    mapId: 'map-main',
    gridX: actor.gridX,
    gridY: actor.gridY,
    facingAngle: actor.facingAngle,
    pose: JSON.parse(JSON.stringify(actor.pose)),
  };
  actor.gridX = 1;
  actor.gridY = 2;
  actor.pose.world = { x: 1.5, y: 0, z: 2.5 };
  const committed = await host.request('commitScene', [
    campaignId,
    {
      ruleset: scene.ruleset,
      revision: saved.body.result.sceneRevision,
      charactersRevision: saved.body.result.revision,
      scene: JSON.stringify(scene),
      presentations: [
        {
          commandId: randomUUID(),
          tokenId: actor.id,
          kind: 'move',
          motion: {
            kind: 'walk',
            completed: true,
            from,
            route: [
              {
                ...from,
                gridY: 2,
                pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 2.5 } },
              },
              { ...from, gridX: 1, gridY: 2, pose: actor.pose },
            ],
          },
        },
      ],
    },
  ]);
  expect(committed.status).toBe(200);
  const updated = await player.request('playerState', [
    {
      observerTokenId: 'token-1',
      presentationVersion: 1,
      sinceSceneRevision: before.body.result.sceneRevision,
    },
  ]);
  expect(updated.status).toBe(200);
  expect(updated.body.result.publicScene.actors.map(({ id }) => id)).toContain('token-2');
  expect(updated.body.result.publicScene.updates).toEqual([]);
}, 30000);

test('an unassigned actor move is rejected without changing canonical state or revealing its private identity', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const saved = await host.request('readScene', [campaignId]);
  const denied = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-2',
      tokenId: 'token-2',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 3, gridY: 4 } },
    },
  ]);
  expect(denied.status).toBe(403);
  expect(JSON.stringify(denied.body)).not.toContain('Private NPC');
  expect(JSON.stringify(denied.body)).not.toContain('DM SECRET');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved.body.result);
}, 30000);

test('retrying an acknowledged command returns its receipt without charging movement or creating another actor', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
  };
  const first = await player.request('playerCommand', [campaignId, command]);
  expect(first.status).toBe(200);
  const after = await host.request('readScene', [campaignId]);
  const duplicate = await player.request('playerCommand', [campaignId, command]);
  expect(duplicate.status).toBe(200);
  expect(duplicate.body.result).toEqual({
    ...first.body.result,
    outcome: 'duplicate',
    state: {
      ...first.body.result.state,
      publicScene: { ...first.body.result.state.publicScene, updates: [] },
    },
  });
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(after.body.result);
  expect(JSON.parse(after.body.result.scene).creatures).toHaveLength(2);
  expect(
    JSON.parse(after.body.result.scene).combat.states.find((state) => state.tokenId === 'token-1')
      .movementSpent
  ).toBe(5);
}, 30000);

test('another authorized client sees the committed canonical placement and exact own movement budget without a private scene', async () => {
  const { campaignId, characterId, player } = await table();
  const invitation = await host.request('createInvite', [
    campaignId,
    { name: 'Second authorized client' },
  ]);
  expect(
    (
      await host.request('assignCharacter', [
        campaignId,
        invitation.body.result.id,
        characterId,
        true,
      ])
    ).status
  ).toBe(200);
  const joined = await request(
    host.url + '/api/session/join',
    { invite: invitation.body.result.invite },
    { 'Content-Type': 'application/json' }
  );
  const second = participant(
    host.url,
    joined.headers['set-cookie'][0].split(';')[0],
    joined.body.csrf
  );
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  const updated = await second.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(updated.status).toBe(200);
  expect(updated.body.result.scene).toBeNull();
  expect(updated.body.result.sceneRevision).toBe(moved.body.result.applied.sceneRevision);
  expect(updated.body.result.view.tokens.find((token) => token.id === 'token-1').placement).toEqual(
    moved.body.result.receipt.placement
  );
  expect(updated.body.result.gameplay).toMatchObject({
    version: 1,
    commands: [
      'move',
      'turn.end',
      'stand',
      'condition.set',
      'roll',
      'action.use',
      'weapon.draw',
      'weapon.stow',
      'attack.finish',
      'place',
      'remove',
      'flight.takeoff',
      'flight.drop',
      'traverse',
      'flight.raise',
      'flight.lower',
      'facing',
      'movement.settings',
      'emote',
      'action.undo',
      'medium.enter',
      'medium.move',
      'medium.exit',
      'medium.depth',
      'surface.climb',
      'initiative.roll',
      'spell.save',
    ],
    ownedTokens: [
      {
        tokenId: 'token-1',
        mapId: 'map-main',
        availability: { move: { allowed: true, code: 'allowed', reason: null } },
        movement: { spentFeet: 5, remainingFeet: 25, allowanceFeet: 30 },
      },
    ],
  });
  expect(JSON.stringify(updated.body.result.records)).not.toContain('DM SECRET NOTES');
}, 30000);

test('a physical wall between supported cells rejects movement without charging or revealing hidden blockers', async () => {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'blocking-wall',
    bounds: { min: { x: 9.5, y: 0, z: 0 }, max: { x: 10.5, y: 10, z: 25 } },
  });
  const { campaignId, player } = await table('2024', { geometry: geometry.save() });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const saved = await host.request('readScene', [campaignId]);
  const denied = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(denied.status).toBe(422);
  expect(JSON.stringify(denied.body)).not.toContain('blocking-wall');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved.body.result);
}, 30000);

test('public presentation carries real native terrain assets and keeps its cache key across actor-only commands', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(before.status).toBe(200);
  const presentation = before.body.result.view.presentation;
  expect(presentation).toMatchObject({
    version: 1,
    assets: {
      maps: [
        {
          id: 'map-main',
          base: 'ground',
          grid: { cols: 5, rows: 5, tileWorldSize: 1 },
          terrain: {
            heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
            biome: null,
            seed: 42,
            placeables: [],
          },
        },
      ],
    },
  });
  expect(typeof presentation.assetKey).toBe('string');
  expect(before.body.result.scene).toBeNull();
  expect(before.body.result.view.terrain).toBeNull();
  expect(JSON.stringify(presentation)).not.toContain('Private NPC');
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  const after = await player.request('playerState', [
    {
      observerTokenId: 'token-1',
      presentationVersion: 1,
      assetKey: presentation.assetKey,
    },
  ]);
  expect(after.body.result.view.presentation).toEqual({
    version: 1,
    assetKey: presentation.assetKey,
    assets: null,
  });
  expect(
    after.body.result.view.tokens.find((token) => token.id === 'token-1').placement.gridX
  ).toBe(2);
}, 30000);

test('reusing a command ID for a different destination returns a typed conflict without another mutation', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
  };
  expect((await player.request('playerCommand', [campaignId, command])).status).toBe(200);
  const saved = await host.request('readScene', [campaignId]);
  const conflict = await player.request('playerCommand', [
    campaignId,
    { ...command, payload: { target: { mapId: 'map-main', gridX: 3, gridY: 1 } } },
  ]);
  expect(conflict.status).toBe(409);
  expect(conflict.body.code).toBe('command-id-conflict');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved.body.result);
}, 30000);

test('player gameplay rejects role, pose, cost and raw-scene claims rather than treating them as authority', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const saved = await host.request('readScene', [campaignId]);
  const denied = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      role: 'dm',
      scene: { creatures: [] },
      costFeet: 0,
      payload: {
        target: { mapId: 'map-main', gridX: 2, gridY: 1 },
        pose: { kind: 'flight', world: { x: 2.5, y: 100, z: 1.5 } },
      },
    },
  ]);
  expect(denied.status).toBe(400);
  expect(denied.body.code).toBe('invalid-command');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved.body.result);
}, 30000);

test('a player may end only their own active turn without resetting saved character resources', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const ended = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'turn.end',
      payload: {},
    },
  ]);
  expect(ended.status).toBe(200);
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.gameplay.ownedTokens[0].availability.move.allowed).toBe(false);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.combat.activeTokenId).toBeNull();
  expect(saved.combat.active).toBe(true);
  const character = (state) =>
    JSON.parse(state.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value);
  expect(character(after.body.result)).toEqual(character(before.body.result));
}, 30000);

test('a player initiative roll through the host completes the turn order without exposing values', async () => {
  const { campaignId, player } = await table('2024', {
    activeTurn: false,
    sceneTransform: (scene) => {
      scene.combat = {
        version: 1,
        active: true,
        turn: 0,
        activeTokenId: null,
        states: [],
        histories: [],
        effects: [],
        tracker: {
          phase: 'initiative',
          round: 0,
          cursorTokenId: null,
          entries: [
            { tokenId: 'token-2', initiative: 10, modifier: 0 },
            { tokenId: 'token-1', initiative: null, modifier: null },
          ],
        },
      };
      return scene;
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(before.body.result.gameplay.tracker).toMatchObject({
    phase: 'initiative',
    entries: expect.arrayContaining([
      { tokenId: 'token-1', name: 'Owned hero', own: true, awaiting: true },
    ]),
  });
  const rolled = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'initiative.roll',
      dice3D: false,
      payload: { mode: 'normal' },
    },
  ]);
  expect(rolled.status).toBe(200);
  const result = rolled.body.result;
  expect(validatePlayerCommandResult(result)).toBe(result);
  expect(result.receipt).toMatchObject({ kind: 'initiative.roll', tokenId: 'token-1' });
  expect(result.receipt.roll.label).toBe('Owned hero: Initiative');
  const first = result.receipt.roll.total > 10 ? 'token-1' : 'token-2';
  expect(result.state.gameplay.tracker).toMatchObject({ phase: 'turns', round: 1 });
  expect(result.state.gameplay.tracker.entries.map(({ tokenId }) => tokenId)[0]).toBe(first);
  expect(JSON.stringify(result.state.gameplay.tracker)).not.toMatch(/initiative|modifier/);
  expect(result.state.gameplay.turn.tokenId).toBe(first === 'token-1' ? 'token-1' : null);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.combat).toMatchObject({ activeTokenId: first, tracker: { cursorTokenId: first } });
}, 30000);

test.each(['2014', '2024'])(
  '%s standing preserves action economy and spends half maximum movement while clearing persistent prone',
  async (ruleset) => {
    const { campaignId, player } = await table(ruleset, { conditions: ['blinded'] });
    const before = await actorState(player, 'token-1');
    const send = (state, kind, payload) =>
      player.request('playerCommand', [campaignId, actorCommand(state, kind, payload)]);
    const prone = await send(before, 'condition.set', { condition: 'prone', active: true });
    expect(prone.status).toBe(200);
    const lowered = prone.body.result.state;
    expect(lowered.publicScene.actors.find(({ id }) => id === 'token-1').flags.prone).toBe(true);
    const clear = { condition: 'prone', active: false };
    const stopped = await send(lowered, 'condition.set', clear);
    expect(stopped).toMatchObject({ status: 422, body: { code: 'stand-unavailable' } });
    const stood = await send(lowered, 'stand', {});
    expect(stood.status).toBe(200);
    const after = stood.body.result.state;
    const noop = await send(after, 'condition.set', clear);
    expect(noop.status).toBe(200);
    expect(noop.body.result.state.revision).toBe(after.revision);
    const owned = JSON.parse(
      after.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    );
    expect(owned.conditions).toEqual(['blinded']);
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    const state = canonical.combat.states.find((entry) => entry.tokenId === 'token-1');
    expect(state).toMatchObject({
      movementSpent: 15,
      budget: { actions: 1, bonusActions: 1, reactions: 1 },
    });
    expect(after.gameplay.ownedTokens[0].movement.remainingFeet).toBe(15);
  },
  30000
);

test.each(['normal', 'advantage', 'disadvantage'])(
  'an owned d20 request in %s mode is resolved by host physical dice and records a real roll without changing action budget',
  async (mode) => {
    const { campaignId, player } = await table('2024', { gridSize: 25 });
    let before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const savedBefore = JSON.parse(
      (await host.request('readScene', [campaignId])).body.result.scene
    );
    let rolled;
    for (let attempt = 0; attempt < 8; attempt++) {
      rolled = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: before.body.result.sceneRevision,
          charactersRevision: before.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'roll',
          payload: { expression: '1d20', label: 'Physical check', mode },
        },
      ]);
      expect(rolled.body.error).toBeUndefined();
      expect(rolled.status).toBe(200);
      if (!rolled.body.result.receipt.roll.rerollRequired) break;
      expect(rolled.body.result.receipt.roll.cancelled).toBe(true);
      expect(rolled.body.result.receipt.roll.physics.at(-1)).toMatchObject({
        type: 'physical-d20',
        cocked: true,
        value: null,
      });
      before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    }
    expect(rolled.body.result.receipt).toMatchObject({
      kind: 'roll',
      tokenId: 'token-1',
      roll: { physical: true },
    });
    const die = rolled.body.result.receipt.roll.physics[0];
    expect(die.value).toBeGreaterThanOrEqual(1);
    expect(die.value).toBeLessThanOrEqual(20);
    expect(die.frames.length).toBeGreaterThan(20);
    const actual = rolled.body.result.receipt.roll;
    expect(actual.mapId).toBe('map-main');
    expect(validatePlayerCommandResult(rolled.body.result)).toBe(rolled.body.result);
    expect(actual.physics).toHaveLength(mode === 'normal' ? 1 : 2);
    for (const entry of actual.physics) expect(entry.cocked).toBe(false);
    expect(actual.values).toEqual(actual.physics.map((entry) => entry.value));
    expect(actual.total).toBe(
      mode === 'normal'
        ? die.value
        : mode === 'advantage'
          ? Math.max(...actual.values)
          : Math.min(...actual.values)
    );
    const after = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(after.combat.states[0].budget).toEqual(savedBefore.combat.states[0].budget);
    expect(after.combat.histories[0].entries.at(-1).label).toBe('Physical check');
  },
  30000
);

test('canonical Dash spends one action and increases owned movement without accepting a claimed budget', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const used = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: { actionId: 'dash', choice: {} },
    },
  ]);
  expect(used.status).toBe(200);
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.gameplay.ownedTokens[0].movement).toMatchObject({
    allowanceFeet: 60,
    remainingFeet: 60,
    spentFeet: 0,
  });
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical.combat.states[0].budget).toMatchObject({
    actions: 0,
    dashes: 1,
    bonusActions: 1,
    reactions: 1,
  });
}, 30000);

test('a legal visible unarmed target uses host physical attack roll and canonical attack action cost', async () => {
  const { campaignId, player } = await table('2024', {
    gridSize: 25,
    npcPosition: { gridX: 2, gridY: 1 },
  });
  const initialScene = JSON.parse(
    (await host.request('readScene', [campaignId])).body.result.scene
  );
  let used;
  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    used = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: 'attack:unarmed',
          choice: {},
          targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
        },
      },
    ]);
    expect(used.status).toBe(200);
    if (!used.body.result.receipt.rerollRequired) break;
    expect(used.body.result.receipt.roll.physics.at(-1)).toMatchObject({
      type: 'physical-d20',
      cocked: true,
      value: null,
    });
    const cancelled = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(cancelled.combat.states[0].budget).toEqual(initialScene.combat.states[0].budget);
  }
  expect(used.body.result.receipt.rerollRequired).not.toBe(true);
  expect(used.body.result.receipt).toMatchObject({
    kind: 'action.use',
    tokenId: 'token-1',
    actionId: 'attack:unarmed',
    roll: { physical: true, physics: [{ type: 'physical-d20', cocked: false }] },
  });
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical.combat.states[0].budget).toMatchObject({
    actions: 0,
    attacksRemaining: 0,
    attackActionTaken: true,
  });
}, 30000);

test.each(['2014', '2024'])(
  '%s Fly reuses existing willing self-targeting, slot/action costs and concentration',
  async (ruleset) => {
    const { campaignId, player } = await table(ruleset, {
      characterUpdates: { classId: 'wizard', level: 5 },
      spells: ['spell:fly'],
    });
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const own = JSON.parse(
      before.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.'))
        .value
    );
    const actionId = `spell:${own.spells[0].id}`;
    const cast = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId,
          choice: { slotLevel: 3 },
          targeting: { targets: [{ tokenId: 'token-1', count: 1 }], willingConfirmed: true },
        },
      },
    ]);
    expect(cast.body.error).toBeUndefined();
    expect(cast.status).toBe(200);
    const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const saved = JSON.parse(
      after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    );
    expect(saved.slotsUsed[2]).toBe(1);
    expect(saved.concentration).toBe(own.spells[0].id);
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(canonical.combat.states[0].budget.actions).toBe(0);
    expect(
      canonical.combat.effects.some(
        (effect) => effect.kind === 'flight' && effect.targetTokenIds.includes('token-1')
      )
    ).toBe(true);
  },
  30000
);

test('assigned characters can be placed on valid floors in a DM-designated area without exposing private actors', async () => {
  const { campaignId, characterId, playerId, player } = await table('2024', {
    activeTurn: false,
    placed: false,
  });
  const board = (await host.request('readCharacters', [campaignId])).body.result;
  const records = board.records.map((row) => {
    if (row.key !== `taverntable.character.v1.${characterId}`) return row;
    return {
      ...row,
      value: JSON.stringify({ ...JSON.parse(row.value), tokenAppearance: 'knight' }),
    };
  });
  expect(
    (
      await host.request('commitCharacters', [
        campaignId,
        {
          ruleset: '2024',
          revision: board.revision,
          records,
        },
      ])
    ).status
  ).toBe(200);
  const granted = await host.request('grantPlacement', [
    campaignId,
    playerId,
    characterId,
    { mapId: 'map-main', area: true },
  ]);
  expect(granted.status).toBe(200);
  const grantId = granted.body.result.id;
  const before = (
    await player.request('playerState', [
      {
        observerTokenId: null,
        placementGrantId: grantId,
        presentationVersion: 1,
      },
    ])
  ).body.result;
  validatePlayerState(before);
  expect(before.publicScene.actors).toEqual([]);
  expect(before.scene).toBeNull();
  const place = (appearance, target) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.sceneRevision,
        charactersRevision: before.revision,
        observerTokenId: null,
        tokenId: null,
        kind: 'place',
        payload: { characterId, appearance, grantId, target },
      },
    ]);
  expect((await place('knight', { mapId: 'unapproved', gridX: 3, gridY: 3 })).status).toBe(403);
  expect((await place('mutant', { mapId: 'map-main', gridX: 3, gridY: 3 })).status).toBe(403);
  expect((await place('knight', { mapId: 'map-main', gridX: -1, gridY: 3 })).status).toBe(422);
  const placed = await place('knight', { mapId: 'map-main', gridX: 3, gridY: 3 });
  expect(placed.status).toBe(200);
  expect(placed.body.result.receipt).toMatchObject({
    kind: 'place',
    characterId,
    placement: { mapId: 'map-main', gridX: 3, gridY: 3 },
  });
  const after = (
    await player.request('playerState', [{ observerTokenId: placed.body.result.receipt.tokenId }])
  ).body.result;
  expect(after.records).toEqual(before.records);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.creatures.filter((actor) => actor.characterId === characterId)).toHaveLength(1);
}, 30000);

test('an actorless assigned character is placed only at an explicit DM grant using an explicit canonical model', async () => {
  const { campaignId, characterId, playerId, player } = await table('2024', {
    activeTurn: false,
    placed: false,
  });
  const before = await player.request('playerState', [{}]);
  const ownBefore = JSON.parse(
    before.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(before.body.result.view).toBeNull();
  const grant = await host.request('grantPlacement', [
    campaignId,
    playerId,
    characterId,
    { mapId: 'map-main', gridX: 1, gridY: 1 },
  ]);
  expect(grant.status).toBe(200);
  const placed = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: null,
      tokenId: null,
      kind: 'place',
      payload: { characterId, appearance: 'knight', grantId: grant.body.result.id },
    },
  ]);
  expect(placed.status).toBe(200);
  expect(placed.body.result.receipt).toMatchObject({
    kind: 'place',
    tokenId: 'token-3',
    characterId,
    placement: { mapId: 'map-main', gridX: 1, gridY: 1 },
  });
  const after = await player.request('playerState', [{ observerTokenId: 'token-3' }]);
  expect(after.body.result.observerTokenId).toBe('token-3');
  expect(after.body.result.view.tokens.find((token) => token.id === 'token-3').type).toBe('knight');
  expect(
    JSON.parse(
      after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    )
  ).toEqual(ownBefore);
}, 30000);

test('owned removal outside combat retains the saved character and duplicate removal cannot mutate another actor', async () => {
  const { campaignId, player } = await table('2024', { activeTurn: false, conditions: ['prone'] });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'remove',
    payload: {},
  };
  const removed = await player.request('playerCommand', [campaignId, command]);
  expect(removed.status).toBe(200);
  const after = await player.request('playerState', [{}]);
  expect(after.body.result.records).toEqual(before.body.result.records);
  expect(after.body.result.observerTokenId).toBeNull();
  expect(
    JSON.parse((await host.request('readScene', [campaignId])).body.result.scene).creatures.map(
      (actor) => actor.id
    )
  ).toEqual(['token-2']);
  const repeated = await player.request('playerCommand', [campaignId, command]);
  expect(repeated.status).toBe(200);
  expect(repeated.body.result.outcome).toBe('duplicate');
}, 30000);

test('granted Fly takeoff uses canonical flying allowance and preserves concentration and action budget', async () => {
  const { campaignId, player } = await table('2024', {
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fly'],
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    before.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  const cast = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: {
        actionId: `spell:${own.spells[0].id}`,
        choice: { slotLevel: 3 },
        targeting: { targets: [{ tokenId: 'token-1', count: 1 }], willingConfirmed: true },
      },
    },
  ]);
  expect(cast.status).toBe(200);
  const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const tookOff = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.body.result.sceneRevision,
      charactersRevision: state.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'flight.takeoff',
      payload: {},
    },
  ]);
  expect(tookOff.status).toBe(200);
  expect(tookOff.body.result.receipt.placement.pose).toMatchObject({
    kind: 'flight',
    world: { x: 1.5, y: 1, z: 1.5 },
  });
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical.combat.states[0]).toMatchObject({
    movementSpent: 5,
    budget: { actions: 0, bonusActions: 1, reactions: 1 },
  });
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.gameplay.ownedTokens[0].movement.remainingFeet).toBe(55);
  const saved = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(saved.concentration).toBe(own.spells[0].id);
}, 30000);

test('voluntary flight drop computes authoritative fall damage/prone from physical distance without a movement/action charge', async () => {
  const { campaignId, player } = await table('2024', {
    flightHeightFeet: 20,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  let before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  let dropped;
  for (let attempt = 0; attempt < 8; attempt++) {
    dropped = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'flight.drop',
        payload: { useSlowFall: false },
      },
    ]);
    expect(dropped.body.error).toBeUndefined();
    expect(dropped.status).toBe(200);
    if (!dropped.body.result.receipt.rerollRequired) break;
    before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  }
  expect(dropped.status).toBe(200);
  const roll = dropped.body.result.receipt.roll;
  expect(validateAuthoritativeRoll(roll)).toBe(roll);
  expect(roll).toMatchObject({ expression: '2d6', mapId: 'map-main', physical: true });
  expect(roll.physics).toHaveLength(2);
  expect(
    roll.physics.every(
      (die) =>
        die.type === 'physical-die' && die.sides === 6 && die.color === 'ocean' && !die.cocked
    )
  ).toBe(true);
  expect(roll.values).toEqual(roll.physics.map((die) => die.value));
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(own.conditions).toContain('prone');
  expect(own.lastFall).toMatchObject({ distanceFeet: 20, dice: 2, prone: true });
  expect(own.lastFall.damage).toBeGreaterThanOrEqual(2);
  expect(own.lastFall.damage).toBeLessThanOrEqual(12);
  expect(own.lastFall.rawDamage).toBe(roll.total);
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical.creatures.find((actor) => actor.id === 'token-1').pose).toMatchObject({
    kind: 'ground',
    world: { y: 0 },
  });
  expect(canonical.combat.states[0]).toMatchObject({
    movementSpent: 0,
    budget: { actions: 1, bonusActions: 1, reactions: 1 },
  });
}, 30000);

test('an owned doorway traversal keeps canonical IDs and charges existing physical connection movement', async () => {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'door-wall',
    bounds: { min: { x: 24, y: 0, z: 0 }, max: { x: 25, y: 10, z: 25 } },
  });
  geometry.carve({
    id: 'door-cut',
    bounds: { min: { x: 24, y: 0, z: 10 }, max: { x: 25, y: 6, z: 15 } },
  });
  const { campaignId, player } = await table('2024', {
    geometry: geometry.save(),
    heroPosition: { gridX: 4, gridY: 2 },
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addMap({
        id: 'inside',
        name: 'Inside',
        originFeet: { x: 25, y: 0, z: 0 },
        quarterTurns: 0,
        base: 'ground',
        grid: scene.grid,
        terrain: { ...scene.terrain, geometry: { version: 1, volumes: [] } },
      });
      world.addConnection({
        id: 'doorway',
        name: 'Doorway',
        kind: 'door',
        open: true,
        ends: [
          { mapId: 'map-main', positionFeet: { x: 22.5, y: 0, z: 12.5 } },
          { mapId: 'inside', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
        ],
        feature: { mapId: 'map-main', volumeIds: ['door-cut'] },
        pathFeet: [],
      });
      return world.save();
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'traverse',
      payload: { connectionId: 'doorway' },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt).toMatchObject({
    kind: 'traverse',
    tokenId: 'token-1',
    costFeet: 5,
    placement: { mapId: 'inside', gridX: 0, gridY: 2 },
  });
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.observerTokenId).toBe('token-1');
  expect(after.body.result.view.id).toBe('inside');
  expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(5);
}, 30000);

test.each([
  ['small', 4.5, 200],
  ['medium', 4.5, 422],
  ['medium', 7, 200],
  ['large', 7, 422],
])(
  'player window traversal uses the owned %s creature size for a %s-foot opening',
  async (size, top, expectedStatus) => {
    const geometry = new TerrainGeometry({
      widthFeet: 25,
      depthFeet: 25,
      getTerrainHeightFeet: () => 0,
    });
    geometry.addSolid({
      id: 'window-wall',
      bounds: { min: { x: 24, y: 0, z: 0 }, max: { x: 25, y: 10, z: 25 } },
    });
    geometry.carve({
      id: 'window-cut',
      bounds: { min: { x: 24, y: 2, z: 10 }, max: { x: 25, y: top, z: 15 } },
    });
    const { campaignId, player } = await table('2024', {
      geometry: geometry.save(),
      heroPosition: { gridX: 4, gridY: 2 },
      sceneTransform: (scene, library) => {
        scene.creatures[0].creatureSize = size;
        const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
        world.addMap({
          id: 'inside',
          name: 'Inside',
          originFeet: { x: 25, y: 0, z: 0 },
          quarterTurns: 0,
          base: 'ground',
          grid: scene.grid,
          terrain: { ...scene.terrain, geometry: { version: 1, volumes: [] } },
        });
        world.addConnection({
          id: 'window',
          name: 'Window',
          kind: 'window',
          outsideMapId: 'map-main',
          ends: [
            { mapId: 'map-main', positionFeet: { x: 22.5, y: 0, z: 12.5 } },
            { mapId: 'inside', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
          ],
          feature: { mapId: 'map-main', volumeIds: ['window-cut'] },
          pathFeet: [],
        });
        return world.save();
      },
    });
    const before = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body
      .result;
    expect(validatePlayerState(before)).toBe(before);
    expect(before.publicScene.actors.find(({ id }) => id === 'token-1').creatureSize).toBe(size);
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.sceneRevision,
        charactersRevision: before.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: 'window' },
      },
    ]);
    expect(moved.status).toBe(expectedStatus);
    if (expectedStatus === 200) expect(moved.body.result.receipt.placement.mapId).toBe('inside');
    else expect(moved.body.error).toMatch(/too small/i);
  },
  30000
);

test.each([
  [25, 42],
  [50, 7],
])(
  'an authenticated player crosses a generated %i-square Castle join and returns without losing character state',
  async (size, seed) => {
    const engine = new TerrainEngine(size, size);
    const plan = engine.planBiomeGeneration('castle', { seed });
    engine.generateBiomeElevation('castle', { seed });
    let opening;
    const { campaignId, player, characterId } = await table('2024', {
      gridSize: size,
      characterUpdates: { hp: { max: 30, current: 23 } },
      sceneTransform: (scene, library) => {
        scene.version = 2;
        scene.terrain.geometry = engine.geometry.save();
        scene.terrain.heights = engine.save().heights;
        scene.terrain.biome = 'castle';
        const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library }).save();
        const joined = reconcileBuildingScene(world, { ruleset: '2024', library });
        joined.connections.push(...buildingJoinConnections(joined, joined.maps[0].id, plan.joins));
        opening = joined.connections.find((connection) => connection.kind === 'opening');
        if (!opening) throw new Error('The generated Castle has no joined interior passage');
        const source = joined.maps.find((map) => map.id === opening.ends[0].mapId);
        const point = opening.ends[0].positionFeet;
        const scale = source.grid.tileWorldSize / 5;
        const position = { x: point.x * scale, y: point.y * scale, z: point.z * scale };
        Object.assign(joined.creatures[0], {
          mapId: source.id,
          gridX: Math.floor(position.x),
          gridY: Math.floor(position.z),
          pose: { kind: 'ground', world: position },
        });
        joined.view.mapId = source.id;
        joined.view.camera.target = position;
        return joined;
      },
    });

    const before = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body
      .result;
    const traverse = (state, commandId) =>
      player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId,
          sceneRevision: state.sceneRevision,
          charactersRevision: state.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'traverse',
          payload: { connectionId: opening.id },
        },
      ]);
    const commandId = randomUUID();
    const outbound = await traverse(before, commandId);
    expect(outbound.status).toBe(200);
    expect(outbound.body.result.receipt).toMatchObject({
      tokenId: 'token-1',
      kind: 'traverse',
      costFeet: 5,
      placement: { mapId: opening.ends[1].mapId },
    });
    expect((await traverse(before, commandId)).body.result.receipt).toEqual(
      outbound.body.result.receipt
    );
    const inside = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body
      .result;
    expect(inside.view.id).toBe(opening.ends[1].mapId);
    expect(inside.gameplay.ownedTokens[0].movement.spentFeet).toBe(5);

    const inbound = await traverse(inside, randomUUID());
    expect(inbound.status).toBe(200);
    expect(inbound.body.result.receipt).toMatchObject({
      tokenId: 'token-1',
      costFeet: 5,
      placement: { mapId: opening.ends[0].mapId },
    });
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    const actor = canonical.creatures.find(({ id }) => id === 'token-1');
    expect(actor).toMatchObject({ characterId, mapId: opening.ends[0].mapId });
    expect(canonical.creatures.filter(({ id }) => id === actor.id)).toHaveLength(1);
    expect(canonical.combat.states.find(({ tokenId }) => tokenId === actor.id).movementSpent).toBe(
      10
    );
    const after = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body
      .result;
    expect(after.view.id).toBe(opening.ends[0].mapId);
    const character = JSON.parse(
      after.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
    );
    expect(character).toMatchObject({ id: characterId, hp: { max: 30, current: 23 } });
  },
  60000
);

test.each([1, 42])(
  'an authorized player can walk through a dense Castle gate with seed %i',
  async (seed) => {
    const engine = new TerrainEngine(50, 50);
    const plan = engine.planBiomeGeneration('castle', {
      seed,
      densityMultiplier: 1.65,
      structures: true,
    });
    const gate = plan.geometry.structures.find(
      (structure) => structure.kind === 'wall' && structure.name.endsWith('Royal Gate')
    );
    expect(gate).toBeDefined();
    const normal = { x: -Math.sin(gate.angleRadians), z: Math.cos(gate.angleRadians) };
    const side = (direction) => ({
      gridX: Math.floor((gate.xFeet + direction * normal.x * (gate.widthFeet / 2 + 5)) / 5),
      gridY: Math.floor((gate.zFeet + direction * normal.z * (gate.widthFeet / 2 + 5)) / 5),
    });
    const start = side(-1);
    const target = side(1);
    const { campaignId, player } = await table('2024', {
      gridSize: 50,
      heroPosition: start,
      npcPosition: { gridX: 0, gridY: 0 },
      sceneTransform: (scene) => {
        scene.version = 2;
        scene.terrain.geometry = plan.geometry;
        scene.terrain.heights = plan.heights;
        scene.terrain.biome = 'castle';
        scene.terrain.placeables = plan.placements.map((placement) => ({
          ...placement,
          persistedScale: { x: 1, y: 1, z: 1 },
        }));
        scene.terrain.sightBounds = [];
        return scene;
      },
    });
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    expect(before.body).toHaveProperty('result');
    expect(before.status).toBe(200);
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: { target: { mapId: 'map-main', ...target } },
      },
    ]);
    expect(moved.status).toBe(200);
    expect(moved.body.result.receipt).toMatchObject({
      kind: 'move',
      placement: target,
    });
    expect(moved.body.result.receipt.costFeet).toBeLessThanOrEqual(30);
  },
  60000
);

test.each([
  ['no DM focus', null],
  ['the DM following the traveler', 'token-1'],
  ['the DM following another creature', 'token-2'],
])(
  'an authorized player crosses a logical cavern passage with %s',
  async (_label, focusTokenId) => {
    const { campaignId, player } = await table('2024', {
      heroPosition: { gridX: 4, gridY: 2 },
      sceneTransform: (scene, library) => {
        const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
        world.addLocation({
          id: 'hidden-location',
          name: 'SECRET LOCATION',
          map: {
            ...world.getMap('map-main'),
            id: 'hidden-chamber',
            name: 'SECRET CHAMBER',
            terrain: {
              ...scene.terrain,
              heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
            },
          },
        });
        world.addLogicalPassage({
          version: 1,
          id: 'cavern-passage',
          kind: 'chamber',
          ends: [
            { mapId: 'map-main', side: 'east' },
            { mapId: 'hidden-chamber', side: 'west' },
          ],
        });
        const connected = world.save();
        connected.view.focusTokenId = focusTokenId;
        return connected;
      },
    });
    const savedBefore = JSON.parse(
      (await host.request('readScene', [campaignId])).body.result.scene
    );
    const before = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(before.status).toBe(200);
    expect(before.body.result.publicScene.assets.logicalPassages).toEqual([
      { id: 'cavern-passage', mapId: 'map-main', side: 'east' },
    ]);
    expect(JSON.stringify(before.body.result)).not.toContain('SECRET');
    expect(JSON.stringify(before.body.result)).not.toContain('hidden-chamber');
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: 'cavern-passage' },
        view: { mapId: 'map-main', assetKey: before.body.result.publicScene.assetKey },
      },
    ]);
    expect(moved.status).toBe(200);
    expect(moved.body.result.receipt).toMatchObject({
      kind: 'traverse',
      tokenId: 'token-1',
      costFeet: 5,
    });
    const savedAfter = JSON.parse(
      (await host.request('readScene', [campaignId])).body.result.scene
    );
    if (focusTokenId === 'token-1') {
      expect(savedAfter.view).toMatchObject({
        mapId: 'hidden-chamber',
        focusTokenId,
        camera: { target: savedAfter.creatures.find(({ id }) => id === focusTokenId).pose.world },
      });
      expect(savedAfter.view.cameras.find(({ mapId }) => mapId === 'map-main').camera).toEqual(
        savedBefore.view.camera
      );
    } else expect(savedAfter.view).toEqual(savedBefore.view);
    const after = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(after.body.result.publicScene.assets.maps.map((map) => map.id)).toEqual([
      'hidden-chamber',
    ]);
    expect(after.body.result.observerTokenId).toBe('token-1');
    expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(5);
    expect(JSON.stringify(after.body.result)).not.toContain('map-main');
    const returned = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: after.body.result.sceneRevision,
        charactersRevision: after.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: 'cavern-passage' },
        view: { mapId: 'hidden-chamber', assetKey: after.body.result.publicScene.assetKey },
      },
    ]);
    expect(returned.status).toBe(200);
    expect(returned.body.result.receipt.costFeet).toBe(5);
    const back = await player.request('playerState', [
      { observerTokenId: 'token-1', presentationVersion: 1 },
    ]);
    expect(back.body.result.publicScene.assets.maps.map((map) => map.id)).toEqual(['map-main']);
    expect(back.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(10);
    const savedBack = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(savedBack.view.mapId).toBe('map-main');
    expect(savedBack.view.focusTokenId).toBe(focusTokenId);
    if (focusTokenId === 'token-1') {
      expect(savedBack.view.camera.zoom).toBe(savedBefore.view.camera.zoom);
      expect(savedBack.view.camera.target).toEqual(savedBack.creatures[0].pose.world);
    }
  },
  30000
);

test('host authorizes travel through distinct positioned openings without publishing hidden rooms', async () => {
  const { campaignId, player } = await table('2024', {
    heroPosition: { gridX: 4, gridY: 0 },
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addLocation({
        id: 'hidden-location',
        name: 'SECRET LOCATION',
        map: {
          ...world.getMap('map-main'),
          id: 'hidden-chamber',
          name: 'SECRET CHAMBER',
        },
      });
      for (const [id, sourceOffset, targetOffset] of [
        ['first', 0, 15],
        ['second', 15, 0],
      ])
        world.addLogicalPassage({
          version: 2,
          id,
          kind: 'chamber',
          ends: [
            { mapId: 'map-main', side: 'east', offsetFeet: sourceOffset },
            { mapId: 'hidden-chamber', side: 'west', offsetFeet: targetOffset },
          ],
        });
      return world.save();
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  const before = await state();
  expect(before.body.result.publicScene.assets.logicalPassages).toEqual([
    { id: 'first', mapId: 'map-main', side: 'east', offsetFeet: 0 },
    { id: 'second', mapId: 'map-main', side: 'east', offsetFeet: 15 },
  ]);
  expect(JSON.stringify(before.body.result)).not.toMatch(/SECRET|hidden-chamber/);
  const command = (snapshot, connectionId, mapId) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: snapshot.body.result.sceneRevision,
        charactersRevision: snapshot.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId },
        view: { mapId, assetKey: snapshot.body.result.publicScene.assetKey },
      },
    ]);
  const tooFar = await command(before, 'second', 'map-main');
  expect(tooFar.status).toBe(422);
  const stillHere = await state();
  expect(stillHere.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(0);
  const moved = await command(stillHere, 'first', 'map-main');
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt).toMatchObject({ costFeet: 5 });
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.creatures.find(({ id }) => id === 'token-1')).toMatchObject({
    mapId: 'hidden-chamber',
    gridX: 0,
    gridY: 3,
  });
  const after = await state();
  expect(JSON.stringify(after.body.result)).not.toContain('map-main');
  expect((await command(after, 'first', 'hidden-chamber')).status).toBe(200);
});

test('a prepared Dungeon uses separate walled maps and authorized door travel', async () => {
  let doorway;
  const { campaignId, player } = await table('2024', {
    sceneTransform: (source, library) => {
      const context = { ruleset: '2024', library };
      const original = CampaignWorld.fromScene(source, context).save();
      const creatures = original.creatures;
      const combat = original.combat;
      original.creatures = [];
      original.combat = {
        version: 1,
        active: false,
        turn: 0,
        activeTokenId: null,
        states: [],
        histories: [],
      };
      original.view.focusTokenId = null;
      const plan = {
        version: 1,
        floors: [{ id: 'ground', elevationFeet: 0 }],
        areas: [
          {
            id: 'entry',
            name: 'Entry',
            floorId: 'ground',
            xFeet: 0,
            zFeet: 0,
            widthFeet: 5,
            depthFeet: 10,
          },
          {
            id: 'vault',
            name: 'SECRET VAULT',
            floorId: 'ground',
            xFeet: 20,
            zFeet: 0,
            widthFeet: 10,
            depthFeet: 10,
          },
        ],
        connections: [
          {
            id: 'door',
            kind: 'door',
            ends: [
              { areaId: 'entry', side: 'east', offsetFeet: 0 },
              { areaId: 'vault', side: 'west', offsetFeet: 0 },
            ],
          },
          {
            id: 'outside',
            kind: 'outside',
            ends: [{ areaId: 'entry', side: 'west', offsetFeet: 0 }],
          },
        ],
      };
      const prepared = prepareDungeonInteriorScene(original, context, plan, {
        mapId: 'map-main',
        seed: 42,
      });
      doorway = prepared.connections.find(({ connectionId }) => connectionId === 'door').passageId;
      Object.assign(creatures[0], {
        mapId: 'map-main',
        gridX: 0,
        gridY: 0,
        pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
      });
      Object.assign(creatures[1], {
        mapId: prepared.areas[1].mapId,
        gridX: 1,
        gridY: 1,
        pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
      });
      prepared.scene.creatures = creatures;
      prepared.scene.combat = combat;
      return prepared.scene;
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  const before = await state();
  expect(before.status).toBe(200);
  expect(JSON.stringify(before.body.result)).not.toContain('SECRET VAULT');
  expect(before.body.result.doors).toContainEqual({
    id: doorway,
    name: 'Door',
    open: false,
    locked: false,
  });
  const opened = await player.request('doorState', [
    campaignId,
    {
      doorId: doorway,
      open: true,
      sceneRevision: before.body.result.sceneRevision,
      observerTokenId: 'token-1',
    },
  ]);
  expect(opened.status).toBe(200);
  const current = await state();
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: current.body.result.sceneRevision,
      charactersRevision: current.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'traverse',
      payload: { connectionId: doorway },
      view: { mapId: 'map-main', assetKey: current.body.result.publicScene.assetKey },
    },
  ]);
  expect(moved.status).toBe(200);
  const after = await state();
  expect(after.body.result.publicScene.assets.maps[0].name).toBe('SECRET VAULT');
  expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(5);
});

test.each([
  ['stairs', 10],
  ['spiral-stairs', 10],
  ['ladder', 10],
  ['rope', 0],
  ['ramp', 10],
  ['trap-door', 10],
])('an assigned player uses a %s between private floors', async (kind, costFeet) => {
  const { campaignId, player } = await table('2024', {
    heroPosition: { gridX: 1, gridY: 1 },
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addLocation({
        id: 'hidden-floor',
        name: 'SECRET FLOOR',
        map: {
          ...world.getMap('map-main'),
          id: 'upper-room',
          name: 'SECRET UPPER ROOM',
          originFeet: { x: 0, y: 10, z: 0 },
        },
      });
      world.addLogicalPassage({
        version: 3,
        id: 'vertical-link',
        kind,
        ...(kind === 'trap-door' ? { open: false, locked: false } : {}),
        ends: [
          { mapId: 'map-main', xFeet: 5, zFeet: 5 },
          { mapId: 'upper-room', xFeet: 15, zFeet: 10 },
        ],
      });
      return world.save();
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  let current = await state();
  expect(current.status).toBe(200);
  expect(JSON.stringify(current.body.result)).not.toMatch(/SECRET|upper-room|hidden-floor/);
  expect(current.body.result.publicScene.assets.logicalPassages[0]).toMatchObject({
    id: 'vertical-link',
    kind,
    xFeet: 5,
    zFeet: 5,
    floorDistanceFeet: 10,
  });
  if (kind === 'trap-door') {
    expect(current.body.result.doors).toContainEqual({
      id: 'vertical-link',
      name: 'Trap door',
      open: false,
      locked: false,
    });
    const opened = await player.request('doorState', [
      campaignId,
      {
        doorId: 'vertical-link',
        open: true,
        sceneRevision: current.body.result.sceneRevision,
        observerTokenId: 'token-1',
      },
    ]);
    expect(opened.status).toBe(200);
    current = await state();
  }
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: current.body.result.sceneRevision,
      charactersRevision: current.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'traverse',
      payload: { connectionId: 'vertical-link' },
      view: { mapId: 'map-main', assetKey: current.body.result.publicScene.assetKey },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt.costFeet).toBe(costFeet);
  const after = await state();
  expect(after.body.result.publicScene.assets.maps[0].id).toBe('upper-room');
  expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(costFeet);
});

test('a player operates a physical hatch in a five-foot room without trapping occupants', async () => {
  let hatchId;
  let upperId;
  let holeCenter;
  const { campaignId, player } = await table('2024', {
    npcUpdates: { fallTraits: { flySpeed: 60 } },
    sceneTransform: (source, library) => {
      const context = { ruleset: '2024', library };
      const original = CampaignWorld.fromScene(source, context).save();
      const creatures = original.creatures;
      original.creatures = [];
      original.view.focusTokenId = null;
      original.combat = {
        version: 1,
        active: false,
        turn: 0,
        activeTokenId: null,
        states: [],
        histories: [],
      };
      const plan = {
        version: 1,
        floors: [
          { id: 'lower', elevationFeet: 0 },
          { id: 'upper', elevationFeet: 10 },
        ],
        areas: [
          { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 },
          { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 },
        ],
        connections: [
          {
            id: 'hatch',
            kind: 'trap-door',
            ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
          },
        ],
      };
      const prepared = prepareDungeonInteriorScene(original, context, plan, {
        mapId: 'map-main',
        seed: 42,
      });
      expect(prepared.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
      hatchId = prepared.connections[0].passageId;
      upperId = prepared.areas[1].mapId;
      const upper = prepared.scene.maps.find(({ id }) => id === upperId);
      const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
      holeCenter = {
        x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
        z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
      };
      Object.assign(creatures[0], {
        mapId: upperId,
        gridX: 0,
        gridY: 0,
        pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
      });
      Object.assign(creatures[1], {
        mapId: upperId,
        gridX: 0,
        gridY: 0,
        pose: {
          kind: 'ground',
          world: { ...holeCenter, y: 0 },
          surfaceId: `hatch:${hatchId}`,
        },
      });
      prepared.scene.creatures = creatures;
      prepared.scene.view.mapId = upperId;
      prepared.scene.view.focusTokenId = creatures[0].id;
      return prepared.scene;
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  const change = (client, snapshot, values) =>
    client.request('doorState', [
      campaignId,
      {
        doorId: hatchId,
        ...values,
        sceneRevision: snapshot.body.result.sceneRevision,
        observerTokenId: 'token-1',
      },
    ]);
  const updateOccupant = async (crossing) => {
    const saved = (await host.request('readCharacters', [campaignId])).body.result;
    const scene = JSON.parse(saved.scene);
    const occupant = scene.creatures.find(({ id }) => id === 'token-2');
    occupant.mapId = crossing ? upperId : 'map-main';
    occupant.pose = crossing
      ? { kind: 'flight', world: { ...holeCenter, y: -0.5 } }
      : { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } };
    const committed = await host.request('commitScene', [
      campaignId,
      {
        ruleset: '2024',
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    expect(committed.status).toBe(200);
  };

  const initial = await state();
  expect(initial.body.result.doors).toContainEqual({
    id: hatchId,
    name: 'Trap door',
    open: false,
    locked: false,
  });
  const terrain = initial.body.result.publicScene.assets.maps[0].terrain.geometry;
  const blockedOpen = await change(player, initial, { open: true });
  expect(blockedOpen.status).toBeGreaterThanOrEqual(400);
  expect(blockedOpen.body.error).toMatch(/hatch/i);
  await updateOccupant(false);
  expect((await change(player, initial, { open: true })).status).toBe(409);
  const clear = await state();
  expect((await change(player, clear, { open: true })).status).toBe(200);
  const open = await state();
  expect(open.body.result.publicScene.assets.doorPanels).toEqual([]);
  expect(open.body.result.publicScene.assets.maps[0].terrain.geometry).toEqual(terrain);
  await updateOccupant(true);
  const crossing = await state();
  const blockedClose = await change(player, crossing, { open: false });
  expect(blockedClose.status).toBeGreaterThanOrEqual(400);
  expect(blockedClose.body.error).toMatch(/hatch/i);
  await updateOccupant(false);
  const ready = await state();
  expect((await change(player, ready, { open: false })).status).toBe(200);
  const closed = await state();
  expect(closed.body.result.publicScene.assets.doorPanels).toHaveLength(1);
  expect(closed.body.result.publicScene.assets.maps[0].terrain.geometry).toEqual(terrain);
  expect((await change(host, closed, { locked: true })).status).toBe(200);
  const locked = await state();
  expect((await change(player, locked, { open: true })).status).toBe(403);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(saved.logicalPassages.find(({ id }) => id === hatchId)).toMatchObject({
    open: false,
    locked: true,
  });
}, 30000);

test('a player crosses into and returns from a five-foot planned room', async () => {
  const { campaignId, player } = await table('2024', {
    heroPosition: { gridX: 4, gridY: 0 },
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      const room = world.getMap('map-main');
      room.id = 'tiny-room';
      room.name = 'SECRET ROOM';
      room.grid = { ...room.grid, cols: 1, rows: 1, plannedInterior: true };
      room.terrain.heights = [[0]];
      room.terrain.placeables = [];
      room.terrain.sightBounds = [];
      delete room.terrain.geometry;
      world.addLocation({ id: 'hidden-location', name: 'SECRET LOCATION', map: room });
      world.addLogicalPassage({
        version: 2,
        id: 'tiny-entrance',
        kind: 'chamber',
        ends: [
          { mapId: 'map-main', side: 'east', offsetFeet: 0 },
          { mapId: 'tiny-room', side: 'west', offsetFeet: 0 },
        ],
      });
      return world.save();
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  const cross = (snapshot, mapId) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: snapshot.body.result.sceneRevision,
        charactersRevision: snapshot.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: 'tiny-entrance' },
        view: { mapId, assetKey: snapshot.body.result.publicScene.assetKey },
      },
    ]);
  const before = await state();
  expect(JSON.stringify(before.body.result)).not.toMatch(/SECRET|tiny-room/);
  expect(before.body.result.publicScene.glimpses).toHaveLength(1);
  expect(before.body.result.publicScene.glimpses[0].positions.length).toBeGreaterThan(0);
  expect((await cross(before, 'map-main')).status).toBe(200);
  const inside = await state();
  expect(inside.body.result.publicScene.assets.maps[0].grid).toMatchObject({
    cols: 1,
    rows: 1,
    plannedInterior: true,
  });
  expect(JSON.stringify(inside.body.result)).not.toContain('map-main');
  expect((await cross(inside, 'tiny-room')).status).toBe(200);
  const after = await state();
  expect(after.body.result.publicScene.assets.maps[0].id).toBe('map-main');
});

test('only an authorized nearby player can open and cross a logical door', async () => {
  const { campaignId, player } = await table('2024', {
    heroPosition: { gridX: 4, gridY: 0 },
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addLocation({
        id: 'hidden-location',
        name: 'SECRET LOCATION',
        map: {
          ...world.getMap('map-main'),
          id: 'hidden-chamber',
          name: 'SECRET CHAMBER',
        },
      });
      for (const [id, offsetFeet] of [
        ['near-door', 0],
        ['far-door', 15],
      ])
        world.addLogicalPassage({
          version: 2,
          id,
          kind: 'door',
          open: false,
          locked: false,
          ends: [
            { mapId: 'map-main', side: 'east', offsetFeet },
            { mapId: 'hidden-chamber', side: 'west', offsetFeet },
          ],
        });
      return world.save();
    },
  });
  const state = () =>
    player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }]);
  const before = await state();
  expect(before.body.result.doors).toEqual([
    { id: 'near-door', name: 'Door', open: false, locked: false },
  ]);
  expect(JSON.stringify(before.body.result)).not.toMatch(/SECRET|hidden-chamber/);
  const change = (client, snapshot, doorId, values) =>
    client.request('doorState', [
      campaignId,
      {
        doorId,
        ...values,
        sceneRevision: snapshot.body.result.sceneRevision,
        observerTokenId: 'token-1',
      },
    ]);
  const cross = (snapshot) =>
    player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: snapshot.body.result.sceneRevision,
        charactersRevision: snapshot.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'traverse',
        payload: { connectionId: 'near-door' },
        view: { mapId: 'map-main', assetKey: snapshot.body.result.publicScene.assetKey },
      },
    ]);
  expect((await cross(before)).status).toBe(422);
  expect((await change(player, before, 'far-door', { open: true })).status).toBe(403);
  expect((await change(player, before, 'near-door', { locked: true })).status).toBe(403);
  expect((await change(host, before, 'near-door', { locked: true })).status).toBe(200);
  const locked = await state();
  expect(locked.body.result.doors[0].locked).toBe(true);
  expect((await change(player, locked, 'near-door', { open: true })).status).toBe(403);
  expect((await change(host, locked, 'near-door', { locked: false })).status).toBe(200);
  const unlocked = await state();
  expect((await change(player, unlocked, 'near-door', { open: true })).status).toBe(200);
  const opened = await state();
  expect(opened.body.result.doors[0].open).toBe(true);
  expect(opened.body.result.publicScene.assetKey).not.toBe(before.body.result.publicScene.assetKey);
  expect(opened.body.result.publicScene.assets.logicalPassages[0]).toMatchObject({
    id: 'near-door',
    kind: 'door',
    open: true,
  });
  const moved = await cross(opened);
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt.costFeet).toBe(5);
  const after = await state();
  expect(after.body.result.publicScene.assets.maps.map(({ id }) => id)).toEqual(['hidden-chamber']);
});

test('an occupied logical-passage landing rejects player travel without spending movement', async () => {
  const { campaignId, player } = await table('2024', {
    heroPosition: { gridX: 4, gridY: 2 },
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addLocation({
        id: 'hidden-location',
        name: 'Hidden chamber',
        map: { ...world.getMap('map-main'), id: 'hidden-chamber', name: 'Hidden chamber' },
      });
      world.addLogicalPassage({
        version: 1,
        id: 'cavern-passage',
        kind: 'chamber',
        ends: [
          { mapId: 'map-main', side: 'east' },
          { mapId: 'hidden-chamber', side: 'west' },
        ],
      });
      const result = world.save();
      Object.assign(
        result.creatures.find((actor) => actor.id === 'token-2'),
        {
          mapId: 'hidden-chamber',
          gridX: 0,
          gridY: 2,
          pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 2.5 } },
        }
      );
      return result;
    },
  });
  const before = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  const result = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'traverse',
      payload: { connectionId: 'cavern-passage' },
      view: { mapId: 'map-main', assetKey: before.body.result.publicScene.assetKey },
    },
  ]);
  expect(result.status).toBe(422);
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(0);
  expect(after.body.result.view.id).toBe('map-main');
}, 30000);

test('owned walking cannot pass through a foreign same-location wall and an explicit refusal leaves the turn unchanged', async () => {
  const foreign = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  foreign.addSolid({
    id: 'foreign-wall',
    bounds: { min: { x: 10, y: 0, z: 0 }, max: { x: 15, y: 10, z: 25 } },
  });
  const { campaignId, player } = await table('2024', {
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addMap({
        id: 'overlap',
        name: 'Other physical map',
        originFeet: { x: 0, y: 0, z: 0 },
        quarterTurns: 0,
        base: 'ground',
        grid: scene.grid,
        terrain: { ...scene.terrain, geometry: foreign.save() },
      });
      return world.save();
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const canonical = (await host.request('readScene', [campaignId])).body.result;
  const denied = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(denied.status).toBe(422);
  expect(denied.body.code).toBe('unreachable');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(canonical);
}, 30000);

test('an explicit flight drop preserves Feather Fall: no damage roll, damage, prone or economy cost', async () => {
  const { campaignId, player } = await table('2014', {
    flightHeightFeet: 20,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true, featherFall: true } },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const canonicalBefore = JSON.parse(
    (await host.request('readScene', [campaignId])).body.result.scene
  );
  const dropped = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'flight.drop',
      payload: { useSlowFall: false },
    },
  ]);
  expect(dropped.status).toBe(200);
  expect(dropped.body.result.receipt.result).toMatchObject({
    distanceFeet: 20,
    rawDamage: 0,
    damage: 0,
    prone: false,
  });
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(own.lastFall).toMatchObject({ damage: 0, rawDamage: 0 });
  expect(own.conditions).not.toContain('prone');
  const canonicalAfter = JSON.parse(
    (await host.request('readScene', [campaignId])).body.result.scene
  );
  expect(canonicalAfter.combat.states[0]).toMatchObject({
    movementSpent: canonicalBefore.combat.states[0].movementSpent,
    budget: canonicalBefore.combat.states[0].budget,
  });
}, 30000);

test('running off a physical ledge stops at the first landing with fall damage and persistent prone, paying only the approach', async () => {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'ledge',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 20, z: 25 } },
  });
  const { campaignId, player } = await table('2024', {
    geometry: geometry.save(),
    characterUpdates: { hp: { max: 60, current: 60, temp: 0 } },
    sceneTransform: (scene) => {
      scene.creatures.find((entry) => entry.id === 'token-1').pose.world.y = 4;
      return scene;
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const moved = await settleFallCommand(player, campaignId, {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: { target: { mapId: 'map-main', gridX: 3, gridY: 1 } },
  });
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt).toMatchObject({
    kind: 'move',
    costFeet: 5,
    placement: { gridX: 2, gridY: 1, pose: { kind: 'ground', world: { y: 0 } } },
    fall: { distanceFeet: 20, dice: 2, prone: true },
  });
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(own.conditions).toContain('prone');
  expect(own.lastFall).toMatchObject({ distanceFeet: 20, dice: 2, prone: true });
  expect(after.body.result.gameplay.ownedTokens[0].movement).toMatchObject({
    spentFeet: 5,
    remainingFeet: 25,
  });
}, 30000);

test('an eligible ledge fall requires an explicit Slow Fall choice and pays only its canonical reaction', async () => {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'ledge',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 20, z: 25 } },
  });
  const { campaignId, player } = await table('2014', {
    geometry: geometry.save(),
    characterUpdates: { classId: 'monk', level: 4 },
    sceneTransform: (scene) => {
      scene.creatures.find((entry) => entry.id === 'token-1').pose.world.y = 4;
      return scene;
    },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
  };
  const saved = (await host.request('readScene', [campaignId])).body.result;
  const pending = await player.request('playerCommand', [campaignId, command]);
  expect(pending.status).toBe(422);
  expect(pending.body.code).toBe('confirmation-required');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved);
  const moved = await settleFallCommand(player, campaignId, {
    ...command,
    payload: { ...command.payload, useSlowFall: true },
  });
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt.fall).toMatchObject({ damage: 0, prone: false, reduction: 20 });
  const after = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(after.combat.states[0]).toMatchObject({
    movementSpent: 5,
    budget: { actions: 1, bonusActions: 1, reactions: 0 },
  });
}, 30000);

test('owned flight elevation pays the existing flying allowance and refuses a blocked ceiling without mutation', async () => {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'ceiling',
    bounds: { min: { x: 0, y: 20, z: 0 }, max: { x: 25, y: 22, z: 25 } },
  });
  const { campaignId, player } = await table('2024', {
    geometry: geometry.save(),
    flightHeightFeet: 5,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'flight.raise',
    payload: { feet: 10 },
  };
  const raised = await player.request('playerCommand', [campaignId, command]);
  expect(raised.status).toBe(200);
  expect(raised.body.result.receipt).toMatchObject({
    kind: 'flight.raise',
    costFeet: 10,
    placement: { pose: { kind: 'flight', world: { y: 3 } } },
  });
  const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(state.body.result.gameplay.ownedTokens[0].movement).toMatchObject({
    spentFeet: 10,
    remainingFeet: 50,
  });
  const saved = (await host.request('readScene', [campaignId])).body.result;
  const blocked = await player.request('playerCommand', [
    campaignId,
    {
      ...command,
      commandId: randomUUID(),
      sceneRevision: state.body.result.sceneRevision,
      charactersRevision: state.body.result.revision,
      payload: { feet: 5 },
    },
  ]);
  expect(blocked.status).toBe(422);
  expect(blocked.body.code).toBe('flight-blocked');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved);
}, 30000);

test('controlled flight descent lands on supported ground without fall damage or prone and pays flying distance', async () => {
  const { campaignId, player } = await table('2024', {
    flightHeightFeet: 10,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const lowered = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'flight.lower',
      payload: { feet: 10 },
    },
  ]);
  expect(lowered.status).toBe(200);
  expect(lowered.body.result.receipt).toMatchObject({
    kind: 'flight.lower',
    costFeet: 10,
    placement: { pose: { kind: 'ground', world: { y: 0 } } },
  });
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(own.lastFall).toBeUndefined();
  expect(own.conditions).not.toContain('prone');
  const scene = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(scene.combat.states[0]).toMatchObject({
    movementSpent: 10,
    budget: { actions: 1, bonusActions: 1, reactions: 1 },
  });
}, 30000);

test('owned airborne movement uses the shared physical route and exact flying budget, never a ground teleport', async () => {
  const { campaignId, player } = await table('2024', {
    flightHeightFeet: 10,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(before.body.result.gameplay.ownedTokens[0].availability.move.allowed).toBe(true);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 3, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt).toMatchObject({
    kind: 'move',
    costFeet: 10,
    placement: { gridX: 3, gridY: 1, pose: { kind: 'flight', world: { x: 3.5, y: 2, z: 1.5 } } },
  });
  expect(moved.body.result.receipt.motion.from.pose.world).toEqual({ x: 1.5, y: 2, z: 1.5 });
  expect(moved.body.result.receipt.route.map((step) => step.pose.world)).toEqual([
    { x: 2.5, y: 2, z: 1.5 },
    { x: 3.5, y: 2, z: 1.5 },
  ]);
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.gameplay.ownedTokens[0].movement).toMatchObject({
    spentFeet: 10,
    remainingFeet: 50,
  });
}, 30000);

test('an approved airborne route faces each changing horizontal segment', async () => {
  const { campaignId, player } = await table('2024', {
    gridSize: 6,
    flightHeightFeet: 10,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 3, gridY: 2 } },
    },
  ]);
  expect(moved.status).toBe(200);
  let previous = moved.body.result.receipt.motion.from;
  for (const point of moved.body.result.receipt.motion.route) {
    const dx = point.pose.world.x - previous.pose.world.x;
    const dz = point.pose.world.z - previous.pose.world.z;
    expect(point.facingAngle).toBeCloseTo(
      Math.hypot(dx, dz) > 1e-6 ? facingAngleFromDirection(dx, dz) : previous.facingAngle
    );
    previous = point;
  }
}, 30000);

test('a native flight destination at its exact supported floor lands normally without a fall or duplicate debit', async () => {
  const { campaignId, player } = await table('2024', {
    flightHeightFeet: 5,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  const state = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body.result;
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: state.sceneRevision,
    charactersRevision: state.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: {
      target: { mapId: 'map-main', gridX: 1, gridY: 1, elevationFeet: 0 },
      closest: true,
    },
  };
  const landed = await player.request('playerCommand', [campaignId, command]);
  expect(landed.status).toBe(200);
  expect(landed.body.result.receipt).toMatchObject({
    costFeet: 5,
    placement: { pose: { kind: 'ground', world: { y: 0 } } },
  });
  const after = landed.body.result.state;
  expect(after.gameplay.ownedTokens[0].movement).toEqual({
    spentFeet: 5,
    remainingFeet: 25,
    allowanceFeet: 30,
  });
  expect(after.gameplay.ownedTokens[0].economy).toEqual(state.gameplay.ownedTokens[0].economy);
  expect(after.records).toEqual(state.records);
  const canonical = (await host.request('readCharacters', [campaignId])).body.result;
  expect((await player.request('playerCommand', [campaignId, command])).body.result.outcome).toBe(
    'duplicate'
  );
  expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(canonical);
}, 30000);

test('closest flight intents reject unsafe coordinates and malformed goal opt-ins before mutation', async () => {
  const { campaignId, player } = await table('2024', {
    flightHeightFeet: 5,
    characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
  });
  const state = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body.result;
  const before = (await host.request('readCharacters', [campaignId])).body.result;
  const goal = { mapId: 'map-main', gridX: 2, gridY: 1, elevationFeet: 1 };
  for (const payload of [
    { target: { ...goal, gridX: Number.MAX_SAFE_INTEGER + 1 }, closest: true },
    { target: { ...goal, elevationFeet: '1' }, closest: true },
    { target: goal, closest: 'yes' },
  ]) {
    const refused = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload,
      },
    ]);
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('invalid-command');
    expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(before);
  }
}, 30000);

test.each([
  ['a ground elevation claim', false, 1, false, 'invalid-destination'],
  ['descent below a supported floor', true, -1, false, 'flight-blocked'],
  ['an unaffordable elevation without closest consent', true, 80, false, 'unreachable'],
  ['a solid ceiling even with closest consent', true, 15, true, 'flight-blocked'],
])(
  'a native flight destination rejects %s without any canonical mutation',
  async (_, flying, elevationFeet, ceiling, code) => {
    const geometry = new TerrainGeometry({
      widthFeet: 25,
      depthFeet: 25,
      getTerrainHeightFeet: () => 0,
    });
    if (ceiling)
      geometry.addSolid({
        id: 'approach-ceiling',
        bounds: { min: { x: 0, y: 12, z: 0 }, max: { x: 25, y: 13, z: 25 } },
      });
    const { campaignId, player } = await table('2024', {
      geometry: geometry.save(),
      flightHeightFeet: flying ? 5 : null,
      characterUpdates: { fallTraits: { flySpeed: 60, hover: true } },
    });
    const state = (await player.request('playerState', [{ observerTokenId: 'token-1' }])).body
      .result;
    const before = (await host.request('readCharacters', [campaignId])).body.result;
    const refused = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: {
          target: { mapId: 'map-main', gridX: 1, gridY: 1, elevationFeet },
          ...(ceiling ? { closest: true } : {}),
        },
      },
    ]);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe(code);
    expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(before);
  },
  30000
);

test('a real receipt persistence failure rolls back scene, character conditions and movement, then the same intent retries exactly once', async () => {
  const { campaignId, player } = await table('2024', { conditions: ['prone'] });
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const saved = (await host.request('readCharacters', [campaignId])).body.result;
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'stand',
    payload: {},
  };
  const receiptFixture = async (sql) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        '-e',
        `
          const { DatabaseSync } = require('node:sqlite');
          const database = new DatabaseSync(process.argv[1]);
          try {
            database.exec(process.argv[2]);
            process.stdout.write(JSON.stringify(
              database.prepare('SELECT count(*) AS count FROM player_commands').get()
            ));
          } finally {
            database.close();
          }
        `,
        path.join(dataDirectory, 'campaigns.sqlite'),
        sql,
      ],
      { cwd: root, timeout: 15000, maxBuffer: 100000 }
    );
    return JSON.parse(stdout).count;
  };
  // Keep native SQLite fixture handles outside Jest's VM.
  await receiptFixture(
    "CREATE TRIGGER authority_fixture_receipt_failure BEFORE INSERT ON player_commands BEGIN SELECT RAISE(ABORT, 'Fixture receipt persistence failed'); END"
  );
  try {
    const failed = await player.request('playerCommand', [campaignId, command]);
    expect(failed.status).toBe(500);
    expect(failed.body.error).toBe(
      'The host could not save/read campaign data. Check its terminal and retry.'
    );
    expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(saved);
    expect(await receiptFixture('')).toBe(0);
    await receiptFixture('DROP TRIGGER authority_fixture_receipt_failure');
    const applied = await player.request('playerCommand', [campaignId, command]);
    expect(applied.status).toBe(200);
    const replay = await player.request('playerCommand', [campaignId, command]);
    expect(replay.body.result.outcome).toBe('duplicate');
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(canonical.combat.states[0].movementSpent).toBe(15);
    expect(await receiptFixture('')).toBe(1);
  } finally {
    await receiptFixture('DROP TRIGGER IF EXISTS authority_fixture_receipt_failure');
  }
}, 30000);

test('a lost movement acknowledgement survives fixture host restart and new player sessions without charging twice', async () => {
  const { campaignId, player, invite } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.body.result.sceneRevision,
    charactersRevision: before.body.result.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
  };
  expect((await player.request('playerCommand', [campaignId, command])).status).toBe(200);
  const saved = (await host.request('readScene', [campaignId])).body.result;
  await stopFixtureHost();
  await startFixtureHost();
  const joined = await request(
    host.url + '/api/session/join',
    { invite },
    { 'Content-Type': 'application/json' }
  );
  expect(joined.status).toBe(200);
  const cookie = joined.headers['set-cookie'][0].split(';')[0];
  const returning = participant(host.url, cookie, joined.body.csrf);
  const retry = await returning.request('playerCommand', [campaignId, command]);
  expect(retry.status).toBe(200);
  expect(retry.body.result.outcome).toBe('duplicate');
  expect((await host.request('readScene', [campaignId])).body.result).toEqual(saved);
  const current = await returning.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(current.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(5);
  expect(
    current.body.result.view.tokens.find((entry) => entry.id === 'token-1').placement
  ).toMatchObject({ gridX: 2, gridY: 1 });
}, 30000);

test('a committed player move notifies another authorized client and the DM with exact revisions, never a private actor snapshot', async () => {
  const { campaignId, player, invite } = await table();
  const joined = await request(
    host.url + '/api/session/join',
    { invite },
    { 'Content-Type': 'application/json' }
  );
  const second = participant(
    host.url,
    joined.headers['set-cookie'][0].split(';')[0],
    joined.body.csrf
  );
  const streams = await Promise.all([campaignEvents(second), campaignEvents(host)]);
  try {
    const notifications = streams.map((stream) => stream.next('playerCommand'));
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const moved = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: before.body.result.sceneRevision,
        charactersRevision: before.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'move',
        payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
      },
    ]);
    expect(moved.status).toBe(200);
    for (const notification of await Promise.all(notifications)) {
      expect(notification).toMatchObject({
        version: 1,
        campaignId,
        kind: 'playerCommand',
        sceneRevision: moved.body.result.applied.sceneRevision,
        charactersRevision: moved.body.result.applied.charactersRevision,
      });
      expect(JSON.stringify(notification)).not.toMatch(/DM SECRET|Private NPC|token-2|"scene"/);
    }
    const refreshed = await second.request('playerState', [{ observerTokenId: 'token-1' }]);
    expect(
      refreshed.body.result.view.tokens.find((entry) => entry.id === 'token-1').placement
    ).toMatchObject({ gridX: 2, gridY: 1 });
  } finally {
    streams.forEach((stream) => stream.close());
  }
}, 30000);

test('a DM placement grant notifies the assigned unplaced player without exposing another character', async () => {
  const { campaignId, characterId, playerId, player } = await table('2024', {
    activeTurn: false,
    placed: false,
  });
  const stream = await campaignEvents(player);
  try {
    const notification = stream.next('grantPlacement');
    const granted = await host.request('grantPlacement', [
      campaignId,
      playerId,
      characterId,
      {
        mapId: 'map-main',
        gridX: 2,
        gridY: 1,
      },
    ]);
    expect(granted.status).toBe(200);
    const event = await notification;
    expect(event).toMatchObject({ campaignId, kind: 'grantPlacement' });
    expect(JSON.stringify(event)).not.toMatch(/Private NPC|token-2|DM SECRET/);
    const state = await player.request('playerState', [{}]);
    expect(state.body.result.placementGrants).toEqual([
      expect.objectContaining({
        id: granted.body.result.id,
        characterId,
        mapId: 'map-main',
        gridX: 2,
        gridY: 1,
      }),
    ]);
  } finally {
    stream.close();
  }
}, 30000);

test('an explicit unplaced-character grant exposes render-only destination geometry but never grants fabricated sight or private actors', async () => {
  const { campaignId, characterId, playerId, player } = await table('2024', {
    activeTurn: false,
    placed: false,
  });
  const granted = await host.request('grantPlacement', [
    campaignId,
    playerId,
    characterId,
    {
      mapId: 'map-main',
      gridX: 2,
      gridY: 1,
    },
  ]);
  const state = await player.request('playerState', [
    {
      placementGrantId: granted.body.result.id,
      presentationVersion: 1,
    },
  ]);
  expect(state.status).toBe(200);
  expect(state.body.result).toMatchObject({
    scene: null,
    observerTokenId: null,
    observers: [],
    gameplay: { ownedTokens: [] },
    view: {
      id: 'map-main',
      mode: 'placement-preview',
      tokens: [],
      presentation: {
        version: 1,
        assets: {
          maps: [
            expect.objectContaining({
              id: 'map-main',
              terrain: expect.objectContaining({ heights: expect.any(Array), biome: null }),
            }),
          ],
        },
      },
    },
  });
  expect(JSON.stringify(state.body.result)).not.toMatch(/Private NPC|token-2|DM SECRET/);
  const denied = await player.request('playerState', [
    { placementGrantId: randomUUID(), presentationVersion: 1 },
  ]);
  expect(denied.status).toBe(403);
  expect(denied.body.result).toBeUndefined();
}, 30000);

test('a grounded grappled player still presents a committed attack', async () => {
  const { campaignId, player } = await table('2024', {
    conditions: ['grappled'],
    gridSize: 25,
    npcPosition: { gridX: 2, gridY: 1 },
  });
  let used;
  for (let attempt = 0; attempt < 8; attempt++) {
    const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    used = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.body.result.sceneRevision,
        charactersRevision: state.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: 'attack:unarmed',
          targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
        },
      },
    ]);
    expect(used.status).toBe(200);
    if (!used.body.result.receipt.rerollRequired) break;
  }
  const { visual } = used.body.result.receipt;
  expect(UNARMED_STRIKE_ACTIONS).toContain(visual.actionId);
  expect(visual).toMatchObject({
    animationKey: getManualAction(visual.actionId).animation.key,
    resolution: { targetId: 'token-2', result: expect.stringMatching(/^(hit|miss)$/) },
  });
}, 30000);

test('a prone owned attacker uses canonical disadvantage with two physical dice while preserving prone and exact action cost', async () => {
  const { campaignId, player } = await table('2024', {
    conditions: ['prone'],
    gridSize: 25,
    npcPosition: { gridX: 2, gridY: 1 },
  });
  let used;
  for (let attempt = 0; attempt < 8; attempt++) {
    const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    used = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.body.result.sceneRevision,
        charactersRevision: state.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: 'attack:unarmed',
          targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
        },
      },
    ]);
    expect(used.status).toBe(200);
    if (!used.body.result.receipt.rerollRequired) break;
  }
  expect(used.body.result.receipt.roll.mode).toBe('disadvantage');
  expect(used.body.result.receipt.visual).toBeUndefined();
  expect(used.body.result.receipt.roll.physics).toHaveLength(2);
  expect(used.body.result.receipt.roll.values).toEqual(
    used.body.result.receipt.roll.physics.map((entry) => entry.value)
  );
  expect(used.body.result.receipt.roll.summary.breakdown).toContain(
    `keep ${Math.min(...used.body.result.receipt.roll.values)}`
  );
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(own.conditions).toContain('prone');
  const scene = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(scene.combat.states[0].budget).toMatchObject({
    actions: 0,
    attacksRemaining: 0,
    attackActionTaken: true,
  });
}, 30000);

test('Scorching Ray resolves every allocated physical attack before one canonical action and slot debit', async () => {
  const { campaignId, player } = await table('2024', {
    gridSize: 25,
    npcPosition: { gridX: 3, gridY: 1 },
    characterUpdates: { classId: 'wizard', level: 3 },
    spells: ['spell:scorching-ray'],
  });
  const first = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const own = JSON.parse(
    first.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  let used;
  for (let attempt = 0; attempt < 8; attempt++) {
    const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    used = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId: randomUUID(),
        sceneRevision: state.body.result.sceneRevision,
        charactersRevision: state.body.result.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: `spell:${own.spells[0].id}`,
          choice: { slotLevel: 2 },
          targeting: { targets: [{ tokenId: 'token-2', count: 3 }] },
        },
      },
    ]);
    expect(used.status).toBe(200);
    if (used.body.result.receipt.rerollRequired)
      expect(used.body.result.receipt.visual).toBeUndefined();
    if (!used.body.result.receipt.rerollRequired) break;
  }
  expect(used.body.result.receipt.visual).toEqual({
    actionId: 'action-cast-quick',
    animationKey: 'actionCastQuick',
    spellImpact: expect.objectContaining({
      damageType: 'fire',
      kind: 'direct',
      cues: [0, 1, 2].map((beat) => expect.objectContaining({ beat, targetId: 'token-2' })),
    }),
  });
  const rolls = used.body.result.receipt.rolls;
  expect(rolls).toHaveLength(3);
  for (const roll of rolls) {
    expect(roll.physical).toBe(true);
    expect(roll.values).toEqual(roll.physics.map((entry) => entry.value));
  }
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical.combat.states[0].budget.actions).toBe(0);
  const history = canonical.combat.histories[0].entries.find((entry) => entry.type === 'use');
  expect(history.targetRolls).toHaveLength(3);
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const updated = JSON.parse(
    after.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.')).value
  );
  expect(updated.slotsUsed[1]).toBe(own.slotsUsed[1] + 1);
}, 30000);

test('public gameplay projects owned canonical action availability and economy without private actor resources', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const actor = before.body.result.gameplay.ownedTokens[0];
  expect(before.body.result.gameplay.ownedTokens).toHaveLength(1);
  expect(actor.economy).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
  expect(actor.availableActions).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'dash', cost: 'action' })])
  );
  const used = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: { actionId: 'dash' },
    },
  ]);
  expect(used.status).toBe(200);
  const state = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(state.body.result.gameplay.ownedTokens[0].economy.actions).toBe(0);
  expect(
    state.body.result.gameplay.ownedTokens[0].availableActions.some((entry) => entry.id === 'dash')
  ).toBe(false);
  expect(JSON.stringify(state.body.result.gameplay)).not.toMatch(/token-2|Private NPC|DM SECRET/);
}, 30000);

test('an owned facing intent changes only canonical facing and spends no movement or action economy', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const sceneBefore = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  const turned = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'facing',
      payload: { angle: Math.PI / 2 },
    },
  ]);
  expect(turned.status).toBe(200);
  expect(turned.body.result.receipt).toMatchObject({
    kind: 'facing',
    tokenId: 'token-1',
    facingAngle: Math.PI / 2,
  });
  const sceneAfter = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(sceneAfter.creatures[0]).toEqual({
    ...sceneBefore.creatures[0],
    facingAngle: Math.PI / 2,
  });
  expect(sceneAfter.combat).toEqual(sceneBefore.combat);
}, 30000);

test('owned pace and locomotion style reuse existing settings without changing saved Speed or movement costs', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const saved = (await host.request('readCharacters', [campaignId])).body.result;
  const updated = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'movement.settings',
      payload: { mode: 'run', type: 'drunk' },
    },
  ]);
  expect(updated.status).toBe(200);
  expect(updated.body.result.receipt).toMatchObject({
    kind: 'movement.settings',
    tokenId: 'token-1',
    movement: { mode: 'run', type: 'drunk' },
  });
  const after = (await host.request('readCharacters', [campaignId])).body.result;
  expect(after.records).toEqual(saved.records);
  const oldScene = JSON.parse(saved.scene);
  const newScene = JSON.parse(after.scene);
  expect(newScene.creatures[0].movement).toEqual({ mode: 'run', type: 'drunk' });
  expect(newScene.combat).toEqual(oldScene.combat);
}, 30000);

test.each(['friendly', 'neutral'])(
  'a %s foreign creature is assumed willing without granting actor ownership',
  async (allegiance) => {
    const { campaignId, player } = await table('2014', {
      characterUpdates: { classId: 'wizard', level: 5 },
      spells: ['spell:fly'],
      npcPosition: { gridX: 2, gridY: 1 },
      sceneTransform: (scene) => {
        scene.creatures.find((entry) => entry.id === 'token-2').allegiance = allegiance;
        return scene;
      },
    });
    const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    const own = JSON.parse(
      before.body.result.records.find((row) => row.key.startsWith('taverntable.character.v1.'))
        .value
    );
    const command = {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: {
        actionId: `spell:${own.spells[0].id}`,
        choice: { slotLevel: 3 },
        targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
      },
    };
    const cast = await player.request('playerCommand', [campaignId, command]);
    expect(cast.status).toBe(200);
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(
      canonical.combat.effects.some(
        (entry) => entry.kind === 'flight' && entry.targetTokenIds.includes('token-2')
      )
    ).toBe(true);
    expect((await player.request('playerState', [{ observerTokenId: 'token-2' }])).status).toBe(
      403
    );
  },
  30000
);

test.each([false, true])(
  'a physical drop lands on the highest foreign floor while DM follows: %s',
  async (follow) => {
    const { campaignId, player } = await table('2024', {
      flightHeightFeet: 20,
      characterUpdates: { hp: { max: 60, current: 60 }, fallTraits: { flySpeed: 60, hover: true } },
      sceneTransform: (scene, library) => {
        const world = CampaignWorld.fromScene(scene, { library, ruleset: '2024' });
        world.addMap({
          id: 'intercept-floor',
          name: 'Supported upper floor',
          originFeet: { x: 0, y: 10, z: 0 },
          quarterTurns: 0,
          base: 'floor',
          grid: scene.grid,
          terrain: { ...scene.terrain, geometry: { version: 1, volumes: [] } },
        });
        const connected = world.save();
        connected.view.focusTokenId = follow ? 'token-1' : null;
        return connected;
      },
    });
    let before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    let dropped;
    for (let attempt = 0; attempt < 8; attempt++) {
      dropped = await player.request('playerCommand', [
        campaignId,
        {
          version: 1,
          commandId: randomUUID(),
          sceneRevision: before.body.result.sceneRevision,
          charactersRevision: before.body.result.revision,
          observerTokenId: 'token-1',
          tokenId: 'token-1',
          kind: 'flight.drop',
          payload: { useSlowFall: false, diceColor: 'amethyst' },
        },
      ]);
      expect(dropped.body.error).toBeUndefined();
      expect(dropped.status).toBe(200);
      if (!dropped.body.result.receipt.rerollRequired) break;
      expect(dropped.body.result.receipt.roll).toBeUndefined();
      const unchanged = JSON.parse(
        (await host.request('readScene', [campaignId])).body.result.scene
      );
      expect(unchanged.creatures[0]).toMatchObject({ mapId: 'map-main', pose: { kind: 'flight' } });
      before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    }
    expect(dropped.status).toBe(200);
    expect(dropped.body.result.receipt).toMatchObject({
      distanceFeet: 10,
      placement: {
        mapId: 'intercept-floor',
        gridX: 1,
        gridY: 1,
        pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
      },
    });
    const roll = dropped.body.result.receipt.roll;
    expect(validateAuthoritativeRoll(roll)).toBe(roll);
    expect(roll).toMatchObject({
      expression: '1d6',
      mapId: 'intercept-floor',
      physical: true,
      physics: [{ type: 'physical-die', sides: 6, color: 'amethyst', cocked: false }],
    });
    expect(roll.values).toEqual(roll.physics.map((die) => die.value));
    expect(dropped.body.result.receipt.result.rawDamage).toBe(roll.total);
    expect(roll.physics[0].frames.length).toBeGreaterThan(20);
    const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
    expect(after.body.result.view.id).toBe('intercept-floor');
    const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
    expect(canonical.view.mapId).toBe(follow ? 'intercept-floor' : 'map-main');
    expect(canonical.view.focusTokenId).toBe(follow ? 'token-1' : null);
    expect(canonical.creatures[0].mapId).toBe('intercept-floor');
  },
  30000
);

test('an authorized cosmetic emote exposes only a visible animation command and never spends actions or moves the actor', async () => {
  const { campaignId, player } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const saved = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  const commandId = randomUUID();
  const emote = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId,
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'emote',
      payload: { actionId: 'emote-rumba' },
    },
  ]);
  expect(emote.status).toBe(200);
  expect(emote.body.result.receipt).toMatchObject({
    kind: 'emote',
    tokenId: 'token-1',
    actionId: 'emote-rumba',
    animationKey: 'jump',
  });
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical).toEqual(saved);
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(
    after.body.result.view.tokens.find((entry) => entry.id === 'token-1').visualCommand
  ).toMatchObject({
    commandId,
    sceneRevision: emote.body.result.applied.sceneRevision,
    actionId: 'emote-rumba',
    animationKey: 'jump',
  });
  expect(
    after.body.result.view.tokens.find((entry) => entry.id === 'token-2').visualCommand
  ).toBeNull();
}, 30000);

test('a participant can preview a combat motion or pose without changing the saved scene', async () => {
  const { campaignId, player } = await table();
  const request = { observerTokenId: 'token-1', presentationVersion: 1 };
  const saved = (await host.request('readScene', [campaignId])).body.result.scene;
  for (const [actionId, animationKey] of [
    ['action-sword-dash-preview', 'combatSwordDashPreview'],
    ['action-hold-cast-preview', 'combatHoldCastPreview'],
  ]) {
    const state = (await player.request('playerState', [request])).body.result;
    const commandId = randomUUID();
    const accepted = await player.request('playerCommand', [
      campaignId,
      {
        version: 1,
        commandId,
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'emote',
        payload: { actionId },
      },
    ]);
    expect(accepted.body.error).toBeUndefined();
    expect(accepted.status).toBe(200);
    const result = accepted.body.result;
    expect(validatePlayerCommandResult(result, { cachedAssets: state.publicScene.assets })).toBe(
      result
    );
    expect(
      result.state.publicScene.updates.filter((entry) => entry.commandId === commandId)
    ).toEqual([
      expect.objectContaining({ kind: 'emote', tokenId: 'token-1', actionId, animationKey }),
    ]);
    expect(result.state.gameplay.ownedTokens).toEqual(state.gameplay.ownedTokens);
    expect(result.state.revision).toBe(state.revision);
    expect((await host.request('readScene', [campaignId])).body.result.scene).toBe(saved);
  }
}, 30000);

test('a same-ID retry after the DM relocates an actor follows its authorized map without disclosing or replaying the old room', async () => {
  const { campaignId, player } = await table('2024', {
    sceneTransform: (scene, library) => {
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addMap({
        id: 'destination',
        name: 'Destination room',
        base: 'floor',
        originFeet: { x: 0, y: 10, z: 0 },
        quarterTurns: 0,
        grid: scene.grid,
        terrain: scene.terrain,
      });
      const saved = world.save();
      saved.maps.find(({ id }) => id === 'map-main').base = 'floor';
      return saved;
    },
  });
  const before = (
    await player.request('playerState', [
      {
        observerTokenId: 'token-1',
        presentationVersion: 1,
      },
    ])
  ).body.result;
  expect(before.publicScene.assets.maps.map(({ id }) => id)).toEqual(['map-main']);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: before.sceneRevision,
    charactersRevision: before.revision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'move',
    payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    view: { mapId: 'map-main', assetKey: before.publicScene.assetKey },
  };
  expect((await player.request('playerCommand', [campaignId, command])).status).toBe(200);
  const current = (await host.request('readCharacters', [campaignId])).body.result;
  const relocated = JSON.parse(current.scene);
  Object.assign(
    relocated.creatures.find(({ id }) => id === 'token-1'),
    {
      mapId: 'destination',
      gridX: 1,
      gridY: 1,
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
    }
  );
  relocated.view.mapId = 'destination';
  relocated.view.focusTokenId = 'token-1';
  expect(
    (
      await host.request('commitScene', [
        campaignId,
        {
          ruleset: '2024',
          revision: current.sceneRevision,
          charactersRevision: current.revision,
          scene: JSON.stringify(relocated),
        },
      ])
    ).status
  ).toBe(200);
  const retry = await player.request('playerCommand', [campaignId, command]);
  expect(retry.status).toBe(200);
  expect(retry.body.result.outcome).toBe('duplicate');
  expect(retry.body.result.state.publicScene.assets.maps.map(({ id }) => id)).toEqual([
    'destination',
  ]);
  expect(retry.body.result.receipt.motion).toBeUndefined();
  expect(retry.body.result.receipt.route).toBeUndefined();
  expect(retry.body.result.receipt.placement).toBeUndefined();
  expect(() =>
    validatePlayerCommandResult(retry.body.result, {
      cachedAssets: before.publicScene.assets,
    })
  ).not.toThrow();
}, 30000);

test('owned Undo reuses the canonical last-use receipt and retries cannot refund an action twice', async () => {
  const { campaignId, player, invite } = await table();
  const before = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  const dash = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: before.body.result.sceneRevision,
      charactersRevision: before.body.result.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.use',
      payload: { actionId: 'dash' },
    },
  ]);
  expect(dash.status).toBe(200);
  expect(dash.body.result.state.gameplay.ownedTokens[0].canUndo).toBe(true);
  const refreshed = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(refreshed.body.result.gameplay.ownedTokens[0].canUndo).toBe(true);
  const joined = await request(
    host.url + '/api/session/join',
    { invite },
    {
      'Content-Type': 'application/json',
    }
  );
  expect(joined.status).toBe(200);
  const otherSession = participant(
    host.url,
    joined.headers['set-cookie'][0].split(';')[0],
    joined.body.csrf
  );
  const otherState = await otherSession.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(otherState.body.result.gameplay.ownedTokens[0].canUndo).toBe(false);
  const foreignUndo = await otherSession.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: dash.body.result.applied.sceneRevision,
      charactersRevision: dash.body.result.applied.charactersRevision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'action.undo',
      payload: {},
    },
  ]);
  expect(foreignUndo.status).toBe(422);
  expect(foreignUndo.body.code).toBe('undo-unavailable');
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: dash.body.result.applied.sceneRevision,
      charactersRevision: dash.body.result.applied.charactersRevision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result.state.gameplay.ownedTokens[0].canUndo).toBe(true);
  const command = {
    version: 1,
    commandId: randomUUID(),
    sceneRevision: moved.body.result.applied.sceneRevision,
    charactersRevision: moved.body.result.applied.charactersRevision,
    observerTokenId: 'token-1',
    tokenId: 'token-1',
    kind: 'action.undo',
    payload: {},
  };
  const undone = await player.request('playerCommand', [campaignId, command]);
  expect(undone.status).toBe(200);
  expect(undone.body.result.receipt).toMatchObject({
    kind: 'action.undo',
    tokenId: 'token-1',
  });
  const replay = await player.request('playerCommand', [campaignId, command]);
  expect(replay.body.result.outcome).toBe('duplicate');
  const after = await player.request('playerState', [{ observerTokenId: 'token-1' }]);
  expect(after.body.result.gameplay.ownedTokens[0].canUndo).toBe(false);
  expect(after.body.result.gameplay.ownedTokens[0].economy.actions).toBe(1);
  expect(after.body.result.gameplay.ownedTokens[0].movement.allowanceFeet).toBe(30);
  expect(after.body.result.gameplay.ownedTokens[0].movement.spentFeet).toBe(5);
  const canonical = JSON.parse((await host.request('readScene', [campaignId])).body.result.scene);
  expect(canonical.combat.histories[0].entries[0].undone).toBe(true);
}, 30000);

test('the finalized browser snapshot publishes publicScene and canonical commands/ownedTokens without a private restore snapshot', async () => {
  const { player } = await table();
  const response = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(response.status).toBe(200);
  const state = response.body.result;
  expect(state.scene).toBeNull();
  expect(state.publicScene).toMatchObject({
    version: 1,
    presentation: { mapId: 'map-main', focusTokenId: 'token-1' },
    assets: { maps: [expect.objectContaining({ id: 'map-main' })] },
    actors: [
      expect.objectContaining({ id: 'token-1', owned: true, mapId: 'map-main' }),
      expect.objectContaining({ id: 'token-2', owned: false, characterId: null }),
    ],
    updates: [],
  });
  expect(state.gameplay).toMatchObject({
    version: 1,
    commands: expect.arrayContaining(['move']),
    ownedTokens: [
      { tokenId: 'token-1', availability: { move: { allowed: true, code: 'allowed' } } },
    ],
    turn: { active: true, number: 1, tokenId: 'token-1' },
  });
  expect(state.publicScene).not.toHaveProperty('combat');
  expect(state.publicScene).not.toHaveProperty('tokenCounters');
  expect(JSON.stringify(state.publicScene)).not.toContain('DM SECRET NOTES');
}, 30000);

test('the browser-safe public validator accepts the actual producer and rejects private restore data', async () => {
  const { player } = await table();
  const response = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  expect(validatePlayerState(response.body.result)).toBe(response.body.result);
  const privateSnapshot = JSON.parse(JSON.stringify(response.body.result));
  privateSnapshot.publicScene.combat = { secretActorId: 'hidden-token' };
  expect(() => validatePlayerState(privateSnapshot)).toThrow(/public|private/i);
}, 30000);

test('the finalized tokenId/view command returns a completed five-foot route with explicit FROM and fresh authorized state', async () => {
  const { campaignId, player } = await table();
  const response = await player.request('playerState', [
    { observerTokenId: 'token-1', presentationVersion: 1 },
  ]);
  const before = response.body.result;
  const from = {
    mapId: 'map-main',
    gridX: 1,
    gridY: 1,
    facingAngle: 0,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  };
  const commandId = randomUUID();
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId,
      sceneRevision: before.sceneRevision,
      charactersRevision: before.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
      view: { mapId: 'map-main', assetKey: before.publicScene.assetKey },
    },
  ]);
  expect(moved.status).toBe(200);
  const result = moved.body.result;
  expect(result).toMatchObject({
    version: 1,
    commandId,
    outcome: 'applied',
    applied: { sceneRevision: before.sceneRevision + 1, charactersRevision: before.revision },
    receipt: {
      kind: 'move',
      tokenId: 'token-1',
      costFeet: 5,
      budget: { movementSpentFeet: 5, movementRemainingFeet: 25 },
      motion: { kind: 'walk', completed: true, from },
    },
  });
  expect(result.receipt.route).toHaveLength(1);
  expect(result.receipt.route[0]).toMatchObject({
    mapId: 'map-main',
    gridX: 2,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
  });
  expect(result.receipt.motion.route).toEqual(result.receipt.route);
  expect(validatePlayerState(result.state)).toBe(result.state);
  expect(result.state.publicScene.assets).toBeNull();
  expect(result.state.publicScene.updates).toEqual([
    expect.objectContaining({
      commandId,
      tokenId: 'token-1',
      kind: 'move',
      motion: result.receipt.motion,
      sceneRevision: result.applied.sceneRevision,
      charactersRevision: result.applied.charactersRevision,
    }),
  ]);
  expect(validatePlayerCommandResult(result, { cachedAssets: before.publicScene.assets })).toBe(
    result
  );
  const invalidResult = JSON.parse(JSON.stringify(result));
  invalidResult.receipt.motion.from.mapId = 'unauthorized-map';
  expect(() =>
    validatePlayerCommandResult(invalidResult, { cachedAssets: before.publicScene.assets })
  ).toThrow();
}, 30000);

test('a player-first commit makes stale DM scene writes a typed CAS conflict without changing poses or resources', async () => {
  const { campaignId, player } = await table();
  const original = (await host.request('readCharacters', [campaignId])).body.result;
  const state = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: state.sceneRevision,
      charactersRevision: state.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  const canonical = (await host.request('readCharacters', [campaignId])).body.result;
  const stale = await host.request('commitScene', [
    campaignId,
    {
      ruleset: '2024',
      revision: original.sceneRevision,
      charactersRevision: original.revision,
      scene: original.scene,
    },
  ]);
  expect(stale.status).toBe(409);
  expect(stale.body.code).toBe('stale-revision');
  expect(stale.body.current).toEqual({
    sceneRevision: canonical.sceneRevision,
    charactersRevision: canonical.revision,
  });
  expect((await host.request('readCharacters', [campaignId])).body.result).toEqual(canonical);
}, 30000);

test('continuous unrelated DM checkpoints do not reject an old player movement intent', async () => {
  const { campaignId, player } = await table();
  const baseline = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  for (let step = 0; step < 8; step++) {
    const saved = (await host.request('readCharacters', [campaignId])).body.result;
    const scene = JSON.parse(saved.scene);
    const dm = scene.creatures.find(({ id }) => id === 'token-2');
    dm.gridX = Math.max(0, dm.gridX - 1);
    dm.pose.world.x = dm.gridX + 0.5;
    const committed = await host.request('commitScene', [
      campaignId,
      {
        ruleset: scene.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    expect(committed.status).toBe(200);
  }
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: baseline.sceneRevision,
      charactersRevision: baseline.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(200);
  expect(moved.body.result.receipt).toMatchObject({
    kind: 'move',
    tokenId: 'token-1',
    placement: { gridX: 2, gridY: 1 },
  });
}, 30000);

test('an unrelated actor rebase still rejects when the player actor changed', async () => {
  const { campaignId, player } = await table();
  const baseline = (
    await player.request('playerState', [{ observerTokenId: 'token-1', presentationVersion: 1 }])
  ).body.result;
  const saved = (await host.request('readCharacters', [campaignId])).body.result;
  const scene = JSON.parse(saved.scene);
  const playerActor = scene.creatures.find(({ id }) => id === 'token-1');
  playerActor.gridX = 3;
  playerActor.pose.world.x = 3.5;
  await host.request('commitScene', [
    campaignId,
    {
      ruleset: scene.ruleset,
      revision: saved.sceneRevision,
      charactersRevision: saved.revision,
      scene: JSON.stringify(scene),
    },
  ]);
  const moved = await player.request('playerCommand', [
    campaignId,
    {
      version: 1,
      commandId: randomUUID(),
      sceneRevision: baseline.sceneRevision,
      charactersRevision: baseline.revision,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
    },
  ]);
  expect(moved.status).toBe(409);
  expect(moved.body.code).toBe('stale-revision');
}, 30000);
