const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { createCanvas } = require('canvas');
const { test, expect } = require('@playwright/test');
// Keep the CSS viewport while reducing software rendering work on hosted runners.
const wetTest = test.extend({ deviceScaleFactor: process.env.CI ? 0.5 : 1 });
const { encryptProtectedAsset } = require('../../tools/cloud/protected-assets.js');
const { syntheticGlb } = require('../helpers/protectedModel.js');
const { PURE_POLY_ASSETS } = require('../../src/config/assets/PurePolyAssets.js');

const root = path.resolve(__dirname, '..', '..');
let child;
let dataDirectory;
let hostURL;
let hostKey;
let stopping;

function setBrowserTestTimeout(timeout) {
  test.setTimeout(Math.max(timeout, test.info().timeout));
}

function stopHost() {
  if (stopping) return stopping;
  stopping = (async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timeout);
  })();
  return stopping;
}

async function submitBiomeReview(page, submit, { cancel = false, skipWarning = false } = {}) {
  await submit.click();
  const warning = page.getByRole('dialog', { name: 'Replace this map?' });
  await expect(warning).toContainText(/replace.*terrain.*scenery/i);
  if (skipWarning) await warning.getByLabel("Don't show me this again").check();
  await warning.getByRole('button', { name: cancel ? 'Cancel' : 'Replace map' }).click();
}

async function plannerGridMetrics(grid) {
  const box = await grid.boundingBox();
  if (!box) throw new Error('The interior planning grid is not visible');
  const [, , cols, rows] = (await grid.getAttribute('viewBox')).split(' ').map(Number);
  return { box, cellX: box.width / cols, cellZ: box.height / rows };
}

test.beforeAll(async () => {
  dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-browser-smoke-'));
  child = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', dataDirectory],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE: undefined },
    }
  );
  let errors = '';
  child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4000)));
  hostURL = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Local host timed out: ${errors}`)), 15000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Local host exited ${code}: ${errors}`));
    });
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const line = output.split('\n').find((entry) => entry.startsWith('TavernTable host ready '));
      if (!line) return;
      clearTimeout(timer);
      resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
    });
  });
  hostKey = (await fs.readFile(path.join(dataDirectory, 'host-access-key'), 'utf8')).trim();
});

test.afterAll(async () => {
  await stopHost();
  if (dataDirectory) await fs.rm(dataDirectory, { recursive: true, force: true });
});

test('Enlarge and Reduce resize the actual creature model and restore it after reload and ending', async ({
  page,
}) => {
  const campaignName = 'Playwright creature sizing';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const sharedStatus = page.getByLabel('Shared session status');
  await expect(sharedStatus).toContainText('up to date');
  const characters = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const casterId = await library.create('Size caster');
    await library.edit(casterId, { classId: 'wizard', level: 10 });
    const spellId = await library.add(casterId, 'spell:enlarge-reduce');
    await library.prepare(casterId, spellId, true);
    const recipientId = await library.create('Size recipient');
    await library.flush();
    return { casterId, recipientId, actionId: `spell:${spellId}` };
  });
  await expect(sharedStatus).toContainText('up to date');
  const casterId = await page.evaluate(async (id) => {
    const gm = window.gameManager;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { token: caster } = await placeSavedCharacter(gm, id, 2, 2, {
      appearance: 'mannequin',
    });
    await gm.sceneAutosave.flush();
    return caster.id;
  }, characters.casterId);
  await expect(sharedStatus).toContainText('up to date');
  const fixture = await page.evaluate(
    async ({ id, casterId, actionId }) => {
      const gm = window.gameManager;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token: recipient } = await placeSavedCharacter(gm, id, 3, 2, {
        appearance: 'mannequin',
      });
      await gm.sceneAutosave.flush();
      const bounds = new gm.threeSceneManager.three.Box3().setFromObject(recipient.__threeMesh);
      return {
        casterId,
        recipientId: recipient.id,
        actionId,
        baseScale: recipient.__threeMesh.scale.toArray(),
        baseHeight: bounds.max.y - bounds.min.y,
      };
    },
    { id: characters.recipientId, casterId, actionId: characters.actionId }
  );
  await expect(sharedStatus).toContainText('up to date');
  const modelScale = () =>
    page.evaluate(
      (id) =>
        window.gameManager.placedTokens
          .find((token) => token.id === id)
          ?.__threeMesh?.scale.toArray(),
      fixture.recipientId
    );
  const failedMutations = [];
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === '/api/campaigns' && response.status() >= 400)
      failedMutations.push(response.status());
  });
  for (const [variant, multiplier] of [
    ['enlarge', 2],
    ['reduce', 0.5],
  ]) {
    await page.evaluate(async ({ casterId, actionId }) => {
      const { performPlayAction } = await import('/src/ui/characters/playActions.js');
      const gm = window.gameManager;
      const caster = gm.placedTokens.find((token) => token.id === casterId);
      window.sizeCastPromise = performPlayAction(
        {
          token: caster,
          characterId: caster.characterSheetId,
          gameManager: gm,
          services: gm.characterServices,
          rollStatus: document.createElement('p'),
          disposed: false,
          _run: (callback) => callback(),
          _failure: (error) => {
            throw error;
          },
        },
        actionId,
        { slotLevel: 2 }
      );
    }, fixture);
    const targeting = page.getByRole('dialog', { name: 'Choose targets' });
    await targeting.locator(`[data-target-variant="${variant}"]`).click();
    await targeting.locator(`[data-target-token="${fixture.recipientId}"]`).click();
    await targeting.locator('[data-target-action="confirm"]').click();
    expect(await page.evaluate(() => window.sizeCastPromise)).toBeTruthy();
    const expectedScale = fixture.baseScale.map((value) => value * multiplier);
    await expect.poll(modelScale).toEqual(expectedScale);
    const height = await page.evaluate((id) => {
      const gm = window.gameManager;
      const model = gm.placedTokens.find((token) => token.id === id).__threeMesh;
      const bounds = new gm.threeSceneManager.three.Box3().setFromObject(model);
      return bounds.max.y - bounds.min.y;
    }, fixture.recipientId);
    expect(height / fixture.baseHeight).toBeCloseTo(multiplier, 1);
    if (variant === 'enlarge') {
      await page.evaluate(() => window.gameManager.sceneAutosave.flush());
      await page.reload();
      await page
        .getByRole('dialog', { name: 'Choose your campaign' })
        .locator('article', { hasText: campaignName })
        .getByRole('button', { name: 'Open' })
        .click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      await expect.poll(modelScale).toEqual(expectedScale);
    }
    await expect(sharedStatus).toContainText('up to date');
    await page.evaluate(async (id) => {
      const { setTokenMovementSettings } = await import('/src/entities/creatures/TokenMovement.js');
      const gm = window.gameManager;
      const token = gm.placedTokens.find((token) => token.id === id);
      setTokenMovementSettings(token, { mode: 'run' });
      gm.sceneAutosave.changed('test running pace');
      await gm.sceneAutosave.flush();
    }, fixture.recipientId);
    await expect(sharedStatus).toContainText('up to date');
    await page.waitForFunction((id) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find((token) => token.id === id);
      return (
        gm.token3DAdapter._tokenAnimationData.get(token).actions.idle.getEffectiveWeight() > 0.999
      );
    }, fixture.recipientId);
    await page.evaluate((id) => {
      const gm = window.gameManager,
        adapter = gm.token3DAdapter,
        three = gm.threeSceneManager.three;
      const token = gm.placedTokens.find((token) => token.id === id);
      const data = adapter._tokenAnimationData.get(token),
        hips = adapter._rootBones.get(token)[0].bone;
      const localForward = new three.Vector3(0, 0, 1)
        .transformDirection(token.__threeMesh.matrixWorld)
        .applyQuaternion(hips.getWorldQuaternion(new three.Quaternion()).invert());
      const trace = {
        frames: 0,
        headings: [],
        gaitResets: [],
        minimumPoseWeight: 1,
        previous: null,
      };
      trace.frame = () => {
        trace.frames++;
        token.__threeMesh.updateMatrixWorld(true);
        const state = adapter._movementStates.get(token),
          goal = state?.pathGoal?.world;
        const action = data.actions.run,
          previous = trace.previous;
        if (
          previous &&
          goal &&
          Math.hypot(token.world.x - previous.x, token.world.z - previous.z) > 1e-6
        ) {
          const direction = new three.Vector3(goal.x - token.world.x, 0, goal.z - token.world.z);
          if (direction.length() > 1e-4) {
            const rendered = localForward
              .clone()
              .applyQuaternion(hips.getWorldQuaternion(new three.Quaternion()));
            rendered.y = 0;
            const alignment = rendered.normalize().dot(direction.normalize());
            if (alignment < 0.9 && trace.headings.length < 3) trace.headings.push(alignment);
          }
        }
        if (previous && previous.animation === 'run' && data.current === 'run') {
          const duration = action.getClip().duration;
          const elapsed =
            action.time - previous.clipTime + (action.time < previous.clipTime ? duration : 0);
          const expected = (data.mixer.time - previous.mixerTime) * previous.rate;
          if (Math.abs(elapsed - expected) > 1e-4 && trace.gaitResets.length < 3)
            trace.gaitResets.push({ elapsed, expected });
        }
        if (['idle', 'run'].includes(data.current))
          trace.minimumPoseWeight = Math.min(
            trace.minimumPoseWeight,
            action.getEffectiveWeight() + data.actions.idle.getEffectiveWeight()
          );
        trace.previous = {
          x: token.world.x,
          z: token.world.z,
          animation: data.current,
          clipTime: action.time,
          mixerTime: data.mixer.time,
          rate: action.getEffectiveTimeScale(),
        };
      };
      window.sizeMovementTrace = trace;
      gm.threeSceneManager.addAnimationCallback(trace.frame);
    }, fixture.recipientId);
    for (const [gridX, gridY] of [
      [7, 4],
      [3, 4],
      [3, 2],
    ]) {
      const redirect = gridX === 7 && gridY === 4;
      expect(
        await page.evaluate(
          ({ id, gridX, gridY }) => {
            const gm = window.gameManager;
            const token = gm.placedTokens.find((token) => token.id === id);
            return !!gm.token3DAdapter.requestMoveToGrid(token, gridX, gridY);
          },
          { id: fixture.recipientId, gridX: gridX + (redirect ? 1 : 0), gridY }
        )
      ).toBe(true);
      await page.waitForFunction((id) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find((token) => token.id === id);
        return gm.token3DAdapter._tokenAnimationData.get(token)?.current === 'run';
      }, fixture.recipientId);
      const cadence = await page.evaluate((id) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find((token) => token.id === id);
        return gm.token3DAdapter._tokenAnimationData.get(token).actions.run.getEffectiveTimeScale();
      }, fixture.recipientId);
      expect(cadence).toBeCloseTo(1 / multiplier, 6);
      if (redirect) {
        await page.waitForFunction((id) => {
          const token = window.gameManager.placedTokens.find((token) => token.id === id);
          return token.world.x > 3.7;
        }, fixture.recipientId);
        expect(
          await page.evaluate(
            ({ id, gridX, gridY }) => {
              const gm = window.gameManager;
              const token = gm.placedTokens.find((token) => token.id === id);
              return gm.token3DAdapter.requestMoveToGrid(token, gridX, gridY)?.queued === true;
            },
            { id: fixture.recipientId, gridX, gridY }
          )
        ).toBe(true);
      }
      await page.waitForFunction((id) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find((token) => token.id === id);
        return (
          !gm.token3DAdapter.isMovementInProgress(token) &&
          !gm.sceneAutosave.liveTask &&
          gm.sceneAutosave.livePresentations.length === 0
        );
      }, fixture.recipientId);
    }
    await page.waitForFunction((id) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find((token) => token.id === id);
      return (
        gm.token3DAdapter._tokenAnimationData.get(token).actions.idle.getEffectiveWeight() > 0.999
      );
    }, fixture.recipientId);
    const trace = await page.evaluate(() => {
      const trace = window.sizeMovementTrace;
      window.gameManager.threeSceneManager.removeAnimationCallback(trace.frame);
      delete window.sizeMovementTrace;
      return {
        frames: trace.frames,
        headings: trace.headings,
        gaitResets: trace.gaitResets,
        minimumPoseWeight: trace.minimumPoseWeight,
      };
    });
    expect(trace.frames).toBeGreaterThan(30);
    expect(trace.headings).toEqual([]);
    expect(trace.gaitResets).toEqual([]);
    expect(trace.minimumPoseWeight).toBeGreaterThan(0.995);
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    expect(failedMutations).toEqual([]);
    await page.evaluate(async (id) => {
      const combat = window.gameManager.characterServices.combat;
      const effect = combat.effects.find(
        (entry) => entry.sizeChange && entry.targetTokenIds.includes(id)
      );
      await combat.endEffect(effect.id);
    }, fixture.recipientId);
    await expect.poll(modelScale).toEqual(fixture.baseScale);
  }
});

test('the interior planner fits the window and can zoom and pan a large floor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(hostURL);
  await page.evaluate(async () => {
    const { openInteriorLayoutPlanner } =
      await import('/src/ui/campaigns/InteriorLayoutPlanner.js');
    window.plannerResult = openInteriorLayoutPlanner({
      gridSize: { cols: 100, rows: 60 },
      floors: [{ id: 'floor-1', elevationFeet: 0 }],
      defaultBiome: 'dungeon',
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = dialog.getByLabel('Interior planning grid');
  for (const viewportSize of [
    { width: 1280, height: 720 },
    { width: 1024, height: 600 },
    { width: 800, height: 600 },
    { width: 720, height: 600 },
  ]) {
    await page.setViewportSize(viewportSize);
    const metrics = await grid.evaluate((svg) => {
      const viewport = svg.closest('.location-overview-viewport');
      const panel = svg.closest('.location-overview-dialog');
      const sidebar = panel.querySelector('aside');
      const gridBox = svg.getBoundingClientRect();
      const viewportBox = viewport.getBoundingClientRect();
      return {
        inside:
          gridBox.left >= viewportBox.left - 1 &&
          gridBox.right <= viewportBox.right + 1 &&
          gridBox.top >= viewportBox.top - 1 &&
          gridBox.bottom <= viewportBox.bottom + 1,
        gridFits: viewport.scrollHeight <= viewport.clientHeight + 1,
        panelFits: panel.scrollHeight <= panel.clientHeight + 1,
        sidebarFits: sidebar.scrollHeight <= sidebar.clientHeight + 1,
      };
    });
    expect(metrics).toEqual({ inside: true, gridFits: true, panelFits: true, sidebarFits: true });
  }
  await dialog.getByRole('button', { name: 'Edit interior biomes' }).click();
  const editorBounds = await dialog
    .getByRole('group', { name: 'Interior biome editor' })
    .boundingBox();
  const dialogBounds = await dialog.boundingBox();
  expect(editorBounds.x).toBeGreaterThanOrEqual(dialogBounds.x);
  expect(editorBounds.y + editorBounds.height).toBeLessThanOrEqual(
    dialogBounds.y + dialogBounds.height
  );
  await dialog.getByRole('button', { name: 'Cancel interior biomes' }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  const view = async () => (await grid.getAttribute('viewBox')).split(' ').map(Number);
  await dialog.getByRole('button', { name: 'Zoom in on interior plan' }).click();
  const before = await view();
  expect(before[2]).toBeLessThan(100);
  const box = await grid.boundingBox();
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const panned = await view();
  expect(panned[0]).toBeLessThan(before[0]);
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.mouse.up();
  const room = grid.locator('[data-area-id="area-1"] rect').first();
  await expect(room).toHaveAttribute('x', String(Math.round(panned[0] + panned[2] * 0.25)));
  await expect(room).toHaveAttribute('y', String(Math.round(panned[1] + panned[3] * 0.25)));
  await expect(room).toHaveAttribute(
    'width',
    String(Math.round(panned[0] + panned[2] * 0.4) - Math.round(panned[0] + panned[2] * 0.25))
  );
  await dialog.getByRole('button', { name: 'Fit interior plan' }).click();
  expect(await view()).toEqual([0, 0, 100, 60]);
});

test('portal destination controls fit within a compact planner window', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await page.goto(hostURL);
  await page.evaluate(async () => {
    const { openInteriorLayoutPlanner } =
      await import('/src/ui/campaigns/InteriorLayoutPlanner.js');
    window.plannerResult = openInteriorLayoutPlanner({
      gridSize: { cols: 10, rows: 10 },
      initialPlan: {
        version: 1,
        floors: [{ id: 'floor', elevationFeet: 0 }],
        areas: [{ id: 'room', floorId: 'floor', xFeet: 5, zFeet: 5, widthFeet: 20, depthFeet: 20 }],
        connections: [],
      },
    });
  });
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  await planner.getByRole('button', { name: 'Connect portal' }).click();
  await planner.locator('[data-area-id="room"] rect').first().click();
  const editor = planner.getByRole('group', { name: 'Portal editor' });
  await editor.getByLabel('One-way portal').check();
  await editor.getByLabel('Portal destination', { exact: true }).selectOption('outside');
  await expect(editor.getByLabel('Portal travel direction')).toBeVisible();
  const bounds = await editor.boundingBox();
  const dialog = await planner.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(dialog.x);
  expect(bounds.y).toBeGreaterThanOrEqual(dialog.y);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(dialog.x + dialog.width);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(dialog.y + dialog.height);
  await expect(editor.getByRole('button', { name: 'Apply portal destination' })).toBeVisible();
});

test('the planner ghosts the immediately lower floor when floors are skipped', async ({ page }) => {
  await page.goto(hostURL);
  await page.evaluate(async () => {
    const { openInteriorLayoutPlanner } =
      await import('/src/ui/campaigns/InteriorLayoutPlanner.js');
    window.plannerResult = openInteriorLayoutPlanner({
      gridSize: { cols: 10, rows: 10 },
      initialPlan: {
        version: 1,
        floors: [0, 10, 20].map((elevationFeet, index) => ({
          id: `floor-${index + 1}`,
          elevationFeet,
        })),
        areas: [0, 1, 2].map((index) => ({
          id: `area-${index + 1}`,
          floorId: `floor-${index + 1}`,
          xFeet: index * 10,
          zFeet: 0,
          widthFeet: 5,
          depthFeet: 5,
        })),
        connections: [],
      },
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Interior layout planner' });
  const floor = dialog.getByLabel('Interior floor', { exact: true });
  const grid = dialog.getByLabel('Interior planning grid');
  await floor.selectOption('floor-3');
  await expect(grid.locator('[data-ghost-area="area-2"]')).toHaveCount(1);
  await expect(grid.locator('[data-ghost-area="area-1"]')).toHaveCount(0);
  await floor.selectOption('floor-1');
  await expect(grid.locator('[data-ghost-area]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add interior floor' }).click();
  await expect(grid.locator('[data-ghost-area="area-3"]')).toHaveCount(1);
});

test('interior planner draws and connects rooms on the measured grid', async ({ page }) => {
  await page.goto(hostURL);
  await page.evaluate(async () => {
    const { openInteriorLayoutPlanner } =
      await import('/src/ui/campaigns/InteriorLayoutPlanner.js');
    window.plannerResult = openInteriorLayoutPlanner({
      gridSize: { cols: 10, rows: 10 },
      floors: [
        { id: 'floor-1', elevationFeet: 0 },
        { id: 'floor-2', elevationFeet: 10 },
      ],
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = dialog.getByLabel('Interior planning grid');
  const box = await grid.boundingBox();
  const drag = async (x1, y1, x2, y2) => {
    await page.mouse.move(box.x + x1, box.y + y1);
    await page.mouse.down();
    await page.mouse.move(box.x + x2, box.y + y2);
    await page.mouse.up();
  };
  await drag(32, 32, 96, 128);
  await drag(160, 32, 224, 128);
  await expect(grid.locator('[data-area-id]')).toHaveCount(2);
  await page.mouse.click(box.x + 95, box.y + 48, { button: 'right' });
  await page.mouse.click(box.x + 161, box.y + 48, { button: 'right' });
  await expect(grid.locator('[data-connection-id="connection-1"]')).toHaveCount(1);
  const floor = dialog.getByLabel('Interior floor', { exact: true });
  await floor.selectOption('floor-2');
  await expect(grid.locator('[data-ghost-area]')).toHaveCount(2);
  await drag(32, 32, 96, 96);
  await floor.selectOption('floor-1');
  await expect(grid.locator('[data-ghost-area="area-3"]')).toHaveCount(0);
  await floor.selectOption('floor-2');
  await dialog.getByLabel('Vertical connection type').selectOption('ladder');
  await dialog.getByRole('button', { name: 'Connect floors' }).click();
  const activeBox = await grid.boundingBox();
  expect(activeBox.x).toBeCloseTo(box.x, 0);
  expect(activeBox.y).toBeCloseTo(box.y, 0);
  expect(activeBox.width).toBeCloseTo(box.width, 0);
  expect(activeBox.height).toBeCloseTo(box.height, 0);
  await page.mouse.click(box.x + 48, box.y + 48);
  await expect(grid.locator('[data-connection-id="connection-2"]')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Use interior plan' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Use interior plan' }).click();
  const plan = await page.evaluate(() => window.plannerResult);
  expect(plan.areas).toHaveLength(3);
  expect(plan.connections.map(({ kind }) => kind)).toEqual(['passage', 'ladder']);
});

test('the planner draws a circular room and connects its curved wall', async ({ page }) => {
  await page.goto(hostURL);
  await page.evaluate(async () => {
    const { openInteriorLayoutPlanner } =
      await import('/src/ui/campaigns/InteriorLayoutPlanner.js');
    window.plannerResult = openInteriorLayoutPlanner({
      gridSize: { cols: 10, rows: 10 },
      floors: [{ id: 'floor-1', elevationFeet: 0 }],
    });
  });
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  await planner.getByLabel('New area shape').selectOption('circle');
  await page.mouse.move(box.x + cellX, box.y + cellZ);
  await page.mouse.down();
  await page.mouse.move(box.x + cellX * 6, box.y + cellZ * 7);
  await page.mouse.up();
  await expect(grid.locator('[data-area-id="area-1"] circle[data-part-index]')).toHaveCount(1);
  expect(
    await grid.locator('[data-area-id="area-1"] .interior-plan-shape-outline').getAttribute('d')
  ).not.toBe('');
  await page.mouse.click(box.x + cellX * 5.27, box.y + cellZ * 5.27, { button: 'right' });
  await planner.getByRole('button', { name: 'Connect selected wall outside' }).click();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  const plan = await page.evaluate(() => window.plannerResult);
  expect(plan.areas[0]).toMatchObject({
    widthFeet: 25,
    depthFeet: 25,
    shape: { parts: [{ kind: 'circle' }] },
  });
  expect(plan.connections[0].ends[0]).toMatchObject({ side: 'east', offsetFeet: 20, wallFeet: 20 });
});

test('a DM can manually plan and generate a connected Dungeon through the app', async ({
  page,
}) => {
  const campaignName = 'Playwright manual interior';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('dungeon');
  await review.getByLabel('Room layout').selectOption('manual');
  await expect(review.getByLabel('Rooms on floor 1')).toHaveCount(0);
  await review.getByRole('button', { name: 'Plan Dungeon' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  await page.mouse.move(box.x + cellX, box.y + cellZ);
  await page.mouse.down();
  await page.mouse.move(box.x + cellX * 2, box.y + cellZ * 2);
  await page.mouse.up();
  await expect(planner.getByRole('button', { name: 'Use interior plan' })).toBeDisabled();
  await page.mouse.click(box.x + cellX + 1, box.y + cellZ * 1.5, { button: 'right' });
  await planner.getByRole('button', { name: 'Connect selected wall outside' }).click();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  const warning = page.getByRole('dialog', { name: 'Replace this map?' });
  await warning.getByRole('button', { name: 'Replace map' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
  const scene = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(scene.interiorLayouts[0].plan.areas[0]).toMatchObject({
    xFeet: 5,
    zFeet: 5,
    widthFeet: 5,
    depthFeet: 5,
  });
  expect(scene.maps[0].grid).toMatchObject({ cols: 1, rows: 1, plannedInterior: true });
});

test('joined room boxes generate one walkable room and survive campaign reopening', async ({
  page,
}) => {
  const campaignName = 'Playwright joined interior';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('dungeon');
  await review.getByLabel('Room layout').selectOption('manual');
  await review.getByRole('button', { name: 'Plan Dungeon' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  const drag = async (x1, z1, x2, z2) => {
    await page.mouse.move(box.x + x1 * cellX, box.y + z1 * cellZ);
    await page.mouse.down();
    await page.mouse.move(box.x + x2 * cellX, box.y + z2 * cellZ);
    await page.mouse.up();
  };
  await drag(1, 1, 5, 3);
  await drag(3, 6, 1, 3);
  await expect(planner.getByRole('status')).toContainText('Joined');
  await expect(grid.locator('[data-area-id]')).toHaveCount(1);
  await page.mouse.click(box.x + cellX + 1, box.y + cellZ * 1.5, { button: 'right' });
  await planner.getByRole('button', { name: 'Connect selected wall outside' }).click();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
  const generated = await page.evaluate(() => {
    const gm = window.gameManager;
    const geometry = gm.terrainEngine.geometry;
    const scene = gm.threeSceneManager.scene;
    const three = gm.threeSceneManager.three;
    scene.updateMatrixWorld(true);
    const rendered = (name, x, z) => {
      const mesh = scene.getObjectByName(name);
      if (!mesh) throw new Error(`Missing ${name} in the planned room`);
      return (
        new three.Raycaster(
          new three.Vector3(x, 20, z),
          new three.Vector3(0, -1, 0)
        ).intersectObject(mesh, false).length > 0
      );
    };
    const body = (x, z) => ({
      min: { x: x - 0.4, y: 0.1, z: z - 0.4 },
      max: { x: x + 0.4, y: 5, z: z + 0.4 },
    });
    return {
      plan: gm.campaignWorld.save().interiorLayouts[0].plan,
      seamOpen: geometry.isSpaceClear(body(5, 10)),
      missingCornerBlocked: !geometry.isSpaceClear(body(17.5, 17.5)),
      insideGrid: rendered('GridBaseFill', 1.5, 3.5),
      outsideGrid: rendered('GridBaseFill', 3.5, 3.5),
      insideTerrain: rendered('TerrainMesh', 1.5, 3.5),
      outsideTerrain: rendered('TerrainMesh', 3.5, 3.5),
    };
  });
  expect(generated.plan.areas).toHaveLength(1);
  expect(generated.plan.areas[0].shape.parts).toHaveLength(2);
  expect(generated.seamOpen).toBe(true);
  expect(generated.missingCornerBlocked).toBe(true);
  expect(generated.insideGrid).toBe(true);
  expect(generated.outsideGrid).toBe(false);
  expect(generated.insideTerrain).toBe(true);
  expect(generated.outsideTerrain).toBe(false);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  expect(
    await page.evaluate(() => window.gameManager.campaignWorld.save().interiorLayouts[0].plan)
  ).toEqual(generated.plan);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await expect(overview.locator('[data-overview-map="map-main"] clipPath rect')).toHaveCount(2);
  await expect(
    overview.locator('[data-overview-map="map-main"] > rect.overview-map-rock')
  ).toHaveCount(0);
  await expect(overview.locator('[data-overview-shape-outline="map-main"]')).toHaveCount(1);
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const editor = page.getByRole('dialog', { name: 'Interior layout planner' });
  const editorGrid = editor.getByLabel('Interior planning grid');
  const metrics = await plannerGridMetrics(editorGrid);
  await editorGrid.locator('[data-area-id="area-1"] [data-part-index="1"]').first().click();
  const handle = await editorGrid
    .locator('[aria-label="Resize room piece"][data-part-index="1"]')
    .boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + metrics.cellX, handle.y + handle.height / 2);
  await page.mouse.up();
  await editor.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  const edited = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].plan
  );
  expect(edited.areas[0].shape.parts[1].widthFeet).toBe(15);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  expect(
    await page.evaluate(() => window.gameManager.campaignWorld.save().interiorLayouts[0].plan)
  ).toEqual(edited);
});

test('shaped caverns generate natural relief without blocking passages or floor connectors', async ({
  page,
  browser,
}, testInfo) => {
  setBrowserTestTimeout(120000);
  const shaderErrors = [];
  const observeShaderErrors = (viewer) =>
    viewer.on('console', (message) => {
      if (message.type() === 'error' && /shader|WebGLProgram/i.test(message.text()))
        shaderErrors.push(message.text());
    });
  observeShaderErrors(page);
  const campaignName = 'Playwright shaped cavern relief';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        {
          id: 'joined',
          floorId: 'lower',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 60,
          depthFeet: 45,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 40, depthFeet: 20 },
              { kind: 'rectangle', xFeet: 40, zFeet: 0, widthFeet: 20, depthFeet: 45 },
            ],
          },
        },
        { id: 'other', floorId: 'lower', xFeet: 0, zFeet: 30, widthFeet: 35, depthFeet: 15 },
        {
          id: 'round',
          floorId: 'upper',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 60,
          depthFeet: 60,
          shape: {
            parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 }],
          },
        },
      ],
      connections: [
        {
          id: 'passage',
          kind: 'passage',
          ends: [
            { areaId: 'joined', side: 'west', offsetFeet: 30, wallFeet: 40 },
            { areaId: 'other', side: 'east', offsetFeet: 0 },
          ],
        },
        {
          id: 'shaft',
          kind: 'rope',
          ends: ['joined', 'round'].map((areaId) => ({ areaId, xFeet: 35, zFeet: 10 })),
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, {
      biomeKey: 'cavern',
      seed: 42,
      densityMultiplier: 1,
    });
    await gm.sceneAutosave.flush();
    const scene = gm.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return {
      plan,
      rooms: layout.areas.map(({ areaId, mapId }) => ({
        areaId,
        mapId,
        terrain: scene.maps.find(({ id }) => id === mapId).terrain,
      })),
    };
  });
  for (const id of ['joined', 'round']) {
    const terrain = fixture.rooms.find(({ areaId }) => areaId === id).terrain;
    const area = fixture.plan.areas.find((entry) => entry.id === id);
    const inside = (x, z) =>
      area.shape.parts.some((part) =>
        part.kind === 'circle'
          ? Math.hypot(x - part.xFeet - part.widthFeet / 2, z - part.zFeet - part.depthFeet / 2) <=
            part.widthFeet / 2
          : x >= part.xFeet &&
            x <= part.xFeet + part.widthFeet &&
            z >= part.zFeet &&
            z <= part.zFeet + part.depthFeet
      );
    const heights = terrain.heights.flatMap((row, z) =>
      row.filter((_, x) => inside((x + 0.5) * 5, (z + 0.5) * 5))
    );
    expect(terrain.cavern.version).toBe(13);
    expect(new Set(heights.filter((height) => height <= -5)).size).toBeGreaterThan(1);
    expect(heights.every((height) => height <= -5)).toBe(true);
  }
  const expectGridOnFloor = async (areaId) => {
    const area = fixture.plan.areas.find(({ id }) => id === areaId);
    const result = await page.evaluate(async (room) => {
      const gm = window.gameManager;
      const { interiorAreaContains } = await import('/src/campaigns/InteriorAreaShape.js');
      const lines = gm.threeSceneManager.scene
        .getObjectByName('GridLineFrame')
        .geometry.getAttribute('position');
      const tile = gm.spatial.tileWorldSize;
      const feetPerLevel = (gm.spatial.elevationUnit * 5) / tile;
      const offset = Math.max(tile, Math.abs(gm.spatial.elevationUnit)) * 0.004;
      let checked = 0;
      const floating = [];
      for (let index = 0; index < lines.count; index += 2) {
        const x1 = lines.getX(index),
          x2 = lines.getX(index + 1);
        const z1 = lines.getZ(index),
          z2 = lines.getZ(index + 1);
        const lineY = lines.getY(index);
        const horizontal = Math.abs(x2 - x1) > Math.abs(z2 - z1);
        const x = (x1 + x2) / 2,
          z = (z1 + z2) / 2;
        const samples = horizontal
          ? [
              { x, z: z - 0.005 * tile },
              { x, z: z + 0.005 * tile },
            ]
          : [
              { x: x - 0.005 * tile, z },
              { x: x + 0.005 * tile, z },
            ];
        const supportHeights = [];
        for (const point of samples) {
          const gx = Math.floor(point.x / tile),
            gz = Math.floor(point.z / tile);
          if (gx < 0 || gz < 0 || gx >= gm.cols || gz >= gm.rows) continue;
          if (!interiorAreaContains(room, (point.x * 5) / tile, (point.z * 5) / tile)) continue;
          const level = gm.terrainEngine.getHeightAt(gx, gz);
          if (level > -5) continue;
          const support = gm.terrainEngine.geometry.findSupport(
            (point.x * 5) / tile,
            (point.z * 5) / tile,
            { belowFeet: level * feetPerLevel + 1e-6, clearanceFeet: 5 }
          );
          if (support) supportHeights.push((support.heightFeet * tile) / 5 + offset);
        }
        if (!supportHeights.length) continue;
        checked++;
        if (!supportHeights.some((height) => Math.abs(height - lineY) < 1e-4))
          floating.push({ x, z, lineY, supportHeights });
      }
      return { checked, floating: floating.slice(0, 3) };
    }, area);
    expect(result.checked).toBeGreaterThan(20);
    expect(result.floating).toEqual([]);
  };
  await page.waitForFunction(
    () =>
      window.gameManager?.threeSceneManager?._boundaryWallCutaway &&
      !window.gameManager?.terrainRebuilder?._timer
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  await expectGridOnFloor('joined');
  await page.screenshot({ path: testInfo.outputPath('joined-relief.png') });
  const upper = fixture.rooms.find(({ areaId }) => areaId === 'round');
  await page.locator('.campaign-map-controls summary').click();
  await page.getByLabel('Viewed area').selectOption(upper.mapId);
  await page.waitForFunction((id) => window.gameManager.campaignMapId === id, upper.mapId);
  await page.waitForFunction(
    () =>
      window.gameManager?.rows === 12 &&
      window.gameManager?.threeSceneManager?._boundaryWallCutaway &&
      !window.gameManager?.terrainRebuilder?._timer
  );
  await page.locator('.campaign-map-controls summary').click();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  await expectGridOnFloor('round');
  await page.screenshot({ path: testInfo.outputPath('round-relief.png') });
  const errorCount = await page.evaluate(async () => {
    const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
    return errorHandler.errorLog.length;
  });
  await page.locator('.campaign-map-controls summary').click();
  await page.getByLabel('Viewed area').selectOption('map-main');
  await page.waitForFunction(
    () =>
      window.gameManager.campaignMapId === 'map-main' &&
      !window.gameManager.campaignMapTransition &&
      !window.gameManager.campaignViewBusy
  );
  await page.getByLabel('Viewed area').selectOption(upper.mapId);
  await page.waitForFunction(
    (id) =>
      window.gameManager.campaignMapId === id &&
      !window.gameManager.campaignMapTransition &&
      !window.gameManager.campaignViewBusy &&
      !window.gameManager.terrainRebuilder?._timer,
    upper.mapId
  );
  expect(
    await page.evaluate(async (start) => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      return errorHandler.errorLog
        .slice(start)
        .map(({ message, context }) => ({ message, context }));
    }, errorCount)
  ).toEqual([]);
  await page.locator('.campaign-map-controls summary').click();
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    (id) => window.gameManager?.campaignMapId === id && window.gameManager?.sceneAutosave?.ready,
    upper.mapId
  );
  expect(
    await page.evaluate(() => window.gameManager.campaignWorld.save().interiorLayouts[0].plan)
  ).toEqual(fixture.plan);
  expect(
    await page.evaluate(
      () =>
        window.gameManager.campaignWorld.getMap(window.gameManager.campaignMapId).terrain.heights
    )
  ).toEqual(upper.terrain.heights);
  const legacy = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const { createInteriorAreaTerrain, planInteriorAreaScenery, shapedInteriorRoutes } =
      await import('/src/campaigns/InteriorAreaTerrain.js');
    const { prepareBiomePlacements } = await import('/src/scene/terrain/PrepareBiomePlacements.js');
    const { encodeScene } = await import('/src/campaigns/CampaignScene.js');
    const scene = gm.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    for (const mapping of layout.areas) {
      const { areaId, mapId } = mapping;
      const area = layout.plan.areas.find(({ id }) => id === areaId);
      if (!area.shape) continue;
      const map = scene.maps.find(({ id }) => id === mapId);
      Object.assign(
        map.terrain,
        createInteriorAreaTerrain(layout.plan, areaId, {
          biomeKey: map.terrain.biome,
          seed: map.terrain.seed,
          recipeVersion: 10,
          feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
          connectorFixtureVersion: layout.connectorFixtureVersion,
        })
      );
      const terrain = {
        heights: map.terrain.heights,
        geometry: map.terrain.geometry,
        cavern: map.terrain.cavern,
      };
      const options = {
        biomeKey: map.terrain.biome,
        seed: map.terrain.seed,
        ...layout.scenery,
        plan: layout.plan,
        areaId,
      };
      const placements = planInteriorAreaScenery(terrain, options);
      const cavernRouteCells = shapedInteriorRoutes(layout.plan, area, terrain).map(({ min }) => ({
        x: Math.round(min.x / 5),
        z: Math.round(min.z / 5),
      }));
      const scenery = await prepareBiomePlacements(
        gm,
        { ...terrain, ...options, placements, cavernRouteCells },
        { elevationUnit: map.terrain.worldElevationUnit, captureVisibility: true }
      );
      map.terrain.placeables = scenery.placements;
      map.terrain.sightBounds = scenery.sightBounds;
      if (scenery.coverBounds.length) map.terrain.coverBounds = scenery.coverBounds;
      else delete map.terrain.coverBounds;
      if (scenery.visibilityModels.length)
        map.terrain.sceneryVisibility = {
          version: 2,
          models: scenery.visibilityModels,
          sightOwners: scenery.visibilityOwners,
        };
      else delete map.terrain.sceneryVisibility;
      mapping.scenery = {
        placeables: scenery.placements,
        sightBounds: scenery.sightBounds,
        coverBounds: scenery.coverBounds,
      };
    }
    const library = gm.characterServices.library;
    const value = encodeScene(scene, { ruleset: library.ruleset, library });
    await library.saveScene(() => ({ scene, value }));
    return scene;
  });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    (id) =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignMapId === id &&
      !window.gameManager?.terrainRebuilder?._timer,
    upper.mapId
  );
  await expectGridOnFloor('round');
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  const update = overview.getByRole('button', { name: 'Update cavern relief' });
  await expect(update).toBeVisible();
  const revision = await page.evaluate(
    () => window.gameManager.characterServices.library.sceneRevision
  );
  page.once('dialog', (dialog) => dialog.dismiss());
  await update.click();
  expect(
    await page.evaluate(() => window.gameManager.characterServices.library.sceneRevision)
  ).toBe(revision);
  page.once('dialog', (dialog) => dialog.accept());
  await update.click();
  await expect(overview.getByRole('status')).toContainText('Cavern relief updated.');
  await expect(update).toBeHidden();
  const updated = await page.evaluate(async () => {
    await window.gameManager.sceneAutosave.flush();
    return window.gameManager.campaignWorld.save();
  });
  expect(updated.interiorLayouts[0].plan).toEqual(legacy.interiorLayouts[0].plan);
  expect(updated.logicalPassages).toEqual(legacy.logicalPassages);
  const unchanged = fixture.rooms.find(({ areaId }) => areaId === 'other');
  expect(updated.maps.find(({ id }) => id === unchanged.mapId).terrain).toEqual(
    legacy.maps.find(({ id }) => id === unchanged.mapId).terrain
  );
  let preservedSightBounds = 0;
  for (const areaId of ['joined', 'round']) {
    const { mapId } = fixture.rooms.find((entry) => entry.areaId === areaId);
    const oldTerrain = legacy.maps.find(({ id }) => id === mapId).terrain;
    const newTerrain = updated.maps.find(({ id }) => id === mapId).terrain;
    expect(newTerrain.cavern.version).toBe(13);
    expect(oldTerrain.placeables.length).toBeGreaterThan(0);
    const placements = (values) => values.map((value) => JSON.stringify(value)).sort();
    expect(placements(newTerrain.placeables)).toEqual(placements(oldTerrain.placeables));
    if (oldTerrain.sceneryVisibility?.version === 2) {
      const associations = (terrain) =>
        terrain.sightBounds
          .map(({ min, max }, index) => {
            const owner = terrain.sceneryVisibility.sightOwners[index];
            expect(terrain.placeables[owner]).toBeDefined();
            return JSON.stringify([
              terrain.placeables[owner],
              { min: { x: min.x, z: min.z }, max: { x: max.x, z: max.z } },
            ]);
          })
          .sort();
      expect(newTerrain.sceneryVisibility?.version).toBe(2);
      expect(associations(newTerrain)).toEqual(associations(oldTerrain));
      preservedSightBounds += oldTerrain.sightBounds.length;
    }
  }
  expect(preservedSightBounds).toBeGreaterThan(0);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  expect(
    await page.evaluate(() =>
      window.gameManager.campaignWorld.save().maps.map(({ id, terrain }) => ({
        id,
        version: terrain.cavern?.version,
      }))
    )
  ).toEqual(updated.maps.map(({ id, terrain }) => ({ id, version: terrain.cavern?.version })));
  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Shaped cavern explorer');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 6, 6, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Shaped cavern player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await playerContext.newPage();
    observeShaderErrors(player);
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.publicPlayerPresentation &&
        window.gameManager?.threeSceneManager?._boundaryWallCutaway &&
        !window.gameManager?.terrainRebuilder?._timer
    );
    const inspect = (viewer) =>
      viewer.evaluate(async () => {
        const gm = window.gameManager;
        const world = gm.campaignWorld;
        const map = world.getMap(gm.campaignMapId);
        const shell = world.getExteriorCavernWalls(map.id);
        const mesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
        mesh.geometry.computeBoundingBox();
        const { physicalSegmentSight } = await import('/src/campaigns/PhysicalMapQueries.js');
        const unit = map.grid.tileWorldSize / 5;
        const floor = (-8 * map.terrain.worldElevationUnit) / unit;
        const position = (x) =>
          world.toCampaignPosition(map.id, {
            x: x * unit,
            y: (floor + 5) * unit,
            z: (map.grid.rows * map.grid.tileWorldSize) / 2,
          });
        return {
          shell: Boolean(shell),
          minX: mesh.geometry.boundingBox.min.x,
          maxX: mesh.geometry.boundingBox.max.x,
          wallBlocks: !physicalSegmentSight(
            position(map.grid.cols * 5 + 1),
            position(map.grid.cols * 5 + 4),
            world.getObstacles({ mapId: map.id })
          ),
          maps: world.listMaps().map(({ id }) => id),
        };
      });
    const hostView = await inspect(page);
    const playerView = await inspect(player);
    expect(hostView.shell && playerView.shell).toBe(true);
    expect(hostView.wallBlocks && playerView.wallBlocks).toBe(true);
    expect(playerView.minX).toBeLessThan(-0.95);
    expect(playerView.maxX).toBeGreaterThan(12.95);
    expect(playerView.maps).toEqual([upper.mapId]);
    expect(shaderErrors).toEqual([]);
  } finally {
    await playerContext.close();
  }
});

test('a DM plans, uses and reopens a one-way portal to a new outside map', async ({ page }) => {
  const campaignName = 'Playwright outside portal';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('dungeon');
  await review.getByLabel('Room layout').selectOption('manual');
  await review.getByRole('button', { name: 'Plan Dungeon' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  await page.mouse.move(box.x + cellX, box.y + cellZ);
  await page.mouse.down();
  await page.mouse.move(box.x + 4 * cellX, box.y + 4 * cellZ);
  await page.mouse.up();
  await planner.getByRole('button', { name: 'Connect portal' }).click();
  await page.mouse.click(box.x + 2.5 * cellX, box.y + 2.5 * cellZ);
  const portal = planner.getByRole('group', { name: 'Portal editor' });
  await portal.getByLabel('One-way portal').check();
  await portal.getByLabel('Portal destination', { exact: true }).selectOption('outside');
  const destinationGrid = portal.getByLabel('Portal destination grid');
  const destinationBox = await destinationGrid.boundingBox();
  const [, , cols, rows] = (await destinationGrid.getAttribute('viewBox')).split(' ').map(Number);
  await page.mouse.click(
    destinationBox.x + (2.5 * destinationBox.width) / cols,
    destinationBox.y + (3.5 * destinationBox.height) / rows
  );
  await portal.getByRole('button', { name: 'Apply portal destination' }).click();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
  const generated = await page.evaluate(() => {
    const gm = window.gameManager;
    const scene = gm.campaignWorld.save();
    return {
      plan: scene.interiorLayouts[0].plan,
      outside: scene.interiorLayouts[0].outsideMaps[0],
      visiblePortal: !!gm.threeSceneManager.scene.getObjectByName(
        `LogicalPortal:${scene.interiorLayouts[0].connections[0].passageId}:portal:0`
      ),
    };
  });
  expect(generated.plan.connections[0]).toMatchObject({
    kind: 'portal',
    oneWay: true,
    ends: [{}, { outside: true, xFeet: 10, zFeet: 15 }],
  });
  expect(generated.visiblePortal).toBe(true);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: /Use portal/ }).click();
  const popup = page.getByRole('dialog', { name: 'Traversal options' });
  await popup.getByRole('button', { name: 'View area' }).click();
  await page.waitForFunction((id) => window.gameManager?.campaignMapId === id, generated.outside);
  const target = await page.evaluate(() => window.gameManager.campaignView.camera.target);
  expect(target.x).toBeCloseTo(2.5);
  expect(target.z).toBeCloseTo(3.5);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  expect(
    await page.evaluate(() => window.gameManager.campaignWorld.save().interiorLayouts[0].plan)
  ).toEqual(generated.plan);
});

test('a player can use a visible portal without seeing its hidden destination', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright player portal');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await replaceCampaignDungeonInterior(
      gm,
      {
        version: 1,
        floors: [{ id: 'floor', elevationFeet: 0 }],
        areas: [
          {
            id: 'entry',
            name: 'Entry',
            floorId: 'floor',
            xFeet: 0,
            zFeet: 0,
            widthFeet: 20,
            depthFeet: 20,
          },
          {
            id: 'secret',
            name: 'SECRET PORTAL VAULT',
            floorId: 'floor',
            xFeet: 30,
            zFeet: 0,
            widthFeet: 20,
            depthFeet: 20,
          },
        ],
        connections: [
          {
            id: 'portal',
            kind: 'portal',
            oneWay: false,
            ends: [
              { areaId: 'entry', xFeet: 5, zFeet: 5 },
              { areaId: 'secret', xFeet: 10, zFeet: 10 },
            ],
          },
        ],
      },
      { seed: 1, densityMultiplier: 0 }
    );
    const library = gm.characterServices.library;
    const id = await library.create('Portal explorer');
    await library.flush();
    await placeSavedCharacter(gm, id, 0, 1, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const layout = gm.campaignWorld.save().interiorLayouts[0];
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Portal player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return {
      invite: invitation.invite,
      portalId: `${layout.connections[0].passageId}:portal:0`,
      targetMapId: layout.areas.find(({ areaId }) => areaId === 'secret').mapId,
    };
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await context.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`);
    await player.waitForFunction((id) => {
      const gm = window.gameManager;
      return (
        gm?.playerApplication?.state?.observerTokenId &&
        gm?.placedTokens?.some(({ id }) => id === gm.playerApplication.state.observerTokenId) &&
        gm?.threeSceneManager?.scene.getObjectByName(`LogicalPortal:${id}`) &&
        document.querySelector('.campaign-traversal-popup') &&
        !document.querySelector('.campaign-shell')
      );
    }, fixture.portalId);
    const publicState = await player.evaluate(() =>
      JSON.stringify(window.gameManager.playerApplication.state.publicScene)
    );
    expect(publicState).not.toContain('SECRET PORTAL VAULT');
    expect(publicState).not.toContain(fixture.targetMapId);
    const click = await player.evaluate((id) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const visible = manager.scene.getObjectByName(`LogicalPortal:${id}`);
      const indicator = manager.scene.getObjectByName(`LogicalPassage:${id}`);
      manager.setTopDownView(true);
      gm.terrainRebuilder.refreshLogicalPassageMarkers();
      const target = new manager.three.Vector3(1.5, 0.03, 1.5);
      manager.camera.position.set(target.x, 20, target.z);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.scene.updateMatrixWorld(true);
      const point = target.project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const x = rect.left + ((point.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - point.y) * rect.height) / 2;
      const hit = gm.pickingService.pickConnectionSync(x, y, manager.canvas);
      return {
        x,
        y,
        portalVisible: visible.visible,
        markerVisible: indicator.visible,
        hit: hit?.connection?.id ?? null,
      };
    }, fixture.portalId);
    expect(click).toMatchObject({ portalVisible: true, markerVisible: false });
    expect(click.hit).toBe(fixture.portalId);
    await player.mouse.click(click.x, click.y);
    const popup = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(popup.getByRole('button', { name: 'Use (5 ft)' })).toBeVisible();
    await popup.getByRole('button', { name: 'Use (5 ft)' }).click();
    await player.waitForFunction(
      (id) => window.gameManager?.campaignMapId === id,
      fixture.targetMapId
    );
    expect(
      await player.evaluate(
        () => window.gameManager.playerApplication.state.publicScene.assets.maps[0].name
      )
    ).toBe('SECRET PORTAL VAULT');
  } finally {
    await context.close();
  }
});

test('classic biome generation adds a named map without replacing the interior', async ({
  page,
}) => {
  const campaignName = 'Playwright classic biome addition';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const initial = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignDungeonInterior(
      gm,
      {
        version: 1,
        floors: [{ id: 'floor', elevationFeet: 0 }],
        areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 }],
        connections: [
          {
            id: 'outside',
            kind: 'outside',
            ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }],
          },
        ],
      },
      { seed: 1 }
    );
    await gm.sceneAutosave.flush();
    return gm.campaignWorld.save();
  });
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Plains & Wildlands/ }).click();
  await page.locator('#biome-structures-toggle').uncheck();
  const before = await page.evaluate(async () => {
    await window.gameManager.sceneAutosave.flush();
    return window.gameManager.campaignWorld.save();
  });
  expect(before.interiorLayouts).toEqual(initial.interiorLayouts);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Plains & Wildlands' });
  await review.getByLabel('Generate into').selectOption('add');
  await review.getByLabel('New location name').fill('Meadow outside');
  await review.getByLabel('Grid width (squares)').fill('5');
  await review.getByLabel('Grid height (squares)').fill('5');
  await review.locator('[name="density"]').selectOption('sparse');
  await review.locator('button[type="submit"]').click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated');
  await expect(page.getByRole('dialog', { name: 'Replace this map?' })).toHaveCount(0);
  const after = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(after.interiorLayouts).toEqual(before.interiorLayouts);
  for (const map of before.maps) expect(after.maps.find(({ id }) => id === map.id)).toEqual(map);
  expect(after.maps.find(({ id }) => id === after.view.mapId)).toMatchObject({
    name: 'Meadow outside',
    terrain: { biome: 'grassland' },
  });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  const reopened = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(reopened.interiorLayouts).toEqual(before.interiorLayouts);
  expect(reopened.maps.some(({ name }) => name === 'Meadow outside')).toBe(true);
});

test('classic generation confirms replacing a whole planned interior', async ({ page }) => {
  const campaignName = 'Playwright classic interior replacement';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignDungeonInterior(
      gm,
      {
        version: 1,
        floors: [{ id: 'floor', elevationFeet: 0 }],
        areas: [
          { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
          { id: 'b', floorId: 'floor', xFeet: 20, zFeet: 0, widthFeet: 10, depthFeet: 10 },
        ],
        connections: [
          {
            id: 'door',
            kind: 'door',
            ends: [
              { areaId: 'a', side: 'east', offsetFeet: 0 },
              { areaId: 'b', side: 'west', offsetFeet: 0 },
            ],
          },
          { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
        ],
      },
      { seed: 1 }
    );
    await gm.sceneAutosave.flush();
  });
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Plains & Wildlands/ }).click();
  await page.locator('#biome-structures-toggle').uncheck();
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  const before = await page.evaluate(() => window.gameManager.campaignWorld.save());
  const outsideId = before.interiorLayouts[0].outsideMaps[0];
  const removedId = before.interiorLayouts[0].areas[1].mapId;
  const request = async () => {
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Plains & Wildlands' });
    await review.getByLabel('Grid width (squares)').fill('5');
    await review.getByLabel('Grid height (squares)').fill('5');
    await review.locator('[name="density"]').selectOption('sparse');
    await review.locator('button[type="submit"]').click();
    return page.getByRole('dialog', { name: 'Replace this entire interior?' });
  };
  await (await request()).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('cancelled');
  expect(await page.evaluate(() => window.gameManager.campaignWorld.save())).toEqual(before);
  await (await request()).getByRole('button', { name: 'Replace entire interior' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated');
  const after = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(after.interiorLayouts).toEqual([]);
  expect(after.maps.some(({ id }) => id === removedId)).toBe(false);
  expect(after.maps.find(({ id }) => id === outsideId)).toEqual(
    before.maps.find(({ id }) => id === outsideId)
  );
  expect(after.maps.find(({ id }) => id === after.view.mapId).terrain.biome).toBe('grassland');
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  expect(
    await page.evaluate(() => window.gameManager.campaignWorld.save().interiorLayouts)
  ).toEqual([]);
});

test('a planned interior replaces an edited map only after confirmation and survives reopening', async ({
  page,
}) => {
  const campaignName = 'Playwright planned replacement';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await expect(page.getByLabel('Shared session status')).toContainText('up to date');
  const heroId = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const id = await library.create('Previous map hero');
    await library.flush();
    await placeSavedCharacter(gm, id, 1, 1, { appearance: 'mannequin' });
    gm.terrainEngine.setHeightAt(2, 2, 7);
    await gm.sceneAutosave.flush();
    return id;
  });
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  const request = async () => {
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Underground' });
    await review.locator('[name="variant"]').selectOption('dungeon');
    await review.getByLabel('Room layout').selectOption('automatic');
    await review.getByLabel('Rooms on floor 1').fill('2');
    await review.locator('button[type="submit"]').click();
    return page.getByRole('dialog', { name: 'Replace this map?' });
  };
  await (await request()).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('cancelled');
  expect(
    await page.evaluate(() => ({
      height: window.gameManager.terrainEngine.getHeightAt(2, 2),
      layouts: window.gameManager.campaignWorld?.save().interiorLayouts || [],
      tokenCount: window.gameManager.placedTokens.length,
    }))
  ).toEqual({ height: 7, layouts: [], tokenCount: 1 });
  const staleWarning = await request();
  await page.evaluate(() => {
    const gm = window.gameManager;
    const creature = gm.tokenManager.createCreatureByType('mannequin');
    gm.tokenManager.addTokenToCollection(creature, 3, 3, 'mannequin');
  });
  await staleWarning.getByRole('button', { name: 'Replace map' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText(
    'changed while confirming the interior'
  );
  expect(
    await page.evaluate(() => ({
      tokenCount: window.gameManager.placedTokens.length,
      layouts: window.gameManager.campaignWorld?.save().interiorLayouts || [],
    }))
  ).toEqual({ tokenCount: 2, layouts: [] });
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await (await request()).getByRole('button', { name: 'Replace map' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
  const generated = await page.evaluate((id) => {
    const gm = window.gameManager;
    return {
      plan: gm.campaignWorld.save().interiorLayouts[0].plan,
      tokenCount: gm.placedTokens.length,
      characterName: gm.characterServices.library.get(id).name,
    };
  }, heroId);
  expect(generated.plan.areas.length).toBeGreaterThanOrEqual(2);
  expect(generated.tokenCount).toBe(0);
  expect(generated.characterName).toBe('Previous map hero');
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  expect(
    await page.evaluate((id) => {
      const gm = window.gameManager;
      return {
        plan: gm.campaignWorld.save().interiorLayouts[0].plan,
        tokenCount: gm.placedTokens.length,
        characterName: gm.characterServices.library.get(id).name,
      };
    }, heroId)
  ).toEqual(generated);
});

test('a DM plans and generates two floors connected by a ladder', async ({ page }) => {
  const campaignName = 'Playwright multi-floor interior';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('dungeon');
  await review.getByLabel('Room layout').selectOption('manual');
  await review.getByLabel('Number of floors').fill('2');
  await expect(review.getByLabel('Rooms on floor 1')).toHaveCount(0);
  await expect(review.getByLabel('Rooms on floor 2')).toHaveCount(0);
  await review.getByRole('button', { name: 'Plan Dungeon' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  const draw = async () => {
    await page.mouse.move(box.x + cellX, box.y + cellZ);
    await page.mouse.down();
    await page.mouse.move(box.x + cellX * 3, box.y + cellZ * 3);
    await page.mouse.up();
  };
  await draw();
  await planner.getByLabel('Interior floor', { exact: true }).selectOption('floor-2');
  await expect(grid.locator('[data-ghost-area]')).toHaveCount(1);
  await draw();
  await planner.getByLabel('Vertical connection type').selectOption('ladder');
  await planner.getByRole('button', { name: 'Connect floors' }).click();
  await page.mouse.click(box.x + cellX * 3.5, box.y + cellZ * 1.5);
  await expect(planner.getByRole('status')).toContainText('upper floor');
  await expect(planner.getByRole('button', { name: 'Use interior plan' })).toBeDisabled();
  await page.mouse.click(box.x + cellX * 1.5, box.y + cellZ * 1.5);
  await expect(planner.getByRole('button', { name: 'Use interior plan' })).toBeEnabled();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const fixtureVolumes = await page.evaluate(() =>
    window.gameManager.campaignWorld
      .getMap(window.gameManager.campaignMapId)
      .terrain.geometry.volumes.filter(({ id }) => id.includes(':shaft:ladder:'))
  );
  expect(fixtureVolumes.length).toBeGreaterThan(2);
  await page.waitForFunction(() =>
    window.gameManager?.threeSceneManager?.scene
      .getObjectByName('LogicalPassageMarkers')
      ?.children.some((marker) => marker.children.some((child) => child.isLineSegments))
  );
  await page.locator('.campaign-map-controls summary').click();
  await expect(page.getByLabel('Viewed location').locator('option')).toHaveCount(1);
  await expect(page.getByLabel('Viewed area').locator('option')).toHaveText([
    'Room 1 - Floor 1',
    'Room 2 - Floor 2',
  ]);
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await expect(overview.locator('[data-overview-map]')).toHaveCount(2);
  await expect(overview.locator('[data-kind="ladder"]')).toHaveCount(2);
  await expect(overview).toContainText('Level +10 ft');
  const passageId = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].connections[0].passageId
  );
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const editor = page.getByRole('dialog', { name: 'Interior layout planner' });
  await editor.getByLabel('Interior connections').selectOption('connection-1');
  await editor.getByRole('button', { name: 'Edit selected connection' }).click();
  await editor.getByLabel('Edited connection type').selectOption('rope');
  await editor.getByRole('button', { name: 'Apply connection changes' }).click();
  await editor.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  expect(
    await page.evaluate(
      () => window.gameManager.campaignWorld.save().interiorLayouts[0].connections[0].passageId
    )
  ).toBe(passageId);
  const editedVolumes = await page.evaluate(() =>
    window.gameManager.campaignWorld
      .getMap(window.gameManager.campaignMapId)
      .terrain.geometry.volumes.map(({ id }) => id)
  );
  expect(editedVolumes.some((id) => id.includes(':shaft:rope:'))).toBe(true);
  expect(editedVolumes.some((id) => id.includes(':shaft:ladder:'))).toBe(false);
  const upper = await page.evaluate(() => {
    const scene = window.gameManager.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    const area = layout.plan.areas.find(({ floorId }) => floorId === 'floor-2');
    const mapId = layout.areas.find(({ areaId }) => areaId === area.id).mapId;
    const map = scene.maps.find(({ id }) => id === mapId);
    return {
      id: mapId,
      fixtureVersion: layout.connectorFixtureVersion,
      hole: map.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain),
    };
  });
  expect(upper.fixtureVersion).toBe(4);
  expect(upper.hole).toBeDefined();
  const upperBox = await overview.locator(`[data-overview-map="${upper.id}"]`).boundingBox();
  await page.mouse.click(upperBox.x + upperBox.width / 2, upperBox.y + upperBox.height / 2);
  await expect(overview).toBeHidden();
  await page.waitForFunction((id) => window.gameManager.campaignMapId === id, upper.id);
  await expect(page.getByLabel('Viewed location').locator('option')).toHaveCount(1);
  await expect(page.getByLabel('Viewed area')).toHaveValue(upper.id);
  await expect
    .poll(() =>
      page.evaluate((hole) => {
        const gm = window.gameManager;
        const three = gm.threeSceneManager.three;
        const mesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
        mesh.updateMatrixWorld(true);
        const tile = gm.spatial.tileWorldSize;
        const cast = (x, z) => {
          const ray = new three.Raycaster(
            new three.Vector3(x, tile * 0.1, z),
            new three.Vector3(0, -1, 0),
            0,
            tile * 0.2
          );
          return ray.intersectObject(mesh, false).length;
        };
        const x = ((hole.bounds.min.x + hole.bounds.max.x) * tile) / 10;
        const z = ((hole.bounds.min.z + hole.bounds.max.z) * tile) / 10;
        return {
          opening: cast(x, z),
          supportedCenter:
            cast((Math.floor(x / tile) + 0.5) * tile, (Math.floor(z / tile) + 0.5) * tile) > 0,
        };
      }, upper.hole)
    )
    .toEqual({ opening: 0, supportedCenter: true });
  await page.locator('.campaign-map-controls summary').click();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction((id) => window.gameManager?.campaignMapId === id, upper.id);
  await page.locator('.campaign-map-controls summary').click();
  await expect(page.getByLabel('Viewed location').locator('option')).toHaveCount(1);
  await expect(page.getByLabel('Viewed area')).toHaveValue(upper.id);
  await expect(page.getByLabel('Viewed area').locator('option')).toHaveCount(2);
});

for (const kind of ['stairs', 'spiral-stairs']) {
  test(`a single-point directed ${kind} generates and reopens with its chosen direction`, async ({
    page,
  }) => {
    const campaignName = `Playwright directed ${kind}`;
    await page.goto(hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await page.getByRole('tab', { name: /Biomes/ }).click();
    await page.getByRole('button', { name: /Underground/ }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Underground' });
    await review.locator('[name="variant"]').selectOption('dungeon');
    await review.getByLabel('Room layout').selectOption('manual');
    await review.getByLabel('Number of floors').fill('2');
    await review.getByRole('button', { name: 'Plan Dungeon' }).click();
    const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
    const grid = planner.getByLabel('Interior planning grid');
    const draw = async () => {
      const { box, cellX, cellZ } = await plannerGridMetrics(grid);
      await page.mouse.move(box.x + cellX, box.y + cellZ);
      await page.mouse.down();
      await page.mouse.move(box.x + cellX * 13, box.y + cellZ * 13);
      await page.mouse.up();
    };
    await draw();
    await planner.getByLabel('Interior floor', { exact: true }).selectOption('floor-2');
    await draw();
    await planner.getByLabel('Vertical connection type').selectOption(kind);
    await planner.getByRole('button', { name: 'Connect floors' }).click();
    const { box, cellX, cellZ } = await plannerGridMetrics(grid);
    await page.mouse.click(box.x + cellX * 6.5, box.y + cellZ * 6.5);
    await planner.getByLabel('Direction of descent', { exact: true }).selectOption('north');
    await planner.getByRole('button', { name: 'Apply floor connection' }).click();
    await planner.getByRole('button', { name: 'Use interior plan' }).click();
    await page
      .getByRole('dialog', { name: 'Replace this map?' })
      .getByRole('button', { name: 'Replace map' })
      .click();
    await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
    const inspectFlight = () => {
      const gm = window.gameManager;
      const layout = gm.campaignWorld.save().interiorLayouts[0];
      const connection = layout.plan.connections[0];
      const flight = gm.campaignWorld.getPlannedStairLayout(layout.connections[0].passageId);
      const top = flight.upperPath.at(-1);
      const next = flight.upperPath.at(-2);
      return {
        connection,
        descent: { x: next.x - top.x, z: next.z - top.z },
      };
    };
    const before = await page.evaluate(inspectFlight);
    expect(before.connection).toMatchObject({
      kind,
      downDirection: 'north',
      ends: [
        { xFeet: 25, zFeet: 25 },
        { xFeet: 25, zFeet: 25 },
      ],
    });
    expect(before.descent.z).toBeLessThan(0);
    expect(Math.abs(before.descent.z)).toBeGreaterThan(Math.abs(before.descent.x));
    expect(
      await page.evaluate(() =>
        window.gameManager.terrainEngine.geometry
          .save()
          .volumes.some(({ id }) => id.includes(':stairs:') && id.includes(':support:'))
      )
    ).toBe(true);
    await page.evaluate(async () => {
      const gm = window.gameManager;
      const layout = gm.campaignWorld.save().interiorLayouts[0];
      const upperArea = layout.plan.areas.find(({ floorId }) => floorId === 'floor-2');
      const upperMap = layout.areas.find(({ areaId }) => areaId === upperArea.id).mapId;
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(gm, { mapId: upperMap });
    });
    await page.waitForFunction(() =>
      window.gameManager.threeSceneManager.scene
        .getObjectByName('InteriorStairPreview')
        ?.children.some((surface) => surface.geometry.getAttribute('position').count)
    );
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName })
      .getByRole('button', { name: 'Open' })
      .click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
    );
    expect(await page.evaluate(inspectFlight)).toEqual(before);
    await page.waitForFunction(() =>
      window.gameManager.threeSceneManager.scene
        .getObjectByName('InteriorStairPreview')
        ?.children.some((surface) => surface.geometry.getAttribute('position').count)
    );
  });
}

test('custom floor sizes persist through manual planning and later edits', async ({ page }) => {
  const campaignName = 'Playwright custom floor sizes';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('manual');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByLabel('Customize each floor size').check();
  await expect(review.getByLabel('Grid width (squares)')).toBeHidden();
  await review.getByLabel('Floor 1 width (squares)').fill('10');
  await review.getByLabel('Floor 1 height (squares)').fill('8');
  await review.getByLabel('Floor 2 width (squares)').fill('6');
  await review.getByLabel('Floor 2 height (squares)').fill('5');
  await review.getByRole('button', { name: 'Plan Cavern' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  await expect(grid).toHaveAttribute('viewBox', '0 0 10 8');
  const draw = async () => {
    const { box, cellX, cellZ } = await plannerGridMetrics(grid);
    await page.mouse.move(box.x + cellX, box.y + cellZ);
    await page.mouse.down();
    await page.mouse.move(box.x + cellX * 3, box.y + cellZ * 3);
    await page.mouse.up();
  };
  await draw();
  await planner.getByLabel('Interior floor', { exact: true }).selectOption('floor-2');
  await expect(planner.getByRole('button', { name: 'Edit floor size' })).toContainText('6 x 5');
  await draw();
  await planner.getByLabel('Vertical connection type').selectOption('ladder');
  await planner.getByRole('button', { name: 'Connect floors' }).click();
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  await page.mouse.click(box.x + cellX * 1.5, box.y + cellZ * 1.5);
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const editor = page.getByRole('dialog', { name: 'Interior layout planner' });
  await editor.getByLabel('Interior floor', { exact: true }).selectOption('floor-2');
  await editor.getByRole('button', { name: 'Edit floor size' }).click();
  await editor.getByLabel('Floor width in squares').fill('7');
  await editor.getByLabel('Floor height in squares').fill('6');
  await editor.getByRole('button', { name: 'Apply floor size' }).click();
  await editor.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const floors = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].plan.floors
  );
  expect(floors.map(({ gridSize }) => gridSize)).toEqual([
    { cols: 10, rows: 8 },
    { cols: 7, rows: 6 },
  ]);
});

test('a DM can generate and later edit mixed-biome rooms and floors', async ({ page }) => {
  const campaignName = 'Playwright mixed interior biomes';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('dungeon');
  await review.getByLabel('Room layout').selectOption('manual');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByRole('button', { name: 'Plan Dungeon' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const grid = planner.getByLabel('Interior planning grid');
  const { box, cellX, cellZ } = await plannerGridMetrics(grid);
  const draw = async (x1, z1, x2, z2) => {
    await page.mouse.move(box.x + cellX * x1, box.y + cellZ * z1);
    await page.mouse.down();
    await page.mouse.move(box.x + cellX * x2, box.y + cellZ * z2);
    await page.mouse.up();
  };
  await draw(1, 1, 3, 3);
  await draw(5, 1, 7, 3);
  await page.mouse.click(box.x + cellX * 3, box.y + cellZ * 1.5, { button: 'right' });
  await page.mouse.click(box.x + cellX * 5, box.y + cellZ * 1.5, { button: 'right' });
  await page.mouse.click(box.x + cellX * 6.5, box.y + cellZ * 2.5);
  await planner.getByRole('button', { name: 'Edit interior biomes' }).click();
  await expect(planner.getByLabel('Floor biome')).toHaveValue('dungeon');
  await planner.getByLabel('Floor biome').selectOption('cavern');
  await planner.getByLabel('Selected room biome').selectOption('dungeon');
  await planner.getByRole('button', { name: 'Apply interior biomes' }).click();
  await planner.getByLabel('Interior floor', { exact: true }).selectOption('floor-2');
  await draw(1, 1, 3, 3);
  await planner.getByLabel('Vertical connection type').selectOption('ladder');
  await planner.getByRole('button', { name: 'Connect floors' }).click();
  await page.mouse.click(box.x + cellX * 1.5, box.y + cellZ * 1.5);
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const readBiomes = () => {
    const scene = window.gameManager.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return layout.plan.areas.map((area) => ({
      id: area.id,
      biome: scene.maps.find(
        ({ id }) => id === layout.areas.find(({ areaId }) => areaId === area.id).mapId
      ).terrain.biome,
    }));
  };
  expect(await page.evaluate(readBiomes)).toEqual([
    { id: 'area-1', biome: 'cavern' },
    { id: 'area-2', biome: 'dungeon' },
    { id: 'area-3', biome: 'dungeon' },
  ]);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const editor = page.getByRole('dialog', { name: 'Interior layout planner' });
  await editor.getByLabel('Interior floor', { exact: true }).selectOption('floor-2');
  const editGrid = await plannerGridMetrics(editor.getByLabel('Interior planning grid'));
  await page.mouse.click(
    editGrid.box.x + editGrid.cellX * 2.5,
    editGrid.box.y + editGrid.cellZ * 2.5
  );
  await editor.getByRole('button', { name: 'Edit interior biomes' }).click();
  await editor.getByLabel('Selected room biome').selectOption('fungalGrove');
  await editor.getByRole('button', { name: 'Apply interior biomes' }).click();
  await page.mouse.move(editGrid.box.x + editGrid.cellX * 5, editGrid.box.y + editGrid.cellZ);
  await page.mouse.down();
  await page.mouse.move(editGrid.box.x + editGrid.cellX * 7, editGrid.box.y + editGrid.cellZ * 3);
  await page.mouse.up();
  await editor.getByRole('button', { name: 'Edit interior biomes' }).click();
  await editor.getByLabel('Selected room biome').selectOption('crystalFields');
  await editor.getByRole('button', { name: 'Apply interior biomes' }).click();
  await page.mouse.click(
    editGrid.box.x + editGrid.cellX * 3,
    editGrid.box.y + editGrid.cellZ * 1.5,
    {
      button: 'right',
    }
  );
  await page.mouse.click(
    editGrid.box.x + editGrid.cellX * 5,
    editGrid.box.y + editGrid.cellZ * 1.5,
    {
      button: 'right',
    }
  );
  await editor.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  const expected = [
    { id: 'area-1', biome: 'cavern' },
    { id: 'area-2', biome: 'dungeon' },
    { id: 'area-3', biome: 'fungalGrove' },
    { id: 'area-4', biome: 'crystalFields' },
  ];
  expect(await page.evaluate(readBiomes)).toEqual(expected);
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  expect(await page.evaluate(readBiomes)).toEqual(expected);
});

test('a multi-floor Dungeon can be replaced or kept while adding a separate Cavern', async ({
  page,
}) => {
  const campaignName = 'Playwright replace or add interior';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const original = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await replaceCampaignDungeonInterior(
      gm,
      {
        version: 1,
        floors: [
          { id: 'lower', elevationFeet: 0 },
          { id: 'upper', elevationFeet: 10 },
        ],
        areas: [
          { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
          { id: 'b', floorId: 'lower', xFeet: 15, zFeet: 0, widthFeet: 10, depthFeet: 10 },
          { id: 'c', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
        ],
        connections: [
          {
            id: 'door',
            kind: 'door',
            ends: [
              { areaId: 'a', side: 'east', offsetFeet: 0 },
              { areaId: 'b', side: 'west', offsetFeet: 0 },
            ],
          },
          {
            id: 'ladder',
            kind: 'ladder',
            ends: ['a', 'c'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
          },
          { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
        ],
      },
      { seed: 1 }
    );
    const library = gm.characterServices.library;
    const sheetId = await library.create('Interior explorer');
    await library.flush();
    await placeSavedCharacter(gm, sheetId, 0, 0, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const scene = gm.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return {
      sheetId,
      layoutId: layout.id,
      roomIds: layout.areas.map(({ mapId }) => mapId),
      outsideId: layout.outsideMaps[0],
      locationId: scene.maps.find(({ id }) => id === gm.campaignMapId).locationId,
    };
  });
  const requestCavern = async () => {
    await page.getByRole('tab', { name: /Biomes/ }).click();
    await page.getByRole('button', { name: /Underground/ }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Underground' });
    await review.locator('[name="variant"]').selectOption('cavern');
    await review.getByLabel('Room layout').selectOption('automatic');
    await review.getByLabel('Grid width (squares)').fill('8');
    await review.getByLabel('Grid height (squares)').fill('8');
    await review.getByLabel('Number of floors').fill('2');
    await review.getByLabel('Chambers on floor 1').fill('2');
    await review.getByLabel('Chambers on floor 2').fill('2');
    await review.getByLabel('Automatic floor connector').selectOption('ladder');
    await review.getByRole('button', { name: 'Generate connected Cavern' }).click();
    return page.getByRole('dialog', { name: 'Replace this entire interior?' });
  };
  const cancelled = await requestCavern();
  await cancelled.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('cancelled');
  expect(
    await page.evaluate(() => window.gameManager.campaignWorld.save().interiorLayouts.length)
  ).toBe(1);
  const add = await requestCavern();
  await add.getByLabel('New location name').fill('Cavern Addition');
  await add.getByRole('button', { name: 'Add separate location' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Cavern');
  const added = await page.evaluate(() => {
    const gm = window.gameManager;
    const scene = gm.campaignWorld.save();
    return {
      layoutId: scene.interiorLayouts.at(-1).id,
      roomIds: scene.interiorLayouts.at(-1).areas.map(({ mapId }) => mapId),
      creatures: scene.creatures.map(({ id }) => id),
      location: scene.locations.find(({ name }) => name === 'Cavern Addition')?.id,
    };
  });
  expect(added.layoutId).not.toBe(original.layoutId);
  expect(added.location).toBeTruthy();
  expect(added.creatures).toHaveLength(1);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByLabel('Viewed location').selectOption(original.locationId);
  await page.waitForFunction((id) => window.gameManager.campaignMapId === id, original.roomIds[0]);
  const replace = await requestCavern();
  await expect(replace).toContainText('every room');
  await replace.getByRole('button', { name: 'Replace entire interior' }).click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Cavern');
  const inspect = (sheetId) => {
    const gm = window.gameManager;
    const scene = gm.campaignWorld.save();
    return {
      layoutIds: scene.interiorLayouts.map(({ id }) => id),
      mapIds: scene.maps.map(({ id }) => id),
      creatureCount: scene.creatures.length,
      sheetName: gm.characterServices.library.get(sheetId).name,
      biome: scene.maps.find(({ id }) => id === gm.campaignMapId).terrain.biome,
    };
  };
  const after = await page.evaluate(inspect, original.sheetId);
  expect(after.layoutIds).toHaveLength(2);
  expect(after.layoutIds).toContain(added.layoutId);
  expect(after.layoutIds).not.toContain(original.layoutId);
  expect(after.mapIds).toContain(original.outsideId);
  for (const id of added.roomIds) expect(after.mapIds).toContain(id);
  for (const id of original.roomIds.slice(1)) expect(after.mapIds).not.toContain(id);
  expect(after.creatureCount).toBe(0);
  expect(after.sheetName).toBe('Interior explorer');
  expect(after.biome).toBe('cavern');
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 2
  );
  const reopened = await page.evaluate(inspect, original.sheetId);
  expect(reopened).toEqual(after);
});

test('replacing an occupied interior clears the removed player viewpoint', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright replace player view');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    await replaceCampaignDungeonInterior(
      gm,
      {
        version: 1,
        floors: [
          { id: 'lower', elevationFeet: 0 },
          { id: 'upper', elevationFeet: 10 },
        ],
        areas: [
          { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
          { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
        ],
        connections: [
          {
            id: 'ladder',
            kind: 'ladder',
            ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
          },
        ],
      },
      { seed: 1 }
    );
    const layout = gm.campaignWorld.save().interiorLayouts[0];
    const upperId = layout.areas.find(({ areaId }) => areaId === 'b').mapId;
    const library = gm.characterServices.library;
    const sheetId = await library.create('Replaced viewpoint');
    await library.flush();
    await changeCampaignView(gm, { mapId: upperId });
    await placeSavedCharacter(gm, sheetId, 1, 1, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    await changeCampaignView(gm, { mapId: 'map-main' });
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Replacement player' },
    ]);
    await library.store.sessionCall('assignCharacter', [
      gm.campaign.id,
      invitation.id,
      sheetId,
      true,
    ]);
    return { invite: invitation.invite, sheetId };
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await context.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`);
    await player.waitForFunction(
      () => !!window.gameManager?.playerApplication?.state?.observerTokenId
    );
    const observer = await player.evaluate(
      () => window.gameManager.playerApplication.state.observerTokenId
    );
    const revision = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { addCampaignDungeonInterior } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await addCampaignDungeonInterior(
        gm,
        {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 }],
          connections: [
            {
              id: 'outside',
              kind: 'outside',
              ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }],
            },
          ],
        },
        { seed: 2, biomeKey: 'cavern', locationName: 'PRIVATE NEW CAVERN' }
      );
      return gm.characterServices.library.sceneRevision;
    });
    await player.waitForFunction(
      ({ revision, observer }) =>
        window.gameManager?.playerApplication?.state?.sceneRevision >= revision &&
        window.gameManager.playerApplication.state.observerTokenId === observer,
      { revision, observer }
    );
    expect(
      await player.evaluate(() => JSON.stringify(window.gameManager.playerApplication.state))
    ).not.toContain('PRIVATE NEW CAVERN');
    await page.evaluate(async () => {
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(window.gameManager, { mapId: 'map-main' });
    });
    await page.evaluate(async () => {
      const { replaceCampaignDungeonInterior } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await replaceCampaignDungeonInterior(
        window.gameManager,
        {
          version: 1,
          floors: [{ id: 'floor', elevationFeet: 0 }],
          areas: [{ id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 }],
          connections: [
            {
              id: 'outside',
              kind: 'outside',
              ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }],
            },
          ],
        },
        { seed: 2, biomeKey: 'cavern', replaceInterior: true }
      );
    });
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      return (
        gm?.playerApplication?.state?.observerTokenId === null &&
        gm.campaignMapId === null &&
        gm.threeSceneManager.scene.visible === false &&
        gm.placedTokens.length === 0
      );
    });
    expect(
      await page.evaluate(
        (id) => window.gameManager.characterServices.library.get(id).name,
        fixture.sheetId
      )
    ).toBe('Replaced viewpoint');
  } finally {
    await context.close();
  }
});

test('automatic connected rooms honor different floor sizes', async ({ page }) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker
    .getByLabel('Campaign name', { exact: true })
    .fill('Playwright automatic floor sizes');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByLabel('Customize each floor size').check();
  await review.getByLabel('Floor 1 width (squares)').fill('5');
  await review.getByLabel('Floor 1 height (squares)').fill('5');
  await review.getByLabel('Floor 2 width (squares)').fill('8');
  await review.getByLabel('Floor 2 height (squares)').fill('6');
  await review.getByLabel('Chambers on floor 1').fill('1');
  await review.getByLabel('Chambers on floor 2').fill('3');
  await review.getByLabel('Automatic floor connector').selectOption('ladder');
  await review.getByRole('button', { name: 'Generate connected Cavern' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const plan = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].plan
  );
  expect(plan.floors.map(({ gridSize }) => gridSize)).toEqual([
    { cols: 5, rows: 5 },
    { cols: 8, rows: 6 },
  ]);
  for (const floor of plan.floors) {
    const areas = plan.areas.filter(({ floorId }) => floorId === floor.id);
    expect(Math.max(...areas.map(({ xFeet, widthFeet }) => xFeet + widthFeet))).toBe(
      floor.gridSize.cols * 5
    );
    expect(Math.max(...areas.map(({ zFeet, depthFeet }) => zFeet + depthFeet))).toBe(
      floor.gridSize.rows * 5
    );
  }
});

test('a DM can automatically generate a multi-floor castle interior', async ({ page }) => {
  const campaignName = 'Playwright castle interior';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.terrainEngine.setBiomeSeed(42);
    await gm.sceneAutosave.flush();
    await gm.characterServices.library.flush();
  });
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.locator('[data-biome-family="castle"]').click();
  await page.locator('label[for="biome-seed-lock"]').click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Castle' });
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByLabel('Rooms on floor 1').fill('2');
  await review.getByLabel('Rooms on floor 2').fill('1');
  await review.locator('button[type="submit"]').click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const scene = await page.evaluate(() => window.gameManager.campaignWorld.save());
  const layout = scene.interiorLayouts[0];
  const flight = layout.plan.connections.find(({ kind }) => kind === 'stairs');
  const lowerEnd = flight.ends.find(
    (end) => layout.plan.areas.find(({ id }) => id === end.areaId).floorId === 'floor-1'
  );
  const upperEnd = flight.ends.find((end) => end !== lowerEnd);
  const lowerMapId = layout.areas.find(({ areaId }) => areaId === lowerEnd.areaId).mapId;
  const upperMapId = layout.areas.find(({ areaId }) => areaId === upperEnd.areaId).mapId;
  expect(layout.connectorFixtureVersion).toBe(4);
  expect(
    scene.maps
      .find(({ id }) => id === lowerMapId)
      .terrain.geometry.volumes.some(({ id }) => id.includes(`:stairs:${flight.id}:step-`))
  ).toBe(true);
  expect(
    scene.maps
      .find(({ id }) => id === upperMapId)
      .terrain.geometry.volumes.some(
        ({ id, throughTerrain }) =>
          id === `${upperEnd.areaId}:stairs:opening:${flight.id}` && throughTerrain
      )
  ).toBe(true);
  expect(
    layout.plan.areas.filter((area) => area.floorId === 'floor-1' && area.kind === 'room')
  ).toHaveLength(2);
  expect(
    layout.plan.areas.filter((area) => area.floorId === 'floor-2' && area.kind === 'room')
  ).toHaveLength(1);
  expect(
    layout.areas.every(
      ({ mapId }) => scene.maps.find(({ id }) => id === mapId).terrain.biome === 'castle'
    )
  ).toBe(true);
  expect(
    layout.areas
      .flatMap(({ mapId }) => scene.maps.find(({ id }) => id === mapId).terrain.placeables)
      .some(
        ({ modelKey, gridOffsetX, gridOffsetY }) =>
          modelKey === 'source-dungeon-torch' && (gridOffsetX !== 0 || gridOffsetY !== 0)
      )
  ).toBe(true);
  const firstRoom = layout.plan.areas.find(({ id }) => id === 'room-1-1');
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const room = planner.locator('[data-area-id="room-1-1"] rect').first();
  const roomBox = await room.boundingBox();
  await page.mouse.click(roomBox.x + roomBox.width / 2, roomBox.y + roomBox.height / 2);
  const resize = planner.getByLabel('Resize room');
  await resize.scrollIntoViewIfNeeded();
  const handle = await resize.boundingBox();
  const { cellX } = await plannerGridMetrics(planner.getByLabel('Interior planning grid'));
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - cellX, handle.y + handle.height / 2);
  await page.mouse.up();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  const edited = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0]
  );
  expect(edited.plan.areas.find(({ id }) => id === 'room-1-1').widthFeet).toBe(
    firstRoom.widthFeet - 5
  );
  const lowerBox = await overview.locator(`[data-overview-map="${lowerMapId}"]`).boundingBox();
  await page.mouse.click(lowerBox.x + lowerBox.width / 2, lowerBox.y + lowerBox.height / 2);
  await page.waitForFunction((id) => window.gameManager.campaignMapId === id, lowerMapId);
  const passageId = layout.connections.find(
    ({ connectionId }) => connectionId === flight.id
  ).passageId;
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          !!window.gameManager.threeSceneManager.scene.getObjectByName(`LogicalPassageTop:${id}`),
        passageId
      )
    )
    .toBe(true);
});

test('a DM can generate a multi-floor ordinary building interior', async ({ page }) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright building interior');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.locator('[data-biome-family="settlement"]').click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Settlement' });
  await review.locator('[name="variant"]').selectOption('town');
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Interior dressing density').selectOption('dense');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByLabel('Rooms on floor 1').fill('1');
  await review.getByLabel('Rooms on floor 2').fill('1');
  await review.getByRole('button', { name: 'Generate connected Village / Town' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const scene = await page.evaluate(() => window.gameManager.campaignWorld.save());
  const layout = scene.interiorLayouts[0];
  expect(layout.plan.floors).toHaveLength(2);
  expect(layout.scenery.densityMultiplier).toBe(1.65);
  expect(
    layout.areas.every(
      ({ mapId }) => scene.maps.find(({ id }) => id === mapId).terrain.biome === 'town'
    )
  ).toBe(true);
});

test('a DM can automatically generate and reopen connected multi-floor caverns', async ({
  page,
}) => {
  const campaignName = 'Playwright planned caverns';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Grid width (squares)').fill('5');
  await review.getByLabel('Grid height (squares)').fill('5');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByLabel('Automatic floor connector').selectOption('ladder');
  await review.getByLabel('Chambers on floor 1').fill('1');
  await review.getByLabel('Chambers on floor 2').fill('6');
  await expect(review.locator('[data-field="cavernNetwork"]')).toBeHidden();
  await review.getByRole('button', { name: 'Generate connected Cavern' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const before = await page.evaluate(() => {
    const scene = window.gameManager.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return {
      plan: layout.plan,
      areas: layout.areas,
      terrain: layout.areas.map(({ mapId }) => scene.maps.find(({ id }) => id === mapId).terrain),
    };
  });
  expect(before.plan.areas.filter(({ floorId }) => floorId === 'floor-1')).toHaveLength(1);
  expect(before.plan.areas.filter(({ floorId }) => floorId === 'floor-2')).toHaveLength(6);
  expect(before.plan.connections.some(({ kind }) => kind === 'ladder')).toBe(true);
  expect(before.terrain.every(({ cavern }) => cavern?.version === 9)).toBe(true);
  expect(
    before.terrain
      .flatMap(({ placeables }) => placeables)
      .every(({ modelKey }) => modelKey !== 'source-dungeon-torch')
  ).toBe(true);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  const after = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].plan
  );
  expect(after).toEqual(before.plan);
  const upperArea = before.plan.areas.find(({ floorId }) => floorId === 'floor-2');
  const upperId = before.areas.find(({ areaId }) => areaId === upperArea.id).mapId;
  const camera = await page.evaluate(async (mapId) => {
    const gm = window.gameManager;
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    await changeCampaignView(gm, { mapId });
    const map = gm.campaignWorld.getMap(mapId);
    return {
      target: gm.threeSceneManager.getCameraTarget(),
      floor:
        map.terrain.heights[Math.floor(map.grid.rows / 2)][Math.floor(map.grid.cols / 2)] *
        map.terrain.worldElevationUnit,
    };
  }, upperId);
  expect(camera.target.y).toBeCloseTo(camera.floor);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  await expect(page.getByRole('dialog', { name: 'Interior layout planner' })).toBeVisible();
});

test('automatic cavern generation finds a physical ramp with offset endpoints', async ({
  page,
}) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright offset cavern ramp');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.terrainEngine.setBiomeSeed(1);
    await gm.sceneAutosave.flush();
    await gm.characterServices.library.flush();
  });
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.locator('#biome-seed-lock').evaluate((input) => {
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Grid width (squares)').fill('10');
  await review.getByLabel('Grid height (squares)').fill('10');
  await review.getByLabel('Number of floors').fill('2');
  await review.getByLabel('Automatic floor connector').selectOption('ramp');
  await review.getByLabel('Chambers on floor 1').fill('4');
  await review.getByLabel('Chambers on floor 2').fill('4');
  await review.getByLabel('Asset density').selectOption('dense');
  await review.getByRole('button', { name: 'Generate connected Cavern' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('2 floors');
  const scene = await page.evaluate(() => window.gameManager.campaignWorld.save());
  const layout = scene.interiorLayouts[0];
  const ramp = layout.plan.connections.find(({ kind }) => kind === 'ramp');
  const positions = ramp.ends.map((end) => {
    const area = layout.plan.areas.find(({ id }) => id === end.areaId);
    return [area.xFeet + end.xFeet, area.zFeet + end.zFeet];
  });
  expect(positions[0]).not.toEqual(positions[1]);
  expect(layout.scenery.densityMultiplier).toBe(1.65);
  const mapId = layout.areas.find(({ areaId }) => areaId === ramp.ends[0].areaId).mapId;
  expect(
    scene.maps
      .find(({ id }) => id === mapId)
      .terrain.geometry.volumes.some(({ id }) => id.includes(`:stairs:${ramp.id}:ramp`))
  ).toBe(true);
});

test('planned cavern scenery survives reopening and safely regenerates on layout edits', async ({
  page,
}) => {
  const campaignName = 'Playwright dressed cavern';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.terrainEngine.setBiomeSeed(42);
    await gm.sceneAutosave.flush();
    await gm.characterServices.library.flush();
  });
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.locator('#biome-seed-lock').evaluate((input) => {
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Chambers on floor 1').fill('1');
  await review.getByLabel('Asset density').selectOption('dense');
  await review.getByRole('button', { name: 'Generate connected Cavern' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Cavern');
  const before = await page.evaluate(() => {
    const scene = window.gameManager.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return { layout, map: scene.maps.find(({ id }) => id === layout.areas[0].mapId) };
  });
  expect(before.layout.scenery).toEqual({ densityMultiplier: 1.65, assetPack: 'standard' });
  expect(before.map.terrain.placeables.length).toBeGreaterThan(0);
  expect(
    before.map.terrain.placeables.every(({ modelKey }) => modelKey !== 'source-dungeon-torch')
  ).toBe(true);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const room = planner.locator('[data-area-id="chamber-1-1"] rect').first();
  const box = await room.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const resize = planner.getByLabel('Resize room');
  await resize.scrollIntoViewIfNeeded();
  const handle = await resize.boundingBox();
  const { cellX } = await plannerGridMetrics(planner.getByLabel('Interior planning grid'));
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - cellX, handle.y + handle.height / 2);
  await page.mouse.up();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  const after = await page.evaluate(() => {
    const scene = window.gameManager.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return { layout, map: scene.maps.find(({ id }) => id === layout.areas[0].mapId) };
  });
  expect(after.map.grid.cols).toBe(before.map.grid.cols - 1);
  expect(after.map.terrain.placeables.length).toBeGreaterThan(0);
  expect(after.layout.scenery).toEqual(before.layout.scenery);
});

test('a DM can manually generate a five-foot cavern chamber', async ({ page }) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright tiny cavern');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.locator('#biome-structures-toggle').uncheck();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('manual');
  await expect(review.getByLabel('Chambers on floor 1')).toHaveCount(0);
  await review.getByRole('button', { name: 'Plan Cavern' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const { box, cellX, cellZ } = await plannerGridMetrics(
    planner.getByLabel('Interior planning grid')
  );
  await page.mouse.move(box.x + cellX, box.y + cellZ);
  await page.mouse.down();
  await page.mouse.move(box.x + cellX * 2, box.y + cellZ * 2);
  await page.mouse.up();
  await page.mouse.click(box.x + cellX + 1, box.y + cellZ * 1.5, { button: 'right' });
  await planner.getByRole('button', { name: 'Connect selected wall outside' }).click();
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await page
    .getByRole('dialog', { name: 'Replace this map?' })
    .getByRole('button', { name: 'Replace map' })
    .click();
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Cavern');
  const map = await page.evaluate(() => {
    const scene = window.gameManager.campaignWorld.save();
    return scene.maps.find(({ id }) => id === scene.interiorLayouts[0].areas[0].mapId);
  });
  expect(map.grid).toMatchObject({ cols: 1, rows: 1, plannedInterior: true });
  expect(map.terrain.cavern.version).toBe(9);
  expect(map.terrain.geometry.volumes.filter(({ operation }) => operation === 'add')).toHaveLength(
    4
  );
  await page.waitForFunction(
    () => !!window.gameManager.threeSceneManager._boundaryWallCutaway,
    null,
    { timeout: 10000 }
  );
  const target = await page.evaluate(() => window.gameManager.threeSceneManager.getCameraTarget());
  expect(target.y).toBeCloseTo(map.terrain.heights[0][0] * map.terrain.worldElevationUnit);
});

test('a DM can click an inset cavern passage from both rooms without a creature', async ({
  page,
}) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright inset passage');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        {
          id: 'joined',
          floorId: 'floor',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 60,
          depthFeet: 45,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 40, depthFeet: 20 },
              { kind: 'rectangle', xFeet: 40, zFeet: 0, widthFeet: 20, depthFeet: 45 },
            ],
          },
        },
        { id: 'other', floorId: 'floor', xFeet: 0, zFeet: 30, widthFeet: 35, depthFeet: 15 },
      ],
      connections: [
        {
          id: 'notch',
          kind: 'passage',
          ends: [
            { areaId: 'joined', side: 'west', offsetFeet: 30, wallFeet: 40 },
            { areaId: 'other', side: 'east', offsetFeet: 0 },
          ],
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, {
      biomeKey: 'cavern',
      seed: 42,
      densityMultiplier: 0,
    });
    const layout = gm.campaignWorld.save().interiorLayouts[0];
    return {
      passage: layout.connections[0].passageId,
      first: layout.areas.find(({ areaId }) => areaId === 'joined').mapId,
      second: layout.areas.find(({ areaId }) => areaId === 'other').mapId,
    };
  });
  const popup = page.getByRole('dialog', { name: 'Traversal options' });
  const clickOpening = async (target, yaw) => {
    const point = await page.evaluate(
      ({ id, yaw: angle }) => {
        const gm = window.gameManager;
        const manager = gm.threeSceneManager;
        const opening = manager.scene.getObjectByName(`LogicalPassageOpeningHit:${id}`);
        if (!opening) throw new Error('The doorway has no click target');
        manager.scene.updateMatrixWorld(true);
        const world = new manager.three.Vector3().setFromMatrixPosition(opening.matrixWorld);
        manager.setCameraTarget(world.x, world.z, world.y);
        manager.setIsoAngles({ yaw: angle, pitch: 0.35 });
        manager.scene.updateMatrixWorld(true);
        manager.camera.updateMatrixWorld(true);
        const projected = world.project(manager.camera);
        const rect = manager.canvas.getBoundingClientRect();
        const x = Math.round(rect.left + ((projected.x + 1) * rect.width) / 2);
        const y = Math.round(rect.top + ((1 - projected.y) * rect.height) / 2);
        return { x, y };
      },
      { id: fixture.passage, yaw }
    );
    await page.mouse.click(point.x, point.y);
    await expect(popup).toBeVisible();
    await popup.getByRole('button', { name: 'View area' }).click();
    await page.waitForFunction(
      (id) =>
        window.gameManager.campaignMapId === id &&
        !window.gameManager.campaignMapTransition &&
        !window.gameManager.campaignViewBusy &&
        !window.gameManager.terrainRebuilder?._timer,
      target
    );
  };
  await clickOpening(fixture.second, 0);
  await clickOpening(fixture.first, Math.PI);
  expect(await page.evaluate(() => window.gameManager.placedTokens.length)).toBe(0);
});

test('the DM can browse through a locked door and ladder without a creature', async ({ page }) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright DM area navigation');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
        { id: 'b', floorId: 'lower', xFeet: 15, zFeet: 0, widthFeet: 10, depthFeet: 10 },
        { id: 'c', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 10 },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'a', side: 'east', offsetFeet: 0 },
            { areaId: 'b', side: 'west', offsetFeet: 0 },
          ],
        },
        {
          id: 'ladder',
          kind: 'ladder',
          ends: ['a', 'c'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, { seed: 1 });
    const layout = gm.campaignWorld.save().interiorLayouts[0];
    const doorId = layout.connections.find(({ connectionId }) => connectionId === 'door').passageId;
    await changeCampaignDoor(gm, doorId, { locked: true });
    return {
      doorId,
      ladderId: layout.connections.find(({ connectionId }) => connectionId === 'ladder').passageId,
      first: layout.areas.find(({ areaId }) => areaId === 'a').mapId,
      second: layout.areas.find(({ areaId }) => areaId === 'b').mapId,
      upper: layout.areas.find(({ areaId }) => areaId === 'c').mapId,
    };
  });
  const legend = page.locator('.interior-access-legend');
  await expect(legend).toBeHidden();
  await page.evaluate(() => window.gameManager.stateCoordinator.setViewMode('topdown'));
  await expect(legend).toBeVisible();
  expect(
    await page.evaluate(() => {
      const indicators = window.gameManager.threeSceneManager.scene
        .getObjectByName('LogicalPassageMarkers')
        .children.filter((child) => child.userData.accessIndicator);
      return indicators.length > 0 && indicators.every((child) => child.visible);
    })
  ).toBe(true);
  await legend.locator('summary').click();
  await expect(legend).not.toHaveAttribute('open', '');
  await page.evaluate(() => window.gameManager.stateCoordinator.setViewMode('isometric'));
  await expect(legend).toBeHidden();
  expect(
    await page.evaluate(() => {
      const indicators = window.gameManager.threeSceneManager.scene
        .getObjectByName('LogicalPassageMarkers')
        .children.filter((child) => child.userData.accessIndicator);
      return indicators.length > 0 && indicators.every((child) => !child.visible);
    })
  ).toBe(true);
  await page.locator('.campaign-map-controls summary').click();
  const popup = page.getByRole('dialog', { name: 'Traversal options' });
  const viewThrough = async (id, mapId) => {
    await page.locator(`[data-logical-passage="${id}"]`).click();
    await popup.getByRole('button', { name: 'View area' }).click();
    await page.waitForFunction((target) => window.gameManager.campaignMapId === target, mapId);
  };
  await viewThrough(fixture.doorId, fixture.second);
  await viewThrough(fixture.doorId, fixture.first);
  await viewThrough(fixture.ladderId, fixture.upper);
  expect(
    await page.evaluate((id) => {
      const gm = window.gameManager;
      const door = gm.campaignWorld.getLogicalPassages().find((entry) => entry.id === id);
      return { open: door.open, locked: door.locked, creatures: gm.placedTokens.length };
    }, fixture.doorId)
  ).toEqual({ open: false, locked: true, creatures: 0 });
});

test('a player sees authorized mixed-biome sight that follows doors and conditions', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright doorway sight');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () => window.gameManager?.sceneAutosave?.ready && !window.gameManager.sceneAutosave.dirty
  );
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
        {
          id: 'middle',
          floorId: 'floor',
          xFeet: 35,
          zFeet: 0,
          widthFeet: 20,
          depthFeet: 20,
          biomeKey: 'cavern',
        },
        {
          id: 'secret',
          name: 'PRIVATE ADJOINING ROOM',
          floorId: 'floor',
          xFeet: 70,
          zFeet: 0,
          widthFeet: 20,
          depthFeet: 20,
        },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'entry', side: 'east', offsetFeet: 5 },
            { areaId: 'middle', side: 'west', offsetFeet: 5 },
          ],
        },
        {
          id: 'far-door',
          kind: 'door',
          ends: [
            { areaId: 'middle', side: 'east', offsetFeet: 5 },
            { areaId: 'secret', side: 'west', offsetFeet: 5 },
          ],
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    const scene = gm.campaignWorld.save();
    const doorId = scene.interiorLayouts[0].connections[0].passageId;
    const farDoorId = scene.interiorLayouts[0].connections[1].passageId;
    const middleId = scene.interiorLayouts[0].areas[1].mapId;
    const roomId = scene.interiorLayouts[0].areas[2].mapId;
    const library = gm.characterServices.library;
    const characterId = await library.create('Doorway observer');
    const visibleId = await library.create('Visible inhabitant');
    await library.edit(characterId, { classId: 'wizard', level: 5 });
    const spellId = await library.add(characterId, 'spell:fire-bolt');
    await library.prepare(characterId, spellId, true);
    const areaSpellId = await library.add(characterId, 'spell:fireball');
    await library.prepare(characterId, areaSpellId, true);
    const pointSpellId = await library.add(characterId, 'spell:mage-hand');
    await library.prepare(characterId, pointSpellId, true);
    await library.flush();
    await changeCampaignView(gm, { mapId: roomId });
    await placeSavedCharacter(gm, visibleId, 1, 1, { appearance: 'mannequin' });
    await gm.placeableMeshPool.addPlaceable(
      {
        type: 'plant',
        modelKey: 'source-dungeon-torch',
        placeableId: 'source-dungeon-torch',
        generatedBiome: true,
        biomeKey: 'dungeon',
        biomeSeed: 42,
        gridX: 0,
        gridY: 1,
        heightOffset: 0.05,
        persistedScale: { x: 0.12, y: 0.12, z: 0.12 },
      },
      { strict: true }
    );
    await gm.sceneAutosave.flush();
    await changeCampaignView(gm, { mapId: middleId });
    await gm.placeableMeshPool.addPlaceable(
      {
        type: 'rock',
        modelKey: 'source-cave-stalagmite',
        placeableId: 'source-cave-stalagmite',
        generatedBiome: true,
        biomeKey: 'cavern',
        biomeSeed: 42,
        gridX: 0,
        gridY: 2,
        persistedScale: { x: 1.3, y: 1.3, z: 1.3 },
      },
      { strict: true }
    );
    await gm.sceneAutosave.flush();
    await changeCampaignView(gm, { mapId: 'map-main' });
    await placeSavedCharacter(gm, characterId, 3, 1, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    await changeCampaignDoor(gm, doorId, { open: true });
    await changeCampaignDoor(gm, farDoorId, { open: true });
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Doorway player' },
    ]);
    await library.store.sessionCall('assignCharacter', [
      gm.campaign.id,
      invitation.id,
      characterId,
      true,
    ]);
    return {
      invite: invitation.invite,
      doorId,
      farDoorId,
      middleId,
      roomId,
      characterId,
      visibleId,
      spellId,
      areaSpellId,
      pointSpellId,
    };
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await playerContext.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`);
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      const sight = gm?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight');
      return (
        gm?.playerApplication?.state?.observerTokenId &&
        sight?.children.some(
          (child) => child.isMesh && child.geometry.getAttribute('position').count > 0
        ) &&
        sight.children.some((child) => child.isSprite)
      );
    });
    const state = await player.evaluate(() => {
      const { publicScene, maps, records } = window.gameManager.playerApplication.state;
      return JSON.stringify({ publicScene, maps, records });
    });
    expect(
      await player.evaluate(() => !!window.gameManager.threeSceneManager._boundaryWallCutaway)
    ).toBe(true);
    expect(state).not.toContain(fixture.roomId);
    expect(state).not.toContain(fixture.middleId);
    expect(state).not.toContain('PRIVATE ADJOINING ROOM');
    const targetId = await player.evaluate(
      () =>
        window.gameManager.playerApplication.state.publicScene.glimpses
          .flatMap(({ actors }) => actors)
          .find(({ name }) => name === 'Visible inhabitant').id
    );
    await player.waitForFunction(
      (id) =>
        window.gameManager?.threeSceneManager?.scene
          .getObjectByName('AuthorizedLogicalActors')
          ?.getObjectByName(`Token3D:${id}`)?.userData.__tt3DToken === true,
      targetId
    );
    await player.waitForFunction(
      () =>
        window.gameManager?.threeSceneManager?.scene
          .getObjectByName('AuthorizedLogicalScenery')
          ?.getObjectByName('Placeables:source-dungeon-torch')?.count > 0
    );
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      const entry = gm?.playerApplication?.state?.publicScene?.glimpses
        ?.flatMap(({ scenery }) => scenery || [])
        .find(({ modelKey }) => modelKey === 'source-cave-stalagmite');
      return (
        entry?.mask &&
        gm.threeSceneManager.scene
          .getObjectByName('AuthorizedLogicalScenery')
          ?.getObjectByName('PartialLogicalScenery')
      );
    });
    await player.evaluate(() => window.gameManager.threeSceneManager.setZoom(0.000001));
    await player.waitForFunction(
      () =>
        Math.abs(
          window.gameManager.threeSceneManager._zoom -
            window.gameManager.threeSceneManager._targetZoom
        ) < 0.001
    );
    const framing = await player.evaluate((id) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const mesh = manager.scene.getObjectByName(`Token3D:${id}`);
      manager.scene.updateMatrixWorld(true);
      manager.camera.updateMatrixWorld(true);
      const point = new manager.three.Vector3().setFromMatrixPosition(mesh.matrixWorld);
      point.y += gm.spatial.tileWorldSize * 0.5;
      point.project(manager.camera);
      return {
        x: point.x,
        y: point.y,
        z: point.z,
        zoom: manager.getMinimumZoom(),
        target: manager.getCameraTarget(),
        observer: gm.placedTokens.find(
          ({ id: tokenId }) => tokenId === gm.playerApplication.state.observerTokenId
        ).world,
      };
    }, targetId);
    expect(framing.zoom).toBeLessThan(0.35);
    expect(Math.abs(framing.x)).toBeLessThan(1);
    expect(Math.abs(framing.y)).toBeLessThan(1);
    expect(Math.abs(framing.z)).toBeLessThan(1);
    expect(framing.target).toEqual(framing.observer);
    await player.evaluate((spellId) => {
      const gm = window.gameManager;
      const snapshot = gm.playerApplication.state;
      const token = gm.placedTokens.find(({ id }) => id === snapshot.observerTokenId);
      const action = snapshot.gameplay.ownedTokens[0].availableActions.find(
        ({ id }) => id === `spell:${spellId}`
      );
      if (!action) throw new Error('The host did not offer the connected-room attack');
      window.connectedTargetChoice = gm.playerInput.targeting.choose(token, action);
    }, fixture.spellId);
    const targeting = player.getByRole('dialog', { name: 'Choose targets' });
    const target = targeting.getByRole('button', { name: 'Visible inhabitant' });
    const markerPoint = await player.evaluate((id) => {
      const manager = window.gameManager.threeSceneManager;
      const marker = manager.scene
        .getObjectByName('AuthorizedLogicalSight')
        .children.find((child) => child.userData.logicalTargetId === id);
      manager.scene.updateMatrixWorld(true);
      manager.camera.updateMatrixWorld(true);
      const point = new manager.three.Vector3().setFromMatrixPosition(marker.matrixWorld);
      point.project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      return {
        x: rect.left + ((point.x + 1) * rect.width) / 2,
        y: rect.top + ((1 - point.y) * rect.height) / 2,
      };
    }, targetId);
    await player.mouse.click(markerPoint.x, markerPoint.y);
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await targeting.getByRole('button', { name: 'Confirm targets and ask host' }).click();
    expect(await player.evaluate(() => window.connectedTargetChoice)).toMatchObject({
      targeting: { targets: [{ tokenId: targetId, count: 1 }] },
    });
    const floors = {};
    for (const connectedOrigin of [false, true]) {
      await player.evaluate((spellId) => {
        const gm = window.gameManager;
        const state = gm.playerApplication.state;
        const token = gm.placedTokens.find(({ id }) => id === state.observerTokenId);
        const action = state.gameplay.ownedTokens[0].availableActions.find(
          ({ id }) => id === `spell:${spellId}`
        );
        if (!action) throw new Error('The host did not offer the area spell');
        window.areaTargetChoice = gm.playerInput.targeting.choose(token, action, { slotLevel: 3 });
      }, fixture.areaSpellId);
      const floor = await player.evaluate((connected) => {
        const gm = window.gameManager;
        const manager = gm.threeSceneManager;
        const { three, camera, canvas, scene } = manager;
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        const rect = canvas.getBoundingClientRect();
        const points = [];
        if (connected) {
          const group = scene.getObjectByName('AuthorizedLogicalSight');
          for (const mesh of group.children) {
            if (!mesh.userData.authorizedLogicalTerrain) continue;
            const positions = mesh.geometry.getAttribute('position');
            for (let index = 0; index + 2 < positions.count; index += 3) {
              const a = new three.Vector3().fromBufferAttribute(positions, index);
              const b = new three.Vector3().fromBufferAttribute(positions, index + 1);
              const c = new three.Vector3().fromBufferAttribute(positions, index + 2);
              const normal = new three.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
              if (normal.y <= 1e-8) continue;
              points.push(a.multiplyScalar(0.2).addScaledVector(b, 0.3).addScaledVector(c, 0.5));
            }
          }
        } else {
          for (let z = 0.5; z < gm.rows; z++)
            for (let x = 0.5; x < gm.cols; x++) points.push(new three.Vector3(x, 0, z));
        }
        for (const point of points) {
          const projected = point.clone().project(camera);
          const x = Math.round(rect.left + ((projected.x + 1) * rect.width) / 2);
          const y = Math.round(rect.top + ((1 - projected.y) * rect.height) / 2);
          if (document.elementFromPoint(x, y) !== canvas) continue;
          const picked = gm.pickingService.pickAreaGroundSync(x, y, canvas);
          if (!picked?.world || !!picked.connectedOrigin !== connected) continue;
          if (!connected && (!picked.grid || (picked.surface && picked.surface.kind !== 'floor')))
            continue;
          return {
            x,
            y,
            origin: gm.campaignWorld.toCampaignPosition(gm.campaignMapId, picked.world),
          };
        }
        throw new Error('A clickable authorized floor was not visible');
      }, connectedOrigin);
      await player.mouse.click(floor.x, floor.y);
      await targeting.getByRole('button', { name: 'Confirm targets and ask host' }).click();
      const choice = await player.evaluate(() => window.areaTargetChoice);
      expect(choice.targeting.origin).toEqual(floor.origin);
      expect(choice.targeting.connectedOrigin === true).toBe(connectedOrigin);
      expect(JSON.stringify(choice)).not.toContain(fixture.roomId);
      expect(JSON.stringify(choice)).not.toContain(fixture.middleId);
      floors[connectedOrigin ? 'connected' : 'local'] = floor;
    }
    await player.evaluate((spellId) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      window.pointEffectCast = gm.playerInput.useAction(token, `spell:${spellId}`);
    }, fixture.pointSpellId);
    await player.mouse.click(floors.connected.x, floors.connected.y);
    await targeting.getByRole('button', { name: 'Confirm targets and ask host' }).click();
    expect((await player.evaluate(() => window.pointEffectCast)).outcome).toBe('applied');
    const movement = await player.evaluate(() => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      const action = gm.playerApplication.state.gameplay.ownedTokens[0].availableActions.find(
        ({ label }) => label === 'Move Mage Hand'
      );
      if (!action) throw new Error('The visible connected-room effect is unavailable');
      window.pointEffectMove = gm.playerInput.useAction(token, action.id);
      return action;
    });
    expect(movement.effectOrigin).toEqual(floors.connected.origin);
    expect(movement).not.toHaveProperty('effectSnapshot');
    expect(JSON.stringify(movement)).not.toContain(fixture.middleId);
    await player.mouse.click(floors.local.x, floors.local.y);
    await targeting.getByRole('button', { name: 'Confirm targets and ask host' }).click();
    expect((await player.evaluate(() => window.pointEffectMove)).outcome).toBe('applied');
    await page.evaluate(async (id) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { conditions: ['prone'] });
      await library.flush();
    }, fixture.visibleId);
    await player.waitForFunction((id) => {
      const runtime = window.gameManager?.publicPlayerPresentation;
      const entry = [...(runtime?.logicalActors.values() || [])].find(
        ({ token }) => token.id === id
      );
      return entry?.token.conditions.includes('prone');
    }, targetId);
    await page.evaluate(async (id) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { conditions: ['invisible'] });
      await library.flush();
    }, fixture.visibleId);
    await player.waitForFunction(() => {
      const sight =
        window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight');
      return sight && !sight.children.some((child) => child.isSprite);
    });
    expect(
      await player.evaluate(
        () =>
          !!window.gameManager.threeSceneManager.scene.getObjectByName('AuthorizedLogicalActors')
      )
    ).toBe(false);
    expect(
      await player.evaluate(() => JSON.stringify(window.gameManager.playerApplication.state))
    ).not.toContain('Visible inhabitant');
    await page.evaluate(async (id) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { conditions: ['blinded'] });
      await library.flush();
    }, fixture.characterId);
    await player.waitForFunction(
      () => !window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight')
    );
    await page.evaluate(async ({ characterId, visibleId }) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(characterId, { conditions: [] });
      await library.edit(visibleId, { conditions: [] });
      await library.flush();
    }, fixture);
    await player.waitForFunction(() =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('AuthorizedLogicalSight')
        ?.children.some((child) => child.isSprite)
    );
    await page.evaluate(async (doorId) => {
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      await changeCampaignDoor(window.gameManager, doorId, { open: false });
    }, fixture.farDoorId);
    await player.waitForFunction(() => {
      const sight =
        window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight');
      return sight && !sight.children.some((child) => child.isSprite);
    });
    await player.waitForFunction(() => {
      const scenery = window.gameManager?.threeSceneManager?.scene.getObjectByName(
        'AuthorizedLogicalScenery'
      );
      return (
        scenery?.getObjectByName('PartialLogicalScenery') &&
        !scenery.getObjectByName('Placeables:source-dungeon-torch')
      );
    });
    await page.evaluate(async (doorId) => {
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      await changeCampaignDoor(window.gameManager, doorId, { open: false });
    }, fixture.doorId);
    await player.waitForFunction(
      () => !window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight')
    );
    await player.waitForFunction(
      () =>
        !window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalScenery')
    );
    await player.waitForFunction(
      (id) => !!window.gameManager?.threeSceneManager?.scene.getObjectByName(`LogicalDoor:${id}`),
      fixture.doorId
    );
  } finally {
    await playerContext.close();
  }
});

test('a player can pick and walk on a generated ramp', async ({ page, browser }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright physical ramp');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await replaceCampaignDungeonInterior(
      gm,
      {
        version: 1,
        floors: [
          { id: 'lower', elevationFeet: 0 },
          { id: 'upper', elevationFeet: 10 },
        ],
        areas: [
          { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
          { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
        ],
        connections: [
          {
            id: 'ramp',
            kind: 'ramp',
            downDirection: 'north',
            ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 30 })),
          },
        ],
      },
      { seed: 1, densityMultiplier: 1.65, assetPack: 'standard' }
    );
    const library = gm.characterServices.library;
    const id = await library.create('Ramp explorer');
    await library.edit(id, { speed: 80 });
    await library.flush();
    const layout = gm.campaignWorld.save().interiorLayouts[0];
    const flight = gm.campaignWorld.getPlannedStairLayout(layout.connections[0].passageId);
    await placeSavedCharacter(
      gm,
      id,
      Math.floor(flight.lowerPath[0].x / 5),
      Math.floor(flight.lowerPath[0].z / 5),
      { appearance: 'mannequin' }
    );
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Ramp player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await context.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      return (
        gm?.playerApplication?.state?.observerTokenId &&
        gm?.publicPlayerPresentation?.revision >= 0 &&
        gm?.threeSceneManager?.scene.visible &&
        gm.placedTokens.some(({ id }) => id === gm.playerApplication.state.observerTokenId) &&
        gm?.campaignWorld?.getPlannedStairNavigationPoints?.(gm.campaignMapId).length &&
        gm?.threeSceneManager?.scene.getObjectByName('TerrainMesh')
      );
    });
    const lowerLanding = await player.evaluate(() => {
      const gm = window.gameManager;
      const passage = gm.campaignWorld.getLogicalPassages(gm.campaignMapId)[0];
      return {
        x: ((passage.xFeet + 2.5) * gm.spatial.tileWorldSize) / 5,
        z: ((passage.zFeet + 2.5) * gm.spatial.tileWorldSize) / 5,
      };
    });
    await expect(player.locator('.interior-access-legend')).toHaveCount(0);
    for (const height of [5, 8.75]) {
      const hit = await player.evaluate((height) => {
        const gm = window.gameManager;
        const manager = gm.threeSceneManager;
        const point = gm.campaignWorld
          .getPlannedStairNavigationPoints(gm.campaignMapId)
          .find((entry) => Math.abs(entry.y - height) < 1e-5);
        const position = new manager.three.Vector3(point.x / 5, point.y / 5, point.z / 5);
        manager.setTopDownView(true);
        gm.terrainRebuilder.refreshLogicalPassageMarkers();
        manager.camera.position.set(position.x, position.y + 30, position.z);
        manager.camera.lookAt(position);
        manager.camera.updateMatrixWorld(true);
        manager.scene.updateMatrixWorld(true);
        const projected = position.clone().project(manager.camera);
        const rect = manager.canvas.getBoundingClientRect();
        return gm.pickingService.pickGroundSync(
          rect.left + ((projected.x + 1) * rect.width) / 2,
          rect.top + ((1 - projected.y) * rect.height) / 2,
          manager.canvas
        );
      }, height);
      expect(hit, JSON.stringify(hit)).toMatchObject({
        surface: { kind: 'floor', walkableRamp: true },
      });
      await player.evaluate(async (hit) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(
          ({ id }) => id === gm.playerApplication.state.observerTokenId
        );
        await gm.playerInput.requestMove(token, {
          gridX: hit.grid.gx,
          gridY: hit.grid.gy,
          wallSurface: hit.surface,
        });
      }, hit);
      await player.waitForFunction((height) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find(
          ({ id }) => id === gm.playerApplication?.state?.observerTokenId
        );
        return (
          token &&
          Math.abs(token.world.y * 5 - height) < 0.01 &&
          !gm.token3DAdapter.isMovementInProgress(token)
        );
      }, height);
    }
    expect(
      await player.evaluate(() => {
        const indicators = window.gameManager.threeSceneManager.scene
          .getObjectByName('LogicalPassageMarkers')
          .children.filter((child) => child.userData.accessIndicator);
        return indicators.length > 0 && indicators.every((child) => !child.visible);
      })
    ).toBe(true);
    const marker = await player.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const passage = gm.campaignWorld.getLogicalPassages(gm.campaignMapId)[0];
      const top = manager.scene.getObjectByName(`LogicalPassageTop:${passage.id}`);
      top.updateWorldMatrix(true, false);
      manager.camera.updateMatrixWorld(true);
      const point = top.getWorldPosition(new manager.three.Vector3()).project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      return {
        x: rect.left + ((point.x + 1) * rect.width) / 2,
        y: rect.top + ((1 - point.y) * rect.height) / 2,
        mapId: gm.campaignMapId,
      };
    });
    await player.mouse.click(marker.x, marker.y);
    const popup = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(popup.getByRole('button', { name: 'Use (10 ft)' })).toBeVisible();
    await popup.getByRole('button', { name: 'Use (10 ft)' }).click();
    await player.waitForFunction(
      (mapId) => window.gameManager?.campaignMapId !== mapId,
      marker.mapId
    );
    await player.waitForFunction(() =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('InteriorStairPreview')
        ?.children.some((child) => child.geometry.getAttribute('position').count > 0)
    );
    expect(
      await player.evaluate(
        (lowerId) =>
          JSON.stringify(window.gameManager.playerApplication.state.publicScene.assets).includes(
            lowerId
          ),
        marker.mapId
      )
    ).toBe(false);
    await player.waitForFunction(() =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('AuthorizedLogicalSight')
        ?.children.some((child) => child.isMesh)
    );
    await player.getByRole('tab', { name: /Settings/ }).click();
    await player.locator('[data-player-passage]').click();
    await expect(popup.locator('[data-travel-confirm]')).toBeEnabled();
    await popup.locator('[data-travel-confirm]').click();
    await player.waitForFunction(
      (mapId) => window.gameManager?.campaignMapId === mapId,
      marker.mapId
    );
    const returned = await player.evaluate(() => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      return { x: token.world.x, z: token.world.z };
    });
    expect(returned.x).toBeCloseTo(lowerLanding.x);
    expect(returned.z).toBeCloseTo(lowerLanding.z);
  } finally {
    await context.close();
  }
});

test('a player sees only authorized content through a physical shaft', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright shaft sight');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () => window.gameManager?.sceneAutosave?.ready && !window.gameManager.sceneAutosave.dirty
  );
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        {
          id: 'a',
          name: 'PRIVATE LOWER FLOOR',
          floorId: 'lower',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 15,
          depthFeet: 15,
        },
        { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
      ],
      connections: [
        {
          id: 'shaft',
          kind: 'rope',
          ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    const scene = gm.campaignWorld.save();
    const lowerId = scene.interiorLayouts[0].areas[0].mapId;
    const upperId = scene.interiorLayouts[0].areas[1].mapId;
    const hole = scene.maps
      .find(({ id }) => id === upperId)
      .terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
    const library = gm.characterServices.library;
    const observerId = await library.create('Shaft observer');
    const visibleId = await library.create('Visible shaft inhabitant');
    await library.edit(observerId, { fallTraits: { flySpeed: 60, hover: true } });
    await library.edit(visibleId, { notes: 'PRIVATE SHAFT NOTES' });
    await library.flush();
    await placeSavedCharacter(gm, visibleId, 1, 1, { appearance: 'mannequin' });
    const target = gm.placedTokens.find(({ characterSheetId }) => characterSheetId === visibleId);
    await gm.token3DAdapter.restoreStablePlacement(target, {
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x, y: 0, z } },
    });
    gm.sceneAutosave.changed('shaft sight fixture');
    await gm.sceneAutosave.flush();
    await changeCampaignView(gm, { mapId: upperId });
    await placeSavedCharacter(gm, observerId, 1, 1, { appearance: 'mannequin' });
    const observer = gm.placedTokens.find(
      ({ characterSheetId }) => characterSheetId === observerId
    );
    await gm.token3DAdapter.restoreStablePlacement(observer, {
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'flight', world: { x, y: 1, z } },
    });
    gm.sceneAutosave.changed('flying shaft observer');
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Shaft player' },
    ]);
    await library.store.sessionCall('assignCharacter', [
      gm.campaign.id,
      invitation.id,
      observerId,
      true,
    ]);
    return { invite: invitation.invite, lowerId, observerId, visibleId };
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await playerContext.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`);
    await player.waitForFunction(() => {
      const sight =
        window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight');
      return (
        sight?.children.some(
          (child) => child.isMesh && child.geometry.getAttribute('position').count > 0
        ) && sight.children.some((child) => child.isSprite && child.position.y < 0)
      );
    });
    const state = await player.evaluate(() => {
      const { publicScene, maps, records } = window.gameManager.playerApplication.state;
      return JSON.stringify({ publicScene, maps, records });
    });
    const flight = await player.evaluate(() => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      return {
        placement: gm.token3DAdapter.getStablePlacement(token),
        status: gm.token3DAdapter.getFlightStatus(token),
        ground: gm.token3DAdapter.getTokenGroundPosition(token),
      };
    });
    expect(flight.placement.pose.kind).toBe('flight');
    expect(flight.status.heightFeet).toBeNull();
    expect(flight.ground).toBeNull();
    expect(state).toContain('Visible shaft inhabitant');
    expect(state).not.toContain(fixture.lowerId);
    expect(state).not.toContain('PRIVATE LOWER FLOOR');
    expect(state).not.toContain('PRIVATE SHAFT NOTES');
    await player.evaluate(async () => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      await gm.playerInput.applyRadial(token, 'flight-lower-10');
    });
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      const token = gm?.placedTokens.find(
        ({ id }) => id === gm.playerApplication?.state?.observerTokenId
      );
      return (
        token &&
        Math.abs(token.world.y + 1) < 1e-5 &&
        !gm.token3DAdapter.isMovementInProgress(token)
      );
    });
    expect(
      await player.evaluate(
        () =>
          window.gameManager.playerApplication.state.publicScene.glimpses?.flatMap(({ actors }) =>
            actors.map(({ name }) => name)
          ) || []
      )
    ).toContain('Visible shaft inhabitant');
    expect(
      await player.evaluate(() =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('AuthorizedLogicalSight')
          ?.children.some((child) => child.isSprite)
      )
    ).toBe(true);
    await player.reload();
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      const token = gm?.placedTokens.find(
        ({ id }) => id === gm.playerApplication?.state?.observerTokenId
      );
      return (
        token &&
        Math.abs(token.world.y + 1) < 1e-5 &&
        gm.threeSceneManager.scene
          .getObjectByName('AuthorizedLogicalSight')
          ?.children.some((child) => child.isSprite)
      );
    });
    expect(
      await player.evaluate(() => {
        const { publicScene, maps } = window.gameManager.playerApplication.state;
        return JSON.stringify({ publicScene, maps });
      })
    ).not.toContain(fixture.lowerId);
    await player.evaluate(async () => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      await gm.playerInput.applyRadial(token, 'flight-raise-10');
    });
    await player.waitForFunction(() => {
      const gm = window.gameManager;
      const token = gm?.placedTokens.find(
        ({ id }) => id === gm.playerApplication?.state?.observerTokenId
      );
      return (
        token &&
        Math.abs(token.world.y - 1) < 1e-5 &&
        !gm.token3DAdapter.isMovementInProgress(token)
      );
    });
    await page.evaluate(async (id) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { conditions: ['invisible'] });
      await library.flush();
    }, fixture.visibleId);
    await player.waitForFunction(() => {
      const sight =
        window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight');
      return sight && !sight.children.some((child) => child.isSprite);
    });
    expect(
      await player.evaluate(() =>
        JSON.stringify(window.gameManager.playerApplication.state.publicScene)
      )
    ).not.toContain('Visible shaft inhabitant');
    await page.evaluate(async (id) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { conditions: ['blinded'] });
      await library.flush();
    }, fixture.observerId);
    await player.waitForFunction(
      () => !window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalSight')
    );
  } finally {
    await playerContext.close();
  }
});

test('a physical trap door updates both host and player views and survives reopening', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright physical hatch');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () => window.gameManager?.sceneAutosave?.ready && !window.gameManager.sceneAutosave.dirty
  );
  const fixture = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        {
          id: 'a',
          name: 'PRIVATE HATCH FLOOR',
          floorId: 'lower',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 15,
          depthFeet: 15,
        },
        { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
      ],
      connections: [
        {
          id: 'hatch',
          kind: 'trap-door',
          ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    const scene = gm.campaignWorld.save();
    const lowerId = scene.interiorLayouts[0].areas[0].mapId;
    const upperId = scene.interiorLayouts[0].areas[1].mapId;
    const hatchId = scene.interiorLayouts[0].connections[0].passageId;
    const hole = scene.maps
      .find(({ id }) => id === upperId)
      .terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
    const library = gm.characterServices.library;
    const observerId = await library.create('Hatch observer');
    const targetId = await library.create('Visible hatch inhabitant');
    await library.edit(targetId, { notes: 'PRIVATE HATCH NOTES' });
    await library.flush();
    await placeSavedCharacter(gm, targetId, 1, 1, { appearance: 'mannequin' });
    const target = gm.placedTokens.find(({ characterSheetId }) => characterSheetId === targetId);
    await gm.token3DAdapter.restoreStablePlacement(target, {
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x, y: 0, z } },
    });
    gm.sceneAutosave.changed('hatch sight fixture');
    await gm.sceneAutosave.flush();
    await changeCampaignView(gm, { mapId: upperId });
    await placeSavedCharacter(gm, observerId, 1, 1, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Hatch player' },
    ]);
    await library.store.sessionCall('assignCharacter', [
      gm.campaign.id,
      invitation.id,
      observerId,
      true,
    ]);
    return { invite: invitation.invite, lowerId, hatchId };
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await playerContext.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`);
    await player.waitForFunction(() => window.gameManager?.playerApplication?.state?.publicScene);
    await player.getByRole('tab', { name: /Settings/ }).click();
    const open = player.getByRole('button', { name: 'Open Trap door' });
    await expect(open).toBeEnabled();
    const initial = await player.evaluate(() =>
      JSON.stringify(window.gameManager.playerApplication.state.publicScene)
    );
    expect(initial).not.toContain('Visible hatch inhabitant');
    expect(initial).not.toContain(fixture.lowerId);
    expect(initial).not.toContain('PRIVATE HATCH FLOOR');
    expect(initial).not.toContain('PRIVATE HATCH NOTES');
    await expect
      .poll(() =>
        player.evaluate(
          (id) =>
            !!window.gameManager.threeSceneManager.scene.getObjectByName(`LogicalHatch:${id}`),
          fixture.hatchId
        )
      )
      .toBe(true);
    await open.click();
    await expect(player.getByRole('button', { name: 'Close Trap door' })).toBeEnabled();
    await page.waitForFunction(
      (id) =>
        window.gameManager.campaignWorld.getLogicalPassages().find((entry) => entry.id === id)
          ?.open,
      fixture.hatchId
    );
    await player.waitForFunction(() =>
      window.gameManager.playerApplication.state.publicScene.glimpses?.some(({ actors }) =>
        actors.some(({ name }) => name === 'Visible hatch inhabitant')
      )
    );
    expect(
      await player.evaluate(
        (id) => !!window.gameManager.threeSceneManager.scene.getObjectByName(`LogicalHatch:${id}`),
        fixture.hatchId
      )
    ).toBe(false);
    await page.evaluate(async (id) => {
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      await changeCampaignDoor(window.gameManager, id, { open: false });
    }, fixture.hatchId);
    await expect(player.getByRole('button', { name: 'Open Trap door' })).toBeEnabled();
    await player.waitForFunction(
      () =>
        !window.gameManager.playerApplication.state.publicScene.glimpses?.some(({ actors }) =>
          actors.some(({ name }) => name === 'Visible hatch inhabitant')
        )
    );
    await player.reload();
    await player.getByRole('tab', { name: /Settings/ }).click();
    await expect(player.getByRole('button', { name: 'Open Trap door' })).toBeEnabled();
    const restored = await player.evaluate(() =>
      JSON.stringify(window.gameManager.playerApplication.state.publicScene)
    );
    expect(restored).not.toContain('Visible hatch inhabitant');
    expect(restored).not.toContain(fixture.lowerId);
    expect(restored).not.toContain('PRIVATE HATCH NOTES');
  } finally {
    await playerContext.close();
  }
});

test('a planned five-foot room renders and survives campaign reopening', async ({ page }) => {
  const campaignName = 'Playwright five-foot interior';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const rendered = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    await gm.sceneAutosave.flush();
    await library.flush();
    const { captureCampaignScene } = await import('/src/campaigns/SceneWorld.js');
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        {
          id: 'room',
          name: 'Five-foot room',
          floorId: 'floor',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 5,
          depthFeet: 5,
        },
        {
          id: 'second',
          name: 'Second room',
          floorId: 'floor',
          xFeet: 20,
          zFeet: 10,
          widthFeet: 5,
          depthFeet: 5,
        },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'room', side: 'east', offsetFeet: 0 },
            { areaId: 'second', side: 'west', offsetFeet: 0 },
          ],
        },
        { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'west', offsetFeet: 0 }] },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, { seed: 42 });
    await gm.sceneAutosave.flush();
    const mesh = gm.terrainRebuilder.rebuild();
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    const captured = await captureCampaignScene(gm, library);
    return {
      cols: gm.cols,
      rows: gm.rows,
      width: bounds.max.x - bounds.min.x,
      depth: bounds.max.z - bounds.min.z,
      grid: captured.maps.find(({ id }) => id === gm.campaignMapId).grid,
      plan: captured.interiorLayouts[0].plan,
    };
  });
  expect(rendered).toMatchObject({
    cols: 1,
    rows: 1,
    width: 1,
    depth: 1,
    grid: { cols: 1, rows: 1, plannedInterior: true },
    plan: {
      areas: [
        { id: 'room', widthFeet: 5, depthFeet: 5 },
        { id: 'second', widthFeet: 5, depthFeet: 5 },
      ],
    },
  });
  await page.reload();
  const reopened = page.getByRole('dialog', { name: 'Choose your campaign' });
  await reopened
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  expect(await page.evaluate(() => [window.gameManager.cols, window.gameManager.rows])).toEqual([
    1, 1,
  ]);
  expect(
    await page.evaluate(
      () => window.gameManager.campaignWorld.save().interiorLayouts[0].plan.areas[0].name
    )
  ).toBe('Five-foot room');
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await overview.getByRole('button', { name: 'Edit interior layout' }).click();
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  const { cellX } = await plannerGridMetrics(planner.getByLabel('Interior planning grid'));
  const secondRoom = planner.locator('[data-area-id="second"]');
  const roomBox = await secondRoom.locator('rect').first().boundingBox();
  await page.mouse.move(roomBox.x + roomBox.width / 2, roomBox.y + roomBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(roomBox.x + roomBox.width / 2 + cellX, roomBox.y + roomBox.height / 2);
  await page.mouse.up();
  const handle = await planner.getByLabel('Resize room').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + cellX, handle.y + handle.height / 2);
  await page.mouse.up();
  const firstRoomBox = await planner.locator('[data-area-id="room"] rect').first().boundingBox();
  const movedRoomBox = await planner.locator('[data-area-id="second"] rect').first().boundingBox();
  await page.mouse.click(
    firstRoomBox.x + firstRoomBox.width / 2,
    firstRoomBox.y + firstRoomBox.height - 1,
    {
      button: 'right',
    }
  );
  await page.mouse.click(movedRoomBox.x + cellX / 2, movedRoomBox.y + 1, { button: 'right' });
  await planner.getByRole('button', { name: 'Use interior plan' }).click();
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.');
  const edited = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].plan
  );
  expect(edited.areas[1]).toMatchObject({ xFeet: 25, zFeet: 10, widthFeet: 10, depthFeet: 5 });
  expect(edited.connections.map(({ kind }) => kind)).toEqual(['door', 'outside', 'passage']);
  const secondId = await page.evaluate(
    () => window.gameManager.campaignWorld.save().interiorLayouts[0].areas[1].mapId
  );
  await expect(overview.locator('[data-overview-map]')).toHaveCount(2);
  const positions = await overview.locator('[data-overview-map]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const matrix = node.transform.baseVal.consolidate().matrix;
      return { id: node.dataset.overviewMap, x: matrix.e, y: matrix.f };
    })
  );
  const first = positions.find(({ id }) => id === 'map-main');
  const second = positions.find(({ id }) => id === secondId);
  expect([second.x - first.x, second.y - first.y]).toEqual([50, 20]);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1
  );
  const savedEdit = await page.evaluate(() => {
    const scene = window.gameManager.campaignWorld.save();
    const layout = scene.interiorLayouts[0];
    return {
      area: layout.plan.areas[1],
      kinds: layout.plan.connections.map(({ kind }) => kind),
      grid: scene.maps.find(({ id }) => id === layout.areas[1].mapId).grid,
    };
  });
  expect(savedEdit).toMatchObject({
    area: { xFeet: 25, zFeet: 10, widthFeet: 10, depthFeet: 5 },
    kinds: ['door', 'outside', 'passage'],
    grid: { cols: 2, rows: 1, plannedInterior: true },
  });
});

test('browser WebCrypto renders protected models for owner and player providers and rejects tampering', async ({
  page,
}) => {
  const key = randomBytes(32);
  const canvas = createCanvas(2, 2);
  const context = canvas.getContext('2d');
  context.fillStyle = '#e14d3a';
  context.fillRect(0, 0, 2, 2);
  const model = syntheticGlb({
    images: [{ uri: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}` }],
    textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
  });
  const encrypted = encryptProtectedAsset(model, {
    key,
    keyId: 'fixture-pack-v1',
    assetId: 'fixture-model',
  });
  let tampered = false;
  const downloads = [];
  await page.route('**/assets/protected/fixture-model.ttasset', async (route) => {
    downloads.push(route.request().url());
    const body = Buffer.from(encrypted);
    if (tampered) body[body.length - 1] ^= 1;
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body });
  });
  await page.goto(hostURL);
  const rendered = await page.evaluate(async (keyValue) => {
    const { default: ModelAssetCache } = await import('/src/core/ModelAssetCache.js');
    const three = await import('three');
    const result = [];
    for (const role of ['owner', 'member']) {
      const cache = new ModelAssetCache();
      cache.setThree(three);
      cache._registry['fixture-model'] = {
        path: 'assets/protected/fixture-model.ttasset',
        format: 'GLB',
        protectedKeyId: 'fixture-pack-v1',
      };
      cache.setProtectedAssetKeyProvider(async () => keyValue);
      const model = await cache.getModel('fixture-model');
      await cache.whenModelReady('fixture-model');
      let textured = false;
      model.traverse((node) => {
        if (node.isMesh && node.material?.map?.image) textured = true;
      });
      const scene = new three.Scene();
      scene.add(model, new three.AmbientLight(0xffffff, 3));
      const camera = new three.PerspectiveCamera(45, 1, 0.1, 100);
      camera.position.set(0, 0.5, 4);
      camera.lookAt(0, 0.5, 0);
      const renderer = new three.WebGLRenderer();
      renderer.setSize(64, 64);
      renderer.render(scene, camera);
      result.push({ role, triangles: renderer.info.render.triangles, textured });
      renderer.dispose();
    }
    return result;
  }, key.toString('base64'));
  expect(rendered).toEqual([
    { role: 'owner', triangles: 1, textured: true },
    { role: 'member', triangles: 1, textured: true },
  ]);
  tampered = true;
  const failure = await page.evaluate(async (keyValue) => {
    const { default: ModelAssetCache } = await import('/src/core/ModelAssetCache.js');
    const three = await import('three');
    const cache = new ModelAssetCache();
    cache.setThree(three);
    cache._registry['fixture-model'] = {
      path: 'assets/protected/fixture-model.ttasset',
      format: 'GLB',
      protectedKeyId: 'fixture-pack-v1',
    };
    cache.setProtectedAssetKeyProvider(async () => keyValue);
    try {
      await cache.getModel('fixture-model');
      return null;
    } catch (error) {
      return error.message;
    }
  }, key.toString('base64'));
  expect(failure).toMatch(/integrity/i);
  expect(downloads).toHaveLength(3);
});

test('protected biome scenery is selected, rendered and reopened for host and player', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(180000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-protected-biomes-'));
  const key = randomBytes(32);
  const keyring = path.join(directory, 'keys.json');
  await fs.writeFile(
    keyring,
    JSON.stringify({ version: 1, keys: { 'pure-poly-v1': key.toString('base64') } })
  );
  const data = path.join(directory, 'data');
  const assetRoot = path.join(directory, 'models');
  const protectedFolder = path.join(assetRoot, 'assets', 'protected');
  let protectedHost;
  const host = { url: null, hostKeyFile: path.join(data, 'host-access-key') };
  let playerContext;
  const canvas = createCanvas(2, 2);
  const paint = canvas.getContext('2d');
  paint.fillStyle = '#777777';
  paint.fillRect(0, 0, 2, 2);
  const model = syntheticGlb({
    images: [{ uri: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}` }],
    textures: [{ source: 0 }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
  });
  const envelopes = new Map(
    PURE_POLY_ASSETS.map(({ id }) => [
      id,
      encryptProtectedAsset(model, { key, keyId: 'pure-poly-v1', assetId: id }),
    ])
  );
  const intercept = (route) => {
    const filename = new URL(route.request().url()).pathname.split('/').pop();
    const envelope = envelopes.get(filename.replace(/\.ttasset$/, ''));
    if (!envelope) return route.abort();
    return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: envelope });
  };
  try {
    await fs.mkdir(protectedFolder, { recursive: true });
    for (const [id, envelope] of envelopes)
      await fs.writeFile(path.join(protectedFolder, `${id}.ttasset`), envelope);
    const script = `
      const fs = require('node:fs/promises');
      const path = require('node:path');
      const [root, data, keyring, assetRoot] = process.argv.slice(1);
      const { startLocalHost } = require(path.join(root, 'tools', 'local-host.js'));
      const { SceneryModels } = require(path.join(root, 'tools', 'scenery-models.js'));
      const { loadProtectedAssetKeys } = require(path.join(root, 'tools', 'cloud', 'protected-assets.js'));
      (async () => {
        const protectedAssetKeys = await loadProtectedAssetKeys(root, keyring);
        const sceneryModels = new SceneryModels({ root, protectedAssetKeys });
        const readAsset = sceneryModels.readAsset.bind(sceneryModels);
        sceneryModels.readAsset = file => file.startsWith('assets/protected/')
          ? fs.readFile(path.join(assetRoot, file))
          : readAsset(file);
        const host = await startLocalHost({
          root, port: 0, dataDirectory: data, protectedAssetKeysFile: keyring, sceneryModels,
        });
        console.log('TavernTable host ready ' + JSON.stringify({ url: host.url }));
        process.once('SIGTERM', () => host.close().catch(error => {
          console.error(error);
          process.exitCode = 1;
        }));
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    protectedHost = spawn(process.execPath, ['-e', script, root, data, keyring, assetRoot], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE: undefined },
    });
    let errors = '';
    protectedHost.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4000)));
    host.url = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(
        () => reject(new Error(`Protected host timed out: ${errors}`)),
        15000
      );
      protectedHost.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      protectedHost.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Protected host exited ${code}: ${errors}`));
      });
      protectedHost.stdout.on('data', (chunk) => {
        output += chunk;
        const line = output
          .split('\n')
          .find((entry) => entry.startsWith('TavernTable host ready '));
        if (!line) return;
        clearTimeout(timer);
        resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
      });
    });
    await page.route('**/assets/protected/*.ttasset', intercept);
    await page.goto(host.url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(host.hostKeyFile, 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Protected biome fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        !window.gameManager.sceneAutosave.dirty &&
        !window.gameManager.sceneAutosave.writing
    );
    await page.getByRole('tab', { name: /Biomes/ }).click();
    await page.getByRole('button', { name: /Underground/ }).click();
    await page.evaluate(() => window.gameManager.terrainEngine.setBiomeSeed(42));
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Underground' });
    await review.locator('[name="variant"]').selectOption('cavern');
    await expect(review.locator('[name="assetPack"]')).toHaveValue('pure-poly');
    await submitBiomeReview(page, review.locator('button[type="submit"]'));
    await expect(page.locator('#biome-generation-status')).toContainText('Generated Cavern');
    const generated = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      await gm.sceneAutosave.flush();
      const entries = (await gm.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
        modelKey?.startsWith('pure-poly-')
      );
      return {
        entries,
        recipe: gm.terrainEngine.generationRecipe,
        torches: (await gm.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
          /torch|lantern/i.test(modelKey || '')
        ),
      };
    });
    expect(generated.entries.length).toBeGreaterThan(0);
    expect(new Set(generated.entries.map(({ modelKey }) => modelKey)).size).toBeGreaterThan(1);
    expect(generated.recipe.values.assetPack).toBe('pure-poly');
    expect(generated.torches).toEqual([]);
    const invite = await page.evaluate(async () => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const id = await library.create('Protected explorer');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, id, 12, 12, { appearance: 'mannequin' });
      await token.__threeMeshPromise;
      await gm.sceneAutosave.flush();
      const invitation = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Protected player' },
      ]);
      await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
      return invitation.invite;
    });
    playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await playerContext.route('**/assets/protected/*.ttasset', intercept);
    const player = await playerContext.newPage();
    await player.goto(`${host.url}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(() =>
      [...(window.gameManager?.placeableMeshPool?._metadata?.values() || [])].some((entries) =>
        [...entries.values()].some(({ source }) => source?.modelKey?.startsWith('pure-poly-'))
      )
    );
    await expect(player.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden({
      timeout: process.env.CI ? 60000 : 15000,
    });
    await player.evaluate(() => window.gameManager.placeableMeshPool.whenSettled());
    const rendered = await player.evaluate(() =>
      [...window.gameManager.placeableMeshPool._groups.values()]
        .filter(({ instancedMesh }) => instancedMesh.name.includes('pure-poly-'))
        .every(({ instancedMesh }) =>
          (Array.isArray(instancedMesh.material)
            ? instancedMesh.material
            : [instancedMesh.material]
          ).every((material) => Boolean(material.map?.image))
        )
    );
    expect(rendered).toBe(true);
    await playerContext.close();
    playerContext = null;
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Protected biome fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.terrainEngine?.generationRecipe?.values?.assetPack === 'pure-poly'
    );
    expect(
      await page.evaluate(async () =>
        (await window.gameManager.placeableMeshPool.snapshotPlacements()).some(({ modelKey }) =>
          modelKey?.startsWith('pure-poly-')
        )
      )
    ).toBe(true);
    const connected = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { addCampaignDungeonInterior } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      const plan = {
        version: 1,
        floors: [{ id: 'floor', elevationFeet: 0 }],
        areas: [
          { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
          {
            id: 'private',
            name: 'PROTECTED PRIVATE ROOM',
            floorId: 'floor',
            xFeet: 35,
            zFeet: 0,
            widthFeet: 20,
            depthFeet: 20,
          },
        ],
        connections: [
          {
            id: 'door',
            kind: 'door',
            ends: [
              { areaId: 'entry', side: 'east', offsetFeet: 5 },
              { areaId: 'private', side: 'west', offsetFeet: 5 },
            ],
          },
        ],
      };
      await addCampaignDungeonInterior(gm, plan, {
        seed: 42,
        biomeKey: 'cavern',
        densityMultiplier: 0,
        assetPack: 'pure-poly',
        locationName: 'Protected connected fixture',
      });
      const layout = gm.campaignWorld.save().interiorLayouts.at(-1);
      const entryId = layout.areas.find(({ areaId }) => areaId === 'entry').mapId;
      const roomId = layout.areas.find(({ areaId }) => areaId === 'private').mapId;
      await changeCampaignView(gm, { mapId: roomId });
      await gm.placeableMeshPool.addPlaceable(
        {
          type: 'rock',
          modelKey: 'pure-poly-stalagmite-01',
          placeableId: 'pure-poly-stalagmite-01',
          generatedBiome: true,
          biomeKey: 'cavern',
          biomeSeed: 42,
          gridX: 0,
          gridY: 1,
          angleRadians: Math.PI / 4,
          heightOffset: 0.1,
          persistedScale: { x: 0.08, y: 0.08, z: 0.08 },
        },
        { strict: true }
      );
      await gm.sceneAutosave.flush();
      await changeCampaignView(gm, { mapId: entryId });
      const library = gm.characterServices.library;
      const characterId = await library.create('Protected doorway observer');
      await library.flush();
      await placeSavedCharacter(gm, characterId, 3, 1, { appearance: 'mannequin' });
      await gm.sceneAutosave.flush();
      await changeCampaignDoor(gm, layout.connections[0].passageId, { open: true });
      const invitation = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Protected doorway player' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        invitation.id,
        characterId,
        true,
      ]);
      return { invite: invitation.invite, roomId };
    });
    playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await playerContext.route('**/assets/protected/*.ttasset', intercept);
    const connectedPlayer = await playerContext.newPage();
    await connectedPlayer.goto(
      `${host.url}/player.html#invite=${encodeURIComponent(connected.invite)}`
    );
    await connectedPlayer.waitForFunction(
      () =>
        window.gameManager?.playerApplication?.state?.publicScene &&
        window.gameManager.publicPlayerPresentation?.revision ===
          window.gameManager.playerApplication.state.sceneRevision,
      null,
      { timeout: 30000 }
    );
    await connectedPlayer.waitForFunction(
      () =>
        window.gameManager?.threeSceneManager?.scene
          .getObjectByName('AuthorizedLogicalScenery')
          ?.getObjectByName('Placeables:pure-poly-stalagmite-01')?.count > 0,
      null,
      { timeout: 30000 }
    );
    expect(
      await connectedPlayer.evaluate(() => {
        const mesh = window.gameManager.threeSceneManager.scene
          .getObjectByName('AuthorizedLogicalScenery')
          .getObjectByName('Placeables:pure-poly-stalagmite-01');
        return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).every((material) =>
          Boolean(material.map?.image)
        );
      })
    ).toBe(true);
    const projection = await connectedPlayer.evaluate(() =>
      JSON.stringify(window.gameManager.playerApplication.state.publicScene)
    );
    expect(projection).not.toContain(connected.roomId);
    expect(projection).not.toContain('PROTECTED PRIVATE ROOM');
    expect(projection).not.toContain('sceneryVisibility');
    expect(projection).toContain('pure-poly-stalagmite-01');
  } finally {
    try {
      await playerContext?.close();
      if (!page.isClosed()) await page.unroute('**/assets/protected/*.ttasset', intercept);
    } finally {
      if (protectedHost && protectedHost.exitCode === null && protectedHost.signalCode === null) {
        const exited = new Promise((resolve) => protectedHost.once('exit', resolve));
        protectedHost.kill('SIGTERM');
        const timeout = setTimeout(() => protectedHost.kill('SIGKILL'), 5000);
        await exited;
        clearTimeout(timeout);
      }
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
});

test('partly visible encrypted scenery stays clipped and disappears when its door closes', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-partial-protected-'));
  const assetRoot = path.join(directory, 'models');
  const folder = path.join(assetRoot, 'assets', 'protected');
  const key = randomBytes(32);
  const keyring = path.join(directory, 'keys.json');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    keyring,
    JSON.stringify({ version: 1, keys: { 'pure-poly-v1': key.toString('base64') } })
  );
  const envelopes = new Map();
  for (const [id, row] of [
    ['pure-poly-stalagmite-01', 0],
    ['pure-poly-stalagmite-02', 4],
  ]) {
    const canvas = createCanvas(8, 8);
    const paint = canvas.getContext('2d');
    paint.fillStyle = '#777777';
    paint.fillRect(0, row, 8, 4);
    const model = syntheticGlb({
      images: [{ uri: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}` }],
      samplers: [{ wrapS: 33071, wrapT: 33071, magFilter: 9729, minFilter: 9729 }],
      textures: [{ source: 0, sampler: 0 }],
      materials: [
        {
          doubleSided: true,
          alphaMode: 'MASK',
          alphaCutoff: 0.5,
          pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    });
    const encrypted = encryptProtectedAsset(model, { key, keyId: 'pure-poly-v1', assetId: id });
    envelopes.set(id, encrypted);
    await fs.writeFile(path.join(folder, `${id}.ttasset`), encrypted);
  }
  const data = path.join(directory, 'data');
  const host = { url: null, hostKeyFile: path.join(data, 'host-access-key') };
  let protectedHost;
  let playerContext;
  const intercept = (route) => {
    const id = new URL(route.request().url()).pathname
      .split('/')
      .pop()
      .replace(/\.ttasset$/, '');
    const encrypted = envelopes.get(id);
    if (!encrypted) return route.abort();
    return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: encrypted });
  };
  try {
    const script = `
      const path = require('node:path');
      const [root, data, keyring, assetRoot] = process.argv.slice(1);
      const { startLocalHost } = require(path.join(root, 'tools', 'local-host.js'));
      const { SceneryModels } = require(path.join(root, 'tools', 'scenery-models.js'));
      const { loadProtectedAssetKeys } = require(path.join(root, 'tools', 'cloud', 'protected-assets.js'));
      (async () => {
        const protectedAssetKeys = await loadProtectedAssetKeys(root, keyring);
        const sceneryModels = new SceneryModels({ root: assetRoot, protectedAssetKeys });
        const host = await startLocalHost({
          root, port: 0, dataDirectory: data, protectedAssetKeysFile: keyring, sceneryModels,
        });
        console.log('TavernTable host ready ' + JSON.stringify({ url: host.url }));
        process.once('SIGTERM', () => host.close().catch(error => {
          console.error(error);
          process.exitCode = 1;
        }));
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    protectedHost = spawn(process.execPath, ['-e', script, root, data, keyring, assetRoot], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE: undefined },
    });
    let errors = '';
    protectedHost.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4000)));
    host.url = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(
        () => reject(new Error(`Protected host timed out: ${errors}`)),
        15000
      );
      protectedHost.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      protectedHost.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Protected host exited ${code}: ${errors}`));
      });
      protectedHost.stdout.on('data', (chunk) => {
        output += chunk;
        const line = output
          .split('\n')
          .find((entry) => entry.startsWith('TavernTable host ready '));
        if (!line) return;
        clearTimeout(timer);
        resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
      });
    });
    await page.route('**/assets/protected/pure-poly-stalagmite-0*.ttasset', intercept);
    await page.goto(host.url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(host.hostKeyFile, 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Partial protected fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { replaceCampaignDungeonInterior } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      const plan = {
        version: 1,
        floors: [{ id: 'floor', elevationFeet: 0 }],
        areas: [
          { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
          {
            id: 'private',
            name: 'PRIVATE ENCRYPTED ROOM',
            floorId: 'floor',
            xFeet: 35,
            zFeet: 0,
            widthFeet: 20,
            depthFeet: 20,
          },
        ],
        connections: [
          {
            id: 'door',
            kind: 'door',
            ends: [
              { areaId: 'entry', side: 'east', offsetFeet: 5 },
              { areaId: 'private', side: 'west', offsetFeet: 5 },
            ],
          },
        ],
      };
      await replaceCampaignDungeonInterior(gm, plan, {
        seed: 42,
        biomeKey: 'cavern',
        densityMultiplier: 0,
      });
      const layout = gm.campaignWorld.save().interiorLayouts[0];
      const roomId = layout.areas.find(({ areaId }) => areaId === 'private').mapId;
      const doorId = layout.connections[0].passageId;
      await changeCampaignView(gm, { mapId: roomId });
      for (const id of ['pure-poly-stalagmite-01', 'pure-poly-stalagmite-02'])
        await gm.placeableMeshPool.addPlaceable(
          {
            type: 'plant',
            modelKey: id,
            placeableId: id,
            generatedBiome: true,
            biomeKey: 'dungeon',
            biomeSeed: 42,
            gridX: 0,
            gridY: 2,
            angleRadians: Math.PI / 2,
            persistedScale: { x: 1.3, y: 1.3, z: 1.3 },
          },
          { strict: true }
        );
      await gm.sceneAutosave.flush();
      await changeCampaignView(gm, { mapId: 'map-main' });
      const library = gm.characterServices.library;
      const characterId = await library.create('Encrypted doorway observer');
      await library.flush();
      await placeSavedCharacter(gm, characterId, 3, 1, { appearance: 'mannequin' });
      await gm.sceneAutosave.flush();
      await changeCampaignDoor(gm, doorId, { open: true });
      const invitation = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Encrypted doorway player' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        invitation.id,
        characterId,
        true,
      ]);
      return { invite: invitation.invite, roomId, doorId };
    });
    playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await playerContext.route('**/assets/protected/pure-poly-stalagmite-0*.ttasset', intercept);
    const player = await playerContext.newPage();
    await player.goto(`${host.url}/player.html#invite=${encodeURIComponent(fixture.invite)}`);
    await expect(player.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden({
      timeout: 30000,
    });
    await player.waitForFunction(
      () => {
        const gm = window.gameManager;
        return (
          gm?.playerApplication?.state?.publicScene?.glimpses
            ?.flatMap(({ scenery }) => scenery || [])
            .some(({ modelKey, mask }) => modelKey === 'pure-poly-stalagmite-01' && mask) &&
          gm.threeSceneManager.scene
            .getObjectByName('AuthorizedLogicalScenery')
            ?.getObjectByName('PartialLogicalScenery')
        );
      },
      null,
      { timeout: 30000 }
    );
    const visible = await player.evaluate(() => {
      const gm = window.gameManager;
      const mesh = gm.threeSceneManager.scene
        .getObjectByName('AuthorizedLogicalScenery')
        .getObjectByName('PartialLogicalScenery');
      const position = mesh.geometry.getAttribute('position');
      gm.threeSceneManager.scene.updateMatrixWorld(true);
      const points = Array.from({ length: position.count }, (_, index) =>
        new gm.threeSceneManager.three.Vector3()
          .fromBufferAttribute(position, index)
          .applyMatrix4(mesh.matrixWorld)
      );
      const observer = gm.placedTokens.find(
        ({ id }) => id === gm.playerApplication.state.observerTokenId
      );
      const eye = { ...observer.world, y: observer.world.y + 0.8 };
      const floor = observer.world.y;
      const failures = points
        .map((point) => {
          const ratio = (4 - eye.x) / (point.x - eye.x);
          const z = eye.z + (point.z - eye.z) * ratio;
          const y = eye.y + (point.y - eye.y) * ratio;
          return { ratio, z, y };
        })
        .filter(
          ({ ratio, z, y }) =>
            ratio < 0 ||
            ratio > 1 ||
            z < 1 - 1e-4 ||
            z > 2 + 1e-4 ||
            y < floor - 1e-4 ||
            y > floor + 1.6 + 1e-4
        )
        .slice(0, 3);
      const three = gm.threeSceneManager.three;
      const renderer = gm.threeSceneManager.renderer;
      const target = new three.WebGLRenderTarget(128, 128);
      const scene = new three.Scene();
      const material = new three.MeshBasicMaterial({
        map: mesh.material.map,
        side: three.DoubleSide,
        alphaTest: 0.5,
      });
      scene.add(new three.Mesh(mesh.geometry, material));
      const bounds = mesh.geometry.boundingBox;
      const center = bounds.getCenter(new three.Vector3());
      const size = bounds.getSize(new three.Vector3());
      const camera = new three.OrthographicCamera(-size.x, size.x, size.y, -size.y, 0.1, 100);
      camera.position.set(center.x, center.y, center.z + 10);
      camera.lookAt(center);
      const previousTarget = renderer.getRenderTarget();
      const previousColor = renderer.getClearColor(new three.Color());
      const previousAlpha = renderer.getClearAlpha();
      const pixels = new Uint8Array(128 * 128 * 4);
      try {
        renderer.setRenderTarget(target);
        renderer.setClearColor(0, 0);
        renderer.clear();
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, 128, 128, pixels);
      } finally {
        renderer.setRenderTarget(previousTarget);
        renderer.setClearColor(previousColor, previousAlpha);
        material.dispose();
        target.dispose();
      }
      return {
        count: points.length,
        failures,
        opaquePixels: pixels.filter((_value, index) => index % 4 === 3 && pixels[index] > 0).length,
        textured: Boolean(mesh.material.map?.image),
        wire: JSON.stringify(gm.playerApplication.state.publicScene),
      };
    });
    expect(visible.count).toBeGreaterThan(0);
    expect(visible.failures).toEqual([]);
    expect(visible.opaquePixels).toBeGreaterThan(0);
    expect(visible.textured).toBe(true);
    expect(visible.wire).not.toContain(fixture.roomId);
    expect(visible.wire).not.toContain('PRIVATE ENCRYPTED ROOM');
    expect(visible.wire).not.toContain('sceneryVisibility');
    expect(visible.wire).not.toContain('pure-poly-stalagmite-02');
    await page.evaluate(async (doorId) => {
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      await changeCampaignDoor(window.gameManager, doorId, { open: false });
    }, fixture.doorId);
    await player.waitForFunction(
      () =>
        !window.gameManager?.threeSceneManager?.scene.getObjectByName('AuthorizedLogicalScenery')
    );
    expect(
      await player.evaluate(() =>
        JSON.stringify(window.gameManager.playerApplication.state.publicScene)
      )
    ).not.toContain('pure-poly-stalagmite-01');
  } finally {
    try {
      await playerContext?.close();
    } finally {
      try {
        if (!page.isClosed())
          await page.unroute('**/assets/protected/pure-poly-stalagmite-0*.ttasset', intercept);
      } finally {
        try {
          if (
            protectedHost &&
            protectedHost.exitCode === null &&
            protectedHost.signalCode === null
          ) {
            const exited = new Promise((resolve) => protectedHost.once('exit', resolve));
            protectedHost.kill('SIGTERM');
            const timeout = setTimeout(() => protectedHost.kill('SIGKILL'), 5000);
            await exited;
            clearTimeout(timeout);
          }
        } finally {
          await fs.rm(directory, { recursive: true, force: true });
        }
      }
    }
  }
});

test('unavailable protected scenery cannot replace an existing map', async ({ page }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker
    .getByLabel('Campaign name', { exact: true })
    .fill('Protected access failure fixture');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await expect(review.locator('[name="assetPack"] option[value="pure-poly"]')).toBeDisabled();
  await review.getByRole('button', { name: 'Cancel' }).click();
  await page.evaluate(() => {
    window.gameManager.modelAssetCache.setProtectedAssetKeyProvider(async () => {
      throw new Error('Configured key service is unavailable');
    });
  });
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const failedReview = page.getByRole('dialog', { name: 'Underground' });
  await expect(failedReview.locator('[data-field="assetPack"] small')).toContainText(
    'Configured key service is unavailable'
  );
  await expect(failedReview.locator('[name="assetPack"]')).toHaveValue('standard');
  await expect(failedReview.locator('[name="assetPack"] option[value="pure-poly"]')).toBeDisabled();
  await failedReview.getByRole('button', { name: 'Cancel' }).click();
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.modelAssetCache.setProtectedAssetKeyProvider(null);
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(gm, { biomeKey: 'cavern', seed: 42 }, { cols: 25, rows: 25 });
    await gm.sceneAutosave.flush();
    const snapshot = async () =>
      JSON.stringify({
        terrain: gm.terrainEngine.save(),
        placements: await gm.placeableMeshPool.snapshotPlacements(),
      });
    const before = await snapshot();
    let message = '';
    try {
      await replaceCampaignBiome(
        gm,
        { biomeKey: 'cavern', seed: 42, assetPack: 'pure-poly' },
        { cols: 25, rows: 25 }
      );
    } catch (error) {
      message = error.message;
    }
    return { before, after: await snapshot(), message };
  });
  expect(result.message).toMatch(/protected.*(?:account|access)/i);
  expect(result.after).toBe(result.before);
});

test('the real local host creates, renders and reopens a campaign', async ({ page }) => {
  const failedRepresentativeResponses = [];
  await page.route('**/api/campaigns', async (route) => {
    if (route.request().postDataJSON()?.operation === 'commitScene')
      await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  page.on('response', (response) => {
    if (
      response.status() >= 400 &&
      response.url().includes('/assets/terrain/representatives/village/')
    )
      failedRepresentativeResponses.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();

  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await expect(picker).toBeVisible();
  const campaignName = 'Playwright host smoke';
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();

  await page.waitForFunction(() => {
    const manager = window.gameManager;
    const canvas = manager?.threeSceneManager?.renderer?.domElement;
    return (
      manager?.is3DModeActive?.() === true &&
      manager.campaign?.name === 'Playwright host smoke' &&
      manager.threeSceneManager?.scene?.visible === true &&
      canvas instanceof HTMLCanvasElement &&
      canvas.width > 0 &&
      canvas.height > 0
    );
  });
  const graphics = await page.evaluate(
    () => window.gameManager.threeSceneManager.getRenderStats().graphics
  );
  expect(graphics.mode).toMatch(/hardware|software/);
  await expect(page.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const { generateCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await generateCampaignBiome(window.gameManager, {
      biomeKey: 'town',
      structures: true,
      seed: 2434673465,
    });
  });
  await page.waitForFunction(
    () =>
      window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets')?.userData
        .replacements.length > 1
  );
  const town = await page.evaluate(() => {
    const gm = window.gameManager;
    const { scene, three } = gm.threeSceneManager;
    const assets = scene.getObjectByName('ConstructionAssets');
    const unit = gm.spatial.tileWorldSize / 5;
    const roofEnds = [];
    let threeSidedBalconies = 0;
    for (const spec of gm.terrainEngine.geometry.getStructures()) {
      const modules = assets.children.filter((child) => child.userData.structureId === spec.id);
      const roof = modules.find((child) => child.name.endsWith(':source-medieval-roof'));
      if (roof) {
        const box = new three.Box3().setFromObject(roof, true);
        const axis = Math.abs(Math.cos(spec.angleRadians)) > 0.5 ? 'x' : 'z';
        const gables = modules.filter((child) =>
          child.name.endsWith(':source-medieval-roof-front')
        );
        let framed = 0;
        let inside = 0;
        for (const gable of gables) {
          gable.traverse((node) => {
            if (node.isMesh && node.material?.name === 'MI_WoodTrim') framed++;
          });
          const end = new three.Box3().setFromObject(gable, true);
          if (
            end.min[axis] >= box.min[axis] + 0.65 * unit &&
            end.max[axis] <= box.max[axis] - 0.65 * unit
          )
            inside++;
        }
        roofEnds.push({ framed, inside });
      }
      const rails = modules.filter((child) => child.name.includes(':source-medieval-balcony-'));
      if (rails.length === 3) threeSidedBalconies++;
    }
    return {
      roofEnds,
      threeSidedBalconies,
      instanced: assets.children.some((child) => child.isInstancedMesh),
    };
  });
  expect(town.roofEnds.length).toBeGreaterThan(1);
  for (const ends of town.roofEnds) expect(ends).toEqual({ framed: 2, inside: 2 });
  expect(town.threeSidedBalconies).toBe(1);
  expect(town.instanced).toBe(true);
  expect(failedRepresentativeResponses).toEqual([]);

  await page.reload();
  const reopenedPicker = page.getByRole('dialog', { name: 'Choose your campaign' });
  const campaign = reopenedPicker.locator('article', { hasText: campaignName });
  await expect(campaign).toBeVisible();
  await campaign.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.campaign?.name === 'Playwright host smoke' &&
      window.gameManager?.threeSceneManager?.scene?.visible === true
  );
});

test('biome selection remains a draft until generation or palette application', async ({
  page,
}) => {
  const campaignName = 'Playwright biome draft';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { generateCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await generateCampaignBiome(gm, {
      biomeKey: 'grassland',
      seed: 42,
      roughness: 1.35,
      densityMultiplier: 0,
      structures: false,
    });
    await gm.placeableMeshPool.whenSettled();
    await gm.sceneAutosave.flush();
  });
  const before = await page.evaluate(() => window.gameManager.terrainEngine.save());
  await page.getByRole('tab', { name: /biomes/i }).click();
  const forest = page.locator('[data-biome-family="forest"]');
  await forest.click();
  await expect(forest).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(before);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.locator('[data-biome-generation-review]');
  await expect(review.locator('h2')).toHaveText('Forest');
  await review.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(before);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await submitBiomeReview(
    page,
    page.locator('[data-biome-generation-review] button[type="submit"]'),
    {
      cancel: true,
    }
  );
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(before);

  const persistedBefore = JSON.parse(JSON.stringify(before));
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaign?.name === 'Playwright biome draft'
  );
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
    persistedBefore
  );
  await page.getByRole('tab', { name: /biomes/i }).click();
  await page.locator('[data-biome-family="forest"]').click();
  await page.getByRole('button', { name: 'Apply palette only' }).click();
  const applied = await page.evaluate(() => window.gameManager.terrainEngine.save());
  expect(applied.biomeKey).toBe('forestTemperate');
  expect(applied.heights).toEqual(persistedBefore.heights);
});

test('planned forest scenery renders and survives campaign reopening', async ({ page }) => {
  const campaignName = 'Playwright planned forest';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { generateCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { readPlaceablePlacements } = await import('/src/scene/SceneSnapshotReaders.js');
    const { prepareBiomePlacements } = await import('/src/scene/terrain/PrepareBiomePlacements.js');
    const { planCampaignBiomeReplacement } = await import('/src/campaigns/CampaignBiomePlan.js');
    const options = { biomeKey: 'forestTemperate', seed: 42, structures: false };
    const plan = gm.terrainEngine.planBiomeGeneration(options.biomeKey, options);
    const liveCount = gm.placeableMeshPool.getStats().instances;
    const staged = await prepareBiomePlacements(gm, plan);
    const replacement = await planCampaignBiomeReplacement(gm, options, { cols: 25, rows: 25 });
    const afterPreparation = gm.placeableMeshPool.getStats().instances;
    await generateCampaignBiome(gm, options);
    await gm.placeableMeshPool.whenSettled();
    const saved = readPlaceablePlacements(gm.placeableMeshPool);
    await gm.sceneAutosave.flush();
    return {
      planned: plan.placements,
      staged: staged.placements,
      replacement: replacement.scenery.placements,
      saved,
      liveCount,
      afterPreparation,
    };
  });
  expect(result.planned.length).toBeGreaterThan(0);
  expect(result.saved.length).toBeGreaterThan(0);
  expect(result.afterPreparation).toBe(result.liveCount);
  const expected = new Set(
    result.planned.map(({ placeableId, gridX, gridY }) => `${placeableId}:${gridX}:${gridY}`)
  );
  for (const { placeableId, gridX, gridY } of result.saved)
    expect(expected.has(`${placeableId}:${gridX}:${gridY}`)).toBe(true);

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaign?.name === 'Playwright planned forest'
  );
  const restored = await page.evaluate(async () => {
    const { readPlaceablePlacements } = await import('/src/scene/SceneSnapshotReaders.js');
    await window.gameManager.placeableMeshPool.whenSettled();
    return readPlaceablePlacements(window.gameManager.placeableMeshPool);
  });
  const sorted = (placements) =>
    [...placements].sort(
      (a, b) =>
        a.gridY - b.gridY ||
        a.gridX - b.gridX ||
        a.placeableId.localeCompare(b.placeableId) ||
        a.modelKey.localeCompare(b.modelKey)
    );
  expect(sorted(result.saved)).toEqual(sorted(result.staged));
  expect(sorted(result.replacement)).toEqual(sorted(result.staged));
  expect(sorted(restored)).toEqual(sorted(JSON.parse(JSON.stringify(result.saved))));
});

for (const { biomeKey, family, hasWater } of [
  { biomeKey: 'coast', family: 'Water & Coast', hasWater: true },
  { biomeKey: 'riverLake', family: 'Water & Coast', hasWater: true },
  { biomeKey: 'floodplain', family: 'Wetland', hasWater: true },
  { biomeKey: 'mangrove', family: 'Wetland', hasWater: true },
  { biomeKey: 'deadForest', family: 'Forest', hasWater: false },
  { biomeKey: 'ashWastes', family: 'Volcanic', hasWater: false },
  { biomeKey: 'wasteland', family: 'Wasteland & Ruins', hasWater: false },
  { biomeKey: 'graveyard', family: 'Wasteland & Ruins', hasWater: false },
]) {
  test(`${biomeKey} generation keeps land and scenery after reopening`, async ({ page }) => {
    const campaignName = `Playwright ${biomeKey} terrain`;
    await page.goto(hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        !window.gameManager.sceneAutosave.dirty &&
        !window.gameManager.sceneAutosave.writing
    );
    await page.getByRole('tab', { name: /Biomes/ }).click();
    await page.getByRole('button', { name: new RegExp(family) }).click();
    await page.locator('#biome-structures-toggle').uncheck();
    await page.evaluate(() => window.gameManager.terrainEngine.setBiomeSeed(42));
    await page.locator('label[for="biome-seed-lock"]').click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: family });
    await review.locator('[name="variant"]').selectOption(biomeKey);
    await review.getByLabel('Asset density').selectOption('dense');
    await submitBiomeReview(page, review.locator('button[type="submit"]'));
    await expect(page.locator('#biome-generation-status')).toContainText('Generated');
    const saved = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      await gm.sceneAutosave.flush();
      return {
        terrain: gm.terrainEngine.save(),
        placements: await gm.placeableMeshPool.snapshotPlacements(),
      };
    });
    const heights = saved.terrain.heights.flat();
    expect(saved.terrain.biomeKey).toBe(biomeKey);
    if (hasWater) {
      expect(heights.filter((height) => height < 0).length).toBeGreaterThan(30);
      expect(heights.filter((height) => height > 0).length).toBeGreaterThan(30);
    } else {
      expect(heights.filter((height) => height >= 0).length).toBeGreaterThan(30);
    }
    expect(saved.placements.length).toBeGreaterThan(0);

    await page.reload();
    const reopened = page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName });
    await reopened.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForFunction(
      (name) =>
        window.gameManager?.sceneAutosave?.ready && window.gameManager?.campaign?.name === name,
      campaignName
    );
    const restored = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      return {
        terrain: gm.terrainEngine.save(),
        placements: await gm.placeableMeshPool.snapshotPlacements(),
      };
    });
    expect(restored.terrain).toEqual(saved.terrain);
    const sorted = (placements) =>
      [...placements].sort(
        (a, b) =>
          a.gridY - b.gridY ||
          a.gridX - b.gridX ||
          a.placeableId.localeCompare(b.placeableId) ||
          a.modelKey.localeCompare(b.modelKey)
      );
    expect(sorted(restored.placements)).toEqual(sorted(saved.placements));

    await page.getByRole('tab', { name: /Biomes/ }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const reopenedReview = page.getByRole('dialog', { name: family });
    if (family === 'Water & Coast') {
      await reopenedReview.locator('[name="variant"]').selectOption('ocean');
      await expect(reopenedReview.locator('[data-field="density"]')).toBeHidden();
    }
    await reopenedReview.getByRole('button', { name: 'Cancel' }).click();
    expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
      saved.terrain
    );
  });
}

test('a staged Dungeon replacement resizes and survives a hosted campaign reopening', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright replacement';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const before = await page.evaluate(() => window.gameManager.terrainEngine.save());
  const staged = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { planCampaignBiomeReplacement } = await import('/src/campaigns/CampaignBiomePlan.js');
    const plan = await planCampaignBiomeReplacement(
      gm,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0 },
      { cols: 15, rows: 12 }
    );
    return {
      terrain: gm.terrainEngine.save(),
      target: plan.scene.maps.find((map) => map.id === plan.scene.view.mapId).grid,
    };
  });
  expect(staged.terrain).toEqual(before);
  expect(staged.target).toMatchObject({ cols: 15, rows: 12 });
  await page.evaluate(async () => {
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      window.gameManager,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0 },
      { cols: 15, rows: 12 }
    );
  });
  await page.waitForFunction(() =>
    window.gameManager.threeSceneManager.scene
      .getObjectByName('ConstructionAssets')
      ?.userData.replacements.some(({ modelKey }) => modelKey === 'source-dungeon-wall')
  );
  const generated = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    return { cols: gm.cols, rows: gm.rows, terrain: gm.terrainEngine.save() };
  });
  expect([generated.cols, generated.rows]).toEqual([15, 12]);
  expect(generated.terrain.biomeKey).toBe('dungeon');

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.campaign?.name === 'Playwright replacement' &&
      window.gameManager?.terrainEngine?.biomeKey === 'dungeon' &&
      window.gameManager?.sceneAutosave?.ready
  );
  const restored = await page.evaluate(() => ({
    cols: window.gameManager.cols,
    rows: window.gameManager.rows,
    terrain: window.gameManager.terrainEngine.save(),
  }));
  expect([restored.cols, restored.rows]).toEqual([15, 12]);
  expect(restored.terrain.geometry).toEqual(generated.terrain.geometry);
});

test('a failed hosted replacement restores the prior scene and undo history', async ({ page }) => {
  const campaignName = 'Playwright replacement rollback';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const { captureCampaignScene } = await import('/src/campaigns/SceneWorld.js');
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    gm.terrainEngine.setHeightAt(2, 2, 3);
    await gm.sceneAutosave.flush();
    const before = await captureCampaignScene(gm, library);
    const save = library.saveScene;
    library.saveScene = async () => {
      throw Object.assign(new Error('Injected storage failure'), { status: 400 });
    };
    let message;
    try {
      await replaceCampaignBiome(
        gm,
        { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0 },
        { cols: 15, rows: 12 }
      );
    } catch (error) {
      message = error.message;
    } finally {
      library.saveScene = save;
    }
    const after = await captureCampaignScene(gm, library);
    const canUndo = gm.terrainEngine.canUndo;
    const undid = gm.terrainEngine.undo();
    return {
      message,
      before,
      after,
      canUndo,
      undid,
      height: gm.terrainEngine.getHeightAt(2, 2),
      frozen: !!gm.campaignMapFailure,
    };
  });
  expect(result.message).toMatch(/injected storage failure/i);
  expect(result.after).toEqual(result.before);
  expect(result.canUndo && result.undid).toBe(true);
  expect(result.height).toBe(0);
  expect(result.frozen).toBe(false);
});

test('settlement generation honors the selected grid rather than expanding it', async ({
  page,
}) => {
  const campaignName = 'Playwright exact settlement size';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Settlement/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Settlement' });
  await review.getByLabel('Grid width (squares)').fill('25');
  await review.getByLabel('Grid height (squares)').fill('25');
  await expect(review.locator('[name="footprint"]')).toHaveCount(0);
  await submitBiomeReview(page, review.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText('25 x 25');
  await page.waitForFunction(
    () =>
      window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets')?.userData
        .replacements.length > 0
  );
  const result = await page.evaluate(() => ({
    cols: window.gameManager.cols,
    rows: window.gameManager.rows,
    biome: window.gameManager.terrainEngine.biomeKey,
  }));
  expect(result).toEqual({ cols: 25, rows: 25, biome: 'town' });
  const floor = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const saved = gm.campaignWorld.save();
    const target = saved.maps.find((map) => map.building?.floor === 0);
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    await changeCampaignView(gm, { mapId: target.id });
    return {
      id: target.id,
      cols: target.grid.cols,
      rows: target.grid.rows,
      parent: saved.maps.find((map) => map.id === target.building.ownerMapId),
      connections: saved.connections,
    };
  });
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.locator('#biome-structures-toggle').uncheck();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const floorReview = page.getByRole('dialog', { name: 'Underground' });
  await floorReview.locator('[name="variant"]').selectOption('dungeon');
  await floorReview.getByLabel('Grid width (squares)').fill(String(floor.cols + 2));
  await floorReview.getByLabel('Grid height (squares)').fill(String(floor.rows + 2));
  await submitBiomeReview(page, floorReview.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText(
    `${floor.cols + 2} x ${floor.rows + 2}`
  );
  const resizedFloor = await page.evaluate(async ({ id, parent }) => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    return {
      mapId: gm.campaignMapId,
      cols: gm.cols,
      rows: gm.rows,
      parent: gm.campaignWorld.getMap(parent.id),
      connections: gm.campaignWorld.getConnections(),
      floor: gm.campaignWorld.getMap(id),
    };
  }, floor);
  expect([resizedFloor.mapId, resizedFloor.cols, resizedFloor.rows]).toEqual([
    floor.id,
    floor.cols + 2,
    floor.rows + 2,
  ]);
  expect(resizedFloor.parent).toEqual(floor.parent);
  expect(resizedFloor.connections).toEqual(floor.connections);
  expect(resizedFloor.floor.terrain.biome).toBe('dungeon');
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    (id) => window.gameManager?.sceneAutosave?.ready && window.gameManager.campaignMapId === id,
    floor.id
  );
  expect(await page.evaluate(() => [window.gameManager.cols, window.gameManager.rows])).toEqual([
    floor.cols + 2,
    floor.rows + 2,
  ]);
});

test('a missing Village texture rejects generation without clearing the existing map', async ({
  page,
}) => {
  const campaignName = 'Playwright missing Village texture';
  await page.route('**/T_Plaster_BaseColor.png', (route) => route.abort());
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const before = await page.evaluate(() => window.gameManager.terrainEngine.save());
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Settlement/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Settlement' });
  await submitBiomeReview(page, review.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText('Cannot generate');
  await expect(page.locator('#biome-generation-status')).toContainText('texture');
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(before);
  await page.unroute('**/T_Plaster_BaseColor.png');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const retryReview = page.getByRole('dialog', { name: 'Settlement' });
  await submitBiomeReview(page, retryReview.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Village');
});

test('cavern generation creates blank linked maps that a player can traverse', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright logical chambers';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.evaluate(() => window.gameManager.terrainEngine.setBiomeSeed(42));
  await page.locator('label[for="biome-seed-lock"]').click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.locator('[name="entrances"]').selectOption('4');
  await review.locator('[name="density"]').selectOption('sparse');
  await review.locator('[name="totalChambers"]').fill('3');
  await review.locator('[name="outsideSide"][value="north"]').check();
  await review.locator('[name="outsideSide"][value="east"]').check();
  await review.locator('[name="outsideMode"]').selectOption('shared');
  await submitBiomeReview(page, review.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Cavern');
  await page.waitForFunction(
    () =>
      window.gameManager?.threeSceneManager?.scene.getObjectByName('LogicalPassageMarkers')
        ?.children.length === 4
  );
  const network = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const scene = gm.campaignWorld.save();
    const passage = scene.logicalPassages.find((entry) => entry.kind === 'chamber');
    const source = passage.ends.find((end) => end.mapId === gm.campaignMapId);
    const target = passage.ends.find((end) => end.mapId !== gm.campaignMapId);
    const { logicalPassageEndpoint } =
      await import('/src/campaigns/CampaignLogicalPassageTravel.js');
    const entrance = logicalPassageEndpoint(gm.campaignWorld.getMap(gm.campaignMapId), source.side);
    const offset = {
      north: [0, 1],
      east: [-1, 0],
      south: [0, -1],
      west: [1, 0],
    }[source.side];
    return {
      scene,
      source,
      target,
      passageId: passage.id,
      actorCell: { x: entrance.gridX + offset[0], y: entrance.gridY + offset[1] },
    };
  });
  expect(network.scene.maps).toHaveLength(4);
  expect(network.scene.connections).toEqual([]);
  expect(network.scene.logicalPassages.filter((entry) => entry.kind === 'chamber')).toHaveLength(2);
  expect(network.scene.logicalPassages.filter((entry) => entry.kind === 'outside')).toHaveLength(2);
  expect(
    network.scene.maps
      .filter((map) => map.id !== network.source.mapId)
      .every(
        (map) =>
          map.terrain.biome === null && map.terrain.heights.flat().every((height) => height === 0)
      )
  ).toBe(true);

  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await expect(overview).toBeVisible();
  await expect(overview.locator('[data-overview-map]')).toHaveCount(3);
  await expect(overview.locator('[data-overview-connection]')).toHaveCount(4);
  await expect(overview.locator('.overview-map-rock')).toHaveCount(1);
  await overview.getByRole('button', { name: 'Close location overview' }).click();
  await page.locator('.campaign-map-controls summary').click();

  const characterId = await page.evaluate(async () => {
    const library = window.gameManager.characterServices.library;
    const id = await library.create('Cavern explorer');
    await library.flush();
    return id;
  });
  await expect(page.getByLabel('Shared session status')).toContainText('up to date');
  await page.evaluate(
    async ({ characterId, cell }) => {
      const gm = window.gameManager;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      await placeSavedCharacter(gm, characterId, cell.x, cell.y, { appearance: 'mannequin' });
      await gm.sceneAutosave.flush();
    },
    { characterId, cell: network.actorCell }
  );
  const invite = await page.evaluate(async (id) => {
    const gm = window.gameManager;
    const store = gm.characterServices.library.store;
    const invitation = await store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Cavern player' },
    ]);
    await store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  }, characterId);
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const player = await playerContext.newPage();
  await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
  await player.waitForFunction(
    () =>
      !!window.gameManager?.playerApplication?.state?.observerTokenId &&
      !!window.gameManager?.playerApplication?.traversalPopup?.root.isConnected &&
      !window.gameManager?.campaignViewBusy
  );
  const initial = await player.evaluate(() => window.gameManager.playerApplication.state);
  await expect(player.getByRole('dialog', { name: 'DM location overview' })).toHaveCount(0);
  await expect(player.getByRole('button', { name: 'Open location overview' })).toHaveCount(0);
  expect(JSON.stringify(initial)).not.toContain(network.target.mapId);
  await player.waitForFunction(
    (id) =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('LogicalPassageMarkers')
        ?.children.some((marker) => marker.userData.passageId === id),
    network.passageId
  );
  const markerPoint = await player.evaluate((id) => {
    const manager = window.gameManager.threeSceneManager;
    const marker = manager.scene
      .getObjectByName('LogicalPassageMarkers')
      .children.find((entry) => entry.userData.passageId === id);
    manager.camera.updateMatrixWorld(true);
    marker.updateWorldMatrix(true, false);
    const point = marker.getWorldPosition(new manager.three.Vector3()).project(manager.camera);
    const rect = manager.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + ((point.x + 1) * rect.width) / 2,
      y: rect.top + ((1 - point.y) * rect.height) / 2,
    };
  }, network.passageId);
  await player.mouse.click(markerPoint.x, markerPoint.y);
  const popup = player.getByRole('dialog', { name: 'Traversal options' });
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: /Go through/ }).click();
  await player.waitForFunction(
    (mapId) =>
      window.gameManager?.playerApplication?.state?.publicScene?.presentation?.mapId === mapId,
    network.target.mapId
  );
  const arrived = await player.evaluate(() => window.gameManager.playerApplication.state);
  expect(arrived.publicScene.assets.maps.map((map) => map.id)).toEqual([network.target.mapId]);
  await page.waitForFunction(
    ({ mapId, tokenId }) =>
      window.gameManager?.campaignMapId === mapId &&
      window.gameManager?.campaignView?.focusTokenId === tokenId &&
      !window.gameManager?.campaignViewBusy,
    { mapId: network.target.mapId, tokenId: arrived.observerTokenId }
  );
  await player.getByRole('tab', { name: /Settings/ }).click();
  await player.getByRole('button', { name: `Use ${network.target.side} passage` }).click();
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: /Go through/ }).click();
  await player.waitForFunction(
    (mapId) =>
      window.gameManager?.playerApplication?.state?.publicScene?.presentation?.mapId === mapId,
    network.source.mapId
  );
  const returnedRevision = await player.evaluate(
    () => window.gameManager.playerApplication.state.sceneRevision
  );
  await page.waitForFunction(
    ({ revision, mapId }) => {
      const gm = window.gameManager;
      return (
        gm?.characterServices?.library?.sceneRevision >= revision &&
        gm.placedTokens.some((token) => token.mapId === mapId) &&
        !gm.sceneAutosave.dirty &&
        !gm.sceneAutosave.writing &&
        !gm.campaignViewBusy
      );
    },
    { revision: returnedRevision, mapId: network.source.mapId }
  );
  await expect(page.getByLabel('Shared session status')).toContainText('up to date');
  await page.evaluate(async (mapId) => {
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    await changeCampaignView(window.gameManager, { mapId });
  }, network.target.mapId);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const chamberReview = page.getByRole('dialog', { name: 'Underground' });
  await chamberReview.locator('[name="variant"]').selectOption('fungalGrove');
  await expect(chamberReview.locator('[name="totalChambers"]')).toHaveValue('3');
  await chamberReview.getByLabel('Grid width (squares)').fill('17');
  await chamberReview.getByLabel('Grid height (squares)').fill('19');
  await chamberReview.locator('[name="density"]').selectOption('sparse');
  await submitBiomeReview(page, chamberReview.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText('17 x 19');
  const regenerated = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    return gm.campaignWorld.save();
  });
  expect(regenerated.logicalPassages).toEqual(network.scene.logicalPassages);
  expect(regenerated.maps.find((map) => map.id === network.target.mapId).grid).toMatchObject({
    cols: 17,
    rows: 19,
  });
  expect(regenerated.maps.filter((map) => map.id !== network.target.mapId)).toEqual(
    network.scene.maps.filter((map) => map.id !== network.target.mapId)
  );
  expect(
    await player.evaluate(
      () => window.gameManager.playerApplication.state.publicScene.presentation.mapId
    )
  ).toBe(network.source.mapId);
  await player.getByRole('button', { name: `Use ${network.source.side} passage` }).click();
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: /Go through/ }).click();
  await player.waitForFunction(
    (mapId) =>
      window.gameManager?.playerApplication?.state?.publicScene?.presentation?.mapId === mapId,
    network.target.mapId
  );
  const entered = await player.evaluate(() => window.gameManager.playerApplication.state);
  expect(entered.publicScene.assets.maps[0].terrain.biome).toBe('fungalGrove');
  expect(entered.publicScene.assets.maps[0].grid).toMatchObject({ cols: 17, rows: 19 });
  const enteredRevision = entered.sceneRevision;
  await page.waitForFunction(
    ({ revision, mapId }) => {
      const gm = window.gameManager;
      return (
        gm?.characterServices?.library?.sceneRevision >= revision &&
        gm.placedTokens.some((token) => token.mapId === mapId) &&
        !gm.sceneAutosave.dirty &&
        !gm.sceneAutosave.writing &&
        !gm.campaignViewBusy
      );
    },
    { revision: enteredRevision, mapId: network.target.mapId }
  );
  await page.locator('.campaign-map-controls summary').click();
  const addArea = page.getByRole('form', { name: 'Add blank linked cavern area' });
  await expect(addArea).toBeVisible();
  await addArea.getByLabel('Linked area name').fill('Later grotto');
  await addArea.getByRole('button', { name: 'Add blank linked area' }).click();
  await page.waitForFunction(() =>
    window.gameManager?.campaignWorld?.listMaps().some((map) => map.name === 'Later grotto')
  );
  const withLaterArea = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(withLaterArea.maps).toHaveLength(5);
  expect(withLaterArea.logicalPassages).toHaveLength(5);
  expect(withLaterArea.maps.find((map) => map.name === 'Later grotto').terrain.biome).toBeNull();
  expect(withLaterArea.maps.find((map) => map.id === network.target.mapId).terrain).toEqual(
    regenerated.maps.find((map) => map.id === network.target.mapId).terrain
  );
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const layout = () =>
    page
      .locator('[data-overview-map]')
      .evaluateAll((nodes) =>
        nodes
          .map((node) => [node.getAttribute('data-overview-map'), node.getAttribute('transform')])
          .sort(([a], [b]) => a.localeCompare(b))
      );
  const beforeReopen = await layout();
  await page.getByRole('button', { name: 'Close location overview' }).click();
  await playerContext.close();
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const persisted = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(persisted.logicalPassages).toEqual(withLaterArea.logicalPassages);
  expect(persisted.maps.find((map) => map.id === network.target.mapId).grid).toMatchObject({
    cols: 17,
    rows: 19,
  });
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  await expect(
    page.getByRole('dialog', { name: 'DM location overview' }).locator('[data-overview-map]')
  ).toHaveCount(4);
  expect(await layout()).toEqual(beforeReopen);
});

test('manual tree previews fit real trunks and family placements survive reopening', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright manual tree support';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await expect(page.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden();
  await page.getByRole('tab', { name: /Terrain/ }).click();
  await page
    .locator('label')
    .filter({ has: page.locator('#terrain-mode-toggle') })
    .click();
  const hoverCell = async (gridX, gridY) => {
    const point = await page.evaluate(
      ({ gridX, gridY }) => {
        const gm = window.gameManager;
        const { camera, canvas, three } = gm.threeSceneManager;
        const tile = gm.spatial.tileWorldSize;
        camera.updateMatrixWorld(true);
        const projected = new three.Vector3(
          (gridX + 0.5) * tile,
          gm.getTerrainHeight(gridX, gridY) * gm.spatial.elevationUnit,
          (gridY + 0.5) * tile
        ).project(camera);
        const rect = canvas.getBoundingClientRect();
        return {
          x: rect.left + ((projected.x + 1) * rect.width) / 2,
          y: rect.top + ((1 - projected.y) * rect.height) / 2,
        };
      },
      { gridX, gridY }
    );
    await page.mouse.move(point.x, point.y);
  };
  await page.locator('[data-placeable="tree-thick-a"]').click();
  await hoverCell(0, 0);
  await page.waitForFunction(() => {
    const gm = window.gameManager;
    const mesh = gm.threeSceneManager.brushOverlay?._instanced;
    if (!mesh?.instanceColor || mesh.count !== 1) return false;
    const color = new gm.threeSceneManager.three.Color();
    mesh.getColorAt(0, color);
    return color.getHex() === 0xf59e0b;
  });
  await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.terrainEngine.emitPlaceableChanged(0, 0, 'tree-thick-a');
    await gm.placeableMeshPool.whenSettled();
  });
  await page.locator('[data-placeable="family-birch"]').click();
  await hoverCell(2, 2);
  await page.waitForFunction(
    () => window.gameManager.threeSceneManager.brushOverlay?._instanced?.count === 1
  );
  const placed = await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.terrainEngine.emitPlaceableChanged(2, 2, 'family-birch');
    await gm.placeableMeshPool.whenSettled();
    await gm.sceneAutosave.flush();
    return gm.placeableMeshPool.snapshotPlacements();
  });
  const thick = placed.find(({ placeableId }) => placeableId === 'tree-thick-a');
  const birch = placed.find(({ placeableId }) => /^tree-birch-/.test(placeableId || ''));
  expect(thick.persistedScale.x).toBeGreaterThanOrEqual(0.65);
  expect(thick.persistedScale.x).toBeLessThan(1);
  expect(thick.persistedScale.y).toBeCloseTo(thick.persistedScale.x);
  expect(birch.modelKey).toMatch(/^birch-/);
  expect(birch.variantKey).toBe(birch.placeableId);
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const restored = await page.evaluate(() =>
    window.gameManager.placeableMeshPool.snapshotPlacements()
  );
  expect(restored).toEqual(expect.arrayContaining([thick, birch]));
});

test('the removal brush deletes a manual chest without deleting Dungeon walls', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright removable chest';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const structures = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0 },
      { cols: 18, rows: 14 }
    );
    await gm.sceneAutosave.flush();
    return gm.terrainEngine.geometry
      .getStructures()
      .map(({ id }) => id)
      .sort();
  });
  expect(structures.length).toBeGreaterThan(0);
  await page.getByRole('tab', { name: /Terrain/ }).click();
  await page.locator('label:has(#terrain-mode-toggle)').click();
  await page.getByRole('button', { name: 'Iron Chest (Representative)' }).click();
  const cell = await page.evaluate(async () => {
    const gm = window.gameManager;
    const occupied = new Set(
      (await gm.placeableMeshPool.snapshotPlacements()).map(
        ({ gridX, gridY }) => `${gridX}:${gridY}`
      )
    );
    const { camera, canvas, three } = gm.threeSceneManager;
    const rect = canvas.getBoundingClientRect();
    const tile = gm.spatial.tileWorldSize;
    camera.updateMatrixWorld(true);
    for (let gridY = 2; gridY < gm.rows - 2; gridY++) {
      for (let gridX = 2; gridX < gm.cols - 2; gridX++) {
        if (occupied.has(`${gridX}:${gridY}`)) continue;
        const height = gm.getTerrainHeight(gridX, gridY);
        const point = new three.Vector3(
          (gridX + 0.5) * tile,
          height * gm.spatial.elevationUnit,
          (gridY + 0.5) * tile
        ).project(camera);
        const x = rect.left + ((point.x + 1) * rect.width) / 2;
        const y = rect.top + ((1 - point.y) * rect.height) / 2;
        const hit = gm.pickingService.pickGroundSync(x, y, canvas);
        if (
          document.elementFromPoint(x, y) === canvas &&
          hit?.grid?.gx === gridX &&
          hit.grid.gy === gridY
        )
          return { x, y, gridX, gridY };
      }
    }
    throw new Error('No visible Dungeon floor cell is available');
  });
  await page.mouse.click(cell.x, cell.y);
  await page.waitForFunction(
    ({ gridX, gridY }) =>
      [...(window.gameManager.placeableMeshPool._metadata.get('source-iron-chest') || [])].some(
        ([, { source }]) => source.gridX === gridX && source.gridY === gridY
      ),
    cell
  );
  await page.locator('label:has(#placeable-removal-toggle)').click();
  await page.mouse.click(cell.x, cell.y);
  await page.waitForFunction(
    ({ gridX, gridY }) =>
      ![...(window.gameManager.placeableMeshPool._metadata.get('source-iron-chest') || [])].some(
        ([, { source }]) => source.gridX === gridX && source.gridY === gridY
      ),
    cell
  );
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  expect(
    await page.evaluate(() =>
      window.gameManager.terrainEngine.geometry
        .getStructures()
        .map(({ id }) => id)
        .sort()
    )
  ).toEqual(structures);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const restored = await page.evaluate(async () => ({
    structures: window.gameManager.terrainEngine.geometry
      .getStructures()
      .map(({ id }) => id)
      .sort(),
    chests: (await window.gameManager.placeableMeshPool.snapshotPlacements()).filter(
      ({ modelKey }) => modelKey === 'source-iron-chest'
    ).length,
  }));
  expect(restored).toEqual({ structures, chests: 0 });
});

test('all representative source-pack models load and expose measurable support', async ({
  page,
}) => {
  await page.goto(hostURL);
  const result = await page.evaluate(async () => {
    const [{ default: ModelAssetCache }, postProcess, placeableGeometry, three] = await Promise.all(
      [
        import('/src/core/ModelAssetCache.js'),
        import('/src/core/ModelPostProcessing.js'),
        import('/src/scene/terrain/placeableModelGeometry.js'),
        import('three'),
      ]
    );
    const cache = new ModelAssetCache();
    cache.setThree(three);
    const rows = [];
    for (const key of [
      'source-medieval-wall-door',
      'source-dungeon-wall',
      'source-cave-entrance',
      'source-cave-stalagmite',
      'source-cave-column',
      'source-iron-chest',
      'mushroom-glow',
      'mushroom-giant-cap',
    ]) {
      const model = await cache.getModel(key);
      if (!model) {
        rows.push({ key, loaded: false });
        continue;
      }
      const bounds = new three.Box3().setFromObject(model, true);
      const support = postProcess.getModelSupportBounds(three, model);
      let preparedVertices = null;
      let preparedMaterials = null;
      if (/^source-cave-|^source-iron-chest$/.test(key)) {
        const prepared = placeableGeometry.createPlaceableModelGeometry(three, model);
        preparedVertices = prepared.geometry.attributes.position.count;
        preparedMaterials = Array.isArray(prepared.material) ? prepared.material.length : 1;
        prepared.geometry.dispose();
      }
      let texturedMaterials = 0;
      let nonOpaqueMaterials = 0;
      model.traverse((child) => {
        if (!child.isMesh) return;
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        texturedMaterials += materials.filter((material) => material?.map).length;
        nonOpaqueMaterials += materials.filter(
          (material) => !material || material.transparent || material.opacity !== 1
        ).length;
      });
      rows.push({
        key,
        loaded: true,
        height: bounds.max.y - bounds.min.y,
        minY: bounds.min.y,
        supportWidth: support.max.x - support.min.x,
        supportDepth: support.max.z - support.min.z,
        texturedMaterials,
        nonOpaqueMaterials,
        preparedVertices,
        preparedMaterials,
      });
    }
    return rows;
  });
  expect(result).toHaveLength(8);
  for (const row of result) {
    expect(row.loaded, row.key).toBe(true);
    expect(row.height, row.key).toBeGreaterThan(0.1);
    expect(row.minY, row.key).toBeCloseTo(0, 3);
    expect(row.supportWidth, row.key).toBeGreaterThan(0);
    expect(row.supportDepth, row.key).toBeGreaterThan(0);
    if (/^source-cave-(stalagmite|column)$/.test(row.key))
      expect(row.texturedMaterials, row.key).toBeGreaterThan(0);
    if (/^source-cave-|^source-iron-chest$/.test(row.key))
      expect(row.preparedVertices, row.key).toBeGreaterThan(0);
    if (/^mushroom-(glow|giant-cap)$/.test(row.key))
      expect(row.texturedMaterials, row.key).toBeGreaterThan(0);
    if (row.key === 'source-iron-chest') {
      expect(row.nonOpaqueMaterials).toBe(0);
      expect(row.preparedMaterials).toBeGreaterThan(1);
    }
  }
});

test('cave formations retain visible surface detail in diffuse underground light', async ({
  page,
}) => {
  await page.goto(hostURL);
  const measurements = await page.evaluate(async () => {
    const [{ default: ModelAssetCache }, { PlaceableMeshPool }, three] = await Promise.all([
      import('/src/core/ModelAssetCache.js'),
      import('/src/scene/terrain/PlaceableMeshPool.js'),
      import('three'),
    ]);
    const scene = new three.Scene();
    scene.add(new three.AmbientLight(0xe4e1df, 0.85));
    scene.add(new three.HemisphereLight(0xb6bed0, 0x514b47, 0.3));
    const cache = new ModelAssetCache();
    cache.setThree(three);
    const pool = new PlaceableMeshPool({
      gameManager: {
        is3DModeActive: () => true,
        threeSceneManager: { scene },
        terrainEngine: { biomeKey: 'cavern', biomeSeed: 42 },
        modelAssetCache: cache,
        spatial: {
          tileWorldSize: 1,
          elevationUnit: 1,
          gridToWorld: () => ({ x: 0, y: 0, z: 0 }),
        },
        getTerrainHeight: () => 0,
      },
      initialCapacity: 1,
      maxCapacity: 1,
      publishMetrics: false,
    });
    const renderer = new three.WebGLRenderer({ alpha: true, antialias: false });
    renderer.setSize(192, 192);
    renderer.setClearColor(0, 0);
    const target = new three.WebGLRenderTarget(192, 192);
    target.texture.colorSpace = three.SRGBColorSpace;
    const camera = new three.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 0.1, 50);
    const reports = [];
    try {
      for (const modelKey of ['source-cave-stalagmite', 'source-cave-column']) {
        const handle = await pool.addPlaceable(
          {
            type: 'plant',
            modelKey,
            placeableId: modelKey,
            biomeKey: 'cavern',
            biomeSeed: 42,
            gridX: 0,
            gridY: 0,
            gridOffsetX: 0,
            gridOffsetY: 0,
            angleRadians: 0,
            persistedScale: { x: 1, y: 1, z: 1 },
          },
          { strict: true }
        );
        await cache.whenModelReady(modelKey);
        for (const [x, z] of [
          [5, 7],
          [-7, 5],
        ]) {
          camera.position.set(x, 3.2, z);
          camera.lookAt(0, 1.1, 0);
          camera.updateMatrixWorld(true);
          renderer.setRenderTarget(target);
          renderer.render(scene, camera);
          const pixels = new Uint8Array(192 * 192 * 4);
          renderer.readRenderTargetPixels(target, 0, 0, 192, 192, pixels);
          const values = [];
          for (let index = 0; index < pixels.length; index += 4) {
            if (pixels[index + 3] < 250) continue;
            values.push(
              0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]
            );
          }
          values.sort((a, b) => a - b);
          reports.push({
            modelKey,
            angle: [x, z],
            pixels: values.length,
            contrast:
              values[Math.floor(values.length * 0.9)] - values[Math.floor(values.length * 0.1)],
          });
        }
        pool.removePlaceable({ __meshPoolHandle: handle });
      }
    } finally {
      pool.purgeAll();
      target.dispose();
      renderer.dispose();
    }
    return reports;
  });
  for (const measurement of measurements) {
    expect(measurement.pixels, JSON.stringify(measurement)).toBeGreaterThan(500);
    expect(measurement.contrast, JSON.stringify(measurement)).toBeGreaterThan(15);
  }
});

test('cavern cutaways follow each viewer and preserve a clickable floor after reopening', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright cavern cutaway');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );

  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'cavern', seed: 848467040, densityMultiplier: 0 },
      { cols: 25, rows: 25 }
    );
    await gm.sceneAutosave.flush();
  });
  const inspect = (viewer, cameraZ) =>
    viewer.evaluate((cameraZ) => {
      const gm = window.gameManager;
      const { camera, canvas, scene, three } = gm.threeSceneManager;
      const tile = gm.spatial.tileWorldSize;
      const floor = gm.getTerrainHeight(12, 12) * gm.spatial.elevationUnit;
      const target = new three.Vector3(12.5 * tile, floor, 12.5 * tile);
      camera.position.set(12.5 * tile, floor + 8 * tile, cameraZ * tile);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      const projected = target.clone().project(camera);
      const rect = canvas.getBoundingClientRect();
      const x = rect.left + ((projected.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - projected.y) * rect.height) / 2;
      const hit = gm.pickingService.pickGroundSync(x, y, canvas);
      const ray = new three.Raycaster();
      ray.setFromCamera(new three.Vector2(projected.x, projected.y), camera);
      const mesh = scene.getObjectByName('TerrainMesh');
      const first = ray.intersectObject(mesh)[0];
      let checksum = 0;
      const count = Math.min(mesh.geometry.drawRange.count, mesh.geometry.index.count);
      for (let index = 0; index < count; index++)
        checksum = (Math.imul(checksum, 31) + mesh.geometry.index.getX(index)) >>> 0;
      return {
        hit: hit?.grid,
        point: first?.point.toArray(),
        normal: first?.face?.normal.toArray(),
        focused: gm.token3DAdapter.getSelectedToken()?.id ?? null,
        checksum,
        gridTiles: scene.getObjectByName('GridBaseFill')?.count,
        floorTiles: Array.from({ length: gm.rows }, (_, z) =>
          Array.from({ length: gm.cols }, (_, x) => gm.getTerrainHeight(x, z) <= -5)
        )
          .flat()
          .filter(Boolean).length,
      };
    }, cameraZ);
  const result = await inspect(page, 36);
  expect(result.focused).toBeNull();
  expect(result.hit, JSON.stringify(result)).toEqual({ gx: 12, gy: 12 });
  expect((await inspect(page, -11)).hit).toEqual({ gx: 12, gy: 12 });
  await inspect(page, 36);
  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Cavern cutaway explorer');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 12, 12, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Cavern cutaway player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await playerContext.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.publicPlayerPresentation &&
        window.gameManager?.threeSceneManager?._boundaryWallCutaway
    );
    const playerView = await inspect(player, 36);
    expect(playerView.hit, JSON.stringify(playerView)).toEqual({ gx: 12, gy: 12 });
    expect(playerView.gridTiles).toBe(playerView.floorTiles);
    const hostGeometryChecksum = () =>
      page.evaluate(() => {
        const geometry =
          window.gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh').geometry;
        const count = Math.min(geometry.drawRange.count, geometry.index.count);
        let checksum = 0;
        for (let index = 0; index < count; index++)
          checksum = (Math.imul(checksum, 31) + geometry.index.getX(index)) >>> 0;
        return checksum;
      });
    const hostChecksum = await hostGeometryChecksum();
    const opposite = await inspect(player, -11);
    expect(opposite.hit).toEqual({ gx: 12, gy: 12 });
    expect(opposite.checksum).not.toBe(playerView.checksum);
    const hostAfter = await hostGeometryChecksum();
    expect(hostAfter).toBe(hostChecksum);
  } finally {
    await playerContext.close();
  }
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: 'Playwright cavern cutaway' });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.threeSceneManager?._boundaryWallCutaway
  );
  const restored = await inspect(page, 36);
  expect(restored.hit, JSON.stringify(restored)).toEqual({ gx: 12, gy: 12 });
});

test('the DM overview displays a navigable Dungeon floor plan', async ({ page }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright dungeon overview');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0, dungeonRoomCount: 6 },
      { cols: 25, rows: 25 }
    );
    await gm.sceneAutosave.flush();
  });
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await expect(overview).toBeVisible();
  await expect(overview.locator('[data-overview-map]')).toHaveCount(1);
  await expect(overview.locator('.overview-map-wall')).toHaveCount(1);
  expect(await overview.locator('[data-overview-door]').count()).toBeGreaterThan(0);
  const interior = await page.evaluate(() => {
    const walls = window.gameManager.terrainEngine.geometry.getStructures();
    const partition = walls.find((wall) => wall.name === 'Dungeon Room Partition');
    const doorway = walls.find((wall) => wall.opening && /Room Doorway/.test(wall.name));
    const path = document.querySelector('.overview-map-wall');
    return {
      partition: !!partition,
      doorway: !!doorway,
      solid:
        partition && path.isPointInFill(new DOMPoint(partition.xFeet * 2, partition.zFeet * 2)),
      open: doorway && !path.isPointInFill(new DOMPoint(doorway.xFeet * 2, doorway.zFeet * 2)),
    };
  });
  expect(interior).toEqual({ partition: true, doorway: true, solid: true, open: true });
  const svg = overview.locator('svg');
  const width = Number(await svg.getAttribute('width'));
  await overview.getByRole('button', { name: 'Zoom in overview' }).click();
  expect(Number(await svg.getAttribute('width'))).toBeGreaterThan(width);
  await overview.getByRole('button', { name: 'Fit overview' }).click();
  expect(Number(await svg.getAttribute('width'))).toBe(width);
  await page.keyboard.press('Escape');
  await expect(overview).toBeHidden();
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      {
        biomeKey: 'cavern',
        seed: 42,
        densityMultiplier: 0,
        cavernNetwork: { totalChambers: 3, outsideSides: [], outsideMode: 'separate' },
      },
      { cols: 25, rows: 25 }
    );
    await gm.sceneAutosave.flush();
  });
  await page.getByRole('button', { name: 'Open location overview' }).click();
  await expect(overview.locator('[data-overview-map]')).toHaveCount(3);
});

test('a foreground Dungeon boundary does not hide the usable floor', async ({ page, browser }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright dungeon cutaway');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0, dungeonRoomCount: 6 },
      { cols: 25, rows: 25 }
    );
  });
  await page.waitForFunction(
    () =>
      window.gameManager?.threeSceneManager?.scene.getObjectByName('ConstructionAssets') &&
      window.gameManager?.threeSceneManager?._boundaryWallCutaway?.wallModels.length > 0
  );
  const result = await page.evaluate(() => {
    const gm = window.gameManager;
    const { camera, canvas, scene, three } = gm.threeSceneManager;
    const boundary = gm.terrainEngine.geometry
      .getStructures()
      .find(({ name }) => name === 'Dungeon South Wall');
    if (!boundary) throw new Error('The Dungeon fixture has no southern perimeter wall');
    const target = new three.Vector3(boundary.xFeet / 5, 0, 23.5);
    camera.position.set(target.x, 5, 36);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    const ndc = target.clone().project(camera);
    const rect = canvas.getBoundingClientRect();
    const hit = gm.pickingService.pickGroundSync(
      rect.left + ((ndc.x + 1) * rect.width) / 2,
      rect.top + ((1 - ndc.y) * rect.height) / 2,
      canvas
    );
    const assets = scene.getObjectByName('ConstructionAssets');
    assets.updateMatrixWorld(true);
    const meshes = [];
    assets.traverseVisible((object) => {
      if (!object.isMesh) return;
      meshes.push({ object, raycast: object.raycast });
      object.raycast = object.isInstancedMesh
        ? three.InstancedMesh.prototype.raycast
        : three.Mesh.prototype.raycast;
    });
    const ray = new three.Raycaster();
    ray.setFromCamera(new three.Vector2(ndc.x, ndc.y), camera);
    const distance = ray.ray.origin.distanceTo(target);
    let blocked;
    try {
      blocked = ray
        .intersectObjects(
          meshes.map(({ object }) => object),
          false
        )
        .some(
          (entry) =>
            entry.distance < distance - 1e-5 &&
            (entry.object.userData.structureIds?.[entry.instanceId] ||
              entry.object.userData.structureId) === boundary.id
        );
    } finally {
      for (const { object, raycast } of meshes) object.raycast = raycast;
    }
    return { blocked, hit: hit?.grid, target: { gx: Math.floor(target.x), gy: 23 } };
  });
  expect(result.blocked, JSON.stringify(result)).toBe(false);
  expect(result.hit).toEqual(result.target);
  const rotation = await page.evaluate(() => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const { camera, scene, three } = manager;
    const boundary = gm.terrainEngine.geometry
      .getStructures()
      .find(({ name }) => name === 'Dungeon South Wall');
    const wallVisible = () => {
      const assets = scene.getObjectByName('ConstructionAssets');
      assets.updateMatrixWorld(true);
      const meshes = [];
      assets.traverseVisible((object) => {
        if (!object.isMesh) return;
        meshes.push({ object, raycast: object.raycast });
        object.raycast = object.isInstancedMesh
          ? three.InstancedMesh.prototype.raycast
          : three.Mesh.prototype.raycast;
      });
      try {
        const ray = new three.Raycaster(
          new three.Vector3(12.5, 1, 23.5),
          new three.Vector3(0, 0, 1),
          0,
          3
        );
        return ray
          .intersectObjects(
            meshes.map(({ object }) => object),
            false
          )
          .some(
            (entry) =>
              (entry.object.userData.structureIds?.[entry.instanceId] ||
                entry.object.userData.structureId) === boundary.id
          );
      } finally {
        for (const { object, raycast } of meshes) object.raycast = raycast;
      }
    };
    camera.position.set(12.5, 5, -11);
    camera.lookAt(12.5, 0, 12.5);
    manager._boundaryWallCutaway.update(camera);
    const restored = wallVisible();
    camera.position.set(12.5, 5, 36);
    camera.lookAt(12.5, 0, 23.5);
    manager._boundaryWallCutaway.update(camera);
    const cut = wallVisible();
    gm.terrainRebuilder.rebuild();
    const afterRebuild = wallVisible();
    return { restored, cut, afterRebuild };
  });
  expect(rotation).toEqual({ restored: true, cut: false, afterRebuild: false });
  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Dungeon cutaway explorer');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 12, 23, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Dungeon cutaway player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await context.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.publicPlayerPresentation &&
        window.gameManager?.threeSceneManager?._boundaryWallCutaway
    );
    const playerResult = await player.evaluate(() => {
      const gm = window.gameManager;
      const { camera, canvas, scene, three } = gm.threeSceneManager;
      const target = new three.Vector3(12.5, 0, 23.5);
      camera.position.set(12.5, 5, 36);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      const point = target.clone().project(camera);
      const rect = canvas.getBoundingClientRect();
      const picked = gm.pickingService.pickGroundSync(
        rect.left + ((point.x + 1) * rect.width) / 2,
        rect.top + ((1 - point.y) * rect.height) / 2,
        canvas
      );
      const ray = new three.Raycaster();
      ray.setFromCamera(new three.Vector2(point.x, point.y), camera);
      const first = ray.intersectObject(scene.getObjectByName('TerrainMesh'))[0];
      return { hit: picked?.grid, point: first?.point.toArray() };
    });
    expect(playerResult.hit, JSON.stringify(playerResult)).toEqual({ gx: 12, gy: 23 });
    expect(playerResult.point[1]).toBeCloseTo(0, 4);
    expect(playerResult.point[2]).toBeCloseTo(23.5, 4);
  } finally {
    await context.close();
  }
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: 'Playwright dungeon cutaway' });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.threeSceneManager?._boundaryWallCutaway?.wallModels.length > 0
  );
  const reopenedView = await page.evaluate(() => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    manager.camera.position.set(12.5, 5, 36);
    manager.camera.lookAt(12.5, 0, 23.5);
    manager._boundaryWallCutaway.update(manager.camera);
    const target = new manager.three.Vector3(12.5, 0, 23.5).project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const hit = gm.pickingService.pickGroundSync(
      rect.left + ((target.x + 1) * rect.width) / 2,
      rect.top + ((1 - target.y) * rect.height) / 2,
      manager.canvas
    );
    const hidden = manager._boundaryWallCutaway.wallModels.some((model) =>
      model.instances?.some(
        ({ index }) =>
          Math.abs(
            new manager.three.Matrix4()
              .fromArray(model.object.instanceMatrix.array, index * 16)
              .determinant()
          ) < 1e-8
      )
    );
    return { hit: hit?.grid, hidden };
  });
  expect(reopenedView).toEqual({ hit: { gx: 12, gy: 23 }, hidden: true });
});

test('Dungeon doorways are readable overhead without changing physical walls', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright Dungeon overhead doorway';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0, dungeonRoomCount: 6 },
      { cols: 25, rows: 25 }
    );
  });
  await page.waitForFunction(
    () =>
      window.gameManager?.threeSceneManager?.scene.getObjectByName('ConstructionAssets') &&
      window.gameManager?.threeSceneManager?._boundaryWallCutaway?.wallModels.length > 0
  );
  const host = await page.evaluate(() => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const { scene, three } = manager;
    const doorway = gm.terrainEngine.geometry
      .getStructures()
      .find(({ name }) => name.endsWith('Room Doorway'));
    if (!doorway) throw new Error('The Dungeon fixture has no room doorway');
    const physical = JSON.stringify(gm.terrainEngine.geometry.save());
    const target = new three.Vector3(doorway.xFeet / 5, 0, doorway.zFeet / 5).add(
      new three.Vector3(
        -Math.sin(doorway.angleRadians),
        0,
        Math.cos(doorway.angleRadians)
      ).multiplyScalar(0.1)
    );
    const jamb = target
      .clone()
      .add(
        new three.Vector3(
          Math.cos(doorway.angleRadians),
          0,
          Math.sin(doorway.angleRadians)
        ).multiplyScalar((doorway.openingWidthFeet / 2 + 0.5) / 5)
      );
    const hitWallModel = (point) => {
      const assets = scene.getObjectByName('ConstructionAssets');
      assets.updateMatrixWorld(true);
      const meshes = [];
      assets.traverseVisible((object) => {
        if (!object.isMesh) return;
        meshes.push({ object, raycast: object.raycast });
        object.raycast = object.isInstancedMesh
          ? three.InstancedMesh.prototype.raycast
          : three.Mesh.prototype.raycast;
      });
      try {
        const ray = new three.Raycaster(
          point.clone().add(new three.Vector3(0, 30, 0)),
          new three.Vector3(0, -1, 0)
        );
        return ray
          .intersectObjects(
            meshes.map(({ object }) => object),
            false
          )
          .some(
            (entry) =>
              (entry.object.userData.structureIds?.[entry.instanceId] ||
                entry.object.userData.structureId) === doorway.id
          );
      } finally {
        for (const { object, raycast } of meshes) object.raycast = raycast;
      }
    };
    manager.setTopDownView(true);
    const camera = manager.camera;
    camera.position.set(target.x, 30, target.z);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    manager._boundaryWallCutaway.update(camera);
    const ndc = target.clone().project(camera);
    const rect = manager.canvas.getBoundingClientRect();
    const picked = gm.pickingService.pickGroundSync(
      rect.left + ((ndc.x + 1) * rect.width) / 2,
      rect.top + ((1 - ndc.y) * rect.height) / 2,
      manager.canvas
    );
    const overhead = {
      doorway: hitWallModel(target),
      jamb: hitWallModel(jamb),
      picked: picked?.grid,
    };
    camera.position.set(target.x, 8, target.z + 20);
    camera.lookAt(target);
    manager._boundaryWallCutaway.update(camera);
    return {
      doorway,
      target: { x: target.x, z: target.z },
      overhead,
      restored: hitWallModel(target),
      unchanged: JSON.stringify(gm.terrainEngine.geometry.save()) === physical,
      physical,
    };
  });
  expect(host.overhead.doorway).toBe(false);
  expect(host.overhead.jamb).toBe(true);
  expect(host.overhead.picked).toEqual({
    gx: Math.floor(host.target.x),
    gy: Math.floor(host.target.z),
  });
  expect(host.restored).toBe(true);
  expect(host.unchanged).toBe(true);

  const invite = await page.evaluate(async (doorway) => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Dungeon doorway explorer');
    await library.flush();
    const normal = { x: -Math.sin(doorway.angleRadians), z: Math.cos(doorway.angleRadians) };
    const gridX = Math.floor((doorway.xFeet - normal.x * 2.5) / 5);
    const gridY = Math.floor((doorway.zFeet - normal.z * 2.5) / 5);
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, gridX, gridY, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Dungeon doorway player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  }, host.doorway);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await context.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.publicPlayerPresentation &&
        window.gameManager?.threeSceneManager?._boundaryWallCutaway
    );
    const result = await player.evaluate((doorway) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const { three } = manager;
      const target = new three.Vector3(doorway.xFeet / 5, 0, doorway.zFeet / 5).add(
        new three.Vector3(
          -Math.sin(doorway.angleRadians),
          0,
          Math.cos(doorway.angleRadians)
        ).multiplyScalar(0.1)
      );
      const before = JSON.stringify(gm.terrainEngine.geometry.save());
      manager.setTopDownView(true);
      const camera = manager.camera;
      camera.position.set(target.x, 30, target.z);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      manager._boundaryWallCutaway.update(camera);
      const ray = new three.Raycaster(
        target.clone().add(new three.Vector3(0, 30, 0)),
        new three.Vector3(0, -1, 0)
      );
      const overhead = ray.intersectObject(manager.scene.getObjectByName('TerrainMesh'))[0]?.point
        .y;
      camera.position.set(target.x, 8, target.z + 20);
      camera.lookAt(target);
      manager._boundaryWallCutaway.update(camera);
      const tilted = ray.intersectObject(manager.scene.getObjectByName('TerrainMesh'))[0]?.point.y;
      return {
        overhead,
        tilted,
        unchanged: JSON.stringify(gm.terrainEngine.geometry.save()) === before,
      };
    }, host.doorway);
    expect(result.overhead).toBeCloseTo(0, 4);
    expect(result.tilted).toBeGreaterThan(1.5);
    expect(result.unchanged).toBe(true);
    await player.evaluate((doorway) => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(doorway.xFeet / 5, 0, doorway.zFeet / 5);
      manager.camera.position.set(target.x, 30, target.z);
      manager.camera.lookAt(target);
      manager._boundaryWallCutaway.update(manager.camera);
    }, host.doorway);
    expect(
      await player.evaluate(
        () => window.gameManager.threeSceneManager._boundaryWallCutaway.hideLintels
      )
    ).toBe(true);
    expect(
      await page.evaluate(
        () => window.gameManager.threeSceneManager._boundaryWallCutaway.hideLintels
      )
    ).toBe(false);
  } finally {
    await context.close();
  }

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction((id) => {
    const gm = window.gameManager;
    const replacements =
      gm?.threeSceneManager?.scene.getObjectByName('ConstructionAssets')?.userData.replacements ||
      [];
    return (
      gm?.sceneAutosave?.ready &&
      gm?.threeSceneManager?._boundaryWallCutaway &&
      replacements.some(({ structureId }) => structureId === id)
    );
  }, host.doorway.id);
  const reopenedView = await page.evaluate((doorway) => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const { three } = manager;
    const target = new three.Vector3(doorway.xFeet / 5, 0, doorway.zFeet / 5).add(
      new three.Vector3(
        -Math.sin(doorway.angleRadians),
        0,
        Math.cos(doorway.angleRadians)
      ).multiplyScalar(0.1)
    );
    const wallMeshes = [];
    manager.scene.getObjectByName('ConstructionAssets').traverseVisible((object) => {
      if (!object.isMesh) return;
      wallMeshes.push({ object, raycast: object.raycast });
      object.raycast = object.isInstancedMesh
        ? three.InstancedMesh.prototype.raycast
        : three.Mesh.prototype.raycast;
    });
    const ray = new three.Raycaster(
      target.clone().add(new three.Vector3(0, 30, 0)),
      new three.Vector3(0, -1, 0)
    );
    const hitsDoorway = () =>
      ray
        .intersectObjects(
          wallMeshes.map(({ object }) => object),
          false
        )
        .some(
          (entry) =>
            (entry.object.userData.structureIds?.[entry.instanceId] ||
              entry.object.userData.structureId) === doorway.id
        );
    try {
      manager.setTopDownView(true);
      manager.camera.position.set(target.x, 30, target.z);
      manager.camera.lookAt(target);
      manager._boundaryWallCutaway.update(manager.camera);
      const overhead = hitsDoorway();
      manager.camera.position.set(target.x, 8, target.z + 20);
      manager.camera.lookAt(target);
      manager._boundaryWallCutaway.update(manager.camera);
      return {
        overhead,
        tilted: hitsDoorway(),
        physical: JSON.stringify(gm.terrainEngine.geometry.save()),
      };
    } finally {
      for (const { object, raycast } of wallMeshes) object.raycast = raycast;
    }
  }, host.doorway);
  expect(reopenedView.overhead).toBe(false);
  expect(reopenedView.tilted).toBe(true);
  expect(reopenedView.physical).toBe(host.physical);
});

test('the DM overview labels linked building levels and stairs', async ({ page }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright building overview');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const saved = await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.terrainEngine.placeStructure({
      id: 'overview-house',
      kind: 'building',
      xFeet: 60,
      zFeet: 60,
      heightFeet: 30,
      lengthFeet: 30,
      widthFeet: 25,
      building: { roof: 'gable' },
    });
    await gm.sceneAutosave.flush();
    return gm.campaignWorld.save();
  });
  expect(saved.maps.filter((map) => map.building)).toHaveLength(3);
  expect(saved.connections.filter((connection) => connection.kind === 'stairs')).toHaveLength(2);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  await expect(overview.locator('[data-overview-map]')).toHaveCount(4);
  await expect(overview.locator('[data-kind="stairs"]')).toHaveCount(4);
  await expect(overview).toContainText('Level +10 ft');
  await expect(overview).toContainText('Level +20 ft');
  const layout = await overview.locator('.location-overview-dialog').evaluate((dialog) => {
    const box = dialog.getBoundingClientRect();
    const root = dialog.parentElement.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      height: innerHeight,
      rootTop: root.top,
      rootBottom: root.bottom,
      scrollY: window.scrollY,
    };
  });
  expect(layout.top, JSON.stringify(layout)).toBeGreaterThanOrEqual(0);
  expect(layout.bottom, JSON.stringify(layout)).toBeLessThanOrEqual(layout.height);
});

test('dense cavern formations do not intersect boulders and remain clear after reopening', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright cavern clearance');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'cavern', seed: 848467040, densityMultiplier: 1.65 },
      { cols: 25, rows: 25 }
    );
    await gm.placeableMeshPool.whenSettled();
    await gm.sceneAutosave.flush();
  });
  const measure = () =>
    page.evaluate(async () => {
      const gm = window.gameManager;
      const pool = gm.placeableMeshPool;
      const three = gm.threeSceneManager.three;
      const { blocksCreatureMovement } = await import('/src/terrain/PlaceableCollision.js');
      const { naturalCavernRoutes } = await import('/src/terrain/generation/CavernInteriors.js');
      await pool.whenSettled();
      const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
      const items = [];
      const blockers = [];
      const geometries = [];
      for (const [key, entries] of pool._metadata) {
        const instanced = pool._groups.get(key).instancedMesh;
        const geometry = instanced.geometry.clone();
        geometry.computeBoundingBox();
        geometries.push(geometry);
        instanced.updateMatrixWorld(true);
        for (const [index, entry] of entries) {
          const model = entry.source.modelKey || '';
          const relevant = /^(source-cave-(stalagmite|column)|rock-medium-[234])$/.test(model);
          const routeSensitive =
            blocksCreatureMovement(entry.source) ||
            /^(source-cave-(stalagmite|column)|mushroom-(glow|giant-cap))$/.test(model);
          if (!relevant && !routeSensitive) continue;
          const matrix = new three.Matrix4();
          instanced.getMatrixAt(index, matrix);
          matrix.premultiply(instanced.matrixWorld);
          const box = geometry.boundingBox.clone().applyMatrix4(matrix);
          if (routeSensitive) blockers.push({ model, box });
          if (!relevant) continue;
          const mesh = new three.Mesh(geometry, material);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(matrix);
          mesh.updateMatrixWorld(true);
          items.push({
            model,
            grid: [entry.gx, entry.gy],
            box,
            mesh,
          });
        }
      }
      const formations = items.filter(({ model }) => model.startsWith('source-cave'));
      const boulders = items.filter(({ model }) => model.startsWith('rock-medium'));
      const formationOverlaps = [];
      for (const [index, first] of formations.entries())
        for (const second of formations.slice(index + 1)) {
          const common = first.box.clone().intersect(second.box);
          if (
            !common.isEmpty() &&
            common.max.x - common.min.x > 1e-6 &&
            common.max.y - common.min.y > 1e-6 &&
            common.max.z - common.min.z > 1e-6
          )
            formationOverlaps.push([first.grid, second.grid]);
        }
      const ray = new three.Raycaster();
      const direction = new three.Vector3(0, 1, 0);
      const intervals = (hits) => {
        const values = [];
        for (const hit of hits)
          if (!values.length || Math.abs(hit.point.y - values.at(-1)) > 1e-4)
            values.push(hit.point.y);
        const result = [];
        for (let index = 0; index + 1 < values.length; index += 2)
          result.push([values[index], values[index + 1]]);
        return result;
      };
      const overlaps = [];
      for (const formation of formations)
        for (const boulder of boulders) {
          const common = formation.box.clone().intersect(boulder.box);
          if (
            common.isEmpty() ||
            common.max.x - common.min.x < 0.02 ||
            common.max.y - common.min.y < 0.02 ||
            common.max.z - common.min.z < 0.02
          )
            continue;
          let intersecting = false;
          for (let z = 1; z <= 5 && !intersecting; z++)
            for (let x = 1; x <= 5 && !intersecting; x++) {
              ray.set(
                new three.Vector3(
                  common.min.x + ((common.max.x - common.min.x) * x) / 6,
                  Math.min(formation.box.min.y, boulder.box.min.y) - 1,
                  common.min.z + ((common.max.z - common.min.z) * z) / 6
                ),
                direction
              );
              const a = intervals(ray.intersectObject(formation.mesh));
              const b = intervals(ray.intersectObject(boulder.mesh));
              intersecting = a.some((first) =>
                b.some(
                  (second) => Math.min(first[1], second[1]) - Math.max(first[0], second[0]) > 0.02
                )
              );
            }
          if (intersecting) overlaps.push({ formation: formation.grid, boulder: boulder.grid });
        }
      const cavern = gm.terrainEngine.cavern;
      const routes = naturalCavernRoutes({
        cols: gm.cols,
        rows: gm.rows,
        getHeight: (x, z) => gm.getTerrainHeight(x, z),
        exits: cavern.exits,
        seed: cavern.seed,
      });
      const tile = gm.spatial.tileWorldSize;
      const blockedRoutes = [];
      const nearRouteBoulders = boulders.filter(({ grid: [x, z] }) =>
        routes.some(({ cells }) =>
          cells.some((cell) => Math.max(Math.abs(cell.x - x), Math.abs(cell.z - z)) <= 2)
        )
      ).length;
      for (const { side, cells } of routes)
        for (const { x, z } of cells) {
          const floor = gm.getTerrainHeight(x, z) * gm.spatial.elevationUnit;
          const body = new three.Box3(
            new three.Vector3(x * tile, floor, z * tile),
            new three.Vector3((x + 1) * tile, floor + tile, (z + 1) * tile)
          );
          for (const blocker of blockers) {
            const common = body.clone().intersect(blocker.box);
            if (
              !common.isEmpty() &&
              common.max.x - common.min.x > 1e-6 &&
              common.max.y - common.min.y > 1e-6 &&
              common.max.z - common.min.z > 1e-6
            )
              blockedRoutes.push({ side, x, z, model: blocker.model });
          }
        }
      for (const geometry of geometries) geometry.dispose();
      material.dispose();
      return {
        formations: formations.length,
        boulders: boulders.length,
        nearRouteBoulders,
        overlaps,
        formationOverlaps,
        blockedRoutes,
        placements: await pool.snapshotPlacements(),
      };
    });
  const initial = await measure();
  expect(initial.formations).toBeGreaterThan(35);
  expect(initial.boulders).toBeGreaterThan(0);
  expect(initial.overlaps).toEqual([]);
  expect(initial.formationOverlaps).toEqual([]);
  expect(initial.blockedRoutes).toEqual([]);
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: 'Playwright cavern clearance' });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.terrainEngine?.biomeKey === 'cavern'
  );
  const restored = await measure();
  expect(restored.overlaps).toEqual([]);
  expect(restored.formationOverlaps).toEqual([]);
  expect(restored.blockedRoutes).toEqual([]);
  const signature = (placements) =>
    placements.sort(
      (a, b) =>
        (a.modelKey || '').localeCompare(b.modelKey || '') || a.gridY - b.gridY || a.gridX - b.gridX
    );
  expect(signature(restored.placements)).toEqual(signature(initial.placements));
  await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    if (
      !gm.terrainEngine.generateBiomeElevation('cavern', {
        seed: 848467040,
        densityMultiplier: 1.65,
      })
    )
      throw new Error('Direct cavern regeneration did not start');
    await gm.placeableMeshPool.whenSettled();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  const direct = await measure();
  expect(direct.formations).toBeGreaterThan(35);
  expect(direct.boulders).toBeGreaterThan(0);
  expect(direct.overlaps).toEqual([]);
  expect(direct.formationOverlaps).toEqual([]);
  expect(direct.blockedRoutes).toEqual([]);
  expect(signature(direct.placements)).toEqual(signature(initial.placements));
  await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    if (!gm.terrainEngine.generateBiomeElevation('cavern', { seed: 4, densityMultiplier: 1.65 }))
      throw new Error('Second direct cavern regeneration did not start');
    await gm.placeableMeshPool.whenSettled();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await gm.sceneAutosave.flush();
  });
  const nearby = await measure();
  expect(nearby.nearRouteBoulders).toBeGreaterThan(0);
  expect(nearby.blockedRoutes).toEqual([]);
  expect(nearby.overlaps).toEqual([]);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: 'Playwright cavern clearance' })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.terrainEngine?.biomeKey === 'cavern'
  );
  const directRestored = await measure();
  expect(signature(directRestored.placements)).toEqual(signature(nearby.placements));
  expect(directRestored.blockedRoutes).toEqual([]);
  expect(directRestored.overlaps).toEqual([]);
  const moderate = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'cavern', seed: 848467040, densityMultiplier: 1 },
      { cols: 25, rows: 25 }
    );
    return (await gm.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
      /^source-cave-(stalagmite|column)$/.test(modelKey || '')
    ).length;
  });
  expect(initial.formations).toBeGreaterThan(moderate * 1.3);
  const regenerated = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'cavern', seed: 848467040, densityMultiplier: 1.65 },
      { cols: 25, rows: 25 }
    );
    return gm.placeableMeshPool.snapshotPlacements();
  });
  expect(signature(regenerated)).toEqual(signature(initial.placements));
});

test('a short walk waits for cold locomotion assets instead of sliding', async ({ page }) => {
  setBrowserTestTimeout(120000);
  let release;
  let requested = false;
  const gate = new Promise((resolve) => (release = resolve));
  await page.route('**/assets/animated-sprites/Walking.fbx', async (route) => {
    requested = true;
    await gate;
    await route.continue();
  });
  try {
    await page.goto(hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright cold walk');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        !window.gameManager.sceneAutosave.dirty &&
        !window.gameManager.sceneAutosave.writing
    );
    await expect(page.getByLabel('Shared session status')).toContainText('up to date');
    await page.evaluate(() => {
      const gm = window.gameManager;
      const creature = gm.tokenManager.createCreatureByType('mannequin');
      gm.tokenManager.addTokenToCollection(creature, 5, 5, 'mannequin');
      window.__coldWalkToken = gm.placedTokens.at(-1);
    });
    await expect.poll(() => requested).toBe(true);
    await page.waitForFunction(() => {
      const gm = window.gameManager;
      const token = window.__coldWalkToken;
      return token?.__threeMesh && !gm.token3DAdapter._tokenAnimationData.has(token);
    });
    const before = await page.evaluate(() => {
      const gm = window.gameManager;
      const token = window.__coldWalkToken;
      const start = { ...token.world };
      const result = gm.token3DAdapter.requestMoveToGrid(token, 6, 5);
      return { start, accepted: !!result };
    });
    expect(before.accepted).toBe(true);
    await page.waitForTimeout(700);
    const pending = await page.evaluate(() => ({
      world: { ...window.__coldWalkToken.world },
      animationsReady: window.gameManager.token3DAdapter._tokenAnimationData.has(
        window.__coldWalkToken
      ),
    }));
    expect(pending.animationsReady).toBe(false);
    expect(pending.world).toEqual(before.start);
    release();
    await page.waitForFunction(() => {
      const gm = window.gameManager;
      const token = window.__coldWalkToken;
      const data = gm.token3DAdapter._tokenAnimationData.get(token);
      return token.world.x > 5.55 && data?.actions.walk?.getEffectiveWeight() > 0;
    });
    const motion = await page.evaluate(async () => {
      const token = window.__coldWalkToken;
      const skins = [];
      token.__threeMesh.traverse((object) => {
        if (object.isSkinnedMesh) skins.push(object);
      });
      const leg = skins[0]?.skeleton.getBoneByName('mixamorigLeftUpLeg');
      if (!leg) throw new Error('The loaded creature has no left-leg animation bone');
      const rotation = leg.quaternion.clone();
      const start = token.world.x;
      await new Promise((resolve) => setTimeout(resolve, 130));
      return { angle: rotation.angleTo(leg.quaternion), distance: token.world.x - start };
    });
    expect(motion.distance).toBeGreaterThan(0);
    expect(motion.angle, JSON.stringify(motion)).toBeGreaterThan(0.005);
    await page.waitForFunction(
      () => !window.gameManager.token3DAdapter.isMovementInProgress(window.__coldWalkToken)
    );
    expect(await page.evaluate(() => window.__coldWalkToken.gridX)).toBe(6);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('a wet Geyser Basin displays more supported scenery at dense settings', async ({ page }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright geyser density');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { normalizeBiomeGenerationChoices } =
      await import('/src/config/biome/BiomeGenerationFamilies.js');
    const generate = async (density) => {
      await replaceCampaignBiome(
        gm,
        {
          ...normalizeBiomeGenerationChoices('geyserBasin', {
            variant: 'geyserBasin',
            moisture: 'wet',
            density,
          }),
          seed: 42,
          structures: false,
        },
        { cols: 12, rows: 12 }
      );
      await gm.sceneAutosave.flush();
      const placements = await gm.placeableMeshPool.snapshotPlacements();
      return {
        placements: placements.length,
        supported: placements.every(({ gridX, gridY }) => gm.getTerrainHeight(gridX, gridY) >= 0),
      };
    };
    return { sparse: await generate('sparse'), dense: await generate('dense') };
  });
  expect(result.dense.placements).toBeGreaterThan(result.sparse.placements);
  expect(result.dense.supported).toBe(true);
});

test('Salt Flats relief changes the rendered terrain and survives reopening', async ({ page }) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright Salt Flats relief';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'saltFlats', seed: 42, relief: 1, waterBias: 0, structures: false },
      { cols: 12, rows: 12 }
    );
    await gm.sceneAutosave.flush();
  });
  const old = await page.evaluate(() => window.gameManager.terrainEngine.save());
  expect(old.generationRecipe.values).not.toHaveProperty('saltFlatReliefVersion');

  const reopen = async () => {
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.terrainEngine?.biomeKey === 'saltFlats'
    );
  };
  await reopen();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(old);
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Desert/ }).click();
  await page.locator('#biome-structures-toggle').uncheck();
  if (!(await page.locator('#biome-seed-lock').isChecked()))
    await page.locator('label[for="biome-seed-lock"]').click();

  const generate = async (choice, relief) => {
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Desert' });
    await review.locator('[name="variant"]').selectOption('saltFlats');
    const control = review.locator('[name="relief"]');
    await expect(control).toBeVisible();
    await control.selectOption(choice);
    await submitBiomeReview(page, review.locator('button[type="submit"]'));
    await page.waitForFunction(
      (value) =>
        window.gameManager?.terrainEngine?.generationRecipe?.values?.relief === value &&
        window.gameManager?.terrainEngine?.generationRecipe?.values?.saltFlatReliefVersion === 1 &&
        !window.gameManager?.terrainRebuilder?._timer,
      relief
    );
    return page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.sceneAutosave.flush();
      const mesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
      const positions = mesh?.geometry?.attributes?.position;
      if (!positions?.count) throw new Error('Salt Flats terrain did not render');
      const ys = new Set();
      for (let index = 0; index < positions.count; index++) ys.add(positions.getY(index));
      return {
        terrain: gm.terrainEngine.save(),
        renderedHeights: [...ys].sort((a, b) => a - b),
      };
    });
  };
  const gentle = await generate('gentle', 0.7);
  const dramatic = await generate('dramatic', 1.4);
  expect(dramatic.terrain.biomeSeed).toBe(gentle.terrain.biomeSeed);
  expect(dramatic.terrain.heights).not.toEqual(gentle.terrain.heights);
  const span = (heights) => heights.at(-1) - heights[0];
  expect(span(dramatic.renderedHeights)).toBeGreaterThan(span(gentle.renderedHeights) + 0.05);
  await reopen();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
    dramatic.terrain
  );
});

for (const [biomeKey, size, structures, seed] of [
  ['castle', 50, true, 42],
  ['mountainCastle', 25, true, 42],
  ['city', 12, true, 42],
  ['riverLake', 12, false, 42],
  ['graveyard', 12, false, 7],
]) {
  test(`${biomeKey} density survives staged generation and reopening`, async ({ page }) => {
    setBrowserTestTimeout(180000);
    const campaignName = `Playwright ${biomeKey} density`;
    await page.goto(hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        !window.gameManager.sceneAutosave.dirty &&
        !window.gameManager.sceneAutosave.writing
    );
    const generated = await page.evaluate(
      async ({ biomeKey, size, structures, seed }) => {
        const gm = window.gameManager;
        const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
        const { normalizeBiomeGenerationChoices } =
          await import('/src/config/biome/BiomeGenerationFamilies.js');
        const generate = async (density) => {
          await replaceCampaignBiome(
            gm,
            {
              ...normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey, density }),
              seed,
              structures,
            },
            { cols: size, rows: size }
          );
          await gm.placeableMeshPool.whenSettled();
          const placements = await gm.placeableMeshPool.snapshotPlacements();
          const grounded = [];
          const three = gm.threeSceneManager.three;
          for (const [key, entries] of gm.placeableMeshPool._metadata) {
            const group = gm.placeableMeshPool._groups.get(key);
            if (!group.supportBounds)
              throw new Error('A generated tree has no ground support bounds');
            const mesh = group.instancedMesh;
            mesh.updateWorldMatrix(true, false);
            for (const [index, entry] of entries) {
              const matrix = new three.Matrix4();
              mesh.getMatrixAt(index, matrix);
              matrix.premultiply(mesh.matrixWorld);
              const bottom = group.supportBounds.clone().applyMatrix4(matrix).min.y;
              const floor = gm.getTerrainHeight(entry.gx, entry.gy) * gm.spatial.elevationUnit;
              grounded.push(Math.abs(bottom - floor) < 0.01 * gm.spatial.tileWorldSize);
            }
          }
          return { placements, grounded };
        };
        const sparse = await generate('sparse');
        const dense = await generate('dense');
        await gm.sceneAutosave.flush();
        return { sparse, dense };
      },
      { biomeKey, size, structures, seed }
    );
    expect(generated.dense.placements.length).toBeGreaterThan(generated.sparse.placements.length);
    expect(generated.dense.grounded.length).toBe(generated.dense.placements.length);
    expect(generated.dense.grounded.every(Boolean)).toBe(true);

    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (key) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.terrainEngine?.biomeKey === key,
      biomeKey
    );
    const reopened = await page.evaluate(async () => {
      await window.gameManager.placeableMeshPool.whenSettled();
      return window.gameManager.placeableMeshPool.snapshotPlacements();
    });
    const signature = (placements) =>
      [...placements].sort(
        (a, b) =>
          a.gridY - b.gridY || a.gridX - b.gridX || a.placeableId.localeCompare(b.placeableId)
      );
    expect(signature(reopened)).toEqual(signature(generated.dense.placements));
  });
}

test('water surfaces render for host and player without changing terrain picking or saves', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright water surface';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const setup = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { normalizeBiomeGenerationChoices } =
      await import('/src/config/biome/BiomeGenerationFamilies.js');
    await replaceCampaignBiome(
      gm,
      {
        ...normalizeBiomeGenerationChoices('riverLake', { variant: 'riverLake' }),
        seed: 42,
        densityMultiplier: 0,
        structures: false,
      },
      { cols: 25, rows: 25 }
    );
    const manager = gm.threeSceneManager;
    const initialWater = manager.scene.getObjectByName('TerrainWater');
    if (!initialWater) throw new Error('The generated lake has no water surface');
    const generatedTerrain = JSON.stringify(gm.terrainEngine.save());
    const wet = [];
    let dry = null;
    for (let z = 0; z < gm.rows; z++)
      for (let x = 0; x < gm.cols; x++) {
        const height = gm.getTerrainHeight(x, z);
        if (height < 0) wet.push({ x, z, height });
        else if (!dry && height === 0) dry = { x, z };
      }
    if (!wet.length || !dry) throw new Error('The lake fixture needs both water and dry ground');
    const library = gm.characterServices.library;
    const id = await library.create('Water viewer');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, dry.x, dry.z, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Water player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    manager.setTopDownView(true);
    const point = new manager.three.Vector3(wet[0].x + 0.5, 0, wet[0].z + 0.5);
    manager.camera.position.set(point.x, 30, point.z);
    manager.camera.lookAt(point);
    manager.camera.updateMatrixWorld(true);
    const ndc = point.clone().project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const picked = gm.pickingService.pickGroundSync(
      rect.left + ((ndc.x + 1) * rect.width) / 2,
      rect.top + ((1 - ndc.y) * rect.height) / 2,
      manager.canvas
    );
    const water = manager.scene.getObjectByName('TerrainWater');
    if (!water) throw new Error('The lake water disappeared after the scene update');
    const gl = manager.renderer.getContext();
    const pixels = () => {
      manager.renderer.render(manager.scene, manager.camera);
      const values = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(
        0,
        0,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        values
      );
      return values;
    };
    const withWater = pixels();
    water.visible = false;
    const withoutWater = pixels();
    water.visible = true;
    manager.renderer.render(manager.scene, manager.camera);
    const normalOpacity = water.material.opacity;
    manager.setTerrainMeshOpacity(0.5);
    const fadedOpacity = water.material.opacity;
    manager.setTerrainMeshOpacity(1);
    let changedPixels = 0;
    for (let index = 0; index < withWater.length; index += 4)
      if (
        Math.abs(withWater[index] - withoutWater[index]) +
          Math.abs(withWater[index + 1] - withoutWater[index + 1]) +
          Math.abs(withWater[index + 2] - withoutWater[index + 2]) >
        9
      )
        changedPixels++;
    return {
      invite: invitation.invite,
      wet: wet[0],
      picked: picked?.grid,
      pickedHeight: picked?.world.y,
      groundHeight: wet[0].height * gm.spatial.elevationUnit,
      terrain: JSON.stringify(gm.terrainEngine.save()),
      changedPixels,
      sameSurface: initialWater === water,
      sameTerrain: generatedTerrain === JSON.stringify(gm.terrainEngine.save()),
      normalOpacity,
      fadedOpacity,
    };
  });
  expect(setup.picked).toEqual({ gx: setup.wet.x, gy: setup.wet.z });
  expect(setup.pickedHeight).toBeCloseTo(setup.groundHeight, 5);
  expect(setup.changedPixels).toBeGreaterThan(100);
  expect(setup.sameTerrain).toBe(true);
  expect(setup.sameSurface).toBe(true);
  expect(setup.fadedOpacity).toBeLessThan(setup.normalOpacity);
  expect(await page.evaluate(() => JSON.stringify(window.gameManager.terrainEngine.save()))).toBe(
    setup.terrain
  );

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await context.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(setup.invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.publicPlayerPresentation &&
        window.gameManager?.threeSceneManager?.scene.getObjectByName('TerrainWater')
    );
    const playerView = await player.evaluate(({ x, z, height }) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const water = manager.scene.getObjectByName('TerrainWater');
      manager.setTopDownView(true);
      const point = new manager.three.Vector3(x + 0.5, 0, z + 0.5);
      manager.camera.position.set(point.x, 30, point.z);
      manager.camera.lookAt(point);
      manager.camera.updateMatrixWorld(true);
      const ndc = point.clone().project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const picked = gm.pickingService.pickGroundSync(
        rect.left + ((ndc.x + 1) * rect.width) / 2,
        rect.top + ((1 - ndc.y) * rect.height) / 2,
        manager.canvas
      );
      return {
        opacity: water.material.opacity,
        grid: picked?.grid,
        pickedHeight: picked?.world.y,
        groundHeight: height * gm.spatial.elevationUnit,
      };
    }, setup.wet);
    expect(playerView.opacity).toBeGreaterThan(0);
    expect(playerView.grid).toEqual({ gx: setup.wet.x, gy: setup.wet.z });
    expect(playerView.pickedHeight).toBeCloseTo(playerView.groundHeight, 5);
  } finally {
    await context.close();
  }
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.threeSceneManager?.scene.getObjectByName('TerrainWater')
  );
  expect(await page.evaluate(() => JSON.stringify(window.gameManager.terrainEngine.save()))).toBe(
    setup.terrain
  );
  const previousWaterId = await page.evaluate(
    () => window.gameManager.threeSceneManager.scene.getObjectByName('TerrainWater').uuid
  );
  await page.evaluate(
    ({ x, z }) => window.gameManager.terrainEngine.setHeightAt(x, z, 0),
    setup.wet
  );
  await page.waitForFunction(
    (previous) =>
      window.gameManager.threeSceneManager.scene.getObjectByName('TerrainWater')?.uuid !== previous,
    previousWaterId
  );
  const raisedStillCovered = await page.evaluate(({ x, z }) => {
    const manager = window.gameManager.threeSceneManager;
    const water = manager.scene.getObjectByName('TerrainWater');
    const ray = new manager.three.Raycaster(
      new manager.three.Vector3(x + 0.5, 10, z + 0.5),
      new manager.three.Vector3(0, -1, 0)
    );
    const hits = [];
    water.updateWorldMatrix(true, false);
    manager.three.Mesh.prototype.raycast.call(water, ray, hits);
    return hits.length > 0;
  }, setup.wet);
  expect(raisedStillCovered).toBe(false);
  await page.evaluate(() =>
    window.gameManager.terrainEngine.setBiome('grassland', { generateIfFlat: false })
  );
  await page.waitForFunction(
    () => !window.gameManager.threeSceneManager.scene.getObjectByName('TerrainWater')
  );
});

test('water remains visible in a connected building view', async ({ page }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright projected water');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'riverLake', seed: 42, densityMultiplier: 0, structures: false, waterBias: 0 },
      { cols: 25, rows: 25 }
    );
    for (let z = 8; z <= 16; z++)
      for (let x = 8; x <= 16; x++) gm.terrainEngine.setHeightAt(x, z, 0);
    await gm.sceneAutosave.flush();
    gm.terrainEngine.placeStructure({
      id: 'water-house',
      kind: 'building',
      xFeet: 60,
      zFeet: 60,
      heightFeet: 10,
      lengthFeet: 30,
      widthFeet: 25,
      building: { roof: 'flat', stairs: false, autoWindows: false },
    });
    await gm.sceneAutosave.flush();
    const owner = gm.campaignMapId;
    const floor = gm.campaignWorld
      .save()
      .maps.find((map) => map.building?.structureId === 'water-house');
    if (!floor) throw new Error('The water fixture has no connected building floor');
    await changeCampaignView(gm, { mapId: floor.id });
    await gm.token3DAdapter.syncMapProjections();
    const manager = gm.threeSceneManager;
    const water = manager.scene.getObjectByName(`MapProjectionWater:${owner}`);
    if (!water?.visible) throw new Error('The connected view has no projected water');
    const positions = water.geometry.getAttribute('position');
    if (positions.count < 3) throw new Error('The projected water has no visible surface');
    const target = new manager.three.Vector3()
      .fromBufferAttribute(positions, 0)
      .add(new manager.three.Vector3().fromBufferAttribute(positions, 1))
      .add(new manager.three.Vector3().fromBufferAttribute(positions, 2))
      .divideScalar(3);
    manager.setTopDownView(true);
    manager.camera.position.set(target.x, 30, target.z);
    manager.camera.lookAt(target);
    manager.camera.updateMatrixWorld(true);
    const gl = manager.renderer.getContext();
    const pixels = () => {
      manager.renderer.render(manager.scene, manager.camera);
      const values = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(
        0,
        0,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        values
      );
      return values;
    };
    const visible = pixels();
    water.visible = false;
    const hidden = pixels();
    water.visible = true;
    let changed = 0;
    for (let index = 0; index < visible.length; index += 4)
      if (
        Math.abs(visible[index] - hidden[index]) +
          Math.abs(visible[index + 1] - hidden[index + 1]) +
          Math.abs(visible[index + 2] - hidden[index + 2]) >
        9
      )
        changed++;
    return { changed, mapId: gm.campaignMapId, floorId: floor.id };
  });
  expect(result.mapId).toBe(result.floorId);
  expect(result.changed).toBeGreaterThan(100);
});

test('wet Blood Marsh retains supported density-controlled scenery', async ({ page }) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright Blood Marsh density';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { normalizeBiomeGenerationChoices } =
      await import('/src/config/biome/BiomeGenerationFamilies.js');
    const generate = async (density, size, seed) => {
      await replaceCampaignBiome(
        gm,
        {
          ...normalizeBiomeGenerationChoices('bloodMarsh', {
            variant: 'bloodMarsh',
            moisture: 'wet',
            density,
          }),
          seed,
          structures: false,
        },
        { cols: size, rows: size }
      );
      await gm.placeableMeshPool.whenSettled();
      await gm.sceneAutosave.flush();
      const placements = await gm.placeableMeshPool.snapshotPlacements();
      const feetPerWorld = 5 / gm.spatial.tileWorldSize;
      const supported = placements.every(({ gridX, gridY }) => {
        const height = gm.getTerrainHeight(gridX, gridY);
        const feet = height * gm.spatial.elevationUnit * feetPerWorld;
        const support = gm.terrainEngine.geometry.findSupport(
          (gridX + 0.5) * 5,
          (gridY + 0.5) * 5,
          {
            belowFeet: feet + 1e-6,
          }
        );
        return height >= -2 && support && Math.abs(support.heightFeet - feet) < 1e-5;
      });
      const three = gm.threeSceneManager.three;
      const grounded = [];
      for (const [key, entries] of gm.placeableMeshPool._metadata) {
        const group = gm.placeableMeshPool._groups.get(key);
        if (!group.supportBounds) continue;
        const mesh = group.instancedMesh;
        mesh.updateWorldMatrix(true, false);
        for (const [index, entry] of entries) {
          const matrix = new three.Matrix4();
          mesh.getMatrixAt(index, matrix);
          matrix.premultiply(mesh.matrixWorld);
          const bottom = group.supportBounds.clone().applyMatrix4(matrix).min.y;
          const floor = gm.getTerrainHeight(entry.gx, entry.gy) * gm.spatial.elevationUnit;
          grounded.push(Math.abs(bottom - floor) < 0.01 * gm.spatial.tileWorldSize);
        }
      }
      return { placements, supported, grounded, terrain: gm.terrainEngine.save() };
    };
    return {
      sparse: await generate('sparse', 12, 42),
      dense: await generate('dense', 12, 42),
      small: await generate('dense', 5, 0),
    };
  });
  expect(result.dense.placements.length).toBeGreaterThan(result.sparse.placements.length);
  expect(result.dense.supported).toBe(true);
  expect(result.dense.grounded.length).toBeGreaterThan(0);
  expect(result.dense.grounded.every(Boolean)).toBe(true);
  expect(result.small.placements.length).toBeGreaterThan(0);
  expect(result.small.supported).toBe(true);
  expect(result.small.grounded.length).toBeGreaterThan(0);
  expect(result.small.grounded.every(Boolean)).toBe(true);
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.terrainEngine?.biomeKey === 'bloodMarsh'
  );
  const restored = await page.evaluate(async () => ({
    terrain: window.gameManager.terrainEngine.save(),
    placements: await window.gameManager.placeableMeshPool.snapshotPlacements(),
  }));
  expect(restored.terrain).toEqual(result.small.terrain);
  const signature = (placements) =>
    [...placements].sort(
      (a, b) =>
        (a.modelKey || '').localeCompare(b.modelKey || '') || a.gridY - b.gridY || a.gridX - b.gridX
    );
  expect(signature(restored.placements)).toEqual(signature(result.small.placements));
});

wetTest('Swamp and Wetlands keep wet pockets and grounded scenery', async ({ page, browser }) => {
  // Four generated maps and three character loads take longer on software WebGL.
  setBrowserTestTimeout(process.env.CI ? 720000 : 120000);
  // This scenario tests grounding and persistence, not software-rendered shadows.
  if (process.env.CI) {
    await page.addInitScript(() => {
      window.__TT_ENABLE_SHADOWS__ = false;
    });
  }
  const campaignName = 'Playwright wetland scenery';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { normalizeBiomeGenerationChoices } =
      await import('/src/config/biome/BiomeGenerationFamilies.js');
    const generate = async (biomeKey, density, moisture, size) => {
      await replaceCampaignBiome(
        gm,
        {
          ...normalizeBiomeGenerationChoices(biomeKey, {
            variant: biomeKey,
            density,
            moisture,
          }),
          seed: 42,
          structures: false,
        },
        { cols: size, rows: size }
      );
      await gm.placeableMeshPool.whenSettled();
      await gm.sceneAutosave.flush();
      const placements = await gm.placeableMeshPool.snapshotPlacements();
      const grounded = [];
      const three = gm.threeSceneManager.three;
      for (const [key, entries] of gm.placeableMeshPool._metadata) {
        const group = gm.placeableMeshPool._groups.get(key);
        if (!group.supportBounds) continue;
        const mesh = group.instancedMesh;
        mesh.updateWorldMatrix(true, false);
        for (const [index, entry] of entries) {
          const matrix = new three.Matrix4();
          mesh.getMatrixAt(index, matrix);
          matrix.premultiply(mesh.matrixWorld);
          const bottom = group.supportBounds.clone().applyMatrix4(matrix).min.y;
          const floor = gm.getTerrainHeight(entry.gx, entry.gy) * gm.spatial.elevationUnit;
          grounded.push(Math.abs(bottom - floor) < 0.01 * gm.spatial.tileWorldSize);
        }
      }
      const terrain = gm.terrainEngine.save();
      return {
        placements,
        grounded,
        terrain,
        wet: terrain.heights.flat().some((height) => height < 0),
      };
    };
    return {
      small: await generate('swamp', 'dense', 'dry', 5),
      swamp: await generate('swamp', 'dense', 'wet', 12),
      sparse: await generate('wetlands', 'sparse', 'wet', 25),
      dense: await generate('wetlands', 'dense', 'wet', 25),
    };
  });
  for (const generated of [result.small, result.swamp, result.dense]) {
    expect(generated.wet).toBe(true);
    expect(generated.placements.length).toBeGreaterThan(0);
    expect(generated.grounded.length).toBeGreaterThan(0);
    expect(generated.grounded.every(Boolean)).toBe(true);
  }
  expect(result.dense.placements.length).toBeGreaterThan(result.sparse.placements.length);
  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Wetlands explorer');
    await library.flush();
    const placements = await gm.placeableMeshPool.snapshotPlacements();
    const occupied = new Set(placements.map(({ gridX, gridY }) => `${gridX}:${gridY}`));
    let cell = null;
    for (let y = 0; y < gm.rows && !cell; y++)
      for (let x = 0; x < gm.cols; x++)
        if (!occupied.has(`${x}:${y}`)) {
          cell = { x, y };
          break;
        }
    if (!cell) throw new Error('No open Wetlands cell for a player');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { token } = await placeSavedCharacter(gm, id, cell.x, cell.y, {
      appearance: 'mannequin',
    });
    await token.__threeMeshPromise;
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Wetlands player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const playerContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: process.env.CI ? 0.5 : 1,
  });
  try {
    if (process.env.CI) {
      await playerContext.addInitScript(() => {
        window.__TT_ENABLE_SHADOWS__ = false;
      });
    }
    const player = await playerContext.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.terrainEngine?.biomeKey === 'wetlands' &&
        window.gameManager?.placeableMeshPool?._metadata?.size > 0
    );
    const playerView = await player.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      return {
        heights: gm.terrainEngine.save().heights,
        placements: await gm.placeableMeshPool.snapshotPlacements(),
      };
    });
    expect(playerView.heights).toEqual(result.dense.terrain.heights);
    expect(playerView.placements.length).toBeGreaterThan(0);
  } finally {
    await playerContext.close();
  }
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.terrainEngine?.biomeKey === 'wetlands'
  );
  const restored = await page.evaluate(async () => ({
    terrain: window.gameManager.terrainEngine.save(),
    placements: await window.gameManager.placeableMeshPool.snapshotPlacements(),
  }));
  const signature = (placements) =>
    [...placements].sort(
      (a, b) =>
        (a.modelKey || '').localeCompare(b.modelKey || '') || a.gridY - b.gridY || a.gridX - b.gridX
    );
  expect(restored.terrain).toEqual(result.dense.terrain);
  expect(signature(restored.placements)).toEqual(signature(result.dense.placements));
});

for (const [biomeKey, seed, relief, belowZero] of [
  ['steppe', 1, 'balanced', false],
  ['tundra', 7, 'balanced', false],
  ['screeSlope', 2, 'gentle', true],
]) {
  test(`${biomeKey} density includes supported terrain`, async ({ page }) => {
    setBrowserTestTimeout(120000);
    const campaignName = `Playwright ${biomeKey} level scenery`;
    await page.goto(hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        !window.gameManager.sceneAutosave.dirty &&
        !window.gameManager.sceneAutosave.writing
    );
    const generated = await page.evaluate(
      async ({ key, fixedSeed, reliefChoice, allowBelowZero }) => {
        const gm = window.gameManager;
        const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
        const { normalizeBiomeGenerationChoices } =
          await import('/src/config/biome/BiomeGenerationFamilies.js');
        const generate = async (density) => {
          await replaceCampaignBiome(
            gm,
            {
              ...normalizeBiomeGenerationChoices(key, {
                variant: key,
                density,
                relief: reliefChoice,
              }),
              seed: fixedSeed,
              structures: false,
            },
            { cols: 12, rows: 12 }
          );
          await gm.placeableMeshPool.whenSettled();
          await gm.sceneAutosave.flush();
          const placements = await gm.placeableMeshPool.snapshotPlacements();
          const grounded = [];
          const three = gm.threeSceneManager.three;
          for (const [key, entries] of gm.placeableMeshPool._metadata) {
            const group = gm.placeableMeshPool._groups.get(key);
            if (!group.supportBounds) continue;
            const mesh = group.instancedMesh;
            mesh.updateWorldMatrix(true, false);
            for (const [index, entry] of entries) {
              const matrix = new three.Matrix4();
              mesh.getMatrixAt(index, matrix);
              matrix.premultiply(mesh.matrixWorld);
              const bottom = group.supportBounds.clone().applyMatrix4(matrix).min.y;
              const floor = gm.getTerrainHeight(entry.gx, entry.gy) * gm.spatial.elevationUnit;
              grounded.push(Math.abs(bottom - floor) < 0.01 * gm.spatial.tileWorldSize);
            }
          }
          return {
            placements,
            grounded,
            level: placements.filter(({ gridX, gridY }) => gm.getTerrainHeight(gridX, gridY) === 0)
              .length,
            below: placements.filter(({ gridX, gridY }) => gm.getTerrainHeight(gridX, gridY) < 0)
              .length,
            supported: placements.every(
              ({ gridX, gridY }) =>
                Number.isFinite(gm.getTerrainHeight(gridX, gridY)) &&
                (allowBelowZero || gm.getTerrainHeight(gridX, gridY) >= 0)
            ),
            terrain: gm.terrainEngine.save(),
          };
        };
        return { sparse: await generate('sparse'), dense: await generate('dense') };
      },
      { key: biomeKey, fixedSeed: seed, reliefChoice: relief, allowBelowZero: belowZero }
    );
    expect(generated.dense.placements.length).toBeGreaterThan(generated.sparse.placements.length);
    expect(belowZero ? generated.dense.below : generated.dense.level).toBeGreaterThan(0);
    expect(generated.dense.supported).toBe(true);
    expect(generated.dense.grounded.length).toBeGreaterThan(0);
    expect(generated.dense.grounded.every(Boolean)).toBe(true);
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (key) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.terrainEngine?.biomeKey === key,
      biomeKey
    );
    expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
      generated.dense.terrain
    );
  });
}

test('Fungal Grove mushrooms render for host and player and survive reopening', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright fungal mushroom models';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  const host = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(gm, { biomeKey: 'fungalGrove', seed: 42 }, { cols: 25, rows: 25 });
    await gm.placeableMeshPool.whenSettled();
    gm.threeSceneManager.refreshLocalLighting();
    await gm.sceneAutosave.flush();
    const three = gm.threeSceneManager.three;
    const { naturalCavernRoutes } = await import('/src/terrain/generation/CavernInteriors.js');
    const routes = naturalCavernRoutes({
      cols: gm.cols,
      rows: gm.rows,
      getHeight: (x, z) => gm.getTerrainHeight(x, z),
      exits: gm.terrainEngine.cavern.exits,
      seed: gm.terrainEngine.cavern.seed,
    });
    const tile = gm.spatial.tileWorldSize;
    const routeBodies = routes.flatMap(({ cells }) =>
      cells.map(({ x, z }) => {
        const floor = gm.getTerrainHeight(x, z) * gm.spatial.elevationUnit;
        return new three.Box3(
          new three.Vector3(x * tile, floor, z * tile),
          new three.Vector3((x + 1) * tile, floor + tile, (z + 1) * tile)
        );
      })
    );
    const models = [];
    for (const [key, entries] of gm.placeableMeshPool._metadata) {
      const group = gm.placeableMeshPool._groups.get(key);
      const mesh = group.instancedMesh;
      mesh.updateWorldMatrix(true, false);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const [index, entry] of entries) {
        if (!/^mushroom-(glow|giant-cap)$/.test(entry.source.modelKey || '')) continue;
        const matrix = new three.Matrix4();
        mesh.getMatrixAt(index, matrix);
        matrix.premultiply(mesh.matrixWorld);
        const box = mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
        models.push({
          modelKey: entry.source.modelKey,
          bottom: box.min.y,
          floor: gm.getTerrainHeight(entry.gx, entry.gy) * gm.spatial.elevationUnit,
          height: box.max.y - box.min.y,
          visible: mesh.visible && mesh.count > index,
          textured: materials.every((material) => material.map?.image?.complete),
          emissive: materials.every((material) => material.emissiveIntensity > 0),
          blocksRoute: routeBodies.some((body) => {
            const common = body.clone().intersect(box);
            return (
              !common.isEmpty() &&
              common.max.x - common.min.x > 1e-6 &&
              common.max.y - common.min.y > 1e-6 &&
              common.max.z - common.min.z > 1e-6
            );
          }),
        });
      }
    }
    const placements = (await gm.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
      /^mushroom-(glow|giant-cap)$/.test(modelKey || '')
    );
    return {
      models,
      placements,
      lights:
        gm.threeSceneManager.scene.getObjectByName('UndergroundLocalLights')?.children.length || 0,
    };
  });
  for (const key of ['mushroom-glow', 'mushroom-giant-cap']) {
    const models = host.models.filter((model) => model.modelKey === key);
    expect(models.length).toBeGreaterThan(0);
    for (const model of models) {
      expect(model.visible).toBe(true);
      expect(model.textured).toBe(true);
      expect(model.bottom).toBeCloseTo(model.floor, 4);
      expect(model.blocksRoute).toBe(false);
      if (key === 'mushroom-glow') expect(model.emissive).toBe(true);
    }
  }
  expect(
    host.models.find((model) => model.modelKey === 'mushroom-giant-cap').height
  ).toBeGreaterThan(host.models.find((model) => model.modelKey === 'mushroom-glow').height * 3);
  expect(host.lights).toBeGreaterThan(0);
  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Fungal Grove explorer');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 12, 12, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Fungal Grove player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const player = await playerContext.newPage();
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(() => {
      const entries = [
        ...(window.gameManager?.placeableMeshPool?._metadata?.values() || []),
      ].flatMap((group) => [...group.values()]);
      return ['mushroom-glow', 'mushroom-giant-cap'].every((key) =>
        entries.some(({ source }) => source.modelKey === key)
      );
    });
    const playerView = await player.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      const placements = (await gm.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
        /^mushroom-(glow|giant-cap)$/.test(modelKey || '')
      );
      const groups = [...gm.placeableMeshPool._groups.entries()].filter(([key]) =>
        /^mushroom-(glow|giant-cap)$/.test(key)
      );
      return {
        placements,
        groupCount: groups.length,
        visible: groups.every(
          ([, group]) => group.instancedMesh.visible && group.instancedMesh.count > 0
        ),
      };
    });
    expect(playerView.groupCount).toBe(2);
    expect(playerView.visible).toBe(true);
    expect(new Set(playerView.placements.map(({ modelKey }) => modelKey))).toEqual(
      new Set(['mushroom-glow', 'mushroom-giant-cap'])
    );
    for (const mushroom of playerView.placements)
      expect(host.placements).toContainEqual(
        expect.objectContaining({
          modelKey: mushroom.modelKey,
          gridX: mushroom.gridX,
          gridY: mushroom.gridY,
          persistedScale: mushroom.persistedScale,
        })
      );
  } finally {
    await playerContext.close();
  }
  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.terrainEngine?.biomeKey === 'fungalGrove'
  );
  const restored = await page.evaluate(async () =>
    (await window.gameManager.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
      /^mushroom-(glow|giant-cap)$/.test(modelKey || '')
    )
  );
  const signature = (placements) =>
    placements
      .map(({ modelKey, gridX, gridY, persistedScale }) => ({
        modelKey,
        gridX,
        gridY,
        persistedScale,
      }))
      .sort((a, b) => a.gridY - b.gridY || a.gridX - b.gridX);
  expect(signature(restored)).toEqual(signature(host.placements));
});

for (const biomeKey of ['cavern', 'crystalSpires']) {
  test(`${biomeKey} formations render for host and player and survive reopening`, async ({
    page,
    browser,
  }) => {
    setBrowserTestTimeout(120000);
    const campaignName = `Playwright ${biomeKey} formations`;
    await page.goto(hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        !window.gameManager.sceneAutosave.dirty &&
        !window.gameManager.sceneAutosave.writing
    );
    const host = await page.evaluate(async (key) => {
      const gm = window.gameManager;
      const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
      const { cavernEntranceCells } = await import('/src/terrain/generation/CavernInteriors.js');
      await replaceCampaignBiome(gm, { biomeKey: key, seed: 42 }, { cols: 25, rows: 25 });
      await gm.placeableMeshPool.whenSettled();
      gm.threeSceneManager.refreshLocalLighting();
      await gm.sceneAutosave.flush();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      while (gm.terrainRebuilder._timer)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      const pool = gm.placeableMeshPool;
      const three = gm.threeSceneManager.three;
      const terrainMesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
      const gridPositions = gm.threeSceneManager.scene
        .getObjectByName('GridLineFrame')
        .geometry.getAttribute('position');
      const passages = new Set(
        gm.terrainEngine.cavern.exits.flatMap((side) =>
          cavernEntranceCells(side, 25, 25).map(({ x, z }) => `${x}:${z}`)
        )
      );
      const measurements = [];
      for (const [groupKey, entries] of pool._metadata) {
        const group = pool._groups.get(groupKey);
        const mesh = group.instancedMesh;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        mesh.updateMatrixWorld(true);
        for (const [index, entry] of entries) {
          if (!/^source-cave-(stalagmite|column)$/.test(entry.source.modelKey || '')) continue;
          const matrix = new three.Matrix4();
          mesh.getMatrixAt(index, matrix);
          matrix.premultiply(mesh.matrixWorld);
          const box = mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
          const support = group.supportBounds.clone().applyMatrix4(matrix);
          const size = box.getSize(new three.Vector3());
          const tile = gm.spatial.tileWorldSize;
          const level = gm.getTerrainHeight(entry.gx, entry.gy);
          let supported = true;
          for (
            let z = Math.floor((support.min.z + 1e-6) / tile);
            z <= Math.floor((support.max.z - 1e-6) / tile);
            z++
          )
            for (
              let x = Math.floor((support.min.x + 1e-6) / tile);
              x <= Math.floor((support.max.x - 1e-6) / tile);
              x++
            )
              if (
                x < 0 ||
                z < 0 ||
                x >= gm.cols ||
                z >= gm.rows ||
                gm.getTerrainHeight(x, z) !== level
              )
                supported = false;
          const center = gm.spatial.gridToWorld(entry.gx + 0.5, entry.gy + 0.5, 0);
          const hit = new three.Raycaster(
            new three.Vector3(center.x, 100, center.z),
            new three.Vector3(0, -1, 0)
          ).intersectObject(terrainMesh, false)[0];
          const gridHeights = [];
          for (let i = 0; i < gridPositions.count; i += 2) {
            const x = gridPositions.getX(i);
            const z = gridPositions.getZ(i);
            const x2 = gridPositions.getX(i + 1);
            const z2 = gridPositions.getZ(i + 1);
            if (
              x === entry.gx &&
              z === entry.gy &&
              ((x2 === x + 1 && z2 === z) || (x2 === x && z2 === z + 1))
            )
              gridHeights.push(gridPositions.getY(i));
          }
          measurements.push({
            width: size.x,
            height: size.y,
            depth: size.z,
            minX: box.min.x - center.x,
            maxX: box.max.x - center.x,
            minZ: box.min.z - center.z,
            maxZ: box.max.z - center.z,
            bottom: box.min.y,
            floor: gm.getTerrainHeight(entry.gx, entry.gy) * gm.spatial.elevationUnit,
            terrain: hit?.point.y ?? null,
            supported,
            gridHeights,
            passage: passages.has(`${entry.gx}:${entry.gy}`),
          });
        }
      }
      const placements = (await pool.snapshotPlacements()).filter(({ modelKey }) =>
        /^source-cave-(stalagmite|column)$/.test(modelKey || '')
      );
      const map = gm.campaignWorld.save().maps.find(({ id }) => id === gm.campaignMapId);
      return {
        placements,
        measurements,
        depthGroups: [...pool._groups.values()]
          .filter(({ instancedMesh }) => instancedMesh.name.startsWith('Placeables:source-cave-'))
          .map(({ instancedMesh, depthPrepass }) => ({
            count: instancedMesh.count,
            depthCount: depthPrepass?.count ?? null,
            textured: (Array.isArray(instancedMesh.material)
              ? instancedMesh.material
              : [instancedMesh.material]
            ).every((material) => Boolean(material.map?.image)),
          })),
        sightCount: map.terrain.sightBounds.length,
        lights:
          gm.threeSceneManager.scene.getObjectByName('UndergroundLocalLights')?.children.length ||
          0,
        tileSize: gm.spatial.tileWorldSize,
      };
    }, biomeKey);
    expect(host.placements.length).toBeGreaterThan(0);
    expect(host.measurements).toHaveLength(host.placements.length);
    expect(host.depthGroups.length).toBeGreaterThan(0);
    expect(host.depthGroups.every(({ textured }) => textured)).toBe(true);
    const sizes = host.placements.map(({ persistedScale }) => persistedScale.y);
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeGreaterThan(2);
    expect(
      host.placements.some(
        ({ gridOffsetX, gridOffsetY }) => Math.abs(gridOffsetX) > 0.2 || Math.abs(gridOffsetY) > 0.2
      )
    ).toBe(true);
    expect(
      host.measurements.some(
        ({ minX, maxX, minZ, maxZ }) =>
          minX < -host.tileSize / 2 ||
          maxX > host.tileSize / 2 ||
          minZ < -host.tileSize / 2 ||
          maxZ > host.tileSize / 2
      )
    ).toBe(true);
    for (const item of host.measurements) {
      expect(item.passage).toBe(false);
      expect(item.bottom).toBeCloseTo(item.floor, 4);
      expect(item.terrain).toBeCloseTo(item.floor, 4);
      expect(item.supported).toBe(true);
      expect(item.gridHeights.some((height) => Math.abs(height - item.floor - 0.004) < 1e-4)).toBe(
        true
      );
      expect(item.width).toBeGreaterThan(0);
      expect(item.depth).toBeGreaterThan(0);
      if (biomeKey === 'crystalSpires')
        expect(item.height / Math.max(item.width, item.depth)).toBeGreaterThan(3);
    }
    if (biomeKey === 'cavern') expect(host.sightCount).toBeGreaterThan(0);
    else {
      expect(host.sightCount).toBe(0);
      expect(host.depthGroups.length).toBeGreaterThan(0);
      expect(host.depthGroups.every(({ count, depthCount }) => depthCount === count)).toBe(true);
      expect(host.lights).toBeGreaterThan(0);
      expect(host.lights).toBeLessThanOrEqual(8);
    }
    const invite = await page.evaluate(async (key) => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const id = await library.create(`${key} explorer`);
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      await placeSavedCharacter(gm, id, 12, 12, { appearance: 'mannequin' });
      await gm.sceneAutosave.flush();
      const invitation = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: `${key} player` },
      ]);
      await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
      return invitation.invite;
    }, biomeKey);
    const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const player = await playerContext.newPage();
      await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
      await player.waitForFunction(
        (key) =>
          window.gameManager?.terrainEngine?.biomeKey === key &&
          [...(window.gameManager?.placeableMeshPool?._metadata?.values() || [])].some((entries) =>
            [...entries.values()].some(({ source }) =>
              /^source-cave-(stalagmite|column)$/.test(source?.modelKey || '')
            )
          ),
        biomeKey
      );
      const playerView = await player.evaluate(async () => {
        const gm = window.gameManager;
        const placements = (await gm.placeableMeshPool.snapshotPlacements()).filter(
          ({ modelKey }) => /^source-cave-(stalagmite|column)$/.test(modelKey || '')
        );
        gm.threeSceneManager.refreshLocalLighting();
        return {
          placements,
          depthGroups: [...gm.placeableMeshPool._groups.values()]
            .filter(({ instancedMesh }) => instancedMesh.name.startsWith('Placeables:source-cave-'))
            .map(({ instancedMesh, depthPrepass }) => ({
              count: instancedMesh.count,
              depthCount: depthPrepass?.count ?? null,
              textured: (Array.isArray(instancedMesh.material)
                ? instancedMesh.material
                : [instancedMesh.material]
              ).every((material) => Boolean(material.map?.image)),
            })),
          lights:
            gm.threeSceneManager.scene.getObjectByName('UndergroundLocalLights')?.children.length ||
            0,
        };
      });
      expect(playerView.placements.length).toBeGreaterThan(0);
      expect(playerView.depthGroups.length).toBeGreaterThan(0);
      expect(playerView.depthGroups.every(({ textured }) => textured)).toBe(true);
      if (biomeKey === 'crystalSpires') {
        expect(playerView.lights).toBeGreaterThan(0);
        expect(playerView.depthGroups.length).toBeGreaterThan(0);
        expect(playerView.depthGroups.every(({ count, depthCount }) => depthCount === count)).toBe(
          true
        );
      }
      for (const formation of playerView.placements)
        expect(host.placements).toContainEqual(
          expect.objectContaining({
            modelKey: formation.modelKey,
            gridX: formation.gridX,
            gridY: formation.gridY,
            persistedScale: formation.persistedScale,
            angleRadians: formation.angleRadians,
            gridOffsetX: formation.gridOffsetX,
            gridOffsetY: formation.gridOffsetY,
          })
        );
    } finally {
      await playerContext.close();
    }
    await page.reload();
    const reopened = page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName });
    await reopened.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForFunction(
      (key) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.terrainEngine?.biomeKey === key,
      biomeKey
    );
    const restored = await page.evaluate(async () =>
      (await window.gameManager.placeableMeshPool.snapshotPlacements()).filter(({ modelKey }) =>
        /^source-cave-(stalagmite|column)$/.test(modelKey || '')
      )
    );
    const signature = (placements) =>
      placements
        .map(
          ({ modelKey, gridX, gridY, persistedScale, angleRadians, gridOffsetX, gridOffsetY }) => ({
            modelKey,
            gridX,
            gridY,
            persistedScale,
            angleRadians,
            gridOffsetX,
            gridOffsetY,
          })
        )
        .sort((a, b) => a.gridY - b.gridY || a.gridX - b.gridX);
    expect(signature(restored)).toEqual(signature(host.placements));
    const reopenedFloor = await page.evaluate(async () => {
      const gm = window.gameManager;
      while (gm.terrainRebuilder._timer)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      const first = (await gm.placeableMeshPool.snapshotPlacements()).find(({ modelKey }) =>
        /^source-cave-(stalagmite|column)$/.test(modelKey || '')
      );
      const center = gm.spatial.gridToWorld(first.gridX + 0.5, first.gridY + 0.5, 0);
      const t = gm.threeSceneManager.three;
      const mesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
      const hit = new t.Raycaster(
        new t.Vector3(center.x, 100, center.z),
        new t.Vector3(0, -1, 0)
      ).intersectObject(mesh, false)[0];
      return {
        terrain: hit?.point.y ?? null,
        floor: gm.getTerrainHeight(first.gridX, first.gridY) * gm.spatial.elevationUnit,
      };
    });
    expect(reopenedFloor.terrain).toBeCloseTo(reopenedFloor.floor, 4);
  });
}

test('regenerated Crystal Spires remain visible as the camera moves', async ({ page }) => {
  const campaignName = 'Playwright crystal visibility';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () => window.gameManager?.sceneAutosave?.ready && !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'crystalSpires', seed: 42, densityMultiplier: 1 },
      { cols: 25, rows: 25 }
    );
    for (const group of gm.placeableMeshPool._groups.values())
      if (group.instancedMesh.count) group.instancedMesh.computeBoundingSphere();
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'crystalSpires', seed: 1513926253, densityMultiplier: 1.65 },
      { cols: 25, rows: 25 }
    );
    const manager = gm.threeSceneManager;
    manager.restoreView({
      ...manager.snapshotView(),
      target: { x: 8.5276, y: -8 * gm.spatial.elevationUnit, z: 9.1285 },
      yaw: 3.6565,
      pitch: 1.4286,
      zoom: 1.5315,
      isometric: true,
      topDown: false,
      manualLock: true,
      orbit: null,
    });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const t = manager.three;
    const camera = manager.camera;
    camera.updateMatrixWorld(true);
    const frustum = new t.Frustum().setFromProjectionMatrix(
      new t.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    );
    let visibleInstances = 0;
    const incorrectlyCulled = [];
    for (const [key, entries] of gm.placeableMeshPool._metadata) {
      if (!key.startsWith('source-cave-stalagmite')) continue;
      const group = gm.placeableMeshPool._groups.get(key);
      const mesh = group.instancedMesh;
      mesh.updateMatrixWorld(true);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      let visible = 0;
      for (const [index] of entries) {
        const matrix = new t.Matrix4();
        mesh.getMatrixAt(index, matrix);
        matrix.premultiply(mesh.matrixWorld);
        if (frustum.intersectsBox(mesh.geometry.boundingBox.clone().applyMatrix4(matrix)))
          visible++;
      }
      visibleInstances += visible;
      if (visible && !frustum.intersectsObject(mesh)) incorrectlyCulled.push(key);
      if (visible && group.depthPrepass && !frustum.intersectsObject(group.depthPrepass))
        incorrectlyCulled.push(`${key}:depth`);
    }
    return { visibleInstances, incorrectlyCulled };
  });
  expect(result.visibleInstances).toBeGreaterThan(0);
  expect(result.incorrectlyCulled).toEqual([]);
});

test('overlapping Crystal Spires retain their depth across camera angles and placement changes', async ({
  page,
}) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Crystal depth ordering');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () => window.gameManager?.sceneAutosave?.ready && !window.gameManager.sceneAutosave.writing
  );
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { PlaceableMeshPool } = await import('/src/scene/terrain/PlaceableMeshPool.js');
    const t = gm.threeSceneManager.three;
    const renderer = gm.threeSceneManager.renderer;
    const scene = new t.Scene();
    scene.background = new t.Color(0x171922);
    scene.add(new t.AmbientLight(0xffffff, 3));
    const background = new t.Mesh(
      new t.PlaneGeometry(5, 5),
      new t.MeshBasicMaterial({
        color: 0x63833a,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        side: t.DoubleSide,
      })
    );
    background.position.set(0, 1.1, 3);
    background.renderOrder = 2;
    scene.add(background);
    const localManager = {
      is3DModeActive: () => true,
      threeSceneManager: { scene },
      terrainEngine: { biomeKey: 'crystalSpires', biomeSeed: 42 },
      modelAssetCache: gm.modelAssetCache,
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 1,
        gridToWorld: (x, y) => ({ x: (x - 0.5) * 10, y: 0, z: (y - 0.5) * 1.5 }),
      },
      getTerrainHeight: () => 0,
    };
    const pool = new PlaceableMeshPool({
      gameManager: localManager,
      initialCapacity: 1,
      maxCapacity: 4,
      publishMetrics: false,
    });
    const add = (gridX, gridY, angleRadians = 0) =>
      pool.addPlaceable(
        {
          type: 'plant',
          modelKey: 'source-cave-stalagmite',
          placeableId: 'source-cave-stalagmite',
          biomeKey: 'crystalSpires',
          biomeSeed: 42,
          gridX,
          gridY,
          gridOffsetX: 0,
          gridOffsetY: 0,
          angleRadians,
          persistedScale: { x: 1, y: 1, z: 1 },
        },
        { strict: true }
      );
    const target = new t.WebGLRenderTarget(256, 256);
    const previousTarget = renderer.getRenderTarget();
    const camera = new t.OrthographicCamera(-1.3, 1.3, 1.4, -1.4, 0.1, 50);
    const render = () => {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      const pixels = new Uint8Array(256 * 256 * 4);
      renderer.readRenderTargetPixels(target, 0, 0, 256, 256, pixels);
      return pixels;
    };
    const changedPixels = (a, b) => {
      let changed = 0;
      for (let index = 0; index < a.length; index += 4) {
        const difference =
          Math.abs(a[index] - b[index]) +
          Math.abs(a[index + 1] - b[index + 1]) +
          Math.abs(a[index + 2] - b[index + 2]);
        if (difference > 3) changed++;
      }
      return changed;
    };
    const colorDifference = (a, b) => {
      let total = 0;
      for (let index = 0; index < a.length; index += 4)
        total +=
          Math.abs(a[index] - b[index]) +
          Math.abs(a[index + 1] - b[index + 1]) +
          Math.abs(a[index + 2] - b[index + 2]);
      return total;
    };
    try {
      const first = await add(0, 0, 0.2);
      const second = await add(0, 1, -0.25);
      await add(1, 0);
      const front = pool._groups.get(first.key).instancedMesh;
      const back = pool._groups.get(second.key).instancedMesh;
      camera.position.set(0, 1.1, -8);
      camera.lookAt(0, 1.1, 0.75);
      camera.updateMatrixWorld(true);
      front.visible = false;
      back.visible = false;
      const empty = render();
      front.visible = true;
      back.visible = true;
      const visiblePixels = changedPixels(empty, render());
      const firstGroup = pool._groups.get(first.key);
      const materials = Array.isArray(front.material) ? front.material : [front.material];
      const opacity = materials.map((material) => material.opacity);
      back.visible = false;
      background.visible = false;
      firstGroup.depthPrepass.visible = false;
      for (const material of materials) material.opacity = firstGroup.appearance.opacity;
      const previousSingle = render();
      firstGroup.depthPrepass.visible = true;
      const uncompensatedSingle = render();
      for (let index = 0; index < materials.length; index++)
        materials[index].opacity = opacity[index];
      const correctedSingle = render();
      const uncompensatedDifference = colorDifference(previousSingle, uncompensatedSingle);
      const correctedDifference = colorDifference(previousSingle, correctedSingle);
      back.visible = true;
      background.visible = true;
      const changedByOrder = [];
      for (const z of [8, -8]) {
        camera.position.set(0, 1.1, z);
        camera.lookAt(0, 1.1, 0.75);
        camera.updateMatrixWorld(true);
        front.renderOrder = 0;
        back.renderOrder = 1;
        const firstOrder = render();
        front.renderOrder = 1;
        back.renderOrder = 0;
        changedByOrder.push(changedPixels(firstOrder, render()));
      }
      localManager.getTerrainHeight = () => 1;
      await pool.resyncHeights();
      camera.position.set(0, 2.1, -8);
      camera.lookAt(0, 2.1, 0.75);
      camera.updateMatrixWorld(true);
      front.renderOrder = 0;
      back.renderOrder = 1;
      const beforeResort = render();
      front.renderOrder = 1;
      back.renderOrder = 0;
      const resyncDifference = changedPixels(beforeResort, render());
      front.visible = false;
      const withoutFront = render();
      front.visible = true;
      pool.removePlaceable({ __meshPoolHandle: first });
      const removedDifference = changedPixels(withoutFront, render());
      pool.clearAll();
      const cleared = render();
      back.visible = false;
      const clearedDifference = changedPixels(cleared, render());
      const material = Array.isArray(back.material) ? back.material[0] : back.material;
      return {
        changedByOrder,
        visiblePixels,
        uncompensatedDifference,
        correctedDifference,
        resyncDifference,
        removedDifference,
        clearedDifference,
        opacity: material.opacity,
        transparent: material.transparent,
      };
    } finally {
      renderer.setRenderTarget(previousTarget);
      target.dispose();
      pool.purgeAll();
    }
  });
  expect(result.visiblePixels).toBeGreaterThan(1000);
  expect(result.uncompensatedDifference).toBeGreaterThan(0);
  expect(result.correctedDifference).toBeLessThan(result.uncompensatedDifference * 0.8);
  expect(result.changedByOrder).toEqual([0, 0]);
  expect(result.resyncDifference).toBe(0);
  expect(result.removedDifference).toBe(0);
  expect(result.clearedDifference).toBe(0);
  expect(result.opacity).toBeGreaterThan(0);
  expect(result.opacity).toBeLessThan(1);
  expect(result.transparent).toBe(true);
});

test('Dungeon generates constructed rooms from the Underground review and survives reopening', async ({
  page,
  browser,
}) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright Dungeon');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () => window.gameManager?.sceneAutosave?.ready && !window.gameManager?.campaignViewBusy
  );
  const characterId = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Dungeon adventurer');
    await library.flush();
    return id;
  });
  await expect(page.getByLabel('Shared session status')).toContainText('up to date');
  await page.evaluate(async (id) => {
    const gm = window.gameManager;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 2, 2, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
  }, characterId);
  const invite = await page.evaluate(async (id) => {
    const gm = window.gameManager;
    const store = gm.characterServices.library.store;
    const invitation = await store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Dungeon player' },
    ]);
    await store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  }, characterId);
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const player = await playerContext.newPage();
  await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
  await player.waitForFunction(
    () => !!window.gameManager?.playerApplication?.state?.observerTokenId
  );

  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('dungeon');
  const beforeReview = await page.evaluate(() =>
    JSON.stringify(window.gameManager.terrainEngine.save())
  );
  await review.getByLabel('Grid width (squares)').fill('12');
  await review.getByLabel('Grid height (squares)').fill('12');
  await review.getByLabel('Dungeon rooms').selectOption('16');
  expect(
    await review.getByLabel('Dungeon rooms').evaluate((input) => input.validationMessage)
  ).toMatch(/up to 6 rooms/i);
  await review.getByRole('button', { name: 'Generate Dungeon' }).click();
  await expect(review).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(window.gameManager.terrainEngine.save()))).toBe(
    beforeReview
  );
  await review.getByLabel('Grid width (squares)').fill('18');
  await review.getByLabel('Grid height (squares)').fill('14');
  await review.getByLabel('Dungeon rooms').selectOption('9');
  await expect(review.locator('[data-field="entrances"]')).toBeHidden();
  await submitBiomeReview(page, review.getByRole('button', { name: 'Generate Dungeon' }));
  await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
  await expect(page.locator('#biome-generation-status')).toContainText('18 x 14');
  await player.waitForFunction(
    () => window.gameManager?.playerApplication?.state?.observerTokenId === null
  );
  const playerState = await player.evaluate(() => {
    const app = window.gameManager.playerApplication;
    return {
      observers: app.state.observers.length,
      characters: app.state.profile.characterIds,
    };
  });
  expect(playerState.observers).toBe(0);
  expect(playerState.characters).toContain(characterId);
  await playerContext.close();
  await page.waitForFunction(() =>
    window.gameManager.threeSceneManager.scene
      .getObjectByName('ConstructionAssets')
      ?.userData.replacements.some(({ modelKey }) => modelKey === 'source-dungeon-wall')
  );
  const before = await page.evaluate(async (id) => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const assets = gm.threeSceneManager.scene.getObjectByName('ConstructionAssets');
    return {
      cols: gm.cols,
      rows: gm.rows,
      tokens: gm.placedTokens.length,
      character: gm.characterServices.library.get(id).name,
      terrain: gm.terrainEngine.save(),
      torchCount: (await gm.placeableMeshPool.snapshotPlacements()).filter(
        ({ modelKey }) => modelKey === 'source-dungeon-torch'
      ).length,
      instancedWalls: assets.children.some(
        (child) => child.isInstancedMesh && Array.isArray(child.material)
      ),
      wallMaterials: assets.children
        .filter((child) => child.isInstancedMesh)
        .flatMap((child) => (Array.isArray(child.material) ? child.material : [child.material]))
        .map(({ opacity, transparent }) => ({ opacity, transparent })),
    };
  }, characterId);
  expect([before.cols, before.rows]).toEqual([18, 14]);
  expect(before.tokens).toBe(0);
  expect(before.character).toBe('Dungeon adventurer');
  expect(before.terrain.biomeKey).toBe('dungeon');
  expect(before.terrain.generationRecipe.values.dungeonRoomCount).toBe(9);
  expect(before.torchCount).toBe(9);
  expect(before.instancedWalls).toBe(true);
  expect(before.wallMaterials.length).toBeGreaterThan(0);
  expect(
    before.wallMaterials.every(({ opacity, transparent }) => opacity === 1 && !transparent)
  ).toBe(true);

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'Playwright Dungeon', exact: true }) });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.campaign?.name === 'Playwright Dungeon' &&
      window.gameManager?.terrainEngine?.biomeKey === 'dungeon'
  );
  await page.waitForFunction(() =>
    window.gameManager.threeSceneManager.scene
      .getObjectByName('ConstructionAssets')
      ?.userData.replacements.some(({ modelKey }) => modelKey === 'source-dungeon-wall')
  );
  const after = await page.evaluate((id) => {
    const gm = window.gameManager;
    const assets = gm.threeSceneManager.scene.getObjectByName('ConstructionAssets');
    return {
      cols: gm.cols,
      rows: gm.rows,
      tokens: gm.placedTokens.length,
      character: gm.characterServices.library.get(id).name,
      terrain: gm.terrainEngine.save(),
      visibleWalls: assets.children.some(
        (child) =>
          child.isInstancedMesh &&
          (Array.isArray(child.material) ? child.material : [child.material]).every(
            (material) => material.opacity === 1 && !material.transparent
          )
      ),
    };
  }, characterId);
  expect([after.cols, after.rows]).toEqual([18, 14]);
  expect(after.tokens).toBe(0);
  expect(after.character).toBe('Dungeon adventurer');
  expect(after.terrain.geometry).toEqual(before.terrain.geometry);
  expect(after.terrain.generationRecipe.values.dungeonRoomCount).toBe(9);
  expect(after.visibleWalls).toBe(true);

  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const reopenedReview = page.getByRole('dialog', { name: 'Underground' });
  await reopenedReview.locator('[name="variant"]').selectOption('dungeon');
  await expect(reopenedReview.getByLabel('Dungeon rooms')).toHaveValue('9');
  await reopenedReview.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: /Plains & Wildlands/ }).click();
  await page.locator('#biome-structures-toggle').uncheck();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const secondReview = page.getByRole('dialog', { name: 'Plains & Wildlands' });
  await expect(secondReview.getByLabel('Grid width (squares)')).toHaveValue('18');
  await expect(secondReview.getByLabel('Grid height (squares)')).toHaveValue('14');
  await secondReview.locator('[name="density"]').selectOption('sparse');
  await submitBiomeReview(page, secondReview.locator('button[type="submit"]'));
  await expect(page.locator('#biome-generation-status')).toContainText('18 x 14');
  const replaced = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    return {
      biome: gm.terrainEngine.biomeKey,
      structures: gm.terrainEngine.geometry.getStructures(),
      cols: gm.cols,
      rows: gm.rows,
    };
  });
  expect(replaced).toEqual({ biome: 'grassland', structures: [], cols: 18, rows: 14 });
});

test('underground lights stay map-local for the host and player and survive reopening', async ({
  page,
  browser,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright underground lighting';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    await replaceCampaignBiome(
      gm,
      { biomeKey: 'dungeon', seed: 42, densityMultiplier: 0 },
      {
        cols: 18,
        rows: 14,
      }
    );
  });
  await page.waitForFunction(
    () =>
      window.gameManager?.threeSceneManager?.scene.getObjectByName('UndergroundLocalLights')
        ?.children.length >= 4
  );
  await page.getByRole('tab', { name: /Terrain/ }).click();
  await page.locator('label:has(#terrain-mode-toggle)').click();
  const torchButton = page.getByRole('button', { name: 'Torch (light source)' });
  await expect(torchButton).toBeVisible();
  await torchButton.click();
  const cell = await page.evaluate(() => {
    const gm = window.gameManager;
    const { camera, canvas, three } = gm.threeSceneManager;
    const rect = canvas.getBoundingClientRect();
    camera.updateMatrixWorld();
    for (const [gridX, gridY] of [
      [8, 7],
      [9, 7],
      [7, 7],
      [10, 7],
    ]) {
      const point = new three.Vector3(gridX + 0.5, 0, gridY + 0.5).project(camera);
      const x = rect.left + ((point.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - point.y) * rect.height) / 2;
      const hit = gm.pickingService.pickGroundSync(x, y, canvas);
      if (
        document.elementFromPoint(x, y) === canvas &&
        hit?.grid?.gx === gridX &&
        hit.grid.gy === gridY
      )
        return { x, y, gridX, gridY };
    }
    throw new Error('No visible dungeon floor tile is available for torch placement');
  });
  await page.mouse.click(cell.x, cell.y);
  await page.waitForFunction(({ gridX, gridY }) => {
    const pool = window.gameManager.placeableMeshPool;
    return [...pool._metadata.values()].some((entries) =>
      [...entries.values()].some(
        ({ source }) =>
          source?.modelKey === 'source-dungeon-torch' &&
          source.gridX === gridX &&
          source.gridY === gridY
      )
    );
  }, cell);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.placeableMeshPool.whenSettled();
    gm.threeSceneManager.refreshLocalLighting();
    await gm.sceneAutosave.flush();
  });
  await page.locator('label:has(#terrain-mode-toggle)').click();
  await page.waitForFunction(() => !window.gameManager.terrainEngine.isActive);
  const hostLighting = await page.evaluate(async () => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const snapshot = () => ({
      sunVisible: manager._sunLight.visible,
      ambient: manager._ambientLight.intensity,
      terrainColors: [
        ...manager.scene
          .getObjectByName('TerrainMesh')
          .geometry.attributes.color.array.slice(0, 30),
      ],
      lights: manager.scene.getObjectByName('UndergroundLocalLights').children.map((light) => ({
        kind: light.userData.kind,
        position: light.position.toArray(),
      })),
    });
    manager.setSunTimeMinutes(60, { immediate: true });
    const night = snapshot();
    manager.setSunTimeMinutes(720, { immediate: true });
    const day = snapshot();
    const placements = await gm.placeableMeshPool.snapshotPlacements();
    return {
      night,
      day,
      torchCount: placements.filter(({ modelKey }) => modelKey === 'source-dungeon-torch').length,
    };
  });
  expect(hostLighting.day).toEqual(hostLighting.night);
  expect(hostLighting.day.sunVisible).toBe(false);
  expect(hostLighting.day.ambient).toBeGreaterThan(0);
  expect(hostLighting.torchCount).toBeGreaterThanOrEqual(5);
  expect(hostLighting.day.lights.every(({ kind }) => kind === 'torch')).toBe(true);

  const invite = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Lighting explorer');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 9, 7, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
    const invitation = await library.store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Lighting player' },
    ]);
    await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
    return invitation.invite;
  });
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const player = await playerContext.newPage();
  try {
    await player.goto(`${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        window.gameManager?.playerApplication?.state?.observerTokenId &&
        window.gameManager?.terrainEngine?.biomeKey === 'dungeon' &&
        window.gameManager?.threeSceneManager?.scene.getObjectByName('UndergroundLocalLights')
          ?.children.length >= 4
    );
    const playerLighting = await player.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const snapshot = () => ({
        sunVisible: manager._sunLight.visible,
        ambient: manager._ambientLight.intensity,
        lights: manager.scene.getObjectByName('UndergroundLocalLights').children.length,
      });
      manager.setSunTimeMinutes(0, { immediate: true });
      const night = snapshot();
      manager.setSunTimeMinutes(720, { immediate: true });
      return { night, day: snapshot() };
    });
    expect(playerLighting.day).toEqual(playerLighting.night);
    expect(playerLighting.day.sunVisible).toBe(false);
    expect(playerLighting.day.lights).toBe(hostLighting.day.lights.length);

    const removed = await page.evaluate(async () => {
      const gm = window.gameManager;
      const pool = gm.placeableMeshPool;
      const torch = (await pool.snapshotPlacements()).find(
        ({ modelKey }) => modelKey === 'source-dungeon-torch'
      );
      const count = pool.removePlantsAt(torch.gridX, torch.gridY);
      gm.threeSceneManager.refreshLocalLighting();
      await gm.sceneAutosave.flush();
      return {
        count,
        lights:
          gm.threeSceneManager.scene.getObjectByName('UndergroundLocalLights').children.length,
      };
    });
    expect(removed.count).toBe(1);
    expect(removed.lights).toBe(hostLighting.day.lights.length - 1);
    await player.waitForFunction(
      (count) =>
        window.gameManager?.threeSceneManager?.scene.getObjectByName('UndergroundLocalLights')
          ?.children.length === count,
      removed.lights
    );

    const maps = await page.evaluate(async () => {
      const gm = window.gameManager;
      const source = gm.campaignMapId;
      const { createCampaignLocation } = await import('/src/campaigns/CampaignLocationEditing.js');
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      const outside = await createCampaignLocation(gm, 'Outdoor inspection');
      await changeCampaignView(gm, { mapId: outside.mapId });
      return {
        source,
        outside: outside.mapId,
        sunVisible: gm.threeSceneManager._sunLight.visible,
        localLights: !!gm.threeSceneManager.scene.getObjectByName('UndergroundLocalLights'),
      };
    });
    expect(maps.sunVisible).toBe(true);
    expect(maps.localLights).toBe(false);
    expect(await player.evaluate(() => window.gameManager.terrainEngine.biomeKey)).toBe('dungeon');
    await page.evaluate(async (source) => {
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(window.gameManager, { mapId: source });
    }, maps.source);
    await page.waitForFunction(
      (count) =>
        window.gameManager?.threeSceneManager?.scene.getObjectByName('UndergroundLocalLights')
          ?.children.length === count,
      removed.lights
    );
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  } finally {
    await playerContext.close();
  }

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    (count) =>
      window.gameManager?.terrainEngine?.biomeKey === 'dungeon' &&
      window.gameManager?.threeSceneManager?.scene.getObjectByName('UndergroundLocalLights')
        ?.children.length === count,
    hostLighting.day.lights.length - 1
  );
  expect(await page.evaluate(() => window.gameManager.threeSceneManager._sunLight.visible)).toBe(
    false
  );
});

test('repeating Dungeon generation with the same room count can produce different layouts', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Dungeon cycle baseline');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      !window.gameManager.sceneAutosave.dirty &&
      !window.gameManager.sceneAutosave.writing
  );
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  const generate = async (seed) => {
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Underground' });
    await review.locator('[name="variant"]').selectOption('dungeon');
    await review.getByLabel('Dungeon rooms').selectOption('12');
    await page.evaluate((value) => {
      window.__testOriginalRandom = Math.random;
      Math.random = () => value / 0xffffffff;
    }, seed);
    await submitBiomeReview(page, review.getByRole('button', { name: 'Generate Dungeon' }));
    await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
    await page.waitForFunction((value) => {
      const gm = window.gameManager;
      const replacements =
        gm.threeSceneManager.scene.getObjectByName('ConstructionAssets')?.userData.replacements ||
        [];
      const walls = gm.terrainEngine.geometry
        .getStructures()
        .filter((entry) => entry.id.startsWith(`generated-dungeon-${value}-`));
      return (
        walls.length > 0 &&
        walls.every(({ id }) => replacements.some(({ structureId }) => structureId === id))
      );
    }, seed);
    const result = await page.evaluate(() => {
      Math.random = window.__testOriginalRandom;
      delete window.__testOriginalRandom;
      const engine = window.gameManager.terrainEngine;
      return {
        seed: engine.biomeSeed,
        roomCount: engine.generationRecipe.values.dungeonRoomCount,
        geometry: engine.geometry
          .getStructures()
          .map(({ xFeet, zFeet, lengthFeet, angleRadians, opening }) => [
            xFeet,
            zFeet,
            lengthFeet,
            angleRadians,
            opening,
          ]),
      };
    });
    result.image = await page.locator('canvas[data-three]').screenshot();
    return result;
  };
  const first = await generate(7);
  const second = await generate(42);
  expect([first.seed, second.seed]).toEqual([7, 42]);
  expect([first.roomCount, second.roomCount]).toEqual([12, 12]);
  expect(first.geometry).not.toEqual(second.geometry);
  expect(first.image.equals(second.image)).toBe(false);

  const cycle = page.getByRole('button', { name: 'Next Dungeon layout' });
  await expect(cycle).toBeVisible();
  await page.locator('label[for="biome-seed-lock"]').click();
  await expect(page.locator('#biome-seed-lock')).toBeChecked();
  await cycle.click();
  let warning = page.getByRole('dialog', { name: 'Replace this map?' });
  await warning.getByLabel("Don't show me this again").check();
  await warning.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.biomeSeed)).toBe(42);
  await expect(page.locator('#biome-replacement-warning')).toBeChecked();
  await cycle.click();
  warning = page.getByRole('dialog', { name: 'Replace this map?' });
  await warning.getByLabel("Don't show me this again").check();
  await warning.getByRole('button', { name: 'Replace map' }).click();
  await page.waitForFunction(
    (previous) => window.gameManager.terrainEngine.biomeSeed !== previous,
    42
  );
  await expect(cycle).toBeEnabled();
  const cycled = await page.evaluate(() => {
    const engine = window.gameManager.terrainEngine;
    return {
      seed: engine.biomeSeed,
      roomCount: engine.generationRecipe.values.dungeonRoomCount,
      geometry: engine.geometry
        .getStructures()
        .map(({ xFeet, zFeet, lengthFeet, angleRadians, opening }) => [
          xFeet,
          zFeet,
          lengthFeet,
          angleRadians,
          opening,
        ]),
    };
  });
  expect(cycled.roomCount).toBe(12);
  expect(cycled.geometry).not.toEqual(second.geometry);
  await expect(page.locator('#biome-replacement-warning')).not.toBeChecked();
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: 'Dungeon cycle baseline' });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.terrainEngine?.biomeKey === 'dungeon'
  );
  await page.getByRole('tab', { name: /Biomes/ }).click();
  await expect(page.locator('#biome-replacement-warning')).not.toBeChecked();
  await expect(cycle).toBeEnabled();
  await cycle.click();
  await page.waitForFunction(
    (previous) => window.gameManager.terrainEngine.biomeSeed !== previous,
    cycled.seed
  );
  await expect(cycle).toBeEnabled();
  expect(await page.getByRole('dialog', { name: 'Replace this map?' }).count()).toBe(0);
  await page.locator('label[for="biome-replacement-warning"]').click();
  await expect(page.locator('#biome-replacement-warning')).toBeChecked();
  const beforeCancel = await page.evaluate(() => window.gameManager.terrainEngine.biomeSeed);
  await cycle.click();
  warning = page.getByRole('dialog', { name: 'Replace this map?' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.biomeSeed)).toBe(beforeCancel);
});
