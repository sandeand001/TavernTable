import { readFileSync } from 'node:fs';
import path from 'node:path';
import SessionConnection from '../../../src/campaigns/SessionConnection.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { publicPlayerState } from '../../helpers/publicPlayerState.js';
import { fetchBundledResource } from '../../helpers/bundledResources.js';
import { testIndexedDB } from '../../helpers/indexedDB.js';
import { loadBundledResources } from '../../../src/resources/ResourceSeeds.js';
import { webcrypto } from 'node:crypto';
import * as three from 'three';
import { TextDecoder } from 'node:util';
import { defaultMenuAppearance } from '../../../src/config/MenuAppearance.js';
import { ensureSession } from '../../../src/ui/sessions/SessionLogin.js';

describe('local development session startup', () => {
  const response = (data, status = 200) => ({
    ok: status === 200,
    status,
    json: async () => data,
  });
  const development = () =>
    response({ error: 'Choose a local session', code: 'local-development' }, 401);

  beforeEach(() => {
    document.body.replaceChildren();
    history.replaceState(null, '', '/');
  });
  afterEach(() => {
    document.body.replaceChildren();
    history.replaceState(null, '', '/');
  });

  test('the development host opens as DM without showing or submitting a host key', async () => {
    const identity = { role: 'dm', csrf: 'development-session-csrf' };
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(development())
      .mockResolvedValueOnce(response(identity));
    const opening = ensureSession({ fetch, baseURL: 'http://localhost:3000/' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('[aria-label="Sign in to TavernTable"]')).toBeNull();
    await expect(opening).resolves.toEqual(identity);
    expect(fetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/session/host',
      expect.objectContaining({ method: 'POST', body: '{}' })
    );
  });

  test('development invitations still join as players instead of creating a DM session', async () => {
    history.replaceState(null, '', '/player.html#invite=synthetic-development-invite');
    const identity = { role: 'player', csrf: 'development-player-csrf' };
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(development())
      .mockResolvedValueOnce(response(identity));
    await expect(
      ensureSession({ fetch, baseURL: 'http://localhost:3000/player.html' })
    ).resolves.toEqual(identity);
    expect(fetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/session/join',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ invite: 'synthetic-development-invite' }),
      })
    );
    expect(location.hash).toBe('');
  });

  test('secured hosts still require an explicit host-key sign-in', async () => {
    const identity = { role: 'dm', csrf: 'secured-session-csrf' };
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(response({ error: 'Sign in required' }, 401))
      .mockResolvedValueOnce(response(identity));
    const opening = ensureSession({ fetch, baseURL: 'http://localhost:3000/' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetch).toHaveBeenCalledTimes(1);
    const form = document.querySelector('[data-host-login]');
    expect(form).not.toBeNull();
    form.querySelector('input').value = 'synthetic-secured-host-key';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await expect(opening).resolves.toEqual(identity);
    expect(fetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/session/host',
      expect.objectContaining({
        body: JSON.stringify({ key: 'synthetic-secured-host-key' }),
      })
    );
  });

  test('the development player entry offers invitation joining and keyless DM access', async () => {
    history.replaceState(null, '', '/player.html');
    const identity = { role: 'dm', csrf: 'development-session-csrf' };
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(development())
      .mockResolvedValueOnce(response(identity));
    const opening = ensureSession({ fetch, baseURL: 'http://localhost:3000/player.html' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('[aria-label="Host access key"]')).toBeNull();
    expect(document.querySelector('[aria-label="Private invitation"]')).not.toBeNull();
    document
      .querySelector('[data-host-login]')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await expect(opening).resolves.toEqual(identity);
    expect(fetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/session/host',
      expect.objectContaining({ method: 'POST', body: '{}' })
    );
  });

  test('a denied automatic development sign-in is surfaced instead of falling back to a key prompt', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(development())
      .mockResolvedValueOnce(response({ error: 'Direct loopback access is required' }, 403));
    const opening = ensureSession({ fetch, baseURL: 'http://localhost:3000/' });
    const failure = expect(opening).rejects.toThrow('Direct loopback access is required');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('[aria-label="Sign in to TavernTable"]')).toBeNull();
    await failure;
  });
});

test('authenticated player startup uses the authorized session RPC and the existing shared game manager', async () => {
  const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  const { state, source, catalog } = publicPlayerState();
  const manager = createCampaignBoard(source);
  const operations = [];
  const identity = { role: 'player', csrf: 'test-only-csrf' };
  const connection = new SessionConnection({
    identity,
    fetch: async (_url, options) => {
      const request = JSON.parse(options.body);
      operations.push(request);
      return { ok: true, json: async () => ({ result: state }) };
    },
    EventSource: class {
      addEventListener() {}
      close() {}
    },
  });
  const resources = { catalog: async () => catalog, close: () => {} };
  const { preparePlayerApplication } = require('../../../src/ui/sessions/PlayerApplication.js');
  const app = await preparePlayerApplication({
    gameManager: manager,
    identity,
    connection,
    resources,
  });
  await app.start();
  expect(operations).toEqual([{ operation: 'playerState', args: [{ presentationVersion: 1 }] }]);
  expect(manager.playerApplication).toBe(app);
  expect(manager.characterServices.sessionRole).toBe('player');
  expect(manager.characterServices.combat).toBeNull();
  expect(manager.sceneAutosave).toBeUndefined();
  expect(manager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  await app.destroy();
  document.body.replaceChildren();
  delete document.body.dataset.sessionRole;
});

test('the normal game bootstrap routes an authenticated player to the shared renderer without requesting private campaign data', async () => {
  const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  const { state } = publicPlayerState();
  const previousFetch = globalThis.fetch;
  const previousIndexedDB = globalThis.indexedDB;
  const previousEventSource = globalThis.EventSource;
  const previousCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const previousTextDecoder = globalThis.TextDecoder;
  globalThis.TextDecoder = TextDecoder;
  globalThis.indexedDB = testIndexedDB();
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  const loaded = await loadBundledResources({ fetch: fetchBundledResource });
  state.campaign.sourcePacks = loaded.manifest.packs
    .filter((pack) => pack.ruleset === '2014' && pack.core)
    .map(({ id, version, ruleset }) => ({ id, version, ruleset, enabled: true }));
  loaded.resources.close();
  const operations = [];
  globalThis.EventSource = class {
    addEventListener() {}
    close() {}
  };
  globalThis.fetch = async (url, options) => {
    if (new URL(url).pathname === '/api/session')
      return { ok: true, json: async () => ({ role: 'player', csrf: 'test-only-csrf' }) };
    if (new URL(url).pathname === '/api/session/appearance')
      return {
        ok: true,
        json: async () => ({ version: 1, revision: 0, appearance: defaultMenuAppearance() }),
      };
    if (new URL(url).pathname === '/api/campaigns') {
      const request = JSON.parse(options.body);
      operations.push(request.operation);
      if (request.operation !== 'playerState')
        throw new Error('Private campaign access is forbidden in this player test');
      return { ok: true, json: async () => ({ result: state }) };
    }
    return fetchBundledResource(url);
  };
  try {
    const { initializeApplication } = require('../../../src/ui/UIController.js');
    window.gameManager.__threeTestDouble = three;
    await initializeApplication();
    await window.gameManager.menuAppearanceControls.ready;
    expect(window.gameManager.menuAppearanceControls.receipt.revision).toBe(0);
    expect(document.querySelector('[aria-label="Opening campaign"]')?.textContent).toBeUndefined();
    expect(window.gameManager.playerApplication).toBeDefined();
    expect(window.gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
    expect(operations).toEqual(['playerState']);
    expect(window.gameManager.sceneAutosave).toBeUndefined();
    await window.gameManager.playerApplication.destroy();
  } finally {
    window.gameManager?.menuAppearanceControls?.destroy();
    window.gameManager?.threeSceneManager?.dispose();
    globalThis.fetch = previousFetch;
    globalThis.indexedDB = previousIndexedDB;
    globalThis.EventSource = previousEventSource;
    globalThis.TextDecoder = previousTextDecoder;
    if (previousCrypto) Object.defineProperty(globalThis, 'crypto', previousCrypto);
    delete window.gameManager;
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
});
