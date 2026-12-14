const fs = require('node:fs/promises');

const path = require('node:path');

const {
  createEmulatorRuntime,
  readEmulatorEnvironment,
} = require('../../tools/cloud/emulator-runtime.js');

const sdk = require('firebase/auth');

const { default: CloudAccount } = require('../../src/campaigns/CloudAccount.js');

const {
  default: CloudAccountConnection,
} = require('../../src/campaigns/CloudAccountConnection.js');

const {
  default: CloudCampaignClientStore,
} = require('../../src/campaigns/CloudCampaignClientStore.js');

const { CloudAccountAccess, pilotAccountKey } = require('../../tools/cloud/account-access.js');

const { CloudCampaignStore } = require('../../tools/cloud/campaign-store.js');

const { ImmutableCloudObjects } = require('../../tools/cloud/immutable-objects.js');

const { PrivateCampaignAssets } = require('../../tools/cloud/campaign-assets.js');

const { HostResources } = require('../../tools/host-resources.js');

const { signedInIdentity } = require('../cloud/helpers/accounts.js');

const { cloudApi } = require('../cloud/helpers/http.js');

const fixtureSourceDirectory = require('node:path').resolve(__dirname, '../cloud');

async function fixture(t, { now = Date.now } = {}) {
  const runtime = await createEmulatorRuntime();
  t.after(() => runtime.close());
  const identity = await signedInIdentity(runtime);
  t.after(() => identity.close());
  await runtime.firestore
    .collection('pilotAccounts')
    .doc(pilotAccountKey(identity.uid))
    .create({ version: 1, uid: identity.uid, enabled: true });
  const access = new CloudAccountAccess({ auth: runtime.auth, firestore: runtime.firestore });
  const principal = await access.verifyAuthorization('Bearer ' + identity.token);
  const manifest = JSON.parse(
    await fs.readFile(
      path.join(fixtureSourceDirectory, '..', '..', 'assets', 'data', 'resources', 'manifest.json'),
      'utf8'
    )
  );
  const resources = new HostResources({
    root: path.join(fixtureSourceDirectory, '..', '..'),
    manifest,
  });
  const createStore = (clock = now) =>
    new CloudCampaignStore({
      firestore: runtime.firestore,
      access,
      packs: manifest.packs,
      resources,
      objects: new ImmutableCloudObjects({ bucket: runtime.bucket }),
      assets: new PrivateCampaignAssets({ bucket: runtime.bucket }),
      now: clock,
    });
  const store = createStore();
  const api = await cloudApi({ access, store });
  t.after(() => api.close());
  const clients = [];
  t.after(() => {
    for (const client of clients) client.close();
  });
  const client = (fetch = globalThis.fetch, accountIdentity = identity) => {
    const config = readEmulatorEnvironment();
    const result = new CloudCampaignClientStore({
      uid: accountIdentity.uid,
      packs: manifest.packs,
      connection: new CloudAccountConnection({
        account: new CloudAccount({ auth: accountIdentity.auth, sdk }),
        fetch,
        baseURL: api.url + '/',
        runtime: {
          version: 1,
          mode: 'cloud',
          environment: 'emulator',
          apiOrigin: api.url,
          authEmulatorOrigin: `http://${config.authHost}`,
          firebase: {
            apiKey: 'demo-api-key',
            projectId: config.projectId,
            authDomain: `${config.projectId}.firebaseapp.com`,
            appId: 'demo-portability-client',
          },
        },
      }),
    });
    clients.push(result);
    return result;
  };
  return {
    runtime,
    identity,
    access,
    principal,
    manifest,
    resources,
    store,
    createStore,
    api,
    client,
  };
}

module.exports = { fixture };
