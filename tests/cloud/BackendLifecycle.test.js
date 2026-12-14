const { test } = require('node:test');

const assert = require('node:assert/strict');

const { CloudAccountAccess, pilotAccountKey } = require('../../tools/cloud/account-access.js');

const { CloudCampaignStore } = require('../../tools/cloud/campaign-store.js');

const { ImmutableCloudObjects } = require('../../tools/cloud/immutable-objects.js');

const { default: CampaignCharacters } = require('../../src/campaigns/CampaignCharacters.js');

const {
  fixture,
  messageFrom,
  savePhase,
  terminate,
} = require('../helpers/backendLifecycleFixtures.js');

test(
  'owner preparation published after inactivity expiry remains durable without reviving or resetting the game',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const before = await f.store.readCharacters(f.campaign.id);
    const active = await f.store.controlLiveSession(
      f.campaign.id,
      'start',
      await f.store.getLiveSession(f.campaign.id)
    );
    for (let minutes = 10; minutes <= 50; minutes += 10)
      await f.connectPresence(active.sessionId, minutes * 60 * 1000);
    let advanced = messageFrom(f.backend.child, 'clock-advanced');
    f.backend.child.send({ type: 'advance-clock', milliseconds: 59 * 60 * 1000 });
    await advanced;
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const pending = f.library.create('Prepared across inactivity boundary');
    await held;
    advanced = messageFrom(f.backend.child, 'clock-advanced');
    f.backend.child.send({ type: 'advance-clock', milliseconds: 61 * 60 * 1000 });
    await advanced;
    f.backend.child.send({ type: 'release-publication' });
    const createdId = await pending;
    const status = await f.store.getLiveStatus(f.campaign.id);
    assert.equal(status.session.state, 'paused');
    assert.equal(status.session.pauseReason, 'inactivity');
    assert.equal(status.session.lastMeaningfulAt, active.lastMeaningfulAt);
    assert.equal(
      status.session.pausedAt,
      new Date(Date.parse(active.lastMeaningfulAt) + 60 * 60 * 1000).toISOString()
    );
    const after = await f.store.readCharacters(f.campaign.id);
    assert.equal(after.revision, before.revision + 1);
    assert.deepEqual(JSON.parse(after.scene).combat, JSON.parse(before.scene).combat);
    const saved = new CampaignCharacters({
      ...after,
      store: f.store,
      catalog: await f.resources.catalog(after.campaign),
    });
    assert.equal(saved.get(createdId).name, 'Prepared across inactivity boundary');
    await terminate(f.backend.child);
    const replacement = await f.start(f.backend.port);
    assert.deepEqual(await f.client(replacement.url).getLiveSession(f.campaign.id), status.session);
  }
);

test(
  'a stalled verified object cannot publish after cleanup and the same caller retries with a new generation',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const headReference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const before = (await headReference.get()).data();
    const access = new CloudAccountAccess({ auth: f.runtime.auth, firestore: f.runtime.firestore });
    const principal = await access.verifyAuthorization('Bearer ' + f.identity.token);
    let now = Date.now();
    const cleaner = new CloudCampaignStore({
      firestore: f.runtime.firestore,
      access,
      packs: f.manifest.packs,
      resources: f.resources,
      objects: new ImmutableCloudObjects({ bucket: f.runtime.bucket }),
      now: () => now,
    });
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-staged-read', exclude: before.charactersRef.path });
    await armed;
    const held = messageFrom(f.backend.child, 'staged-read-held');
    const pending = f.library.create('Stalled until object cleanup');
    await held;
    const originalBody = f.commands.at(-1);
    const [staged] = await f.runtime.bucket.getFiles({
      prefix: `campaigns/${f.campaign.id}/objects/characters/`,
    });
    const candidate = staged.find((file) => file.name !== before.charactersRef.path);
    assert.ok(candidate);
    const originalGeneration = candidate.metadata.generation;
    now = Date.now();
    assert.equal((await cleaner.maintainObjects(principal, f.campaign.id)).quarantined, 1);
    now += 24 * 60 * 60 * 1000;
    assert.equal((await cleaner.maintainObjects(principal, f.campaign.id)).deleted, 1);
    const advanced = messageFrom(f.backend.child, 'clock-advanced');
    f.backend.child.send({ type: 'advance-clock', milliseconds: 24 * 60 * 60 * 1000 });
    await advanced;
    const uncertain = savePhase(f.store, 'uncertain');
    f.backend.child.send({ type: 'release-publication' });
    const state = await uncertain;
    assert.equal(state.error.code, 'object-publication-expired');
    assert.deepEqual((await headReference.get()).data(), before);
    await f.store.retryPending();
    const id = await pending;
    assert.equal(f.commands.filter((body) => body === originalBody).length, 2);
    const after = (await headReference.get()).data();
    assert.equal(after.generation, before.generation + 1);
    assert.notEqual(after.charactersRef.generation, originalGeneration);
    const reopened = new CampaignCharacters({
      ...(await f.store.readCharacters(f.campaign.id)),
      store: f.store,
      catalog: await f.resources.catalog(after.campaign),
    });
    assert.equal(reopened.get(id).name, 'Stalled until object cleanup');
    assert.equal(reopened.list().filter((character) => character.id === id).length, 1);
  }
);

test(
  'a delayed older backup cannot become the newest restore point or move the automatic baseline backwards',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const original = (
      await f.runtime.firestore.collection('campaigns').doc(f.campaign.id).get()
    ).data();
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const older = f.store.backupNow(f.campaign.id);
    await held;
    await f.library.create('Accepted while the older backup is in progress');
    const concurrent = await f.start();
    const client = f.client(concurrent.url);
    const newer = await client.backupNow(f.campaign.id);
    f.backend.child.send({ type: 'release-publication' });
    const delayed = await older;
    const history = await client.listBackups(f.campaign.id);
    assert.deepEqual(
      history.map((record) => record.name),
      [newer.name, delayed.name]
    );
    assert.equal(newer.generation, original.generation + 1);
    assert.equal(delayed.generation, original.generation);
    assert.equal((await client.backupStatus(f.campaign.id)).latest.name, newer.name);
    assert.equal(JSON.parse(await client.readBackup(f.campaign.id, newer.name)).records.length, 2);
    assert.equal(
      JSON.parse(await client.readBackup(f.campaign.id, delayed.name)).records.length,
      1
    );
    assert.equal((await client.listBackups(f.campaign.id)).length, 2);
  }
);

test(
  'losing a backup intent after actual upload cannot publish a success-shaped history or receipt',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const headReference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const originalHead = (await headReference.get()).data();
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const pending = f.store.backupNow(f.campaign.id);
    await held;
    const commandId = JSON.parse(f.commands.at(-1)).commandId;
    const account = f.runtime.firestore
      .collection('accountCommands')
      .doc(pilotAccountKey(f.identity.uid));
    await account.collection('claims').doc(commandId).delete();
    const rejected = assert.rejects(pending, (error) => error.code === 'invalid-backup-state');
    f.backend.child.send({ type: 'release-publication' });
    await rejected;
    assert.equal((await account.collection('receipts').doc(commandId).get()).exists, false);
    assert.equal((await headReference.collection('backups').doc(commandId).get()).exists, false);
    assert.deepEqual((await headReference.get()).data(), originalHead);
    const status = await f.store.backupStatus(f.campaign.id);
    assert.equal(status.state, 'error');
    assert.equal(status.latest, null);
  }
);

test(
  'an acknowledged canonical scene and lost character reply survive an actual backend process kill and same-command recovery',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const baseline = await f.store.readCharacters(f.campaign.id);
    assert.equal(baseline.revision, 1);
    assert.equal(baseline.sceneRevision, 1);
    f.discardReply();
    const uncertain = savePhase(f.store, 'uncertain');
    const pending = f.library.create('Recovered after termination');
    await uncertain;
    const originalBody = f.commands.at(-1);
    const committed = await f.store.readCharacters(f.campaign.id);
    assert.equal(committed.revision, baseline.revision + 1);
    assert.equal(committed.sceneRevision, baseline.sceneRevision + 1);
    await terminate(f.backend.child);
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    await f.store.retryPending();
    const createdId = await pending;
    assert.equal(f.commands.at(-1), originalBody);
    const clean = f.client(replacement.url);
    assert.deepEqual(await clean.readCharacters(f.campaign.id), committed);
    const reopened = new CampaignCharacters({
      ...(await clean.readCharacters(f.campaign.id)),
      store: clean,
      catalog: await f.resources.catalog(committed.campaign),
    });
    assert.deepEqual(reopened.list(), f.library.list());
    assert.equal(
      reopened.list().filter((entry) => entry.name === 'Recovered after termination').length,
      1
    );
    assert.equal(reopened.get(createdId).id, createdId);
    const stranger = await f.stranger();
    assert.deepEqual(await stranger.list(), []);
    await assert.rejects(stranger.readScene(f.campaign.id), { code: 'campaign-not-found' });
  }
);
