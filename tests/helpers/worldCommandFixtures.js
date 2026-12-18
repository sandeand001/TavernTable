const fs = require('node:fs/promises');

const path = require('node:path');

const { webcrypto } = require('node:crypto');

const assert = require('node:assert/strict');

const sdk = require('firebase/auth');

const {
  createEmulatorRuntime,
  readEmulatorEnvironment,
} = require('../../tools/cloud/emulator-runtime.js');

const { CloudAccountAccess, pilotAccountKey } = require('../../tools/cloud/account-access.js');

const { CloudCampaignStore } = require('../../tools/cloud/campaign-store.js');

const { ImmutableCloudObjects } = require('../../tools/cloud/immutable-objects.js');

const { PrivateCampaignAssets } = require('../../tools/cloud/campaign-assets.js');

const { HostResources } = require('../../tools/host-resources.js');

const { default: CloudAccount } = require('../../src/campaigns/CloudAccount.js');

const {
  default: CloudAccountConnection,
} = require('../../src/campaigns/CloudAccountConnection.js');

const {
  default: CloudCampaignClientStore,
} = require('../../src/campaigns/CloudCampaignClientStore.js');

const { default: CampaignCharacters } = require('../../src/campaigns/CampaignCharacters.js');

const { default: CampaignWorld } = require('../../src/campaigns/CampaignWorld.js');

const { encodeScene } = require('../../src/campaigns/CampaignScene.js');

const { sceneState } = require('./sceneState.js');

const { signedInIdentity } = require('../cloud/helpers/accounts.js');

const { cloudApi } = require('../cloud/helpers/http.js');

const { IDBFactory } = require('fake-indexeddb');

const { default: CloudParticipantCache } = require('../../src/campaigns/CloudParticipantCache.js');

const fixtureSourceDirectory = require('node:path').resolve(__dirname, '../cloud');

async function fixture(
  t,
  {
    ruleset = '2014',
    ownerFetch = globalThis.fetch,
    memberFetch = globalThis.fetch,
    cleanup = false,
    participantCacheFactory,
    weapon = null,
  } = {}
) {
  const runtime = await createEmulatorRuntime();
  const identities = [];
  const events = [];
  let api = null;
  let participantFixture = null;
  t.after(async () => {
    const errors = [];
    for (const event of events) {
      try {
        await event.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (api) {
      try {
        await api.close();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const identity of identities) {
      try {
        await identity.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (cleanup && participantFixture) {
      try {
        await cleanParticipantFixture(participantFixture, participantBrowserStorage(), []);
      } catch (error) {
        errors.push(error);
      }
    }
    try {
      await runtime.close();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors, 'World command fixtures did not close');
  });
  const root = path.resolve(fixtureSourceDirectory, '..', '..');
  const manifest = JSON.parse(
    await fs.readFile(path.join(root, 'assets', 'data', 'resources', 'manifest.json'), 'utf8')
  );
  const resources = new HostResources({ root, manifest });
  const access = new CloudAccountAccess({ auth: runtime.auth, firestore: runtime.firestore });
  const store = new CloudCampaignStore({
    firestore: runtime.firestore,
    access,
    packs: manifest.packs,
    resources,
    objects: new ImmutableCloudObjects({ bucket: runtime.bucket }),
    assets: new PrivateCampaignAssets({ bucket: runtime.bucket }),
  });
  api = await cloudApi({ access, store });
  const environment = readEmulatorEnvironment();
  const account = async (fetch = globalThis.fetch) => {
    const identity = await signedInIdentity(runtime);
    identities.push(identity);
    await runtime.firestore
      .collection('pilotAccounts')
      .doc(pilotAccountKey(identity.uid))
      .set({ version: 1, uid: identity.uid, enabled: true });
    const client = new CloudCampaignClientStore({
      uid: identity.uid,
      packs: manifest.packs,
      connection: new CloudAccountConnection({
        account: new CloudAccount({ auth: identity.auth, sdk }),
        fetch,
        participantCacheFactory,
        baseURL: api.origin + '/',
        runtime: {
          version: 1,
          mode: 'cloud',
          environment: 'emulator',
          apiOrigin: api.url,
          authEmulatorOrigin: `http://${environment.authHost}`,
          firebase: {
            apiKey: 'demo-api-key',
            projectId: environment.projectId,
            authDomain: `${environment.projectId}.firebaseapp.com`,
            appId: 'demo-live-world-commands',
          },
        },
      }),
    });
    return { ...identity, client };
  };
  const owner = await account(ownerFetch);
  const member = await account(memberFetch);
  const campaign = await owner.client.create({ name: 'Cloud native motion', ruleset });
  const catalog = await resources.catalog(campaign);
  const library = await CampaignCharacters.open({
    campaignId: campaign.id,
    store: owner.client,
    catalog,
  });
  const hero = await library.create('Assigned observer');
  if (weapon) await library.add(hero, weapon, { equip: true });
  const npc = await library.create('Visible guide');
  const raw = sceneState({ characterId: hero, name: 'Assigned observer' });
  raw.ruleset = ruleset;
  raw.terrain.heights = raw.terrain.heights.map((row) => row.map(() => 0));
  const guide = structuredClone(raw.creatures[0]);
  Object.assign(guide, {
    id: 'token-2',
    instanceNumber: 2,
    characterId: npc,
    name: 'Visible guide',
    gridX: 3,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  });
  raw.creatures.push(guide);
  raw.tokenCounters = { nextId: 2, types: [[guide.type, 2]] };
  const validation = { ruleset, library };
  const scene = CampaignWorld.fromScene(raw, validation).save();
  await owner.client.commitScene(campaign.id, {
    ruleset,
    revision: 0,
    charactersRevision: library.revision,
    scene: encodeScene(scene, validation),
  });
  const invite = await owner.client.createInvitation(campaign.id, { name: 'Cloud world player' });
  await member.client.redeemInvitation(invite);
  const joined = await member.client.getParticipantAccess(campaign.id);
  await owner.client.assignCharacter(campaign.id, {
    seatId: joined.access.seatId,
    characterId: hero,
    assigned: true,
    accessGeneration: joined.access.accessGeneration,
  });
  const grant = await member.client.getParticipantAccess(campaign.id);
  await owner.client.controlLiveSession(
    campaign.id,
    'start',
    await owner.client.getLiveSession(campaign.id)
  );
  const live = await owner.client.getLiveSession(campaign.id);
  participantFixture = {
    runtime,
    store,
    access,
    api,
    account,
    owner,
    member,
    campaign,
    library,
    catalog,
    hero,
    npc,
    scene,
    validation,
    grant,
    live,
    track: (value) => {
      events.push(value);
      return value;
    },
    async openMember() {
      const event = await member.client.openEvents(
        campaign.id,
        {
          sessionId: live.sessionId,
          observerTokenId: 'token-1',
          mapId: 'map-main',
          assetKey: null,
        },
        grant.access
      );
      events.push(event);
      return event;
    },
    observeMember(listeners) {
      const observation = member.client.observeEvents(
        campaign.id,
        {
          sessionId: live.sessionId,
          observerTokenId: 'token-1',
          mapId: 'map-main',
          assetKey: null,
        },
        grant.access,
        listeners
      );
      events.push(observation);
      return observation;
    },
    async openOwner() {
      const ownerGrant = await owner.client.getParticipantAccess(campaign.id);
      const event = await owner.client.openOwnerEvents(
        campaign.id,
        { sessionId: live.sessionId },
        ownerGrant.access
      );
      events.push(event);
      return event;
    },
    async observeOwner(listeners) {
      const ownerGrant = await owner.client.getParticipantAccess(campaign.id);
      const observation = owner.client.observeOwnerEvents(
        campaign.id,
        { sessionId: live.sessionId },
        ownerGrant.access,
        listeners
      );
      events.push(observation);
      return observation;
    },
  };
  return participantFixture;
}

function participantBrowserStorage() {
  const entries = new Map();
  const pending = new Map();
  const held = new Set();
  return {
    entries,
    indexedDB: new IDBFactory(),
    crypto: webcrypto,
    cacheStorage: {
      open: async () => ({
        put: async (request, response) =>
          entries.set(request.url, {
            bytes: new Uint8Array(await response.arrayBuffer()),
            headers: new Headers(response.headers),
          }),
        match: async (request) => {
          const entry = entries.get(request.url);
          return entry && new Response(entry.bytes.slice(), { headers: entry.headers });
        },
        delete: async (request) => entries.delete(request.url),
        keys: async () => [...entries.keys()].map((url) => new Request(url)),
      }),
    },
    locks: {
      request: (name, { mode }, operation) => {
        const run = async () => {
          const lock = { name, mode };
          held.add(lock);
          try {
            return await operation(lock);
          } finally {
            held.delete(lock);
          }
        };
        if (mode === 'shared') return run();
        const task = (pending.get(name) ?? Promise.resolve()).then(run, run);
        pending.set(name, task);
        return task;
      },
      query: async () => ({ held: [...held], pending: [] }),
    },
  };
}

async function clearParticipantStorage(storage, uid) {
  const cache = new CloudParticipantCache({ ...storage, uid });
  try {
    await cache.clear();
    assert.equal((await cache.getUsage()).bytes, 0);
  } finally {
    cache.close();
  }
  for (const database of await storage.indexedDB.databases())
    await new Promise((resolve, reject) => {
      const request = storage.indexedDB.deleteDatabase(database.name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
  storage.entries.clear();
}

async function cleanParticipantFixture(f, storage, connections, extraAccounts = []) {
  for (const connection of connections) await connection.close();
  await clearParticipantStorage(storage, f.member.uid);
  const prefix = `campaigns/${f.campaign.id}/`;
  const [files] = await f.runtime.bucket.getFiles({ prefix, versions: true });
  for (const file of files) await file.delete({ ignoreNotFound: true });
  const invitations = await f.runtime.firestore
    .collection('campaignInvitations')
    .where('campaignId', '==', f.campaign.id)
    .get();
  for (const invitation of invitations.docs) await invitation.ref.delete();
  await f.runtime.firestore.recursiveDelete(
    f.runtime.firestore.collection('campaigns').doc(f.campaign.id)
  );
  for (const identity of [f.owner, f.member, ...extraAccounts]) {
    identity.client.close();
    for (const name of [
      'pilotAccounts',
      'accountCommands',
      'campaignMemberships',
      'accountImports',
      'accountObjectMaintenance',
    ])
      await f.runtime.firestore.recursiveDelete(
        f.runtime.firestore.collection(name).doc(pilotAccountKey(identity.uid))
      );
    await f.runtime.auth.deleteUser(identity.uid);
    assert.equal(
      (
        await f.runtime.firestore
          .collection('pilotAccounts')
          .doc(pilotAccountKey(identity.uid))
          .get()
      ).exists,
      false
    );
    await assert.rejects(f.runtime.auth.getUser(identity.uid), { code: 'auth/user-not-found' });
  }
  assert.equal(
    (await f.runtime.firestore.collection('campaigns').doc(f.campaign.id).get()).exists,
    false
  );
  assert.equal((await f.runtime.bucket.getFiles({ prefix, versions: true }))[0].length, 0);
  assert.equal((await storage.indexedDB.databases()).length, 0);
}

module.exports = {
  cleanParticipantFixture,
  clearParticipantStorage,
  fixture,
  participantBrowserStorage,
};
