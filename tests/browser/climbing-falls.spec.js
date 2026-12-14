const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { expect } = require('@playwright/test');
const {
  test,
  setBrowserTestTimeout,
  modelOpeningTimeout,
  createBrowserContext,
  launchHearthfoldHost,
  openPlayerPage,
  stopFixtureHost,
  waitForPlayerCheckpoint,
} = require('../helpers/localHostBrowserFixtures.js');
const { sceneState } = require('../helpers/sceneState.js');
const { TerrainEngine } = require('../../src/terrain/TerrainEngine.js');
const {
  hearthfoldCityCommercePlacements,
  prepareHearthfoldCityDefencesLayout,
  upgradeHearthfoldCityGatehouseOutdoorRoof,
} = require('../../src/campaigns/HearthfoldCityCommerceReview.js');
const { gatehouseRoofPoint } = require('../../src/terrain/HearthfoldGatehouseRoof.js');

let host, directory, url, key;

// Leave CPU headroom for animation sampling on hosted software WebGL.
// Pixel assertions still render to a full-size offscreen target.
if (process.env.CI) test.use({ deviceScaleFactor: 0.35 });

test.beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-climbing-falls-'));
  host = launchHearthfoldHost(directory);
  url = await host.ready;
  key = (await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim();
});

test.afterAll(async () => {
  await stopFixtureHost(host?.childProcess);
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

async function clickSurface(page, point, kind = 'floor') {
  const screen = await page.evaluate(
    ({ point, kind }) => {
      const gm = window.gameManager,
        manager = gm.threeSceneManager;
      manager.scene.updateMatrixWorld(true);
      const projected = new manager.three.Vector3(point.x, point.y, point.z).project(
        manager.camera
      );
      const rect = manager.canvas.getBoundingClientRect();
      const x = Math.round(rect.left + ((projected.x + 1) * rect.width) / 2);
      const y = Math.round(rect.top + ((1 - projected.y) * rect.height) / 2);
      const picked = gm.pickingService.pickGroundSync(x, y);
      if (
        picked?.token ||
        !picked?.surface ||
        picked.surface.kind !== kind ||
        Math.hypot(...['x', 'y', 'z'].map((axis) => picked.surface.point[axis] - point[axis])) >
          0.04
      )
        throw new Error(
          `The native target is not an unobstructed actual ${kind}: ${JSON.stringify({
            wanted: point,
            x,
            y,
            picked: picked?.surface?.point,
            token: picked?.token?.id,
          })}`
        );
      return { x, y, point: { ...picked.surface.point } };
    },
    { point, kind }
  );
  await page.mouse.click(screen.x, screen.y);
  return screen.point;
}

function expectRecoverySpan(samples) {
  // Six samples at 60 Hz span five intervals. Hosted WebGL can render fewer frames.
  expect(samples.length).toBeGreaterThan(1);
  expect(samples.at(-1) - samples[0]).toBeGreaterThanOrEqual(5 / 60 - 1e-6);
}

async function waitForSavedIdle(page) {
  await page.waitForFunction(
    () => {
      const gm = window.gameManager,
        actor = gm.placedTokens[0];
      if (gm.campaignMapFailure || gm.sceneAutosave.status.state === 'error')
        throw new Error(gm.campaignMapFailure?.message || gm.sceneAutosave.status.text);
      return (
        window.climbingTrace.started &&
        !gm.token3DAdapter.isMovementInProgress(actor) &&
        !gm.campaignViewBusy &&
        gm.sceneAutosave.status.state === 'saved'
      );
    },
    null,
    { timeout: Math.max(90000, modelOpeningTimeout) }
  );
}

async function readProneState(page) {
  return page.evaluate(() => {
    const gm = window.gameManager,
      actor = gm.placedTokens[0];
    const three = gm.threeSceneManager.three;
    const bounds = new three.Box3();
    actor.__threeMesh.updateMatrixWorld(true);
    actor.__threeMesh.traverse((node) => {
      if (node.isSkinnedMesh) bounds.union(new three.Box3().setFromObject(node, true));
    });
    const scale = 5 / gm.spatial.tileWorldSize;
    const clear = gm.terrainEngine.geometry.isSpaceClear({
      min: {
        x: bounds.min.x * scale,
        y: Math.max(bounds.min.y * scale, actor.world.y * scale + 0.01),
        z: bounds.min.z * scale,
      },
      max: { x: bounds.max.x * scale, y: bounds.max.y * scale, z: bounds.max.z * scale },
    });
    const support = gm.terrainEngine.geometry.findSupport(
      ((bounds.min.x + bounds.max.x) * scale) / 2,
      ((bounds.min.z + bounds.max.z) * scale) / 2,
      { belowFeet: actor.world.y * scale + 1e-6 }
    );
    return {
      world: actor.world,
      clear,
      grounded: Math.abs(bounds.min.y - actor.world.y) < gm.spatial.tileWorldSize * 0.04,
      supported: !!support && Math.abs(support.heightFeet - actor.world.y * scale) < 1e-5,
      animation: gm.token3DAdapter._tokenAnimationData.get(actor).current,
      conditions: gm.characterServices.library.get(actor.characterSheetId).conditions,
      clips: window.climbingTrace.clips,
    };
  });
}

async function openClimbingCampaign(page, name) {
  await page.goto(url);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(key);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(name);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
    timeout: modelOpeningTimeout,
  });
}

async function reopenClimbingCampaign(page, name) {
  await page.reload();
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
    timeout: modelOpeningTimeout,
  });
}

function outdoorGatehouseFixture() {
  const input = sceneState();
  const actor = input.creatures[0];
  const terrain = new TerrainEngine(25, 25);
  const context = { ruleset: '2014', library: { list: () => [] } };
  input.version = 2;
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = terrain.save().heights;
  input.terrain.geometry = terrain.geometry.save();
  input.creatures = [];
  const scene = prepareHearthfoldCityDefencesLayout(input, context);
  const structureId = 'playable-commerce-cityGatehouse';
  const ownerMapId = scene.view.mapId;
  const layout = scene.interiorLayouts.find(
    ({ plan }) => plan.areas[0].id === 'cityGatehouse-room-0'
  );
  const roofId = layout.areas.find(({ areaId }) => areaId === 'cityGatehouse-room-3').mapId;
  const referenceRoof = scene.maps.find(({ id }) => id === roofId);
  const capstan = hearthfoldCityCommercePlacements('cityGatehouse', 3, referenceRoof).find(
    ({ modelKey }) => modelKey === 'hearthfold-defences-windlass-capstan-01'
  );
  referenceRoof.terrain.placeables.push({ ...capstan, type: 'path' });
  const upgraded = upgradeHearthfoldCityGatehouseOutdoorRoof(scene, context, {
    ownerMapId,
    structureId,
  });
  const owner = upgraded.maps.find(({ id }) => id === ownerMapId);
  const spec = owner.terrain.geometry.structures.find(({ id }) => id === structureId);
  return { scene: upgraded, actor, spec, mapId: ownerMapId };
}

async function restoreRoofActor(
  page,
  { scene, actor, startFeet, mapId, speed = 30, tokenAppearance = 'mannequin' }
) {
  return page.evaluate(
    async ({ scene, actor, startFeet, mapId, speed, tokenAppearance }) => {
      const [{ restoreCampaignScene }, { default: CampaignWorld }] = await Promise.all([
        import('/src/campaigns/SceneWorld.js'),
        import('/src/campaigns/CampaignWorld.js'),
      ]);
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      await gm.sceneAutosave.flush();
      const characterId = await library.create('Outdoor gatehouse climber', { tokenAppearance });
      await library.edit(characterId, {
        speed,
        climbSpeed: 60,
        hp: { max: 40, current: 40 },
      });
      const world = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
      world.setWalkingMetric('physical');
      const geometry = world.getMapGeometry(mapId);
      const support = geometry.findSupport(startFeet.x, startFeet.z, {
        belowFeet: startFeet.y + 0.05,
        clearanceFeet: 5,
      });
      if (!support || Math.abs(support.heightFeet - startFeet.y) > 0.05)
        throw new Error('The outdoor gatehouse actor was not seeded on the intended support');
      const start = world.toMapPosition(mapId, { ...startFeet, y: support.heightFeet });
      Object.assign(actor, {
        type: 'mannequin',
        mapId,
        characterId,
        name: library.get(characterId).name,
        nameMode: 'character',
        gridX: Math.floor(start.x),
        gridY: Math.floor(start.z),
        pose: { kind: 'ground', world: start },
      });
      delete actor.movement.speed;
      scene.movementRules = world.getMovementRules();
      scene.creatures = [actor];
      scene.tokenCounters = { nextId: 1, types: [['mannequin', 1]] };
      await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
      await gm.placedTokens[0].__threeMeshPromise;
      gm.campaignView.focus(null);
      gm.sceneAutosave.changed('native roof fixture');
      await gm.sceneAutosave.flush();
      return start;
    },
    { scene, actor, startFeet, mapId, speed, tokenAppearance }
  );
}

test('a saved scout without a stored appearance can be removed and placed back on the native roof', async ({
  page,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(75000);
  await openClimbingCampaign(page, 'Gatehouse saved sprite placement');
  const fixture = outdoorGatehouseFixture();
  await restoreRoofActor(page, {
    ...fixture,
    startFeet: gatehouseRoofPoint(fixture.spec, { x: 0, y: 8.085, z: -0.174 }),
    tokenAppearance: '',
  });
  const card = page
    .locator('[data-roster-character]')
    .filter({ hasText: 'Outdoor gatehouse climber' });
  const characterId = await card.getAttribute('data-roster-character');
  await card.locator('summary').first().click();
  await card.getByRole('button', { name: 'Remove from map', exact: true }).click();
  const place = card.getByRole('button', { name: 'Place', exact: true });
  await expect(place).toBeEnabled({ timeout: 5000 });
  await expect(card).toHaveAttribute('draggable', 'true');
  await place.click();
  await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse side menu', exact: true }).click();
  const point = await page.evaluate(() => {
    const gm = window.gameManager;
    const geometry = gm.terrainEngine.geometry;
    const x = 14.5;
    const z = 41.5;
    const support = geometry.findSupport(x * 5, z * 5, { belowFeet: 27, clearanceFeet: 5 });
    if (!support?.id.endsWith('-native-vault-top'))
      throw new Error('Expected the supported gatehouse deck cell');
    const target = { x, y: support.heightFeet / 5, z };
    const { camera } = gm.threeSceneManager;
    camera.position.set(x + 2, target.y + 10, z - 7);
    camera.lookAt(x, target.y, z);
    camera.zoom = 3;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    return target;
  });
  await clickSurface(page, point);
  await page.waitForFunction(
    () =>
      window.gameManager.placedTokens.length === 1 &&
      window.gameManager.sceneAutosave.status.state === 'saved',
    null,
    { timeout: 20000 }
  );
  const result = await page.evaluate(() => {
    const gm = window.gameManager;
    const token = gm.placedTokens[0];
    return {
      world: token.world,
      appearance: gm.characterServices.library.get(token.characterSheetId).tokenAppearance,
      characterId: token.characterSheetId,
      type: token.type,
    };
  });
  expect(result).toMatchObject({ characterId, appearance: 'mannequin', type: 'mannequin' });
  expect(
    Math.hypot(result.world.x - point.x, result.world.y - point.y, result.world.z - point.z)
  ).toBeLessThan(1e-8);
});

async function crownTargets(page) {
  return page.evaluate(() => {
    const gm = window.gameManager;
    const access = gm.campaignWorld
      .getOutdoorWalkAccesses(gm.campaignMapId)
      .find(({ id }) => id.endsWith(':crown:west:coping'));
    const world = (feet) => ({ x: feet.x / 5, y: feet.y / 5, z: feet.z / 5 });
    const crown = world(access.pointFeet);
    const edge = world(access.stepOffFeet.outside);
    const outward = { x: edge.x - crown.x, z: edge.z - crown.z };
    const length = Math.hypot(outward.x, outward.z);
    outward.x /= length;
    outward.z /= length;
    return {
      accessId: access.id,
      crown,
      outward,
      ground: { x: edge.x + outward.x * 2, y: 0, z: edge.z + outward.z * 2 },
    };
  });
}

async function aimAtCrown(page, { crown, outward, ground }, lower = false) {
  await page.evaluate(
    ({ point, outward, lower }) => {
      const { camera } = window.gameManager.threeSceneManager;
      const horizontal = lower ? 12 : 4;
      camera.position.set(
        point.x + outward.x * horizontal,
        point.y + 16,
        point.z + outward.z * horizontal
      );
      camera.lookAt(point.x, point.y, point.z);
      camera.zoom = 3;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
    },
    { point: lower ? ground : crown, outward, lower }
  );
}

async function clickCrownAccess(page, { accessId, crown }) {
  const screen = await page.evaluate(
    ({ accessId, crown }) => {
      const gm = window.gameManager;
      const { scene, camera, canvas, three } = gm.threeSceneManager;
      scene.updateMatrixWorld(true);
      const p = new three.Vector3(crown.x, crown.y + 0.004, crown.z).project(camera);
      const rect = canvas.getBoundingClientRect();
      const x = Math.round(rect.left + ((p.x + 1) * rect.width) / 2);
      const y = Math.round(rect.top + ((1 - p.y) * rect.height) / 2);
      const hit = gm.pickingService.pickConnectionSync(x, y)?.connection?.id;
      if (hit !== accessId) throw new Error(`The actual crown marker is not pickable: ${hit}`);
      return { x, y };
    },
    { accessId, crown }
  );
  await page.mouse.click(screen.x, screen.y);
  return page.getByRole('dialog', { name: 'Traversal options' });
}

function turretPoint(radius, degrees, y) {
  const angle = (degrees * Math.PI) / 180;
  return { x: 4.6 + radius * Math.cos(angle), y, z: 3.3 + radius * Math.sin(angle) };
}

for (const { name, start, steps } of [
  {
    name: 'the inner face of the connecting gatehouse parapet',
    start: { x: 0, y: 8.085, z: -0.174 },
    steps: [{ point: { x: 0, y: 8.85, z: -1.45 }, kind: 'wall' }],
  },
  {
    name: 'the top of the connecting gatehouse parapet',
    start: { x: 0, y: 8.085, z: -0.174 },
    steps: [{ point: { x: 0, y: 9.2, z: -1.75 }, kind: 'floor' }],
  },
  {
    name: 'the outward gatehouse face and up over its projecting coping',
    start: { x: 2.91, y: 0, z: -3.25 },
    steps: [
      { point: { x: 2.91, y: 5, z: -1.974 }, kind: 'wall', outside: true, hold: true },
      { point: { x: 2.91, y: 9.2, z: -1.75 }, kind: 'floor', outside: true },
    ],
  },
]) {
  test(`climbing ${name} completes with a planted foot`, async ({ page }) => {
    test.skip(
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The private Hearthfold preview key is not configured'
    );
    setBrowserTestTimeout(120000);
    await openClimbingCampaign(page, name);
    const fixture = outdoorGatehouseFixture();
    await restoreRoofActor(page, {
      ...fixture,
      startFeet: gatehouseRoofPoint(fixture.spec, start),
    });
    await page.evaluate(async () => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      const gm = window.gameManager,
        adapter = gm.token3DAdapter;
      const token = gm.placedTokens[0];
      await adapter.setSelectedToken(token);
      const trace = (window.climbingTrace = {
        started: false,
        planted: 0,
        unplanted: 0,
        handoffs: [],
        errors: [],
      });
      const firstError = errorHandler.errorLog.length;
      const rig = adapter._rootBones.get(token)[0];
      let previous;
      gm.threeSceneManager.addAnimationCallback(() => {
        if (adapter.isMovementInProgress(token)) trace.started = true;
        const motion = adapter._movementStates.get(token)?.surfaceClimb;
        const hip = rig.bone.getWorldPosition(token.__threeMesh.position.clone());
        const pose = { clip: motion?.clip, recovering: motion?.recovering === true, hip };
        if (
          previous &&
          ((pose.recovering && ['climb', 'climbShort'].includes(previous.clip)) ||
            (previous.recovering && !pose.recovering))
        )
          trace.handoffs.push({
            from: previous.clip,
            to: pose.clip ?? 'idle',
            distanceFeet: hip.distanceTo(previous.hip) * (5 / gm.spatial.tileWorldSize),
            dyFeet: (hip.y - previous.hip.y) * (5 / gm.spatial.tileWorldSize),
          });
        previous = pose;
        if (motion?.recovering && motion.elapsed >= motion.contactBlendSeconds) {
          const world = gm.campaignWorld;
          const landed = world.toMapPosition(token.mapId, motion.landing.anchorFeet);
          const foot = rig.footBones.find((bone) => bone.name.endsWith(motion.landing.footName));
          const contact = foot.getWorldPosition(token.__threeMesh.position.clone());
          const support = world.findLocalSupport(token.mapId, landed);
          if (
            contact.distanceTo(landed) < 1e-4 &&
            support &&
            Math.abs(support.heightWorld - landed.y) < 1e-8
          )
            trace.planted++;
          else trace.unplanted++;
        }
        trace.errors = errorHandler.errorLog.slice(firstError).map(({ message }) => message);
      });
    });
    for (const { point, kind, outside, hold } of steps) {
      const target = await page.evaluate(
        ({ feet, outside }) => {
          const gm = window.gameManager;
          const point = gm.campaignWorld.toMapPosition(gm.campaignMapId, feet);
          const { camera } = gm.threeSceneManager;
          camera.position.set(point.x + 2, point.y + 6, point.z + (outside ? 7 : -7));
          camera.lookAt(point.x, point.y, point.z);
          camera.zoom = 3;
          camera.updateProjectionMatrix();
          camera.updateMatrixWorld(true);
          window.climbingTrace.started = false;
          return point;
        },
        { feet: gatehouseRoofPoint(fixture.spec, point), outside }
      );
      await clickSurface(page, target, kind);
      await page.waitForFunction(
        () => {
          const gm = window.gameManager;
          const trace = window.climbingTrace;
          if (trace.errors.length) throw new Error(trace.errors.join('; '));
          return trace.started && !gm.token3DAdapter.isMovementInProgress(gm.placedTokens[0]);
        },
        null,
        { timeout: process.env.CI ? 90000 : 35000 }
      );
      if (hold) {
        expect(
          await page.evaluate(() => {
            const gm = window.gameManager;
            const token = gm.placedTokens[0];
            return (
              !!token.surfaceHold &&
              gm.campaignWorld.isSurfaceGripValid(token.mapId, token.world, token.surfaceHold)
            );
          })
        ).toBe(true);
      }
    }
    const landed = await page.evaluate(() => {
      const gm = window.gameManager;
      const actor = gm.placedTokens[0];
      return {
        y: actor.world.y,
        support: gm.campaignWorld.findLocalSupport(actor.mapId, actor.world),
        held: !!actor.surfaceHold,
        trace: window.climbingTrace,
      };
    });
    expect(landed.held).toBe(false);
    expect(landed.support.id).toMatch(/-roof-outer-parapet-front$/);
    expect(landed.y).toBeCloseTo(landed.support.heightWorld, 10);
    expect(landed.trace.planted).toBeGreaterThan(1);
    expect(landed.trace.unplanted).toBe(0);
    expect(landed.trace.errors).toEqual([]);
    expect(landed.trace.handoffs.length).toBeGreaterThan(0);
    for (const handoff of landed.trace.handoffs)
      expect(handoff.distanceFeet, JSON.stringify(landed.trace.handoffs)).toBeLessThan(1.25);
  });
}

test('a grounded creature climbs down the actual outer gatehouse wall instead of walking or falling', async ({
  page,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(150000);
  await openClimbingCampaign(page, 'Outdoor gatehouse controlled descent');
  const fixture = outdoorGatehouseFixture();
  await restoreRoofActor(page, {
    ...fixture,
    speed: 50,
    startFeet: gatehouseRoofPoint(fixture.spec, turretPoint(2.45, 30, 9.212)),
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse side menu', exact: true }).click();
  await page.evaluate(async () => {
    const { setTokenMovementSettings } = await import('/src/entities/creatures/TokenMovement.js');
    const gm = window.gameManager;
    const token = gm.placedTokens[0];
    const adapter = gm.token3DAdapter;
    setTokenMovementSettings(token, { mode: 'run' });
    await adapter.setSelectedToken(token);
    window.climbingTrace = { started: false, clips: [], walkedDown: false };
    gm.threeSceneManager.addAnimationCallback(() => {
      const trace = window.climbingTrace;
      if (adapter.isMovementInProgress(token)) trace.started = true;
      const clip = adapter._tokenAnimationData.get(token)?.current;
      if (clip && !trace.clips.includes(clip)) trace.clips.push(clip);
      if (token.world.y > 1 && token.world.y < 5 && ['walk', 'run'].includes(clip))
        trace.walkedDown = true;
    });
  });
  const targets = await crownTargets(page);
  await aimAtCrown(page, targets, true);
  const popup = page.getByRole('dialog', { name: 'Traversal options' });
  const departure = await page.evaluate(() => window.gameManager.placedTokens[0].world);
  await clickSurface(page, targets.ground);
  await expect(popup.getByRole('button', { name: /^Climb down/ })).toBeVisible({ timeout: 5000 });
  await expect(popup.getByRole('button', { name: /^Fall/ })).toBeEnabled();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  const stationary = await page.evaluate(() => {
    const gm = window.gameManager;
    const token = gm.placedTokens[0];
    return { world: token.world, moving: gm.token3DAdapter.isMovementInProgress(token) };
  });
  expect(stationary.moving).toBe(false);
  expect(stationary.world).toEqual(departure);
  const clicked = await clickSurface(page, targets.ground);
  await popup.getByRole('button', { name: /^Climb down/ }).click();
  await waitForSavedIdle(page);
  const result = await page.evaluate(() => {
    const gm = window.gameManager;
    const actor = gm.placedTokens[0];
    const character = gm.characterServices.library.get(actor.characterSheetId);
    return {
      world: actor.world,
      held: !!actor.surfaceHold,
      clips: window.climbingTrace.clips,
      walkedDown: window.climbingTrace.walkedDown,
      hp: character.hp.current,
      conditions: character.conditions,
    };
  });
  expect(result.held).toBe(false);
  expect(result.walkedDown).toBe(false);
  expect(result.clips).toContain('climbWallDown');
  expect(result.clips).not.toContain('fallLoop');
  expect(result.hp).toBe(40);
  expect(result.conditions).not.toContain('prone');
  expect(
    Math.hypot(result.world.x - clicked.x, result.world.y - clicked.y, result.world.z - clicked.z) *
      5
  ).toBeLessThan(1e-6);
  expect(errors).toEqual([]);
});

test('an assigned player climbs and walks on the native crown, then chooses to fall', async ({
  page,
  browser,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(180000);
  const name = 'Outdoor gatehouse player crown';
  await openClimbingCampaign(page, name);
  const firstError = await page.evaluate(async () => {
    const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
    return errorHandler.errorLog.length;
  });
  const fixture = outdoorGatehouseFixture();
  await restoreRoofActor(page, {
    ...fixture,
    startFeet: gatehouseRoofPoint(fixture.spec, turretPoint(1.3, 30, 8.1)),
  });
  const invitation = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    const store = gm.characterServices.library.store;
    const campaign = await store.update(gm.campaign.id, { diceMode: 'off' });
    gm.campaign = gm.characterServices.library.campaign = campaign;
    const invite = await store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Gatehouse player' },
    ]);
    await store.sessionCall('assignCharacter', [
      gm.campaign.id,
      invite.id,
      gm.placedTokens[0].characterSheetId,
      true,
    ]);
    return invite.invite;
  });
  const context = await createBrowserContext(browser);
  try {
    const player = await context.newPage();
    const errors = [];
    player.on('pageerror', (error) => errors.push(error.message));
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    await player.waitForFunction(() =>
      window.gameManager?.placedTokens.some((token) => token.owned && token.__threeMesh)
    );
    const targets = await crownTargets(player);
    await aimAtCrown(player, targets);
    let popup = await clickCrownAccess(player, targets);
    await popup.getByRole('button', { name: /^Climb/ }).click();
    await waitForPlayerCheckpoint(player, page);
    const next = gatehouseRoofPoint(fixture.spec, turretPoint(2.45, 35, 9.212));
    const walk = await player.evaluate(async (point) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find((actor) => actor.owned);
      const start = { ...token.world };
      const physical = gm.terrainEngine.geometry.findSupport(point.x, point.z, {
        belowFeet: point.y + 1e-6,
        clearanceFeet: 5,
      });
      if (!physical || Math.abs(physical.heightFeet - point.y) > 1e-6)
        throw new Error('The native crown walk target has no supported top');
      const world = { x: point.x / 5, y: point.y / 5, z: point.z / 5 };
      const result = await gm.playerInput.requestMove(token, {
        gridX: Math.floor(world.x),
        gridY: Math.floor(world.z),
        wallSurface: {
          kind: 'floor',
          mapId: token.mapId,
          point: world,
          surfaceId: physical.id,
          normal: { x: 0, y: 1, z: 0 },
        },
      });
      await result.presentation;
      return { start, target: world, end: gm.placedTokens.find((actor) => actor.owned).world };
    }, next);
    expect(walk.start.y).toBeCloseTo(targets.crown.y, 8);
    expect(Math.hypot(walk.end.x - walk.start.x, walk.end.z - walk.start.z)).toBeGreaterThan(0.01);
    expect(
      Math.hypot(
        walk.end.x - walk.target.x,
        walk.end.y - walk.target.y,
        walk.end.z - walk.target.z
      ) * 5
    ).toBeLessThan(1e-7);
    await waitForPlayerCheckpoint(player, page);
    await aimAtCrown(player, targets);
    popup = await clickCrownAccess(player, targets);
    await expect(popup.getByRole('button', { name: /^Step off inside/ })).toBeVisible();
    await expect(popup.getByRole('button', { name: /^Step off outside/ })).toBeEnabled();
    await popup.getByRole('button', { name: 'Cancel' }).click();
    await aimAtCrown(player, targets, true);
    await clickSurface(player, targets.ground);
    await expect(popup.getByRole('button', { name: /^Climb down/ })).toBeEnabled();
    await popup.getByRole('button', { name: /^Fall/ }).click();
    await waitForPlayerCheckpoint(player, page);
    await page.waitForFunction(() => {
      const gm = window.gameManager;
      return !gm.token3DAdapter.isMovementInProgress(gm.placedTokens[0]);
    });
    const landed = await page.evaluate(async (firstError) => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      const gm = window.gameManager;
      const token = gm.placedTokens[0];
      const character = gm.characterServices.library.get(token.characterSheetId);
      return {
        world: token.world,
        hp: character.hp.current,
        conditions: character.conditions,
        renderingErrors: errorHandler.errorLog
          .slice(firstError)
          .filter(({ category }) => category === 'rendering')
          .map(({ message }) => message),
        supported: gm.campaignWorld.findLocalSupport(token.mapId, token.world)?.heightWorld === 0,
      };
    }, firstError);
    expect(landed.renderingErrors, JSON.stringify(landed)).toEqual([]);
    expect(landed.supported, JSON.stringify(landed)).toBe(true);
    expect(landed.world.y, JSON.stringify(landed)).toBe(0);
    expect(40 - landed.hp).toBeGreaterThanOrEqual(3);
    expect(40 - landed.hp).toBeLessThanOrEqual(18);
    expect(landed.conditions).toContain('prone');
    expect(errors).toEqual([]);
    await reopenClimbingCampaign(page, name);
    const reopened = await page.evaluate(async () => {
      const gm = window.gameManager;
      const token = gm.placedTokens[0];
      await token.__threeMeshPromise;
      const character = gm.characterServices.library.get(token.characterSheetId);
      return {
        world: token.world,
        hp: character.hp.current,
        conditions: character.conditions,
        moving: gm.token3DAdapter.isMovementInProgress(token),
      };
    });
    expect(reopened).toEqual({
      world: landed.world,
      hp: landed.hp,
      conditions: landed.conditions,
      moving: false,
    });
  } finally {
    await context.close();
  }
});

for (const [location, modelPoint] of [
  ['deck', { x: 3.875, y: 8.1, z: 1.996 }],
  ['central roof', { x: 0.75, y: 8.085, z: 1.776 }],
  ['crown', { x: 4.6 + 2.45 * Math.cos(Math.PI / 6), y: 9.212, z: 4.525 }],
]) {
  test(`the outdoor gatehouse ${location} renders the yellow selection ring and blue range`, async ({
    page,
  }) => {
    test.skip(
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The private Hearthfold preview key is not configured'
    );
    setBrowserTestTimeout(120000);
    await openClimbingCampaign(page, `Outdoor gatehouse ${location} indicators`);
    const fixture = outdoorGatehouseFixture();
    const start = await restoreRoofActor(page, {
      ...fixture,
      startFeet: gatehouseRoofPoint(fixture.spec, modelPoint),
    });
    const result = await page.evaluate(async () => {
      const gm = window.gameManager;
      const adapter = gm.token3DAdapter;
      const token = gm.placedTokens[0];
      const { camera, renderer, scene, three } = gm.threeSceneManager;
      const point = token.world;
      camera.position.set(point.x, point.y + 16, point.z + 7);
      camera.lookAt(point.x, point.y, point.z);
      camera.zoom = 4;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      const began = performance.now();
      await adapter.setSelectedToken(token);
      while (!adapter._physicalAreaState?.hasCompleteOutline && performance.now() - began < 10000)
        await new Promise(requestAnimationFrame);
      const elapsedMs = Math.round(performance.now() - began);
      const ring = token.__ttSelectionIndicator;
      const outline = adapter._movementRangeOverlay.mesh;
      const contour = adapter._physicalAreaState?.range.outlineSegmentsFeet;
      const ringWasVisible = ring.visible;
      const outlineWasVisible = outline.visible;
      const viewSize = renderer.getSize(new three.Vector2());
      const target = new three.WebGLRenderTarget(viewSize.x, viewSize.y);
      const previous = renderer.getRenderTarget();
      const capture = () => {
        const pixels = new Uint8Array(target.width * target.height * 4);
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels);
        return pixels;
      };
      try {
        renderer.setRenderTarget(target);
        ring.visible = outline.visible = false;
        const baseline = capture();
        const difference = () => {
          const pixels = capture();
          let count = 0;
          for (let index = 0; index < pixels.length; index += 4)
            if (
              Math.abs(pixels[index] - baseline[index]) +
                Math.abs(pixels[index + 1] - baseline[index + 1]) +
                Math.abs(pixels[index + 2] - baseline[index + 2]) >
              12
            )
              count++;
          return count;
        };
        ring.visible = ringWasVisible;
        const ringPixels = difference();
        ring.visible = false;
        outline.visible = outlineWasVisible;
        return {
          elapsedMs,
          ringPixels,
          outlinePixels: difference(),
          contourCoordinates: contour?.length ?? 0,
          worldY: point.y,
          ringY: ring.getWorldPosition(new three.Vector3()).y,
        };
      } finally {
        ring.visible = ringWasVisible;
        outline.visible = outlineWasVisible;
        renderer.setRenderTarget(previous);
        target.dispose();
      }
    });
    expect(result.worldY).toBeCloseTo(start.y, 8);
    expect.soft(result.contourCoordinates, JSON.stringify(result)).toBeGreaterThan(18);
    expect.soft(result.elapsedMs, JSON.stringify(result)).toBeLessThan(4000);
    expect.soft(result.ringPixels, JSON.stringify(result)).toBeGreaterThan(10000);
    expect(result.outlinePixels, JSON.stringify(result)).toBeGreaterThan(
      location === 'central roof' ? 3100 : 150
    );
  });
}

test('native floor clicks complete supported climbs, controlled descents and post-impact running falls', async ({
  page,
}) => {
  setBrowserTestTimeout(180000);
  await openClimbingCampaign(page, 'Native climbing and falls');
  await page.evaluate(async () => {
    const [{ createOpeningsTravelScene }, { restoreCampaignScene }] = await Promise.all([
      import('/src/campaigns/examples/ConnectedOpeningsExample.js'),
      import('/src/campaigns/SceneWorld.js'),
    ]);
    const gm = window.gameManager,
      library = gm.characterServices.library;
    await gm.sceneAutosave.flush();
    const characters = [];
    for (const name of ['Native Climber', 'Native Observer', 'Native Reference']) {
      const id = await library.create(name);
      characters.push(library.get(id));
    }
    await library.edit(characters[0].id, { speed: 100, hp: { max: 40, current: 40 } });
    const scene = createOpeningsTravelScene({ ruleset: '2014', characters });
    scene.movementRules = { version: 1, walking: 'physical' };
    scene.creatures = scene.creatures.slice(0, 1);
    const saved = scene.creatures[0];
    saved.type = 'mannequin';
    saved.mapId = 'map-main';
    saved.gridX = 9;
    saved.gridY = 5;
    saved.pose = { kind: 'ground', world: { x: 9.5, y: 0, z: 5.4 } };
    saved.movement.mode = 'walk';
    scene.view.mapId = 'map-main';
    scene.view.focusTokenId = null;
    await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    const actor = gm.placedTokens[0],
      adapter = gm.token3DAdapter;
    await actor.__threeMeshPromise;
    await adapter.setSelectedToken(actor);
    gm.campaignView.focus(null);
    const manager = gm.threeSceneManager;
    manager.camera.position.set(5, 9, 10);
    manager.camera.zoom = 1;
    manager.camera.lookAt(new manager.three.Vector3(10.75, 3.75, 6));
    manager.camera.updateProjectionMatrix();
    manager.camera.updateMatrixWorld(true);
    const projected = [];
    for (const x of [8.5, 13])
      for (const y of [0, 7.5])
        for (const z of [4.5, 7.5])
          projected.push(new manager.three.Vector3(x, y, z).project(manager.camera));
    manager.camera.zoom =
      0.8 / Math.max(...projected.flatMap((point) => [Math.abs(point.x), Math.abs(point.y)]));
    manager.camera.updateProjectionMatrix();
    window.climbingTrace = {
      started: false,
      clips: [],
      recoveries: [],
      unsupported: 0,
      landedWaiting: false,
      airWaiting: false,
    };
    manager.addAnimationCallback(() => {
      const trace = window.climbingTrace;
      const state = adapter._movementStates.get(actor);
      const data = adapter._tokenAnimationData.get(actor);
      if (adapter.isMovementInProgress(actor)) trace.started = true;
      if (data?.current && !trace.clips.includes(data.current)) trace.clips.push(data.current);
      const recovery = state?.surfaceClimb;
      if (recovery?.recovering && recovery.elapsed >= recovery.contactBlendSeconds) {
        trace.recoveries.push(recovery.elapsed);
        const supported = adapter._rootBones.get(actor)[0].footBones.some((bone) => {
          const point = bone.getWorldPosition(new manager.three.Vector3());
          const support = gm.campaignWorld.findLocalSupport(actor.mapId, {
            ...point,
            y: actor.world.y + 0.02,
          });
          return (
            support && Math.abs(support.heightWorld - point.y) < gm.spatial.tileWorldSize * 0.04
          );
        });
        if (!supported) trace.unsupported++;
      }
      if (state?.phase === 'fall-resolve') {
        trace.landedWaiting ||= Math.abs(actor.world.y) < 1e-5 && data.current === 'proneLanding';
        trace.airWaiting ||= actor.world.y > 1e-5;
      }
    });
    gm.sceneAutosave.changed('native climbing fixture');
    await gm.sceneAutosave.flush();
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse side menu', exact: true }).click();
  const roof = await clickSurface(page, { x: 11.5, y: 6, z: 5.4 });
  await waitForSavedIdle(page);
  let state = await page.evaluate(() => ({
    world: window.gameManager.placedTokens[0].world,
    trace: window.climbingTrace,
  }));
  expect(
    Math.hypot(...['x', 'y', 'z'].map((axis) => state.world[axis] - roof[axis])) * 5
  ).toBeLessThan(1e-7);
  expect(state.trace.clips).toContain('recoverShort');
  expectRecoverySpan(state.trace.recoveries);
  expect(state.trace.unsupported).toBe(0);
  await page.screenshot({ path: test.info().outputPath('supported-roof-landing.png') });
  await page.evaluate(() => {
    window.climbingTrace.started = false;
    window.climbingTrace.clips = [];
  });
  const ground = await clickSurface(page, { x: 9.5, y: 0, z: 6.5 });
  await page
    .getByRole('dialog', { name: 'Traversal options' })
    .getByRole('button', { name: /^Climb down/ })
    .click();
  await waitForSavedIdle(page);
  state = await page.evaluate(() => ({
    world: window.gameManager.placedTokens[0].world,
    trace: window.climbingTrace,
    hp: window.gameManager.characterServices.library.get(
      window.gameManager.placedTokens[0].characterSheetId
    ).hp.current,
  }));
  expect(
    Math.hypot(...['x', 'y', 'z'].map((axis) => state.world[axis] - ground[axis])) * 5
  ).toBeLessThan(1e-7);
  expect(state.trace.clips).toContain('climbWallDown');
  expect(state.hp).toBe(40);
  await page.evaluate(() => {
    window.climbingTrace.started = false;
    window.climbingTrace.clips = [];
  });
  await clickSurface(page, { x: 11, y: 2, z: 5.4 }, 'wall');
  await waitForSavedIdle(page);
  expect(await page.evaluate(() => !!window.gameManager.placedTokens[0].surfaceHold)).toBe(true);
  await page.evaluate(() => {
    window.climbingTrace.started = false;
    window.climbingTrace.clips = [];
  });
  await clickSurface(page, { x: 9.5, y: 0, z: 6.5 });
  const drop = page.getByRole('button', { name: 'Drop (5 ft fall)', exact: true });
  await expect(drop).toBeEnabled();
  await expect(drop).toHaveAttribute('title', /no movement/i);
  expect(
    await page.evaluate(() =>
      window.gameManager.token3DAdapter.isMovementInProgress(window.gameManager.placedTokens[0])
    )
  ).toBe(false);
  await drop.click();
  await waitForSavedIdle(page);
  const released = await page.evaluate(() => {
    const gm = window.gameManager,
      actor = gm.placedTokens[0];
    return {
      y: actor.world.y,
      held: !!actor.surfaceHold,
      clips: window.climbingTrace.clips,
      hp: gm.characterServices.library.get(actor.characterSheetId).hp.current,
    };
  });
  expect(released.y).toBeCloseTo(0, 7);
  expect(released.held).toBe(false);
  expect(released.clips).not.toContain('climbWallDown');
  expect(released.hp).toBe(40);
  await page.evaluate(async () => {
    const { setTokenMovementSettings } = await import('/src/entities/creatures/TokenMovement.js');
    const gm = window.gameManager,
      actor = gm.placedTokens[0],
      adapter = gm.token3DAdapter;
    await adapter.restoreStablePlacement(actor, {
      gridX: 11,
      gridY: 5,
      facingAngle: actor.facingAngle,
      pose: { kind: 'ground', surfaceId: 'roof', world: { x: 11.5, y: 6, z: 5.4 } },
    });
    setTokenMovementSettings(actor, { mode: 'run' });
    window.climbingTrace.started = false;
    window.climbingTrace.clips = [];
    gm.sceneAutosave.changed('native running fall fixture');
    await gm.sceneAutosave.flush();
  });
  await clickSurface(page, { x: 9.5, y: 0, z: 6.5 });
  await page
    .getByRole('dialog', { name: 'Traversal options' })
    .getByRole('button', { name: /^Fall/ })
    .click();
  await waitForSavedIdle(page);
  state = await page.evaluate(() => {
    const gm = window.gameManager,
      actor = gm.placedTokens[0];
    return {
      world: actor.world,
      trace: window.climbingTrace,
      character: gm.characterServices.library.get(actor.characterSheetId),
    };
  });
  expect(state.world.y).toBeCloseTo(0, 6);
  expect(state.trace.landedWaiting).toBe(true);
  expect(state.trace.airWaiting).toBe(false);
  expect(state.character.hp.current).toBeLessThan(40);
  expect(state.character.conditions).toContain('prone');
  expect(errors).toEqual([]);
  const landed = await readProneState(page);
  expect(landed.clear).toBe(true);
  expect(landed.grounded).toBe(true);
  expect(landed.supported).toBe(true);
  await page.screenshot({ path: test.info().outputPath('post-impact-prone-landing.png') });
  await page.evaluate(() => {
    window.climbingTrace.started = false;
    window.climbingTrace.clips = [];
  });
  const crawledTo = await clickSurface(page, {
    x: landed.world.x - 2,
    y: landed.world.y,
    z: landed.world.z,
  });
  await waitForSavedIdle(page);
  const crawled = await readProneState(page);
  expect(crawled.clips).toContain('crawl');
  expect(crawled.clips).not.toContain('walk');
  expect(crawled.animation).toBe('prone');
  expect(crawled.conditions).toContain('prone');
  expect(crawled.clear).toBe(true);
  expect(crawled.grounded).toBe(true);
  expect(crawled.supported).toBe(true);
  expect(
    Math.hypot(...['x', 'y', 'z'].map((axis) => crawled.world[axis] - crawledTo[axis])) * 5
  ).toBeLessThan(1e-6);
  expect(errors).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('grounded-crawl-after-fall.png') });
});

test('native curved gatehouse wall and roof clicks preserve a safe saved round trip', async ({
  page,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(180000);
  const name = 'Native curved gatehouse climbing';
  await openClimbingCampaign(page, name);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const input = sceneState();
  const actor = input.creatures[0];
  const terrain = new TerrainEngine(25, 25);
  input.version = 2;
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = terrain.save().heights;
  input.terrain.geometry = terrain.geometry.save();
  input.creatures = [];
  const scene = prepareHearthfoldCityDefencesLayout(input, {
    ruleset: '2014',
    library: { list: () => [] },
  });
  const source = scene.maps.find(({ id }) => id === scene.view.mapId);
  source.terrain.geometry.volumes = source.terrain.geometry.volumes.filter(
    ({ id }) => !(id.includes('-native-tower-') && id.endsWith('-patrol-floor'))
  );
  const targets = await page.evaluate(
    async ({ saved, actor }) => {
      const [
        { restoreCampaignScene },
        { default: CampaignWorld },
        { volumeCell },
        { updateHearthfoldCityGatehouseRoofSupport },
      ] = await Promise.all([
        import('/src/campaigns/SceneWorld.js'),
        import('/src/campaigns/CampaignWorld.js'),
        import('/src/terrain/TerrainVolumeShape.js'),
        import('/src/campaigns/HearthfoldCityCommerceReview.js'),
      ]);
      const gm = window.gameManager,
        library = gm.characterServices.library;
      await gm.sceneAutosave.flush();
      const id = await library.create('Native gatehouse climber');
      await library.edit(id, { speed: 40, climbSpeed: 60, hp: { max: 40, current: 40 } });
      const mapId = saved.view.mapId;
      const structureId = 'playable-commerce-cityGatehouse';
      const scene = updateHearthfoldCityGatehouseRoofSupport(
        saved,
        { ruleset: '2014', library },
        { ownerMapId: mapId, structureId }
      );
      const world = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
      world.setWalkingMetric('physical');
      const geometry = world.getMapGeometry(mapId);
      const volumes = geometry
        .save()
        .volumes.filter(
          (volume) =>
            volume.operation === 'add' && volume.id.startsWith(`${structureId}-native-tower--1-`)
        );
      const center = Object.fromEntries(
        ['x', 'z'].map((axis) => [
          axis,
          (Math.min(...volumes.map(({ bounds }) => bounds.min[axis])) +
            Math.max(...volumes.map(({ bounds }) => bounds.max[axis]))) /
            2,
        ])
      );
      const face = volumeCell(volumes.find(({ id }) => id.endsWith('-5')))
        .faces.filter(({ plane }) => Math.abs(plane.normal.y) < 1e-8)
        .map(({ vertices, plane }) => {
          const point = {
            x: vertices.reduce((sum, point) => sum + point.x, 0) / vertices.length,
            y: 10,
            z: vertices.reduce((sum, point) => sum + point.z, 0) / vertices.length,
          };
          return {
            point,
            normal: plane.normal,
            score: (point.x - center.x) * plane.normal.x + (point.z - center.z) * plane.normal.z,
          };
        })
        .sort((a, b) => b.score - a.score)[0];
      const offset = (Math.abs(face.normal.x) + Math.abs(face.normal.z)) / 2;
      const start = world.toMapPosition(mapId, {
        x: face.point.x + face.normal.x * (offset + 2),
        y: 0,
        z: face.point.z + face.normal.z * (offset + 2),
      });
      const cap = volumes.find(({ id }) => id.endsWith('-patrol-floor'));
      const roof = {
        x: face.point.x - face.normal.x * 2.5,
        y: cap.bounds.max.y,
        z: face.point.z - face.normal.z * 2.5,
      };
      const support = geometry.findSupport(roof.x, roof.z, {
        belowFeet: roof.y + 1.5,
        clearanceFeet: 5,
      });
      if (!support || Math.abs(support.heightFeet - roof.y) > 1e-7)
        throw new Error('The rendered native curved roof has no matching physical support');
      scene.movementRules = world.getMovementRules();
      Object.assign(actor, {
        type: 'mannequin',
        mapId,
        characterId: id,
        name: library.get(id).name,
        nameMode: 'character',
        gridX: Math.floor(start.x),
        gridY: Math.floor(start.z),
        pose: { kind: 'ground', world: start },
      });
      delete actor.movement.speed;
      scene.creatures = [actor];
      scene.tokenCounters = { nextId: 1, types: [['mannequin', 1]] };
      scene.view.mapId = mapId;
      scene.view.focusTokenId = null;
      await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
      const token = gm.placedTokens[0],
        adapter = gm.token3DAdapter,
        manager = gm.threeSceneManager;
      await token.__threeMeshPromise;
      await adapter.setSelectedToken(token);
      gm.campaignView.focus(null);
      window.climbingTrace = { started: false, clips: [], recoveries: [], unsupported: 0 };
      manager.addAnimationCallback(() => {
        const trace = window.climbingTrace;
        if (adapter.isMovementInProgress(token)) trace.started = true;
        const state = adapter._movementStates.get(token);
        const data = adapter._tokenAnimationData.get(token);
        if (data?.current && !trace.clips.includes(data.current)) trace.clips.push(data.current);
        const recovery = state?.surfaceClimb;
        if (recovery?.recovering && recovery.elapsed >= recovery.contactBlendSeconds) {
          trace.recoveries.push(recovery.elapsed);
          const planted = adapter._rootBones.get(token)[0].footBones.some((bone) => {
            const point = bone.getWorldPosition(new manager.three.Vector3());
            const support = gm.campaignWorld.findLocalSupport(token.mapId, {
              ...point,
              y: token.world.y + 0.02,
            });
            return (
              support && Math.abs(support.heightWorld - point.y) < gm.spatial.tileWorldSize * 0.04
            );
          });
          if (!planted) trace.unsupported++;
        }
      });
      gm.sceneAutosave.changed('saved native gatehouse roof support');
      await gm.sceneAutosave.flush();
      return {
        wall: world.toMapPosition(mapId, face.point),
        normal: face.normal,
        roof: world.toMapPosition(mapId, roof),
        ground: start,
      };
    },
    { saved: scene, actor }
  );
  await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse side menu', exact: true }).click();
  let ground;
  for (const kind of ['wall', 'roof', 'ground']) {
    await page.evaluate(
      ({ kind, targets }) => {
        const manager = window.gameManager.threeSceneManager,
          camera = manager.camera,
          point = targets[kind];
        if (kind === 'roof') {
          camera.position.set(6, 23, 52);
          camera.lookAt(new manager.three.Vector3(14, 4, 40));
        } else {
          camera.position.set(point.x + targets.normal.x * 17, 10, point.z + targets.normal.z * 17);
          camera.lookAt(new manager.three.Vector3(point.x, point.y, point.z));
        }
        camera.zoom = 1;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        const projected = [];
        for (const x of [8, 20])
          for (const y of [0, 10])
            for (const z of [35, 44])
              projected.push(new manager.three.Vector3(x, y, z).project(camera));
        camera.zoom =
          0.75 / Math.max(...projected.flatMap((point) => [Math.abs(point.x), Math.abs(point.y)]));
        camera.updateProjectionMatrix();
        Object.assign(window.climbingTrace, {
          started: false,
          clips: [],
          recoveries: [],
          unsupported: 0,
        });
      },
      { kind, targets }
    );
    const clicked = await clickSurface(page, targets[kind], kind === 'wall' ? 'wall' : 'floor');
    if (kind === 'ground')
      await page
        .getByRole('dialog', { name: 'Traversal options' })
        .getByRole('button', { name: /^Climb down/ })
        .click();
    await waitForSavedIdle(page);
    const result = await page.evaluate(() => {
      const gm = window.gameManager,
        token = gm.placedTokens[0],
        character = gm.characterServices.library.get(token.characterSheetId);
      return {
        world: token.world,
        held: !!token.surfaceHold,
        validGrip:
          token.surfaceHold &&
          gm.campaignWorld.isSurfaceGripValid(token.mapId, token.world, token.surfaceHold),
        trace: window.climbingTrace,
        hp: character.hp.current,
        conditions: character.conditions,
      };
    });
    expect(result.hp).toBe(40);
    expect(result.conditions).not.toContain('prone');
    expect(result.trace.unsupported).toBe(0);
    if (kind === 'wall') {
      expect(result.held).toBe(true);
      expect(result.validGrip).toBe(true);
    } else {
      expect(result.held).toBe(false);
      expect(
        Math.hypot(...['x', 'y', 'z'].map((axis) => result.world[axis] - clicked[axis])) * 5
      ).toBeLessThan(1e-6);
      expectRecoverySpan(result.trace.recoveries);
      if (kind === 'ground') {
        ground = clicked;
        expect(result.trace.clips).toContain('climbWallDown');
        expect(result.trace.clips).not.toContain('fallLoop');
      }
    }
    expect(errors).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`native-curved-tower-${kind}.png`) });
  }
  const prone = await page.evaluate(async (targets) => {
    const gm = window.gameManager,
      actor = gm.placedTokens[0];
    const normal = targets.normal;
    const offset = (Math.abs(normal.x) + Math.abs(normal.z)) / 2 + 1e-4;
    const point = {
      x: targets.wall.x + (normal.x * offset) / 5,
      y: 0,
      z: targets.wall.z + (normal.z * offset) / 5,
    };
    await gm.characterServices.library.edit(actor.characterSheetId, { conditions: ['prone'] });
    await gm.token3DAdapter.restoreStablePlacement(actor, {
      gridX: Math.floor(point.x),
      gridY: Math.floor(point.z),
      facingAngle: Math.atan2(normal.z, -normal.x),
      pose: { kind: 'ground', world: point },
    });
    const manager = gm.threeSceneManager;
    manager.camera.position.set(point.x + normal.x * 17, 10, point.z + normal.z * 17);
    manager.camera.lookAt(new manager.three.Vector3(point.x, point.y, point.z));
    manager.camera.updateMatrixWorld(true);
    Object.assign(window.climbingTrace, {
      started: false,
      clips: [],
      recoveries: [],
      unsupported: 0,
    });
    gm.sceneAutosave.changed('native prone clearance fixture');
    await gm.sceneAutosave.flush();
    return {
      point,
      goal: { x: point.x + normal.x * 2, y: point.y, z: point.z + normal.z * 2 },
    };
  }, targets);
  const placed = await readProneState(page);
  expect(placed.animation).toBe('prone');
  expect(placed.clear).toBe(true);
  expect(placed.grounded).toBe(true);
  expect(placed.supported).toBe(true);
  expect(placed.world).toEqual(prone.point);
  await page.screenshot({ path: test.info().outputPath('native-prone-wall-clearance.png') });
  ground = await clickSurface(page, prone.goal);
  await waitForSavedIdle(page);
  const crawled = await readProneState(page);
  expect(crawled.clips).toContain('crawl');
  expect(crawled.animation).toBe('prone');
  expect(crawled.clear).toBe(true);
  expect(crawled.grounded).toBe(true);
  expect(crawled.supported).toBe(true);
  expect(
    Math.hypot(...['x', 'y', 'z'].map((axis) => crawled.world[axis] - ground[axis])) * 5
  ).toBeLessThan(1e-6);
  expect(errors).toEqual([]);
  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await reopenClimbingCampaign(page, name);
  const reopened = await page.evaluate(async () => {
    const gm = window.gameManager,
      token = gm.placedTokens[0];
    await token.__threeMeshPromise;
    for (let frame = 0; frame < 10; frame++)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    return {
      world: token.world,
      moving: gm.token3DAdapter.isMovementInProgress(token),
      pose: gm.token3DAdapter.getStablePlacement(token).pose.kind,
      caps: gm.terrainEngine.geometry
        .save()
        .volumes.filter(({ id }) => id.includes('-native-tower-') && id.endsWith('-patrol-floor'))
        .length,
      failure: gm.campaignMapFailure,
      animation: gm.token3DAdapter._tokenAnimationData.get(token).current,
      conditions: gm.characterServices.library.get(token.characterSheetId).conditions,
    };
  });
  expect(reopened.moving).toBe(false);
  expect(reopened.pose).toBe('ground');
  expect(reopened.caps).toBe(2);
  expect(reopened.failure).toBeFalsy();
  expect(reopened.animation).toBe('prone');
  expect(reopened.conditions).toContain('prone');
  expect(
    Math.hypot(...['x', 'y', 'z'].map((axis) => reopened.world[axis] - ground[axis])) * 5
  ).toBeLessThan(1e-6);
  expect(errors).toEqual([]);
});
