/** @jest-environment node */
import { createTestWorkspace } from '../helpers/campaignWorkspace.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { randomBytes, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';

import { testIndexedDB } from '../helpers/indexedDB.js';
import { sceneState } from '../helpers/sceneState.js';
import { TerrainGeometry } from '../../src/terrain/TerrainGeometry.js';
import { defaultMenuAppearance } from '../../src/config/MenuAppearance.js';

const root = path.resolve(__dirname, '..', '..');
let folder;
let processes;

function proxyRequest(url, headers, body = null) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: body === null ? 'GET' : 'POST',
        headers,
        agent: false,
      },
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
    request.on('error', reject);
    request.end(body === null ? undefined : JSON.stringify(body));
  });
}

async function start(extraArgs = [], extraEnv = {}) {
  const child = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', folder, ...extraArgs],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE: undefined, ...extraEnv },
    }
  );
  processes.add(child);
  let errors = '';
  child.stderr.on('data', (chunk) => {
    errors = (errors + chunk.toString()).slice(-4000);
  });
  const url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Host startup timed out: ${errors}`)), 15000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Host exited (${code}): ${errors}`));
    });
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      const line = output.split('\n').find((entry) => entry.startsWith('TavernTable host ready '));
      if (line) {
        clearTimeout(timer);
        resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
      }
    });
  });
  const key = extraArgs.includes('--dev')
    ? undefined
    : (await fs.readFile(path.join(folder, 'host-access-key'), 'utf8')).trim();
  const login = await fetch(url + '/api/session/host', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  });
  if (!login.ok) throw new Error('The local test operator could not sign in');
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const host = await (await fetch(url + '/api/host', { headers: { Cookie: cookie } })).json();
  return {
    child,
    url,
    host,
    cookie,
    async request(operation, args = [], overrides = {}) {
      const response = await fetch(url + '/api/campaigns', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TavernTable-Host': host.token,
          Cookie: cookie,
          ...overrides,
        },
        body: JSON.stringify({ operation, args }),
      });
      return { status: response.status, ...(await response.json()) };
    },
  };
}

async function terminate(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-host-process-'));
  processes = new Set();
});
afterEach(async () => {
  await Promise.all([...processes].map(terminate));
  await fs.rm(folder, { recursive: true, force: true });
});

test('development startup needs no host key while retaining session, CSRF and player boundaries', async () => {
  const host = await start(['--dev']);
  await expect(fs.access(path.join(folder, 'host-access-key'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  const missing = await fetch(host.url + '/api/session');
  expect(missing.status).toBe(401);
  expect(await missing.json()).toMatchObject({ code: 'local-development' });
  expect(host.host.identity.role).toBe('dm');
  expect((await host.request('list', [], { Cookie: '' })).status).toBe(401);
  expect((await host.request('list', [], { 'X-TavernTable-Host': '' })).status).toBe(403);
  for (const header of ['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto']) {
    const forwarded = await fetch(host.url + '/api/session/host', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [header]: 'synthetic-proxy' },
      body: '{}',
    });
    expect(forwarded.status).toBe(403);
  }
  const crossOrigin = await fetch(host.url + '/api/session/host', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://unrelated.invalid' },
    body: '{}',
  });
  expect(crossOrigin.status).toBe(403);
  const campaign = (await host.request('create', [{ name: 'Development', ruleset: '2014' }]))
    .result;
  const invitation = (await host.request('createInvite', [campaign.id, { name: 'Local player' }]))
    .result;
  const joined = await fetch(host.url + '/api/session/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite: invitation.invite }),
  });
  expect(joined.status).toBe(200);
  const player = await joined.json();
  const playerCookie = joined.headers.get('set-cookie').split(';')[0];
  const identity = await fetch(host.url + '/api/session', { headers: { Cookie: playerCookie } });
  expect(await identity.json()).toMatchObject({ role: 'player' });
  expect(
    (
      await host.request('list', [], {
        Cookie: playerCookie,
        'X-TavernTable-Host': player.csrf,
      })
    ).status
  ).toBe(403);
});

test.each([
  [['--public-origin', 'https://table.example.invalid'], {}],
  [[], { NODE_ENV: 'production' }],
])('development startup rejects public or production configuration (%j)', async (args, env) => {
  await expect(start(['--dev', ...args], env)).rejects.toThrow(
    /development.*production or a public origin/i
  );
});

test('account appearance saves user-chosen colors with sign-in and CSRF, surviving a new host process', async () => {
  const host = await start();
  const endpoint = host.url + '/api/session/appearance';
  expect((await fetch(endpoint)).status).toBe(401);
  const appearance = {
    ...defaultMenuAppearance(),
    preset: 'botanical',
    mode: 'system',
    opacity: 25,
  };
  appearance.custom.enabled = true;
  appearance.custom.features.titlebar = 'retro';
  appearance.custom.features.transparency = 'glass';
  appearance.custom.light.text = appearance.custom.light.surface;
  appearance.custom.dark.text = appearance.custom.dark.background;
  const request = { revision: 0, appearance };
  const post = (body, csrf) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        Cookie: host.cookie,
        'Content-Type': 'application/json',
        ...(csrf ? { 'X-TavernTable-Host': csrf } : {}),
      },
      body: JSON.stringify(body),
    });
  expect((await post(request)).status).toBe(403);
  expect((await post({ ...request, uid: 'another-account' }, host.host.token)).status).toBe(400);
  const saved = await post(request, host.host.token);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ version: 1, revision: 1, appearance });
  await terminate(host.child);
  const restarted = await start();
  const restored = await fetch(restarted.url + '/api/session/appearance', {
    headers: { Cookie: restarted.cookie },
  });
  expect(await restored.json()).toEqual({ version: 1, revision: 1, appearance });
});

test('local protected keys require direct authenticated campaign access and stop after revocation', async () => {
  const key = randomBytes(32).toString('base64');
  const filename = path.join(folder, 'private-model-keys.json');
  await fs.writeFile(filename, JSON.stringify({ version: 1, keys: { 'fixture-pack-v1': key } }));
  const host = await start([], { TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE: filename });
  const session = await (
    await fetch(host.url + '/api/session', { headers: { Cookie: host.cookie } })
  ).json();
  expect(session.localProtectedAssets).toBe(true);
  const first = (await host.request('create', [{ name: 'Protected table', ruleset: '2024' }]))
    .result;
  const second = (await host.request('create', [{ name: 'Other table', ruleset: '2024' }])).result;
  const request = (cookie, csrf, campaignId, headers = {}) =>
    fetch(host.url + '/api/protected-asset-key', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'X-TavernTable-Host': csrf,
        ...headers,
      },
      body: JSON.stringify({ campaignId, keyId: 'fixture-pack-v1' }),
    });
  expect((await request('', '', first.id)).status).toBe(401);
  expect((await request(host.cookie, 'wrong', first.id)).status).toBe(403);
  expect(
    (await request(host.cookie, session.csrf, first.id, { Origin: 'https://unrelated.invalid' }))
      .status
  ).toBe(403);
  expect(
    (await request(host.cookie, session.csrf, first.id, { 'X-Forwarded-For': '203.0.113.1' }))
      .status
  ).toBe(403);
  const ownerKey = await request(host.cookie, session.csrf, first.id);
  expect(ownerKey.status).toBe(200);
  expect(ownerKey.headers.get('cache-control')).toBe('no-store');
  expect(await ownerKey.json()).toEqual({ version: 1, keyId: 'fixture-pack-v1', key });

  const invitation = (await host.request('createInvite', [first.id, { name: 'Local player' }]))
    .result;
  const joined = await fetch(host.url + '/api/session/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite: invitation.invite }),
  });
  const player = await joined.json();
  const cookie = joined.headers.get('set-cookie').split(';')[0];
  expect(player.localProtectedAssets).toBe(true);
  expect((await request(cookie, player.csrf, second.id)).status).toBe(403);
  expect((await request(cookie, player.csrf, first.id)).status).toBe(200);

  const pending = http.request(host.url + '/api/protected-asset-key', {
    method: 'POST',
    agent: false,
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-TavernTable-Host': player.csrf,
      Expect: '100-continue',
    },
  });
  const pendingStatus = new Promise((resolve, reject) => {
    pending.once('response', (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode));
      response.once('error', reject);
    });
    pending.once('error', reject);
  });
  const started = new Promise((resolve, reject) => {
    pending.once('continue', resolve);
    pending.once('error', reject);
  });
  pending.flushHeaders();
  await started;
  expect((await host.request('revokeInvite', [first.id, invitation.id])).status).toBe(200);
  pending.end(JSON.stringify({ campaignId: first.id, keyId: 'fixture-pack-v1' }));
  expect(await pendingStatus).toBe(401);
  expect((await request(cookie, player.csrf, first.id)).status).toBe(401);
}, 30000);

test('unconfigured local hosts do not advertise or provide protected keys', async () => {
  const host = await start();
  const session = await (
    await fetch(host.url + '/api/session', { headers: { Cookie: host.cookie } })
  ).json();
  expect(session).not.toHaveProperty('localProtectedAssets');
  const response = await fetch(host.url + '/api/protected-asset-key', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: host.cookie,
      'X-TavernTable-Host': session.csrf,
    },
    body: JSON.stringify({ campaignId: 'missing', keyId: 'fixture-pack-v1' }),
  });
  expect(response.status).toBe(503);
  expect((await response.json()).error).toMatch(/not configured/i);
}, 30000);

test('authenticated live notifications publish committed changes and reject anonymous subscribers', async () => {
  const host = await start();
  expect((await fetch(host.url + '/api/events')).status).toBe(401);
  const campaign = (await host.request('create', [{ name: 'Live table', ruleset: '2024' }])).result;
  const controller = new AbortController();
  const response = await fetch(host.url + '/api/events', {
    headers: { Cookie: host.cookie },
    signal: controller.signal,
  });
  const reader = response.body.getReader();
  try {
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    await reader.read();
    await host.request('update', [campaign.id, { name: 'Live update' }]);
    const message = new TextDecoder().decode((await reader.read()).value);
    expect(message).toContain('event: campaign');
    expect(message).toContain(campaign.id);
    expect(message).toContain('"kind":"update"');
    expect(message).not.toContain(host.host.token);
  } finally {
    controller.abort();
    await reader.cancel().catch((error) => {
      if (error.name !== 'AbortError') throw error;
    });
  }
}, 30000);

test('a configured internet origin requires HTTPS proxying and cannot sign in as the host', async () => {
  const origin = 'https://table.example.invalid';
  const host = await start(['--public-origin', origin]);
  const headers = { Host: new URL(origin).host, Origin: origin };
  expect((await proxyRequest(host.url + '/api/session', headers)).status).toBe(426);
  const key = (await fs.readFile(path.join(folder, 'host-access-key'), 'utf8')).trim();
  const response = await proxyRequest(
    host.url + '/api/session/host',
    {
      ...headers,
      'X-Forwarded-Proto': 'https',
      'Content-Type': 'application/json',
    },
    { key }
  );
  expect(response.status).toBe(403);
  const campaign = (await host.request('create', [{ name: 'HTTPS table', ruleset: '2024' }]))
    .result;
  const invitation = (await host.request('createInvite', [campaign.id, { name: 'Remote player' }]))
    .result;
  const join = await proxyRequest(
    host.url + '/api/session/join',
    {
      ...headers,
      'X-Forwarded-Proto': 'https',
      'Content-Type': 'application/json',
    },
    { invite: invitation.invite }
  );
  expect(join.status).toBe(200);
  expect(join.headers['set-cookie'][0]).toContain('HttpOnly');
  expect(join.headers['set-cookie'][0]).toContain('SameSite=Strict');
  expect(join.headers['set-cookie'][0]).toContain('Secure');
  expect((await host.request('list', [], { Origin: 'https://unrelated.invalid' })).status).toBe(
    403
  );
}, 30000);

test('acknowledged campaign state survives killing the host process and an independent client reconnect', async () => {
  const first = await start();
  const created = await first.request('create', [{ name: 'Restart proof', ruleset: '2024' }]);
  expect(created.status).toBe(200);
  const id = created.result.id;
  expect(
    (
      await first.request('commitCharacters', [
        id,
        {
          ruleset: '2024',
          revision: 0,
          records: [
            { key: 'character', value: '{"hp":7,"slotsUsed":[1,2],"favorites":["spell:fly"]}' },
          ],
          scene: {
            revision: 0,
            value: '{"version":3,"maps":[{"id":"floor"}],"turn":17,"effects":["fly"]}',
          },
        },
      ])
    ).status
  ).toBe(200);
  const before = (await first.request('readCharacters', [id])).result;
  await terminate(first.child);
  const reopened = await start();
  const after = await reopened.request('readCharacters', [id]);
  expect(after.status).toBe(200);
  expect(after.result).toEqual(before);
  expect((await reopened.request('list')).result.map((entry) => entry.id)).toEqual([id]);
  expect(
    (await reopened.request('list', [], { 'X-TavernTable-Host': first.host.token })).status
  ).toBe(403);
}, 30000);

test('host sign-in throttling rejects the thirty-first attempt from one client', async () => {
  const host = await start();
  for (let attempt = 0; attempt < 29; attempt++) {
    const response = await fetch(host.url + '/api/session/host', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'definitely-incorrect-host-key' }),
    });
    expect(response.status).toBe(401);
  }
  const limited = await fetch(host.url + '/api/session/host', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'definitely-incorrect-host-key' }),
  });
  expect(limited.status).toBe(429);
}, 30000);

test('concurrent clients cannot overwrite newer character or scene revisions', async () => {
  const host = await start();
  const id = (await host.request('create', [{ name: 'Two clients', ruleset: '2014' }])).result.id;
  const results = await Promise.all(
    ['first', 'second'].map((value) =>
      host.request('commitCharacters', [
        id,
        {
          ruleset: '2014',
          revision: 0,
          records: [{ key: 'resource', value }],
          scene: { revision: 0, value: JSON.stringify({ chosen: value }) },
        },
      ])
    )
  );
  expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  const saved = (await host.request('readCharacters', [id])).result;
  expect(saved.revision).toBe(1);
  expect(saved.sceneRevision).toBe(1);
  expect(JSON.parse(saved.scene).chosen).toBe(saved.records[0].value);
}, 30000);

test('the local host serves pinned browser engines and addon imports without exposing dependency internals', async () => {
  const server = await start();
  const html = await (await fetch(server.url)).text();
  expect(html).not.toContain('https://cdn.jsdelivr.net/npm/three@');
  expect(html).not.toContain('https://cdn.jsdelivr.net/npm/cannon-es@');
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;
  for (const specifier of ['three', 'cannon-es', 'three/examples/jsm/loaders/GLTFLoader.js']) {
    const response = await fetch(new URL(map[specifier], server.url));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/javascript');
    expect((await response.text()).length).toBeGreaterThan(100);
  }
  const utility = new URL(
    '../utils/BufferGeometryUtils.js',
    new URL(map['three/examples/jsm/loaders/GLTFLoader.js'], server.url)
  );
  expect((await fetch(utility)).status).toBe(200);
  const head = await fetch(new URL(map.three, server.url), { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(Number(head.headers.get('content-length'))).toBeGreaterThan(100);
  for (const pathname of [
    '/node_modules/three/package.json',
    '/vendor/npm/three@0.170.0/package.json',
    '/vendor/npm/three@0.171.0/build/three.module.js',
    '/vendor/npm/cannon-es@0.20.0/package.json',
    '/vendor/npm/three@0.170.0/examples/jsm/%2E%2E%2Fpackage.json',
  ])
    expect((await fetch(new URL(pathname, server.url))).status).toBe(404);
});

test('the local host rejects foreign origins, missing tokens and non-public static files', async () => {
  const host = await start();
  expect((await host.request('list', [], { Origin: 'https://unrelated.invalid' })).status).toBe(
    403
  );
  expect((await host.request('list', [], { 'X-TavernTable-Host': '' })).status).toBe(403);
  expect((await host.request('close')).status).toBe(400);
  expect((await fetch(host.url + '/.git/config')).status).toBe(404);
  expect((await fetch(host.url + '/tools/local-host.js')).status).toBe(404);
  expect(
    (await fetch(host.url + '/assets%5C..%5Ctools%5Clocal-host.js', { method: 'HEAD' })).status
  ).toBe(404);
  expect(
    (await fetch(host.url + '/src/campaigns/CampaignStore.js')).headers.get('content-type')
  ).toContain('javascript');
  expect((await fetch(host.url + '/')).status).toBe(200);
}, 30000);

test('automatic/manual JSON backup files are discoverable and restore without replacing the original', async () => {
  const host = await start();
  const id = (await host.request('create', [{ name: 'JSON snapshots', ruleset: '2024' }])).result
    .id;
  expect((await host.request('backupStatus', [id])).result).toMatchObject({
    state: 'pending',
    retain: 20,
    intervalMs: 300000,
  });
  const snapshot = await host.request('backupNow', [id]);
  expect(snapshot.status).toBe(200);
  const text = (await host.request('readBackup', [id, snapshot.result.name])).result;
  expect(JSON.parse(text)).toMatchObject({ format: 'taverntable-campaign', version: 2 });
  const copy = await host.request('importBackup', [text]);
  expect(copy.result.id).not.toBe(id);
  expect((await host.request('list')).result).toHaveLength(2);
  expect(
    (await fs.readdir(path.join(folder, 'backups', id))).filter((name) => name.endsWith('.json'))
  ).toHaveLength(1);
}, 30000);

test('host imports reject semantically invalid scenes without creating a campaign copy', async () => {
  const host = await start();
  const id = (await host.request('create', [{ name: 'Import validation', ruleset: '2024' }])).result
    .id;
  const snapshot = await host.request('backupNow', [id]);
  const text = (await host.request('readBackup', [id, snapshot.result.name])).result;
  const malformed = JSON.parse(text);
  malformed.scene = '{';

  const imported = await host.request('importBackup', [JSON.stringify(malformed)]);

  expect(imported.status).toBe(400);
  expect((await host.request('list')).result).toHaveLength(1);
}, 30000);

test.each([
  ['malformed primary character JSON', [{ key: 'taverntable.character.v1.broken', value: '{' }]],
  [
    'orphaned companion character data',
    [{ key: 'taverntable.character-rest.v1.missing', value: '{}' }],
  ],
])(
  'host imports reject %s before creating a campaign copy',
  async (_label, records) => {
    const host = await start();
    const id = (await host.request('create', [{ name: 'Import records', ruleset: '2024' }])).result
      .id;
    const snapshot = await host.request('backupNow', [id]);
    const malformed = JSON.parse(
      (await host.request('readBackup', [id, snapshot.result.name])).result
    );
    malformed.records = records;

    const imported = await host.request('importBackup', [JSON.stringify(malformed)]);

    expect(imported.status).toBe(400);
    expect((await host.request('list')).result).toHaveLength(1);
  },
  30000
);

test('doors hide room geometry, enforce nearby player access and DM locks, and persist individual room visits', async () => {
  let host = await start();
  const workspace = await createTestWorkspace({
    fetch,
    indexedDB: testIndexedDB(),
    crypto: webcrypto,
    baseURL: host.url + '/',
  });
  let campaignId, hero, secondHero;
  try {
    const campaign = await workspace.create({ name: 'Castle doors', ruleset: '2024' });
    const opened = await workspace.open(campaign.id);
    hero = await opened.library.create('First player');
    secondHero = await opened.library.create('Second player');
    const base = sceneState({ ruleset: '2024', characterId: hero, name: 'First player' });
    base.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
    base.creatures[0].gridX = 0;
    base.creatures[0].gridY = 2;
    base.creatures[0].pose.world = { x: 0.5, y: 0, z: 2.5 };
    const geometry = new TerrainGeometry({
      widthFeet: 25,
      depthFeet: 25,
      getTerrainHeightFeet: () => 0,
    });
    geometry.addSolid({
      id: 'wall',
      materialStyle: 'brick',
      materialColor: 0xaaaaaa,
      bounds: { min: { x: 5, y: 0, z: 0 }, max: { x: 6, y: 10, z: 25 } },
    });
    geometry.carve({
      id: 'doorway',
      bounds: { min: { x: 4.5, y: 0, z: 10 }, max: { x: 6.5, y: 7, z: 15 } },
    });
    const scene = {
      version: 3,
      ruleset: '2024',
      maps: [
        {
          id: 'outside',
          name: 'Courtyard',
          base: 'ground',
          originFeet: { x: 0, y: 0, z: 0 },
          quarterTurns: 0,
          grid: base.grid,
          terrain: { ...base.terrain, geometry: geometry.save() },
        },
        {
          id: 'room',
          name: 'UNENTERED ROOM',
          base: 'floor',
          originFeet: { x: 5, y: 0, z: 5 },
          quarterTurns: 0,
          grid: base.grid,
          terrain: base.terrain,
        },
      ],
      creatures: [
        { ...base.creatures[0], mapId: 'outside' },
        {
          ...base.creatures[0],
          id: 'token-2',
          instanceNumber: 2,
          characterId: secondHero,
          name: 'Second player',
          mapId: 'outside',
        },
      ],
      tokenCounters: { nextId: 2, types: base.tokenCounters.types.map(([type]) => [type, 2]) },
      combat: base.combat,
      view: { mapId: 'outside', focusTokenId: null, camera: base.camera },
      connections: [
        {
          id: 'castle-door',
          name: 'Wooden door',
          kind: 'door',
          feature: { mapId: 'outside', volumeIds: ['doorway'] },
          ends: [
            { mapId: 'outside', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
            { mapId: 'room', positionFeet: { x: 2.5, y: 0, z: 7.5 } },
          ],
          pathFeet: [],
        },
      ],
    };
    const backup = JSON.parse(await workspace.exportBackup(campaign.id));
    backup.scene = JSON.stringify(scene);
    campaignId = (await host.request('importBackup', [JSON.stringify(backup)])).result.id;
  } finally {
    workspace.close();
  }
  const invites = [];
  for (const [name, characterId] of [
    ['First', hero],
    ['Second', secondHero],
  ]) {
    const invitation = (await host.request('createInvite', [campaignId, { name }])).result;
    await host.request('assignCharacter', [campaignId, invitation.id, characterId, true]);
    invites.push(invitation);
  }
  async function join(invitation) {
    const response = await fetch(host.url + '/api/session/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: invitation.invite }),
    });
    const profile = await response.json();
    const cookie = response.headers.get('set-cookie').split(';')[0];
    return (operation, args) =>
      host.request(operation, args, {
        Cookie: cookie,
        'X-TavernTable-Host': profile.csrf,
      });
  }
  let player = await join(invites[0]);
  const state = async () => {
    const response = await player('playerState', [{}]);
    if (response.status !== 200) throw new Error(response.error);
    return response.result;
  };
  const initial = await state();
  expect(initial.maps).toEqual([{ id: 'outside', name: 'Courtyard' }]);
  expect(JSON.stringify(initial)).not.toContain('UNENTERED ROOM');
  expect(initial.visitedRoomIds).toEqual([]);
  expect(initial.doors).toEqual([
    { id: 'castle-door', name: 'Wooden door', open: false, locked: false },
  ]);
  expect((await player('playerState', [{ mapId: 'room' }])).status).toBe(403);
  const change = (revision, extra = {}) => ({
    doorId: 'castle-door',
    observerTokenId: 'token-1',
    sceneRevision: revision,
    open: true,
    ...extra,
  });
  expect(
    (await player('doorState', [campaignId, change(initial.sceneRevision, { locked: false })]))
      .status
  ).toBe(403);
  expect(
    (
      await player('doorState', [
        campaignId,
        change(initial.sceneRevision, { observerTokenId: 'token-2' }),
      ])
    ).status
  ).toBe(403);
  expect((await player('doorState', [campaignId, change(initial.sceneRevision)])).status).toBe(200);
  expect((await player('doorState', [campaignId, change(initial.sceneRevision)])).status).toBe(409);
  const opened = await state();
  expect(opened.maps.map(({ id }) => id)).toContain('room');
  expect(opened.view.terrainKey).not.toBe(initial.view.terrainKey);
  expect(opened.view.terrain.constructionMaterials).toBeDefined();
  expect((await player('playerState', [{ mapId: 'room' }])).status).toBe(200);
  expect(
    (
      await host.request('doorState', [
        campaignId,
        change(opened.sceneRevision, { open: false, locked: true }),
      ])
    ).status
  ).toBe(200);
  const locked = await state();
  expect(locked.maps.map(({ id }) => id)).not.toContain('room');
  expect((await player('doorState', [campaignId, change(locked.sceneRevision)])).status).toBe(403);
  expect(
    (await host.request('doorState', [campaignId, change(locked.sceneRevision, { locked: false })]))
      .status
  ).toBe(200);
  const shared = (await host.request('readCharacters', [campaignId])).result;
  const scene = JSON.parse(shared.scene);
  const actor = scene.creatures[0];
  actor.mapId = 'room';
  actor.gridX = 0;
  actor.gridY = 1;
  actor.pose.world = { x: 0.5, y: 0, z: 1.5 };
  const accessLock = new DatabaseSync(path.join(folder, 'access.sqlite'));
  accessLock.exec('BEGIN IMMEDIATE');
  let visitCommit;
  try {
    visitCommit = await host.request('commitScene', [
      campaignId,
      {
        ruleset: '2024',
        revision: shared.sceneRevision,
        charactersRevision: shared.revision,
        scene: JSON.stringify(scene),
        trackRoomVisits: true,
      },
    ]);
  } finally {
    accessLock.exec('ROLLBACK');
    accessLock.close();
  }
  expect(visitCommit.status).toBe(200);
  await terminate(host.child);
  host = await start();
  player = await join(invites[0]);
  const otherPlayer = await join(invites[1]);
  const returned = (await host.request('readCharacters', [campaignId])).result;
  const returning = JSON.parse(returned.scene);
  Object.assign(returning.creatures[0], {
    mapId: 'outside',
    gridX: 0,
    gridY: 2,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 2.5 } },
  });
  returning.connections[0].open = false;
  await host.request('commitScene', [
    campaignId,
    {
      ruleset: '2024',
      revision: returned.sceneRevision,
      charactersRevision: returned.revision,
      scene: JSON.stringify(returning),
    },
  ]);
  expect((await state()).visitedRoomIds).toEqual(['room']);
  expect((await otherPlayer('playerState', [{}])).result.visitedRoomIds).toEqual([]);
  await terminate(host.child);
  host = await start();
  player = await join(invites[0]);
  const reopened = await state();
  expect(reopened.visitedRoomIds).toEqual(['room']);
  expect(reopened.maps.map(({ id }) => id)).not.toContain('room');
  expect(reopened.doors[0].open).toBe(false);
}, 30000);

test('player access follows assigned characters across isolated locations without per-area publication', async () => {
  let host = await start();
  expect((await fetch(host.url + '/api/host')).status).toBe(401);
  const workspace = await createTestWorkspace({
    fetch,
    indexedDB: testIndexedDB(),
    crypto: webcrypto,
    baseURL: host.url + '/',
  });
  let campaignId;
  let hero;
  let npc;
  let scout;
  try {
    const campaign = await workspace.create({ name: 'Private table', ruleset: '2024' });
    const opened = await workspace.open(campaign.id);
    hero = await opened.library.create('Player hero');
    npc = await opened.library.create('Private NPC');
    scout = await opened.library.create('Remote scout');
    await opened.library.edit(npc, { notes: 'DM SECRET NOTES' });
    const legacy = sceneState({ ruleset: '2024', characterId: hero, name: 'Player hero' });
    legacy.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
    const geometry = new TerrainGeometry({
      widthFeet: 25,
      depthFeet: 25,
      getTerrainHeightFeet: () => 0,
    });
    geometry.addSolid({
      id: 'sight-wall',
      bounds: { min: { x: 12, y: 0, z: 0 }, max: { x: 13, y: 15, z: 25 } },
    });
    legacy.terrain.geometry = geometry.save();
    const scene = {
      version: 3,
      ruleset: '2024',
      locations: [
        { id: 'courtyard-location', name: 'Courtyard' },
        { id: 'secret-location', name: 'DM SECRET LOCATION' },
      ],
      maps: ['visible', 'hidden'].map((id, index) => ({
        id,
        locationId: index ? 'secret-location' : 'courtyard-location',
        name: index ? 'DM SECRET MAP' : 'Published map',
        originFeet: { x: 0, y: 0, z: 0 },
        quarterTurns: 0,
        base: 'ground',
        grid: legacy.grid,
        terrain: legacy.terrain,
      })),
      creatures: legacy.creatures.map((token) => ({ ...token, mapId: 'visible' })),
      tokenCounters: legacy.tokenCounters,
      combat: legacy.combat,
      view: { mapId: 'visible', focusTokenId: null, camera: legacy.camera },
    };
    scene.maps.push({
      ...scene.maps[0],
      id: 'connected-area',
      name: 'Connected area',
      originFeet: { x: 30, y: 0, z: 0 },
    });
    const actor = scene.creatures[0];
    scene.creatures.push(
      {
        ...actor,
        id: 'near-guard',
        name: 'Visible guard',
        characterId: null,
        nameMode: 'custom',
        instanceNumber: 2,
        gridX: 0,
        movement: { mode: 'walk', type: 'default', speed: 30 },
        pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
      },
      {
        ...actor,
        id: 'secret-guard',
        name: 'DM SECRET GUARD',
        characterId: null,
        nameMode: 'custom',
        instanceNumber: 3,
        gridX: 4,
        movement: { mode: 'walk', type: 'default', speed: 30 },
        pose: { kind: 'ground', world: { x: 4.5, y: 0, z: 1.5 } },
      },
      {
        ...actor,
        id: 'remote-scout',
        name: 'Remote scout',
        characterId: scout,
        instanceNumber: 4,
        mapId: 'hidden',
      }
    );
    scene.tokenCounters.nextId = 3;
    scene.tokenCounters.types[0][1] = 4;
    const backup = JSON.parse(await workspace.exportBackup(campaign.id));
    backup.scene = JSON.stringify(scene);
    campaignId = (await host.request('importBackup', [JSON.stringify(backup)])).result.id;
  } finally {
    workspace.close();
  }
  const invitation = (
    await host.request('createInvite', [campaignId, { name: 'Returning player' }])
  ).result;
  expect(
    (await host.request('assignCharacter', [campaignId, invitation.id, hero, true])).status
  ).toBe(200);
  async function join() {
    const response = await fetch(host.url + '/api/session/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: invitation.invite }),
    });
    expect(response.status).toBe(200);
    const profile = await response.json();
    const cookie = response.headers.get('set-cookie').split(';')[0];
    return {
      profile,
      cookie,
      request: (operation, args) =>
        host.request(operation, args, {
          Cookie: cookie,
          'X-TavernTable-Host': profile.csrf,
        }),
    };
  }
  const player = await join();
  const state = await player.request('playerState', [{}]);
  expect(state.status).toBe(200);
  expect(state.result.profile.characterIds).toEqual([hero]);
  const allowedAreas = [
    { id: 'visible', name: 'Published map' },
    { id: 'connected-area', name: 'Connected area' },
  ];
  expect(state.result.maps).toEqual(allowedAreas);
  expect(state.result.location).toEqual({ id: 'courtyard-location', name: 'Courtyard' });
  expect(state.result.view.terrain.positions.length).toBeGreaterThan(0);
  expect(state.result.observerTokenId).toBe('token-1');
  expect(state.result.view.tokens.map(({ id }) => id)).toEqual(['token-1', 'near-guard']);
  expect(JSON.stringify(state.result)).not.toContain('DM SECRET');
  expect(JSON.stringify(state.result)).not.toContain(npc);
  expect((await player.request('playerState', [{ mapId: 'hidden' }])).status).toBe(403);
  expect((await player.request('playerState', [{ mapId: 'connected-area' }])).status).toBe(200);
  expect((await player.request('playerState', [{ observerTokenId: 'secret-guard' }])).status).toBe(
    403
  );
  expect((await player.request('list', [])).status).toBe(403);
  expect((await player.request('commitScene', [campaignId, {}])).status).toBe(403);
  const records = state.result.records.map((row) => {
    if (row.key === `taverntable.character.v1.${hero}`) {
      const character = JSON.parse(row.value);
      character.notes = 'My persistent character notes';
      return { ...row, value: JSON.stringify(character) };
    }
    return row;
  });
  const change = { ruleset: '2024', revision: state.result.revision, records };
  expect(
    (await player.request('playerCommit', [campaignId, { ...change, scene: {} }])).status
  ).toBe(403);
  expect(
    (
      await player.request('playerCommit', [
        campaignId,
        {
          ...change,
          records: [...records, { key: `taverntable.character.v1.${npc}`, value: '{}' }],
        },
      ])
    ).status
  ).toBe(403);
  expect((await player.request('playerCommit', [campaignId, change])).status).toBe(200);
  const reconnected = await join();
  const restored = (
    await reconnected.request('playerState', [{ terrainKey: state.result.view.terrainKey }])
  ).result;
  expect(restored.view.terrain).toBeNull();
  expect(JSON.parse(restored.records.find((row) => row.key.endsWith(hero)).value).notes).toBe(
    'My persistent character notes'
  );
  expect(
    (await host.request('readCharacters', [campaignId])).result.records.some((row) =>
      row.value.includes('DM SECRET NOTES')
    )
  ).toBe(true);
  await host.request('assignCharacter', [campaignId, invitation.id, scout, true]);
  const otherLocation = await player.request('playerState', [{ observerTokenId: 'remote-scout' }]);
  expect(otherLocation.status).toBe(200);
  expect(otherLocation.result.location.id).toBe('secret-location');
  expect(otherLocation.result.maps).toEqual([{ id: 'hidden', name: 'DM SECRET MAP' }]);
  expect(otherLocation.result.view.tokens.map((token) => token.id)).toEqual(['remote-scout']);
  expect(
    (await player.request('playerState', [{ observerTokenId: 'token-1', mapId: 'hidden' }])).status
  ).toBe(403);
  await host.request('assignCharacter', [campaignId, invitation.id, scout, false]);
  await terminate(host.child);
  host = await start();
  const afterRestart = await join();
  const restartedState = (await afterRestart.request('playerState', [{}])).result;
  expect(restartedState.profile.playerId).toBe(invitation.id);
  expect(restartedState.profile.characterIds).toEqual([hero]);
  expect(restartedState.maps).toEqual(allowedAreas);
  expect(JSON.parse(restartedState.records.find((row) => row.key.endsWith(hero)).value).notes).toBe(
    'My persistent character notes'
  );
  await host.request('revokeInvite', [campaignId, invitation.id]);
  expect((await afterRestart.request('playerState', [{}])).status).toBe(401);
}, 30000);
