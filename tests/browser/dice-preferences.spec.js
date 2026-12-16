const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { test, expect, request: requests } = require('@playwright/test');

const root = path.resolve(__dirname, '..', '..');
let child;
let dataDirectory;
let siteRoot;
let url;
let campaign;
let invitations;

async function stopHost() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    await stopped;
  } finally {
    clearTimeout(timer);
  }
}

test.beforeAll(async () => {
  test.setTimeout(120000);
  siteRoot = path.join(root, `.dice-site-${randomUUID().slice(0, 8)}`);
  const linkTree = async (source, destination) => {
    await fs.mkdir(destination, { recursive: true });
    for (const entry of await fs.readdir(source, { withFileTypes: true })) {
      const from = path.join(source, entry.name);
      const to = path.join(destination, entry.name);
      if (entry.isDirectory()) await linkTree(from, to);
      else if (entry.isFile()) await fs.link(from, to);
      else throw new Error('The isolated dice site requires physical public files');
    }
  };
  await fs.mkdir(siteRoot);
  for (const directory of ['src', 'assets'])
    await linkTree(path.join(root, directory), path.join(siteRoot, directory));
  for (const file of ['index.html', 'player.html'])
    await fs.link(path.join(root, file), path.join(siteRoot, file));
  dataDirectory = path.join(root, 'test-results', `dice-data-${randomUUID()}`);
  const environment = { ...process.env };
  delete environment.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE;
  child = spawn(
    process.execPath,
    [
      path.join(root, 'tests', 'fixtures', 'traversal-app-host.cjs'),
      '--data-dir',
      dataDirectory,
      '--site-root',
      siteRoot,
    ],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: environment,
    }
  );
  let errors = '';
  child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-6000)));
  url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Dice host timed out: ${errors}`)), 20000);
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Dice host exited ${code}: ${errors}`)));
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const line = output.split('\n').find((line) => line.startsWith('Traversal test app ready '));
      if (!line) return;
      clearTimeout(timer);
      resolve(JSON.parse(line.slice('Traversal test app ready '.length)).url);
    });
  });
  const program = `
    const path=require('node:path');
    const root=process.argv[1];
    const {IDBFactory}=require('fake-indexeddb');
    const {default:CampaignStore}=require(path.join(root,'src','campaigns','CampaignStore.js'));
    const {default:CampaignCharacters}=require(path.join(root,'src','campaigns','CampaignCharacters.js'));
    const {default:CampaignWorld}=require(path.join(root,'src','campaigns','CampaignWorld.js'));
    const {HostResources}=require(path.join(root,'tools','host-resources.js'));
    const {sceneState}=require(path.join(root,'tests','helpers','sceneState.js'));
    (async()=>{
      const manifest=require(path.join(root,'assets','data','resources','manifest.json'));
      const source=new CampaignStore({indexedDB:new IDBFactory(),packs:manifest.packs});
      const saved=await source.create({name:'Isolated dice preferences',ruleset:'2014'});
      const resources=new HostResources({root,manifest});
      const library=await CampaignCharacters.open({store:source,campaignId:saved.id,catalog:await resources.catalog(saved)});
      const first=await library.create('Dice player A'),second=await library.create('Dice player B');
      const scene=sceneState({characterId:first,name:'Dice player A'});
      scene.terrain.heights=scene.terrain.heights.map(row=>row.map(()=>0));
      const other=structuredClone(scene.creatures[0]);
      Object.assign(other,{id:'token-2',instanceNumber:2,name:'Dice player B',characterId:second,gridX:2,pose:{kind:'ground',world:{x:2.5,y:0,z:1.5}}});
      scene.creatures.push(other);scene.tokenCounters={nextId:2,types:[[other.type,2]]};
      await source.commitScene(saved.id,{ruleset:saved.ruleset,revision:0,charactersRevision:library.revision,scene:JSON.stringify(CampaignWorld.fromScene(scene,{ruleset:saved.ruleset,library}).save())});
      const backup=await source.exportBackup(saved.id);source.close();
      process.stdout.write(JSON.stringify({backup,first,second}));
    })().catch(error=>{console.error(error);process.exitCode=1;});
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', program, root], {
    cwd: root,
    timeout: 30000,
    maxBuffer: 16000000,
  });
  const { backup, first, second } = JSON.parse(stdout);
  const api = await requests.newContext({ baseURL: url });
  try {
    const signedIn = await api.post('/api/session/host', {
      data: {
        key: (await fs.readFile(path.join(dataDirectory, 'host-access-key'), 'utf8')).trim(),
      },
    });
    expect(signedIn.ok()).toBe(true);
    const identity = await signedIn.json();
    const call = async (operation, args) => {
      const response = await api.post('/api/campaigns', {
        headers: { 'X-TavernTable-Host': identity.csrf },
        data: { operation, args },
      });
      const data = await response.json();
      expect(response.ok(), JSON.stringify(data)).toBe(true);
      return data.result;
    };
    campaign = await call('importBackup', [backup]);
    invitations = [];
    for (const [id, name] of [
      [first, 'Dice player A'],
      [second, 'Dice player B'],
    ]) {
      const invitation = await call('createInvite', [campaign.id, { name }]);
      await call('assignCharacter', [campaign.id, invitation.id, id, true]);
      invitations.push(invitation.invite);
    }
  } finally {
    await api.dispose();
  }
});

test.afterAll(async () => {
  await stopHost();
  if (dataDirectory) await fs.rm(dataDirectory, { recursive: true, force: true });
  if (siteRoot) await fs.rm(siteRoot, { recursive: true, force: true });
});

async function contextFor(browser, viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 0.5,
  });
  await context.addInitScript(() => {
    window.__TT_ENABLE_SHADOWS__ = false;
  });
  await context.route('https://cdn.jsdelivr.net/npm/**', async (route) => {
    const match = /\/npm\/(three@0\.170\.0|cannon-es@0\.20\.0)\/(.+)$/.exec(route.request().url());
    if (!match) return route.abort();
    await route.fulfill({
      path: path.join(root, 'node_modules', match[1].split('@')[0], ...match[2].split('/')),
      contentType: 'text/javascript',
    });
  });
  return context;
}

async function watchDice(page) {
  await page.evaluate(async () => {
    window.__diceStarted = [];
    window.__diceFinished = [];
    const { default: Replay } = await import('/src/systems/dice/AuthoritativeDiceReplay.js');
    const original = Replay.prototype.play;
    Replay.prototype.play = function (roll, options) {
      const entry = {
        commandId: options.commandId,
        physical: roll.physical,
        dice3D: roll.dice3D,
        total: roll.total,
        trace: (roll.physics || []).map((die) => ({
          type: die.type,
          sides: die.sides,
          value: die.value,
          geometryKey: die.geometryKey,
          count: die.frames.length,
          first: die.frames[0],
          last: die.frames.at(-1),
        })),
      };
      window.__diceStarted.push(entry);
      return original.call(this, roll, options).then((result) => {
        const bounds = window.__diceViewport;
        if (entry.trace.length && bounds) entry.viewport = { ...bounds };
        window.__diceFinished.push({ ...entry, ...result });
        return result;
      });
    };
    const render = window.gameManager.threeSceneManager.renderer.render;
    const renderer = window.gameManager.threeSceneManager.renderer;
    const three = window.gameManager.threeSceneManager.three;
    const point = new three.Vector3();
    renderer.render = function (scene, camera) {
      render.call(this, scene, camera);
      const group = scene.getObjectByName('authoritative-dice-roll');
      if (!group) return;
      const id = group.userData.commandId;
      let measure = window.__diceViewport;
      if (measure?.id !== id) {
        measure = {
          id,
          inside: true,
          frames: 0,
          result: null,
          isOnGrid:
            scene === window.gameManager.threeSceneManager.scene &&
            camera === window.gameManager.threeSceneManager.camera,
        };
        window.__diceViewport = measure;
      }
      const { width, height } = renderer.domElement.getBoundingClientRect();
      let max = 0;
      group.traverse((mesh) => {
        if (!mesh.isMesh) return;
        const vertices = mesh.geometry.attributes.position;
        for (let index = 0; index < vertices.count; index++) {
          point.fromBufferAttribute(vertices, index).applyMatrix4(mesh.matrixWorld).project(camera);
          max = Math.max(max, Math.abs(point.x), Math.abs(point.y));
        }
      });
      measure.inside &&= max <= 1 + 1e-5;
      measure.width = width;
      measure.height = height;
      measure.frames++;
      measure.result = group.children[0].quaternion.toArray();
    };
  });
}

async function preference(page, enabled) {
  await page.locator('[data-tab="settings"]').click();
  await page.getByRole('checkbox', { name: '3D dice for my rolls' }).setChecked(enabled);
}

async function roll(page) {
  return page.evaluate(async () => {
    const receipt = await window.gameManager.playerApplication.input.rollDice(20, 1);
    return {
      commandId: receipt.commandId,
      physical: receipt.receipt.roll.physical,
      dice3D: receipt.receipt.roll.dice3D,
      values: receipt.receipt.roll.values,
      total: receipt.receipt.roll.total,
      physics: receipt.receipt.roll.physics.length,
    };
  });
}

async function observed(page, commandId, physical) {
  await expect
    .poll(
      () =>
        page.evaluate(
          (id) => window.__diceFinished.find((entry) => entry.commandId === id),
          commandId
        ),
      { timeout: 45000 }
    )
    .toMatchObject({ physical, completed: true });
  return page.evaluate(
    (id) => window.__diceFinished.find((entry) => entry.commandId === id),
    commandId
  );
}

test('own preference, three campaign modes and real shared dice work across the DM and two isolated players', async ({
  browser,
}) => {
  test.setTimeout(240000);
  const contexts = await Promise.all(
    [
      { width: 1512, height: 720 },
      { width: 1024, height: 768 },
      { width: 520, height: 890 },
    ].map((viewport) => contextFor(browser, viewport))
  );
  const [dm, first, second] = await Promise.all(contexts.map((context) => context.newPage()));
  try {
    await dm.goto(url);
    await dm
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaign.name })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await dm.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    await expect(dm.getByLabel('Shared session status')).toContainText('up to date', {
      timeout: 60000,
    });
    for (const [index, player] of [first, second].entries()) {
      await player.goto(`${url}/player.html#invite=${encodeURIComponent(invitations[index])}`);
      await player.waitForFunction(
        () => window.gameManager?.playerApplication?.state?.observerTokenId,
        null,
        { timeout: 60000 }
      );
      await expect(player.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden({
        timeout: 60000,
      });
    }
    await Promise.all([watchDice(dm), watchDice(first), watchDice(second)]);
    await preference(dm, false);
    await preference(first, false);
    const digital = await roll(first);
    expect(digital).toMatchObject({ physical: false, dice3D: false, physics: 0 });
    expect(digital.total).toBe(digital.values[0]);
    await Promise.all([
      observed(dm, digital.commandId, false),
      observed(second, digital.commandId, false),
    ]);
    const physical = await roll(second);
    expect(physical).toMatchObject({ physical: true, dice3D: true, physics: 1 });
    const [dmDice, firstDice, secondDice] = await Promise.all(
      [dm, first, second].map((page) => observed(page, physical.commandId, true))
    );
    expect(firstDice.trace).toEqual(secondDice.trace);
    expect(dmDice.trace).toEqual(secondDice.trace);
    expect(
      new Set([dmDice, firstDice, secondDice].map(({ viewport }) => viewport.width)).size
    ).toBe(3);
    for (const entry of [dmDice, firstDice, secondDice]) {
      expect(entry.viewport).toMatchObject({
        id: physical.commandId,
        inside: true,
        isOnGrid: true,
      });
      expect(entry.viewport.frames).toBeGreaterThan(3);
      expect(entry.total).toBe(physical.total);
    }
    expect(dmDice.trace[0].count).toBeGreaterThan(20);
    const override = dm.getByRole('combobox', { name: 'Campaign dice', exact: true });
    await override.selectOption('on');
    await expect(override).toBeEnabled();
    await expect(first.getByLabel('Dice setting status')).toHaveText('Campaign: 3D on');
    await expect(first.getByRole('checkbox', { name: '3D dice for my rolls' })).not.toBeChecked();
    const forcedPhysical = await roll(first);
    expect(forcedPhysical.physical).toBe(true);
    await Promise.all([
      observed(dm, forcedPhysical.commandId, true),
      observed(second, forcedPhysical.commandId, true),
    ]);
    await override.selectOption('off');
    await expect(override).toBeEnabled();
    await expect(second.getByLabel('Dice setting status')).toHaveText('Campaign: 3D off');
    const forcedDigital = await roll(second);
    expect(forcedDigital).toMatchObject({ physical: false, dice3D: false, physics: 0 });
    expect(
      await first.evaluate(async () => {
        const app = window.gameManager.playerApplication;
        try {
          await app.connection.call('update', [app.state.campaign.id, { diceMode: 'on' }]);
          return 200;
        } catch (error) {
          return error.status;
        }
      })
    ).toBe(403);
    await override.selectOption('choice');
    await expect(override).toBeEnabled();
    await expect(first.getByLabel('Dice setting status')).toHaveText('');
    expect((await roll(first)).physical).toBe(false);
    await second.locator('[data-tab="settings"]').click();
    await expect(second.getByRole('checkbox', { name: '3D dice for my rolls' })).toBeChecked();
    const restoredPhysical = await roll(second);
    expect(restoredPhysical.physical).toBe(true);
    await Promise.all([
      observed(dm, restoredPhysical.commandId, true),
      observed(first, restoredPhysical.commandId, true),
    ]);
    await preference(dm, true);
    const local = await dm.evaluate(async () => {
      const { rollDiceExpression } = await import('/src/systems/dice/dice.js');
      const gm = window.gameManager;
      const original = gm.threeSceneManager.renderer.render;
      const { camera, three } = gm.threeSceneManager;
      const vertex = new three.Vector3();
      const localCamera = new three.OrthographicCamera(-1.6, 1.6, 1.1, -1.1, 0.1, 100);
      localCamera.up.set(0, 0, -1);
      localCamera.position.set(1.7, 30, 2.8);
      localCamera.lookAt(1.7, 0, 2.8);
      localCamera.updateMatrixWorld(true);
      gm.threeSceneManager.camera = localCamera;
      let localFrames = 0;
      let allInView = true;
      gm.threeSceneManager.renderer.render = function (scene, camera) {
        original.call(this, scene, camera);
        if (
          scene.getObjectByName('player-dice-roll') &&
          scene === gm.threeSceneManager.scene &&
          camera === gm.threeSceneManager.camera
        ) {
          localFrames++;
          const dice = scene.getObjectByName('player-dice-roll');
          dice.traverse((mesh) => {
            if (!mesh.isMesh) return;
            const vertices = mesh.geometry.attributes.position;
            for (let index = 0; index < vertices.count; index++) {
              vertex
                .fromBufferAttribute(vertices, index)
                .applyMatrix4(mesh.matrixWorld)
                .project(camera);
              allInView &&= Math.max(Math.abs(vertex.x), Math.abs(vertex.y)) <= 1 + 1e-5;
            }
          });
        }
      };
      try {
        const result = await rollDiceExpression({
          expression: 'd6+2',
          label: 'DM local physical check',
        });
        const commandId = [...gm.sceneAutosave.dicePresentations.keys()].at(-1);
        await gm.sceneAutosave.flush();
        return {
          commandId,
          physical: result.physical,
          total: result.total,
          localFrames,
          allInView,
        };
      } finally {
        gm.threeSceneManager.camera = camera;
        gm.threeSceneManager.renderer.render = original;
      }
    });
    expect(local.physical).toBe(true);
    expect(local.localFrames).toBeGreaterThan(3);
    expect(local.allInView).toBe(true);
    const [localFirst, localSecond] = await Promise.all([
      observed(first, local.commandId, true),
      observed(second, local.commandId, true),
    ]);
    expect(localFirst.trace).toEqual(localSecond.trace);
    for (const entry of [localFirst, localSecond])
      expect(entry.viewport).toMatchObject({ id: local.commandId, inside: true, isOnGrid: true });
    expect(localFirst.total).toBe(local.total);
    expect(
      await dm.evaluate(() => window.gameManager.sceneAutosave.sharedConflict?.message || null)
    ).toBeNull();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
