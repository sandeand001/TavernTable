import { webcrypto } from 'node:crypto';
import CampaignWorkspace from '../../src/campaigns/CampaignWorkspace.js';
import CampaignStore from '../../src/campaigns/CampaignStore.js';
import { loadBundledResources } from '../../src/resources/ResourceSeeds.js';
import { fetchBundledResource } from './bundledResources.js';
import { testIndexedDB } from './indexedDB.js';

export async function createTestWorkspace({
  fetch = fetchBundledResource,
  indexedDB = testIndexedDB(),
  crypto = webcrypto,
  baseURL = globalThis.location.href,
} = {}) {
  const { manifest, resources } = await loadBundledResources({
    fetch,
    indexedDB,
    crypto,
    baseURL,
  });
  const store = new CampaignStore({ indexedDB, packs: manifest.packs });
  return new CampaignWorkspace({ manifest, resources, store });
}
