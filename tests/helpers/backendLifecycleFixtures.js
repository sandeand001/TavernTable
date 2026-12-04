const assert = require('node:assert/strict');

const fs = require('node:fs/promises');

const path = require('node:path');

const os = require('node:os');

const { spawn, execFile } = require('node:child_process');

const { once } = require('node:events');

const { promisify } = require('node:util');

const { createHash } = require('node:crypto');

const sdk = require('firebase/auth');

const {
  createEmulatorRuntime,
  readEmulatorEnvironment,
} = require('../../tools/cloud/emulator-runtime.js');

const { CloudAccountAccess, pilotAccountKey } = require('../../tools/cloud/account-access.js');

const { CloudCampaignStore } = require('../../tools/cloud/campaign-store.js');

const { ImmutableCloudObjects } = require('../../tools/cloud/immutable-objects.js');

const { HostResources } = require('../../tools/host-resources.js');

const { signedInIdentity } = require('../cloud/helpers/accounts.js');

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

const {
  launchContainerBackend,
  CONTAINER_MESSAGE_PREFIX,
  CONTAINER_RUNTIME_FILES,
} = require('../cloud/helpers/containerBackend.js');

const fixtureSourceDirectory = require('node:path').resolve(__dirname, '../cloud');

const root = path.resolve(fixtureSourceDirectory, '..', '..');

const execute = promisify(execFile);

const lifecycleImage = process.env.TAVERNTABLE_CLOUD_LIFECYCLE_IMAGE ?? null;

function messageFrom(child, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('The demo backend event timed out')), 15000);
    const message = (value) => {
      if (value?.type === type) finish(null, value);
      else if (value?.type === 'failed') finish(new Error('The demo backend could not start'));
      else if (value?.type === 'journal-failed')
        finish(new Error('The replacement journal request failed: ' + value.code));
    };
    const exited = () => finish(new Error('The demo backend exited before its expected event'));
    const failed = (error) => finish(error);
    const finish = (error, value) => {
      clearTimeout(timer);
      child.off('message', message);
      child.off('exit', exited);
      child.off('error', failed);
      if (error) reject(error);
      else resolve(value);
    };
    child.on('message', message);
    child.once('exit', exited);
    child.once('error', failed);
  });
}

async function terminate(child) {
  if (child.container) {
    await child.container.kill();
    return;
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  assert.ok(Number.isInteger(child.pid) && child.pid > 0);
  const exited = once(child, 'exit');
  if (process.platform === 'win32')
    await execute(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Stop-Process -Id ${child.pid} -Force -ErrorAction Stop`,
      ],
      { windowsHide: true, timeout: 10000 }
    );
  else assert.equal(child.kill('SIGKILL'), true);
  await exited;
}

function savePhase(store, phase) {
  let stop = () => {};
  let matched = false;
  let timer;
  const ready = new Promise((resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('The expected cloud save state did not arrive')),
      15000
    );
    stop = store.subscribeSave((state) => {
      if (state.phase !== phase) return;
      matched = true;
      resolve(state);
    });
  });
  if (matched) stop();
  return ready.finally(() => {
    clearTimeout(timer);
    stop();
  });
}

async function fixture(t) {
  const runtime = await createEmulatorRuntime();
  const config = readEmulatorEnvironment();
  const processes = [];
  const identities = [];
  const clients = [];
  t.after(async () => {
    const errors = [];
    for (const client of clients) {
      try {
        client.close();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const entry of processes) {
      try {
        await terminate(entry.child);
        if (entry.child.container) await entry.child.container.remove();
        else await fs.rm(entry.cwd, { recursive: true, force: true });
      } catch (error) {
        errors.push(error);
      }
    }
    if (lifecycleImage !== null) {
      for (const identity of identities) {
        try {
          const campaigns = await runtime.firestore
            .collection('campaigns')
            .where('ownerUid', '==', identity.uid)
            .get();
          const transfers = await runtime.firestore
            .collection('accountImports')
            .doc(pilotAccountKey(identity.uid))
            .collection('transfers')
            .get();
          const ids = new Set([
            ...campaigns.docs.map((snapshot) => snapshot.id),
            ...transfers.docs.map((snapshot) => snapshot.data().campaignId),
          ]);
          for (const id of ids) {
            assert.match(id, /^[a-f0-9-]{36}$/);
            const [files] = await runtime.bucket.getFiles({ prefix: `campaigns/${id}/` });
            for (const file of files) {
              const generation = file.metadata.generation;
              assert.match(generation, /^[1-9][0-9]*$/);
              await file.delete({ ifGenerationMatch: generation });
            }
            await runtime.firestore.recursiveDelete(
              runtime.firestore.collection('campaigns').doc(id)
            );
            assert.equal(
              (await runtime.bucket.getFiles({ prefix: `campaigns/${id}/` }))[0].length,
              0
            );
            assert.equal(
              (await runtime.firestore.collection('campaigns').doc(id).get()).exists,
              false
            );
          }
          for (const name of [
            'pilotAccounts',
            'accountCommands',
            'campaignMemberships',
            'accountUsage',
            'accountStreams',
            'accountImports',
            'accountRequests',
            'accountObjectMaintenance',
          ]) {
            const reference = runtime.firestore.collection(name).doc(pilotAccountKey(identity.uid));
            await runtime.firestore.recursiveDelete(reference);
            assert.equal((await reference.get()).exists, false);
          }
          await runtime.auth.deleteUser(identity.uid);
          await assert.rejects(runtime.auth.getUser(identity.uid), { code: 'auth/user-not-found' });
        } catch (error) {
          errors.push(error);
        }
      }
      t.diagnostic(
        JSON.stringify({
          containerImage: lifecycleImage,
          containers: processes.length,
          forcedKills: processes.reduce((sum, entry) => sum + entry.child.container.kills, 0),
          matchingRuntimeHashesPerContainer: CONTAINER_RUNTIME_FILES.length,
          ownedContainersAndPrivateFixturesRemoved: errors.length === 0,
        })
      );
    }
    const closed = await Promise.allSettled([
      ...identities.map((identity) => identity.close()),
      runtime.close(),
    ]);
    errors.push(
      ...closed.filter((entry) => entry.status === 'rejected').map((entry) => entry.reason)
    );
    if (errors.length) throw new AggregateError(errors, 'Backend lifecycle fixtures did not close');
  });
  const manifest = JSON.parse(
    await fs.readFile(path.join(root, 'assets', 'data', 'resources', 'manifest.json'), 'utf8')
  );
  const resources = new HostResources({ root, manifest });
  const identity = await signedInIdentity(runtime);
  identities.push(identity);
  const approve = (uid) =>
    runtime.firestore
      .collection('pilotAccounts')
      .doc(pilotAccountKey(uid))
      .set({ version: 1, uid, enabled: true });
  await approve(identity.uid);
  const presenceAccess = new CloudAccountAccess({
    auth: runtime.auth,
    firestore: runtime.firestore,
  });
  const presencePrincipal = await presenceAccess.verifyIdentity('Bearer ' + identity.token);
  let presenceOffset = 0;
  const presenceStore = new CloudCampaignStore({
    firestore: runtime.firestore,
    access: presenceAccess,
    packs: manifest.packs,
    objects: new ImmutableCloudObjects({ bucket: runtime.bucket }),
    resources,
    now: () => Date.now() + presenceOffset,
  });

  const start = async (port = 0) => {
    const cwd =
      lifecycleImage === null
        ? await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-cloud-backend-'))
        : null;
    const bootstrap = `
      const { randomUUID, createHash } = require('node:crypto');
      const fs = require('node:fs/promises');
      const path = require('node:path');
      const http = require('node:http');
      const { once } = require('node:events');
      const root = ${lifecycleImage === null ? JSON.stringify(root) : 'process.cwd()'};
      ${
        lifecycleImage === null
          ? "const { createEmulatorRuntime } = require(path.join(root, 'tools', 'cloud', 'emulator-runtime.js'));"
          : `
      const { createAdminRuntime } = require(path.join(root, 'tools', 'cloud', 'admin-runtime.js'));
      process.send = value => process.stdout.write(${JSON.stringify(CONTAINER_MESSAGE_PREFIX)} + JSON.stringify(value) + '\\n');
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        process.emit('message', JSON.parse(line));
      });`
      }
      const { CloudAccountAccess } = require(path.join(root, 'tools', 'cloud', 'account-access.js'));
      const { CloudCampaignStore } = require(path.join(root, 'tools', 'cloud', 'campaign-store.js'));
      const { ImmutableCloudObjects } = require(path.join(root, 'tools', 'cloud', 'immutable-objects.js'));
      const { HostResources } = require(path.join(root, 'tools', 'host-resources.js'));
      const { createCloudHttpHandler } = require(path.join(root, 'tools', 'cloud', 'cloud-http.js'));
      (async () => {
        const runtime = await ${
          lifecycleImage === null
            ? 'createEmulatorRuntime()'
            : `createAdminRuntime(${JSON.stringify(config)})`
        };
        let holdPublication = false;
        let releasePublication = null;
        let holdStagedRead = false;
        let holdAnnouncement = false;
        let excludedReadPath = null;
        let clockOffset = 0;
        process.on('message', value => {
          if (value?.type === 'arm-announcement') {
            holdAnnouncement = true;
            process.send({ type: 'armed' });
            return;
          }
          if (value?.type === 'read-journal') {
            void (async () => {
              const principal = await access.verifyAuthorization('Bearer ' + value.token);
              const result = await store.readCommittedChanges(principal, value.campaignId, {
                afterGeneration: value.afterGeneration,
              });
              process.send({ type: 'journal-read', result });
            })().catch(error => process.send({ type: 'journal-failed', code: error.code || 'journal-failed' }));
            return;
          }
          if (value?.type === 'advance-clock') {
            clockOffset = value.milliseconds;
            process.send({ type: 'clock-advanced' });
            return;
          }
          if (value?.type === 'arm-staged-read') {
            holdStagedRead = true;
            excludedReadPath = value.exclude;
            process.send({ type: 'armed' });
            return;
          }
          if (value?.type === 'release-publication') {
            releasePublication?.();
            return;
          }
          if (value?.type !== 'arm-publication') return;
          holdPublication = true;
          process.send({ type: 'armed' });
        });
        const bucketFile = runtime.bucket.file.bind(runtime.bucket);
        runtime.bucket.file = (...args) => {
          const file = bucketFile(...args);
          const download = file.download.bind(file);
          file.download = async (...options) => {
            const bytes = await download(...options);
            if (holdStagedRead && args[0] !== excludedReadPath && args[0].includes('/objects/characters/')) {
              holdStagedRead = false;
              process.send({ type: 'staged-read-held' });
              await new Promise(resolve => { releasePublication = resolve; });
            }
            return bytes;
          };
          const save = file.save.bind(file);
          file.save = async (...options) => {
            const result = await save(...options);
            if (holdPublication) {
              holdPublication = false;
              process.send({ type: 'publication-held' });
              return new Promise(resolve => { releasePublication = resolve; });
            }
            return result;
          };
          return file;
        };
        const objects = new ImmutableCloudObjects({ bucket: runtime.bucket });
        const manifest = JSON.parse(await fs.readFile(path.join(root, 'assets', 'data', 'resources', 'manifest.json'), 'utf8'));
        const access = new CloudAccountAccess({ auth: runtime.auth, firestore: runtime.firestore });
        const store = new CloudCampaignStore({
          firestore: runtime.firestore,
          access,
          packs: manifest.packs,
          resources: new HostResources({ root, manifest }),
          objects,
          now: () => Date.now() + clockOffset,
        });
        const commitCharacters = store.commitCharacters.bind(store);
        store.commitCharacters = async (...args) => {
          const result = await commitCharacters(...args);
          if (holdAnnouncement) {
            holdAnnouncement = false;
            process.send({ type: 'announcement-held' });
            await new Promise(resolve => { releasePublication = resolve; });
          }
          return result;
        };
        const handler = createCloudHttpHandler({ access, store, allowedOrigins: ['http://127.0.0.1:4300'] });
        const server = http.createServer((request, response) => {
          void handler(request, response).then(handled => {
            if (!handled) { response.writeHead(404); response.end(); }
          }, error => {
            console.error('[lifecycle-http]', { code: error.code || 'fixture-http-failed' });
            if (response.headersSent) response.destroy();
            else { response.writeHead(500); response.end(); }
          });
        });
        server.listen(${port}, ${JSON.stringify(lifecycleImage === null ? '127.0.0.1' : '0.0.0.0')});
        await once(server, 'listening');
        const hashes = {};
        for (const file of ${JSON.stringify(CONTAINER_RUNTIME_FILES)})
          hashes[file] = createHash('sha256').update(await fs.readFile(path.join(root, file))).digest('hex');
        process.send({
          type: 'ready', url: 'http://127.0.0.1:' + server.address().port, instance: randomUUID(),
          platform: process.platform, node: process.version,
          uid: process.getuid?.() ?? null, hashes,
        });
      })().catch(error => {
        process.send({ type: 'failed', code: error.code || 'fixture-startup-failed' });
        process.exitCode = 1;
      });
    `;
    const child =
      lifecycleImage === null
        ? spawn(process.execPath, ['-e', bootstrap], {
            cwd,
            env: process.env,
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            windowsHide: true,
          })
        : await launchContainerBackend({ image: lifecycleImage, bootstrap });
    processes.push({ child, cwd });
    const ready = await messageFrom(child, 'ready');
    if (lifecycleImage !== null) {
      assert.equal(ready.platform, 'linux');
      assert.equal(ready.uid, 1000);
      assert.match(ready.node, /^v24\./);
    }
    for (const file of CONTAINER_RUNTIME_FILES)
      assert.equal(
        ready.hashes[file],
        createHash('sha256')
          .update(await fs.readFile(path.join(root, file)))
          .digest('hex'),
        file + ' must match the tested authority'
      );
    assert.equal((await fetch(new URL('/api/cloud/account', ready.url))).status, 401);
    return { ...ready, child, port: Number(new URL(ready.url).port) };
  };
  let discardNextReply = false;
  const commands = [];
  const network = async (url, options) => {
    if (options.method === 'POST') commands.push(options.body);
    const response = await fetch(url, options);
    if (discardNextReply && options.method === 'POST') {
      discardNextReply = false;
      assert.equal(response.status, 200);
      await response.clone().json();
      throw new TypeError('Synthetic lost reply after real publication');
    }
    return response;
  };
  const client = (url, accountIdentity = identity) => {
    const value = new CloudCampaignClientStore({
      uid: accountIdentity.uid,
      packs: manifest.packs,
      connection: new CloudAccountConnection({
        account: new CloudAccount({ auth: accountIdentity.auth, sdk }),
        baseURL: 'http://127.0.0.1:4300/',
        fetch: network,
        runtime: {
          version: 1,
          mode: 'cloud',
          environment: 'emulator',
          apiOrigin: url,
          authEmulatorOrigin: `http://${config.authHost}`,
          firebase: {
            apiKey: 'demo-api-key',
            projectId: config.projectId,
            authDomain: `${config.projectId}.firebaseapp.com`,
            appId: 'demo-backend-lifecycle',
          },
        },
      }),
    });
    clients.push(value);
    return value;
  };
  const backend = await start();
  const store = client(backend.url);
  const campaign = await store.create({ name: 'Process lifecycle fixture', ruleset: '2014' });
  const library = new CampaignCharacters({
    ...(await store.readCharacters(campaign.id)),
    store,
    catalog: await resources.catalog(campaign),
  });
  const actorId = await library.create('Lifecycle scout');
  const capture = (engine) => {
    const actor = engine.get(actorId);
    const validation = { library: engine, ruleset: '2014' };
    const scene = CampaignWorld.fromScene(
      sceneState({ characterId: actor.id, name: actor.name }),
      validation
    ).save();
    return { scene, value: encodeScene(scene, validation) };
  };
  library.bindScene({ capture });
  await library.saveScene(capture);
  return {
    runtime,
    identity,
    resources,
    manifest,
    backend,
    store,
    library,
    campaign,
    commands,
    authority: presenceStore,
    principal: presencePrincipal,
    start,
    client,
    connectPresence(sessionId, milliseconds) {
      presenceOffset = milliseconds;
      return presenceStore.connectLivePresence(presencePrincipal, campaign.id, { sessionId });
    },
    discardReply: () => {
      discardNextReply = true;
    },
    async stranger() {
      const stranger = await signedInIdentity(runtime);
      identities.push(stranger);
      await approve(stranger.uid);
      return client(backend.url, stranger);
    },
  };
}

module.exports = { fixture, messageFrom, savePhase, terminate };
