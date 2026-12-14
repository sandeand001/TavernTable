const { test } = require('node:test');

const assert = require('node:assert/strict');

const { randomUUID } = require('node:crypto');

const { pilotAccountKey } = require('../cloud/account-access.js');

const { default: CampaignCharacters } = require('../../src/campaigns/CampaignCharacters.js');

const { encodeScene } = require('../../src/campaigns/CampaignScene.js');

const {
  fixture,
  messageFrom,
  savePhase,
  terminate,
} = require('../../tests/helpers/backendLifecycleFixtures.js');

test(
  'overlapping backend workers publish one canonical winner and one captured final backup despite duplicate delivery and a killed uploader',
  { timeout: 90000 },
  async (t) => {
    const f = await fixture(t);
    await f.store.finishBackupSession(f.campaign.id);
    const source = await f.store.readCharacters(f.campaign.id);
    const headReference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const before = (await headReference.get()).data();
    const active = await f.store.controlLiveSession(
      f.campaign.id,
      'start',
      await f.store.getLiveSession(f.campaign.id)
    );
    const concurrent = await f.start();
    const other = f.client(concurrent.url);
    const proposed = [2, 3].map((x) => {
      const scene = JSON.parse(source.scene);
      const actor = scene.creatures[0];
      const map = scene.maps.find((candidate) => candidate.id === actor.mapId);
      actor.gridX = x;
      actor.pose.world.x = (x + 0.5) * map.grid.tileWorldSize;
      actor.pose.world.y = map.terrain.heights[actor.gridY][x] * map.terrain.worldElevationUnit;
      return {
        ruleset: '2014',
        revision: source.sceneRevision,
        charactersRevision: source.revision,
        scene: encodeScene(scene, { library: f.library, ruleset: '2014' }),
      };
    });
    for (const backend of [f.backend, concurrent]) {
      const armed = messageFrom(backend.child, 'armed');
      backend.child.send({ type: 'arm-publication' });
      await armed;
    }
    const held = [f.backend, concurrent].map((backend) =>
      messageFrom(backend.child, 'publication-held')
    );
    const offset = f.commands.length;
    const pending = [f.store, other].map((client, index) =>
      client.commitScene(f.campaign.id, proposed[index]).then(
        (result) => ({ result }),
        (error) => ({ error })
      )
    );
    await Promise.all(held);
    assert.deepEqual((await headReference.get()).data(), before);
    const commands = f.commands.slice(offset).map((body) => JSON.parse(body));
    assert.equal(commands.length, 2);
    for (const backend of [f.backend, concurrent])
      backend.child.send({ type: 'release-publication' });
    const outcomes = await Promise.all(pending);
    assert.equal(outcomes.filter((outcome) => outcome.result).length, 1);
    assert.equal(outcomes.filter((outcome) => outcome.error?.code === 'stale-revision').length, 1);
    const winner = outcomes.findIndex((outcome) => outcome.result);
    const applied = (await headReference.get()).data();
    assert.equal(applied.generation, before.generation + 1);
    assert.equal(applied.campaign.sceneRevision, source.sceneRevision + 1);
    const winnerCommand = commands.find(
      (command) => command.change.scene === proposed[winner].scene
    );
    assert.ok(winnerCommand);
    const account = f.runtime.firestore
      .collection('accountCommands')
      .doc(pilotAccountKey(f.identity.uid));
    for (const command of commands)
      assert.equal(
        (await account.collection('receipts').doc(command.commandId).get()).exists,
        command.commandId === winnerCommand.commandId
      );
    const body = JSON.stringify(winnerCommand);
    const duplicates = await Promise.all(
      [f.backend, concurrent].map(async (backend) => {
        const response = await fetch(`${backend.url}/api/cloud/campaigns/${f.campaign.id}/scene`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + f.identity.token,
            'Content-Type': 'application/json',
          },
          body,
        });
        assert.equal(response.status, 200);
        return (await response.json()).result;
      })
    );
    assert.deepEqual(duplicates, [outcomes[winner].result, outcomes[winner].result]);
    assert.deepEqual((await headReference.get()).data(), applied);
    const completeSource = await f.store.exportBackup(f.campaign.id);
    const paused = await other.controlLiveSession(f.campaign.id, 'end', active);
    const jobs = await headReference.collection('backupJobs').where('state', '==', 'pending').get();
    assert.equal(jobs.size, 1);
    const finalJob = jobs.docs[0].data();
    assert.equal(finalJob.automaticFinal, true);
    assert.equal(finalJob.finalSessionId, active.sessionId);
    assert.equal(finalJob.snapshot.generation, applied.generation);
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const uploaded = messageFrom(f.backend.child, 'publication-held');
    const interrupted = f.store.finishBackupSession(f.campaign.id).then(
      (record) => ({ record }),
      (error) => ({ error })
    );
    await uploaded;
    assert.equal(
      (await headReference.collection('backups').doc(finalJob.name).get()).exists,
      false
    );
    const finished = await other.finishBackupSession(f.campaign.id);
    assert.equal(finished.name, finalJob.name);
    await terminate(f.backend.child);
    assert.ok((await interrupted).error);
    assert.equal(await other.readBackup(f.campaign.id, finalJob.name), completeSource);
    assert.equal((await other.listBackups(f.campaign.id)).length, 2);
    assert.equal((await other.backupStatus(f.campaign.id)).state, 'saved');
    assert.equal(await other.finishBackupSession(f.campaign.id), null);
    assert.deepEqual(await other.getLiveSession(f.campaign.id), paused);
    assert.deepEqual((await headReference.get()).data(), applied);
    const [files] = await f.runtime.bucket.getFiles({
      prefix: `campaigns/${f.campaign.id}/backups/${finalJob.name}/`,
    });
    assert.equal(files.length, 1);
    assert.equal(
      (await account.collection('receipts').doc(finalJob.name).get()).data().kind,
      'campaign.backup'
    );
    t.diagnostic(
      'Two live workers: one CAS winner/one denial, two original receipt replays, one paused final source/file/receipt, killed uploader cannot conflict or revive live state'
    );
  }
);

test(
  'an interrupted final live backup recovers its frozen source after replacement despite later permitted paused preparation',
  { timeout: 90000 },
  async (t) => {
    const f = await fixture(t);
    await f.store.finishBackupSession(f.campaign.id);
    const active = await f.store.controlLiveSession(
      f.campaign.id,
      'start',
      await f.store.getLiveSession(f.campaign.id)
    );
    const hero = f.library.list()[0].id;
    await f.library.edit(hero, { notes: 'FINAL SOURCE BEFORE CONTAINER LOSS' });
    const finalText = await f.store.exportBackup(f.campaign.id);
    const headReference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const frozenHead = (await headReference.get()).data();
    const paused = await f.store.controlLiveSession(f.campaign.id, 'end', active);
    const jobs = await headReference.collection('backupJobs').where('state', '==', 'pending').get();
    assert.equal(jobs.size, 1);
    const name = jobs.docs[0].id;
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const interrupted = f.store.finishBackupSession(f.campaign.id).then(
      (record) => ({ record }),
      (error) => ({ error })
    );
    await held;
    const account = f.runtime.firestore
      .collection('accountCommands')
      .doc(pilotAccountKey(f.identity.uid));
    assert.equal((await headReference.collection('backups').doc(name).get()).exists, false);
    assert.equal((await account.collection('receipts').doc(name).get()).exists, false);
    const [uploaded] = await f.runtime.bucket.getFiles({
      prefix: `campaigns/${f.campaign.id}/backups/${name}/`,
    });
    assert.equal(uploaded.length, 1);
    await terminate(f.backend.child);
    assert.ok((await interrupted).error);
    const preparing = await CampaignCharacters.open({
      campaignId: f.campaign.id,
      catalog: await f.resources.catalog(f.campaign),
      store: {
        readCharacters: (id) => f.authority.readCharacters(f.principal, id),
        commitCharacters: (id, change) =>
          f.authority.commitCharacters(f.principal, id, {
            commandId: randomUUID(),
            change,
          }),
      },
    });
    await preparing.edit(hero, { notes: 'LATER PERMITTED PAUSED PREPARATION' });
    const laterHead = (await headReference.get()).data();
    assert.equal(laterHead.generation, frozenHead.generation + 1);
    const replacement = await f.start(f.backend.port);
    const clean = f.client(replacement.url);
    const status = await clean.getLiveStatus(f.campaign.id);
    assert.deepEqual(status.session, paused);
    const history = await clean.listBackups(f.campaign.id);
    assert.equal(history.length, 2);
    assert.equal(history[0].name, name);
    assert.equal(history[0].generation, frozenHead.generation);
    assert.equal(await clean.readBackup(f.campaign.id, name), finalText);
    assert.equal((await clean.backupStatus(f.campaign.id)).state, 'pending');
    assert.deepEqual((await headReference.get()).data(), laterHead);
    assert.equal(
      (await account.collection('receipts').doc(name).get()).data().kind,
      'campaign.backup'
    );
    assert.equal(
      (await headReference.collection('backupJobs').doc(name).get()).data().state,
      'complete'
    );
    assert.equal(
      (
        await f.runtime.bucket.getFiles({ prefix: `campaigns/${f.campaign.id}/backups/${name}/` })
      )[0].length,
      1
    );
    t.diagnostic(
      'Killed final uploader leaves no receipt; fresh worker publishes the original frozen file once, preserves later canonical preparation and leaves its separate changed backup pending'
    );
  }
);

test(
  'a killed streaming backend reconnects the current member to the latest checkpoint without replaying missed state',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const member = await f.stranger();
    const invite = await f.store.createInvitation(f.campaign.id, { name: 'Reconnect member' });
    await member.redeemInvitation(invite);
    const joined = await member.getParticipantAccess(f.campaign.id);
    const hero = f.library.list()[0].id;
    await f.store.assignCharacter(f.campaign.id, {
      seatId: joined.access.seatId,
      characterId: hero,
      assigned: true,
      accessGeneration: joined.access.accessGeneration,
    });
    const grant = await member.getParticipantAccess(f.campaign.id);
    await f.store.controlLiveSession(
      f.campaign.id,
      'start',
      await f.store.getLiveSession(f.campaign.id)
    );
    const live = await f.store.getLiveSession(f.campaign.id);
    const standby = await f.start();
    const standbyStore = f.client(standby.url);
    const standbyLibrary = await CampaignCharacters.open({
      campaignId: f.campaign.id,
      store: standbyStore,
      catalog: await f.resources.catalog(f.campaign),
    });
    const recovered = Promise.withResolvers();
    const updated = Promise.withResolvers();
    const states = [];
    const statuses = [];
    let recoverGeneration = null;
    let updateGeneration = null;
    const observation = member.observeEvents(
      f.campaign.id,
      {
        sessionId: live.sessionId,
        observerTokenId: null,
        mapId: null,
        assetKey: null,
      },
      grant.access,
      {
        onState: (checkpoint, context) => {
          states.push({ checkpoint, context });
          if (checkpoint.generation === updateGeneration) updated.resolve(checkpoint);
          if (checkpoint.generation === recoverGeneration) recovered.resolve(checkpoint);
        },
        onStatus: (status) => statuses.push(status),
      }
    );
    t.after(() => observation.close());
    const initial = await observation.ready;
    updateGeneration = initial.generation + 1;
    await standbyLibrary.edit(hero, { notes: 'Current shared update before backend loss' });
    await updated.promise;
    assert.equal(states.at(-1).context.reconcile, false);
    recoverGeneration = updateGeneration + 1;
    const liveBeforeLoss = await standbyStore.getLiveSession(f.campaign.id);
    await terminate(f.backend.child);
    assert.deepEqual(await standbyStore.getLiveSession(f.campaign.id), liveBeforeLoss);
    await standbyLibrary.edit(hero, { notes: 'Changed while the stream backend was absent' });
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    const latest = await recovered.promise;
    assert.deepEqual(latest.access, grant.access);
    assert.equal(latest.sessionId, live.sessionId);
    assert.equal(latest.generation, recoverGeneration);
    assert.equal(latest.state.scene, null);
    assert.equal(latest.state.publicScene.updates.length, 0);
    assert.ok(
      latest.state.records.some((row) =>
        row.value.includes('Changed while the stream backend was absent')
      )
    );
    assert.deepEqual(
      states.map(({ checkpoint }) => checkpoint.generation),
      [initial.generation, updateGeneration, recoverGeneration]
    );
    assert.deepEqual(
      states.map(({ context }) => context.reconcile),
      [true, false, true]
    );
    assert.ok(statuses.some((status) => status.phase === 'reconnecting'));
    assert.equal(statuses.at(-1).phase, 'ready');
    await standbyStore.controlLiveSession(
      f.campaign.id,
      'end',
      await standbyStore.getLiveSession(f.campaign.id)
    );
    await observation.done;
    assert.deepEqual(statuses.at(-1), { phase: 'paused', reason: 'live-session-paused' });
    assert.equal(member.liveConnections.size, 0);
  }
);

test(
  'an actual backend kill after commit but before announcement preserves one ordered journal event and original receipt',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const reference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const before = (await reference.get()).data();
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-announcement' });
    await armed;
    const held = messageFrom(f.backend.child, 'announcement-held');
    const pending = f.library.create('Committed before lost announcement');
    await held;
    const originalBody = f.commands.at(-1);
    const commandId = JSON.parse(originalBody).commandId;
    const committed = (await reference.get()).data();
    assert.equal(committed.generation, before.generation + 1);
    assert.equal(
      (await reference.collection('changes').doc(String(committed.generation)).get()).exists,
      true
    );
    const receipt = f.runtime.firestore
      .collection('accountCommands')
      .doc(pilotAccountKey(f.identity.uid))
      .collection('receipts')
      .doc(commandId);
    assert.equal((await receipt.get()).exists, true);
    const uncertain = savePhase(f.store, 'uncertain');
    await terminate(f.backend.child);
    await uncertain;
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    const read = messageFrom(replacement.child, 'journal-read');
    replacement.child.send({
      type: 'read-journal',
      token: f.identity.token,
      campaignId: f.campaign.id,
      afterGeneration: before.generation,
    });
    const recovered = (await read).result;
    assert.equal(recovered.resync, null);
    assert.equal(recovered.changes.length, 1);
    assert.equal(recovered.changes[0].generation, committed.generation);
    await f.store.retryPending();
    const createdId = await pending;
    assert.equal(f.commands.at(-1), originalBody);
    assert.deepEqual((await reference.get()).data(), committed);
    const repeated = messageFrom(replacement.child, 'journal-read');
    replacement.child.send({
      type: 'read-journal',
      token: f.identity.token,
      campaignId: f.campaign.id,
      afterGeneration: before.generation,
    });
    assert.deepEqual((await repeated).result, recovered);
    const current = new CampaignCharacters({
      ...(await f.client(replacement.url).readCharacters(f.campaign.id)),
      catalog: await f.resources.catalog(f.campaign),
      store: f.store,
    });
    assert.equal(current.get(createdId).name, 'Committed before lost announcement');
  }
);

test(
  'live-game state and owner receipts survive actual backend replacement without resetting canonical data',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const before = await f.store.readCharacters(f.campaign.id);
    const initial = await f.store.getLiveSession(f.campaign.id);
    const active = await f.store.controlLiveSession(f.campaign.id, 'start', initial);
    const startBody = f.commands.at(-1);
    await terminate(f.backend.child);
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    const clean = f.client(replacement.url);
    assert.deepEqual(await clean.getLiveSession(f.campaign.id), active);
    const request = await fetch(`${replacement.url}/api/cloud/campaigns/${f.campaign.id}/live`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + f.identity.token, 'Content-Type': 'application/json' },
      body: startBody,
    });
    assert.equal(request.status, 200);
    assert.deepEqual((await request.json()).result, active);
    const ended = await clean.controlLiveSession(f.campaign.id, 'end', active);
    assert.equal(ended.state, 'paused');
    assert.deepEqual(await f.store.getLiveSession(f.campaign.id), ended);
    assert.deepEqual(await clean.readCharacters(f.campaign.id), before);
  }
);

test(
  'a terminated backend cannot keep abandoned presence alive and a cold wake preserves the original grace deadline',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const before = await f.store.readCharacters(f.campaign.id);
    const active = await f.store.controlLiveSession(
      f.campaign.id,
      'start',
      await f.store.getLiveSession(f.campaign.id)
    );
    const grant = await f.store.getParticipantAccess(f.campaign.id);
    const events = await f.store.openEvents(
      f.campaign.id,
      {
        sessionId: active.sessionId,
        observerTokenId: null,
        mapId: null,
        assetKey: null,
      },
      grant.access
    );
    t.after(() => events.close());
    assert.equal((await events.next()).done, false);
    const presenceReference = f.runtime.firestore
      .collection('campaigns')
      .doc(f.campaign.id)
      .collection('livePresence');
    const summaries = await presenceReference.where('sessionId', '==', active.sessionId).get();
    assert.equal(summaries.size, 1);
    const originalPresence = summaries.docs[0].data();
    assert.equal(originalPresence.count, 1);
    const disconnected = assert.rejects(events.next(), { code: 'cloud-stream-unavailable' });
    await terminate(f.backend.child);
    await disconnected;
    await events.close();
    assert.deepEqual((await summaries.docs[0].ref.get()).data(), originalPresence);
    const replacement = await f.start(f.backend.port);
    const advanced = messageFrom(replacement.child, 'clock-advanced');
    replacement.child.send({ type: 'advance-clock', milliseconds: 17 * 60 * 1000 });
    await advanced;
    const clean = f.client(replacement.url);
    const status = await clean.getLiveStatus(f.campaign.id);
    assert.equal(status.session.state, 'paused');
    assert.equal(status.session.pauseReason, 'disconnected');
    assert.equal(
      status.session.pausedAt,
      new Date(originalPresence.expiresAt + 15 * 60 * 1000).toISOString()
    );
    assert.equal(status.session.lastMeaningfulAt, active.lastMeaningfulAt);
    assert.deepEqual(await clean.readCharacters(f.campaign.id), before);
  }
);

test(
  'a cold replacement evaluates the original inactivity deadline without renewing on reconnect or receipt replay',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const before = await f.store.readCharacters(f.campaign.id);
    const active = await f.store.controlLiveSession(
      f.campaign.id,
      'start',
      await f.store.getLiveSession(f.campaign.id)
    );
    const startBody = f.commands.at(-1);
    for (let minutes = 10; minutes <= 50; minutes += 10)
      await f.connectPresence(active.sessionId, minutes * 60 * 1000);
    const warned = messageFrom(f.backend.child, 'clock-advanced');
    f.backend.child.send({ type: 'advance-clock', milliseconds: 55 * 60 * 1000 });
    await warned;
    const warning = await f.store.getLiveStatus(f.campaign.id);
    assert.equal(warning.activity.phase, 'warning');
    assert.deepEqual(warning.session, active);
    await terminate(f.backend.child);
    const reference = f.runtime.firestore
      .collection('campaigns')
      .doc(f.campaign.id)
      .collection('liveSession')
      .doc('current');
    assert.deepEqual((await reference.get()).data(), active);
    const replacement = await f.start(f.backend.port);
    const advanced = messageFrom(replacement.child, 'clock-advanced');
    replacement.child.send({ type: 'advance-clock', milliseconds: 61 * 60 * 1000 });
    await advanced;
    const replay = await fetch(`${replacement.url}/api/cloud/campaigns/${f.campaign.id}/live`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + f.identity.token, 'Content-Type': 'application/json' },
      body: startBody,
    });
    assert.equal(replay.status, 200);
    assert.deepEqual((await replay.json()).result, active);
    const clean = f.client(replacement.url);
    const status = await clean.getLiveStatus(f.campaign.id);
    assert.equal(status.activity.phase, 'paused');
    assert.deepEqual(status.session, {
      ...active,
      generation: active.generation + 1,
      state: 'paused',
      pausedAt: new Date(Date.parse(active.lastMeaningfulAt) + 60 * 60 * 1000).toISOString(),
      pauseReason: 'inactivity',
    });
    assert.deepEqual((await reference.get()).data(), status.session);
    assert.deepEqual(await clean.readCharacters(f.campaign.id), before);
  }
);

test(
  'an uploaded complete backup survives a backend kill before publication and wakes as one original private point',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const source = await f.store.readCharacters(f.campaign.id);
    const headReference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const originalHead = (await headReference.get()).data();
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const pending = f.store.backupNow(f.campaign.id).then(
      (record) => ({ record }),
      (error) => ({ error })
    );
    await held;
    const originalBody = f.commands.at(-1);
    const commandId = JSON.parse(originalBody).commandId;
    const history = headReference.collection('backups').doc(commandId);
    const receipt = f.runtime.firestore
      .collection('accountCommands')
      .doc(pilotAccountKey(f.identity.uid))
      .collection('receipts')
      .doc(commandId);
    assert.equal((await history.get()).exists, false);
    assert.equal((await receipt.get()).exists, false);
    const [files] = await f.runtime.bucket.getFiles({
      prefix: `campaigns/${f.campaign.id}/backups/${commandId}/`,
    });
    assert.equal(files.length, 1);
    const [bytes] = await files[0].download();
    const complete = JSON.parse(bytes.toString('utf8'));
    assert.deepEqual(complete.records, source.records);
    assert.equal(complete.scene, source.scene);
    assert.equal((await f.store.backupStatus(f.campaign.id)).state, 'pending');
    await terminate(f.backend.child);
    assert.ok((await pending).error);
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    const clean = f.client(replacement.url);
    const awakened = await clean.backupStatus(f.campaign.id);
    assert.equal(awakened.state, 'saved');
    assert.equal(awakened.latest.name, commandId);
    const recovered = await f.store.backupNow(f.campaign.id);
    assert.equal(recovered.name, commandId);
    assert.equal(f.commands.at(-1), originalBody);
    assert.equal((await clean.listBackups(f.campaign.id)).length, 1);
    assert.deepEqual((await headReference.get()).data(), originalHead);
    assert.deepEqual(await clean.readCharacters(f.campaign.id), source);
    const saved = JSON.parse(await clean.readBackup(f.campaign.id, commandId));
    assert.deepEqual(saved.records, source.records);
    assert.equal(saved.scene, source.scene);
  }
);

test(
  'an interrupted multipart import resumes through a fresh backend process without exposing or duplicating a campaign',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const source = await f.store.readCharacters(f.campaign.id);
    const text = await f.store.exportBackup(f.campaign.id);
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const uncertain = savePhase(f.store, 'uncertain');
    const pending = f.store.importBackup(text);
    await held;
    const importId = f.store.saveState.commandId;
    const job = (
      await f.runtime.firestore
        .collection('accountImports')
        .doc(pilotAccountKey(f.identity.uid))
        .collection('transfers')
        .doc(importId)
        .get()
    ).data();
    assert.equal(job.state, 'uploading');
    assert.equal(
      (await f.runtime.firestore.collection('campaigns').doc(job.campaignId).get()).exists,
      false
    );
    assert.equal((await f.store.list()).length, 1);
    await terminate(f.backend.child);
    await uncertain;
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    const imported = await f.store.retryPending();
    assert.deepEqual(await pending, imported);
    assert.equal(imported.id, job.campaignId);
    const clean = f.client(replacement.url);
    const state = await clean.readCharacters(imported.id);
    assert.deepEqual(state.records, source.records);
    assert.equal(state.scene, source.scene);
    assert.equal((await clean.list()).length, 2);
    const starts = f.commands
      .map((body) => JSON.parse(body))
      .filter((body) => body.commandId === importId && Number.isSafeInteger(body.bytes));
    assert.equal(starts.length, 2);
    assert.deepEqual(starts[0], starts[1]);
    assert.equal(
      (
        await f.runtime.firestore
          .collection('accountUsage')
          .doc(pilotAccountKey(f.identity.uid))
          .get()
      ).data().ownedCampaigns,
      2
    );
  }
);

test(
  'termination after real uploads but before publication leaves the committed head intact and recovers one original change',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t);
    const baseline = await f.store.readCharacters(f.campaign.id);
    const headReference = f.runtime.firestore.collection('campaigns').doc(f.campaign.id);
    const originalHead = (await headReference.get()).data();
    const prefix = `campaigns/${f.campaign.id}/objects/`;
    const [originalFiles] = await f.runtime.bucket.getFiles({ prefix });
    const armed = messageFrom(f.backend.child, 'armed');
    f.backend.child.send({ type: 'arm-publication' });
    await armed;
    const held = messageFrom(f.backend.child, 'publication-held');
    const uncertain = savePhase(f.store, 'uncertain');
    const pending = f.library.create('Unpublished before termination');
    await held;
    const originalBody = f.commands.at(-1);
    const commandId = JSON.parse(originalBody).commandId;
    const receiptReference = f.runtime.firestore
      .collection('accountCommands')
      .doc(pilotAccountKey(f.identity.uid))
      .collection('receipts')
      .doc(commandId);
    const [stagedFiles] = await f.runtime.bucket.getFiles({ prefix });
    assert.ok(
      stagedFiles.length > originalFiles.length,
      'Real candidates must exist before termination'
    );
    assert.deepEqual(await f.store.readCharacters(f.campaign.id), baseline);
    assert.deepEqual((await headReference.get()).data(), originalHead);
    assert.equal((await receiptReference.get()).exists, false);
    await terminate(f.backend.child);
    await uncertain;
    const replacement = await f.start(f.backend.port);
    assert.notEqual(replacement.instance, f.backend.instance);
    await f.store.retryPending();
    const createdId = await pending;
    assert.equal(f.commands.at(-1), originalBody);
    const clean = f.client(replacement.url);
    const recovered = await clean.readCharacters(f.campaign.id);
    assert.equal(recovered.revision, baseline.revision + 1);
    assert.equal(recovered.sceneRevision, baseline.sceneRevision + 1);
    assert.equal((await headReference.get()).data().generation, originalHead.generation + 1);
    assert.equal((await receiptReference.get()).exists, true);
    const reopened = new CampaignCharacters({
      ...recovered,
      store: clean,
      catalog: await f.resources.catalog(recovered.campaign),
    });
    assert.deepEqual(reopened.list(), f.library.list());
    assert.equal(reopened.get(createdId).name, 'Unpublished before termination');
    assert.equal(
      reopened.list().filter((entry) => entry.name === 'Unpublished before termination').length,
      1
    );
  }
);
