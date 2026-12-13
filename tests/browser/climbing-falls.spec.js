const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { launchHearthfoldHost, stopFixtureHost } = require('../helpers/localHostBrowserFixtures.js');
const { sceneState } = require('../helpers/sceneState.js');
const { TerrainEngine } = require('../../src/terrain/TerrainEngine.js');
const {
  prepareHearthfoldCityDefencesLayout,
} = require('../../src/campaigns/HearthfoldCityCommerceReview.js');

let host, directory, url, key;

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
    { timeout: 90000 }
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
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
}

test('native floor clicks complete supported climbs, controlled descents and post-impact running falls', async ({
  page,
}) => {
  test.setTimeout(180000);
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
      recoveries: 0,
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
      if (state?.surfaceClimb?.recovering) {
        trace.recoveries++;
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
  expect(state.trace.recoveries).toBeGreaterThan(5);
  expect(state.trace.unsupported).toBe(0);
  await page.screenshot({ path: test.info().outputPath('supported-roof-landing.png') });
  await page.evaluate(() => {
    window.climbingTrace.started = false;
    window.climbingTrace.clips = [];
  });
  const ground = await clickSurface(page, { x: 9.5, y: 0, z: 6.5 });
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
  test.setTimeout(180000);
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
      window.climbingTrace = { started: false, clips: [], recoveries: 0, unsupported: 0 };
      manager.addAnimationCallback(() => {
        const trace = window.climbingTrace;
        if (adapter.isMovementInProgress(token)) trace.started = true;
        const state = adapter._movementStates.get(token);
        const data = adapter._tokenAnimationData.get(token);
        if (data?.current && !trace.clips.includes(data.current)) trace.clips.push(data.current);
        if (state?.surfaceClimb?.recovering) {
          trace.recoveries++;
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
          recoveries: 0,
          unsupported: 0,
        });
      },
      { kind, targets }
    );
    const clicked = await clickSurface(page, targets[kind], kind === 'wall' ? 'wall' : 'floor');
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
      expect(result.trace.recoveries).toBeGreaterThan(5);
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
      recoveries: 0,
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
  await page.reload();
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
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
