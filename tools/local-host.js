const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');
const { SqliteCampaignStorage } = require('./campaign-storage.js');
const { CampaignBackups } = require('./campaign-backups.js');
const { SessionAuthority } = require('./session-authority.js');
const { HostResources } = require('./host-resources.js');
const { PlayerCampaigns } = require('./player-campaigns.js');
const { LoginThrottle } = require('./login-throttle.js');
const { PlayerGameplay } = require('./player-gameplay.js');
const { readLimitedBody } = require('./http-body.js');
const { resolvePublicFile } = require('./public-files.js');
const { playerRoomVisitEntries } = require('./player-room-visits.js');
const { recoverRoomVisitsAfterCommit } = require('./room-visit-recovery.js');
const { loadProtectedAssetKeys } = require('./cloud/protected-assets.js');
const { SceneryModels } = require('./scenery-models.js');
const { isProtectedAssetId } = require('../src/core/ProtectedAsset.js');
const { characterPackAvailability } = require('../src/config/CharacterAppearancePacks.js');
const { receiptPresentations } = require('../src/scene/token-adapter/SavedPlacements.js');

const operations = new Map([
  ['create', 1],
  ['get', 1],
  ['list', 0],
  ['update', 2],
  ['readCharacters', 1],
  ['readScene', 1],
  ['commitScene', 2],
  ['commitCharacters', 2],
  ['importBackup', 1],
  ['backupNow', 1],
  ['listBackups', 1],
  ['readBackup', 2],
  ['backupStatus', 1],
  ['sessionInfo', 1],
  ['createInvite', 2],
  ['revokeInvite', 2],
  ['assignCharacter', 4],
  ['publishMap', 3],
  ['playerState', 1],
  ['playerCommit', 2],
  ['doorState', 2],
  ['playerCommand', 2],
  ['publishLivePresentations', 2],
  ['grantPlacement', 4],
  ['revokePlacement', 3],
]);

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function defaultDataDirectory() {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'TavernTable');
}

function jsonResponse(response, status, value, headers = {}) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

async function requestBody(request, maximum = 64 * 1024 * 1024) {
  const body = await readLimitedBody(request, maximum);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch (error) {
    throw failure(400, `The campaign request is not valid JSON: ${error.message}`);
  }
}

async function loadHostKey(directory) {
  const filename = path.join(directory, 'host-access-key');
  let value;
  try {
    value = await fs.readFile(filename, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    value = randomBytes(32).toString('hex');
    try {
      await fs.writeFile(filename, value + '\n', { flag: 'wx', mode: 0o600 });
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      value = await fs.readFile(filename, 'utf8');
    }
  }
  value = value.trim();
  if (!/^[a-f0-9]{64}$/.test(value))
    throw new Error('The saved host access key is invalid; it was not overwritten');
  return value;
}

async function startLocalHost({
  port = 3000,
  root = path.resolve(__dirname, '..'),
  dataDirectory = process.env.TAVERNTABLE_DATA_DIR || defaultDataDirectory(),
  backupIntervalMs = 300000,
  backupRetain = 20,
  publicOrigin = process.env.TAVERNTABLE_PUBLIC_ORIGIN || null,
  development = false,
  creaturePilot = process.env.TAVERNTABLE_CREATURE_PILOT === '1',
  protectedAssetKeysFile = process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
  sceneryModels: suppliedSceneryModels = null,
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('Choose a valid local host port');
  if (typeof development !== 'boolean') throw new Error('Choose a valid host development mode');
  if (development && (publicOrigin || process.env.NODE_ENV === 'production'))
    throw new Error('Development host access cannot be enabled for production or a public origin');
  if (
    suppliedSceneryModels !== null &&
    (typeof suppliedSceneryModels?.get !== 'function' ||
      typeof suppliedSceneryModels?.dispose !== 'function')
  )
    throw new Error('Local player sight requires the host scenery model provider');
  if (publicOrigin) {
    const external = new URL(publicOrigin);
    if (
      external.protocol !== 'https:' ||
      external.pathname !== '/' ||
      external.search ||
      external.hash ||
      external.username ||
      external.password
    )
      throw new Error('The public origin must be an HTTPS origin without a path or credentials');
    publicOrigin = external.origin;
  }
  root = await fs.realpath(root);
  const protectedAssetKeys = await loadProtectedAssetKeys(root, protectedAssetKeysFile);
  if (
    creaturePilot &&
    (publicOrigin ||
      process.env.NODE_ENV === 'production' ||
      !protectedAssetKeys?.get('hearthfold-v1'))
  )
    throw new Error(
      'The creature pilot requires a loopback test host with authorized Hearthfold assets.'
    );
  dataDirectory = path.resolve(dataDirectory);
  const relativeData = path.relative(root, dataDirectory);
  if (
    !relativeData ||
    (!relativeData.startsWith('..' + path.sep) && !path.isAbsolute(relativeData))
  )
    throw new Error('Campaign data must be outside the served project directory');
  await fs.mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  dataDirectory = await fs.realpath(dataDirectory);
  const resolvedData = path.relative(root, dataDirectory);
  if (
    !resolvedData ||
    (!resolvedData.startsWith('..' + path.sep) && !path.isAbsolute(resolvedData))
  )
    throw new Error('Campaign data must resolve outside the served project directory');
  const { default: CampaignStore } = await import(
    pathToFileURL(path.join(root, 'src', 'campaigns', 'CampaignStore.js')).href
  );
  const { validateCampaignBackup } = await import(
    pathToFileURL(path.join(root, 'src', 'campaigns', 'CampaignBackupValidation.js')).href
  );
  const manifest = JSON.parse(
    await fs.readFile(path.join(root, 'assets', 'data', 'resources', 'manifest.json'), 'utf8')
  );
  const storage = new SqliteCampaignStorage(path.join(dataDirectory, 'campaigns.sqlite'));
  const store = new CampaignStore({ packs: manifest.packs, storage });
  const hostKey = development ? null : await loadHostKey(dataDirectory);
  const authority = new SessionAuthority({
    filename: path.join(dataDirectory, 'access.sqlite'),
    hostKey,
  });
  const resources = new HostResources({ root, manifest });
  const sceneryModels = suppliedSceneryModels ?? new SceneryModels({ root, protectedAssetKeys });
  const players = new PlayerCampaigns({ root, store, authority, resources, sceneryModels });
  const gameplay = new PlayerGameplay({ root, players });
  const backups = new CampaignBackups({
    directory: path.join(dataDirectory, 'backups'),
    store,
    intervalMs: backupIntervalMs,
    retain: backupRetain,
  });
  for (const campaign of await store.list()) backups.changedCampaign(campaign.id);
  const streams = new Set();
  const broadcast = (campaignId, actorId, kind, revisions = null, presentations = []) => {
    for (const stream of streams) {
      const session = authority.authenticate(stream.cookie, stream.cookieName);
      if (!session) {
        stream.response.end();
        continue;
      }
      const profile = authority.profile(session);
      if (profile.role === 'dm' || profile.campaignId === campaignId)
        stream.response.write(
          `event: campaign\ndata: ${JSON.stringify({
            campaignId,
            actorId,
            kind,
            ...(revisions ? { version: 1, ...revisions } : {}),
            ...(presentations.length ? { hasPresentations: true } : {}),
            ...(profile.role === 'dm' && presentations.length ? { presentations } : {}),
          })}\n\n`
        );
    }
  };
  const broadcastCommandAccepted = (campaignId, actorId, accepted) => {
    for (const stream of streams) {
      const session = authority.authenticate(stream.cookie, stream.cookieName);
      if (!session) {
        stream.response.end();
        continue;
      }
      const profile = authority.profile(session);
      if (profile.id !== actorId || profile.campaignId !== campaignId) continue;
      stream.response.write(
        `event: command-accepted\ndata: ${JSON.stringify({ campaignId, ...accepted })}\n\n`
      );
    }
  };
  const broadcastLive = async (campaignId, actorId, published, { includeDM = true } = {}) => {
    await Promise.all(
      [...streams].map(async (stream) => {
        const session = authority.authenticate(stream.cookie, stream.cookieName);
        if (!session) {
          stream.response.end();
          return;
        }
        const profile = authority.profile(session);
        if (profile.id === actorId) return;
        if (profile.role !== 'dm' && profile.campaignId !== campaignId) return;
        if (profile.role === 'dm' && !includeDM) return;
        let presentations = published.presentations;
        if (profile.role === 'player')
          presentations = await players.visibleLivePresentations(
            session,
            campaignId,
            presentations
          );
        if (!presentations.length) return;
        stream.response.write(
          `event: live-presentations\ndata: ${JSON.stringify({
            campaignId,
            version: published.version,
            sequence: published.sequence,
            actorId,
            presentations,
          })}\n\n`
        );
      })
    );
  };
  const loginAttempts = new LoginThrottle();
  const server = http.createServer(async (request, response) => {
    try {
      const currentPort = server.address().port;
      const host = request.headers.host;
      const local = [`localhost:${currentPort}`, `127.0.0.1:${currentPort}`].includes(host);
      const external = publicOrigin && host === new URL(publicOrigin).host;
      if (!local && !external)
        throw failure(403, 'This hostname is not configured for the game host');
      if (!local && request.headers['x-forwarded-proto'] !== 'https')
        throw failure(426, 'Internet sessions require HTTPS through the configured trusted proxy');
      const origin = local ? `http://${host}` : publicOrigin;
      const localKeyAccess =
        local &&
        ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress) &&
        !['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(
          (header) => request.headers[header]
        );
      const url = new URL(request.url, origin);
      if (url.pathname.startsWith('/api/')) {
        if (
          (request.headers.origin && request.headers.origin !== origin) ||
          request.headers['sec-fetch-site'] === 'cross-site'
        )
          throw failure(403, 'Cross-origin campaign access is not allowed');
        const cookieName = `tt-session-${currentPort}`;
        const session = authority.authenticate(request.headers.cookie, cookieName);
        const sessionProfile = (current) => ({
          ...authority.profile(current),
          ...(localKeyAccess && protectedAssetKeys ? { localProtectedAssets: true } : {}),
          ...(localKeyAccess && creaturePilot ? { creaturePilot: true } : {}),
        });
        if (url.pathname === '/api/session' && request.method === 'GET') {
          if (!session && development && localKeyAccess)
            throw Object.assign(failure(401, 'Open the local workspace or join an invitation'), {
              code: 'local-development',
            });
          jsonResponse(response, 200, sessionProfile(session));
          return;
        }
        if (
          ['/api/session/host', '/api/session/join'].includes(url.pathname) &&
          request.method === 'POST'
        ) {
          if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json')
            throw failure(415, 'Sign-in requests require application/json');
          const remote = !local;
          if (url.pathname === '/api/session/host' && !localKeyAccess)
            throw failure(403, 'Host sign-in is available only directly on the host computer');
          const key = `${request.socket.remoteAddress}:${url.pathname}`;
          if (!loginAttempts.allow(key))
            throw failure(429, 'Too many sign-in attempts. Wait a minute and retry.');
          const credentials = await requestBody(request, 4096);
          const issued = url.pathname.endsWith('/host')
            ? authority.signInHost(credentials?.key)
            : authority.join(credentials?.invite);
          jsonResponse(response, 200, sessionProfile(issued.session), {
            'Set-Cookie': authority.cookie(issued.token, remote, cookieName),
          });
          return;
        }
        const identity = authority.profile(session);
        if (url.pathname === '/api/session/appearance') {
          if (request.method === 'GET') {
            jsonResponse(response, 200, authority.getAppearance(session));
            return;
          }
          if (request.method !== 'POST')
            throw failure(405, 'Use GET or POST for account appearance');
          if (request.headers['x-taverntable-host'] !== identity.csrf)
            throw failure(403, 'Invalid session request');
          if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json')
            throw failure(415, 'Appearance requests require application/json');
          const input = await requestBody(request, 4096);
          jsonResponse(response, 200, authority.saveAppearance(session, input));
          return;
        }
        const packList = url.pathname === '/api/character-model-packs';
        if (packList || url.pathname === '/api/protected-asset-key') {
          if (request.method !== 'POST') throw failure(405, 'Use POST for protected model access');
          if (!localKeyAccess)
            throw failure(403, 'Local protected models require direct loopback access');
          if (!packList && !protectedAssetKeys) {
            jsonResponse(response, 503, { error: 'Local protected-asset keys are not configured' });
            return;
          }
          if (request.headers['x-taverntable-host'] !== identity.csrf)
            throw failure(403, 'Invalid session request');
          if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json')
            throw failure(415, 'Protected model requests require application/json');
          const input = await requestBody(request, 1024);
          if (
            !input ||
            typeof input !== 'object' ||
            Array.isArray(input) ||
            Object.keys(input).sort().join(',') !==
              (packList ? 'campaignId' : 'campaignId,keyId') ||
            typeof input.campaignId !== 'string' ||
            !input.campaignId ||
            input.campaignId.length > 100 ||
            (!packList && !isProtectedAssetId(input.keyId))
          )
            throw failure(400, 'Protected model request is invalid');
          if (identity.role === 'player' && identity.campaignId !== input.campaignId)
            throw failure(403, 'This protected model is not available for that campaign');
          await store.get(input.campaignId);
          const current = authority.profile(
            authority.authenticate(request.headers.cookie, cookieName)
          );
          if (current.id !== identity.id || current.csrf !== identity.csrf)
            throw failure(401, 'This session is no longer authorized');
          if (current.role === 'player' && current.campaignId !== input.campaignId)
            throw failure(403, 'This protected model is not available for that campaign');
          if (packList) {
            jsonResponse(response, 200, characterPackAvailability(protectedAssetKeys));
            return;
          }
          const key = protectedAssetKeys.get(input.keyId);
          if (key === null) throw failure(404, 'The requested protected model key is unavailable');
          jsonResponse(response, 200, { version: 1, keyId: input.keyId, key });
          return;
        }
        if (url.pathname === '/api/events' && request.method === 'GET') {
          response.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-store',
            'X-Accel-Buffering': 'no',
          });
          response.write(': connected\n\n');
          const stream = { response, cookie: request.headers.cookie, cookieName };
          streams.add(stream);
          const timer = setInterval(() => {
            if (!authority.authenticate(stream.cookie, cookieName)) response.end();
            else response.write(': keepalive\n\n');
          }, 15000);
          timer.unref?.();
          response.on('close', () => {
            clearInterval(timer);
            streams.delete(stream);
          });
          return;
        }
        if (url.pathname === '/api/session/logout' && request.method === 'POST') {
          if (request.headers['x-taverntable-host'] !== identity.csrf)
            throw failure(403, 'Invalid session request');
          authority.logout(request.headers.cookie, cookieName);
          jsonResponse(
            response,
            200,
            { signedOut: true },
            {
              'Set-Cookie': `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${local ? '' : '; Secure'}`,
            }
          );
          for (const stream of streams)
            if (!authority.authenticate(stream.cookie, stream.cookieName)) stream.response.end();
          return;
        }
        if (url.pathname === '/api/host' && request.method === 'GET') {
          authority.requireDM(session);
          jsonResponse(response, 200, {
            version: 1,
            storage: 'host',
            dataDirectory,
            token: identity.csrf,
            identity,
            publicOrigin,
          });
          return;
        }
        if (url.pathname !== '/api/campaigns') throw failure(404, 'Unknown host endpoint');
        if (request.method !== 'POST') throw failure(405, 'Use POST for campaign requests');
        if (request.headers['x-taverntable-host'] !== identity.csrf)
          throw failure(
            403,
            'The local host restarted or this tab is not connected. Reload the campaign.'
          );
        if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json')
          throw failure(415, 'Campaign requests require application/json');
        const command = await requestBody(request);
        if (
          !command ||
          !operations.has(command.operation) ||
          !Array.isArray(command.args) ||
          command.args.length !== operations.get(command.operation)
        )
          throw failure(400, 'Unsupported campaign operation or arguments');
        if (
          identity.role === 'player' &&
          !['playerState', 'playerCommit', 'doorState', 'playerCommand'].includes(command.operation)
        )
          throw failure(403, 'Players can access only their assigned character workspace');
        let playerCommitBroadcast = false;
        const sessionOperations = {
          playerState: (options) => players.state(session, options),
          playerCommit: (id, change) => players.commit(session, id, change),
          doorState: (id, change) => players.doorState(session, id, change),
          publishLivePresentations: async (id, packet) => {
            const published = await players.publishLivePresentations(session, id, packet);
            await broadcastLive(id, identity.id, published);
            return published;
          },
          playerCommand: (id, change) =>
            gameplay.command(session, id, change, {
              afterCommit: async (committed) => {
                if (committed.duplicate) return;
                const receipt = committed.response.receipt;
                const presentations = receiptPresentations(
                  committed.response.commandId,
                  receipt,
                  committed.snapshot
                );
                const shared = players.rememberPresentations(
                  identity.campaignId,
                  presentations,
                  committed.response.applied
                );
                playerCommitBroadcast = true;
                if (receipt.motion)
                  broadcastCommandAccepted(identity.campaignId, identity.id, {
                    version: 1,
                    actorId: identity.id,
                    commandId: committed.response.commandId,
                    outcome: 'applied',
                    applied: committed.response.applied,
                    receipt,
                  });
                if (receipt.motion)
                  await broadcastLive(
                    identity.campaignId,
                    identity.id,
                    {
                      version: 1,
                      sequence: committed.response.applied.sceneRevision,
                      presentations: presentations
                        .filter((entry) => entry.motion)
                        .map(({ commandId, tokenId, kind, motion }) => ({
                          commandId,
                          tokenId,
                          kind,
                          motion,
                        })),
                    },
                    { includeDM: false }
                  );
                broadcast(
                  identity.campaignId,
                  identity.id,
                  'playerCommand',
                  committed.response.applied,
                  shared
                );
              },
            }),
          grantPlacement: (id, playerId, characterId, destination) =>
            gameplay.grant(session, id, playerId, characterId, destination),
          revokePlacement: (id, playerId, characterId) =>
            authority.revokePlacement(session, id, playerId, characterId),
          sessionInfo: async (id) => {
            authority.requireDM(session);
            const state = await store.readCharacters(id);
            return {
              ...authority.summary(session, id),
              characters: state.records
                .filter((row) => row.key.startsWith('taverntable.character.v1.'))
                .map((row) => {
                  const character = JSON.parse(row.value);
                  return { id: character.id, name: character.name };
                }),
              maps: players.published
                .maps(state.scene ? JSON.parse(state.scene) : null)
                .map(({ id: mapId, name }) => ({ id: mapId, name })),
            };
          },
          createInvite: async (id, options) => {
            await store.get(id);
            return authority.createInvite(session, id, options?.name, options?.playerId || null);
          },
          revokeInvite: (id, playerId) => authority.revokeInvite(session, id, playerId),
          assignCharacter: async (id, playerId, characterId, assigned) => {
            authority.requireDM(session);
            const state = await store.readCharacters(id);
            if (!state.records.some((row) => row.key === `taverntable.character.v1.${characterId}`))
              throw new Error('Choose an existing saved character in this campaign');
            return authority.assignCharacter(session, id, playerId, characterId, assigned);
          },
          publishMap: async (id, mapId, published) => {
            authority.requireDM(session);
            const state = await store.readScene(id);
            if (
              !players.published
                .maps(state.scene ? JSON.parse(state.scene) : null)
                .some((map) => map.id === mapId)
            )
              throw new Error('Save the board and choose an existing map before publishing it');
            return authority.publishMap(session, id, mapId, published);
          },
          importBackup: async (text) => {
            const data = store.parseBackup(text);
            validateCampaignBackup(data, await resources.catalog(data.campaign));
            return store.importBackup(text);
          },
        };
        const backupOperations = {
          backupNow: (id) => backups.backupNow(id),
          listBackups: (id) => backups.list(id),
          readBackup: (id, name) => backups.read(id, name),
          backupStatus: (id) => backups.status(id),
        };
        if (Object.hasOwn(backupOperations, command.operation)) await store.get(command.args[0]);
        const sceneChange =
          command.operation === 'commitScene'
            ? command.args[1]
            : command.operation === 'commitCharacters'
              ? command.args[1]?.scene
              : null;
        let visitedScene = null;
        if (sceneChange?.trackRoomVisits === true) {
          visitedScene = JSON.parse(sceneChange.scene ?? sceneChange.value);
          if (
            visitedScene?.version !== 3 ||
            !Array.isArray(visitedScene.maps) ||
            !Array.isArray(visitedScene.creatures)
          )
            throw failure(400, 'Room discovery requires a connected scene checkpoint');
          sceneChange.roomVisits = playerRoomVisitEntries(visitedScene);
        }
        if (sceneChange && Object.hasOwn(sceneChange, 'presentations'))
          await players.validatePresentations(
            command.args[0],
            sceneChange.presentations,
            command.operation === 'commitScene' ? sceneChange.scene : sceneChange.value,
            sceneChange.revision,
            command.operation === 'commitScene'
              ? sceneChange.charactersRevision
              : command.args[1].revision
          );
        const result = Object.hasOwn(sessionOperations, command.operation)
          ? await sessionOperations[command.operation](...command.args)
          : Object.hasOwn(backupOperations, command.operation)
            ? await backupOperations[command.operation](...command.args)
            : await store[command.operation](...command.args);
        if (['create', 'importBackup'].includes(command.operation))
          backups.changedCampaign(result.id);
        else if (
          ['update', 'commitScene', 'commitCharacters', 'doorState'].includes(command.operation)
        )
          backups.changedCampaign(command.args[0]);
        else if (
          command.operation === 'playerCommit' ||
          (command.operation === 'playerCommand' && result.outcome !== 'duplicate')
        )
          backups.changedCampaign(identity.campaignId);
        const changedCampaign = ['create', 'importBackup'].includes(command.operation)
          ? result.id
          : ['playerCommit', 'playerCommand'].includes(command.operation)
            ? identity.campaignId
            : command.args[0];
        if (
          [
            'commitScene',
            'commitCharacters',
            'doorState',
            'playerCommit',
            'playerCommand',
          ].includes(command.operation)
        ) {
          const visitedRoomIds = await recoverRoomVisitsAfterCommit({
            store,
            authority,
            session,
            campaignId: changedCampaign,
          });
          if (visitedRoomIds && result?.state) result.state.visitedRoomIds = visitedRoomIds;
        }
        const revisions =
          command.operation === 'playerCommand'
            ? result.applied
            : command.operation === 'commitScene'
              ? {
                  sceneRevision: result.revision,
                  charactersRevision: command.args[1].charactersRevision,
                }
              : command.operation === 'commitCharacters' && command.args[1]?.scene
                ? {
                    sceneRevision: result.sceneRevision,
                    charactersRevision: result.revision,
                  }
                : null;
        const presentations =
          result?.outcome === 'duplicate'
            ? []
            : command.operation === 'playerCommand' && result.receipt.motion
              ? [
                  {
                    commandId: result.commandId,
                    tokenId: result.receipt.tokenId,
                    kind: result.receipt.kind,
                    costFeet: result.receipt.costFeet,
                    budget: result.receipt.budget,
                    motion: result.receipt.motion,
                  },
                ]
              : sceneChange?.presentations || [];
        const shared = playerCommitBroadcast
          ? []
          : players.rememberPresentations(changedCampaign, presentations, revisions);
        if (
          result?.outcome !== 'duplicate' &&
          !playerCommitBroadcast &&
          [
            'create',
            'importBackup',
            'update',
            'commitScene',
            'commitCharacters',
            'playerCommit',
            'doorState',
            'playerCommand',
            'createInvite',
            'revokeInvite',
            'assignCharacter',
            'publishMap',
            'grantPlacement',
            'revokePlacement',
          ].includes(command.operation)
        )
          broadcast(changedCampaign, identity.id, command.operation, revisions, shared);
        jsonResponse(response, 200, { result });
        return;
      }
      if (!['GET', 'HEAD'].includes(request.method)) throw failure(405, 'Unsupported file request');
      const pathname = decodeURIComponent(url.pathname);
      const segments = pathname.split('/').filter(Boolean);
      if (['node_modules', 'tools', 'tests'].includes(segments[0]))
        throw failure(404, 'File not found');
      const file = await resolvePublicFile(root, pathname);
      response.writeHead(200, {
        'Content-Type': file.contentType,
        'Content-Length': file.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(
        request.method === 'HEAD' ? undefined : (file.body ?? (await fs.readFile(file.filename)))
      );
    } catch (error) {
      const status =
        error.status ||
        (error.code === 'ENOENT'
          ? 404
          : /changed in another window/.test(error.message)
            ? 409
            : error.code
              ? 500
              : 400);
      if (status >= 500) console.error('[TavernTable host]', error);
      if (response.headersSent) {
        response.destroy(error);
      } else {
        jsonResponse(response, status, {
          error:
            status >= 500
              ? 'The host could not save/read campaign data. Check its terminal and retry.'
              : error.message,
          ...(status < 500 &&
          typeof error.code === 'string' &&
          /^[a-z][a-z0-9-]{0,100}$/.test(error.code)
            ? { code: error.code }
            : {}),
          ...(status === 409 && error.current ? { current: error.current } : {}),
        });
      }
    }
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    try {
      await backups.close();
    } finally {
      sceneryModels.dispose();
      await store.close();
      authority.close();
    }
    throw error;
  }
  return {
    server,
    dataDirectory,
    hostKeyFile: development ? null : path.join(dataDirectory, 'host-access-key'),
    url: `http://127.0.0.1:${server.address().port}`,
    async close() {
      for (const stream of streams) stream.response.end();
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      });
      try {
        await backups.close();
      } finally {
        sceneryModels.dispose();
        await store.close();
        authority.close();
      }
    },
  };
}

if (require.main === module) {
  (async () => {
    const { values } = parseArgs({
      options: {
        dev: { type: 'boolean', default: false },
        port: { type: 'string' },
        'data-dir': { type: 'string' },
        'public-origin': { type: 'string' },
      },
    });
    const host = await startLocalHost({
      port: values.port === undefined ? 3000 : Number(values.port),
      dataDirectory:
        values['data-dir'] || process.env.TAVERNTABLE_DATA_DIR || defaultDataDirectory(),
      publicOrigin: values['public-origin'] || process.env.TAVERNTABLE_PUBLIC_ORIGIN || null,
      development: values.dev,
    });
    console.log(
      `TavernTable host ready ${JSON.stringify({ url: host.url, dataDirectory: host.dataDirectory })}`
    );
    if (host.hostKeyFile)
      console.log(
        `Host sign-in key file (private; do not share with players): ${host.hostKeyFile}`
      );
    else console.log('Local development: opening the DM workspace without a host access key.');
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      try {
        await host.close();
        process.exitCode = 0;
      } catch (error) {
        console.error('[TavernTable host shutdown]', error);
        process.exitCode = 1;
      }
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
  })().catch((error) => {
    console.error('[TavernTable host startup]', error);
    process.exitCode = 1;
  });
}

module.exports = { startLocalHost };
