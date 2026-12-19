const fs = require('node:fs/promises');

const os = require('node:os');

const path = require('node:path');

const { expect } = require('@playwright/test');

const { BIOME_GENERATION_FAMILIES } = require('../../src/config/biome/BiomeGenerationFamilies.js');

const {
  clickLogicalBuildingDoor,
  clickLogicalStair,
  createBrowserContext,
  expectMountedInteriorWindows,
  expectVisibleInteriorWindowsHaveWalls,
  installFixtureHooks,
  launchHearthfoldHost,
  openPlayerPage,
  root,
  setBrowserTestTimeout,
  stopFixtureHost,
  test,
  waitForPlayerApplication,
  waitForPlayerCheckpoint,
} = require('../../tests/helpers/localHostBrowserFixtures.js');

installFixtureHooks();

async function expectNoSceneErrors(target) {
  const errors = await target.evaluate(async () => {
    const { errorHandler, ERROR_SEVERITY, ERROR_CATEGORY } =
      await import('/src/utils/error/ErrorHandler.js');
    return errorHandler
      .getErrors()
      .filter(
        ({ severity, category, context, message }) =>
          !(
            severity === ERROR_SEVERITY.WARNING &&
            category === ERROR_CATEGORY.RENDERING &&
            context?.context === 'ThreeSceneManager.createRenderer' &&
            message ===
              'Hardware graphics are unavailable in this browser; using software rendering'
          )
      )
      .map(({ message }) => message);
  });
  expect(errors).toEqual([]);
}

async function expectMountedWallDecor(target) {
  const keys = [
    'hearthfold-carpenter-tool-rack',
    'hearthfold-herbalist-drying-rack',
    'hearthfold-decor-wall-shelf',
    'hearthfold-decor-hanging-plant',
    'hearthfold-decor-warping-board',
    'hearthfold-decor-tailor-shears',
    'hearthfold-decor-smith-tool-rack',
  ];
  await target.waitForFunction(
    (keys) => {
      const gm = window.gameManager;
      const cutaway = gm.threeSceneManager._boundaryWallCutaway;
      if (!cutaway) return false;
      const map = gm.campaignWorld.getMap(gm.campaignMapId);
      const expected = map.terrain.placeables.filter(({ modelKey }) => keys.includes(modelKey));
      const mounted = cutaway.wallModels.flatMap((model) =>
        (model.instances || [])
          .filter(({ entry }) => keys.includes(entry?.source?.modelKey))
          .map((entry) => ({ model, entry }))
      );
      if (mounted.length !== expected.length) return false;
      return mounted.every(({ model, entry }) => {
        const matrix = new gm.threeSceneManager.three.Matrix4();
        model.object.getMatrixAt(entry.index, matrix);
        const hidden = Math.abs(matrix.determinant()) < 1e-8;
        return hidden === entry.cells.every((cell) => !!cutaway.hidden[cell]);
      });
    },
    keys,
    { timeout: 10000 }
  );
}

async function projectedBuildingDoor(page, connectionId) {
  return page.evaluate(async (id) => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const connection = gm.campaignWorld
      .getConnections(gm.campaignMapId)
      .find((entry) => entry.id === id);
    const { connectionFeatureBounds } =
      await import('/src/campaigns/CampaignConnectionGeometry.js');
    const [bounds] = connectionFeatureBounds(gm.campaignWorld, connection, {
      mapId: gm.campaignMapId,
      geometry: gm.terrainEngine.geometry,
    });
    const position = gm.campaignWorld.toMapPosition(
      gm.campaignMapId,
      Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, (bounds.min[axis] + bounds.max[axis]) / 2])
      )
    );
    const target = new manager.three.Vector3(position.x, position.y, position.z);
    const tile = gm.spatial.tileWorldSize;
    manager.camera.position.set(target.x - 5 * tile, target.y + 4 * tile, target.z + 8 * tile);
    manager.camera.lookAt(target);
    manager.camera.updateMatrixWorld(true);
    manager.scene.updateMatrixWorld(true);
    const projected = target.project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const x = rect.left + ((projected.x + 1) * rect.width) / 2;
    const y = rect.top + ((1 - projected.y) * rect.height) / 2;
    return { x, y, connectionId: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
  }, connectionId);
}

async function projectedBuildingStair(page, connectionId, upper, topDown = false) {
  return page.evaluate(
    async ({ id, upper, topDown }) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const connection = gm.campaignWorld
        .getConnections(gm.campaignMapId)
        .find((entry) => entry.id === id);
      const { connectionFeatureBounds } =
        await import('/src/campaigns/CampaignConnectionGeometry.js');
      const bounds = connectionFeatureBounds(gm.campaignWorld, connection, {
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine.geometry,
      });
      const tile = gm.spatial.tileWorldSize;
      const candidates = topDown
        ? upper
          ? [...bounds].reverse()
          : bounds
        : [upper ? bounds.at(-1) : bounds[0]];
      let result;
      for (const tread of candidates) {
        const position = gm.campaignWorld.toMapPosition(gm.campaignMapId, {
          x: (tread.min.x + tread.max.x) / 2,
          y: tread.max.y,
          z: (tread.min.z + tread.max.z) / 2,
        });
        const target = new manager.three.Vector3(position.x, position.y, position.z);
        manager.camera.position.set(
          target.x - (topDown ? 0 : 2) * tile,
          target.y + 8 * tile,
          target.z + (topDown ? 0.1 : 2) * tile
        );
        manager.camera.lookAt(target);
        manager.camera.updateMatrixWorld(true);
        manager.scene.updateMatrixWorld(true);
        const projected = target.project(manager.camera);
        const rect = manager.canvas.getBoundingClientRect();
        const x = rect.left + ((projected.x + 1) * rect.width) / 2;
        const y = rect.top + ((1 - projected.y) * rect.height) / 2;
        result = { x, y, connectionId: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
        if (result.connectionId === id) return result;
      }
      return result;
    },
    { id: connectionId, upper, topDown }
  );
}

async function viewBuildingInteriorFromAbove(page) {
  await page.waitForFunction(() => !window.gameManager.campaignViewBusy, null, {
    timeout: 60000,
  });
  // Map arrival precedes final movement costs; settle them before another client acts.
  await page.evaluate(async () => {
    const gm = window.gameManager;
    if (gm.playerInput) {
      await gm.playerApplication.commands.idle;
      await Promise.all(gm.playerApplication.presentationTasks);
    } else await gm.sceneAutosave.flush();
    const manager = gm.threeSceneManager;
    const map = gm.campaignWorld.getMap(gm.campaignMapId);
    const tile = gm.spatial.tileWorldSize;
    const target = new manager.three.Vector3(
      (map.grid.cols * tile) / 2,
      0,
      (map.grid.rows * tile) / 2
    );
    manager.camera.position.set(target.x, 12 * tile, target.z + tile);
    manager.camera.lookAt(target);
    manager.camera.updateMatrixWorld(true);
    manager.scene.updateMatrixWorld(true);
    manager.renderer.render(manager.scene, manager.camera);
  });
}

async function inspectBuildingPaths(page, mapId, paths) {
  return page.evaluate(
    async ({ mapId, paths }) => {
      const world = window.gameManager.campaignWorld;
      const map = world.getMap(mapId);
      const geometry = world.getMapGeometry(mapId);
      const obstacles = world.getObstacles({ mapId });
      const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
      const unit = map.grid.tileWorldSize / 5;
      return paths.map((path) =>
        path.slice(1).every(([x, z], index) => {
          const [fromX, fromZ] = path[index];
          const box = world.toCampaignBounds(mapId, {
            min: {
              x: (map.building.offsetX + Math.min(fromX, x) - 0.49) * unit,
              y: 0.01 * unit,
              z: (map.building.offsetZ + Math.min(fromZ, z) - 0.49) * unit,
            },
            max: {
              x: (map.building.offsetX + Math.max(fromX, x) + 0.49) * unit,
              y: 4.99 * unit,
              z: (map.building.offsetZ + Math.max(fromZ, z) + 0.49) * unit,
            },
          });
          if (obstacles.some((solid) => boundsIntersectSolid(box, solid, 0))) return false;
          const count = Math.ceil(Math.hypot(x - fromX, z - fromZ));
          return Array.from({ length: count + 1 }, (_, step) => {
            const ratio = count ? step / count : 0;
            return (
              geometry.findSupport(
                map.building.offsetX + fromX + (x - fromX) * ratio,
                map.building.offsetZ + fromZ + (z - fromZ) * ratio,
                { belowFeet: 0.01, clearanceFeet: 5 }
              )?.heightFeet === 0
            );
          }).every(Boolean);
        })
      );
    },
    { mapId, paths }
  );
}

test('the native Hearthfold cottage renders for host and player and reopens furnished', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(240000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-cottage-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold cottage fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const pilot = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldCottagePilot } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldCottagePilot(gm);
      const world = gm.campaignWorld;
      const connection = world.getConnections().find(({ building }) => building?.kind === 'entry');
      const cottage = world.getMap(connection.ends[0].mapId).terrain.geometry.structures[0];
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      await changeCampaignDoor(gm, connection.id, { open: true });
      const end = connection.ends[0];
      const approach = world.planConnection(connection.id, end.mapId, {
        x: end.positionFeet.x / 5,
        y: 0,
        z: (end.positionFeet.z + 4) / 5,
      });
      return {
        floorId: connection.ends[1].mapId,
        connectionId: connection.id,
        targetMapId: approach.targetMapId,
        gridX: Math.floor(cottage.xFeet / 5),
        gridY: Math.floor((cottage.zFeet + 15) / 5),
      };
    });
    expect(pilot.targetMapId).toBe(pilot.floorId);
    await page.waitForFunction(
      () =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.getObjectByName(
            'ConstructionAsset:hearthfold-cottage-pilot:hearthfold-cottage-door-wall'
          ),
      null,
      { timeout: 60000 }
    );
    await page.screenshot({ path: testInfo.outputPath('cottage-exterior.png') });
    const visitor = await page.evaluate(async ({ gridX, gridY, connectionId }) => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      await changeCampaignDoor(gm, connectionId, { open: false });
      const id = await library.create('Cottage explorer');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, id, gridX, gridY, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      const invite = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Cottage player' },
      ]);
      await library.store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, id, true]);
      return { invitation: invite.invite, tokenId: token.id };
    }, pilot);
    playerContext = await createBrowserContext(browser);
    const outsidePlayer = await playerContext.newPage();
    await openPlayerPage(
      outsidePlayer,
      `${url}/player.html#invite=${encodeURIComponent(visitor.invitation)}`
    );
    await outsidePlayer.waitForFunction(
      () => {
        const models = [
          ...(window.gameManager?.placeableMeshPool?._metadata?.values() || []),
        ].flatMap((entries) => [...entries.values()].map(({ source }) => source?.modelKey));
        return (
          models.includes('hearthfold-cottage-gable') &&
          models.includes('hearthfold-cottage-door-wall') &&
          models.includes('hearthfold-cottage-roof-eave')
        );
      },
      null,
      { timeout: 60000 }
    );
    await playerContext.close();
    playerContext = null;
    const doorPoint = await projectedBuildingDoor(page, pilot.connectionId);
    expect(doorPoint.connectionId).toBe(pilot.connectionId);
    await page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('cottage-entry.png') });
    await page.mouse.click(doorPoint.x, doorPoint.y);
    const traversal = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(traversal.getByRole('button', { name: /^Enter/ })).toBeDisabled();
    await traversal.getByRole('button', { name: 'Open door' }).click();
    await expect(traversal.getByRole('button', { name: 'Close door' })).toBeEnabled();
    await expect(traversal.getByRole('button', { name: /^Enter/ })).toBeEnabled();
    await traversal.getByRole('button', { name: /^Enter/ }).click();
    await page.waitForFunction(
      ({ floorId, tokenId }) =>
        window.gameManager.campaignMapId === floorId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === floorId
        ),
      { floorId: pilot.floorId, tokenId: visitor.tokenId }
    );
    await page.evaluate(async () => {
      await window.gameManager.placeableMeshPool.whenSettled();
      await window.gameManager.sceneAutosave.flush();
    });
    await page.waitForFunction(
      () =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.getObjectByName('ConstructionAsset:hearthfold-cottage-pilot:hearthfold-cottage-floor'),
      null,
      { timeout: 60000 }
    );
    await page.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const floor = gm.campaignWorld.getMap(gm.campaignMapId);
      const unit = gm.spatial.tileWorldSize / 5;
      const target = new manager.three.Vector3(
        (floor.building.offsetX + floor.building.lengthFeet / 2) * unit,
        0,
        (floor.building.offsetZ + floor.building.widthFeet / 2) * unit
      );
      manager.camera.position.set(target.x, 12 * gm.spatial.tileWorldSize, target.z + 1);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.scene.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('cottage-interior.png') });
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(visitor.invitation)}`
    );
    await player.waitForFunction(
      () => {
        const models = [
          ...(window.gameManager?.placeableMeshPool?._metadata?.values() || []),
        ].flatMap((entries) => [...entries.values()].map(({ source }) => source?.modelKey));
        return (
          models.includes('hearthfold-cottage-bed') &&
          models.includes('hearthfold-cottage-woven-rug') &&
          models.includes('hearthfold-cottage-door-wall') &&
          models.filter((key) => key === 'hearthfold-cottage-floor').length === 9 &&
          !models.includes('hearthfold-cottage-gable')
        );
      },
      null,
      { timeout: 60000 }
    );
    await player.screenshot({ path: testInfo.outputPath('cottage-player.png') });
    await playerContext.close();
    playerContext = null;
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold cottage fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (floorId) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.campaignMapId === floorId &&
        [...window.gameManager.placeableMeshPool._metadata.values()].some((entries) =>
          [...entries.values()].some(({ source }) => source?.modelKey === 'hearthfold-cottage-bed')
        ),
      pilot.floorId,
      { timeout: 60000 }
    );
    await page.waitForFunction(
      () =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.userData.replacements.some(({ nativeInterior }) => nativeInterior === true),
      null,
      { timeout: 60000 }
    );
    await expectNoSceneErrors(page);
    const restored = await page.evaluate(() => {
      const gm = window.gameManager;
      const floor = gm.campaignWorld.getMap(gm.campaignMapId);
      return {
        furniture: floor.terrain.placeables.length,
        wovenRug: floor.terrain.placeables.some(
          ({ modelKey }) => modelKey === 'hearthfold-cottage-woven-rug'
        ),
        open: gm.campaignWorld.getConnections().find(({ building }) => building?.kind === 'entry')
          .open,
      };
    });
    expect(restored).toEqual({ furniture: 6, wovenRug: true, open: true });
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native building showcase has distinct enterable homes and a shop for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(300000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-showcase-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold showcase fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const showcase = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldBuildingShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldBuildingShowcase(gm);
      const exteriorId = gm.campaignMapId;
      const structures = gm.campaignWorld.getMap(exteriorId).terrain.geometry.structures;
      const library = gm.characterServices.library;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const cases = [];
      for (const [index, building] of [structures[0], structures[2]].entries()) {
        const connection = gm.campaignWorld
          .getConnections()
          .find(
            ({ building: feature }) =>
              feature?.structureId === building.id && feature.kind === 'entry'
          );
        const characterId = await library.create(`Showcase visitor ${index + 1}`);
        await library.flush();
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(connection.ends[0].positionFeet.x / 5),
          Math.floor((building.zFeet + building.widthFeet / 2 + 5) / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        cases.push({
          structureId: building.id,
          floorId: connection.ends[1].mapId,
          connectionId: connection.id,
          characterId,
          tokenId: token.id,
        });
      }
      await gm.sceneAutosave.flush();
      const manager = gm.threeSceneManager;
      const camera = manager.snapshotView();
      camera.target = { x: 12.5, y: 0.3, z: 12.5 };
      camera.yaw = Math.PI / 2;
      camera.pitch = 0.45;
      camera.zoom = 1.4;
      manager.restoreView(camera);
      manager.renderer.render(manager.scene, manager.camera);
      return { exteriorId, cases, count: structures.length };
    });
    expect(showcase.count).toBe(3);
    await page.waitForFunction(
      () => {
        const assets =
          window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets');
        return (
          assets?.getObjectByName(
            'ConstructionAsset:hearthfold-showcase-log-home:hearthfold-log-home-gable'
          ) &&
          assets?.getObjectByName(
            'ConstructionAsset:hearthfold-showcase-cottage:hearthfold-cottage-gable'
          ) &&
          assets?.getObjectByName(
            'ConstructionAsset:hearthfold-showcase-shop:hearthfold-village-shop-shopfront'
          )
        );
      },
      null,
      { timeout: 60000 }
    );
    await page.screenshot({ path: testInfo.outputPath('showcase-exterior.png') });
    const expected = [
      {
        door: 'hearthfold-log-home-door-wall',
        furniture: 'hearthfold-log-home-stove',
      },
      {
        door: 'hearthfold-village-shop-door-wall',
        furniture: 'hearthfold-village-shop-counter',
      },
    ];
    for (const [index, current] of showcase.cases.entries()) {
      await page.evaluate(
        async ({ exteriorId, tokenId }) => {
          const gm = window.gameManager;
          if (gm.campaignMapId !== exteriorId) {
            const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
            await changeCampaignView(gm, { mapId: exteriorId });
          }
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          await gm.token3DAdapter.setSelectedToken(token);
        },
        { exteriorId: showcase.exteriorId, tokenId: current.tokenId }
      );
      const point = await projectedBuildingDoor(page, current.connectionId);
      expect(point.connectionId).toBe(current.connectionId);
      await page.mouse.click(point.x, point.y);
      const traversal = page.getByRole('dialog', { name: 'Traversal options' });
      await traversal.getByRole('button', { name: 'Open door' }).click();
      await expect(traversal.getByRole('button', { name: 'Close door' })).toBeEnabled();
      await expect(traversal.getByRole('button', { name: /^Enter/ })).toBeEnabled();
      await traversal.getByRole('button', { name: /^Enter/ }).click();
      await page.waitForFunction(
        ({ floorId, tokenId }) =>
          window.gameManager.campaignMapId === floorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === floorId
          ),
        current,
        { timeout: 60000 }
      );
      await page.waitForFunction(
        ({ structureId, door, furniture }) => {
          const gm = window.gameManager;
          const native = gm.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${door}`);
          const models = [...gm.placeableMeshPool._metadata.values()].flatMap((entries) =>
            [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return native && models.includes(furniture);
        },
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      await page.evaluate(async () => {
        const gm = window.gameManager;
        await gm.placeableMeshPool.whenSettled();
        await gm.sceneAutosave.flush();
        const floor = gm.campaignWorld.getMap(gm.campaignMapId);
        const manager = gm.threeSceneManager;
        const unit = gm.spatial.tileWorldSize / 5;
        const target = new manager.three.Vector3(
          (floor.building.offsetX + floor.building.lengthFeet / 2) * unit,
          0,
          (floor.building.offsetZ + floor.building.widthFeet / 2) * unit
        );
        manager.camera.position.set(target.x, 12 * gm.spatial.tileWorldSize, target.z + 1);
        manager.camera.lookAt(target);
        manager.camera.updateMatrixWorld(true);
        manager.scene.updateMatrixWorld(true);
        manager.renderer.render(manager.scene, manager.camera);
      });
      await page.screenshot({ path: testInfo.outputPath(`showcase-interior-${index + 1}.png`) });
      const invitation = await page.evaluate(
        async ({ characterId, index }) => {
          const gm = window.gameManager;
          const store = gm.characterServices.library.store;
          const invite = await store.sessionCall('createInvite', [
            gm.campaign.id,
            { name: `Showcase player ${index + 1}` },
          ]);
          await store.sessionCall('assignCharacter', [
            gm.campaign.id,
            invite.id,
            characterId,
            true,
          ]);
          return invite.invite;
        },
        { characterId: current.characterId, index }
      );
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
      await player.waitForFunction(
        ({ floorId, door, furniture }) => {
          const gm = window.gameManager;
          const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap(
            (entries) => [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return (
            gm?.campaignMapId === floorId && models.includes(door) && models.includes(furniture)
          );
        },
        { floorId: current.floorId, ...expected[index] },
        { timeout: 60000 }
      );
      await playerContext.close();
      playerContext = null;
    }
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold showcase fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (floorId) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.campaignMapId === floorId &&
        [...window.gameManager.placeableMeshPool._metadata.values()].some((entries) =>
          [...entries.values()].some(
            ({ source }) => source?.modelKey === 'hearthfold-village-shop-counter'
          )
        ),
      showcase.cases[1].floorId,
      { timeout: 60000 }
    );
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native townhouse has enterable, furnished floors and usable stairs for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-townhouse-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold townhouse fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldTownhouseShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldTownhouseShowcase(gm);
      const world = gm.campaignWorld;
      const owner = world.getMap(gm.campaignMapId);
      const building = owner.terrain.geometry.structures.find(
        ({ appearance }) => appearance.kit === 'hearthfold-townhouse-v1'
      );
      const connections = world
        .getConnections()
        .filter(({ building: feature }) => feature?.structureId === building.id);
      const door = connections.find(({ building: feature }) => feature.kind === 'entry');
      const stairs = connections.find(({ building: feature }) => feature.kind === 'stairs');
      const library = gm.characterServices.library;
      const characterId = await library.create('Townhouse door visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(
        gm,
        characterId,
        Math.floor(door.ends[0].positionFeet.x / 5),
        Math.floor((building.zFeet + building.widthFeet / 2 + 5) / 5),
        { appearance: 'mannequin' }
      );
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      return {
        structureId: building.id,
        exteriorId: owner.id,
        groundId: stairs.ends[0].mapId,
        upperId: stairs.ends[1].mapId,
        doorId: door.id,
        stairsId: stairs.id,
        doorTokenId: token.id,
        buildingCount: owner.terrain.geometry.structures.length,
      };
    });
    expect(fixture.buildingCount).toBe(4);
    await page.waitForFunction(
      (structureId) =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.getObjectByName(`ConstructionAsset:${structureId}:hearthfold-townhouse-tile-mid`),
      fixture.structureId,
      { timeout: 60000 }
    );
    await page.screenshot({ path: testInfo.outputPath('townhouse-exterior.png') });
    const doorPoint = await projectedBuildingDoor(page, fixture.doorId);
    expect(doorPoint.connectionId).toBe(fixture.doorId);
    await page.mouse.click(doorPoint.x, doorPoint.y);
    const doorDialog = page.getByRole('dialog', { name: 'Traversal options' });
    await doorDialog.getByRole('button', { name: 'Open door' }).click();
    await expect(doorDialog.getByRole('button', { name: /^Enter/ })).toBeEnabled();
    await doorDialog.getByRole('button', { name: /^Enter/ }).click();
    await page.waitForFunction(
      ({ groundId, doorTokenId }) =>
        window.gameManager.campaignMapId === groundId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === doorTokenId && mapId === groundId
        ),
      fixture,
      { timeout: 60000 }
    );
    const visitor = await page.evaluate(async (stairsId) => {
      const gm = window.gameManager;
      const stairs = gm.campaignWorld.getConnections().find(({ id }) => id === stairsId);
      const end = stairs.ends[0].positionFeet;
      const library = gm.characterServices.library;
      const characterId = await library.create('Townhouse stair visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(
        gm,
        characterId,
        Math.floor(end.x / 5),
        Math.floor(end.z / 5),
        { appearance: 'mannequin' }
      );
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      const invite = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Townhouse player' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        invite.id,
        characterId,
        true,
      ]);
      return { invitation: invite.invite, tokenId: token.id };
    }, fixture.stairsId);
    await page.waitForFunction(
      (structureId) =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.getObjectByName(
            `ConstructionAsset:${structureId}:hearthfold-townhouse-straight-stairs`
          ) &&
        window.gameManager.threeSceneManager.scene.getObjectByName(
          'HearthfoldTownhouseStairSurfaces'
        ),
      fixture.structureId,
      { timeout: 60000 }
    );
    await viewBuildingInteriorFromAbove(page);
    await page.screenshot({ path: testInfo.outputPath('townhouse-ground.png') });
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(visitor.invitation)}`
    );
    await player.waitForFunction(
      (groundId) => {
        const gm = window.gameManager;
        const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap((entries) =>
          [...entries.values()].map(({ source }) => source?.modelKey)
        );
        return (
          gm?.campaignMapId === groundId &&
          models.includes('hearthfold-townhouse-straight-stairs') &&
          models.includes('hearthfold-townhouse-settle')
        );
      },
      fixture.groundId,
      { timeout: 60000 }
    );
    const up = await projectedBuildingStair(page, fixture.stairsId, false);
    expect(up.connectionId).toBe(fixture.stairsId);
    await page.mouse.click(up.x, up.y);
    const stairsDialog = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(stairsDialog.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await stairsDialog.getByRole('button', { name: /^Use stairs/ }).click();
    await page.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager.campaignMapId === upperId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      { upperId: fixture.upperId, tokenId: visitor.tokenId },
      { timeout: 60000 }
    );
    await page.waitForFunction(
      (structureId) =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.getObjectByName(
            `ConstructionAsset:${structureId}:hearthfold-townhouse-straight-stairs`
          ),
      fixture.structureId,
      { timeout: 60000 }
    );
    await player.waitForFunction(
      (upperId) => {
        const gm = window.gameManager;
        const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap((entries) =>
          [...entries.values()].map(({ source }) => source?.modelKey)
        );
        return (
          gm?.campaignMapId === upperId &&
          models.includes('hearthfold-townhouse-straight-stairs') &&
          models.includes('hearthfold-townhouse-double-bed') &&
          models.filter((key) => key === 'hearthfold-cottage-floor').length === 10
        );
      },
      fixture.upperId,
      { timeout: 60000 }
    );
    await page.screenshot({ path: testInfo.outputPath('townhouse-upper-angle.png') });
    await viewBuildingInteriorFromAbove(page);
    await viewBuildingInteriorFromAbove(player);
    await page.screenshot({ path: testInfo.outputPath('townhouse-upper.png') });
    await player.screenshot({ path: testInfo.outputPath('townhouse-upper-player.png') });
    const down = await projectedBuildingStair(player, fixture.stairsId, true);
    expect(down.connectionId).toBe(fixture.stairsId);
    await player.mouse.click(down.x, down.y);
    const playerDialog = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerDialog.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await playerDialog.getByRole('button', { name: /^Use stairs/ }).click();
    await player.waitForFunction(
      (groundId) => window.gameManager?.campaignMapId === groundId,
      fixture.groundId,
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, page);
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await playerContext.close();
    playerContext = null;
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold townhouse fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    const restored = await page.evaluate(({ groundId, upperId }) => {
      const world = window.gameManager.campaignWorld;
      return {
        ground: world.getMap(groundId).terrain.placeables.map(({ modelKey }) => modelKey),
        upper: world.getMap(upperId).terrain.placeables.map(({ modelKey }) => modelKey),
      };
    }, fixture);
    expect(restored.ground).toContain('hearthfold-townhouse-settle');
    expect(restored.upper).toContain('hearthfold-townhouse-double-bed');
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native village trade trio has enterable furnished buildings for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-trades-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold trade fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const showcase = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldTradeShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldTradeShowcase(gm);
      const exteriorId = gm.campaignMapId;
      const structures = gm.campaignWorld.getMap(exteriorId).terrain.geometry.structures;
      const library = gm.characterServices.library;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const cases = [];
      for (const [index, building] of structures.entries()) {
        const connection = gm.campaignWorld
          .getConnections()
          .find(
            ({ building: feature }) =>
              feature?.structureId === building.id && feature.kind === 'entry'
          );
        const characterId = await library.create(`Trade visitor ${index + 1}`);
        await library.flush();
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(connection.ends[0].positionFeet.x / 5),
          Math.floor((building.zFeet + building.widthFeet / 2 + 5) / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        cases.push({
          structureId: building.id,
          floorId: connection.ends[1].mapId,
          connectionId: connection.id,
          kind: connection.kind,
          characterId,
          tokenId: token.id,
        });
      }
      await gm.sceneAutosave.flush();
      return { exteriorId, cases };
    });
    expect(showcase.cases.map(({ kind }) => kind)).toEqual(['door', 'opening', 'door']);
    const expected = [
      {
        name: 'bakery',
        wall: 'hearthfold-townhouse-brick-door-wall',
        furnishing: 'hearthfold-bakery-oven',
      },
      {
        name: 'carpenter',
        wall: 'hearthfold-carpenter-barn-wall',
        furnishing: 'hearthfold-carpenter-workbench',
      },
      {
        name: 'cooper',
        wall: 'hearthfold-log-home-door-wall',
        furnishing: 'hearthfold-cooper-bench',
      },
    ];
    for (const [index, current] of showcase.cases.entries()) {
      await page.evaluate(
        async ({ exteriorId, tokenId }) => {
          const gm = window.gameManager;
          if (gm.campaignMapId !== exteriorId) {
            const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
            await changeCampaignView(gm, { mapId: exteriorId });
          }
          await gm.token3DAdapter.setSelectedToken(
            gm.placedTokens.find(({ id }) => id === tokenId)
          );
        },
        { exteriorId: showcase.exteriorId, tokenId: current.tokenId }
      );
      const entry = await projectedBuildingDoor(page, current.connectionId);
      expect(entry.connectionId).toBe(current.connectionId);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-exterior.png`) });
      await page.mouse.click(entry.x, entry.y);
      const traversal = page.getByRole('dialog', { name: 'Traversal options' });
      if (current.kind === 'door') {
        await traversal.getByRole('button', { name: 'Open door' }).click();
        await expect(traversal.getByRole('button', { name: /^Enter/ })).toBeEnabled();
        await traversal.getByRole('button', { name: /^Enter/ }).click();
      } else {
        await expect(traversal.getByRole('button', { name: /^Go through/ })).toBeEnabled();
        await traversal.getByRole('button', { name: /^Go through/ }).click();
      }
      await page.waitForFunction(
        ({ floorId, tokenId }) =>
          window.gameManager.campaignMapId === floorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === floorId
          ),
        current,
        { timeout: 60000 }
      );
      await page.waitForFunction(
        ({ structureId, wall, furnishing }) => {
          const gm = window.gameManager;
          const native = gm.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${wall}`);
          const models = [...gm.placeableMeshPool._metadata.values()].flatMap((entries) =>
            [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return native && models.includes(furnishing);
        },
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      await viewBuildingInteriorFromAbove(page);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-interior.png`) });
      const invitation = await page.evaluate(
        async ({ characterId, index }) => {
          const gm = window.gameManager;
          const store = gm.characterServices.library.store;
          const invite = await store.sessionCall('createInvite', [
            gm.campaign.id,
            { name: `Trade player ${index + 1}` },
          ]);
          await store.sessionCall('assignCharacter', [
            gm.campaign.id,
            invite.id,
            characterId,
            true,
          ]);
          return invite.invite;
        },
        { characterId: current.characterId, index }
      );
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
      await player.waitForFunction(
        ({ floorId, wall, furnishing }) => {
          const gm = window.gameManager;
          const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap(
            (entries) => [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return (
            gm?.campaignMapId === floorId && models.includes(wall) && models.includes(furnishing)
          );
        },
        { floorId: current.floorId, ...expected[index] },
        { timeout: 60000 }
      );
      await playerContext.close();
      playerContext = null;
      const exit = await projectedBuildingDoor(page, current.connectionId);
      expect(exit.connectionId).toBe(current.connectionId);
      await page.mouse.click(exit.x, exit.y);
      const leave = page.getByRole('dialog', { name: 'Traversal options' });
      const action = leave.getByRole('button', {
        name: current.kind === 'door' ? /^Enter/ : /^Go through/,
      });
      await expect(action).toBeEnabled();
      await action.click();
      await page.waitForFunction(
        ({ exteriorId, tokenId }) =>
          window.gameManager.campaignMapId === exteriorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === exteriorId
          ),
        { exteriorId: showcase.exteriorId, tokenId: current.tokenId },
        { timeout: 60000 }
      );
    }
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold trade fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    const restored = await page.evaluate((exteriorId) => {
      const world = window.gameManager.campaignWorld;
      const owner = world.getMap(exteriorId);
      return {
        buildings: owner.terrain.geometry.structures.length,
        yards: owner.terrain.placeables.length,
        floors: world.listMaps().filter(({ id }) => world.getMap(id).building).length,
      };
    }, showcase.exteriorId);
    expect(restored).toEqual({ buildings: 3, yards: 3, floors: 3 });
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native weaver tailor and herbalist are playable for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-workshops-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold workshop fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const showcase = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldWorkshopShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldWorkshopShowcase(gm);
      const world = gm.campaignWorld;
      const owner = world.getMap(gm.campaignMapId);
      const library = gm.characterServices.library;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const cases = [];
      for (const [index, building] of owner.terrain.geometry.structures.entries()) {
        const door = world
          .getConnections()
          .find(
            ({ building: feature }) =>
              feature?.structureId === building.id && feature.kind === 'entry'
          );
        const characterId = await library.create(`Workshop visitor ${index + 1}`);
        await library.flush();
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(door.ends[0].positionFeet.x / 5),
          Math.floor((building.zFeet + building.widthFeet / 2 + 5) / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        cases.push({
          structureId: building.id,
          floorId: door.ends[1].mapId,
          doorId: door.id,
          characterId,
          tokenId: token.id,
        });
      }
      const stairs = world
        .getConnections()
        .find(
          ({ building }) =>
            building?.structureId === cases[0].structureId && building.kind === 'stairs'
        );
      await gm.sceneAutosave.flush();
      return { exteriorId: owner.id, cases, stairsId: stairs.id, upperId: stairs.ends[1].mapId };
    });
    const expected = [
      {
        name: 'weaver',
        wall: 'hearthfold-village-shop-door-wall',
        furniture: 'hearthfold-weaver-loom',
      },
      {
        name: 'tailor',
        wall: 'hearthfold-village-shop-door-wall',
        furniture: 'hearthfold-tailor-table',
      },
      {
        name: 'herbalist',
        wall: 'hearthfold-herbalist-stone-door-wall',
        furniture: 'hearthfold-herbalist-distiller',
      },
    ];
    for (const [index, current] of showcase.cases.entries()) {
      await page.evaluate(
        async ({ exteriorId, tokenId }) => {
          const gm = window.gameManager;
          if (gm.campaignMapId !== exteriorId) {
            const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
            await changeCampaignView(gm, { mapId: exteriorId });
          }
          await gm.token3DAdapter.setSelectedToken(
            gm.placedTokens.find(({ id }) => id === tokenId)
          );
        },
        { exteriorId: showcase.exteriorId, tokenId: current.tokenId }
      );
      const point = await projectedBuildingDoor(page, current.doorId);
      expect(point.connectionId).toBe(current.doorId);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-exterior.png`) });
      await page.mouse.click(point.x, point.y);
      const traversal = page.getByRole('dialog', { name: 'Traversal options' });
      await traversal.getByRole('button', { name: 'Open door' }).click();
      await expect(traversal.getByRole('button', { name: /^Enter/ })).toBeEnabled();
      await traversal.getByRole('button', { name: /^Enter/ }).click();
      await page.waitForFunction(
        ({ floorId, tokenId }) =>
          window.gameManager.campaignMapId === floorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === floorId
          ),
        current,
        { timeout: 60000 }
      );
      await page.waitForFunction(
        ({ structureId, wall, furniture }) => {
          const gm = window.gameManager;
          const native = gm.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${wall}`);
          const models = [...gm.placeableMeshPool._metadata.values()].flatMap((entries) =>
            [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return native && models.includes(furniture);
        },
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      await viewBuildingInteriorFromAbove(page);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-interior.png`) });
      const invitation = await page.evaluate(
        async ({ characterId, index }) => {
          const gm = window.gameManager;
          const store = gm.characterServices.library.store;
          await gm.sceneAutosave.flush();
          const invite = await store.sessionCall('createInvite', [
            gm.campaign.id,
            { name: `Workshop player ${index + 1}` },
          ]);
          await store.sessionCall('assignCharacter', [
            gm.campaign.id,
            invite.id,
            characterId,
            true,
          ]);
          return invite.invite;
        },
        { characterId: current.characterId, index }
      );
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
      await player.waitForFunction(
        ({ floorId, wall, furniture }) => {
          const gm = window.gameManager;
          const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap(
            (entries) => [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return (
            gm?.campaignMapId === floorId && models.includes(wall) && models.includes(furniture)
          );
        },
        { floorId: current.floorId, ...expected[index] },
        { timeout: 60000 }
      );
      await playerContext.close();
      playerContext = null;
    }

    const stairVisitor = await page.evaluate(
      async ({ floorId, stairsId }) => {
        const gm = window.gameManager;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: floorId });
        const stairs = gm.campaignWorld.getConnections().find(({ id }) => id === stairsId);
        const end = stairs.ends[0].positionFeet;
        const library = gm.characterServices.library;
        const characterId = await library.create('Weaver stair visitor');
        await library.flush();
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(end.x / 5),
          Math.floor(end.z / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        await gm.token3DAdapter.setSelectedToken(token);
        await gm.sceneAutosave.flush();
        const invite = await library.store.sessionCall('createInvite', [
          gm.campaign.id,
          { name: 'Weaver stair player' },
        ]);
        await library.store.sessionCall('assignCharacter', [
          gm.campaign.id,
          invite.id,
          characterId,
          true,
        ]);
        return { tokenId: token.id, invitation: invite.invite };
      },
      { floorId: showcase.cases[0].floorId, stairsId: showcase.stairsId }
    );
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(stairVisitor.invitation)}`
    );
    await player.waitForFunction(
      (floorId) => window.gameManager?.campaignMapId === floorId,
      showcase.cases[0].floorId,
      { timeout: 60000 }
    );
    const up = await projectedBuildingStair(page, showcase.stairsId, false);
    expect(up.connectionId).toBe(showcase.stairsId);
    await page.mouse.click(up.x, up.y);
    const stairs = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(stairs.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await stairs.getByRole('button', { name: /^Use stairs/ }).click();
    await page.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager.campaignMapId === upperId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      { upperId: showcase.upperId, tokenId: stairVisitor.tokenId },
      { timeout: 60000 }
    );
    await player.waitForFunction(
      (upperId) => {
        const gm = window.gameManager;
        const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap((entries) =>
          [...entries.values()].map(({ source }) => source?.modelKey)
        );
        return (
          gm?.campaignMapId === upperId &&
          models.includes('hearthfold-weaver-spinning-wheel') &&
          models.includes('hearthfold-townhouse-straight-stairs')
        );
      },
      showcase.upperId,
      { timeout: 60000 }
    );
    await viewBuildingInteriorFromAbove(page);
    await page.screenshot({ path: testInfo.outputPath('weaver-upper.png') });
    const down = await projectedBuildingStair(player, showcase.stairsId, true);
    expect(down.connectionId).toBe(showcase.stairsId);
    await player.mouse.click(down.x, down.y);
    const playerStairs = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerStairs.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await playerStairs.getByRole('button', { name: /^Use stairs/ }).click();
    await player.waitForFunction(
      (floorId) => window.gameManager?.campaignMapId === floorId,
      showcase.cases[0].floorId,
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, page);
    await playerContext.close();
    playerContext = null;
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold workshop fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    const restored = await page.evaluate(({ exteriorId, upperId }) => {
      const world = window.gameManager.campaignWorld;
      return {
        buildings: world.getMap(exteriorId).terrain.geometry.structures.length,
        upper: world.getMap(upperId).terrain.placeables.map(({ modelKey }) => modelKey),
      };
    }, showcase);
    expect(restored.buildings).toBe(3);
    expect(restored.upper).toContain('hearthfold-weaver-spinning-wheel');
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native healer, jetty inn and L-shaped tavern are playable for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-venues-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold venue fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const showcase = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldVenueShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldVenueShowcase(gm);
      const world = gm.campaignWorld;
      const owner = world.getMap(gm.campaignMapId);
      const library = gm.characterServices.library;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const cases = [];
      for (const [index, building] of owner.terrain.geometry.structures.entries()) {
        const door = world
          .getConnections()
          .find(
            ({ building: feature }) =>
              feature?.structureId === building.id && feature.kind === 'entry'
          );
        const outside = door.ends.find((end) => end.mapId === owner.id);
        const inside = door.ends.find((end) => end.mapId !== owner.id);
        const characterId = await library.create(`Venue visitor ${index + 1}`);
        await library.flush();
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(outside.positionFeet.x / 5),
          Math.floor((outside.positionFeet.z + 1) / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        cases.push({
          structureId: building.id,
          floorId: inside.mapId,
          doorId: door.id,
          characterId,
          tokenId: token.id,
        });
      }
      const stairs = world
        .getConnections()
        .find(
          ({ building }) =>
            building?.structureId === cases[1].structureId && building.kind === 'stairs'
        );
      await gm.sceneAutosave.flush();
      return { exteriorId: owner.id, cases, stairsId: stairs.id, upperId: stairs.ends[1].mapId };
    });
    await page.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const map = gm.campaignWorld.getMap(gm.campaignMapId);
      const target = new manager.three.Vector3(map.grid.cols / 2, 1, map.grid.rows / 2);
      manager.camera.position.set(target.x - 12, 18, target.z + 24);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.scene.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('venue-exterior-overview.png') });
    const expected = [
      {
        name: 'healer',
        wall: 'hearthfold-village-shop-door-wall',
        furniture: 'hearthfold-healer-glass-cabinet',
      },
      {
        name: 'inn',
        wall: 'hearthfold-herbalist-stone-door-wall',
        furniture: 'hearthfold-village-shop-counter',
      },
      {
        name: 'tavern',
        wall: 'hearthfold-herbalist-stone-door-wall',
        furniture: 'hearthfold-tavern-bar-stool',
      },
    ];
    for (const [index, current] of showcase.cases.entries()) {
      await page.evaluate(
        async ({ exteriorId, tokenId }) => {
          const gm = window.gameManager;
          if (gm.campaignMapId !== exteriorId) {
            const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
            await changeCampaignView(gm, { mapId: exteriorId });
          }
          await gm.token3DAdapter.setSelectedToken(
            gm.placedTokens.find(({ id }) => id === tokenId)
          );
        },
        { exteriorId: showcase.exteriorId, tokenId: current.tokenId }
      );
      await page.waitForFunction(
        ({ structureId, wall }) =>
          window.gameManager.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${wall}`),
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      const point = await projectedBuildingDoor(page, current.doorId);
      expect(point.connectionId).toBe(current.doorId);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-exterior.png`) });
      await page.mouse.click(point.x, point.y);
      const traversal = page.getByRole('dialog', { name: 'Traversal options' });
      await traversal.getByRole('button', { name: 'Open door' }).click();
      await expect(
        traversal.getByRole('button', { name: /^Enter/ }),
        `${expected[index].name}: ${await traversal.innerText()}`
      ).toBeEnabled();
      await traversal.getByRole('button', { name: /^Enter/ }).click();
      await page.waitForFunction(
        ({ floorId, tokenId }) =>
          window.gameManager.campaignMapId === floorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === floorId
          ),
        current,
        { timeout: 60000 }
      );
      await page.waitForFunction(
        ({ structureId, wall, furniture }) => {
          const gm = window.gameManager;
          const native = gm.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${wall}`);
          const models = [...gm.placeableMeshPool._metadata.values()].flatMap((entries) =>
            [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return native && models.includes(furniture);
        },
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      await viewBuildingInteriorFromAbove(page);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-interior.png`) });
      if (expected[index].name === 'tavern')
        expect(
          await inspectBuildingPaths(page, current.floorId, [
            [
              [3.5, 23.5],
              [11.5, 23.5],
              [11.5, 10.5],
              [16, 10.5],
            ],
          ])
        ).toEqual([true]);
      const invitation = await page.evaluate(
        async ({ characterId, index }) => {
          const gm = window.gameManager;
          const store = gm.characterServices.library.store;
          await gm.sceneAutosave.flush();
          const invite = await store.sessionCall('createInvite', [
            gm.campaign.id,
            { name: `Venue player ${index + 1}` },
          ]);
          await store.sessionCall('assignCharacter', [
            gm.campaign.id,
            invite.id,
            characterId,
            true,
          ]);
          return invite.invite;
        },
        { characterId: current.characterId, index }
      );
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
      await player.waitForFunction(
        ({ floorId, wall, furniture }) => {
          const gm = window.gameManager;
          const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap(
            (entries) => [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return (
            gm?.campaignMapId === floorId && models.includes(wall) && models.includes(furniture)
          );
        },
        { floorId: current.floorId, ...expected[index] },
        { timeout: 60000 }
      );
      await playerContext.close();
      playerContext = null;
    }

    const stairVisitor = await page.evaluate(
      async ({ floorId, stairsId }) => {
        const gm = window.gameManager;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: floorId });
        const stairs = gm.campaignWorld.getConnections().find(({ id }) => id === stairsId);
        const end = stairs.ends.find((entry) => entry.mapId === floorId).positionFeet;
        const library = gm.characterServices.library;
        const characterId = await library.create('Inn stair visitor');
        await library.flush();
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(end.x / 5) + 1,
          Math.floor(end.z / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        await gm.token3DAdapter.setSelectedToken(token);
        await gm.sceneAutosave.flush();
        const invite = await library.store.sessionCall('createInvite', [
          gm.campaign.id,
          { name: 'Inn stair player' },
        ]);
        await library.store.sessionCall('assignCharacter', [
          gm.campaign.id,
          invite.id,
          characterId,
          true,
        ]);
        return { tokenId: token.id, invitation: invite.invite };
      },
      { floorId: showcase.cases[1].floorId, stairsId: showcase.stairsId }
    );
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(stairVisitor.invitation)}`
    );
    await player.waitForFunction(
      (floorId) => window.gameManager?.campaignMapId === floorId,
      showcase.cases[1].floorId,
      { timeout: 60000 }
    );
    const up = await projectedBuildingStair(page, showcase.stairsId, false);
    expect(up.connectionId).toBe(showcase.stairsId);
    await page.mouse.click(up.x, up.y);
    const stairs = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(stairs.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await stairs.getByRole('button', { name: /^Use stairs/ }).click();
    await page.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager.campaignMapId === upperId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      { upperId: showcase.upperId, tokenId: stairVisitor.tokenId },
      { timeout: 60000 }
    );
    await player.waitForFunction(
      (upperId) => {
        const gm = window.gameManager;
        const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap((entries) =>
          [...entries.values()].map(({ source }) => source?.modelKey)
        );
        return (
          gm?.campaignMapId === upperId &&
          models.includes('hearthfold-carpenter-barn-wall') &&
          models.includes('hearthfold-townhouse-straight-stairs')
        );
      },
      showcase.upperId,
      { timeout: 60000 }
    );
    await viewBuildingInteriorFromAbove(page);
    await page.screenshot({ path: testInfo.outputPath('inn-upper.png') });
    expect(
      await inspectBuildingPaths(page, showcase.upperId, [
        [
          [20, 14.5],
          [10, 14.5],
        ],
        [
          [20, 14.5],
          [30, 14.5],
        ],
      ])
    ).toEqual([true, true]);
    const down = await projectedBuildingStair(player, showcase.stairsId, true, true);
    expect(down.connectionId).toBe(showcase.stairsId);
    await player.mouse.click(down.x, down.y);
    const playerStairs = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerStairs.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await playerStairs.getByRole('button', { name: /^Use stairs/ }).click();
    await player.waitForFunction(
      (floorId) => window.gameManager?.campaignMapId === floorId,
      showcase.cases[1].floorId,
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, page);
    await playerContext.close();
    playerContext = null;
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold venue fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    const restored = await page.evaluate(({ exteriorId, upperId }) => {
      const world = window.gameManager.campaignWorld;
      return {
        buildings: world.getMap(exteriorId).terrain.geometry.structures.length,
        upper: world.getMap(upperId).terrain.placeables.map(({ modelKey }) => modelKey),
      };
    }, showcase);
    expect(restored.buildings).toBe(3);
    expect(restored.upper).toContain('hearthfold-cottage-bed');
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the L-shaped tavern has a furnished, traversable separate interior for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-playable-tavern-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Playable tavern fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldPlayableTavern } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldPlayableTavern(gm);
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const door = world.getLogicalPassages(exteriorId).find(({ version }) => version === 5);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const entry = logicalPassageEndpoint(world.getMap(exteriorId), door.ends[0]);
      const library = gm.characterServices.library;
      const characterId = await library.create('Tavern visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, entry.gridY + 1, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      return {
        exteriorId,
        insideId: door.ends[1].mapId,
        doorId: door.id,
        characterId,
        tokenId: token.id,
      };
    });
    await page.waitForFunction(
      () =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.userData.replacements.some(
            ({ structureId, fullExterior }) => structureId === 'playable-tavern' && fullExterior
          ),
      null,
      { timeout: 60000 }
    );
    await page.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const spec = gm.campaignWorld
        .getMap(gm.campaignMapId)
        .terrain.geometry.structures.find(({ id }) => id === 'playable-tavern');
      const target = new manager.three.Vector3(spec.xFeet / 5, 1, spec.zFeet / 5);
      manager.camera.position.set(target.x + 10, 10, target.z + 12);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('tavern-exterior.png') });
    await clickLogicalBuildingDoor(page, fixture.doorId, true);
    const popup = page.getByRole('dialog', { name: 'Traversal options' });
    await popup.getByRole('button', { name: 'Open door' }).click();
    await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await popup.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ insideId, tokenId }) =>
        window.gameManager.campaignMapId === insideId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === insideId
        ),
      fixture,
      { timeout: 60000 }
    );

    await page.waitForFunction(
      () => {
        const entries = [...window.gameManager.placeableMeshPool._metadata.values()].flatMap(
          (group) => [...group.values()]
        );
        return (
          entries.filter(({ source }) => source?.modelKey === 'hearthfold-cottage-floor').length ===
            40 &&
          entries.filter(({ source }) => source?.modelKey === 'hearthfold-tavern-interior-window')
            .length === 4 &&
          ['hearthfold-village-shop-counter', 'hearthfold-tavern-bar-stool'].every((key) =>
            entries.some(({ source }) => source?.modelKey === key)
          ) &&
          window.gameManager.threeSceneManager._boundaryWallCutaway?.wallModels
            .flatMap(({ instances }) => instances || [])
            .filter(({ entry }) => entry?.source?.modelKey === 'hearthfold-tavern-interior-window')
            .length === 4
        );
      },
      null,
      { timeout: 60000 }
    );
    const check = await page.evaluate(async ({ insideId }) => {
      const gm = window.gameManager;
      const world = gm.campaignWorld;
      const map = world.getMap(insideId);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { buildSurfaceRange, getSurfaceRoute } =
        await import('/src/terrain/SurfaceNavigation.js');
      const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const door = world.getLogicalPassages(insideId).find(({ version }) => version === 5);
      const entry = logicalPassageEndpoint(map, door.ends[1]);
      const geometry = navigationGeometry({
        campaignWorld: world,
        campaignMapId: insideId,
        spatial: { tileWorldSize: map.grid.tileWorldSize },
        terrainEngine: { geometry: world.getMapGeometry(insideId) },
      });
      const range = buildSurfaceRange({
        geometry,
        start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
        speedFeet: 200,
        isOccupied: (x, z) => {
          const tile = map.grid.tileWorldSize;
          const body = {
            min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
            max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
          };
          return map.terrain.coverBounds.some((cover) => boundsIntersectSolid(body, cover, 0));
        },
      });
      const routes = [
        [3, 7],
        [3, 5],
        [2, 3],
        [6, 3],
        [10, 3],
        [8, 6],
      ].map(([x, z]) => !!getSurfaceRoute(range, x, z, { heightFeet: 0 }));
      const pool = gm.placeableMeshPool;
      const three = gm.threeSceneManager.three;
      gm.threeSceneManager.scene.updateMatrixWorld(true);
      const floorBounds = [];
      const floorMeshes = new Set();
      for (const [key, entries] of pool._metadata) {
        const mesh = pool._groups.get(key)?.instancedMesh;
        if (!mesh) continue;
        mesh.geometry.computeBoundingBox();
        for (const [index, entry] of entries) {
          if (entry.source?.modelKey !== 'hearthfold-cottage-floor') continue;
          floorMeshes.add(mesh);
          const matrix = new three.Matrix4();
          mesh.getMatrixAt(index, matrix);
          matrix.premultiply(mesh.matrixWorld);
          const bounds = mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
          const feet = 5 / map.grid.tileWorldSize;
          floorBounds.push({
            minX: bounds.min.x * feet,
            maxX: bounds.max.x * feet,
            minZ: bounds.min.z * feet,
            maxZ: bounds.max.z * feet,
          });
        }
      }
      const terrain = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
      const cutaway = gm.threeSceneManager._boundaryWallCutaway;
      cutaway.restore();
      const windows = [];
      for (const [key, entries] of pool._metadata) {
        const mesh = pool._groups.get(key)?.instancedMesh;
        if (!mesh) continue;
        mesh.geometry.computeBoundingBox();
        for (const [index, item] of entries) {
          if (item.source?.modelKey !== 'hearthfold-tavern-interior-window') continue;
          const matrix = new three.Matrix4();
          mesh.getMatrixAt(index, matrix);
          matrix.premultiply(mesh.matrixWorld);
          const center = mesh.geometry.boundingBox
            .clone()
            .applyMatrix4(matrix)
            .getCenter(new three.Vector3());
          const facing = new three.Vector3(
            Math.sin(item.source.angleRadians),
            0,
            Math.cos(item.source.angleRadians)
          );
          const ray = new three.Raycaster(
            center.clone().addScaledVector(facing, map.grid.tileWorldSize),
            facing.clone().negate()
          );
          const windowHit = ray
            .intersectObject(mesh, false)
            .find((hit) => hit.instanceId === index);
          const wallHit = ray.intersectObject(terrain, false)[0];
          windows.push({
            visible: !!windowHit && (!wallHit || windowHit.distance < wallHit.distance),
            wall: !!wallHit,
          });
        }
      }
      cutaway.update(gm.threeSceneManager.camera);
      const floorSamples = [
        [25, 15],
        [10, 22.5],
        [5, 40],
      ].map(([x, z]) => {
        const ray = new three.Raycaster(
          new three.Vector3((x * map.grid.tileWorldSize) / 5, 10, (z * map.grid.tileWorldSize) / 5),
          new three.Vector3(0, -1, 0)
        );
        const ground = ray.intersectObject(terrain, false)[0];
        const model = [...floorMeshes].flatMap((mesh) => ray.intersectObject(mesh, false))[0];
        return {
          ground: ground?.point.y ?? null,
          model: model?.point.y ?? null,
          material: ground
            ? terrain.geometry.getAttribute('constructionMaterial')?.getX(ground.faceIndex * 3)
            : null,
        };
      });
      return {
        routes,
        floorBounds,
        floorSamples,
        windows,
        mask: map.grid.interiorMask.map((row) => row.filter(Boolean).length),
      };
    }, fixture);
    expect(check.routes).toEqual([true, true, true, true, true, false]);
    expect(check.mask).toEqual([12, 12, 12, 12, 4, 4, 4, 4, 4]);
    expect(check.floorBounds).toHaveLength(40);
    expect(check.windows).toEqual(Array(4).fill({ visible: true, wall: true }));
    expect(check.floorSamples.map(({ material }) => material)).toEqual([3, 3, 3]);
    expect(check.floorSamples.every(({ model }) => model !== null)).toBe(true);
    for (const floor of check.floorBounds) {
      expect(floor.minX).toBeGreaterThanOrEqual(-0.1);
      expect(floor.minZ).toBeGreaterThanOrEqual(-0.1);
      expect(floor.maxX).toBeLessThanOrEqual(60.1);
      expect(floor.maxZ).toBeLessThanOrEqual(45.1);
      expect(floor.maxZ <= 20.1 || floor.maxX <= 20.1).toBe(true);
    }
    await page.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const center = new manager.three.Vector3(5, 0, 4.5);
      manager.camera.position.set(center.x, 23, center.z + 0.1);
      manager.camera.lookAt(center);
      manager.camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('tavern-host.png') });
    await page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(4.5, 0, 3.8);
      manager.camera.position.set(17, 15, 20);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('tavern-oblique.png') });
    const invitation = await page.evaluate(async (characterId) => {
      const gm = window.gameManager;
      const store = gm.characterServices.library.store;
      await gm.sceneAutosave.flush();
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Tavern player' },
      ]);
      await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite.invite;
    }, fixture.characterId);
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    await player.waitForFunction(
      ({ insideId, tokenId }) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find(({ id }) => id === tokenId);
        return (
          gm?.campaignMapId === insideId &&
          token?.mapId === insideId &&
          !!token.__threeMesh &&
          gm.playerInput &&
          gm.playerInput.movementAllowance(token) !== null &&
          gm.playerVisibleMapIds?.has(insideId) &&
          !gm.campaignViewBusy &&
          !gm.campaignMapTransition &&
          !gm.playerInput.commands.pending
        );
      },
      fixture,
      { timeout: 60000 }
    );
    await expect(player.getByText('Opening your authorized map. Please wait...')).toBeHidden({
      timeout: 60000,
    });
    await player.waitForFunction(
      () =>
        [...window.gameManager.placeableMeshPool._metadata.values()].flatMap((group) =>
          [...group.values()].filter(
            ({ source }) => source?.modelKey === 'hearthfold-tavern-interior-window'
          )
        ).length === 4,
      null,
      { timeout: 60000 }
    );
    expect(
      await player.evaluate(
        (id) => window.gameManager.playerVisibleMapIds.has(id),
        fixture.exteriorId
      )
    ).toBe(false);
    expect(
      await player.evaluate(() => {
        const gm = window.gameManager;
        const three = gm.threeSceneManager.three;
        const terrain = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
        const ray = new three.Raycaster(new three.Vector3(5, 10, 3), new three.Vector3(0, -1, 0));
        const hit = ray.intersectObject(terrain, false)[0];
        return terrain.geometry.getAttribute('constructionMaterial').getX(hit.faceIndex * 3);
      })
    ).toBe(3);
    await player.screenshot({ path: testInfo.outputPath('tavern-player.png') });
    for (const [gridX, gridY] of [
      [3, 7],
      [3, 5],
      [2, 3],
      [6, 3],
      [3, 5],
      [2, 8],
    ]) {
      await player.evaluate(
        async ({ tokenId, gridX, gridY }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          const receipt = await gm.playerInput.requestMove(token, { gridX, gridY });
          await receipt?.presentation;
        },
        { tokenId: fixture.tokenId, gridX, gridY }
      );
      await player.waitForFunction(
        ({ tokenId, gridX, gridY }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return (
            token?.gridX === gridX &&
            token?.gridY === gridY &&
            !gm.playerInput.commands.pending &&
            !gm.token3DAdapter.isMovementInProgress(token)
          );
        },
        { tokenId: fixture.tokenId, gridX, gridY },
        { timeout: 60000 }
      );
    }
    await clickLogicalBuildingDoor(player, fixture.doorId, false);
    const playerPopup = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerPopup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await playerPopup.getByRole('button', { name: /^Go through/ }).click();
    await player.waitForFunction(
      ({ exteriorId, tokenId }) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find(({ id }) => id === tokenId);
        return (
          gm?.campaignMapId === exteriorId && token?.mapId === exteriorId && !!token.__threeMesh
        );
      },
      fixture,
      { timeout: 60000 }
    );
    await playerContext.close();
    playerContext = null;
    await page.waitForFunction(
      ({ exteriorId, tokenId }) =>
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === exteriorId
        ),
      fixture,
      { timeout: 60000 }
    );
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Playable tavern fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      ({ exteriorId, tokenId }) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === exteriorId
        ),
      fixture,
      { timeout: 60000 }
    );
    const reopened = await page.evaluate(({ insideId, doorId }) => {
      const world = window.gameManager.campaignWorld;
      return {
        mask: world.getMap(insideId).grid.interiorMask.map((row) => row.filter(Boolean).length),
        open: world.getLogicalPassages(insideId).find(({ id }) => id === doorId).open,
        furniture: world.getMap(insideId).terrain.placeables.length,
      };
    }, fixture);
    expect(reopened.mask).toEqual(check.mask);
    expect(reopened.open).toBe(true);
    expect(reopened.furniture).toBeGreaterThan(40);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('a compact inn exterior opens into a larger furnished interior for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-playable-inn-'));
  let protectedHost;
  let playerContext;
  const clickGuestDoor = async (target, id) => {
    await target.waitForFunction(
      (key) => !!window.gameManager?.threeSceneManager?.scene.getObjectByName(`MapDoors:${key}`),
      id,
      { timeout: 60000 }
    );
    const point = await target.evaluate((key) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const door = manager.scene.getObjectByName(`MapDoors:${key}`);
      manager.scene.updateMatrixWorld(true);
      const center = new manager.three.Box3()
        .setFromObject(door)
        .getCenter(new manager.three.Vector3());
      manager.camera.position.set(center.x + 0.6, center.y + 1.3, center.z + 1.5);
      manager.camera.lookAt(center);
      manager.camera.updateMatrixWorld(true);
      const target = center.clone();
      target.x += 0.3 * gm.spatial.tileWorldSize;
      const projected = target.project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const x = rect.left + ((projected.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - projected.y) * rect.height) / 2;
      return { x, y, id: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
    }, id);
    expect(point.id).toBe(id);
    await target.mouse.click(point.x, point.y);
  };
  const viewInn = async (target) => {
    await target.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const map = gm.campaignWorld.getMap(gm.campaignMapId);
      const tile = gm.spatial.tileWorldSize;
      const center = new manager.three.Vector3(
        (map.grid.cols * tile) / 2,
        0,
        (map.grid.rows * tile) / 2
      );
      manager.camera.zoom = 1;
      manager.camera.updateProjectionMatrix();
      manager.camera.position.set(center.x, 23 * tile, center.z + 0.1);
      manager.camera.lookAt(center);
      manager.camera.updateMatrixWorld(true);
      manager.scene.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
  };
  const expectStairTreadsIgnored = async (target, tokenId) => {
    const before = await target.evaluate((id) => {
      const token = window.gameManager.placedTokens.find((entry) => entry.id === id);
      return { mapId: token.mapId, x: token.world.x, y: token.world.y, z: token.world.z };
    }, tokenId);
    for (const sample of ['middle', 'top', 'side']) {
      const point = await target.evaluate((sample) => {
        const gm = window.gameManager;
        const manager = gm.threeSceneManager;
        const points = gm.campaignWorld.getPlannedStairNavigationPoints(gm.campaignMapId);
        const step = sample === 'top' ? points.at(-1) : points[Math.floor(points.length / 2)];
        const unit = gm.spatial.tileWorldSize / 5;
        const world = new manager.three.Vector3(step.x * unit, step.y * unit, step.z * unit);
        if (sample === 'side') {
          const support = gm.terrainEngine.geometry.findSupport(step.x, step.z, {
            belowFeet: step.y + 1e-5,
          });
          const bounds = gm.terrainEngine.geometry.getVolume(support.id).bounds;
          world.set(
            bounds.min.x * unit,
            ((bounds.min.y + bounds.max.y) * unit) / 2,
            ((bounds.min.z + bounds.max.z) * unit) / 2
          );
          manager.camera.position.set(world.x - 6, world.y + 0.1, world.z);
        } else manager.camera.position.set(world.x, world.y + 8, world.z + 0.1);
        manager.camera.lookAt(world);
        manager.camera.updateMatrixWorld(true);
        manager.scene.updateMatrixWorld(true);
        const projected = world.project(manager.camera);
        const rect = manager.canvas.getBoundingClientRect();
        const x = rect.left + ((projected.x + 1) * rect.width) / 2;
        const y = rect.top + ((1 - projected.y) * rect.height) / 2;
        const surface = gm.pickingService.pickGroundSync(x, y)?.surface;
        return {
          x,
          y,
          connection: gm.pickingService.pickConnectionSync(x, y)?.connection.id ?? null,
          kind: surface?.kind ?? null,
          layer: gm.terrainEngine.geometry.getVolume(surface?.surfaceId)?.layerId ?? null,
        };
      }, sample);
      expect(point.connection).toBeNull();
      if (sample === 'side') expect(point.kind).toBe('wall');
      else expect(point.layer).toBe('stairs');
      await target.mouse.click(point.x, point.y);
      await target.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      const after = await target.evaluate((id) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find((entry) => entry.id === id);
        return {
          mapId: token.mapId,
          x: token.world.x,
          y: token.world.y,
          z: token.world.z,
          moving: gm.token3DAdapter.isMovementInProgress(token),
          pending: !!gm.playerInput?.commands?.pending,
        };
      }, tokenId);
      expect(after).toEqual({ ...before, moving: false, pending: false });
      await expect(target.getByRole('dialog', { name: 'Traversal options' })).toBeHidden();
    }
  };
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Playable inn fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldPlayableInn } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldPlayableInn(gm);
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const door = world.getLogicalPassages(exteriorId).find(({ version }) => version === 5);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const entry = logicalPassageEndpoint(world.getMap(exteriorId), door.ends[0]);
      const library = gm.characterServices.library;
      const characterId = await library.create('Inn visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, entry.gridY + 1, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      const layout = world.save().interiorLayouts.at(-1);
      return {
        exteriorId,
        groundId: door.ends[1].mapId,
        upperId: layout.areas.find(({ areaId }) => areaId === 'guests').mapId,
        stairsId: layout.connections.find(({ connectionId }) => connectionId === 'guest-stairs')
          .passageId,
        doorId: door.id,
        characterId,
        tokenId: token.id,
        guestDoorIds: world
          .getConnections(layout.areas.find(({ areaId }) => areaId === 'guests').mapId)
          .map(({ id }) => id),
      };
    });
    await clickLogicalBuildingDoor(page, fixture.doorId, true);
    const popup = page.getByRole('dialog', { name: 'Traversal options' });
    await popup.getByRole('button', { name: 'Open door' }).click();
    await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await popup.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ groundId, tokenId }) =>
        window.gameManager.campaignMapId === groundId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === groundId
        ),
      fixture,
      { timeout: 60000 }
    );

    await page.waitForFunction(
      () =>
        ['hearthfold-tavern-mugs', 'hearthfold-townhouse-straight-stairs'].every((key) =>
          [...window.gameManager.placeableMeshPool._metadata.values()].some((entries) =>
            [...entries.values()].some(({ source }) => source?.modelKey === key)
          )
        ),
      null,
      { timeout: 60000 }
    );
    const guestRoutes = await page.evaluate(async ({ upperId, stairsId }) => {
      const world = window.gameManager.campaignWorld;
      const map = world.getMap(upperId);
      const passage = world.getLogicalPassages(upperId).find(({ id }) => id === stairsId);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { buildSurfaceRange, getSurfaceRoute } =
        await import('/src/terrain/SurfaceNavigation.js');
      const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const entry = logicalPassageEndpoint(
        map,
        passage.ends.find(({ mapId }) => mapId === upperId)
      );
      const doors = world.getConnections(upperId).filter(({ kind }) => kind === 'door');
      for (const door of doors) world.setDoorState(door.id, { open: true });
      const geometry = navigationGeometry({
        campaignWorld: world,
        campaignMapId: upperId,
        spatial: { tileWorldSize: map.grid.tileWorldSize },
        terrainEngine: { geometry: world.getMapGeometry(upperId) },
      });
      const range = buildSurfaceRange({
        geometry,
        start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
        speedFeet: 200,
        isOccupied: (x, z) => {
          const tile = map.grid.tileWorldSize;
          const body = {
            min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
            max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
          };
          return map.terrain.coverBounds.some((cover) => boundsIntersectSolid(body, cover, 0));
        },
      });
      const routes = [
        [5, 2],
        [9, 2],
        [6, 5],
        [10, 5],
      ].map(([x, z]) => !!getSurfaceRoute(range, x, z, { heightFeet: 0 }));
      for (const door of doors) world.setDoorState(door.id, { open: false });
      return routes;
    }, fixture);
    expect(guestRoutes).toEqual([true, true, true, true]);
    await viewInn(page);
    await expectMountedInteriorWindows(page, 'hearthfold-tavern-interior-window', 5);
    await page.screenshot({ path: testInfo.outputPath('inn-common-room.png') });
    await page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(4, 0, 4);
      manager.camera.position.set(13, 14, 17);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('inn-common-oblique.png') });
    const invitation = await page.evaluate(async (characterId) => {
      const gm = window.gameManager;
      const store = gm.characterServices.library.store;
      await gm.sceneAutosave.flush();
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Inn player' },
      ]);
      await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite.invite;
    }, fixture.characterId);
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    await player.waitForFunction(
      (groundId) => window.gameManager?.campaignMapId === groundId,
      fixture.groundId,
      { timeout: 60000 }
    );
    await expect(player.getByText('Opening your authorized map. Please wait...')).toBeHidden({
      timeout: 60000,
    });
    await viewInn(player);
    await expectMountedInteriorWindows(player, 'hearthfold-tavern-interior-window', 5);
    await player.screenshot({ path: testInfo.outputPath('inn-player.png') });
    await clickLogicalBuildingDoor(player, fixture.doorId, false);
    const playerPopup = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerPopup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await playerPopup.getByRole('button', { name: /^Go through/ }).click();
    await player.waitForFunction(
      ({ exteriorId, tokenId }) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find(({ id }) => id === tokenId);
        return (
          gm?.campaignMapId === exteriorId &&
          token?.mapId === exteriorId &&
          !!token.__threeMesh &&
          gm.playerVisibleMapIds?.has(exteriorId) &&
          gm.threeSceneManager.scene.visible &&
          !gm.campaignViewBusy &&
          !gm.playerInput?.commands?.pending
        );
      },
      { exteriorId: fixture.exteriorId, tokenId: fixture.tokenId },
      { timeout: 60000 }
    );
    await expect(
      player.getByText('Display issue detected. Some graphics may not appear correctly.')
    ).toHaveCount(0);
    await playerContext.close();
    playerContext = null;
    await page.waitForFunction(
      ({ exteriorId, tokenId }) =>
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === exteriorId
        ),
      fixture,
      { timeout: 60000 }
    );
    const stairVisitor = await page.evaluate(async ({ groundId, stairsId }) => {
      const gm = window.gameManager;
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      gm.campaignView.focus(null);
      if (gm.campaignMapId !== groundId) await changeCampaignView(gm, { mapId: groundId });
      const world = gm.campaignWorld;
      const flight = world.getPlannedStairLayout(stairsId);
      const { logicalStairLowerEntry } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const entry = logicalStairLowerEntry(world.getMap(groundId), flight, 0);
      const library = gm.characterServices.library;
      const characterId = await library.create('Inn stair visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, entry.gridX + 1, entry.gridY, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      gm.campaignView.focus(token.id);
      return { tokenId: token.id, characterId };
    }, fixture);
    const outline = await page.evaluate(() => {
      const gm = window.gameManager;
      const positions = gm.threeSceneManager.scene
        .getObjectByName('TokenMovementRange')
        .geometry.getAttribute('position');
      return {
        count: positions.count,
        elevated: Array.from({ length: positions.count }, (_, index) =>
          positions.getY(index)
        ).filter((height) => height > 0.08 * gm.spatial.tileWorldSize).length,
      };
    });
    expect(outline.count).toBeGreaterThan(0);
    expect(outline.elevated).toBe(0);
    await expectStairTreadsIgnored(page, stairVisitor.tokenId);
    await clickLogicalStair(page, fixture.stairsId);
    const stairs = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(stairs.getByRole('button', { name: /^Use\b/ })).toBeEnabled();
    await stairs.getByRole('button', { name: /^Use\b/ }).click();
    await page.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager.campaignMapId === upperId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      { upperId: fixture.upperId, tokenId: stairVisitor.tokenId },
      { timeout: 60000 }
    );
    await page.waitForFunction(
      () => {
        const entries = [...window.gameManager.placeableMeshPool._metadata.values()].flatMap(
          (group) => [...group.values()]
        );
        return (
          entries.filter(({ source }) => source?.modelKey === 'hearthfold-cottage-bed').length ===
            3 &&
          entries.filter(({ source }) => source?.modelKey === 'hearthfold-inn-bunk-bed').length ===
            1 &&
          entries.filter(({ source }) => source?.modelKey === 'hearthfold-inn-door-frame')
            .length === 4 &&
          entries.filter(({ source }) => source?.modelKey === 'hearthfold-cottage-floor').length >
            40 &&
          window.gameManager.threeSceneManager.scene
            .getObjectByName('MapDoors')
            ?.children.filter(({ visible }) => visible).length === 4
        );
      },
      null,
      { timeout: 60000 }
    );
    await viewInn(page);
    await expectMountedInteriorWindows(page, 'hearthfold-tavern-interior-window', 7);
    await page.screenshot({ path: testInfo.outputPath('inn-guest-floor.png') });
    await page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(6, 0, 4);
      manager.camera.position.set(17, 16, 20);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('inn-guest-oblique.png') });
    const stairInvitation = await page.evaluate(async (characterId) => {
      const gm = window.gameManager;
      const store = gm.characterServices.library.store;
      await gm.sceneAutosave.flush();
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Inn upstairs player' },
      ]);
      await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite.invite;
    }, stairVisitor.characterId);
    playerContext = await createBrowserContext(browser);
    const upstairsPlayer = await playerContext.newPage();
    await openPlayerPage(
      upstairsPlayer,
      `${url}/player.html#invite=${encodeURIComponent(stairInvitation)}`
    );
    await upstairsPlayer.waitForFunction(
      (upperId) => window.gameManager?.campaignMapId === upperId,
      fixture.upperId,
      { timeout: 60000 }
    );
    await expect(
      upstairsPlayer.getByText('Opening your authorized map. Please wait...')
    ).toBeHidden({ timeout: 60000 });
    await upstairsPlayer.waitForFunction(
      () =>
        [...window.gameManager.placeableMeshPool._metadata.values()].some(
          (entries) =>
            [...entries.values()].filter(
              ({ source }) => source?.modelKey === 'hearthfold-inn-door-frame'
            ).length === 4
        ) &&
        window.gameManager.threeSceneManager.scene
          .getObjectByName('MapDoors')
          ?.children.filter(({ visible }) => visible).length === 4,
      null,
      { timeout: 60000 }
    );
    await viewInn(upstairsPlayer);
    await expectMountedInteriorWindows(upstairsPlayer, 'hearthfold-tavern-interior-window', 7);
    await upstairsPlayer.screenshot({ path: testInfo.outputPath('inn-guest-player.png') });
    await upstairsPlayer.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return (
          token?.__threeMesh &&
          gm.playerInput &&
          gm.playerInput.movementAllowance(token) !== null &&
          !gm.campaignViewBusy &&
          !gm.campaignMapTransition &&
          !gm.token3DAdapter.isMovementInProgress(token)
        );
      },
      stairVisitor.tokenId,
      { timeout: 60000 }
    );
    await upstairsPlayer.evaluate(async (tokenId) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: 5, gridY: 3 });
      await receipt?.presentation;
    }, stairVisitor.tokenId);
    await upstairsPlayer.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return (
          token?.gridX === 5 && token?.gridY === 3 && !gm.token3DAdapter.isMovementInProgress(token)
        );
      },
      stairVisitor.tokenId,
      { timeout: 60000 }
    );
    await upstairsPlayer.waitForFunction(
      (id) =>
        window.gameManager.playerInput.commands.getState().doors?.some((door) => door.id === id),
      fixture.guestDoorIds[0],
      { timeout: 60000 }
    );
    await clickGuestDoor(upstairsPlayer, fixture.guestDoorIds[0]);
    const guestDoor = upstairsPlayer.getByRole('dialog', { name: 'Traversal options' });
    await expect(guestDoor.getByRole('button', { name: 'Open door' })).toBeEnabled();
    await guestDoor.getByRole('button', { name: 'Open door' }).click();
    await expect(guestDoor.getByRole('button', { name: /^Enter/ })).toBeEnabled();
    await guestDoor.getByRole('button', { name: /^Enter/ }).click();
    await upstairsPlayer.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return token?.gridX === 5 && token?.gridY === 2;
      },
      stairVisitor.tokenId,
      { timeout: 60000 }
    );
    await upstairsPlayer.evaluate(async (tokenId) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: 5, gridY: 3 });
      await receipt?.presentation;
    }, stairVisitor.tokenId);
    await upstairsPlayer.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return token?.gridX === 5 && token?.gridY === 3;
      },
      stairVisitor.tokenId,
      { timeout: 60000 }
    );
    await upstairsPlayer.evaluate(async (tokenId) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: 2, gridY: 2 });
      await receipt?.presentation;
    }, stairVisitor.tokenId);
    await upstairsPlayer.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return (
          token?.gridX === 2 &&
          token?.gridY === 2 &&
          !gm.campaignViewBusy &&
          !gm.playerInput.commands.pending &&
          !gm.token3DAdapter.isMovementInProgress(token)
        );
      },
      stairVisitor.tokenId,
      { timeout: 60000 }
    );
    await clickLogicalStair(upstairsPlayer, fixture.stairsId, true);
    const playerStairs = upstairsPlayer.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerStairs.getByRole('button', { name: /^Use\b/ })).toBeEnabled();
    await playerStairs.getByRole('button', { name: /^Use\b/ }).click();
    await upstairsPlayer.waitForFunction(
      ({ groundId, tokenId }) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find(({ id }) => id === tokenId);
        return (
          gm?.campaignMapId === groundId &&
          token?.mapId === groundId &&
          !!token.__threeMesh &&
          !gm.campaignViewBusy &&
          !gm.playerInput?.commands?.pending &&
          !gm.token3DAdapter.isMovementInProgress(token)
        );
      },
      { groundId: fixture.groundId, tokenId: stairVisitor.tokenId },
      { timeout: 60000 }
    );
    await expectStairTreadsIgnored(upstairsPlayer, stairVisitor.tokenId);
    await clickLogicalStair(upstairsPlayer, fixture.stairsId);
    await expect(playerStairs.getByRole('button', { name: /^Use\b/ })).toBeEnabled();
    await playerStairs.getByRole('button', { name: 'Cancel' }).click();
    await playerContext.close();
    playerContext = null;
    await page.waitForFunction(
      ({ groundId, tokenId }) =>
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === groundId
        ),
      { groundId: fixture.groundId, tokenId: stairVisitor.tokenId },
      { timeout: 60000 }
    );
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    const reopened = page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Playable inn fixture' });
    await reopened.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      { upperId: fixture.groundId, tokenId: stairVisitor.tokenId },
      { timeout: 60000 }
    );
    const restored = await page.evaluate(
      ({ upperId, groundId, doorId }) => {
        const world = window.gameManager.campaignWorld;
        const doors = world.getConnections(upperId).filter(({ kind }) => kind === 'door');
        return {
          count: doors.length,
          open: doors.find(({ id }) => id === doorId)?.open,
          profile: world.save().interiorLayouts.at(-1).plan.connections[0].stairProfile,
          variants: [groundId, upperId].map((id) => world.getMap(id).terrain.constructionVariant),
          windows: [groundId, upperId].map(
            (id) =>
              world
                .getMap(id)
                .terrain.placeables.filter(
                  ({ modelKey }) => modelKey === 'hearthfold-tavern-interior-window'
                ).length
          ),
        };
      },
      { upperId: fixture.upperId, groundId: fixture.groundId, doorId: fixture.guestDoorIds[0] }
    );
    expect(restored).toEqual({
      count: 4,
      open: true,
      profile: 'hearthfold-straight',
      variants: [0, 0],
      windows: [5, 7],
    });
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('a larger chapel keeps its stained glass, seating and clear aisle for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-playable-chapel-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Playable chapel fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldPlayableChapel } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldPlayableChapel(gm);
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const door = world.getLogicalPassages(exteriorId).find(({ version }) => version === 5);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const entry = logicalPassageEndpoint(world.getMap(exteriorId), door.ends[0]);
      const library = gm.characterServices.library;
      const characterId = await library.create('Chapel visitor');
      await library.flush();
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const { buildSurfaceRange, getSurfaceRoute } =
        await import('/src/terrain/SurfaceNavigation.js');
      const gridY = entry.gridY + 1;
      const geometry = world.getMapGeometry(exteriorId);
      const support = geometry.findSupport(entry.gridX * 5 + 2.5, gridY * 5 + 2.5, {
        belowFeet: 3,
        clearanceFeet: 5,
      });
      if (!support) throw new Error('The chapel steps have no walkable support');
      const range = buildSurfaceRange({
        geometry: navigationGeometry({
          campaignWorld: world,
          campaignMapId: exteriorId,
          spatial: { tileWorldSize: gm.spatial.tileWorldSize },
          terrainEngine: { geometry },
        }),
        start: { gridX: entry.gridX, gridY: entry.gridY + 2, heightFeet: 0 },
        speedFeet: 30,
      });
      if (!getSurfaceRoute(range, entry.gridX, gridY, { heightFeet: support.heightFeet }))
        throw new Error('The chapel steps cannot be reached from outside');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, gridY, {
        appearance: 'mannequin',
        surface: {
          kind: 'floor',
          mapId: exteriorId,
          point: { y: (support.heightFeet * gm.spatial.tileWorldSize) / 5 },
        },
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      return {
        exteriorId,
        insideId: door.ends[1].mapId,
        doorId: door.id,
        characterId,
        tokenId: token.id,
      };
    });
    await clickLogicalBuildingDoor(page, fixture.doorId, true);
    const popup = page.getByRole('dialog', { name: 'Traversal options' });
    await popup.getByRole('button', { name: 'Open door' }).click();
    await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await popup.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ insideId, tokenId }) =>
        window.gameManager.campaignMapId === insideId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === insideId
        ),
      fixture,
      { timeout: 60000 }
    );

    await expectMountedInteriorWindows(page, 'hearthfold-chapel-interior-window', 2);
    const evidence = await page.evaluate(async ({ insideId, doorId }) => {
      const gm = window.gameManager;
      const world = gm.campaignWorld;
      const map = world.getMap(insideId);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { buildSurfaceRange, getSurfaceRoute } =
        await import('/src/terrain/SurfaceNavigation.js');
      const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const door = world.getLogicalPassages(insideId).find(({ id }) => id === doorId);
      const entry = logicalPassageEndpoint(map, door.ends[1]);
      const range = buildSurfaceRange({
        geometry: navigationGeometry({
          campaignWorld: world,
          campaignMapId: insideId,
          spatial: { tileWorldSize: map.grid.tileWorldSize },
          terrainEngine: { geometry: world.getMapGeometry(insideId) },
        }),
        start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
        speedFeet: 200,
        isOccupied: (x, z) => {
          const tile = map.grid.tileWorldSize;
          const body = {
            min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
            max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
          };
          return map.terrain.coverBounds.some((cover) => boundsIntersectSolid(body, cover, 0));
        },
      });
      const routes = [
        [3, 4],
        [6, 4],
        [7, 4],
      ].map(([x, z]) => !!getSurfaceRoute(range, x, z, { heightFeet: 0 }));
      const keys = map.terrain.placeables.map(({ modelKey }) => modelKey);
      const manager = gm.threeSceneManager;
      const floorMeshes = new Set();
      for (const [key, entries] of gm.placeableMeshPool._metadata)
        if (
          [...entries.values()].some(
            ({ source }) => source?.modelKey === 'hearthfold-chapel-interior-floor'
          )
        )
          floorMeshes.add(gm.placeableMeshPool._groups.get(key).instancedMesh);
      const terrain = manager.scene.getObjectByName('TerrainMesh');
      manager.scene.updateMatrixWorld(true);
      let obscuredFloorSamples = 0;
      let highestFloorOffsetFeet = 0;
      for (let x = 2.5; x < 50; x += 5)
        for (let z = 2.5; z < 40; z += 5) {
          const ray = new manager.three.Raycaster(
            new manager.three.Vector3(
              (x * map.grid.tileWorldSize) / 5,
              10,
              (z * map.grid.tileWorldSize) / 5
            ),
            new manager.three.Vector3(0, -1, 0)
          );
          const ground = ray.intersectObject(terrain, false)[0];
          const floor = [...floorMeshes].flatMap((mesh) => ray.intersectObject(mesh, false))[0];
          if (!floor || (ground && floor.distance >= ground.distance - 1e-4))
            obscuredFloorSamples++;
          if (floor && ground)
            highestFloorOffsetFeet = Math.max(
              highestFloorOffsetFeet,
              ((ground.distance - floor.distance) * 5) / map.grid.tileWorldSize
            );
        }
      return {
        routes,
        floor: keys.filter((key) => key === 'hearthfold-chapel-interior-floor').length,
        pews: keys.filter((key) => key === 'hearthfold-chapel-pew').length,
        candlesFacePews: map.terrain.placeables
          .filter(({ modelKey }) => modelKey === 'hearthfold-chapel-votive-rack')
          .every(({ angleRadians }) => Math.sin(angleRadians) < 0),
        obscuredFloorSamples,
        highestFloorOffsetFeet,
      };
    }, fixture);
    expect(evidence).toMatchObject({
      routes: [true, true, true],
      floor: 20,
      pews: 12,
      candlesFacePews: true,
      obscuredFloorSamples: 0,
    });
    expect(evidence.highestFloorOffsetFeet).toBeLessThan(0.02);
    await page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(5, 0, 4);
      manager.camera.position.set(13, 14, 17);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager._boundaryWallCutaway.update(manager.camera);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.waitForFunction(
      () => {
        const gm = window.gameManager;
        const cutaway = gm.threeSceneManager._boundaryWallCutaway;
        const windows = cutaway.wallModels.flatMap((model) =>
          (model.instances || [])
            .filter(({ entry }) => entry?.source?.modelKey === 'hearthfold-chapel-interior-window')
            .map((entry) => ({ model, entry }))
        );
        return (
          windows.length === 2 &&
          windows.some(({ entry }) => entry.cells.every((cell) => !!cutaway.hidden[cell])) &&
          windows.every(({ model, entry }) => {
            const matrix = new gm.threeSceneManager.three.Matrix4();
            model.object.getMatrixAt(entry.index, matrix);
            const invisible = Math.abs(matrix.determinant()) < 1e-8;
            return invisible === entry.cells.every((cell) => !!cutaway.hidden[cell]);
          })
        );
      },
      null,
      { timeout: 5000 }
    );
    await page.screenshot({ path: testInfo.outputPath('chapel-nave-oblique.png') });
    const invitation = await page.evaluate(async (characterId) => {
      const gm = window.gameManager;
      const store = gm.characterServices.library.store;
      await gm.sceneAutosave.flush();
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Chapel player' },
      ]);
      await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite.invite;
    }, fixture.characterId);
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    await player.waitForFunction(
      (insideId) => window.gameManager?.campaignMapId === insideId,
      fixture.insideId,
      { timeout: 60000 }
    );
    await expect(player.getByText('Opening your authorized map. Please wait...')).toBeHidden({
      timeout: 60000,
    });
    await expectMountedInteriorWindows(player, 'hearthfold-chapel-interior-window', 2);
    await player.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return (
          token?.__threeMesh &&
          gm.playerInput &&
          gm.playerInput.movementAllowance(token) !== null &&
          !gm.campaignViewBusy &&
          !gm.playerInput.commands.pending
        );
      },
      fixture.tokenId,
      { timeout: 60000 }
    );
    await player.evaluate(async (tokenId) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: 6, gridY: 4 });
      await receipt?.presentation;
    }, fixture.tokenId);
    await player.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return token?.gridX === 6 && token?.gridY === 4;
      },
      fixture.tokenId,
      { timeout: 60000 }
    );
    await player.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(5, 0, 4);
      manager.camera.position.set(5, 19, 4.1);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager._boundaryWallCutaway.update(manager.camera);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await player.screenshot({ path: testInfo.outputPath('chapel-nave-player.png') });
    await playerContext.close();
    playerContext = null;
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    const reopened = page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Playable chapel fixture' });
    await reopened.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForFunction(
      ({ insideId, tokenId }) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === insideId
        ),
      fixture,
      { timeout: 60000 }
    );
    await expectMountedInteriorWindows(page, 'hearthfold-chapel-interior-window', 2);
    const restored = await page.evaluate(({ insideId }) => {
      const placements = window.gameManager.campaignWorld.getMap(insideId).terrain.placeables;
      return {
        pews: placements.filter(({ modelKey }) => modelKey === 'hearthfold-chapel-pew').length,
        candles: placements
          .filter(({ modelKey }) => modelKey === 'hearthfold-chapel-votive-rack')
          .map(({ angleRadians }) => angleRadians),
      };
    }, fixture);
    expect(restored).toEqual({ pews: 12, candles: [-Math.PI / 2, -Math.PI / 2] });
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('a larger village shop has visible windows and a usable counter for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-playable-shop-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Playable shop fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldPlayableShop } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldPlayableShop(gm);
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const door = world.getLogicalPassages(exteriorId).find(({ version }) => version === 5);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const entry = logicalPassageEndpoint(world.getMap(exteriorId), door.ends[0]);
      const library = gm.characterServices.library;
      const characterId = await library.create('Shop visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, entry.gridY + 1, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      return {
        exteriorId,
        insideId: door.ends[1].mapId,
        doorId: door.id,
        characterId,
        tokenId: token.id,
      };
    });
    await clickLogicalBuildingDoor(page, fixture.doorId, true);
    const popup = page.getByRole('dialog', { name: 'Traversal options' });
    await popup.getByRole('button', { name: 'Open door' }).click();
    await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await popup.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ insideId, tokenId }) =>
        window.gameManager.campaignMapId === insideId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === insideId
        ),
      fixture,
      { timeout: 60000 }
    );
    await expectMountedInteriorWindows(page, 'hearthfold-tavern-interior-window', 5);
    const evidence = await page.evaluate(async ({ insideId, doorId }) => {
      const gm = window.gameManager;
      const world = gm.campaignWorld;
      const map = world.getMap(insideId);
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { buildSurfaceRange, getSurfaceRoute } =
        await import('/src/terrain/SurfaceNavigation.js');
      const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const door = world.getLogicalPassages(insideId).find(({ id }) => id === doorId);
      const entry = logicalPassageEndpoint(map, door.ends[1]);
      const range = buildSurfaceRange({
        geometry: navigationGeometry({
          campaignWorld: world,
          campaignMapId: insideId,
          spatial: { tileWorldSize: map.grid.tileWorldSize },
          terrainEngine: { geometry: world.getMapGeometry(insideId) },
        }),
        start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
        speedFeet: 100,
        isOccupied: (x, z) => {
          const tile = map.grid.tileWorldSize;
          const body = {
            min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
            max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
          };
          return map.terrain.coverBounds.some((cover) => boundsIntersectSolid(body, cover, 0));
        },
      });
      return {
        routes: [
          [3, 2],
          [4, 2],
          [5, 3],
        ].map(([x, z]) => !!getSurfaceRoute(range, x, z, { heightFeet: 0 })),
        shelf: map.terrain.placeables.find(
          ({ modelKey }) => modelKey === 'hearthfold-village-shop-shelves'
        ).angleRadians,
      };
    }, fixture);
    expect(evidence.routes).toEqual([true, true, true]);
    expect(evidence.shelf).toBeCloseTo(-Math.PI / 2);
    await page.evaluate(() => {
      const manager = window.gameManager.threeSceneManager;
      const target = new manager.three.Vector3(3.5, 0, 2.5);
      manager.camera.position.set(10, 11, 12);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('shop-interior-oblique.png') });
    const invitation = await page.evaluate(async (characterId) => {
      const gm = window.gameManager;
      const store = gm.characterServices.library.store;
      await gm.sceneAutosave.flush();
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Shop player' },
      ]);
      await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite.invite;
    }, fixture.characterId);
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    await player.waitForFunction(
      (insideId) => window.gameManager?.campaignMapId === insideId,
      fixture.insideId,
      { timeout: 60000 }
    );
    await expect(player.getByText('Opening your authorized map. Please wait...')).toBeHidden({
      timeout: 60000,
    });
    await expectMountedInteriorWindows(player, 'hearthfold-tavern-interior-window', 5);
    await player.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return token?.__threeMesh && gm.playerInput && !gm.campaignViewBusy;
      },
      fixture.tokenId,
      { timeout: 60000 }
    );
    await player.evaluate(async (tokenId) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: 4, gridY: 2 });
      await receipt?.presentation;
    }, fixture.tokenId);
    await player.waitForFunction(
      (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return token?.gridX === 4 && token?.gridY === 2;
      },
      fixture.tokenId,
      { timeout: 60000 }
    );
    await player.screenshot({ path: testInfo.outputPath('shop-interior-player.png') });
    await playerContext.close();
    playerContext = null;
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    const reopened = page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Playable shop fixture' });
    await reopened.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForFunction(
      ({ insideId, tokenId }) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === insideId
        ),
      fixture,
      { timeout: 60000 }
    );
    await expectMountedInteriorWindows(page, 'hearthfold-tavern-interior-window', 5);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('expanded compact interiors support real-model traversal and player movement', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(480000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-compact-interiors-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Compact interiors fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const buildings = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldCompactInteriorShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldCompactInteriorShowcase(gm);
      return ['log-home', 'cooper', 'herbalist'].map((kind) => {
        const door = gm.campaignWorld
          .save()
          .logicalPassages.find(({ id }) => id === `playable-${kind}-door`);
        return {
          kind,
          doorId: door.id,
          exteriorId: door.ends[0].mapId,
          insideId: door.ends[1].mapId,
        };
      });
    });
    const visitors = [];
    for (const [index, building] of buildings.entries()) {
      const visitor = await page.evaluate(
        async ({ building, index }) => {
          const gm = window.gameManager;
          const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
          if (gm.campaignMapId !== building.exteriorId)
            await changeCampaignView(gm, { mapId: building.exteriorId });
          const world = gm.campaignWorld;
          const door = world
            .getLogicalPassages(building.exteriorId)
            .find(({ id }) => id === building.doorId);
          const { logicalPassageEndpoint } =
            await import('/src/campaigns/CampaignLogicalPassageTravel.js');
          const entry = logicalPassageEndpoint(world.getMap(building.exteriorId), door.ends[0]);
          const library = gm.characterServices.library;
          const characterId = await library.create(`Interior visitor ${index + 1}`);
          await library.flush();
          const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
          const { token } = await placeSavedCharacter(
            gm,
            characterId,
            entry.gridX,
            entry.gridY + 1,
            {
              appearance: 'mannequin',
            }
          );
          await token.__threeMeshPromise;
          await gm.token3DAdapter.setSelectedToken(token);
          await gm.sceneAutosave.flush();
          return { ...building, characterId, tokenId: token.id };
        },
        { building, index }
      );
      visitors.push(visitor);
      await clickLogicalBuildingDoor(page, visitor.doorId, true);
      const popup = page.getByRole('dialog', { name: 'Traversal options' });
      await popup.getByRole('button', { name: 'Open door' }).click();
      await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Go through/ }).click();
      await page.waitForFunction(
        ({ insideId, tokenId }) =>
          window.gameManager.campaignMapId === insideId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === insideId
          ),
        visitor,
        { timeout: 60000 }
      );
      await expectMountedInteriorWindows(
        page,
        'hearthfold-tavern-interior-window',
        building.kind === 'cooper' ? 4 : 5
      );
      const movement = await page.evaluate(async ({ insideId, doorId, kind }) => {
        const gm = window.gameManager;
        const world = gm.campaignWorld;
        const map = world.getMap(insideId);
        const { logicalPassageEndpoint } =
          await import('/src/campaigns/CampaignLogicalPassageTravel.js');
        const { buildSurfaceRange, getSurfaceRoute } =
          await import('/src/terrain/SurfaceNavigation.js');
        const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
        const { navigationGeometry } =
          await import('/src/entities/creatures/movement/surfaceGeometry.js');
        const door = world.getLogicalPassages(insideId).find(({ id }) => id === doorId);
        const entry = logicalPassageEndpoint(map, door.ends[1]);
        const range = buildSurfaceRange({
          geometry: navigationGeometry({
            campaignWorld: world,
            campaignMapId: insideId,
            spatial: { tileWorldSize: map.grid.tileWorldSize },
            terrainEngine: { geometry: world.getMapGeometry(insideId) },
          }),
          start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
          speedFeet: 100,
          isOccupied: (x, z) => {
            const tile = map.grid.tileWorldSize;
            const body = {
              min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
              max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
            };
            return map.terrain.coverBounds.some((cover) => boundsIntersectSolid(body, cover, 0));
          },
        });
        const reachable = [];
        for (let z = 0; z < map.grid.rows; z++)
          for (let x = 0; x < map.grid.cols; x++)
            if (getSurfaceRoute(range, x, z, { heightFeet: 0 })) reachable.push({ x, z });
        const furnishings = {
          'log-home': [
            'hearthfold-townhouse-double-bed',
            'hearthfold-log-home-stove',
            'hearthfold-log-home-round-table',
            'hearthfold-village-shop-shelves',
          ],
          cooper: [
            'hearthfold-cooper-bench',
            'hearthfold-cooper-shaving-horse',
            'hearthfold-cooper-barrels',
          ],
          herbalist: [
            'hearthfold-herbalist-distiller',
            'hearthfold-village-shop-shelves',
            'hearthfold-log-home-round-table',
          ],
        }[kind];
        return {
          reachable: reachable.length,
          center: !!getSurfaceRoute(range, 3, 2, { heightFeet: 0 }),
          inaccessible: furnishings.filter((modelKey) => {
            const item = map.terrain.placeables.find(
              (placement) => placement.modelKey === modelKey
            );
            return (
              !item ||
              !reachable.some(
                ({ x, z }) => Math.max(Math.abs(x - item.gridX), Math.abs(z - item.gridY)) <= 1
              )
            );
          }),
        };
      }, visitor);
      expect(movement.reachable).toBeGreaterThanOrEqual(10);
      expect(movement.center).toBe(true);
      expect(movement.inaccessible).toEqual([]);
      await page.evaluate(() => {
        const manager = window.gameManager.threeSceneManager;
        const map = window.gameManager.campaignWorld.getMap(window.gameManager.campaignMapId);
        const target = new manager.three.Vector3(map.grid.cols / 2, 0, map.grid.rows / 2);
        manager.camera.position.set(target.x + 7, 11, target.z + 9);
        manager.camera.lookAt(target);
        manager.camera.updateMatrixWorld(true);
        manager._boundaryWallCutaway?.update(manager.camera);
        manager.renderer.render(manager.scene, manager.camera);
      });
      await page.waitForFunction(
        ({ kind }) => {
          const gm = window.gameManager;
          const cutaway = gm.threeSceneManager._boundaryWallCutaway;
          const mounted = cutaway.wallModels.flatMap((model) =>
            (model.instances || [])
              .filter(({ entry }) =>
                [
                  'hearthfold-tavern-interior-window',
                  'hearthfold-carpenter-tool-rack',
                  'hearthfold-herbalist-drying-rack',
                ].includes(entry?.source?.modelKey)
              )
              .map((entry) => ({ model, entry }))
          );
          return (
            mounted.length === (kind === 'herbalist' ? 6 : 5) &&
            mounted.some(({ entry }) => entry.cells.every((cell) => !!cutaway.hidden[cell])) &&
            mounted.every(({ model, entry }) => {
              const matrix = new gm.threeSceneManager.three.Matrix4();
              model.object.getMatrixAt(entry.index, matrix);
              const invisible = Math.abs(matrix.determinant()) < 1e-8;
              return invisible === entry.cells.every((cell) => !!cutaway.hidden[cell]);
            })
          );
        },
        visitor,
        { timeout: 5000 }
      );
      await expectVisibleInteriorWindowsHaveWalls(page, 'hearthfold-tavern-interior-window');
      await page.screenshot({ path: testInfo.outputPath(`${building.kind}-interior.png`) });
      await page.evaluate(() => {
        const manager = window.gameManager.threeSceneManager;
        const map = window.gameManager.campaignWorld.getMap(window.gameManager.campaignMapId);
        const target = new manager.three.Vector3(map.grid.cols / 2, 0, map.grid.rows / 2);
        manager.camera.position.set(target.x - 7, 11, target.z - 9);
        manager.camera.lookAt(target);
        manager.camera.updateMatrixWorld(true);
        manager._boundaryWallCutaway?.update(manager.camera);
        manager.renderer.render(manager.scene, manager.camera);
      });
      await page.screenshot({ path: testInfo.outputPath(`${building.kind}-opposite.png`) });
      const invitation = await page.evaluate(async (characterId) => {
        const gm = window.gameManager;
        const store = gm.characterServices.library.store;
        await gm.sceneAutosave.flush();
        const invite = await store.sessionCall('createInvite', [
          gm.campaign.id,
          { name: 'Compact interior player' },
        ]);
        await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
        return invite.invite;
      }, visitor.characterId);
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
      await player.waitForFunction(
        (insideId) => window.gameManager?.campaignMapId === insideId,
        visitor.insideId,
        { timeout: 60000 }
      );
      await expectMountedInteriorWindows(
        player,
        'hearthfold-tavern-interior-window',
        building.kind === 'cooper' ? 4 : 5
      );
      if (building.kind !== 'log-home')
        await player.waitForFunction(
          (modelKey) =>
            window.gameManager.threeSceneManager._boundaryWallCutaway?.wallModels
              .flatMap(({ instances }) => instances || [])
              .some(({ entry }) => entry?.source?.modelKey === modelKey),
          building.kind === 'cooper'
            ? 'hearthfold-carpenter-tool-rack'
            : 'hearthfold-herbalist-drying-rack',
          { timeout: 60000 }
        );
      await player.waitForFunction(
        (tokenId) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return token?.__threeMesh && gm.playerInput && !gm.campaignViewBusy;
        },
        visitor.tokenId,
        { timeout: 60000 }
      );
      await player.evaluate(async (tokenId) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        const receipt = await gm.playerInput.requestMove(token, { gridX: 3, gridY: 2 });
        await receipt?.presentation;
      }, visitor.tokenId);
      await player.waitForFunction(
        (tokenId) => {
          const token = window.gameManager.placedTokens.find(({ id }) => id === tokenId);
          return token?.gridX === 3 && token?.gridY === 2;
        },
        visitor.tokenId,
        { timeout: 60000 }
      );
      await playerContext.close();
      playerContext = null;
    }
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Compact interiors fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (visitors) =>
        window.gameManager?.sceneAutosave?.ready &&
        visitors.every(({ insideId, tokenId }) =>
          window.gameManager.campaignWorld
            .save()
            .creatures.some(({ id, mapId }) => id === tokenId && mapId === insideId)
        ),
      visitors,
      { timeout: 60000 }
    );
    await expectMountedInteriorWindows(page, 'hearthfold-tavern-interior-window', 5);
    await page.waitForFunction(
      () =>
        window.gameManager.threeSceneManager._boundaryWallCutaway?.wallModels
          .flatMap(({ instances }) => instances || [])
          .some(({ entry }) => entry?.source?.modelKey === 'hearthfold-herbalist-drying-rack'),
      null,
      { timeout: 60000 }
    );
    const errorCount = await page.evaluate(async () => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      return errorHandler.errorLog.length;
    });
    await page.locator('.campaign-map-controls summary').click();
    for (const [label, kind] of [
      ['Cooper workshop', 'cooper'],
      ['Herbalist', 'herbalist'],
      ['Log home', 'log-home'],
    ]) {
      await page.getByLabel('Viewed location').selectOption({ label });
      const insideId = visitors.find((visitor) => visitor.kind === kind).insideId;
      await page.waitForFunction(
        (id) =>
          window.gameManager.campaignMapId === id &&
          !window.gameManager.campaignViewBusy &&
          !window.gameManager.campaignMapTransition,
        insideId,
        { timeout: 60000 }
      );
      await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    }
    const errors = await page.evaluate(async (start) => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      return errorHandler.errorLog.slice(start).map(({ message, context, stack }) => ({
        message,
        context,
        stack,
      }));
    }, errorCount);
    expect(errors).toEqual([]);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('source-backed village architecture preserves the approved forms and real navigation', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-source-architecture-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    const campaignName = 'Hearthfold Source Architecture Navigation Review';
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldVillageSupportReview } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldVillageSupportReview(gm);
      await gm.placeableMeshPool.whenSettled();
      await gm.token3DAdapter.syncMapProjections();
      const saved = gm.campaignWorld.save();
      const owner = saved.maps.find(({ id }) => id === gm.campaignMapId);
      return {
        ownerId: owner.id,
        buildings: owner.terrain.geometry.structures.map(({ id, name }) => ({ id, name })),
        rooms: saved.interiorLayouts.map(({ areas }) => areas[0]),
        decks: saved.maps.filter((map) => map.building).map(({ id, name }) => ({ id, name })),
        maps: saved.maps.length,
        windows: saved.logicalPassages.filter(({ version }) => version === 6).length,
      };
    });
    expect(fixture.buildings).toHaveLength(7);
    expect(fixture.maps).toBe(6);
    expect(fixture.windows).toBe(7);
    await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath('source-architecture-overview.png') });
    const renderAudit = [];
    for (const building of fixture.buildings) {
      const render = await page.evaluate(async ({ id }) => {
        const gm = window.gameManager;
        const manager = gm.threeSceneManager;
        manager.scene.updateMatrixWorld(true);
        const box = new manager.three.Box3();
        manager.scene.traverse((node) => {
          if (node.name.startsWith(`ConstructionAsset:${id}:`)) box.expandByObject(node, true);
        });
        if (box.isEmpty()) throw new Error(`Missing native source geometry: ${id}`);
        const size = box.getSize(new manager.three.Vector3());
        const target = box.getCenter(new manager.three.Vector3());
        const span = Math.max(size.x, size.y, size.z) * 1.6;
        const distance = span / (2 * Math.tan((manager.camera.fov * Math.PI) / 360));
        manager.camera.position
          .copy(target)
          .add(new manager.three.Vector3(1.2, 0.9, 1.5).normalize().multiplyScalar(distance));
        manager.camera.lookAt(target);
        manager.camera.zoom = 1;
        manager.camera.updateProjectionMatrix();
        manager.camera.updateMatrixWorld(true);
        manager.renderer.render(manager.scene, manager.camera);
        const ray = new manager.three.Raycaster(
          new manager.three.Vector3(target.x, box.max.y + 2, target.z),
          new manager.three.Vector3(0, -1, 0)
        );
        const hits = [];
        manager.scene.traverse((node) => {
          if (!node.isMesh || !node.visible) return;
          for (let parent = node.parent; parent; parent = parent.parent)
            if (!parent.visible) return;
          manager.three.Mesh.prototype.raycast.call(node, ray, hits);
        });
        const wallJoins = [];
        if (id === 'hearthfold-source-shrine') {
          const { buildingLocalToFeet } = await import('/src/terrain/BuildingModel.js');
          const { getHearthfoldVillageSupport } =
            await import('/src/config/assets/HearthfoldVillageAssets.js');
          const map = gm.campaignWorld.getMap(gm.campaignMapId);
          const spec = map.terrain.geometry.structures.find((entry) => entry.id === id);
          const profile = getHearthfoldVillageSupport(spec);
          const point = (x, y, z) => {
            const position = buildingLocalToFeet(spec, {
              x: ((x - profile.origin.x) * 10) / 3,
              y: ((y - profile.floorMetres) * 10) / 3,
              z: ((z - profile.origin.z) * 10) / 3,
            });
            return new manager.three.Vector3(position.x, position.y, position.z).multiplyScalar(
              map.grid.tileWorldSize / 5
            );
          };
          const walls = [];
          manager.scene.traverse((node) => {
            if (node.isMesh && node.name.startsWith(`ConstructionAsset:${id}:`)) walls.push(node);
          });
          const joinPoints = [
            { y: 5.5, z: -3.5 },
            { y: 5.5, z: 3.5 },
            { y: 7.5, z: -2 },
            { y: 7.5, z: 2 },
            { y: 9, z: -0.8 },
            { y: 9, z: 0.8 },
            { y: 10, z: 0 },
          ];
          for (const sign of [-1, 1])
            for (const y of [0.8, 1.6, 2.6, 4, 4.5])
              for (const z of [2.95, 3.02, 3.08, 3.15, 3.35]) joinPoints.push({ y, z: sign * z });
          for (const { y, z } of joinPoints) {
            const start = point(8, y, z);
            const end = point(1.4, y, z);
            const joinRay = new manager.three.Raycaster(
              start,
              end.clone().sub(start).normalize(),
              0,
              start.distanceTo(end)
            );
            const intersections = [];
            for (const wall of walls)
              manager.three.Mesh.prototype.raycast.call(wall, joinRay, intersections);
            wallJoins.push({ z, y, covered: intersections.length > 0 });
          }
        }
        return {
          id,
          wallJoins,
          hits: hits
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 12)
            .map((hit) => ({
              name: hit.object.name,
              parent: hit.object.parent?.name,
              grandparent: hit.object.parent?.parent?.name,
              y: hit.point.y,
            })),
          replacements:
            gm.terrainRebuilder._constructionAssetRequest?.assets?.userData.replacements,
        };
      }, building);
      renderAudit.push(render);
      if (['hearthfold-source-watch', 'hearthfold-source-lookout'].includes(building.id))
        expect(render.hits[0].name).toContain(`ConstructionAsset:${building.id}:`);
      if (building.id === 'hearthfold-source-shrine')
        expect(render.wallJoins.filter(({ covered }) => !covered)).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`${building.id}-exterior.png`) });
    }
    await fs.writeFile(
      testInfo.outputPath('source-render-audit.json'),
      JSON.stringify(renderAudit, null, 2)
    );
    const audits = [];
    for (const target of [...fixture.rooms.map(({ mapId }) => ({ id: mapId })), ...fixture.decks]) {
      await page.evaluate(async ({ id }) => {
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(window.gameManager, { mapId: id });
        await window.gameManager.placeableMeshPool.whenSettled();
        await window.gameManager.token3DAdapter.syncMapProjections();
      }, target);
      const audit = await page.evaluate(async () => {
        const gm = window.gameManager;
        const world = gm.campaignWorld;
        const map = world.getMap(gm.campaignMapId);
        const unit = map.grid.tileWorldSize / 5;
        const { logicalPassageEndpoint } =
          await import('/src/campaigns/CampaignLogicalPassageTravel.js');
        const { navigationGeometry } =
          await import('/src/entities/creatures/movement/surfaceGeometry.js');
        const { buildSurfaceRange, getSurfaceRoute } =
          await import('/src/terrain/SurfaceNavigation.js');
        const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
        const { ConnectionUnavailableError } =
          await import('/src/campaigns/CampaignConnectionGeometry.js');
        const door = world.getLogicalPassages(map.id).find(({ version }) => version === 5);
        const ladder = world.getConnections(map.id).find(({ kind }) => kind === 'ladder');
        const entrance = door || ladder;
        if (!entrance) throw new Error(`Missing usable entrance: ${map.name}`);
        const end = entrance.ends.find(({ mapId }) => mapId === map.id);
        const position = door
          ? logicalPassageEndpoint(map, end).world
          : Object.fromEntries(
              Object.entries(end.positionFeet).map(([axis, value]) => [axis, value * unit])
            );
        const options = { creatureSize: 'medium' };
        const exit = door
          ? world.planLogicalPassage(door.id, map.id, position, options)
          : world.planConnection(ladder.id, map.id, position, options);
        const returned = door
          ? world.planLogicalPassage(door.id, exit.targetMapId, exit.targetWorld, options)
          : world.planConnection(ladder.id, exit.targetMapId, exit.targetWorld, options);
        if (returned.targetMapId !== map.id)
          throw new Error(`Entrance is not bidirectional: ${map.name}`);
        const start = {
          gridX: Math.floor(position.x / map.grid.tileWorldSize),
          gridY: Math.floor(position.z / map.grid.tileWorldSize),
          heightFeet: 0,
        };
        const covers = map.terrain.coverBounds || [];
        const occupied = (x, z) =>
          covers.some((cover) =>
            boundsIntersectSolid(
              {
                min: {
                  x: (x + 0.02) * map.grid.tileWorldSize,
                  y: 0.01 * unit,
                  z: (z + 0.02) * map.grid.tileWorldSize,
                },
                max: {
                  x: (x + 0.98) * map.grid.tileWorldSize,
                  y: 5 * unit,
                  z: (z + 0.98) * map.grid.tileWorldSize,
                },
              },
              cover,
              0
            )
          );
        const range = buildSurfaceRange({
          geometry: navigationGeometry(gm),
          start,
          speedFeet: 250,
          isOccupied: occupied,
        });
        const reachable = [];
        for (let z = 0; z < map.grid.rows; z++)
          for (let x = 0; x < map.grid.cols; x++)
            if (getSurfaceRoute(range, x, z, { heightFeet: 0 })) reachable.push({ x, z });
        const windows = world.getLogicalPassages(map.id).filter(({ version }) => version === 6);
        const floorLayers = [];
        const floorCourses = new Map();
        if (map.name === 'Storehouse Interior') {
          const { getHearthfoldAsset } = await import('/src/config/assets/HearthfoldAssets.js');
          const three = gm.threeSceneManager.three;
          gm.threeSceneManager.scene.updateMatrixWorld(true);
          const groups = [...gm.placeableMeshPool._groups].filter(([key]) =>
            key.startsWith('hearthfold-cargo-plank-')
          );
          for (const [key, { instancedMesh: mesh }] of groups) {
            mesh.geometry.computeBoundingBox();
            const bounds = mesh.geometry.boundingBox;
            for (const index of gm.placeableMeshPool._metadata.get(key).keys()) {
              const transform = new three.Matrix4();
              mesh.getMatrixAt(index, transform);
              transform.premultiply(mesh.matrixWorld);
              const point = new three.Vector3(
                bounds.min.x + (bounds.max.x - bounds.min.x) * 0.47,
                0,
                (bounds.min.z + bounds.max.z) / 2
              ).applyMatrix4(transform);
              if (point.z < 20 * unit) {
                const course = Math.round(point.z / ((5 / 6) * unit) - 0.5);
                const variants = floorCourses.get(course) || new Set();
                variants.add(getHearthfoldAsset(key).meshOffsetZ);
                floorCourses.set(course, variants);
              }
              const ray = new three.Raycaster(
                point.clone().add(new three.Vector3(0, 0.5, 0)),
                new three.Vector3(0, -1, 0),
                0,
                1
              );
              const hits = [];
              for (const [, group] of groups)
                three.InstancedMesh.prototype.raycast.call(group.instancedMesh, ray, hits);
              floorLayers.push({ key, index, count: hits.length });
            }
          }
        }
        const windowTrips = windows.map((passage) => {
          const entry = logicalPassageEndpoint(
            map,
            passage.ends.find(({ mapId }) => mapId === map.id)
          );
          const failures = [];
          for (const cell of reachable) {
            if (Math.max(Math.abs(cell.x - entry.gridX), Math.abs(cell.z - entry.gridY)) > 1)
              continue;
            try {
              const settings = { creatureSize: passage.window.maxCreatureSize || 'medium' };
              const out = world.planLogicalPassage(
                passage.id,
                map.id,
                {
                  x: (cell.x + 0.5) * map.grid.tileWorldSize,
                  y: 0,
                  z: (cell.z + 0.5) * map.grid.tileWorldSize,
                },
                settings
              );
              const back = world.planLogicalPassage(passage.id, out.targetMapId, out.targetWorld, {
                ...settings,
                ...(out.targetPose.kind === 'ledge' ? { openingHold: passage.id } : {}),
              });
              if (back.targetMapId !== map.id)
                throw new Error('Window round trip changed its target');
              return { id: passage.id, pose: out.targetPose.kind };
            } catch (error) {
              if (!(error instanceof ConnectionUnavailableError)) throw error;
              failures.push(error.message);
            }
          }
          return { id: passage.id, failure: [...new Set(failures)] };
        });
        return {
          mapId: map.id,
          name: map.name,
          floorLayers,
          floorCourseVariants: [...floorCourses.values()].map((variants) => variants.size),
          reachable,
          windowTrips,
          entranceClear: !occupied(start.gridX, start.gridY),
          furniture: map.terrain.placeables.filter(({ type }) => type === 'structure').length,
          noGhostDeck:
            !map.building ||
            world
              .getMapGeometry(map.id)
              .findSupport(0.1, 0.1, { belowFeet: 0.01, clearanceFeet: 5 }) === null,
        };
      });
      audits.push(audit);
      await page.screenshot({
        path: testInfo.outputPath(`${audit.name.replaceAll(' ', '-')}.png`),
      });
      if (audit.windowTrips.length) {
        await expectMountedInteriorWindows(page, 'hearthfold-chapel-interior-window', 7);
        await expectVisibleInteriorWindowsHaveWalls(page, 'hearthfold-chapel-interior-window');
      }
    }
    await fs.writeFile(
      testInfo.outputPath('source-architecture-navigation.json'),
      JSON.stringify(audits, null, 2)
    );
    for (const audit of audits) {
      expect(audit.entranceClear, audit.name).toBe(true);
      expect(audit.reachable.length, audit.name).toBeGreaterThanOrEqual(2);
      expect(
        audit.windowTrips.filter(({ failure }) => failure),
        audit.name
      ).toEqual([]);
      expect(audit.noGhostDeck, audit.name).toBe(true);
      if (audit.name === 'Storehouse Interior') {
        expect(audit.floorLayers.length).toBeGreaterThan(100);
        expect(audit.floorLayers.filter(({ count }) => count !== 1)).toEqual([]);
        expect(audit.floorCourseVariants).toHaveLength(24);
        expect(audit.floorCourseVariants.every((count) => count >= 2)).toBe(true);
        for (const x of [0, 11]) expect(audit.reachable).toContainEqual({ x, z: 2 });
      }
    }
    await expectNoSceneErrors(page);
    await page.evaluate(async (id) => {
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(window.gameManager, { mapId: id });
      await window.gameManager.sceneAutosave.flush();
    }, fixture.ownerId);
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: campaignName })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (id) => window.gameManager?.sceneAutosave?.ready && window.gameManager.campaignMapId === id,
      fixture.ownerId,
      { timeout: 60000 }
    );
    expect(await page.evaluate(() => window.gameManager.campaignWorld.save().maps.length)).toBe(6);
    const CampaignStore = require(path.join(root, 'src', 'campaigns', 'CampaignStore.js')).default;
    const { SqliteCampaignStorage } = require(path.join(root, 'tools', 'campaign-storage.js'));
    const store = new CampaignStore({
      packs: [],
      storage: new SqliteCampaignStorage(path.join(directory, 'campaigns.sqlite')),
    });
    try {
      const campaign = (await store.list()).find(({ name }) => name === campaignName);
      await fs.writeFile(
        testInfo.outputPath('hearthfold-source-architecture-review.json'),
        await store.exportBackup(campaign.id)
      );
    } finally {
      store.close();
    }
    const visits = [
      ...audits,
      {
        name: 'Rotunda steps',
        mapId: fixture.ownerId,
        route: [
          { x: 34, z: 11 },
          { x: 34, z: 9 },
        ],
      },
      {
        name: 'Checkpoint lane',
        mapId: fixture.ownerId,
        route: [
          { x: 22, z: 35 },
          { x: 22, z: 38 },
        ],
      },
      {
        name: 'Wayside approach',
        mapId: fixture.ownerId,
        route: [
          { x: 6, z: 25 },
          { x: 9, z: 25 },
        ],
      },
    ];
    const invitation = await page.evaluate(async () => {
      const gm = window.gameManager;
      return gm.characterServices.library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Source architecture navigation player' },
      ]);
    });
    const visitors = [];
    for (const visit of visits) {
      const visitor = await page.evaluate(
        async ({ audit, invitationId }) => {
          const gm = window.gameManager;
          const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
          await changeCampaignView(gm, { mapId: audit.mapId });
          const start =
            audit.route?.[0] ??
            audit.reachable.find((first) =>
              audit.reachable.some((next) => next.x === first.x + 1 && next.z === first.z)
            );
          if (!start) throw new Error(`Missing actual player route: ${audit.name}`);
          const destination = audit.route?.at(-1) ?? { x: start.x + 1, z: start.z };
          const library = gm.characterServices.library;
          const characterId = await library.create(`${audit.name} navigation visitor`);
          await library.flush();
          const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
          const { token } = await placeSavedCharacter(gm, characterId, start.x, start.z, {
            appearance: 'mannequin',
          });
          await token.__threeMeshPromise;
          await gm.sceneAutosave.flush();
          await library.store.sessionCall('assignCharacter', [
            gm.campaign.id,
            invitationId,
            characterId,
            true,
          ]);
          return {
            tokenId: token.id,
            mapId: audit.mapId,
            gridX: destination.x,
            gridY: destination.z,
          };
        },
        { audit: visit, invitationId: invitation.id }
      );
      visitors.push({ ...visitor, name: visit.name });
    }
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(invitation.invite)}`
    );
    await player.getByRole('tab', { name: /Settings/ }).click();
    for (const visitor of visitors) {
      await player.getByLabel('Active character', { exact: true }).selectOption(visitor.tokenId);
      await player.waitForFunction(
        ({ tokenId, mapId }) => {
          const gm = window.gameManager;
          return (
            gm?.campaignMapId === mapId &&
            gm.playerInput &&
            gm.placedTokens.some((token) => token.id === tokenId && token.__threeMesh)
          );
        },
        visitor,
        { timeout: 60000 }
      );
      if (visitor.name === 'Rotunda steps') {
        const presentation = await player.evaluate(async () => {
          const gm = window.gameManager;
          await gm.placeableMeshPool.whenSettled();
          await gm.token3DAdapter.syncMapProjections();
          const manager = gm.threeSceneManager;
          manager.scene.updateMatrixWorld(true);
          const unit = gm.spatial.tileWorldSize / 5;
          const ray = new manager.three.Raycaster(
            new manager.three.Vector3(172.5 * unit, 50 * unit, 47.5 * unit),
            new manager.three.Vector3(0, -1, 0)
          );
          const terrain = manager.scene.getObjectByName('TerrainMesh');
          return {
            volumeIds: gm.campaignWorld.getMap(gm.campaignMapId).terrain.nativeBuildingVolumeIds,
            visibleProxy: ray.intersectObject(terrain, false).filter(({ point }) => point.y > 0.01)
              .length,
            pickablePlatform: ray
              .intersectObject(terrain, true)
              .some(({ point }) => Math.abs(point.y / unit - 2.2) < 0.01),
          };
        });
        expect(presentation.volumeIds.length).toBeGreaterThan(0);
        expect(presentation.visibleProxy).toBe(0);
        expect(presentation.pickablePlatform).toBe(true);
      }
      await player.evaluate(async ({ tokenId, gridX, gridY }) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        const receipt = await gm.playerInput.requestMove(token, { gridX, gridY });
        await receipt?.presentation;
      }, visitor);
      await player.waitForFunction(
        ({ tokenId, gridX, gridY }) =>
          window.gameManager.placedTokens.some(
            (token) => token.id === tokenId && token.gridX === gridX && token.gridY === gridY
          ),
        visitor,
        { timeout: 60000 }
      );
      await expectNoSceneErrors(player);
    }
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Hearthfold farm buildings have real-model access, stocked rooms and a durable creature-free review', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-farm-buildings-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker
      .getByLabel('Campaign name', { exact: true })
      .fill('Hearthfold Farm Buildings Review');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldFarmBuildingsShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldFarmBuildingsShowcase(gm, { accessibleWindows: true });
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const buildings = world.getMap(exteriorId).terrain.geometry.structures.map((building) => {
        const logical = world
          .getLogicalPassages(exteriorId)
          .find((p) => p.version === 5 && p.building.structureId === building.id);
        const physical = world
          .getConnections(exteriorId)
          .find((p) => p.building?.structureId === building.id && p.building.kind === 'entry');
        const entrance = logical || physical;
        if (!entrance) throw new Error(`Missing entrance for ${building.name}`);
        return {
          id: building.id,
          name: building.name,
          entranceId: entrance.id,
          insideId: entrance.ends[1].mapId,
          logical: !!logical,
        };
      });
      return {
        exteriorId,
        buildings,
        maps: world.save().maps.length,
        creatures: world.save().creatures.length,
        watering: world
          .getMap(exteriorId)
          .terrain.placeables.filter((p) => p.modelKey === 'hearthfold-smithy-quench-trough')
          .map((p) => {
            const stable = world
              .getMap(exteriorId)
              .terrain.geometry.structures.find(
                (spec) => spec.appearance.kit === 'hearthfold-stable-v1'
              );
            const z = (p.gridY + 0.5 + p.gridOffsetY) * 5;
            return { outsideStable: z > stable.zFeet + stable.widthFeet / 2 };
          }),
      };
    });
    expect(fixture.buildings).toHaveLength(3);
    expect(fixture.maps).toBe(4);
    expect(fixture.creatures).toBe(0);
    await page.getByRole('button', { name: 'Collapse dice panel', exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath('farm-buildings-overview.png') });
    const exteriorCamera = await page.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const camera = manager.camera;
      const previous = {
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        zoom: camera.zoom,
      };
      const spec = gm.campaignWorld
        .getMap(gm.campaignMapId)
        .terrain.geometry.structures.find(
          (entry) => entry.appearance.kit === 'hearthfold-farmhouse-v1'
        );
      const unit = gm.spatial.tileWorldSize / 5;
      const target = new manager.three.Vector3((spec.xFeet - 2) * unit, 0, spec.zFeet * unit);
      const span = (spec.lengthFeet + 12) * unit * 1.25;
      const distance = span / (2 * Math.tan((camera.fov * Math.PI) / 360));
      camera.position
        .copy(target)
        .add(new manager.three.Vector3(-7, 9, 9).normalize().multiplyScalar(distance));
      camera.lookAt(target);
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, camera);
      return previous;
    });
    await page.screenshot({ path: testInfo.outputPath('farmhouse-yard-review.png') });
    await page.evaluate((previous) => {
      const manager = window.gameManager.threeSceneManager;
      manager.camera.position.fromArray(previous.position);
      manager.camera.quaternion.fromArray(previous.quaternion);
      manager.camera.zoom = previous.zoom;
      manager.camera.updateProjectionMatrix();
      manager.camera.updateMatrixWorld(true);
    }, exteriorCamera);
    const audits = [];
    for (const building of fixture.buildings) {
      if (building.logical) await clickLogicalBuildingDoor(page, building.entranceId, true);
      else {
        const point = await projectedBuildingDoor(page, building.entranceId);
        expect(point.connectionId).toBe(building.entranceId);
        await page.mouse.click(point.x, point.y);
      }
      await page
        .getByRole('dialog', { name: 'Traversal options' })
        .getByRole('button', { name: 'View area' })
        .click();
      await page.waitForFunction(
        (id) =>
          window.gameManager.campaignMapId === id &&
          !window.gameManager.campaignViewBusy &&
          !window.gameManager.campaignMapTransition,
        building.insideId,
        { timeout: 60000 }
      );
      if (building.name === 'Hearthfold Farmhouse')
        await page.waitForFunction(
          () =>
            [...window.gameManager.placeableMeshPool._metadata.values()]
              .flatMap((entries) => [...entries.values()])
              .filter(({ source }) =>
                [
                  'hearthfold-cottage-hearth',
                  'hearthfold-townhouse-double-bed',
                  'hearthfold-inn-bunk-bed',
                ].includes(source?.modelKey)
              ).length === 4,
          null,
          { timeout: 60000 }
        );
      const audit = await page.evaluate(
        async ({ entranceId, logical }) => {
          const gm = window.gameManager;
          const world = gm.campaignWorld;
          const map = world.getMap(gm.campaignMapId);
          const { logicalPassageEndpoint } =
            await import('/src/campaigns/CampaignLogicalPassageTravel.js');
          const { buildSurfaceRange, getSurfaceRoute } =
            await import('/src/terrain/SurfaceNavigation.js');
          const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
          const { ConnectionUnavailableError } =
            await import('/src/campaigns/CampaignConnectionGeometry.js');
          const { navigationGeometry } =
            await import('/src/entities/creatures/movement/surfaceGeometry.js');
          const entrance = logical
            ? world.getLogicalPassages(map.id).find((p) => p.id === entranceId)
            : world.getConnections(map.id).find((p) => p.id === entranceId);
          const inside = entrance.ends.find((end) => end.mapId === map.id);
          const entry = logical
            ? logicalPassageEndpoint(map, inside)
            : {
                gridX: Math.floor(inside.positionFeet.x / 5),
                gridY: Math.floor(inside.positionFeet.z / 5),
              };
          const roomDoors = world
            .getConnections(map.id)
            .filter((p) => p.kind === 'door' && p.ends.every((end) => end.mapId === map.id));
          for (const door of roomDoors) world.setDoorState(door.id, { open: true });
          if (entrance.kind === 'door') world.setDoorState(entrance.id, { open: true });
          try {
            const travel = (passage, isLogical, mapId, point, options = {}) =>
              isLogical
                ? world.planLogicalPassage(passage.id, mapId, point, {
                    creatureSize: 'medium',
                    ...options,
                  })
                : world.planConnection(passage.id, mapId, point, {
                    creatureSize: 'medium',
                    ...options,
                  });
            const entryPoint = logical
              ? entry.world
              : {
                  x: (inside.positionFeet.x * map.grid.tileWorldSize) / 5,
                  y: (inside.positionFeet.y * map.grid.tileWorldSize) / 5,
                  z: (inside.positionFeet.z * map.grid.tileWorldSize) / 5,
                };
            const exit = travel(entrance, logical, map.id, entryPoint);
            const reentry = travel(entrance, logical, exit.targetMapId, exit.targetWorld);
            if (exit.targetMapId === map.id || reentry.targetMapId !== map.id)
              throw new Error('A farm entrance must travel to the exterior and back');
            for (const door of roomDoors) {
              const end = door.ends[0];
              const unit = map.grid.tileWorldSize / 5;
              const start = {
                x: end.positionFeet.x * unit,
                y: end.positionFeet.y * unit,
                z: end.positionFeet.z * unit,
              };
              const travel = world.planConnection(door.id, map.id, start, {
                creatureSize: 'Medium',
              });
              if (travel.targetMapId !== map.id)
                throw new Error('An internal farm door must stay on its floor');
            }
            const tile = map.grid.tileWorldSize;
            const occupied = (x, z) =>
              map.terrain.coverBounds.some((cover) =>
                boundsIntersectSolid(
                  {
                    min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
                    max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
                  },
                  cover,
                  0
                )
              );
            const geometry = navigationGeometry({
              campaignWorld: world,
              campaignMapId: map.id,
              spatial: { tileWorldSize: tile },
              terrainEngine: { geometry: world.getMapGeometry(map.id) },
            });
            const range = buildSurfaceRange({
              geometry,
              start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
              speedFeet: 200,
              isOccupied: occupied,
            });
            const reachable = [];
            for (let z = 0; z < map.grid.rows; z++)
              for (let x = 0; x < map.grid.cols; x++)
                if (getSurfaceRoute(range, x, z, { heightFeet: 0 })) reachable.push({ x, z });
            const furniture = map.terrain.placeables.filter((p) =>
              ['structure', 'building'].includes(p.type)
            );
            if (furniture.length !== map.terrain.coverBounds.length)
              throw new Error('Farm furniture physical bounds are incomplete');
            const inaccessible = furniture
              .filter((item, index) => {
                const bounds = map.terrain.coverBounds[index];
                return !reachable.some(({ x, z }) => {
                  const dx = Math.max(
                    bounds.min.x - (x + 0.98) * tile,
                    0,
                    (x + 0.02) * tile - bounds.max.x
                  );
                  const dz = Math.max(
                    bounds.min.z - (z + 0.98) * tile,
                    0,
                    (z + 0.02) * tile - bounds.max.z
                  );
                  const front =
                    item.modelKey !== 'hearthfold-village-shop-shelves' ||
                    Math.sin(item.angleRadians) * (x + 0.5 - item.gridX - 0.5 - item.gridOffsetX) +
                      Math.cos(item.angleRadians) *
                        (z + 0.5 - item.gridY - 0.5 - item.gridOffsetY) >=
                      0;
                  return Math.max(dx, dz) <= tile + 1e-6 && front;
                });
              })
              .map(({ modelKey, gridX, gridY }) => ({ modelKey, gridX, gridY }));
            const windows = map.terrain.placeables.filter(
              (p) => p.modelKey === 'hearthfold-tavern-interior-window'
            );
            const inaccessibleWindows = windows
              .filter(
                (window) =>
                  !reachable.some(
                    (cell) =>
                      Math.max(
                        Math.abs(cell.x + 0.5 - window.gridX - 0.5 - window.gridOffsetX) - 0.5,
                        Math.abs(cell.z + 0.5 - window.gridY - 0.5 - window.gridOffsetY) - 0.5
                      ) <=
                      1 + 1e-6
                  )
              )
              .map(({ gridX, gridY }) => ({ gridX, gridY }));
            const nativeWindows = logical
              ? []
              : world.getConnections(map.id).filter((p) => p.kind === 'window');
            const windowTrips = [
              ...world
                .getLogicalPassages(map.id)
                .filter((passage) => passage.kind === 'window')
                .map((passage) => ({ passage, isLogical: true })),
              ...nativeWindows.map((passage) => ({ passage, isLogical: false })),
            ].map(({ passage, isLogical }) => {
              const end = passage.ends.find((end) => end.mapId === map.id);
              const point = isLogical
                ? logicalPassageEndpoint(map, end)
                : {
                    gridX: Math.floor(end.positionFeet.x / 5),
                    gridY: Math.floor(end.positionFeet.z / 5),
                  };
              const failures = [];
              for (const cell of reachable) {
                if (Math.max(Math.abs(cell.x - point.gridX), Math.abs(cell.z - point.gridY)) > 1)
                  continue;
                try {
                  const outward = travel(passage, isLogical, map.id, {
                    x: (cell.x + 0.5) * tile,
                    y: 0,
                    z: (cell.z + 0.5) * tile,
                  });
                  const returned = travel(
                    passage,
                    isLogical,
                    outward.targetMapId,
                    outward.targetWorld,
                    outward.targetPose.kind === 'ledge' ? { openingHold: passage.id } : {}
                  );
                  if (outward.targetMapId === map.id || returned.targetMapId !== map.id)
                    throw new Error('A farm window must travel to the exterior and back');
                  return { id: passage.id, outwardPose: outward.targetPose.kind };
                } catch (error) {
                  if (!(error instanceof ConnectionUnavailableError)) throw error;
                  failures.push(error.message);
                }
              }
              return { id: passage.id, failure: [...new Set(failures)] };
            });
            for (const window of nativeWindows) {
              const end = window.ends.find((end) => end.mapId === map.id);
              if (!end) throw new Error('A stable window has no inside endpoint');
              if (
                !reachable.some(
                  (cell) =>
                    Math.max(
                      Math.abs((cell.x + 0.5) * 5 - end.positionFeet.x),
                      Math.abs((cell.z + 0.5) * 5 - end.positionFeet.z)
                    ) <=
                    5 + 1e-6
                )
              )
                inaccessibleWindows.push({ id: window.id });
            }
            const blockedStalls = map.building
              ? [0, 10, 20, 30].filter(
                  (start) =>
                    !reachable.some((cell) => {
                      const x = (cell.x + 0.5) * 5 - map.building.offsetX;
                      const z = (cell.z + 0.5) * 5 - map.building.offsetZ;
                      return x > start && x < start + 10 && z > 0.5 && z < 10;
                    })
                )
              : [];
            const floorFixtures = furniture.filter((p) => Math.abs(p.heightOffset ?? 0) < 1e-6);
            const intersections = [];
            for (let a = 0; a < floorFixtures.length; a++)
              for (let b = a + 1; b < floorFixtures.length; b++) {
                const first = map.terrain.coverBounds[furniture.indexOf(floorFixtures[a])];
                const second = map.terrain.coverBounds[furniture.indexOf(floorFixtures[b])];
                if (
                  ['x', 'y', 'z'].every(
                    (axis) =>
                      Math.min(first.max[axis], second.max[axis]) -
                        Math.max(first.min[axis], second.min[axis]) >
                      tile / 100
                  )
                )
                  intersections.push([floorFixtures[a].modelKey, floorFixtures[b].modelKey]);
              }
            const realismIssues = [];
            if (map.name === 'Farmhouse') {
              const manager = gm.threeSceneManager;
              const three = manager.three;
              manager.scene.updateMatrixWorld(true);
              manager._boundaryWallCutaway.restore();
              const terrain = manager.scene.getObjectByName('TerrainMesh');
              const clearBody = (a, b = a) => {
                const body = {
                  min: { x: Math.min(a.x, b.x) - 1, y: 0.02, z: Math.min(a.z, b.z) - 1 },
                  max: { x: Math.max(a.x, b.x) + 1, y: 5, z: Math.max(a.z, b.z) + 1 },
                };
                const rendered = {
                  min: Object.fromEntries(
                    ['x', 'y', 'z'].map((axis) => [axis, (body.min[axis] * tile) / 5])
                  ),
                  max: Object.fromEntries(
                    ['x', 'y', 'z'].map((axis) => [axis, (body.max[axis] * tile) / 5])
                  ),
                };
                return (
                  geometry.isSpaceClear(body) &&
                  !map.terrain.coverBounds.some((cover) => boundsIntersectSolid(rendered, cover, 0))
                );
              };
              for (const [key, entries] of gm.placeableMeshPool._metadata) {
                const mesh = gm.placeableMeshPool._groups.get(key)?.instancedMesh;
                for (const [index, { source }] of entries) {
                  const kind = source?.modelKey;
                  if (
                    ![
                      'hearthfold-cottage-hearth',
                      'hearthfold-townhouse-double-bed',
                      'hearthfold-inn-bunk-bed',
                    ].includes(kind)
                  )
                    continue;
                  mesh.geometry.computeBoundingBox();
                  const bounds = mesh.geometry.boundingBox;
                  const matrix = new three.Matrix4();
                  mesh.getMatrixAt(index, matrix);
                  matrix.premultiply(mesh.matrixWorld);
                  const back = new three.Vector3(
                    -Math.sin(source.angleRadians),
                    0,
                    -Math.cos(source.angleRadians)
                  );
                  const head = new three.Vector3(0, 0.3, bounds.min.z).applyMatrix4(matrix);
                  const wall = new three.Raycaster(head, back).intersectObject(terrain, false)[0];
                  if (!wall || wall.distance > (0.3 * tile) / 5)
                    realismIssues.push({ kind, reason: 'authored head/back is not wall-mounted' });
                  const hearth = kind === 'hearthfold-cottage-hearth';
                  // Authored +Z is the firebox face; the bunk ladder is on -X near its foot.
                  const stand = (
                    hearth
                      ? new three.Vector3(0, 0, bounds.max.z + 0.165)
                      : new three.Vector3(
                          bounds.min.x - 0.165,
                          0,
                          kind === 'hearthfold-inn-bunk-bed' ? 0.3 : 0
                        )
                  ).applyMatrix4(matrix);
                  const point = { x: (stand.x * 5) / tile, z: (stand.z * 5) / tile };
                  if (
                    !clearBody(point) ||
                    !reachable.some((cell) => {
                      const center = { x: (cell.x + 0.5) * 5, z: (cell.z + 0.5) * 5 };
                      return (
                        Math.hypot(center.x - point.x, center.z - point.z) <= 5 + 1e-6 &&
                        clearBody(center, point)
                      );
                    })
                  )
                    realismIssues.push({
                      kind,
                      reason: 'working face/ladder has no adult approach',
                    });
                  if (
                    hearth &&
                    Math.cos(source.angleRadians) * (map.grid.rows * 2.5 - point.z) <= 0
                  )
                    realismIssues.push({ kind, reason: 'firebox faces away from the room' });
                }
              }
              manager._boundaryWallCutaway.update(manager.camera);
            }
            const grain = furniture
              .filter((p) => p.modelKey === 'hearthfold-bakery-grain' && !p.heightOffset)
              .map((p) => ({
                x: (p.gridX + 0.5 + p.gridOffsetX) * 5,
                z: (p.gridY + 0.5 + p.gridOffsetY) * 5,
              }));
            const stockClusterSizes = [];
            const pending = new Set(grain);
            while (pending.size) {
              const cluster = [pending.values().next().value];
              pending.delete(cluster[0]);
              for (const a of cluster)
                for (const b of pending)
                  if (Math.hypot(a.x - b.x, a.z - b.z) <= 3) {
                    pending.delete(b);
                    cluster.push(b);
                  }
              stockClusterSizes.push(cluster.length);
            }
            const stockStackHeights = [
              ...new Set(
                furniture
                  .filter((p) => p.modelKey === 'hearthfold-village-shop-crate')
                  .map((p) => Math.round(((p.heightOffset || 0) * 5 * 1000) / tile) / 1000)
              ),
            ];
            if (map.name === 'Granary storage') {
              const unit = 5 / tile;
              const width = map.grid.cols * tile;
              for (const [index, item] of furniture.entries()) {
                if (item.modelKey !== 'hearthfold-cooper-barrels') continue;
                const bounds = map.terrain.coverBounds[index];
                const gap =
                  Math.min(
                    bounds.min.x,
                    width - bounds.max.x,
                    bounds.min.z,
                    map.grid.rows * tile - bounds.max.z
                  ) * unit;
                if (gap < -0.05 || gap > 0.5)
                  realismIssues.push({
                    kind: item.modelKey,
                    reason: 'barrels are not against a wall',
                  });
              }
              for (const side of ['left', 'right']) {
                const cornerStack = furniture.some((item, index) => {
                  if (item.modelKey !== 'hearthfold-village-shop-crate' || !item.heightOffset)
                    return false;
                  const bounds = map.terrain.coverBounds[index];
                  const gap = side === 'left' ? bounds.min.x : width - bounds.max.x;
                  return gap * unit <= 0.5 && bounds.min.z * unit <= 0.5;
                });
                if (!cornerStack)
                  realismIssues.push({
                    kind: 'corner stock',
                    reason: `no stacked stock in back-${side} corner`,
                  });
              }
            }
            return {
              mapId: map.id,
              reachable: reachable.length,
              entryBlocked: occupied(entry.gridX, entry.gridY),
              inaccessible,
              inaccessibleWindows,
              blockedStalls,
              intersections,
              windows: windows.length,
              nativeWindows: nativeWindows.length,
              windowTrips,
              entranceHeightFeet:
                (exit.targetWorld.y * 5) / world.getMap(exit.targetMapId).grid.tileWorldSize,
              roomDoors: roomDoors.length,
              clearCells: reachable,
              realismIssues,
              stockClusterSizes,
              stockStackHeights,
              nativeWindowApproaches: nativeWindows.map((window) => ({
                id: window.id,
                inside: window.ends.find((end) => end.mapId === map.id)?.positionFeet,
              })),
            };
          } finally {
            for (const door of roomDoors) world.setDoorState(door.id, { open: false });
            if (entrance.kind === 'door')
              world.setDoorState(entrance.id, { open: entrance.open === true });
          }
        },
        { entranceId: building.entranceId, logical: building.logical }
      );
      audits.push({ building: building.name, ...audit });
      if (building.logical) {
        await expectMountedInteriorWindows(
          page,
          'hearthfold-tavern-interior-window',
          audit.windows
        );
        await expectVisibleInteriorWindowsHaveWalls(page, 'hearthfold-tavern-interior-window');
      }
      await page.screenshot({ path: testInfo.outputPath(`${building.id}.png`) });
      if (building.name === 'Hearthfold Farmhouse') {
        const cameraState = await page.evaluate(() => {
          const gm = window.gameManager;
          const manager = gm.threeSceneManager;
          const camera = manager.camera;
          const previous = {
            position: camera.position.toArray(),
            quaternion: camera.quaternion.toArray(),
          };
          const map = gm.campaignWorld.getMap(gm.campaignMapId);
          const unit = map.grid.tileWorldSize;
          const target = new manager.three.Vector3(
            (map.grid.cols * unit) / 2,
            0,
            (map.grid.rows * unit) / 2
          );
          camera.position.set(target.x - 7 * unit, 11 * unit, target.z - 9 * unit);
          camera.lookAt(target);
          camera.updateMatrixWorld(true);
          manager._boundaryWallCutaway.update(camera);
          manager.renderer.render(manager.scene, camera);
          return previous;
        });
        await page.screenshot({
          path: testInfo.outputPath('farmhouse-wall-and-ladder-review.png'),
        });
        await page.evaluate((previous) => {
          const manager = window.gameManager.threeSceneManager;
          manager.camera.position.fromArray(previous.position);
          manager.camera.quaternion.fromArray(previous.quaternion);
          manager.camera.updateMatrixWorld(true);
          manager._boundaryWallCutaway.update(manager.camera);
        }, cameraState);
      }
      await page.evaluate(async (exteriorId) => {
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(window.gameManager, { mapId: exteriorId });
      }, fixture.exteriorId);
    }
    await fs.writeFile(
      testInfo.outputPath('farm-navigation-audit.json'),
      JSON.stringify(audits, null, 2)
    );
    expect(fixture.watering).toHaveLength(2);
    expect(fixture.watering.every(({ outsideStable }) => outsideStable)).toBe(true);
    for (const audit of audits) {
      expect(audit.entryBlocked, audit.building).toBe(false);
      expect(audit.reachable, audit.building).toBeGreaterThanOrEqual(10);
      expect(audit.inaccessible, audit.building).toEqual([]);
      expect(audit.inaccessibleWindows, audit.building).toEqual([]);
      expect(audit.blockedStalls, audit.building).toEqual([]);
      expect(audit.intersections, audit.building).toEqual([]);
      expect(audit.realismIssues, audit.building).toEqual([]);
      expect(audit.windowTrips).toHaveLength(audit.windows + audit.nativeWindows);
      expect(
        audit.windowTrips.filter(({ failure }) => failure),
        audit.building
      ).toEqual([]);
      if (audit.building === 'Hearthfold Stable') expect(audit.nativeWindows).toBe(4);
      if (audit.building === 'Hearthfold Granary') {
        expect(audit.entranceHeightFeet).toBe(0.75);
        expect(audit.stockClusterSizes.filter((size) => size >= 3).length).toBeGreaterThanOrEqual(
          3
        );
        expect(audit.stockStackHeights.length).toBeGreaterThanOrEqual(3);
      }
    }
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold Farm Buildings Review' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (exteriorId) =>
        window.gameManager?.sceneAutosave?.ready && window.gameManager.campaignMapId === exteriorId,
      fixture.exteriorId,
      { timeout: 60000 }
    );
    const saved = await page.evaluate(() => window.gameManager.campaignWorld.save());
    expect(saved.maps).toHaveLength(4);
    expect(saved.creatures).toEqual([]);
    const CampaignStore = require(path.join(root, 'src', 'campaigns', 'CampaignStore.js')).default;
    const { SqliteCampaignStorage } = require(path.join(root, 'tools', 'campaign-storage.js'));
    const store = new CampaignStore({
      packs: [],
      storage: new SqliteCampaignStorage(path.join(directory, 'campaigns.sqlite')),
    });
    try {
      const campaign = (await store.list()).find(
        (record) => record.name === 'Hearthfold Farm Buildings Review'
      );
      await fs.writeFile(
        testInfo.outputPath('hearthfold-farm-buildings-review.json'),
        await store.exportBackup(campaign.id)
      );
    } finally {
      store.close();
    }
    for (const audit of audits) {
      const visitor = await page.evaluate(async (audit) => {
        const gm = window.gameManager;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: audit.mapId });
        const cells =
          audit.building === 'Hearthfold Farmhouse'
            ? audit.clearCells.filter(({ z }) => z >= 3)
            : audit.clearCells;
        const start = cells.find((first) =>
          cells.some((second) => second.x === first.x + 1 && second.z === first.z)
        );
        if (!start) throw new Error(`${audit.building} has no adjacent player walk spaces`);
        const library = gm.characterServices.library;
        const characterId = await library.create(`${audit.building} visitor`);
        await library.flush();
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { token } = await placeSavedCharacter(gm, characterId, start.x, start.z, {
          appearance: 'mannequin',
        });
        await token.__threeMeshPromise;
        await gm.sceneAutosave.flush();
        const invitation = await library.store.sessionCall('createInvite', [
          gm.campaign.id,
          { name: `${audit.building} player` },
        ]);
        await library.store.sessionCall('assignCharacter', [
          gm.campaign.id,
          invitation.id,
          characterId,
          true,
        ]);
        return {
          tokenId: token.id,
          invite: invitation.invite,
          gridX: start.x + 1,
          gridY: start.z,
          mapId: audit.mapId,
        };
      }, audit);
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(
        player,
        `${url}/player.html#invite=${encodeURIComponent(visitor.invite)}`
      );
      await player.waitForFunction(
        ({ tokenId, mapId }) => {
          const gm = window.gameManager;
          return (
            gm?.campaignMapId === mapId &&
            gm.playerInput &&
            !gm.campaignViewBusy &&
            gm.placedTokens.some((token) => token.id === tokenId && token.__threeMesh)
          );
        },
        visitor,
        { timeout: 60000 }
      );
      if (audit.windows)
        await expectMountedInteriorWindows(
          player,
          'hearthfold-tavern-interior-window',
          audit.windows
        );
      await player.evaluate(async ({ tokenId, gridX, gridY }) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        const receipt = await gm.playerInput.requestMove(token, { gridX, gridY });
        await receipt?.presentation;
      }, visitor);
      await player.waitForFunction(
        ({ tokenId, gridX, gridY }) =>
          window.gameManager.placedTokens.some(
            (token) => token.id === tokenId && token.gridX === gridX && token.gridY === gridY
          ),
        visitor,
        { timeout: 60000 }
      );
      await playerContext.close();
      playerContext = null;
    }
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('all Hearthfold buildings share a creature-free DM overview with viewable entrances', async ({
  page,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(600000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-building-overview-'));
  let protectedHost;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker
      .getByLabel('Campaign name', { exact: true })
      .fill('All buildings overview fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldAllBuildingsOverview } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldAllBuildingsOverview(gm);
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const exterior = world.getMap(exteriorId);
      const connections = world.getConnections(exteriorId);
      const passages = world.getLogicalPassages(exteriorId);
      const buildings = exterior.terrain.geometry.structures.map((building) => {
        const logical = passages.find(
          (passage) => passage.version === 5 && passage.building.structureId === building.id
        );
        const physical = connections.find(
          (connection) =>
            connection.building?.structureId === building.id && connection.building.kind === 'entry'
        );
        const entrance = logical || physical;
        if (!entrance) throw new Error(`Missing entrance for ${building.name}`);
        return {
          name: building.name,
          id: building.id,
          entranceId: entrance.id,
          insideId: entrance.ends[1].mapId,
          logical: !!logical,
        };
      });
      return { exteriorId, buildings, creatures: world.save().creatures.length };
    });
    expect(fixture.creatures).toBe(0);
    expect(fixture.buildings).toHaveLength(17);
    await page.waitForFunction(
      (ids) => {
        const assets =
          window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets');
        return ids.every((id) =>
          assets?.userData.replacements.some((replacement) => replacement.structureId === id)
        );
      },
      fixture.buildings.map(({ id }) => id),
      { timeout: 90000 }
    );
    const offscreen = await page.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const map = gm.campaignWorld.getMap(gm.campaignMapId);
      const assets = manager.scene.getObjectByName('ConstructionAssets');
      const canvas = manager.canvas.getBoundingClientRect();
      const overlays = ['dice-panel', 'right-sidebar'].map((id) =>
        document.getElementById(id).getBoundingClientRect()
      );
      manager.scene.updateMatrixWorld(true);
      manager.camera.updateMatrixWorld(true);
      return map.terrain.geometry.structures
        .filter((building) => {
          const bounds = new manager.three.Box3();
          for (const child of assets.children)
            if (child.userData.structureId === building.id) bounds.expandByObject(child);
          if (bounds.isEmpty()) return true;
          const points = [bounds.min.x, bounds.max.x].flatMap((x) =>
            [bounds.min.y, bounds.max.y].flatMap((y) =>
              [bounds.min.z, bounds.max.z].map((z) =>
                new manager.three.Vector3(x, y, z).project(manager.camera)
              )
            )
          );
          const box = {
            left: canvas.left + ((Math.min(...points.map(({ x }) => x)) + 1) * canvas.width) / 2,
            right: canvas.left + ((Math.max(...points.map(({ x }) => x)) + 1) * canvas.width) / 2,
            top: canvas.top + ((1 - Math.max(...points.map(({ y }) => y))) * canvas.height) / 2,
            bottom: canvas.top + ((1 - Math.min(...points.map(({ y }) => y))) * canvas.height) / 2,
          };
          return (
            box.left < canvas.left ||
            box.right > canvas.right ||
            box.top < canvas.top ||
            box.bottom > canvas.bottom ||
            overlays.some(
              (overlay) =>
                box.left < overlay.right &&
                box.right > overlay.left &&
                box.top < overlay.bottom &&
                box.bottom > overlay.top
            )
          );
        })
        .map(({ name }) => name);
    });
    expect(offscreen).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('all-buildings-overview.png') });
    const baseline = await page.evaluate(async () => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      return errorHandler.errorLog.length;
    });
    const inaccessibleWindows = [];
    const inaccessibleFurniture = [];
    const blockedEntries = [];
    for (const building of fixture.buildings) {
      if (building.logical) await clickLogicalBuildingDoor(page, building.entranceId, true);
      else {
        const point = await projectedBuildingDoor(page, building.entranceId);
        expect(point.connectionId).toBe(building.entranceId);
        await page.mouse.click(point.x, point.y);
      }
      const popup = page.getByRole('dialog', { name: 'Traversal options' });
      await expect(popup.getByRole('button', { name: 'View area' })).toBeEnabled();
      await popup.getByRole('button', { name: 'View area' }).click();
      await page.waitForFunction(
        (id) =>
          window.gameManager.campaignMapId === id &&
          !window.gameManager.campaignViewBusy &&
          !window.gameManager.campaignMapTransition,
        building.insideId,
        { timeout: 60000 }
      );
      expect(await page.evaluate(() => window.gameManager.placedTokens.length)).toBe(0);
      {
        const audit = await page.evaluate(
          async ({ doorId, logical }) => {
            const gm = window.gameManager;
            const world = gm.campaignWorld;
            const ground = world.getMap(gm.campaignMapId);
            const { logicalPassageEndpoint, logicalStairLowerEntry } =
              await import('/src/campaigns/CampaignLogicalPassageTravel.js');
            const { buildSurfaceRange, getSurfaceRoute } =
              await import('/src/terrain/SurfaceNavigation.js');
            const { boundsIntersectSolid } = await import('/src/terrain/ConvexGeometry.js');
            const { navigationGeometry } =
              await import('/src/entities/creatures/movement/surfaceGeometry.js');
            const door = logical
              ? world.getLogicalPassages(ground.id).find(({ id }) => id === doorId)
              : world.getConnections(ground.id).find(({ id }) => id === doorId);
            if (!door) throw new Error('The building entrance is missing');
            const stairs = world
              .getLogicalPassages(ground.id)
              .find(({ kind }) => kind === 'stairs');
            const flight = stairs && world.getPlannedStairLayout(stairs.id);
            const inspect = (map, entry) => {
              const isOccupied = (x, z) => {
                const tile = map.grid.tileWorldSize;
                const body = {
                  min: { x: (x + 0.02) * tile, y: 0.01 * tile, z: (z + 0.02) * tile },
                  max: { x: (x + 0.98) * tile, y: tile, z: (z + 0.98) * tile },
                };
                return map.terrain.coverBounds.some((cover) =>
                  boundsIntersectSolid(body, cover, 0)
                );
              };
              const range = buildSurfaceRange({
                geometry: navigationGeometry({
                  campaignWorld: world,
                  campaignMapId: map.id,
                  spatial: { tileWorldSize: map.grid.tileWorldSize },
                  terrainEngine: { geometry: world.getMapGeometry(map.id) },
                }),
                start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
                speedFeet: 200,
                isOccupied,
              });
              const reachable = [];
              for (let z = 0; z < map.grid.rows; z++)
                for (let x = 0; x < map.grid.cols; x++)
                  if (getSurfaceRoute(range, x, z, { heightFeet: 0 })) reachable.push({ x, z });
              const furnishings = map.terrain.placeables.filter(({ type }) =>
                ['structure', 'building'].includes(type)
              );
              if (furnishings.length !== map.terrain.coverBounds.length)
                throw new Error('Furniture cover geometry is incomplete');
              const windowKey = logical
                ? ground.id === map.id && doorId === 'playable-chapel-door'
                  ? 'hearthfold-chapel-interior-window'
                  : 'hearthfold-tavern-interior-window'
                : null;
              const windows = map.terrain.placeables.filter(
                ({ modelKey }) => modelKey === windowKey
              );
              return {
                mapId: map.id,
                reachable: reachable.length,
                entryBlocked: isOccupied(entry.gridX, entry.gridY),
                inaccessible: furnishings
                  .filter((item, index) => {
                    const bounds = map.terrain.coverBounds[index];
                    const tile = map.grid.tileWorldSize;
                    return !reachable.some(({ x, z }) => {
                      const minX = (x + 0.02) * tile;
                      const maxX = (x + 0.98) * tile;
                      const minZ = (z + 0.02) * tile;
                      const maxZ = (z + 0.98) * tile;
                      const dx = Math.max(bounds.min.x - maxX, 0, minX - bounds.max.x);
                      const dz = Math.max(bounds.min.z - maxZ, 0, minZ - bounds.max.z);
                      return Math.max(dx, dz) <= tile + 1e-6;
                    });
                  })
                  .map(({ modelKey, gridX, gridY }) => ({ modelKey, gridX, gridY })),
                windowKey,
                windows: windows.length,
                inaccessibleWindows: windows
                  .filter((window) => {
                    const x = window.gridX + 0.5 + (window.gridOffsetX || 0);
                    const z = window.gridY + 0.5 + (window.gridOffsetY || 0);
                    return !reachable.some(
                      (cell) =>
                        Math.max(
                          Math.abs(cell.x + 0.5 - x) - 0.5,
                          Math.abs(cell.z + 0.5 - z) - 0.5
                        ) <=
                        1 + 1e-6
                    );
                  })
                  .map(({ gridX, gridY }) => ({ gridX, gridY })),
                stairApproachable:
                  !flight ||
                  map.id !== ground.id ||
                  reachable.some(({ x, z }) => {
                    const foot = logicalStairLowerEntry(ground, flight, 0);
                    return Math.max(Math.abs(x - foot.gridX), Math.abs(z - foot.gridY)) <= 1;
                  }),
              };
            };
            const sourceEnd = door.ends.find(({ mapId }) => mapId === ground.id);
            if (!sourceEnd) throw new Error('The building entrance has no inside endpoint');
            const entry = logical
              ? logicalPassageEndpoint(ground, sourceEnd)
              : {
                  gridX: Math.floor(sourceEnd.positionFeet.x / 5),
                  gridY: Math.floor(sourceEnd.positionFeet.z / 5),
                };
            const first = inspect(ground, entry);
            if (!stairs) return [first];
            const lower = logicalStairLowerEntry(ground, flight, 0);
            const upper = world.getMap(stairs.ends.find(({ mapId }) => mapId !== ground.id).mapId);
            const upperEntry = logicalPassageEndpoint(
              upper,
              stairs.ends.find(({ mapId }) => mapId === upper.id)
            );
            world.planLogicalPassage(stairs.id, ground.id, lower.world);
            world.planLogicalPassage(stairs.id, upper.id, upperEntry.world);
            const roomDoors = world
              .getConnections(upper.id)
              .filter(({ kind, open }) => kind === 'door' && !open);
            for (const roomDoor of roomDoors) world.setDoorState(roomDoor.id, { open: true });
            try {
              return [first, inspect(upper, upperEntry)];
            } finally {
              for (const roomDoor of roomDoors) world.setDoorState(roomDoor.id, { open: false });
            }
          },
          { doorId: building.entranceId, logical: building.logical }
        );
        for (const [index, floor] of audit.entries()) {
          expect(floor.reachable, `${building.name}: clear floor squares`).toBeGreaterThanOrEqual(
            building.logical ? 10 : 1
          );
          if (floor.entryBlocked) blockedEntries.push({ building: building.name, floor: index });
          if (floor.inaccessible.length)
            inaccessibleFurniture.push({
              building: building.name,
              floor: index,
              furnishings: floor.inaccessible,
            });
          if (floor.inaccessibleWindows.length)
            inaccessibleWindows.push({
              building: building.name,
              floor: index,
              windows: floor.inaccessibleWindows,
            });
          expect(floor.stairApproachable, `${building.name}: stair approach`).toBe(true);
          if (building.logical)
            expect(floor.windows, `${building.name}: interior windows`).toBeGreaterThan(0);
          if (floor.mapId !== building.insideId) {
            await page.evaluate(async (mapId) => {
              const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
              await changeCampaignView(window.gameManager, { mapId });
            }, floor.mapId);
            await page.waitForFunction(
              (mapId) =>
                window.gameManager.campaignMapId === mapId &&
                !window.gameManager.campaignViewBusy &&
                !window.gameManager.campaignMapTransition,
              floor.mapId,
              { timeout: 60000 }
            );
          }
          if (floor.windowKey) {
            await expectMountedInteriorWindows(page, floor.windowKey, floor.windows);
            await expectVisibleInteriorWindowsHaveWalls(page, floor.windowKey);
            await expectMountedWallDecor(page);
          }
          await page.screenshot({
            path: testInfo.outputPath(`${building.id}-floor-${index}.png`),
          });
        }
      }
      await page.evaluate(async (exteriorId) => {
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(window.gameManager, { mapId: exteriorId });
      }, fixture.exteriorId);
    }
    const errors = await page.evaluate(async (start) => {
      const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
      return errorHandler.errorLog
        .slice(start)
        .map(({ message, context }) => ({ message, context }));
    }, baseline);
    expect(
      { blockedEntries, inaccessibleWindows, inaccessibleFurniture },
      'entrances are clear and windows and furnishings are within five feet of a clear floor square'
    ).toEqual({ blockedEntries: [], inaccessibleWindows: [], inaccessibleFurniture: [] });
    expect(errors).toEqual([]);
    await page.evaluate(async () => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'All buildings overview fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      ({ exteriorId }) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.campaignMapId === exteriorId &&
        window.gameManager.campaignWorld.getMap(exteriorId).terrain.geometry.structures.length ===
          17,
      fixture,
      { timeout: 90000 }
    );
    expect(await page.evaluate(() => window.gameManager.campaignWorld.save().creatures)).toEqual(
      []
    );
  } finally {
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('mapped Hearthfold windows preserve real-model clearance and exterior height', async ({
  page,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(600000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-window-overview-'));
  let protectedHost;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Mapped windows fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const result = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldAllBuildingsOverview } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { ConnectionUnavailableError, connectionFeatureBounds } =
        await import('/src/campaigns/CampaignConnectionGeometry.js');
      const { isHearthfoldJettyBuilding } = await import('/src/terrain/BuildingModel.js');
      await generateHearthfoldAllBuildingsOverview(gm, { accessibleWindows: true });
      const world = gm.campaignWorld;
      const exteriorId = gm.campaignMapId;
      const required = [
        'playable-cottage:window:0:north:0',
        'playable-tavern:window:0:south:0',
        'playable-inn:window:1:south:0',
        'playable-chapel:window:0:north:0',
        'playable-chapel:window:0:east:0',
      ];
      const ids = world
        .getLogicalPassages(exteriorId)
        .filter(({ kind }) => kind === 'window')
        .map(({ id }) => id);
      for (const id of required)
        if (!ids.includes(id)) throw new Error(`Missing mapped window ${id}`);
      const groundApproach = (id, anchor, insideId, creatureSize, physical = false) => {
        const map = world.getMap(exteriorId);
        const failures = [];
        for (const [dx, dz] of [
          [0, 0],
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [-1, -1],
          [1, -1],
          [-1, 1],
        ]) {
          const x = Math.floor(anchor.x / 5) + dx;
          const z = Math.floor(anchor.z / 5) + dz;
          if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows) continue;
          const point = {
            x: (x + 0.5) * map.grid.tileWorldSize,
            y: map.terrain.heights[z][x] * map.terrain.worldElevationUnit,
            z: (z + 0.5) * map.grid.tileWorldSize,
          };
          try {
            const plan = physical
              ? world.planConnection(id, exteriorId, point, { creatureSize })
              : world.planLogicalPassage(id, exteriorId, point, { creatureSize });
            if (plan.targetMapId === insideId) return { costFeet: plan.costFeet };
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
            failures.push(error.message);
          }
        }
        return { failure: [...new Set(failures)] };
      };
      const mapped = ids.map((id) => {
        const passage = world.getLogicalPassages(exteriorId).find((entry) => entry.id === id);
        if (!passage) throw new Error(`Missing mapped window ${id}`);
        const creatureSize = passage.window.maxCreatureSize || 'medium';
        const end = passage.ends[1];
        const map = world.getMap(end.mapId);
        const entry = logicalPassageEndpoint(map, end);
        let outward = null;
        const failures = [];
        for (const [dx, dz] of [
          [0, 0],
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [-1, -1],
          [1, -1],
          [-1, 1],
        ]) {
          const x = entry.gridX + dx;
          const z = entry.gridY + dz;
          if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows) continue;
          try {
            outward = world.planLogicalPassage(
              id,
              map.id,
              {
                ...entry.world,
                x: (x + 0.5) * map.grid.tileWorldSize,
                z: (z + 0.5) * map.grid.tileWorldSize,
              },
              { creatureSize }
            );
            break;
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
            failures.push(error.message);
          }
        }
        if (!outward) {
          const furniture = map.terrain.placeables.filter(({ type }) =>
            ['structure', 'building'].includes(type)
          );
          const unit = 5 / map.grid.tileWorldSize;
          const { x, z } = passage.window.interior;
          const nearby = furniture.flatMap((item, index) => {
            const bounds = map.terrain.coverBounds[index];
            const dx = Math.max(bounds.min.x * unit - x, 0, x - bounds.max.x * unit);
            const dz = Math.max(bounds.min.z * unit - z, 0, z - bounds.max.z * unit);
            return Math.max(dx, dz) <= 7.5
              ? [{ modelKey: item.modelKey, gridX: item.gridX, gridY: item.gridY }]
              : [];
          });
          return { id, failure: [...new Set(failures)], nearby };
        }
        let inward;
        try {
          inward = world.planLogicalPassage(id, exteriorId, outward.targetWorld, {
            creatureSize,
            ...(outward.targetPose.kind === 'ledge' ? { openingHold: id } : {}),
          });
        } catch (error) {
          if (!(error instanceof ConnectionUnavailableError)) throw error;
          return { id, failure: [error.message], phase: 'reentry' };
        }
        const approach = groundApproach(id, passage.window.exterior, map.id, creatureSize);
        const spec = world
          .getMap(exteriorId)
          .terrain.geometry.structures.find(({ id }) => id === passage.building.structureId);
        const overhang =
          isHearthfoldJettyBuilding(spec) &&
          passage.building.floor > 0 &&
          ['north', 'south'].includes(end.side);
        // A jetty blocks a straight ground climb; flying remains a valid approach.
        if (approach.failure && !overhang)
          return { id, failure: approach.failure, phase: 'ground approach' };
        if (creatureSize === 'small' || overhang) {
          const unit = map.grid.tileWorldSize / 5;
          const airborne = {
            x: passage.window.interior.x * unit,
            y: passage.window.sillFeet * unit,
            z: passage.window.interior.z * unit,
          };
          try {
            const flight = world.planLogicalPassage(id, map.id, airborne, {
              creatureSize,
              travelMode: 'fly',
            });
            const returned = world.planLogicalPassage(id, exteriorId, flight.targetWorld, {
              creatureSize,
              travelMode: 'fly',
            });
            if (flight.targetMapId !== exteriorId || returned.targetMapId !== map.id)
              throw new Error('The flying window route reaches the wrong location');
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
            return { id, failure: [error.message], phase: 'flight' };
          }
        }
        return {
          id,
          inside: map.id,
          outward: outward.targetMapId,
          outwardPose: outward.targetPose.kind,
          outwardHeightFeet:
            (outward.targetWorld.y * 5) / world.getMap(exteriorId).grid.tileWorldSize,
          outwardCostFeet: outward.costFeet,
          inward: inward.targetMapId,
          creatureSize,
        };
      });
      const physical = world
        .getConnections(exteriorId)
        .filter(({ kind, building }) => kind === 'window' && building?.kind === 'window')
        .map((connection) => {
          const creatureSize =
            connection.building.structureId === 'hearthfold-overview-smithy' ? 'small' : 'medium';
          const end = connection.ends.find(({ mapId }) => mapId !== exteriorId);
          const map = world.getMap(end.mapId);
          const entry = {
            gridX: Math.floor(end.positionFeet.x / 5),
            gridY: Math.floor(end.positionFeet.z / 5),
          };
          let outward = null;
          const failures = [];
          for (const [dx, dz] of [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
            [1, 1],
            [-1, -1],
          ]) {
            const x = entry.gridX + dx;
            const z = entry.gridY + dz;
            if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows) continue;
            try {
              outward = world.planConnection(
                connection.id,
                map.id,
                {
                  x: (x + 0.5) * map.grid.tileWorldSize,
                  y: (end.positionFeet.y * map.grid.tileWorldSize) / 5,
                  z: (z + 0.5) * map.grid.tileWorldSize,
                },
                { creatureSize }
              );
              break;
            } catch (error) {
              if (!(error instanceof ConnectionUnavailableError)) throw error;
              failures.push(error.message);
            }
          }
          if (!outward)
            return {
              id: connection.id,
              structureId: connection.building.structureId,
              failure: [...new Set(failures)],
              physical: true,
            };
          try {
            const inward = world.planConnection(connection.id, exteriorId, outward.targetWorld, {
              creatureSize,
              ...(outward.targetPose.kind === 'ledge' ? { openingHold: connection.id } : {}),
            });
            const outside = connection.ends.find(({ mapId }) => mapId === exteriorId);
            const approach = groundApproach(
              connection.id,
              outside.positionFeet,
              map.id,
              creatureSize,
              true
            );
            if (approach.failure)
              return {
                id: connection.id,
                structureId: connection.building.structureId,
                failure: approach.failure,
                phase: 'ground approach',
                physical: true,
              };
            if (creatureSize === 'small') {
              const bounds = connectionFeatureBounds(world, connection)[0];
              const sill = world.toMapPosition(map.id, { x: 0, y: bounds.min.y, z: 0 }).y;
              const unit = map.grid.tileWorldSize / 5;
              try {
                const flight = world.planConnection(
                  connection.id,
                  map.id,
                  { x: end.positionFeet.x * unit, y: sill, z: end.positionFeet.z * unit },
                  { creatureSize, travelMode: 'fly' }
                );
                const returned = world.planConnection(
                  connection.id,
                  exteriorId,
                  flight.targetWorld,
                  { creatureSize, travelMode: 'fly' }
                );
                if (flight.targetMapId !== exteriorId || returned.targetMapId !== map.id)
                  throw new Error('The flying native window reaches the wrong location');
              } catch (error) {
                if (!(error instanceof ConnectionUnavailableError)) throw error;
                return {
                  id: connection.id,
                  structureId: connection.building.structureId,
                  failure: [error.message],
                  phase: 'flight',
                  physical: true,
                };
              }
            }
            return {
              id: connection.id,
              inside: map.id,
              outward: outward.targetMapId,
              outwardPose: outward.targetPose.kind,
              outwardHeightFeet:
                (outward.targetWorld.y * 5) / world.getMap(exteriorId).grid.tileWorldSize,
              outwardCostFeet: outward.costFeet,
              inward: inward.targetMapId,
              creatureSize,
              physical: true,
            };
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
            return {
              id: connection.id,
              failure: [error.message],
              phase: 'reentry',
              physical: true,
            };
          }
        });
      return [...mapped, ...physical];
    });
    expect(result.length).toBeGreaterThan(4);
    expect(result.filter(({ failure }) => failure)).toEqual([]);
    for (const window of result) {
      expect(window.outward).not.toBe(window.inside);
      expect(window.inward).toBe(window.inside);
      if (window.id.includes(':window:1:')) expect(window.outwardHeightFeet).toBeGreaterThan(0);
      if (window.creatureSize === 'small') {
        expect(window.outwardHeightFeet).toBeGreaterThan(0);
        expect(window.outwardCostFeet).toBeGreaterThan(5);
      }
    }
    const mapIds = [...new Set([result[0].outward, ...result.map(({ inside }) => inside)])];
    const unpickable = [];
    for (const mapId of mapIds) {
      await page.evaluate(async (id) => {
        const gm = window.gameManager;
        if (gm.campaignMapId === id) return;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: id });
      }, mapId);
      await page.waitForFunction(
        (id) =>
          window.gameManager.campaignMapId === id &&
          !window.gameManager.campaignViewBusy &&
          !window.gameManager.campaignMapTransition,
        mapId,
        { timeout: 60000 }
      );
      if (mapId === result.find(({ id }) => id === 'playable-chapel:window:0:east:0').inside) {
        await page.evaluate(() => {
          const manager = window.gameManager.threeSceneManager;
          manager.renderer.render(manager.scene, manager.camera);
        });
        await page.screenshot({ path: testInfo.outputPath('chapel-gable-interior.png') });
      }
      unpickable.push(
        ...(await page.evaluate(async (id) => {
          const gm = window.gameManager;
          const manager = gm.threeSceneManager;
          const world = gm.campaignWorld;
          const directions = {
            north: { x: 0, z: -1 },
            east: { x: 1, z: 0 },
            south: { x: 0, z: 1 },
            west: { x: -1, z: 0 },
          };
          const check = (windowId, point, direction) => {
            manager.camera.position.set(
              point.x + 1.8 * direction.x,
              point.y + 0.3,
              point.z + 1.8 * direction.z
            );
            manager.camera.lookAt(point);
            manager.camera.updateMatrixWorld(true);
            manager._boundaryWallCutaway?.update(manager.camera);
            const target = point.clone();
            const projected = point.project(manager.camera);
            const rect = manager.canvas.getBoundingClientRect();
            const x = rect.left + ((projected.x + 1) * rect.width) / 2;
            const y = rect.top + ((1 - projected.y) * rect.height) / 2;
            const picked = gm.pickingService.pickConnectionSync(x, y)?.connection.id;
            if (picked === windowId) return [];
            const meshes = [];
            manager.scene.traverseVisible((object) => {
              if (!object.isMesh || object.userData.accessHitTarget) return;
              for (let ancestor = object; ancestor; ancestor = ancestor.parent)
                if (
                  ['TerrainMesh', 'MapInteriorWalls', 'MapProjectionTerrain', 'MapDoors'].includes(
                    ancestor.name
                  ) ||
                  ancestor.name.startsWith('Placeables:')
                ) {
                  meshes.push(object);
                  break;
                }
            });
            const obstruction = gm.pickingService._raycaster.intersectObjects(meshes, false)[0];
            return [
              {
                mapId: id,
                windowId,
                picked: picked || null,
                obstruction: obstruction?.object.name || null,
                target: target.toArray(),
                obstructionPoint: obstruction?.point.toArray() || null,
              },
            ];
          };
          const mapped = world
            .getLogicalPassages(id)
            .filter(({ kind }) => kind === 'window')
            .flatMap((passage) => {
              const end = passage.ends.find(({ mapId }) => mapId === id);
              const marker = manager.scene.getObjectByName(
                `LogicalPassageOpeningHit:${passage.id}`
              );
              if (!marker) return [{ mapId: id, windowId: passage.id, reason: 'missing target' }];
              manager.scene.updateMatrixWorld(true);
              const point = new manager.three.Vector3().setFromMatrixPosition(marker.matrixWorld);
              const direction = directions[end.side];
              return check(passage.id, point, { x: -direction.x, z: -direction.z });
            });
          const { connectionFeatureBounds } =
            await import('/src/campaigns/CampaignConnectionGeometry.js');
          const physical = world
            .getConnections(id)
            .filter(({ kind, building }) => kind === 'window' && building?.kind === 'window')
            .flatMap((connection) => {
              const bounds = connectionFeatureBounds(world, connection, {
                mapId: id,
                geometry: gm.terrainEngine.geometry,
              })[0];
              const a = world.toMapPosition(id, bounds.min);
              const b = world.toMapPosition(id, bounds.max);
              const low = Object.fromEntries(
                ['x', 'y', 'z'].map((axis) => [axis, Math.min(a[axis], b[axis])])
              );
              const high = Object.fromEntries(
                ['x', 'y', 'z'].map((axis) => [axis, Math.max(a[axis], b[axis])])
              );
              const normal = high.x - low.x < high.z - low.z ? 'x' : 'z';
              const end = connection.ends.find(({ mapId }) => mapId === id);
              const unit = world.getMap(id).grid.tileWorldSize / 5;
              const sign = Math.sign(
                end.positionFeet[normal] * unit - (low[normal] + high[normal]) / 2
              );
              const marker = manager.scene.getObjectByName(
                `PhysicalWindowOpeningHit:${connection.id}`
              );
              manager.scene.updateMatrixWorld(true);
              const point = marker
                ? new manager.three.Vector3().setFromMatrixPosition(marker.matrixWorld)
                : new manager.three.Vector3(
                    (low.x + high.x) / 2,
                    (low.y + high.y) / 2,
                    (low.z + high.z) / 2
                  );
              if (!marker) point[normal] = sign < 0 ? low[normal] : high[normal];
              const direction = normal === 'x' ? { x: sign, z: 0 } : { x: 0, z: sign };
              return check(connection.id, point, direction);
            });
          return [...mapped, ...physical];
        }, mapId))
      );
    }
    expect(unpickable, 'every mapped window is clickable from each corresponding location').toEqual(
      []
    );
  } finally {
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the large barn gables cover both ends up to the roof', async ({ page }) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(240000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-barn-gables-'));
  let protectedHost;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Barn roof fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const barnId = await page.evaluate(async () => {
      const { generateHearthfoldLandmarkShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldLandmarkShowcase(window.gameManager);
      return window.gameManager.campaignWorld
        .getMap(window.gameManager.campaignMapId)
        .terrain.geometry.structures.find(({ name }) => name === 'Hearthfold Barn').id;
    });
    await page.waitForFunction(
      (id) =>
        window.gameManager.threeSceneManager.scene
          .getObjectByName('ConstructionAssets')
          ?.userData.replacements.some(({ structureId }) => structureId === id),
      barnId,
      { timeout: 60000 }
    );
    const evidence = await page.evaluate((id) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const barn = gm.campaignWorld
        .getMap(gm.campaignMapId)
        .terrain.geometry.structures.find((entry) => entry.id === id);
      const assets = manager.scene.getObjectByName('ConstructionAssets');
      manager.scene.updateMatrixWorld(true);
      const gables = assets.children
        .filter((child) => child.userData.structureId === id && child.name.includes('gable'))
        .map((child) => {
          const bounds = new manager.three.Box3().setFromObject(child);
          return { minZ: bounds.min.z, maxZ: bounds.max.z, top: bounds.max.y };
        });
      const unit = gm.spatial.tileWorldSize / 5;
      return {
        gables,
        minZ: (barn.zFeet - barn.widthFeet / 2) * unit,
        maxZ: (barn.zFeet + barn.widthFeet / 2) * unit,
        ridge: (barn.baseFeet + barn.heightFeet + barn.building.roofRiseFeet) * unit,
      };
    }, barnId);
    expect(evidence.gables).toHaveLength(2);
    for (const gable of evidence.gables) {
      expect(gable.minZ).toBeLessThanOrEqual(evidence.minZ + 0.2);
      expect(gable.maxZ).toBeGreaterThanOrEqual(evidence.maxZ - 0.2);
      expect(gable.top).toBeGreaterThanOrEqual(evidence.ridge - 0.2);
    }
  } finally {
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native merchant, barn and chapel are playable for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-landmarks-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });

    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold landmark fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const showcase = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldLandmarkShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldLandmarkShowcase(gm);
      const world = gm.campaignWorld,
        owner = world.getMap(gm.campaignMapId);
      const library = gm.characterServices.library;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const cases = [];
      for (const [index, building] of owner.terrain.geometry.structures.entries()) {
        const door = world
          .getConnections()
          .find(
            ({ building: feature }) =>
              feature?.structureId === building.id && feature.kind === 'entry'
          );
        const outside = door.ends.find((end) => end.mapId === owner.id);
        const inside = door.ends.find((end) => end.mapId !== owner.id);
        const outerStep = owner.terrain.geometry.volumes.find(
          ({ id }) => id === `${building.id}-native-chapel-step-outer`
        );
        const gridY = outerStep
          ? Math.ceil((outerStep.bounds.max.z - 1.9) / 5)
          : Math.floor((outside.positionFeet.z + 1) / 5);
        const characterId = await library.create(`Landmark visitor ${index + 1}`);
        await library.flush();
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(outside.positionFeet.x / 5),
          gridY,
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        cases.push({
          structureId: building.id,
          floorId: inside.mapId,
          doorId: door.id,
          entryKind: door.kind,
          characterId,
          tokenId: token.id,
        });
      }
      const stairs = world
        .getConnections()
        .find(
          ({ building }) =>
            building?.structureId === cases[0].structureId && building.kind === 'stairs'
        );
      await gm.sceneAutosave.flush();
      return { exteriorId: owner.id, cases, stairsId: stairs.id, upperId: stairs.ends[1].mapId };
    });
    await page.evaluate(() => {
      const gm = window.gameManager,
        manager = gm.threeSceneManager;
      const map = gm.campaignWorld.getMap(gm.campaignMapId);
      const target = new manager.three.Vector3(map.grid.cols / 2, 1, map.grid.rows / 2);
      manager.camera.position.set(target.x - 12, 19, target.z + 25);
      manager.camera.lookAt(target);
      manager.camera.updateMatrixWorld(true);
      manager.scene.updateMatrixWorld(true);
      manager.renderer.render(manager.scene, manager.camera);
    });
    await page.screenshot({ path: testInfo.outputPath('landmarks-overview.png') });
    const invitation = await page.evaluate(async (cases) => {
      const gm = window.gameManager;
      const store = gm.characterServices.library.store;
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Landmark player' },
      ]);
      for (const { characterId } of cases)
        await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite;
    }, showcase.cases);
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    const expected = [
      {
        name: 'merchant',
        wall: 'hearthfold-village-shop-door-wall',
        furniture: 'hearthfold-merchant-apples',
      },
      {
        name: 'barn',
        wall: 'hearthfold-carpenter-barn-wall',
        furniture: 'hearthfold-barn-hay-bale',
      },
      {
        name: 'chapel',
        wall: 'hearthfold-chapel-door-frame',
        furniture: 'hearthfold-chapel-altar',
      },
    ];
    for (const [index, current] of showcase.cases.entries()) {
      await page.evaluate(
        async ({ exteriorId, tokenId }) => {
          const gm = window.gameManager;
          if (gm.campaignMapId !== exteriorId) {
            const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
            await changeCampaignView(gm, { mapId: exteriorId });
          }
          await gm.token3DAdapter.setSelectedToken(
            gm.placedTokens.find(({ id }) => id === tokenId)
          );
        },
        { exteriorId: showcase.exteriorId, tokenId: current.tokenId }
      );
      await page.waitForFunction(
        ({ structureId, wall }) =>
          window.gameManager.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${wall}`),
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      let point = await projectedBuildingDoor(page, current.doorId);
      expect(point.connectionId).toBe(current.doorId);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-exterior.png`) });
      await page.mouse.click(point.x, point.y);
      const traversal = page.getByRole('dialog', { name: 'Traversal options' });
      const action = current.entryKind === 'opening' ? /^Go through/ : /^Enter/;
      if (current.entryKind === 'door') {
        await traversal.getByRole('button', { name: 'Open door' }).click();
        if (!(await traversal.getByRole('button', { name: action }).isEnabled())) {
          await traversal.getByRole('button', { name: 'Cancel' }).click();
          point = await projectedBuildingDoor(page, current.doorId);
          await page.mouse.click(point.x, point.y);
        }
      }
      await expect(
        traversal.getByRole('button', { name: action }),
        `${expected[index].name}: ${await traversal.innerText()}`
      ).toBeEnabled({ timeout: 60000 });
      await traversal.getByRole('button', { name: action }).click();
      await page.waitForFunction(
        ({ floorId, tokenId }) =>
          window.gameManager.campaignMapId === floorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === floorId
          ),
        current,
        { timeout: 60000 }
      );
      await page.waitForFunction(
        ({ structureId, wall, furniture }) => {
          const gm = window.gameManager;
          const native = gm.threeSceneManager.scene
            .getObjectByName('ConstructionAssets')
            ?.getObjectByName(`ConstructionAsset:${structureId}:${wall}`);
          const models = [...gm.placeableMeshPool._metadata.values()].flatMap((entries) =>
            [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return native && models.includes(furniture);
        },
        { structureId: current.structureId, ...expected[index] },
        { timeout: 60000 }
      );
      await viewBuildingInteriorFromAbove(page);
      await page.screenshot({ path: testInfo.outputPath(`${expected[index].name}-interior.png`) });
      if (expected[index].name === 'barn')
        expect(
          await inspectBuildingPaths(page, current.floorId, [
            [
              [13.67, 17.5],
              [13.67, 8],
            ],
          ])
        ).toEqual([true]);
      if (expected[index].name === 'chapel')
        expect(
          await inspectBuildingPaths(page, current.floorId, [
            [
              [6.67, 23.5],
              [6.67, 13.33],
              [17, 13.33],
            ],
          ])
        ).toEqual([true]);
      await page.evaluate(() => window.gameManager.sceneAutosave.flush());
      if (index === 0) {
        await openPlayerPage(
          player,
          `${url}/player.html#invite=${encodeURIComponent(invitation.invite)}`
        );
        await player.getByRole('tab', { name: /Settings/ }).click();
      }
      await player.getByLabel('Active character', { exact: true }).selectOption(current.tokenId);
      await player.waitForFunction(
        ({ floorId, wall, furniture }) => {
          const gm = window.gameManager;
          const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap(
            (entries) => [...entries.values()].map(({ source }) => source?.modelKey)
          );
          return (
            gm?.campaignMapId === floorId && models.includes(wall) && models.includes(furniture)
          );
        },
        { floorId: current.floorId, ...expected[index] },
        { timeout: 60000 }
      );
      if (expected[index].name === 'chapel') {
        await player.waitForFunction(
          () =>
            [...window.gameManager.placeableMeshPool._metadata.values()].some((entries) =>
              [...entries.values()].some(
                ({ source }) => source?.modelKey === 'hearthfold-chapel-rose-gable-wall'
              )
            ),
          null,
          { timeout: 60000 }
        );
        await expect(player.getByText('Opening your authorized map. Please wait...')).toBeHidden({
          timeout: 60000,
        });
        await player.waitForFunction(
          () =>
            !!window.gameManager.threeSceneManager.scene.getObjectByName(
              'HearthfoldChapelFloorSurfaces'
            ),
          null,
          { timeout: 15000 }
        );
        await viewBuildingInteriorFromAbove(player);
        await player.screenshot({ path: testInfo.outputPath('chapel-player.png') });
      }
    }

    const visitor = await page.evaluate(
      async ({ floorId, stairsId, invitationId }) => {
        const gm = window.gameManager;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: floorId });
        const stairs = gm.campaignWorld.getConnections().find(({ id }) => id === stairsId);
        const end = stairs.ends.find((entry) => entry.mapId === floorId).positionFeet;
        const library = gm.characterServices.library;
        const characterId = await library.create('Merchant stair visitor');
        await library.flush();
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { token } = await placeSavedCharacter(
          gm,
          characterId,
          Math.floor(end.x / 5) + 1,
          Math.floor(end.z / 5),
          { appearance: 'mannequin' }
        );
        await token.__threeMeshPromise;
        await gm.token3DAdapter.setSelectedToken(token);
        await gm.sceneAutosave.flush();
        await library.store.sessionCall('assignCharacter', [
          gm.campaign.id,
          invitationId,
          characterId,
          true,
        ]);
        return { tokenId: token.id };
      },
      {
        floorId: showcase.cases[0].floorId,
        stairsId: showcase.stairsId,
        invitationId: invitation.id,
      }
    );
    await player.getByLabel('Active character', { exact: true }).selectOption(visitor.tokenId);
    await player.waitForFunction(
      (floorId) => window.gameManager?.campaignMapId === floorId,
      showcase.cases[0].floorId,
      { timeout: 60000 }
    );
    const up = await projectedBuildingStair(page, showcase.stairsId, false, true);
    expect(up.connectionId).toBe(showcase.stairsId);
    await page.mouse.click(up.x, up.y);
    const stairs = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(
      stairs.getByRole('button', { name: /^Use stairs/ }),
      `merchant stairs: ${await stairs.innerText()}`
    ).toBeEnabled();
    await stairs.getByRole('button', { name: /^Use stairs/ }).click();
    await page.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager.campaignMapId === upperId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      { upperId: showcase.upperId, tokenId: visitor.tokenId },
      { timeout: 60000 }
    );
    await player.waitForFunction(
      (upperId) => {
        const gm = window.gameManager;
        const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap((entries) =>
          [...entries.values()].map(({ source }) => source?.modelKey)
        );
        return (
          gm?.campaignMapId === upperId &&
          models.includes('hearthfold-townhouse-double-bed') &&
          models.includes('hearthfold-townhouse-straight-stairs')
        );
      },
      showcase.upperId,
      { timeout: 60000 }
    );
    await viewBuildingInteriorFromAbove(page);
    await page.screenshot({ path: testInfo.outputPath('merchant-upper.png') });
    expect(
      await inspectBuildingPaths(page, showcase.upperId, [
        [
          [10.5, 14.5],
          [21, 14.5],
        ],
      ])
    ).toEqual([true]);
    const supportedFurniture = await page.evaluate((mapId) => {
      const world = window.gameManager.campaignWorld,
        map = world.getMap(mapId);
      const geometry = world.getMapGeometry(mapId),
        unit = map.grid.tileWorldSize / 5;
      return map.terrain.coverBounds.every(({ min, max }) => {
        const margin = 0.02 * unit;
        return [min.x + margin, max.x - margin].every((x) =>
          [min.z + margin, max.z - margin].every(
            (z) => geometry.findSupport(x / unit, z / unit, { belowFeet: 0.01 })?.heightFeet === 0
          )
        );
      });
    }, showcase.upperId);
    expect(supportedFurniture).toBe(true);
    const down = await projectedBuildingStair(player, showcase.stairsId, true, true);
    expect(down.connectionId).toBe(showcase.stairsId);
    await player.mouse.click(down.x, down.y);
    const playerStairs = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerStairs.getByRole('button', { name: /^Use stairs/ })).toBeEnabled();
    await playerStairs.getByRole('button', { name: /^Use stairs/ }).click();
    await player.waitForFunction(
      (floorId) => window.gameManager?.campaignMapId === floorId,
      showcase.cases[0].floorId,
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, page);
    await playerContext.close();
    playerContext = null;
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold landmark fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    const restored = await page.evaluate(({ exteriorId, upperId }) => {
      const world = window.gameManager.campaignWorld;
      return {
        buildings: world.getMap(exteriorId).terrain.geometry.structures.length,
        upper: world.getMap(upperId).terrain.placeables.map(({ modelKey }) => modelKey),
      };
    }, showcase);
    expect(restored.buildings).toBe(3);
    expect(restored.upper).toContain('hearthfold-townhouse-double-bed');
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('the native open smithy has usable entrances and a roofless workshop for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(300000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-smithy-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold smithy fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldSmithyShowcase } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldSmithyShowcase(gm);
      const world = gm.campaignWorld;
      const owner = world.getMap(gm.campaignMapId);
      const smithy = owner.terrain.geometry.structures.find(
        ({ appearance }) => appearance.kit === 'hearthfold-smithy-v1'
      );
      const entries = world
        .getConnections()
        .filter(({ building }) => building?.structureId === smithy.id && building.kind === 'entry');
      const routes = entries.map((entry) =>
        entry.ends.map((end, index) => {
          const map = world.getMap(end.mapId);
          const point = end.positionFeet;
          return (
            world.planConnection(entry.id, end.mapId, {
              x: (point.x * map.grid.tileWorldSize) / 5,
              y: (point.y * map.grid.tileWorldSize) / 5,
              z: (point.z * map.grid.tileWorldSize) / 5,
            }).targetMapId === entry.ends[1 - index].mapId
          );
        })
      );
      const library = gm.characterServices.library;
      const characterId = await library.create('Smithy visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(
        gm,
        characterId,
        Math.floor(entries[0].ends[0].positionFeet.x / 5),
        Math.floor((smithy.zFeet + smithy.widthFeet / 2 + 5) / 5),
        { appearance: 'mannequin' }
      );
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      const invite = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Smithy player' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        invite.id,
        characterId,
        true,
      ]);
      return {
        structureId: smithy.id,
        exteriorId: owner.id,
        floorId: entries[0].ends[1].mapId,
        entryId: entries[0].id,
        entries: entries.map(({ kind }) => kind),
        routes,
        invitation: invite.invite,
        tokenId: token.id,
      };
    });
    expect(fixture.entries).toEqual(['opening', 'opening']);
    expect(fixture.routes).toEqual([
      [true, true],
      [true, true],
    ]);
    await page.waitForFunction(
      (structureId) => {
        const assets =
          window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets');
        return (
          assets?.getObjectByName(`ConstructionAsset:${structureId}:hearthfold-smithy-base`) &&
          assets?.getObjectByName(`ConstructionAsset:${structureId}:hearthfold-smithy-roof`) &&
          assets?.getObjectByName(
            `ConstructionAsset:${structureId}:hearthfold-smithy-quench-trough`
          )
        );
      },
      fixture.structureId,
      { timeout: 60000 }
    );
    await page.screenshot({ path: testInfo.outputPath('smithy-exterior.png') });
    const entry = await projectedBuildingDoor(page, fixture.entryId);
    expect(entry.connectionId).toBe(fixture.entryId);
    await page.mouse.click(entry.x, entry.y);
    const dialog = page.getByRole('dialog', { name: 'Traversal options' });
    await expect(dialog.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await dialog.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ floorId, tokenId }) =>
        window.gameManager.campaignMapId === floorId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === floorId
        ),
      fixture,
      { timeout: 60000 }
    );
    await page.waitForFunction(
      (structureId) => {
        const scene = window.gameManager.threeSceneManager.scene;
        const assets = scene.getObjectByName('ConstructionAssets');
        return (
          assets?.getObjectByName(`ConstructionAsset:${structureId}:hearthfold-smithy-base`) &&
          !assets.getObjectByName(`ConstructionAsset:${structureId}:hearthfold-smithy-roof`) &&
          scene.getObjectByName('HearthfoldSmithyFixtureSurfaces')
        );
      },
      fixture.structureId,
      { timeout: 60000 }
    );
    await viewBuildingInteriorFromAbove(page);
    await page.screenshot({ path: testInfo.outputPath('smithy-interior.png') });
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(fixture.invitation)}`
    );
    await player.waitForFunction(
      (floorId) => {
        const gm = window.gameManager;
        const models = [...(gm?.placeableMeshPool?._metadata?.values() || [])].flatMap((entries) =>
          [...entries.values()].map(({ source }) => source?.modelKey)
        );
        return (
          gm?.campaignMapId === floorId &&
          models.includes('hearthfold-smithy-base') &&
          models.includes('hearthfold-smithy-quench-trough') &&
          !models.includes('hearthfold-smithy-roof') &&
          gm.threeSceneManager.scene.getObjectByName('HearthfoldSmithyFixtureSurfaces')
        );
      },
      fixture.floorId,
      { timeout: 60000 }
    );
    await viewBuildingInteriorFromAbove(player);
    await player.screenshot({ path: testInfo.outputPath('smithy-player.png') });
    const exit = await projectedBuildingDoor(player, fixture.entryId);
    expect(exit.connectionId).toBe(fixture.entryId);
    await player.mouse.click(exit.x, exit.y);
    const playerDialog = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerDialog.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await playerDialog.getByRole('button', { name: /^Go through/ }).click();
    await player.waitForFunction(
      (exteriorId) => window.gameManager?.campaignMapId === exteriorId,
      fixture.exteriorId,
      { timeout: 60000 }
    );
    await playerContext.close();
    playerContext = null;
    await page.waitForFunction(
      ({ exteriorId, tokenId }) =>
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === exteriorId
        ),
      fixture,
      { timeout: 60000 }
    );
    const east = await page.evaluate(async ({ exteriorId, structureId }) => {
      const gm = window.gameManager;
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(gm, { mapId: exteriorId });
      const world = gm.campaignWorld;
      const building = world
        .getMap(exteriorId)
        .terrain.geometry.structures.find(({ id }) => id === structureId);
      const entry = world
        .getConnections()
        .find(
          ({ building: feature }) =>
            feature?.structureId === structureId && feature.featureId === 'entry-east'
        );
      const { ConnectionUnavailableError } =
        await import('/src/campaigns/CampaignConnectionGeometry.js');
      const baseX = Math.floor(entry.ends[0].positionFeet.x / 5);
      const gridY = Math.floor((building.zFeet + building.widthFeet / 2 + 2.5) / 5);
      let gridX = null;
      for (const x of [baseX, baseX - 1, baseX + 1]) {
        try {
          world.planConnection(entry.id, exteriorId, { x: x + 0.5, y: 0, z: gridY + 0.5 });
          gridX = x;
          break;
        } catch (error) {
          if (!(error instanceof ConnectionUnavailableError)) throw error;
        }
      }
      if (gridX === null) throw new Error('The east smithy bay is unreachable from the grid');
      const library = gm.characterServices.library;
      const characterId = await library.create('Smithy east visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, gridX, gridY, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      return { entryId: entry.id, tokenId: token.id };
    }, fixture);
    const eastEntry = await projectedBuildingDoor(page, east.entryId);
    expect(eastEntry.connectionId).toBe(east.entryId);
    await page.mouse.click(eastEntry.x, eastEntry.y);
    await expect(dialog.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await dialog.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ floorId, tokenId }) =>
        window.gameManager.campaignMapId === floorId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === floorId
        ),
      { floorId: fixture.floorId, tokenId: east.tokenId },
      { timeout: 60000 }
    );
    const eastExit = await projectedBuildingDoor(page, east.entryId);
    expect(eastExit.connectionId).toBe(east.entryId);
    await page.mouse.click(eastExit.x, eastExit.y);
    await expect(dialog.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await dialog.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      (exteriorId) => window.gameManager?.campaignMapId === exteriorId,
      fixture.exteriorId,
      { timeout: 60000 }
    );
    await page.evaluate(() => window.gameManager.sceneAutosave.flush());
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold smithy fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
      timeout: 60000,
    });
    const restored = await page.evaluate(({ structureId, floorId }) => {
      const world = window.gameManager.campaignWorld;
      return {
        entrances: world
          .getConnections()
          .filter(
            ({ building }) => building?.structureId === structureId && building.kind === 'entry'
          ).length,
        fixtures: world
          .getMap(floorId)
          .terrain.geometry.volumes.filter(({ id }) => id.includes(':auto:smithy-fixture-')).length,
      };
    }, fixture);
    expect(restored).toEqual({ entrances: 2, fixtures: 7 });
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Alder Court keeps the revised hall, native archives and playable stairs after reopening', async ({
  page,
  browser,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-alder-court-'));
  const campaignName = 'Alder Court playable fixture';
  let protectedHost;
  let playerContext;
  async function signInToHost() {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    return url;
  }
  try {
    await signInToHost();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await page.evaluate(async () => {
      const { generateAlderCourtReview } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateAlderCourtReview(window.gameManager);
      await window.gameManager.placeableMeshPool.whenSettled();
    });
    const maps = page.locator('.campaign-map-controls');
    await maps.locator('summary').click();
    const movement = maps.getByLabel('Movement measurement');
    await movement.selectOption('physical');
    await expect(movement).toBeEnabled();
    await expect(movement).toHaveValue('physical');
    await maps.locator('summary').click();

    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { changeCampaignView, travelCampaignConnection } =
        await import('/src/campaigns/SceneWorld.js');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { placementPose, CharacterPlacementError } =
        await import('/src/campaigns/CharacterPlacementGeometry.js');
      const { ConnectionUnavailableError } =
        await import('/src/campaigns/CampaignConnectionGeometry.js');
      const { loadRevisedAlderCourt } = await import('/src/campaigns/HearthfoldCastleSources.js');
      const source = await loadRevisedAlderCourt();
      const shelfKey = source.models.find(
        ({ source }) => source === 'HF_Fur_Bookshelf_Full_01'
      ).modelKey;
      const world = gm.campaignWorld;
      const door = world.getConnections().find(({ name }) => name === 'Great Hall door');
      const [{ mapId: receptionId }, { mapId: hallId }] = door.ends;
      const groundId = world
        .listMaps()
        .find(({ name }) => name === 'Round library and archive intake').id;
      const stair = world.getConnections().find(({ name }) => name === 'Round library stairs');
      const upperId = stair.ends.find(({ mapId }) => mapId !== groundId).mapId;
      const library = gm.characterServices.library;
      async function placeAtApproach(connection, characterId) {
        const mapId = gm.campaignMapId;
        const { positionFeet: origin } = connection.ends.find((end) => end.mapId === mapId);
        const cells = [-1, 0, 1]
          .flatMap((dx) =>
            [-1, 0, 1].map((dz) => [Math.floor(origin.x / 5) + dx, Math.floor(origin.z / 5) + dz])
          )
          .sort(
            (a, b) =>
              Math.hypot(a[0] * 5 + 2.5 - origin.x, a[1] * 5 + 2.5 - origin.z) -
              Math.hypot(b[0] * 5 + 2.5 - origin.x, b[1] * 5 + 2.5 - origin.z)
          );
        const scene = world.save();
        const geometry = gm.terrainEngine.geometry;
        const failures = [];
        for (const [gridX, gridY] of cells) {
          try {
            const pose = placementPose(gm, scene, world, mapId, gridX, gridY, null, {
              activeGeometry: geometry,
            });
            world.planConnection(connection.id, mapId, pose.world, { geometry });
          } catch (error) {
            if (
              !(error instanceof CharacterPlacementError) &&
              !(error instanceof ConnectionUnavailableError)
            )
              throw error;
            failures.push(error.message);
            continue;
          }
          const { token } = await placeSavedCharacter(gm, characterId, gridX, gridY, {
            appearance: 'knight',
          });
          return token;
        }
        throw new Error(`${connection.name} has no actor approach: ${failures.join('; ')}`);
      }

      await changeCampaignView(gm, { mapId: receptionId });
      const { scene: renderScene } = gm.threeSceneManager;
      const leafSizes = () =>
        ['left', 'right'].map((side) => {
          const mesh = renderScene.getObjectByName(`MapDoors:${door.id}:${side}`);
          if (!mesh?.visible || !mesh.material.map)
            throw new Error(`The Great Hall door lost its native ${side} leaf`);
          mesh.geometry.computeBoundingBox();
          const { min, max } = mesh.geometry.boundingBox;
          return { x: max.x - min.x, z: max.z - min.z };
        });
      if (!leafSizes().every(({ x, z }) => x > z * 2))
        throw new Error('Both closed leaves must span the ceremonial opening');
      await changeCampaignDoor(gm, door.id, { open: true });
      if (!leafSizes().every(({ x, z }) => z > x * 2))
        throw new Error('Both native leaves must turn away from the passage when opened');
      const characterId = await library.create('Visiting archivist');
      await library.flush();
      const reader = await placeAtApproach(door, characterId);
      const departing = {
        ...gm.threeSceneManager.snapshotView(),
        yaw: -Math.PI / 2 + 0.18,
      };
      gm.threeSceneManager.restoreView(departing);
      gm.campaignView.showMap(hallId);
      gm.campaignView.setCamera({ ...departing, yaw: departing.yaw + Math.PI });
      gm.campaignView.focus(reader.id);
      const doorTravel = await travelCampaignConnection(gm, reader, door.id);
      if (gm.campaignMapId !== hallId || doorTravel.mapId !== hallId)
        throw new Error('The receiving door did not load the separate Great Hall');
      const arrival = gm.threeSceneManager.snapshotView();
      if (
        Math.abs(arrival.yaw - departing.yaw) > 0.001 ||
        Math.sin(reader.facingAngle) > -0.999 ||
        Math.hypot(arrival.target.x - reader.world.x, arrival.target.z - reader.world.z) > 0.001
      )
        throw new Error('The Great Hall did not preserve the approach view and inward facing');
      await gm.placeableMeshPool.whenSettled();
      const instances = (name) => {
        const key = source.models.find(({ source }) => source === name).modelKey;
        return gm.placeableMeshPool._metadata.get(key)?.size;
      };
      const tables = instances('HF_Cas_Table_Feast_Long_01');
      const hallLights = instances('HF_Cas_Chandelier_Iron_Ring_01');
      gm.threeSceneManager.refreshLocalLighting();
      const fixtureLights =
        gm.threeSceneManager.scene.getObjectByName('CastleFixtureLights')?.children ?? [];
      const { getHearthfoldAsset } = await import('/src/config/assets/HearthfoldAssets.js');
      const tabletop = world
        .getMapSnapshot(hallId)
        .terrain.placeables.filter(({ modelKey }) =>
          ['HF_Fur_Candle_Set_Table_Trio_01', 'HF_Fur_Candelabra_Brass_01'].includes(
            getHearthfoldAsset(modelKey)?.source
          )
        );
      const candleSets = [...gm.placeableMeshPool._metadata].flatMap(([key, entries]) => {
        const count = [...entries.values()].filter(({ source }) =>
          tabletop.some(({ modelKey }) => modelKey === source.modelKey)
        ).length;
        const mesh = gm.placeableMeshPool._groups.get(key)?.instancedMesh;
        return count ? [{ mesh, count }] : [];
      });
      if (
        candleSets.reduce((total, { count }) => total + count, 0) !== tabletop.length ||
        candleSets.some(({ mesh }) => {
          const mask = mesh?.geometry.getAttribute('hearthfoldFlame');
          if (!mask || !mesh.material.customProgramCacheKey().includes('hearthfold-candle-flame'))
            return true;
          const index = mesh.geometry.getIndex();
          let glowing = 0;
          for (let offset = 0; offset < (index?.count ?? mask.count); offset++)
            glowing += mask.getX(index?.getX(offset) ?? offset);
          return glowing !== 3 * 96 * 3;
        })
      )
        throw new Error(
          'Some tabletop candle flames are still tied to the local point-light budget'
        );
      if (
        !fixtureLights.some(
          ({ userData, position }) =>
            userData.kind === 'chandelier' && position.y > 2 * gm.spatial.tileWorldSize
        ) ||
        fixtureLights.length > 8 ||
        fixtureLights.some(({ castShadow }) => castShadow)
      )
        throw new Error('The active Great Hall did not light its measured hanging fixtures');
      const ties = world
        .getMapSnapshot(hallId)
        .terrain.geometry.volumes.filter(({ id }) => id.startsWith(`${hallId}:tie:`));
      if (ties.length !== 5 || ties.some(({ bounds }) => Math.abs(bounds.min.y - 34) > 1e-6))
        throw new Error('The Great Hall lost its measured roof clearance');
      gm.terrainRebuilder.rebuild();
      const { _boundaryWallCutaway: hallCutaway, three, camera } = gm.threeSceneManager;
      if (!hallCutaway?.hidden.some(Boolean))
        throw new Error('The Great Hall foreground walls did not use the wall cutaway');
      const huntKey = source.models.find(
        ({ source }) => source === 'HF_Cas_Tapestry_Hunt_01'
      ).modelKey;
      const hangings = hallCutaway.wallModels.find(({ key }) => key === huntKey);
      if (hangings?.instances.length !== 4)
        throw new Error('The loaded hunting tapestries did not join the room cutaway');
      const { HEARTHFOLD_CHAPEL_KIT } = await import('/src/config/assets/HearthfoldAssets.js');
      const rose = hallCutaway.wallModels.find(
        ({ key }) => key === HEARTHFOLD_CHAPEL_KIT.roseWindow
      );
      if (rose?.instances.length !== 1 || !rose.object.material.map)
        throw new Error('The native rose glass did not mount to the throne wall');
      const hallBounds = gm.terrainEngine.geometry.getVolume(`${hallId}:hall:floor`).bounds;
      const unit = gm.spatial.tileWorldSize / 5;
      const windowCenter = rose.instances[0];
      rose.object.geometry.computeBoundingBox();
      const roseBox = rose.object.geometry.boundingBox
        .clone()
        .applyMatrix4(new three.Matrix4().fromArray(rose.original, windowCenter.index * 16));
      if (
        Math.abs(
          roseBox.getCenter(new three.Vector3()).x / unit -
            (hallBounds.min.x + hallBounds.max.x) / 2
        ) > 0.02 ||
        roseBox.max.x - roseBox.min.x < 11 * unit ||
        roseBox.max.y / unit > 34 ||
        Math.abs(roseBox.min.z / unit - (hallBounds.max.z - 0.5)) > 0.25
      )
        throw new Error('The rose window did not fit flush above the throne');
      const middle = new three.Vector3(
        ((hallBounds.min.x + hallBounds.max.x) / 2) * unit,
        0,
        (hallBounds.min.z + (hallBounds.max.z - hallBounds.min.z) * 0.55) * unit
      );
      const halfWidth = ((hallBounds.max.x - hallBounds.min.x) / 2) * unit;
      const orbit = new three.OrthographicCamera(
        -22 * unit * 5,
        22 * unit * 5,
        22 * unit * 5,
        -22 * unit * 5,
        0.1,
        halfWidth * 12
      );
      const matrix = new three.Matrix4();
      try {
        for (const side of [-1, 1]) {
          orbit.position.set(middle.x + side * halfWidth * 3, halfWidth * 2, middle.z);
          orbit.lookAt(middle);
          hallCutaway.update(orbit);
          const direction = new three.Vector3(-side, 0, 0);
          const origin = middle.clone().addScaledVector(direction, -halfWidth * 1.1);
          origin.y = 5 * unit;
          const firstWall = new three.Raycaster(origin, direction).intersectObject(
            hallCutaway.mesh
          )[0];
          if (!firstWall || Math.sign(firstWall.point.x - middle.x) !== -side)
            throw new Error('Orbiting did not hide only the hall wall in front of the camera');
          for (const { index, position } of hangings.instances) {
            hangings.object.getMatrixAt(index, matrix);
            if ((matrix.determinant() === 0) !== (Math.sign(position.x - middle.x) === side))
              throw new Error('A tapestry did not follow its own wall during the cutaway');
          }
        }
      } finally {
        hallCutaway.update(camera);
      }
      await changeCampaignView(gm, { mapId: groundId });
      await gm.placeableMeshPool.whenSettled();
      const projectionScene = gm.threeSceneManager.scene;
      if (
        ['MapProjectionTerrain', 'MapInteriorWalls'].some(
          (name) => projectionScene.getObjectByName(name)?.visible
        )
      )
        throw new Error('Other floors are still projected over the active archive');
      const shelves = [...gm.placeableMeshPool._metadata.get(shelfKey).values()].filter(
        ({ source }) => source?.modelKey === shelfKey
      ).length;
      const token = await placeAtApproach(stair, characterId);
      if (reader.id !== token.id) throw new Error('The approach did not preserve the same sprite');
      const ascent = await travelCampaignConnection(gm, token, stair.id);
      if (gm.campaignMapId !== upperId || ascent.mapId !== upperId)
        throw new Error('The archivist did not reach the upper library');
      await gm.placeableMeshPool.whenSettled();
      const stairRelief = gm.threeSceneManager.scene.getObjectByName(
        `MapInteriorWalls:${groundId}:stairs`
      );
      if (!stairRelief?.visible || !stairRelief.geometry.getAttribute('position').count)
        throw new Error('The separate upper library lost the real stairwell treads');
      await gm.sceneAutosave.flush();
      const invite = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Alder Court player' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        invite.id,
        characterId,
        true,
      ]);
      const porchDoor = world
        .getConnections()
        .find(({ name }) => name === 'Receiving & waiting door');
      const porchId = porchDoor.ends[0].mapId;
      await changeCampaignView(gm, { mapId: porchId });
      await changeCampaignDoor(gm, porchDoor.id, { open: true });
      const guestId = await library.create('Visiting envoy');
      await library.flush();
      const envoy = await placeAtApproach(porchDoor, guestId);
      await changeCampaignDoor(gm, porchDoor.id, { open: false });
      const guestInvite = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Alder Court visitor' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        guestInvite.id,
        guestId,
        true,
      ]);
      await changeCampaignView(gm, { focusTokenId: token.id });
      await gm.sceneAutosave.flush();
      return {
        groundId,
        upperId,
        porchId,
        receptionId,
        hallId,
        porchDoorId: porchDoor.id,
        envoyId: envoy.id,
        guestId,
        guestInvitation: guestInvite.invite,
        tokenId: token.id,
        upstairs: { ...token.world },
        doorId: door.id,
        stairId: stair.id,
        shelves,
        shelfKey,
        tables,
        hallLights,
        invitation: invite.invite,
      };
    });
    expect(fixture.shelves).toBe(60);
    expect(fixture.tables).toBe(8);
    expect(fixture.hallLights).toBe(4);
    await stopFixtureHost(protectedHost);
    const url = await signInToHost();
    await picker
      .locator('article', { hasText: campaignName })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const restored = await page.evaluate(({ tokenId, doorId }) => {
      const gm = window.gameManager;
      const scene = gm.campaignWorld.save();
      return {
        mapId: gm.campaignMapId,
        actor: scene.creatures.find(({ id }) => id === tokenId),
        open: scene.connections.find(({ id }) => id === doorId)?.open,
        walking: gm.campaignWorld.getMovementRules().walking,
      };
    }, fixture);
    expect(restored).toMatchObject({
      mapId: fixture.upperId,
      actor: { mapId: fixture.upperId },
      open: true,
      walking: 'physical',
    });
    for (const axis of ['x', 'y', 'z'])
      expect(restored.actor.pose.world[axis]).toBeCloseTo(fixture.upstairs[axis], 7);

    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${url}/player.html#invite=${encodeURIComponent(fixture.invitation)}`
    );
    await player.waitForFunction(
      ({ upperId, tokenId, shelfKey }) => {
        const gm = window.gameManager;
        return (
          gm.campaignMapId === upperId &&
          gm.placedTokens.some(({ id }) => id === tokenId) &&
          gm.placeableMeshPool._metadata.get(shelfKey)?.size >= 24
        );
      },
      fixture,
      { timeout: 60000 }
    );
    expect(
      await player.evaluate(
        (id) =>
          window.gameManager.threeSceneManager.scene.getObjectByName(`LogicalPassage:${id}`) !==
          undefined,
        fixture.stairId
      )
    ).toBe(false);
    await clickLogicalStair(player, fixture.stairId);
    const useStairs = player
      .getByRole('dialog', { name: 'Traversal options' })
      .getByRole('button', { name: /^Use stairs/ });
    await expect(useStairs).toBeEnabled();
    await useStairs.click();
    await player.waitForFunction(
      ({ groundId, tokenId }) => {
        const gm = window.gameManager;
        return (
          gm.campaignMapId === groundId &&
          gm.placedTokens.some(({ id, mapId }) => id === tokenId && mapId === groundId)
        );
      },
      fixture,
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, page);
    await expectNoSceneErrors(player);
    await playerContext.close();
    playerContext = await createBrowserContext(browser);
    const visitor = await playerContext.newPage();
    await openPlayerPage(
      visitor,
      `${url}/player.html#invite=${encodeURIComponent(fixture.guestInvitation)}`
    );
    const beforeOpening = await visitor.evaluate(({ porchDoorId }) => {
      const gm = window.gameManager;
      return {
        maps: gm.campaignWorld.listMaps().map(({ id }) => id),
        hit: !!gm.threeSceneManager.scene.getObjectByName(
          `LogicalPassageOpeningHit:${porchDoorId}`
        ),
      };
    }, fixture);
    expect(beforeOpening).toEqual({ maps: [fixture.porchId], hit: true });
    await visitor.evaluate((id) => {
      window.gameManager.playerApplication.traversalPopup.open(id, { clientX: 350, clientY: 300 });
    }, fixture.porchDoorId);
    const localDoor = visitor.getByRole('dialog', { name: 'Traversal options' });
    await localDoor.getByRole('button', { name: 'Open door', exact: true }).click();
    const enter = localDoor.getByRole('button', { name: /^(Enter|Go through)/ });
    await expect(enter).toBeEnabled();
    await enter.click();
    await visitor.waitForFunction(
      ({ receptionId, envoyId }) =>
        window.gameManager.campaignMapId === receptionId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === envoyId && mapId === receptionId
        ),
      fixture
    );
    await waitForPlayerCheckpoint(visitor, page);
    await page.evaluate(async ({ doorId, envoyId, guestId, receptionId }) => {
      const gm = window.gameManager;
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      await changeCampaignDoor(gm, doorId, { open: false });
      await changeCampaignView(gm, { mapId: receptionId, focusTokenId: envoyId });
      const door = gm.campaignWorld.getConnections().find(({ id }) => id === doorId);
      const { positionFeet } = door.ends.find(({ mapId }) => mapId === receptionId);
      await placeSavedCharacter(
        gm,
        guestId,
        Math.floor(positionFeet.x / 5),
        Math.floor(positionFeet.z / 5),
        { appearance: 'knight' }
      );
      await gm.sceneAutosave.flush();
    }, fixture);
    await visitor.waitForFunction(({ doorId, envoyId, hallId, receptionId }) => {
      const gm = window.gameManager;
      const actor = gm.placedTokens.find(({ id }) => id === envoyId);
      if (
        !actor ||
        gm.campaignMapId !== receptionId ||
        gm.campaignWorld.listMaps().some(({ id }) => id === hallId)
      )
        return false;
      const door = gm.campaignWorld.getLogicalPassages(receptionId).find(({ id }) => id === doorId);
      return (
        door?.open === false &&
        Math.abs(actor.world.z - (door.pointFeet.z * gm.spatial.tileWorldSize) / 5) <=
          gm.spatial.tileWorldSize &&
        ['left', 'right'].every(
          (side) =>
            gm.threeSceneManager.scene.getObjectByName(`MapDoors:${doorId}:${side}`)?.visible
        )
      );
    }, fixture);
    await visitor.evaluate((id) => {
      window.gameManager.playerApplication.traversalPopup.open(id, { clientX: 350, clientY: 300 });
    }, fixture.doorId);
    await localDoor.getByRole('button', { name: 'Open door', exact: true }).click();
    await localDoor.getByRole('button', { name: /^(Enter|Go through)/ }).click();
    await visitor.waitForFunction(({ doorId, hallId }) => {
      const gm = window.gameManager;
      return (
        gm.campaignMapId === hallId &&
        ['left', 'right'].every(
          (side) =>
            gm.threeSceneManager.scene.getObjectByName(`MapDoors:${doorId}:${side}`)?.visible
        )
      );
    }, fixture);
    await expectNoSceneErrors(visitor);
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

async function checkCourtyardExit(client, exitYaw = -Math.PI / 2) {
  await client.evaluate(async (yaw) => {
    const gm = window.gameManager;
    await gm.placeableMeshPool.whenSettled();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { camera, scene, three } = gm.threeSceneManager;
    const target = gm.threeSceneManager.getCameraTarget();
    const tile = gm.spatial.tileWorldSize;
    const meshes = [];
    scene.updateMatrixWorld(true);
    scene.traverseVisible((object) => {
      if (
        object.isMesh &&
        object.material.visible !== false &&
        object.material.colorWrite !== false &&
        object.material.opacity !== 0
      )
        meshes.push(object);
    });
    // Probe the arriving sprite and the upper doorway behind it. Neither
    // the slate/soffit nor the opposite gate towers may cover the landing.
    for (const [x, y, z] of [
      [0, 0.2, 0],
      [0, 0.6, 0],
      [0, 1, 0],
      [-0.5, 1.5, 0.4],
      [0.5, 1.5, 0.4],
      [0, 1.9, 0.4],
    ]) {
      const c = Math.cos(yaw),
        s = Math.sin(yaw);
      const point = new three.Vector3(-x * s - z * c, y, x * c - z * s)
        .multiplyScalar(tile)
        .add(target);
      const ndc = point.clone().project(camera);
      if (Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z)) >= 1)
        throw new Error('The exit framing cropped the sprite or the doorway');
      const delta = point.sub(camera.position);
      const far = delta.length() - 0.35 * tile;
      const ray = new three.Raycaster(camera.position, delta.normalize(), camera.near, far);
      const hit = ray.intersectObjects(meshes, false)[0];
      if (hit) throw new Error(`The exit view is blocked by ${hit.object.name || hit.object.type}`);
    }
  }, exitYaw);
}

async function exerciseNativeGate(page, gateId) {
  const gates = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { ALDER_GATE, ALDER_GATE_MODEL, alderGateFrame } =
      await import('/src/campaigns/HearthfoldAlderFittings.js');
    return gm.campaignWorld
      .getConnections(gm.campaignMapId)
      .filter(({ doorProfile }) => doorProfile === ALDER_GATE)
      .map((door) => ({
        id: door.id,
        open: door.open,
        angle: alderGateFrame(door).angleRadians,
        model: `ConstructionAsset:${door.id}:${ALDER_GATE_MODEL}`,
      }));
  });
  const gate = gateId ? gates.find(({ id }) => id === gateId) : gates[0];
  await page.waitForFunction((gates) => {
    const scene = window.gameManager.threeSceneManager.scene;
    return gates.every(
      ({ id, model }) =>
        !!scene.getObjectByName(model) && !!scene.getObjectByName(`LogicalDoorControlHit:${id}`)
    );
  }, gates);
  const leverPoint = await page.evaluate(({ id, angle }) => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const target = manager.scene.getObjectByName(`LogicalDoorControlHit:${id}`).position.clone();
    // Stand on the protected approach. A longer ray starts inside the
    // neighbouring building on the Orchard side of the ward.
    manager.camera.position.set(
      target.x + 2 * Math.sin(angle),
      target.y + 1,
      target.z + 2 * Math.cos(angle)
    );
    manager.camera.lookAt(target);
    manager.camera.updateMatrixWorld(true);
    manager.scene.updateMatrixWorld(true);
    const rect = manager.canvas.getBoundingClientRect();
    const projected = target.project(manager.camera);
    const x = rect.left + ((projected.x + 1) * rect.width) / 2;
    const y = rect.top + ((1 - projected.y) * rect.height) / 2;
    const hit = gm.pickingService.pickConnectionSync(x, y);
    if (hit?.connection.id !== id || !hit.controlOnly)
      throw new Error('The gate lever is not selectable');
    return { x, y };
  }, gate);
  const waitForGates = (open) =>
    page.waitForFunction(
      async (gates) => {
        const { ALDER_GRATE_FIT } =
          await import('/src/config/assets/HearthfoldAlderTurretAssets.js');
        const gm = window.gameManager;
        const unit = gm.spatial.tileWorldSize / 5 / 0.3;
        const doors = gm.campaignWorld.getConnections(gm.campaignMapId);
        return (
          !gm.campaignViewBusy &&
          gates.every(({ id, model, open }) => {
            const { sill, rise, beam, roof } = /:(spire|minster)-exterior:/.test(id)
              ? { sill: 0.012, rise: 4.038, beam: 4.422, roof: 9.2 }
              : ALDER_GRATE_FIT;
            const grate = gm.threeSceneManager.scene.getObjectByName(model);
            if (!grate || doors.find((d) => d.id === id)?.open !== open) return false;
            const box = new gm.threeSceneManager.three.Box3().setFromObject(grate);
            const lift = open ? rise : 0;
            return (
              Math.abs(box.min.y / unit - sill - lift) < 0.015 &&
              Math.abs(box.max.y / unit - beam - lift) < 0.015 &&
              box.max.y < roof * unit
            );
          })
        );
      },
      gates.map((g) => (g.id === gate.id ? { ...g, open } : g))
    );
  const gateControl = page.getByRole('dialog', { name: 'Traversal options' });
  const control = (raise) =>
    gateControl.getByRole('button', { name: raise ? 'Raise gate' : 'Lower gate', exact: true });
  await page.mouse.click(leverPoint.x, leverPoint.y);
  for (const open of [!gate.open, gate.open]) {
    await control(open).click();
    await waitForGates(open);
    // Saving hides the popup and replaces its controls after the grille moves.
    await expect(control(!open)).toBeEnabled({ timeout: 30000 });
  }
  await page.keyboard.press('Escape');
  await expect(gateControl).toBeHidden();
}

test('Alder native ward reaches the wall walks and gate deck through playable turrets', async ({
  page,
  browser,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-alder-native-'));
  let protectedHost;
  let playerContext;
  try {
    const host = launchHearthfoldHost(directory);
    protectedHost = host.childProcess;
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill('Alder native exterior fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await page.evaluate(async () => {
      const { generateAlderNativeCastleReview } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateAlderNativeCastleReview(window.gameManager);
    });
    const watchRoutes = await page.evaluate(async () => {
      const world = window.gameManager.campaignWorld;
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const { planPhysicalSurfaceMovement } =
        await import('/src/entities/creatures/movement/physicalSurfaceMovement.js');
      const connections = world.getConnections();
      return world
        .listMaps()
        .filter(({ name }) => name.endsWith(' - guardroom'))
        .map(({ id, name }) => {
          const map = world.getMapSnapshot(id);
          const door = connections.find((entry) => entry.id === `${id}:door:ward`);
          const stair = connections.find(
            ({ kind, ends }) => kind === 'stairs' && ends[0].mapId === id
          );
          const geometry = navigationGeometry({
            campaignWorld: world,
            campaignMapId: id,
            spatial: { tileWorldSize: map.grid.tileWorldSize },
            terrainEngine: { geometry: world.getMapGeometry(id) },
          });
          const points = [door.ends[1].positionFeet, stair.ends[0].positionFeet];
          const statuses = points.map(
            (start, index) =>
              planPhysicalSurfaceMovement({
                geometry,
                start,
                goal: points[1 - index],
                allowanceFeet: 30,
                mapId: id,
              }).status
          );
          return { name, stagedFixtures: map.terrain.coverBounds.length, statuses };
        });
    });
    expect(watchRoutes).toHaveLength(6);
    for (const { name, stagedFixtures, statuses } of watchRoutes) {
      expect(stagedFixtures, `${name} fixtures were not staged`).toBe(2);
      expect(statuses, `${name} must remain walkable between courtyard and stair`).toEqual([
        'complete',
        'complete',
      ]);
    }
    const browseLeaf = async (room, destination, logical, forward = 0) => {
      const entry = await page.evaluate(
        async ({ room, destination, logical, forward }) => {
          const gm = window.gameManager;
          const world = gm.campaignWorld;
          const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
          const mapId = world.listMaps().find(({ name }) => name === room).id;
          const target = world.listMaps().find(({ name }) => name === destination).id;
          await changeCampaignView(gm, { mapId });
          const doors = logical ? world.getLogicalPassages(mapId) : world.getConnections(mapId);
          const door = doors.find(
            ({ kind, ends }) => kind === 'door' && ends.some(({ mapId }) => mapId === target)
          );
          if (!door) throw new Error(`${room} has no fitted door to ${destination}`);
          if (!forward) {
            const end = door.ends.find((entry) => entry.mapId === mapId);
            if (!logical) {
              const { connectionEndpointFeet } =
                await import('/src/campaigns/CampaignConnectionGeometry.js');
              const other = door.ends.find((entry) => entry.mapId === target);
              const [here, across] = [end, other].map((e) =>
                world.toMapPosition(mapId, connectionEndpointFeet(world, e))
              );
              const dx = here.x - across.x;
              const dz = here.z - across.z;
              const distance = Math.hypot(dx, dz);
              return { id: door.id, target, offset: [dx / distance, dz / distance] };
            }
            const offset = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[end.side];
            return { id: door.id, target, offset };
          }
          const end = door.ends.find(({ mapId }) => mapId === target);
          const map = world.getMapSnapshot(target);
          const { logicalPassageEndpoint } =
            await import('/src/campaigns/CampaignLogicalPassageTravel.js');
          const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
          const landing = logical
            ? logicalPassageEndpoint(map, end).world
            : mapFeetToLocalWorld(map, end.positionFeet);
          const camera = {
            ...gm.threeSceneManager.snapshotView(),
            yaw: (-forward * Math.PI) / 2 + 0.18,
            pitch: 0.5044,
            zoom: 1.6,
            topDown: false,
          };
          gm.campaignView.showMap(target);
          gm.campaignView.setCamera({ ...camera, yaw: camera.yaw + Math.PI });
          gm.campaignView.showMap(mapId);
          gm.threeSceneManager.restoreView(camera);
          return { id: door.id, target, landing, yaw: camera.yaw, open: door.open };
        },
        { room, destination, logical, forward }
      );
      const { id, target } = entry;
      const point = await page.evaluate(
        ({ id, offset, forward }) => {
          const gm = window.gameManager;
          const manager = gm.threeSceneManager;
          const leaf =
            manager.scene.getObjectByName(`MapDoors:${id}:left`) ||
            manager.scene.getObjectByName(`MapDoors:${id}`);
          if (!leaf?.visible) throw new Error('The fitted door is not visible');
          const center = new manager.three.Box3()
            .setFromObject(leaf)
            .getCenter(new manager.three.Vector3());
          manager.camera.position
            .copy(center)
            .add(
              new manager.three.Vector3(
                forward ? 0.25 : 1.8 * offset[0],
                0.45,
                forward ? -forward * 1.8 : 1.8 * offset[1]
              )
            );
          manager.camera.lookAt(center);
          manager.camera.updateMatrixWorld(true);
          manager.scene.updateMatrixWorld(true);
          const projected = center.project(manager.camera);
          const rect = manager.canvas.getBoundingClientRect();
          const x = rect.left + ((projected.x + 1) * rect.width) / 2;
          const y = rect.top + ((1 - projected.y) * rect.height) / 2;
          return { x, y, picked: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
        },
        { id, offset: entry.offset, forward }
      );
      expect(point.picked).toBe(id);
      await page.mouse.click(point.x, point.y);
      await page
        .getByRole('dialog', { name: 'Traversal options' })
        .getByRole('button', { name: 'View area', exact: true })
        .click();
      await page.waitForFunction(
        (id) => window.gameManager.campaignMapId === id && !window.gameManager.campaignViewBusy,
        target
      );
      if (forward) {
        const arrival = await page.evaluate(
          ({ id, logical }) => {
            const gm = window.gameManager;
            const doors = logical
              ? gm.campaignWorld.getLogicalPassages()
              : gm.campaignWorld.getConnections();
            return {
              camera: gm.threeSceneManager.snapshotView(),
              open: doors.find((door) => door.id === id).open,
            };
          },
          { id, logical }
        );
        expect(arrival.camera.yaw).toBeCloseTo(
          destination === courtyard ? -Math.PI / 2 : entry.yaw,
          4
        );
        for (const axis of ['x', 'y', 'z'])
          expect(arrival.camera.target[axis]).toBeCloseTo(entry.landing[axis], 4);
        expect(arrival.open).toBe(entry.open);
        if (destination === courtyard) await checkCourtyardExit(page);
      }
    };
    await browseLeaf('Serving pantry', 'Serving hall', false);
    await page.evaluate(async () => {
      const gm = window.gameManager;
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const { planPhysicalSurfaceMovement } =
        await import('/src/entities/creatures/movement/physicalSurfaceMovement.js');
      const world = gm.campaignWorld;
      const id = gm.campaignMapId;
      const room = world.getMapSnapshot(id);
      const ends = world
        .getConnections(id)
        .map((door) => door.ends.find(({ mapId }) => mapId === id));
      const [start, goal] = ends.map(({ positionFeet }) => positionFeet);
      const geometry = navigationGeometry(gm);
      if (
        ends.length !== 2 ||
        !room.terrain.coverBounds.length ||
        planPhysicalSurfaceMovement({ geometry, start, goal, allowanceFeet: 40, mapId: id })
          .status !== 'complete'
      )
        throw new Error(
          'Serving stores must leave a walkable passage between the kitchen and pantry'
        );
      const roof = gm.terrainEngine.geometry.getVolume(`${id}:covered-service:roof`);
      for (const index of [6, 7]) {
        const wall = gm.terrainEngine.geometry.getVolume(`${id}:covered-service:wall:${index}`);
        if (!wall || !roof || wall.bounds.max.y !== roof.bounds.min.y)
          throw new Error('The enclosed serving hall must have two continuous side walls');
        const { min, max } = wall.bounds;
        const visible = gm.terrainEngine.geometry.getSolidSpansAt(
          (min.x + max.x) / 2,
          (min.z + max.z) / 2,
          ['ground', 'stairs', 'castle']
        );
        if (!visible.some(({ top }) => Math.abs(top - min.y - 2.92 / 0.3) < 1e-5))
          throw new Error('The serving walls disappeared with the roof cutaway');
      }
    });
    await browseLeaf('Great Hall', 'Round library and archive intake', false);
    const archiveAccess = await page.evaluate(async () => {
      const gm = window.gameManager;
      const world = gm.campaignWorld;
      const archive = world.getMapSnapshot(gm.campaignMapId);
      const outside = world.listMaps().find(({ id }) => id.endsWith(':alder-exterior'));
      const doors = world.getConnections(archive.id).filter(({ kind }) => kind === 'door');
      const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const { planPhysicalSurfaceMovement } =
        await import('/src/entities/creatures/movement/physicalSurfaceMovement.js');
      if (
        doors.length !== 1 ||
        world.getLogicalPassages(archive.id).some(({ kind }) => kind === 'door')
      )
        throw new Error('The archive still has an exterior door or a second entrance');
      const [door] = doors;
      if (
        !door.locked ||
        world.getConnections().find(({ id }) => id.endsWith(':alder-door:7')).locked !== true
      )
        throw new Error('The public hall can bypass the archive or pantry’s controlled entrance');
      await changeCampaignDoor(gm, door.id, { open: true, locked: false });
      for (const [index, end] of door.ends.entries()) {
        const map = world.getMapSnapshot(end.mapId);
        const plan = world.planConnection(
          door.id,
          end.mapId,
          mapFeetToLocalWorld(map, end.positionFeet)
        );
        if (plan.targetMapId !== door.ends[1 - index].mapId)
          throw new Error('The guarded archive door did not cross in both directions');
      }
      const start = door.ends[1].positionFeet;
      const geometry = navigationGeometry(gm);
      const route = planPhysicalSurfaceMovement({
        geometry,
        start,
        goal: { ...start, x: start.x - 22, z: start.z - 3 },
        allowanceFeet: 30,
        mapId: archive.id,
      });
      if (route.status !== 'complete')
        throw new Error('The intake furniture still obstructs the archive approach');
      await changeCampaignDoor(gm, door.id, { open: false, locked: true });
      const roof = world.getMapGeometry(outside.id).getVolume(`${outside.id}:covered-service:roof`);
      return { guard: door.name, coveredWidth: roof && roof.bounds.max.x - roof.bounds.min.x };
    });
    expect(archiveAccess.guard).toBe('Guarded archive door');
    expect(archiveAccess.coveredWidth).toBeGreaterThan(20);
    const publicRoute = await page.evaluate(() => {
      const world = window.gameManager.campaignWorld;
      return [...world.getLogicalPassages(), ...world.getConnections()]
        .filter(({ id }) => /:alder-door:[012]$/.test(id))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(({ ends }) => ends.map(({ mapId }) => world.getMapSnapshot(mapId).name));
    });
    expect(publicRoute).toEqual([['Alder Court - Native Exterior', 'Great Hall']]);
    const [[courtyard, hall]] = publicRoute;
    await browseLeaf(courtyard, hall, true, 1);
    await browseLeaf(hall, courtyard, true, -1);
    await browseLeaf(courtyard, 'Guard & antechamber', true, 1);
    await browseLeaf('Guard & antechamber', courtyard, true, -1);
    await browseLeaf('East wing gallery', 'Guarded household stair', false, 1);
    await browseLeaf('Guarded household stair', 'East wing gallery', false, -1);
    await browseLeaf('Upper stair room', 'Household landing', false);
    await page.evaluate(async () => {
      const gm = window.gameManager;
      const world = gm.campaignWorld;
      const { alderSingleDoorView } = await import('/src/campaigns/HearthfoldAlderFittings.js');
      const doors = world.getConnections(gm.campaignMapId).filter(({ kind }) => kind === 'door');
      if (doors.length !== 5) throw new Error('Missing a household landing door');
      for (const door of doors) {
        const leaf = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${door.id}`);
        if (!leaf?.material.map || Math.sin(alderSingleDoorView(world, door).angleRadians) > -0.999)
          throw new Error(`${door.name} is missing or hung backwards on the landing`);
      }
    });
    await browseLeaf('Household landing', 'Principal bedchamber', false);
    await browseLeaf('Principal bedchamber', 'Household landing', false);
    await browseLeaf('Household landing', 'Guest bedchamber', false);
    await browseLeaf('Guest bedchamber', 'Household landing', false);
    await browseLeaf(hall, 'Guarded household stair', false);
    await page.evaluate(async () => {
      const gm = window.gameManager;
      const { default: CampaignWorld } = await import('/src/campaigns/CampaignWorld.js');
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const { planPhysicalSurfaceMovement } =
        await import('/src/entities/creatures/movement/physicalSurfaceMovement.js');
      const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
      const library = gm.characterServices.library;
      const stairId = gm.campaignMapId;
      const prefix = stairId.slice(0, -'guarded-stair'.length);
      const hallId = `${prefix}hall`;
      const controlled = gm.campaignWorld
        .getConnections(stairId)
        .find(({ name }) => name === 'Private stair door');
      if (
        !controlled?.locked ||
        controlled.open ||
        !controlled.ends.some(({ mapId }) => mapId === hallId) ||
        !gm.threeSceneManager.scene.getObjectByName(`MapDoors:${controlled.id}`)?.material.map
      )
        throw new Error('The throne bay needs a fitted, initially locked private stair door');
      await changeCampaignDoor(gm, controlled.id, { open: true, locked: false });
      const world = CampaignWorld.fromScene(gm.campaignWorld.save(), {
        ruleset: library.ruleset,
        library,
      });
      await changeCampaignDoor(gm, controlled.id, { open: false, locked: true });
      const rooms = [
        'east-entry',
        'east-gallery',
        'guarded-stair',
        'upper-stair',
        'upper-gallery',
      ].map((id) => prefix + id);
      const physical = world.getConnections();
      const entry = world.getLogicalPassages(rooms[0]).find(({ kind }) => kind === 'door');
      const grand = world.getLogicalPassages(hallId).find(({ kind }) => kind === 'door');
      const joins = rooms
        .slice(1)
        .map((id, i) =>
          physical.find(({ ends }) =>
            [rooms[i], id].every((mapId) => ends.some((end) => end.mapId === mapId))
          )
        );
      if (joins.some((join) => !join))
        throw new Error('The original wing entry has no complete bedroom route');
      const bedroomDoors = physical.filter(
        ({ ends }) =>
          ['bedchamber', 'guest'].some((room) => ends.some((end) => end.mapId === prefix + room)) &&
          ends.some(({ mapId }) => mapId === rooms.at(-1))
      );
      if (bedroomDoors.length !== 2)
        throw new Error('Both bedrooms should open onto the household landing');
      world.setDoorState(entry.id, { open: true });
      world.setDoorState(grand.id, { open: true });
      for (const { id, kind } of [...joins, ...bedroomDoors])
        if (kind === 'door') world.setDoorState(id, { open: true });
      for (const join of [controlled, ...joins, ...bedroomDoors])
        for (const [i, end] of join.ends.entries()) {
          const map = world.getMapSnapshot(end.mapId);
          const crossing = world.planConnection(
            join.id,
            map.id,
            mapFeetToLocalWorld(map, end.positionFeet)
          );
          if (crossing.targetMapId !== join.ends[1 - i].mapId)
            throw new Error(`${join.name} is not usable in both directions`);
        }
      const principalId = `${prefix}bedchamber`;
      const principalDoor = bedroomDoors.find(({ ends }) =>
        ends.some(({ mapId }) => mapId === principalId)
      );
      const legs = [
        { id: hallId, from: [controlled], to: [grand] },
        { id: stairId, from: [joins[1]], to: [controlled] },
        ...rooms.map((id, i) => ({
          id,
          from: [i ? joins[i - 1] : entry, ...(id === stairId ? [controlled] : [])],
          to: i < joins.length ? [joins[i]] : bedroomDoors,
        })),
        { id: principalId, from: [principalDoor], to: [] },
      ];
      for (const { id, from, to } of legs) {
        const map = world.getMapSnapshot(id);
        const unit = map.grid.tileWorldSize / 5;
        const point = (join) => {
          const end = join.ends.find(({ mapId }) => mapId === id);
          if (end.positionFeet) return end.positionFeet;
          const { x, y, z } = logicalPassageEndpoint(map, end).world;
          return { x: x / unit, y: y / unit, z: z / unit };
        };
        const geometry = navigationGeometry({
          campaignWorld: world,
          campaignMapId: id,
          spatial: { tileWorldSize: map.grid.tileWorldSize },
          terrainEngine: { geometry: world.getMapGeometry(id) },
        });
        const destinations = to.map(point);
        const fixtures = (name) =>
          map.terrain.placeables.filter(({ modelKey }) => modelKey.includes(name));
        const beside = (part, dx, dz) => ({
          x: (part.gridX + 0.5 + part.gridOffsetX) * 5 + dx / 0.3,
          y: point(from[0]).y,
          z: (part.gridY + 0.5 + part.gridOffsetY) * 5 + dz / 0.3,
        });
        if (id === hallId) destinations.push(beside(fixtures('throne-royal')[0], 0, -2.7));
        if (id === principalId) {
          const [bed] = fixtures('bed-royal-canopy');
          const seats = fixtures('armchair-wingback');
          const wardrobes = fixtures('townhouse-wardrobe');
          if (seats.length !== 2 || wardrobes.length !== 2 || !map.terrain.coverBounds.length)
            throw new Error('The principal bedchamber needs its staged seats and wardrobes');
          destinations.push(
            beside(bed, 0.24, -1.67),
            beside(bed, 0.24, 1.67),
            beside(fixtures('noble-chest')[0], 0.9, 0),
            beside(fixtures('chair-lord')[0], 0.9, 0),
            ...seats.map((seat) => beside(seat, 0, 0.9)),
            ...wardrobes.map((wardrobe) => beside(wardrobe, -0.85, 0))
          );
        }
        for (const source of from) {
          const start = point(source);
          for (const end of destinations) {
            for (const [from, to] of [
              [start, end],
              [end, start],
            ]) {
              const route = planPhysicalSurfaceMovement({
                geometry,
                start: from,
                goal: to,
                allowanceFeet: id === hallId ? 120 : 100,
                mapId: id,
              });
              if (route.status !== 'complete')
                throw new Error(
                  `The furnished ${map.name} blocks the bedroom route: ${route.status}`
                );
            }
          }
        }
      }
    });
    await browseLeaf('Guarded household stair', hall, false);
    await browseLeaf(hall, courtyard, true);
    const mapControls = page.locator('.campaign-map-controls');
    await mapControls.locator('summary').click();
    const movement = mapControls.getByLabel('Movement measurement');
    await movement.selectOption('physical');
    await expect(movement).toBeEnabled();
    await page.waitForFunction(
      () => window.gameManager.campaignWorld.getMovementRules().walking === 'physical'
    );
    await mapControls.locator('summary').click();
    await exerciseNativeGate(page);
    const fixture = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { logicalPassageEndpoint } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      await gm.placeableMeshPool.whenSettled();
      const outside = gm.campaignWorld.getMapSnapshot(gm.campaignMapId);
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const { changeCampaignView, travelCampaignConnection } =
        await import('/src/campaigns/SceneWorld.js');
      const hatch = gm.campaignWorld
        .getInteriorHatches()
        .find(({ nativeCastle, roof }) => nativeCastle && !roof);
      await changeCampaignView(gm, { mapId: hatch.mapId });
      const stairMesh = () =>
        gm.threeSceneManager.scene.getObjectByName(`MapInteriorWalls:${hatch.lowerMapId}:stairs`);
      const hatchMesh = () => {
        const mesh = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${hatch.id}`);
        if (!mesh?.visible || !mesh.material.map)
          throw new Error('The cellar hatch lost its native iron lid');
        mesh.geometry.computeBoundingBox();
        return mesh.geometry.boundingBox;
      };
      const closed = hatchMesh();
      if (closed.max.y - closed.min.y > gm.spatial.tileWorldSize * 0.1 || stairMesh()?.visible)
        throw new Error('The closed cellar hatch must lie flat and conceal the treads');
      await changeCampaignDoor(gm, hatch.id, { open: true });
      const open = hatchMesh();
      if (open.max.y - open.min.y <= gm.spatial.tileWorldSize)
        throw new Error('The cellar hatch did not swing up on its hinge');
      const visibleStair = stairMesh();
      visibleStair?.geometry.computeBoundingBox();
      const bounds = visibleStair?.geometry.boundingBox;
      if (
        !visibleStair?.visible ||
        bounds.max.y > 0.001 ||
        bounds.min.y < -gm.spatial.tileWorldSize
      )
        throw new Error('Only the upper then-visible cellar treads should appear in the open well');
      await changeCampaignDoor(gm, hatch.id, { open: false });
      await changeCampaignView(gm, { mapId: outside.id });
      await gm.placeableMeshPool.whenSettled();
      const portal = gm.campaignWorld
        .getLogicalPassages(outside.id)
        .find(({ ends }) =>
          ends.some(({ mapId }) => gm.campaignWorld.getMap(mapId).name === 'Great Hall')
        );
      if (!portal)
        throw new Error('The grand courtyard door does not open directly into the Great Hall');
      const approach = logicalPassageEndpoint(outside, portal.ends[0]);
      const library = gm.characterServices.library;
      const characterId = await library.create('Alder gate visitor');
      await library.flush();
      const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
      const { ALDER_TURRET_MODELS } =
        await import('/src/config/assets/HearthfoldAlderTurretAssets.js');
      const world = gm.campaignWorld;
      const { ALDER_TURRET_DOOR } = await import('/src/campaigns/HearthfoldAlderFittings.js');
      const doors = world
        .getConnections(outside.id)
        .filter(({ doorProfile }) => doorProfile === ALDER_TURRET_DOOR);
      const findDoor = (site, exit) =>
        doors.find(({ id }) => id.includes(`:turret-${site}-`) && id.endsWith(`:door:${exit}`));
      const gateWard = findDoor('gate-west', 'ward');
      const curtain = findDoor('gate-west', 'front');
      const gate = findDoor('gate-west', 'gate');
      const oppositeGate = findDoor('gate-east', 'gate');
      const oppositeWard = findDoor('gate-east', 'ward');
      const { Vector3, Raycaster } = await import('three');
      const architecture = [...gm.placeableMeshPool._groups]
        .filter(([key]) => /-cas-|^hearthfold-(?:alder-|defences-(?:body-|top-))/.test(key))
        .map(([, group]) => group.instancedMesh);
      const scale = outside.grid.tileWorldSize / 5;
      const entries = world.getLogicalPassages(outside.id).filter(({ kind }) => kind === 'door');
      const modelFor = (id) => gm.threeSceneManager.scene.getObjectByName(`MapDoors:${id}`);
      if (
        entries.length !== 3 ||
        !entries.every(({ ends }) =>
          ['Great Hall', 'Kitchen', 'Guard & antechamber'].includes(
            world.getMapSnapshot(ends[1].mapId).name
          )
        ) ||
        entries.some(
          ({ id }) =>
            !modelFor(id)?.material.map ||
            gm.threeSceneManager.scene.getObjectByName(`LogicalDoor:${id}`)
        )
      )
        throw new Error('The courtyard needs one public, one kitchen and one east-wing entrance');
      const { alderExteriorParts, alderTurretReferenceMap } =
        await import('/src/campaigns/HearthfoldAlderExterior.js');
      const { loadHearthfoldCastleSource } =
        await import('/src/campaigns/HearthfoldCastleSources.js');
      const native = await loadHearthfoldCastleSource('court');
      const originalExterior = alderExteriorParts(native);
      const { campaignToMapFeet, mapFeetToCampaign } =
        await import('/src/campaigns/CampaignCoordinates.js');
      const { navigationGeometry } =
        await import('/src/entities/creatures/movement/surfaceGeometry.js');
      const { planPhysicalSurfaceMovement } =
        await import('/src/entities/creatures/movement/physicalSurfaceMovement.js');
      const reference = alderTurretReferenceMap(outside, native);
      const at = (x, y, z) =>
        campaignToMapFeet(
          outside,
          mapFeetToCampaign(reference, { x: x / 0.3, y: y / 0.3, z: z / 0.3 })
        );
      const east = entries.find(({ ends }) => ends[1].mapId.endsWith(':alder:east-entry'));
      const landing = logicalPassageEndpoint(outside, east.ends[0]).world;
      const { alderMappedDoorView } = await import('/src/campaigns/HearthfoldAlderFittings.js');
      const entrance = alderMappedDoorView(outside, east.ends[0], false);
      const wing = native.design.exteriorFootprints.find(
        ({ id, purpose }) => id === 'hall' && purpose === 'private'
      );
      const wallX = Math.max(...wing.points.map(([x]) => x));
      const arcadeX = wallX - 2;
      const mouth = at(arcadeX, 0.04, -3);
      for (const z of [9.5, 10.5, 11.5, 13.5]) {
        const faces = [1.5, 5.5].map((y) => {
          const ray = new Raycaster(
            new Vector3().copy(mapFeetToLocalWorld(outside, at(wallX + 4, y, z))),
            new Vector3(-1, 0, 0)
          );
          return ray.intersectObjects(architecture, false)[0]?.distance;
        });
        if (!faces.every(Number.isFinite) || Math.abs(faces[0] - faces[1]) > 0.1 * scale)
          throw new Error(`The two storeys of the private wing do not line up at ${z}`);
      }
      const { min: pathMin, max: pathMax } = world
        .getMapGeometry(outside.id)
        .getVolume(`${outside.id}:alder-deck:23:path`).bounds;
      const leafCenter = new gm.threeSceneManager.three.Box3()
        .setFromObject(modelFor(east.id))
        .getCenter(new Vector3());
      const centers = [
        landing.x / scale,
        entrance.pointFeet.x,
        leafCenter.x / scale,
        (pathMin.x + pathMax.x) / 2,
      ];
      if (centers.some((x) => Math.abs(x - mouth.x) > 0.01))
        throw new Error(
          'The rendered door, landing and paving must share the last front bay of the wing'
        );
      const columns = gm.placeableMeshPool._groups.get(
        'hearthfold-castles-cas-pillar-marble-01-611a2065'
      ).instancedMesh;
      const slate = [...gm.placeableMeshPool._groups]
        .filter(([key]) => /-slate-(eave|verge|ridge)$/.test(key))
        .map(([, group]) => group.instancedMesh);
      for (const side of [-1, 1])
        for (const z of [-4, 0, 4]) {
          const shoulder = at(arcadeX + side * 2.46, 7, z + 0.14);
          const probe = new Raycaster(
            new Vector3().copy(mapFeetToLocalWorld(outside, shoulder)),
            new Vector3(0, -1, 0)
          );
          const top = probe.intersectObject(columns, false)[0];
          const tile = probe.intersectObjects(slate, false)[0];
          if (!top || !tile || tile.distance >= top.distance)
            throw new Error(`An arcade capital is missing or projects through the slate at ${z}`);
        }
      const walkIn = planPhysicalSurfaceMovement({
        geometry: navigationGeometry(gm),
        start: mouth,
        goal: { x: landing.x / scale, y: landing.y / scale, z: landing.z / scale },
        allowanceFeet: 39,
        mapId: outside.id,
      });
      if (walkIn.status !== 'complete')
        throw new Error(`The covered cloister does not reach the east threshold: ${walkIn.status}`);
      const lineStart = new Vector3().copy(mapFeetToLocalWorld(outside, at(arcadeX, 1.4, -3)));
      const sightline = new Raycaster(lineStart, new Vector3(0, 0, 1));
      const timber = sightline.intersectObject(modelFor(east.id), false)[0];
      const obstruction = sightline.intersectObjects(architecture, false)[0];
      if (!timber || (obstruction && obstruction.distance < timber.distance))
        throw new Error('A pillar or stone bay hides the fitted door from the covered walk');
      const aisle = at(6, 0, -3.76);
      if (
        !['left', 'right'].every(
          (side) =>
            gm.threeSceneManager.scene.getObjectByName(`MapDoors:${portal.id}:${side}`)?.material
              .map
        ) ||
        Math.abs(approach.world.x / scale - aisle.x) > 0.01
      )
        throw new Error('The formal courtyard approach does not align with both native leaves');
      const cladding = gm.placeableMeshPool._groups.get('hearthfold-herbalist-stone-wall');
      const connector = world
        .getMapGeometry(outside.id)
        .getVolume(`${outside.id}:covered-service:roof`);
      const claddingCount = [
        ...gm.placeableMeshPool._metadata.get('hearthfold-herbalist-stone-wall').values(),
      ]
        .map(({ position, source }) => ({
          x: position.x / scale,
          z: position.z / scale,
          angle: source.angleRadians,
        }))
        .filter(
          ({ x, z, angle }) =>
            Math.abs(Math.sin(angle)) < 0.001 &&
            x >= connector.bounds.min.x &&
            x <= connector.bounds.max.x &&
            z >= connector.bounds.min.z &&
            z <= connector.bounds.max.z
        ).length;
      if (claddingCount !== 6 || !cladding.instancedMesh.material.map)
        throw new Error('Both serving wing walls must use continuous textured native masonry');
      for (const entry of ['library', 'intake']) {
        const index = originalExterior.findIndex((part) => part.entry === entry);
        const geometry = world.getMapGeometry(outside.id);
        const id = `${outside.id}:alder-exterior-solid:${index}`;
        const wall = geometry.getVolume(id);
        if (wall?.operation !== 'add' || geometry.getVolume(`${id}:opening:0`))
          throw new Error(`The old outdoor ${entry} aperture was not sealed`);
        const { min, max } = wall.bounds;
        const ray = new Raycaster(
          new Vector3(((min.x + max.x) / 2) * scale, 4 * scale, (min.z - 1) * scale),
          new Vector3(0, 0, 1),
          0,
          (max.z - min.z + 1) * scale
        );
        if (!ray.intersectObjects(architecture, false).length)
          throw new Error(`The sealed outdoor ${entry} bay still looks open`);
      }
      const windows = world.getLogicalPassages(outside.id).filter(({ kind }) => kind === 'window');
      const { HEARTHFOLD_CHAPEL_KIT } = await import('/src/config/assets/HearthfoldAssets.js');
      if (
        windows.length !== 13 ||
        windows.filter(({ ends }) => ends[1].mapId.endsWith(':alder:hall')).length !== 8 ||
        gm.placeableMeshPool._metadata.get(HEARTHFOLD_CHAPEL_KIT.roseWindow)?.size !== 1
      )
        throw new Error('The eight clerestory bays and fixed rear rose must mount on the ward');
      for (const { id, ends, building, window } of windows) {
        const geometry = world.getMapGeometry(outside.id);
        const aperture = geometry.getVolume(building.apertureId);
        const crown = geometry.getVolume(building.apertureId.replace(/:opening:0$/, ':opening:1'));
        const axis = ['north', 'south'].includes(ends[0].side) ? 'x' : 'z';
        for (const { bounds } of crown ? [aperture, crown] : [aperture]) {
          for (const across of [0.08, 0.25, 0.5, 0.75, 0.92])
            for (const up of [0.07, 0.23, 0.47, 0.69]) {
              const y = bounds.min.y + up * (bounds.max.y - bounds.min.y);
              const along = bounds.min[axis] + across * (bounds.max[axis] - bounds.min[axis]);
              const start = new Vector3().copy(
                mapFeetToLocalWorld(outside, { ...window.exterior, y, [axis]: along })
              );
              const end = new Vector3().copy(
                mapFeetToLocalWorld(outside, { ...window.facade, y, [axis]: along })
              );
              const delta = end.sub(start);
              const ray = new Raycaster(start, delta.clone().normalize(), 0, delta.length());
              if (
                ray.intersectObjects(architecture, false).length ||
                ray.intersectObjects(slate, false).length
              )
                throw new Error(`The rendered casement ${id} is blocked at ${across}, ${up}`);
            }
        }
      }
      const roofs = world.getInteriorHatches().filter(({ mapId }) => mapId === outside.id);
      const roofCaps = gm.placeableMeshPool._groups.get(ALDER_TURRET_MODELS.roof)?.instancedMesh;
      if (!roofCaps || roofs.length !== 6)
        throw new Error('The original six stone roof caps are missing');
      roofCaps.updateMatrixWorld(true);
      for (const { id } of roofs) {
        const rim = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${id}:frame`);
        if (!rim?.visible) throw new Error(`The fixed rim is missing at ${id}`);
        const box = new gm.threeSceneManager.three.Box3().setFromObject(rim);
        const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, 1.7);
        let hits = 0;
        let exposed = 0;
        for (let x = 0; x < 17; x++)
          for (let z = 0; z < 17; z++) {
            ray.ray.origin.set(
              box.min.x + ((box.max.x - box.min.x) * (x + 0.5)) / 17,
              box.max.y + 0.6,
              box.min.z + ((box.max.z - box.min.z) * (z + 0.5)) / 17
            );
            const iron = ray.intersectObject(rim, false)[0];
            if (!iron) continue;
            hits++;
            const stone = ray.intersectObject(roofCaps, false)[0];
            if (!stone || iron.distance <= stone.distance) exposed++;
          }
        if (hits < 20 || exposed / hits < 0.9)
          throw new Error(
            `${id} has a stone-covered hatch rim (${exposed}/${hits} face samples visible)`
          );
      }
      const maxFrameHeight = Math.min(...roofs.map(({ bounds }) => bounds.min.y)) * scale;
      for (const door of doors.filter(({ id }) => id.endsWith(':door:gate'))) {
        const frame = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${door.id}:frame`);
        if (
          !frame?.visible ||
          new gm.threeSceneManager.three.Box3().setFromObject(frame).max.y >= maxFrameHeight
        )
          throw new Error(`The rendered frame reaches through the roof at ${door.name}`);
      }
      for (const { name, ends } of doors) {
        const [ward, inside] = ends;
        const point = mapFeetToLocalWorld(outside, ward.positionFeet);
        const far = world.toMapPosition(
          outside.id,
          world.toCampaignPosition(
            inside.mapId,
            mapFeetToLocalWorld(world.getMapSnapshot(inside.mapId), inside.positionFeet)
          )
        );
        const start = new Vector3(point.x, point.y + 4.5 * scale, point.z);
        const direction = new Vector3(far.x - point.x, 0, far.z - point.z);
        const ray = new Raycaster(start, direction.clone().normalize(), 0, direction.length());
        if (ray.intersectObjects(architecture, false).length)
          throw new Error(`Native masonry still visually blocks the ${name}`);
      }
      const entry = gateWard.ends[0].positionFeet;
      const gridX = Math.floor(entry.x / 5);
      const gridY = Math.floor((entry.z + 5) / 5);
      const { token: placed } = await placeSavedCharacter(gm, characterId, gridX, gridY, {
        appearance: 'knight',
      });
      await changeCampaignView(gm, { focusTokenId: placed.id });
      const actor = () => gm.placedTokens.find(({ id }) => id === placed.id);
      const walk = async (target) => {
        const walker = actor();
        const start = { ...walker.world };
        const map = gm.campaignWorld.getMapSnapshot(walker.mapId);
        const point = mapFeetToLocalWorld(map, target);
        const near = () =>
          Math.hypot(walker.world.x - point.x, walker.world.y - point.y, walker.world.z - point.z) <
          0.04 * gm.spatial.tileWorldSize;
        if (near()) return;
        const move = await gm.token3DAdapter.requestMoveToSurface(walker, {
          point,
          normal: { x: 0, y: 1, z: 0 },
        });
        if (!move) {
          const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
          throw new Error(
            `The sprite could not walk in ${map.name}: ${JSON.stringify({
              from: { ...walker.world },
              to: point,
              error: errorHandler.getErrors().at(-1)?.message,
            })}`
          );
        }
        const deadline = performance.now() + 30000;
        while (!near() || gm.token3DAdapter.isMovementInProgress(walker)) {
          if (performance.now() > deadline) {
            const { errorHandler } = await import('/src/utils/error/ErrorHandler.js');
            throw new Error(
              `The sprite did not reach the supported target in ${map.name}: ${JSON.stringify({
                start,
                target: point,
                planned: move.goal?.world,
                cost: move.cost,
                actual: walker.world,
                moving: gm.token3DAdapter.isMovementInProgress(walker),
                error: errorHandler.getErrors().at(-1)?.message,
              })}`
            );
          }
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      };
      const stair = (delta) => {
        const world = gm.campaignWorld;
        const map = world.getMapSnapshot(actor().mapId);
        return world
          .getConnections(map.id)
          .find(
            ({ kind, ends }) =>
              kind === 'stairs' &&
              ends.some(
                ({ mapId }) =>
                  Math.sign(world.getMapSnapshot(mapId).originFeet.y - map.originFeet.y) === delta
              )
          );
      };
      const cross = async (connection) => {
        const { id, kind, ends, name } = connection;
        const end = ends.find(({ mapId }) => mapId === actor().mapId);
        const target = ends.find(({ mapId }) => mapId !== end.mapId);
        await walk(end.positionFeet);
        if (
          kind === 'door' &&
          !gm.campaignWorld.getConnections().find((entry) => entry.id === id).open
        )
          await changeCampaignDoor(gm, id, { open: true });
        await travelCampaignConnection(gm, actor(), id);
        if (gm.campaignMapId !== target.mapId || actor().mapId !== target.mapId)
          throw new Error(`The sprite did not arrive through ${name}`);
      };
      await cross(gateWard);
      await cross(stair(1));
      await cross(curtain);
      await walk({ ...curtain.ends[0].positionFeet, x: curtain.ends[0].positionFeet.x - 6 });
      await cross(curtain);
      await cross(stair(1));
      const upper = gm.campaignWorld.getMapSnapshot(actor().mapId);
      const upperGate = gate.ends.find(({ mapId }) => mapId === upper.id);
      const center = campaignToMapFeet(upper, {
        x: 5.1 / 0.3,
        y: upper.originFeet.y,
        z: -15 / 0.3,
      });
      await walk(upperGate.positionFeet);
      await changeCampaignDoor(gm, gate.id, { open: true });
      for (const degrees of [80, 175, 270, 350]) {
        const angle = (degrees * Math.PI) / 180;
        const goal = {
          x: center.x + 4.65 * Math.cos(angle),
          y: 0,
          z: center.z + 4.65 * Math.sin(angle),
        };
        const manager = gm.threeSceneManager;
        const at = mapFeetToLocalWorld(upper, goal);
        const point = new Vector3(at.x, at.y, at.z);
        manager.camera.updateMatrixWorld(true);
        manager._boundaryWallCutaway?.update(manager.camera);
        const screen = point.clone().project(manager.camera);
        const rect = manager.canvas.getBoundingClientRect();
        const pick = gm.pickingService.pickGroundSync(
          rect.left + ((screen.x + 1) * rect.width) / 2,
          rect.top + ((1 - screen.y) * rect.height) / 2
        )?.surface;
        if (!pick || pick.normal.y < 0.9 || point.distanceTo(pick.point) > 0.025)
          throw new Error(`The top turret floor is not selectable at ${degrees} degrees`);
        await walk(goal);
      }
      const current = gm.campaignWorld;
      const roofStair = current
        .getConnections(upper.id)
        .find(
          ({ kind, ends }) => kind === 'stairs' && ends.some(({ mapId }) => mapId === outside.id)
        );
      const roofHatch = current
        .getInteriorHatches()
        .find(({ id }) => id === `${roofStair.id}:hatch`);
      const roofLidMesh = () => {
        const mesh = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${roofHatch.id}`);
        if (!mesh?.visible || !mesh.material.map)
          throw new Error('The roof hatch lost its native iron lid');
        return new gm.threeSceneManager.three.Box3().setFromObject(mesh);
      };
      const closedLid = roofLidMesh();
      const roofFrameBounds = () => {
        const mesh = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${roofHatch.id}:frame`);
        if (!mesh?.visible) throw new Error('The roof hatch has no stationary native rim');
        return new gm.threeSceneManager.three.Box3().setFromObject(mesh);
      };
      const closedFrame = roofFrameBounds();
      if (closedLid.max.y - closedLid.min.y > 0.1 * gm.spatial.tileWorldSize)
        throw new Error('The roof hatch is not flush when closed');
      const tread = roofStair.pathFeet.findLast(
        ({ y }) => y < outside.originFeet.y + roofHatch.bounds.min.y - 5.75
      );
      await walk(roofStair.ends[0].positionFeet);
      if (tread) await walk(campaignToMapFeet(upper, tread));
      const { nearbyDoors } = await import('/src/campaigns/CampaignDoors.js');
      if (!nearbyDoors(gm.campaignWorld, actor()).some(({ id }) => id === roofHatch.id))
        throw new Error('The sprite could not reach the roof hatch from the steps below');
      await changeCampaignDoor(gm, roofHatch.id, { open: true });
      if (!closedFrame.equals(roofFrameBounds()))
        throw new Error('The original rim lifted out of the stone when opening the hatch');
      const { getConnectionTravelOption } = await import('/src/campaigns/CampaignTravel.js');
      const roofAccess = getConnectionTravelOption(gm, actor(), roofStair.id);
      if (!roofAccess.allowed)
        throw new Error(`The roof stairs are not usable from this tread: ${roofAccess.reason}`);
      await travelCampaignConnection(gm, actor(), roofStair.id);
      if (gm.campaignMapId !== outside.id || actor().mapId !== outside.id)
        throw new Error('Climbing through the hatch did not arrive on the roof');
      await gm.placeableMeshPool.whenSettled();
      const raisedLid = roofLidMesh();
      if (raisedLid.max.y - raisedLid.min.y <= gm.spatial.tileWorldSize)
        throw new Error('The turret roof hatch does not swing away from the opening');
      const deck = {
        x: (roofHatch.bounds.min.x + roofHatch.bounds.max.x) / 2,
        y: roofHatch.bounds.max.y,
        z: (roofHatch.bounds.min.z + roofHatch.bounds.max.z) / 2,
      };
      const cap = gm.placeableMeshPool._groups.get(ALDER_TURRET_MODELS.roof)?.instancedMesh;
      if (!cap || gm.placeableMeshPool._metadata.get(ALDER_TURRET_MODELS.roof)?.size !== 6)
        throw new Error('The six stone turret caps were not mounted');
      cap.updateMatrixWorld(true);
      const capHit = (feet) => {
        const p = mapFeetToLocalWorld(outside, feet);
        const cast = new Raycaster(
          new Vector3(p.x, p.y + scale, p.z),
          new Vector3(0, -1, 0),
          0,
          scale * 1.1
        );
        return cast.intersectObject(cap, false)[0];
      };
      const axis = roofHatch.hingeSide.endsWith('X') ? 'x' : 'z';
      const deckEdge = {
        ...deck,
        [axis]: deck[axis] + (roofHatch.hingeSide.startsWith('min') ? 5.9 : -5.9),
      };
      if (capHit(deck) || !capHit(deckEdge))
        throw new Error('The roof model must cut the real well and keep the stone around it');
      await walk(deckEdge);
      await changeCampaignDoor(gm, roofHatch.id, { open: false });
      await walk(deck);
      await walk(deckEdge);
      await changeCampaignDoor(gm, roofHatch.id, { open: true });
      await cross(roofStair);
      await changeCampaignDoor(gm, roofHatch.id, { open: false });
      await cross(gate);
      await cross(oppositeGate);
      await cross(stair(-1));
      await cross(stair(-1));
      await cross(oppositeWard);
      await gm.placeableMeshPool.whenSettled();
      for (const door of gm.campaignWorld
        .getConnections(outside.id)
        .filter(({ doorProfile, open }) => doorProfile === ALDER_TURRET_DOOR && open))
        await changeCampaignDoor(gm, door.id, { open: false });
      const porchCharacter = await library.create('Alder porch visitor');
      await library.flush();
      const { token: porchToken } = await placeSavedCharacter(
        gm,
        porchCharacter,
        approach.gridX,
        approach.gridY,
        {
          appearance: 'knight',
          surface: { kind: 'floor', mapId: outside.id, point: approach.world },
        }
      );
      await gm.sceneAutosave.flush();
      const invite = async (id, name) => {
        const grant = await library.store.sessionCall('createInvite', [gm.campaign.id, { name }]);
        await library.store.sessionCall('assignCharacter', [gm.campaign.id, grant.id, id, true]);
        return grant.invite;
      };
      return {
        outsideId: outside.id,
        porchId: portal.ends[1].mapId,
        porchTokenId: porchToken.id,
        doorId: portal.id,
        turretDoorId: oppositeWard.id,
        turretId: oppositeWard.ends[1].mapId,
        tokenId: actor().id,
        turretInvite: await invite(characterId, 'Alder turret visitor'),
        porchInvite: await invite(porchCharacter, 'Alder porch visitor'),
        vaultCount: gm.placeableMeshPool._metadata.get(ALDER_TURRET_MODELS.gateVault)?.size,
      };
    });
    expect(fixture.vaultCount).toBe(1);
    playerContext = await createBrowserContext(browser);
    const visitor = await playerContext.newPage();
    await openPlayerPage(
      visitor,
      `${url}/player.html#invite=${encodeURIComponent(fixture.turretInvite)}`
    );
    expect(
      await visitor.evaluate(() => window.gameManager.campaignWorld.listMaps().map(({ id }) => id))
    ).toEqual([fixture.outsideId]);
    expect(
      await visitor.evaluate(
        (id) =>
          !!window.gameManager.threeSceneManager.scene.getObjectByName(
            `LogicalPassageOpeningHit:${id}`
          ),
        fixture.turretDoorId
      )
    ).toBe(true);
    const popup = visitor.getByRole('dialog', { name: 'Traversal options' });
    const showDoor = (id) =>
      visitor.evaluate((id) => {
        window.gameManager.playerApplication.traversalPopup.open(id, {
          clientX: 350,
          clientY: 300,
        });
      }, id);
    const waitForArea = (mapId) =>
      visitor.waitForFunction(
        ({ mapId, tokenId }) => {
          const gm = window.gameManager;
          return (
            gm.campaignMapId === mapId &&
            gm.placedTokens.some((token) => token.id === tokenId && token.mapId === mapId)
          );
        },
        { mapId, tokenId: fixture.tokenId }
      );
    await showDoor(fixture.turretDoorId);
    await popup.getByRole('button', { name: 'Open door', exact: true }).click();
    await popup.getByRole('button', { name: /^(Enter|Go through)/ }).click();
    await waitForArea(fixture.turretId);
    await waitForPlayerCheckpoint(visitor, page);
    await showDoor(fixture.turretDoorId);
    await popup.getByRole('button', { name: /^(Enter|Go through)/ }).click();
    await waitForArea(fixture.outsideId);
    await waitForPlayerCheckpoint(visitor, page);
    await expectNoSceneErrors(visitor);
    await playerContext.close();
    playerContext = await createBrowserContext(browser);
    const guest = await playerContext.newPage();
    await openPlayerPage(
      guest,
      `${url}/player.html#invite=${encodeURIComponent(fixture.porchInvite)}`
    );
    const guestYaw = -Math.PI / 2 + 0.18;
    await guest.evaluate(
      ({ id, yaw }) => {
        const gm = window.gameManager;
        gm.threeSceneManager.restoreView({ ...gm.threeSceneManager.snapshotView(), yaw });
        gm.playerApplication.traversalPopup.open(id, { clientX: 350, clientY: 300 });
      },
      { id: fixture.doorId, yaw: guestYaw }
    );
    const porchPopup = guest.getByRole('dialog', { name: 'Traversal options' });
    await porchPopup.getByRole('button', { name: 'Open door', exact: true }).click();
    await porchPopup.getByRole('button', { name: /^(Enter|Go through)/ }).click();
    await guest.waitForFunction(
      ({ porchId, porchTokenId }) =>
        window.gameManager.campaignMapId === porchId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === porchTokenId && mapId === porchId
        ),
      fixture
    );
    await waitForPlayerCheckpoint(guest, page);
    const guestView = () =>
      guest.evaluate((tokenId) => {
        const gm = window.gameManager;
        const { facingAngle, world } = gm.placedTokens.find(({ id }) => id === tokenId);
        return { facingAngle, world, camera: gm.threeSceneManager.snapshotView() };
      }, fixture.porchTokenId);
    const guestArrival = await guestView();
    expect(guestArrival.camera.yaw).toBeCloseTo(guestYaw, 4);
    expect(Math.sin(guestArrival.facingAngle)).toBeCloseTo(-1, 4);
    expect(guestArrival.camera.target).toEqual(guestArrival.world);
    await guest.evaluate((id) => {
      const gm = window.gameManager;
      gm.threeSceneManager.restoreView({
        ...gm.threeSceneManager.snapshotView(),
        yaw: 0.81,
        pitch: 0.5044,
        zoom: 1.6,
        topDown: false,
      });
      gm.playerApplication.traversalPopup.open(id, { clientX: 350, clientY: 300 });
    }, fixture.doorId);
    await porchPopup.getByRole('button', { name: /^(Enter|Go through)/ }).click();
    await guest.waitForFunction(
      ({ outsideId, porchTokenId }) =>
        window.gameManager.campaignMapId === outsideId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === porchTokenId && mapId === outsideId
        ),
      fixture
    );
    await waitForPlayerCheckpoint(guest, page);
    const guestExit = await guestView();
    expect(guestExit.camera.yaw).toBeCloseTo(-Math.PI / 2, 4);
    expect(Math.sin(guestExit.facingAngle)).toBeCloseTo(1, 4);
    expect(guestExit.camera.target).toEqual(guestExit.world);
    await checkCourtyardExit(guest);
    await expectNoSceneErrors(guest);
    await expectNoSceneErrors(page);
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

async function checkCastleMasonry() {
  const gm = window.gameManager;
  const world = gm.campaignWorld;
  const ward = world.getMapSnapshot(gm.campaignMapId);
  const { Vector3, Box3, Raycaster, Matrix4 } = gm.threeSceneManager.three;
  const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
  const { HEARTHFOLD_INTERIOR_WINDOWS } = await import('/src/config/assets/HearthfoldAssets.js');
  const point = (p) => new Vector3().copy(mapFeetToLocalWorld(ward, p));
  const unit = ward.grid.tileWorldSize / 1.5;
  await gm.placeableMeshPool.whenSettled();
  const { scene } = gm.threeSceneManager;
  scene.updateMatrixWorld(true);
  const groups = [...gm.placeableMeshPool._groups];
  const masonry = groups
    .filter(
      ([key]) =>
        !HEARTHFOLD_INTERIOR_WINDOWS.includes(key) &&
        /-cas-|^hearthfold-(?:bailey-|spire-|alder-|herbalist-stone-wall|defences-(?:body-|top-))/.test(
          key
        )
    )
    .map(([, group]) => group.instancedMesh);
  const ray = (a, b) => {
    const delta = b.clone().sub(a);
    return new Raycaster(a, delta.clone().normalize(), 0, delta.length());
  };
  // A passage at a module joint can be walkable but have uncut stone across one half.
  const spire = ward.id.endsWith(':spire-exterior');
  const roofsInCourt = spire
    ? groups.filter(([key]) => key.includes('-slate-')).map(([, group]) => group.instancedMesh)
    : [];
  const glazing = spire
    ? groups
        .filter(([key]) => HEARTHFOLD_INTERIOR_WINDOWS.includes(key))
        .map(([, group]) => group.instancedMesh)
    : [];
  const passages = world.getLogicalPassages(ward.id).filter((c) => spire || c.kind === 'window');
  for (const passage of passages) {
    const { min, max } = world
      .getMapGeometry(ward.id)
      .getVolume(passage.ends[0].apertureId ?? passage.building.apertureId).bounds;
    const normal = ['north', 'south'].includes(passage.ends[0].side) ? 'z' : 'x';
    const across = normal === 'x' ? 'z' : 'x';
    if (spire && passage.id.includes(':hall:window:')) {
      const crown = { ...min, [across]: (max[across] + min[across]) / 2, y: max.y - 0.1 };
      const a = point({ ...crown, [normal]: min[normal] - 1 });
      const b = point({ ...crown, [normal]: max[normal] + 1 });
      const stone = [...masonry, ...roofsInCourt];
      if (
        ray(a, b).intersectObjects(stone, false).length ||
        ray(b, a).intersectObjects(stone, false).length
      )
        throw new Error(`A roof or gable covers the head of ${passage.id}`);
      const pane =
        ray(a, b).intersectObjects(glazing, false)[0] ??
        ray(b, a).intersectObjects(glazing, false)[0];
      if (!pane) throw new Error(`No glazing at the head of ${passage.id}`);
      const { object, instanceId } = pane;
      const matrix = new Matrix4();
      object.getMatrixAt(instanceId, matrix);
      object.geometry.computeBoundingBox();
      const frame = object.geometry.boundingBox
        .clone()
        .applyMatrix4(matrix.premultiply(object.matrixWorld));
      // The 125 mm stone reveal must hide the entire edge of the insert, including its sill.
      for (const axis of [across, 'y']) {
        if (
          frame.min[axis] < point(min)[axis] - 0.125 * unit - 1e-5 ||
          frame.max[axis] > point(max)[axis] + 0.125 * unit + 1e-5
        )
          throw new Error(`Glazing projects past the fitted stone frame of ${passage.id}`);
      }
    }
    for (const fraction of [0.1, 0.5, 0.9]) {
      for (const height of spire ? [0.08, 0.5, 0.66] : [0.5]) {
        const p = {
          ...min,
          y: min.y + (max.y - min.y) * height,
          [across]: min[across] + (max[across] - min[across]) * fraction,
        };
        const start = point(p),
          end = point({ ...p, [normal]: max[normal] });
        if (
          ray(start, end).intersectObjects(masonry, false).length ||
          ray(end, start).intersectObjects(masonry, false).length
        )
          throw new Error(`Native masonry crosses ${passage.id} at ${fraction},${height}`);
      }
    }
  }
  if (spire) return passages.length;
  for (const x of [-20, -16, 13, 17]) {
    const at = (z) =>
      point({ x: x / 0.3 - ward.originFeet.x, y: 4, z: z / 0.3 - ward.originFeet.z });
    if (ray(at(-17), at(-20)).intersectObjects(masonry, false).length)
      throw new Error(`A baked-in stall or gate obstructs the open working bay at ${x}`);
  }
  const roofs = world.getInteriorHatches().filter((h) => h.mapId === ward.id);
  for (const hatch of roofs) {
    const frame = scene.getObjectByName(`MapDoors:${hatch.id}:frame`);
    if (!frame?.visible) throw new Error(`Missing rim: ${hatch.id}`);
    const { min, max } = new Box3().setFromObject(frame);
    for (const s of [0.04, 0.96])
      for (const t of [0.25, 0.5, 0.75]) {
        for (const [u, v] of [
          [s, t],
          [t, s],
        ]) {
          const start = new Vector3(
            min.x + (max.x - min.x) * u,
            max.y + unit,
            min.z + (max.z - min.z) * v
          );
          const down = new Raycaster(start, new Vector3(0, -1, 0), 0, unit * 1.5);
          const rim = down.intersectObject(frame, false)[0];
          if (!rim || down.intersectObjects(masonry, false)[0]?.distance < rim.distance - 1e-5)
            throw new Error(`The roof covers the iron rim of ${hatch.id}`);
        }
      }
  }
  return roofs.length;
}

// Each step is a yard coordinate in metres, or a threshold to approach and cross.
// The same token has to reach the next threshold from its actual arrival.
async function walkCastleRoute({ tokenId, steps }) {
  const gm = window.gameManager;
  const { mapFeetToLocalWorld, campaignToMapFeet } =
    await import('/src/campaigns/CampaignCoordinates.js');
  const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
  const { nearbyDoors } = await import('/src/campaigns/CampaignDoors.js');
  const { travelCampaignConnection } = await import('/src/campaigns/SceneWorld.js');
  const { getConnectionTravelOption } = await import('/src/campaigns/CampaignTravel.js');
  const { logicalPassageEndpoint } = await import('/src/campaigns/CampaignLogicalPassageTravel.js');
  const actor = () => gm.placedTokens.find((t) => t.id === tokenId);
  const current = () => gm.campaignWorld.getMapSnapshot(actor().mapId);
  const walk = async (point) => {
    const token = actor();
    const near = () =>
      Math.hypot(token.world.x - point.x, token.world.y - point.y, token.world.z - point.z) <
      0.04 * gm.spatial.tileWorldSize;
    // A trip along the Hall or across the ward takes multiple movement allowances.
    for (let leg = 0; !near(); leg++) {
      const start = { ...token.world };
      const blocked = () =>
        new Error(
          `${current().name}: cannot walk from ${JSON.stringify(start)} to ${JSON.stringify(point)}; stopped at ${JSON.stringify(token.world)}`
        );
      if (leg === 10) throw blocked();
      const move = await gm.token3DAdapter.requestMoveToSurface(token, {
        point,
        normal: { x: 0, y: 1, z: 0 },
      });
      if (!move) throw blocked();
      const deadline = performance.now() + 30000;
      do {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (performance.now() > deadline) throw blocked();
      } while (gm.token3DAdapter.isMovementInProgress(token));
      if (
        !near() &&
        Math.hypot(start.x - token.world.x, start.y - token.world.y, start.z - token.world.z) < 0.01
      )
        throw blocked();
    }
  };
  const box = (id) => {
    const mesh = gm.threeSceneManager.scene.getObjectByName(`MapDoors:${id}`);
    if (!mesh?.visible || !mesh.material.map) throw new Error(`Missing native fixture ${id}`);
    return new gm.threeSceneManager.three.Box3().setFromObject(mesh);
  };
  const open = async (door) => {
    if (!nearbyDoors(gm.campaignWorld, actor()).some((o) => o.id === door.id))
      throw new Error(`The sprite cannot reach ${door.id}`);
    if (door.locked && getConnectionTravelOption(gm, actor(), door.id).allowed)
      throw new Error(`Allowed travel through locked ${door.id}`);
    await changeCampaignDoor(
      gm,
      door.id,
      door.locked ? { locked: false, open: true } : { open: true }
    );
  };
  for (const step of steps) {
    const world = gm.campaignWorld,
      map = current();
    if (Array.isArray(step)) {
      const [x, z, y = 0] = step;
      const feet = campaignToMapFeet(map, { x: x / 0.3, y: y / 0.3, z: z / 0.3 });
      const support = world
        .getMapGeometry(map.id)
        .findSupport(feet.x, feet.z, { belowFeet: feet.y + 0.2, clearanceFeet: 5 });
      if (!support) throw new Error(`No support at ${step}`);
      await walk(mapFeetToLocalWorld(map, { ...feet, y: support.heightFeet }));
      continue;
    }
    const suffix = step.approach ?? step.cross ?? step;
    const link = [...world.getConnections(map.id), ...world.getLogicalPassages(map.id)].find((c) =>
      c.id.endsWith(`:${suffix}`)
    );
    if (!link) throw new Error(`No ${suffix} from ${map.name}`);
    const local = link.ends.every((e) => e.mapId === map.id);
    const end = local ? link.ends[step.side] : link.ends.find((e) => e.mapId === map.id);
    if (!end) throw new Error(`Choose a source side for ${suffix}`);
    const destination = link.ends.find((e) => e !== end);
    await walk(
      end.positionFeet
        ? mapFeetToLocalWorld(map, end.positionFeet)
        : logicalPassageEndpoint(map, end).world
    );
    if (step.approach) continue;
    if (link.castleStair && link.locked) throw new Error(`Unexpected locked stair at ${suffix}`);
    if ((link.kind === 'door' || link.castleStair) && !link.open) {
      if (link.doorProfile === 'hearthfold-castle-barred-cell-door') box(link.id);
      await open(link);
    }
    const hatch =
      link.kind === 'stairs' && world.getInteriorHatches().find((h) => h.id === `${link.id}:hatch`);
    if (hatch && !hatch.open) {
      const frame = box(`${hatch.id}:frame`);
      const roof = world.getMapSnapshot(hatch.mapId);
      const tread = link.pathFeet.findLast(
        (p) => p.y < roof.originFeet.y + hatch.bounds.min.y - 5.75
      );
      await walk(mapFeetToLocalWorld(map, campaignToMapFeet(map, tread)));
      await open(hatch);
      if (!frame.equals(box(`${hatch.id}:frame`)))
        throw new Error('The hatch rim moved with the lid');
    }
    await travelCampaignConnection(gm, actor(), link.id);
    if (link.castleStair && actor().mapId === map.id) {
      // A normal turn can end just below the open lid.
      if (actor().world.y <= 0) throw new Error(`Did not climb ${suffix}`);
      await travelCampaignConnection(gm, actor(), link.id);
    }
    if (gm.campaignMapId !== destination.mapId || actor().mapId !== destination.mapId)
      throw new Error(`Lost the sprite at ${suffix}`);
    if (local) {
      const target = mapFeetToLocalWorld(map, destination.positionFeet);
      if (Math.hypot(target.x - actor().world.x, target.z - actor().world.z) > 1e-5)
        throw new Error(`Did not cross ${suffix}`);
    }
    if (link.castleStair && destination === link.ends[0])
      await walk(mapFeetToLocalWorld(current(), destination.landingFeet));
    if (hatch && destination.mapId === hatch.mapId) {
      const lid = box(hatch.id);
      if (lid.max.y - lid.min.y < map.grid.tileWorldSize)
        throw new Error('The open lid did not swing upright');
      const { min, max } = hatch.bounds;
      await changeCampaignDoor(gm, hatch.id, { open: false });
      await walk(
        mapFeetToLocalWorld(current(), { x: (min.x + max.x) / 2, y: max.y, z: (min.z + max.z) / 2 })
      );
      await walk(mapFeetToLocalWorld(current(), destination.positionFeet));
      await open(hatch);
    }
  }
  await gm.sceneAutosave.flush();
}

async function withCastleReview(page, castle, visit) {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  const [generator, gateCount] = {
    'Honour Spire': ['generateSpireNativeCastleReview', 1],
    'Three-Gate Bailey': ['generateBaileyNativeCastleReview', 2],
    'Minster Ward': ['generateMinsterNativeCastleReview', 8],
  }[castle];
  setBrowserTestTimeout(castle === 'Minster Ward' ? 1200000 : 720000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-castle-'));
  const campaign = `${castle} walkthrough`;
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  let host;
  const signIn = async () => {
    host = launchHearthfoldHost(directory);
    const url = await host.ready;
    await page.goto(url);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login
      .getByLabel('Host access key')
      .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    return url;
  };
  try {
    const url = await signIn();
    await picker.getByLabel('Campaign name', { exact: true }).fill(campaign);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const gates = await page.evaluate(async (generator) => {
      const gm = window.gameManager;
      const generators = await import('/src/campaigns/CampaignBiomeGeneration.js');
      const { ALDER_GATE } = await import('/src/campaigns/HearthfoldAlderFittings.js');
      await generators[generator](gm);
      return gm.campaignWorld
        .getConnections(gm.campaignMapId)
        .filter((o) => o.doorProfile === ALDER_GATE)
        .map((o) => o.id);
    }, generator);
    expect(gates).toHaveLength(gateCount);
    const controls = page.locator('.campaign-map-controls');
    await controls.locator('summary').click();
    await controls.getByLabel('Movement measurement').selectOption('physical');
    await page.waitForFunction(
      () => window.gameManager.campaignWorld.getMovementRules().walking === 'physical'
    );
    await controls.locator('summary').click();
    // Working doors and hatches are projected independently of the static scenery pool.
    await page.waitForFunction(() => {
      const gm = window.gameManager;
      return gm.campaignWorld
        .getInteriorHatches()
        .filter((hatch) => hatch.mapId === gm.campaignMapId)
        .every(({ id }) => gm.threeSceneManager.scene.getObjectByName(`MapDoors:${id}:frame`));
    });
    const restart = async () => {
      await stopFixtureHost(host.childProcess);
      const url = await signIn();
      await picker
        .locator('article', { hasText: campaign })
        .getByRole('button', { name: 'Open', exact: true })
        .click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      return url;
    };
    await visit({ gates, restart, url });
  } finally {
    await stopFixtureHost(host?.childProcess);
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function startCastleWalk(page, start) {
  const scout = await page.evaluate(async (start) => {
    const gm = window.gameManager;
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    const library = gm.characterServices.library;
    const spire = gm.campaignMapId.endsWith(':spire-exterior');
    const minster = gm.campaignMapId.endsWith(':minster-exterior');
    const characterId = await library.create(
      minster ? 'Minster Scout' : spire ? 'Spire Scout' : 'Bailey Scout',
      { tokenAppearance: 'knight' }
    );
    await library.flush();
    const { mapFeetToLocalWorld, campaignToMapFeet } =
      await import('/src/campaigns/CampaignCoordinates.js');
    const ward = gm.campaignWorld.getMapSnapshot(gm.campaignMapId);
    const [east, north] = start ?? [65, -28];
    const { x, z } = minster
      ? campaignToMapFeet(ward, { x: east / 0.3, y: 0, z: north / 0.3 })
      : spire
        ? { x: 112.5, z: 17.5 }
        : { x: 157.5, z: 32.5 };
    const col = Math.floor(x / 5),
      row = Math.floor(z / 5);
    const road = gm.terrainEngine.geometry.findSupport(x, z, { belowFeet: 1, clearanceFeet: 5 });
    const point = mapFeetToLocalWorld(ward, { x, y: road.heightFeet, z });
    const { token } = await placeSavedCharacter(gm, characterId, col, row, {
      surface: { kind: 'floor', mapId: ward.id, point },
    });
    await changeCampaignView(gm, { focusTokenId: token.id });
    return { tokenId: token.id, characterId, ward: gm.campaignMapId };
  }, start);
  const walk = (title, steps) =>
    test.step(title, () => page.evaluate(walkCastleRoute, { tokenId: scout.tokenId, steps }));
  return { scout, walk };
}

async function castleCheckpoint(tokenId) {
  const gm = window.gameManager;
  const library = gm.characterServices.library;
  await gm.sceneAutosave.flush();
  await library.flush();
  const saved = await library.store.readScene(gm.campaign.id);
  const actor = gm.placedTokens.find((t) => t.id === tokenId);
  const spire = gm.campaignMapId.endsWith(':spire-exterior');
  const passages = gm.campaignWorld.getLogicalPassages();
  const door = passages.find((o) => o.id.endsWith(spire ? ':garden:entrance' : ':hall:entrance'));
  const cell = gm.campaignWorld
    .getConnections()
    .find((o) => o.id.endsWith(':cell-gallery:door:cell-East-A'));
  return {
    revision: library.sceneRevision,
    characters: library.revision,
    saved:
      saved.revision === library.sceneRevision &&
      saved.charactersRevision === library.revision &&
      saved.scene === library.savedScene,
    dirty: gm.sceneAutosave.dirty,
    writing: !!gm.sceneAutosave.writing || !!library.pendingScenes || library.isSaving,
    error: gm.sceneAutosave.error?.message ?? null,
    mapId: gm.campaignMapId,
    focus: gm.campaignView.focusTokenId,
    scout: actor && {
      id: actor.id,
      characterId: actor.characterSheetId,
      mapId: actor.mapId,
      world: actor.world,
      facing: actor.facingAngle,
    },
    walking: gm.campaignWorld.getMovementRules().walking,
    camera: gm.threeSceneManager.snapshotView(),
    entrance: { id: door.id, room: door.ends[1].mapId, open: door.open, locked: door.locked },
    ...(spire
      ? {
          locks: [...passages, ...gm.campaignWorld.getConnections()]
            .filter((c) => c.locked)
            .map((c) => c.id)
            .sort(),
        }
      : { cell: { open: cell.open, locked: cell.locked } }),
  };
}

async function inviteCastleScout(page, browser, url, scout, visit, area = scout.ward) {
  const invitation = await page.evaluate(async (characterId) => {
    const gm = window.gameManager;
    const { store } = gm.characterServices.library;
    const grant = await store.sessionCall('createInvite', [
      gm.campaign.id,
      { name: 'Castle guest' },
    ]);
    await store.sessionCall('assignCharacter', [gm.campaign.id, grant.id, characterId, true]);
    return grant.invite;
  }, scout.characterId);
  const playerContext = await createBrowserContext(browser);
  try {
    const guest = await playerContext.newPage();
    await openPlayerPage(guest, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    expect(
      await guest.evaluate(() =>
        window.gameManager.campaignWorld
          .listMaps()
          .map((m) => m.id)
          .sort()
      )
    ).toEqual([].concat(area).sort());
    await visit(guest);
    await expectNoSceneErrors(guest);
  } finally {
    await playerContext.close();
  }
}

test('Three-Gate Bailey links both ward gates, the Hall, household terrace and custody', async ({
  page,
  browser,
}) => {
  await withCastleReview(page, 'Three-Gate Bailey', async ({ gates, restart }) => {
    expect(await page.evaluate(checkCastleMasonry)).toBe(20);
    for (const id of gates) await exerciseNativeGate(page, id);
    const { scout, walk } = await startCastleWalk(page);
    await walk('Both raised gates and the paired Hall doors', [
      [0, -22],
      [0, -13],
      [0, -6],
      'hall:entrance',
    ]);
    await walk('From the throne to the private stair, bedroom and terrace', [
      'hall:door:household-stair',
      'household-stair:stair:linen-gallery',
      'lord:door:linen-gallery',
      'lord:door:linen-gallery',
      'linen-gallery:stair:east-roof',
      [8.7, 16, 8],
      'linen-gallery:stair:east-roof',
      'household-stair:stair:linen-gallery',
      'east-passage:door:household-stair',
      'east-passage:entrance',
    ]);
    await walk('Guard entrance to both underground levels and the barred cells', [
      [6, -2],
      [0, -4],
      [-13, -2],
      [-18.4, 2],
      [-18.4, 18],
      'post:entrance',
      'post:door:watch-base',
      'guard-passage:stair:watch-base',
      'intake:stair:guard-passage',
      'intake:door:cell-gallery',
      'cell-gallery:door:cell-East-A',
      'cell-gallery:door:cell-East-A',
      'intake:door:cell-gallery',
      'intake:stair:guard-passage',
      'guard-passage:stair:watch-base',
    ]);
    await walk('Watch landing to the kitchen roof and high lookout', [
      'watch-base:stair:watch-landing',
      'watch-landing:west-roof',
      [-13, 15, 4.2],
      'watch-landing:west-roof',
      'watch-landing:stair:watch',
      'watch:stair:lookout',
      [-9.4, 21.2, 12.2],
      'watch:stair:lookout',
      'watch-landing:stair:watch',
      'watch-base:stair:watch-landing',
      'post:door:watch-base',
      'post:entrance',
      [-18.4, 18],
      [-18.4, 2],
      [-14, 2],
    ]);
    await walk('Receiving, supply cellar and service through the pantry', [
      'receiving:entrance',
      'supply:stair:receiving',
      'supply:stair:receiving',
      'receiving:door:kitchen',
      'kitchen:door:pantry',
      'hall:door:pantry',
      'hall:entrance',
    ]);
    await checkCourtyardExit(page);
    await page.evaluate(async () => {
      const gm = window.gameManager;
      const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
      const door = gm.campaignWorld
        .getLogicalPassages(gm.campaignMapId)
        .find((o) => o.id.endsWith(':hall:entrance'));
      await changeCampaignDoor(gm, door.id, { open: false });
    });
    const before = await page.evaluate(castleCheckpoint, scout.tokenId);
    expect(before).toMatchObject({
      saved: true,
      dirty: false,
      writing: false,
      error: null,
      mapId: scout.ward,
      focus: scout.tokenId,
      scout: { id: scout.tokenId, characterId: scout.characterId, mapId: scout.ward },
      walking: 'physical',
      entrance: { open: false },
      cell: { open: true, locked: false },
    });
    await expectNoSceneErrors(page);
    const url = await restart();
    expect(await page.evaluate(castleCheckpoint, scout.tokenId)).toEqual(before);
    const { entrance } = before;
    await inviteCastleScout(page, browser, url, scout, async (guest) => {
      const popup = guest.getByRole('dialog', { name: 'Traversal options' });
      for (const entering of [true, false]) {
        const yaw = entering ? -Math.PI / 2 + 0.18 : 0.81;
        await guest.evaluate(
          ({ id, yaw }) => {
            const gm = window.gameManager;
            gm.threeSceneManager.restoreView({
              ...gm.threeSceneManager.snapshotView(),
              yaw,
              pitch: 0.5044,
              zoom: 1.6,
              topDown: false,
            });
            gm.playerApplication.traversalPopup.open(id, { clientX: 350, clientY: 300 });
          },
          { id: entrance.id, yaw }
        );
        if (entering) await popup.getByRole('button', { name: 'Open door', exact: true }).click();
        await popup.getByRole('button', { name: /^(Enter|Go through)/ }).click();
        await guest.waitForFunction(
          ({ id, mapId }) => {
            const gm = window.gameManager;
            return (
              gm.campaignMapId === mapId &&
              gm.placedTokens.some((t) => t.id === id && t.mapId === mapId)
            );
          },
          { id: scout.tokenId, mapId: entering ? entrance.room : scout.ward }
        );
        await waitForPlayerCheckpoint(guest, page);
        const view = await guest.evaluate((id) => {
          const gm = window.gameManager;
          const { facingAngle, world } = gm.placedTokens.find((o) => o.id === id);
          return { facingAngle, world, camera: gm.threeSceneManager.snapshotView() };
        }, scout.tokenId);
        expect(view.camera.target).toEqual(view.world);
        expect(view.camera.yaw).toBeCloseTo(entering ? yaw : -Math.PI / 2, 4);
        expect(Math.sin(view.facingAngle)).toBeCloseTo(entering ? -1 : 1, 4);
      }
      await checkCourtyardExit(guest);
    });
    await expectNoSceneErrors(page);
  });
});

test('Three-Gate Bailey connects the working yard by curtain walk and Cart Gate deck', async ({
  page,
}) => {
  await withCastleReview(page, 'Three-Gate Bailey', async () => {
    const { walk } = await startCastleWalk(page);
    await walk('Stable bay, ready room and barracks', [
      [0, -21],
      [0, -15],
      [-16, -15],
      [-16, -19.75],
      [-16, -15],
      [-24.5, -15],
      'ready:entrance',
      'bunks:door:ready',
      'bunks:door:ready',
      'ready:entrance',
    ]);
    await walk('Corner turret roof, wall walk and gatehouse crossing', [
      [-30, -15],
      [-31, -22],
      'turret-cart-1-0:door:ward',
      'turret-cart-1-0:stair:turret-cart-1-1',
      'turret-cart-1-1:stair:turret-cart-1-roof',
      'turret-cart-1-1:stair:turret-cart-1-roof',
      'turret-cart-1-1:door:next',
      'turret-gate-cart-west-1:door:walk',
      'turret-gate-cart-west-1:stair:turret-gate-cart-west-2',
      'turret-gate-cart-west-2:door:gate',
      'turret-gate-cart-east-2:door:gate',
      'turret-gate-cart-east-1:stair:turret-gate-cart-east-2',
      'turret-gate-cart-east-0:stair:turret-gate-cart-east-1',
      'turret-gate-cart-east-0:door:ward',
    ]);
    const inside = (x, z) => [x * 1.75, z * 1.75];
    await walk('Inspection bay, receiving floor and issue counter', [
      [4.9, -15],
      [17, -15],
      [17, -19.75],
      [17, -15],
      [27, -15],
      'delivery:entrance',
      inside(29, -6),
      inside(27.44, -5.5),
    ]);
    await walk('Open repair bay, locked armoury, and both ways between the yard doors', [
      inside(29, -1.24),
      inside(27.44, 0.78),
      'delivery:door:armoury',
      inside(29, 7),
      'delivery:door:armoury',
      inside(29, -6),
      'issue:entrance',
      'issue:entrance',
      'delivery:entrance',
    ]);
    await walk('Staff table, laundry, screened basins and private sleeping room', [
      [27, -15],
      [34, -12],
      [34, 11],
      [29, 11],
      'staff-entry:entrance',
      inside(28.22, 14.89),
      inside(27.4, 16.02),
      inside(30.1, 15.36),
      inside(31.52, 15.22),
      inside(31.47, 14),
      inside(31.52, 15.22),
      'staff-entry:door:staff',
      inside(29, 19),
      'staff-entry:door:staff',
      'staff-entry:entrance',
    ]);
    await expectNoSceneErrors(page);
  });
});

async function checkCastleExit(page, scout, yaw) {
  const arrival = await page.evaluate((id) => {
    const gm = window.gameManager;
    const { world, facingAngle, mapId } = gm.placedTokens.find((t) => t.id === id);
    return { world, facingAngle, mapId, camera: gm.threeSceneManager.snapshotView() };
  }, scout.tokenId);
  expect(arrival.mapId).toBe(scout.ward);
  expect(arrival.camera.target).toEqual(arrival.world);
  expect(Math.cos(arrival.facingAngle + yaw)).toBeCloseTo(1, 5);
  expect(Math.cos(arrival.camera.yaw - yaw)).toBeCloseTo(1, 5);
  await checkCourtyardExit(page, yaw);
}

async function exerciseSpireGarden(page, guest, scout, entrance) {
  const popup = guest.getByRole('dialog', { name: 'Traversal options' });
  const open = popup.getByRole('button', { name: 'Open door', exact: true });
  const cross = popup.getByRole('button', { name: /^(Enter|Go through)/ });
  const select = () =>
    guest.evaluate((id) => {
      window.gameManager.playerApplication.traversalPopup.open(id, { clientX: 350, clientY: 300 });
    }, entrance.id);
  const denied = async () => {
    await select();
    await expect(open).toBeDisabled();
    await expect(open).toHaveAttribute('title', /Ask the DM/);
    await expect(popup.getByRole('button', { name: 'Unlock door' })).toHaveCount(0);
    await expect(cross).toBeDisabled();
  };
  const control = async (action, locked) => {
    await page.bringToFront();
    await clickLogicalBuildingDoor(page, entrance.id, true);
    const dialog = page.getByRole('dialog', { name: 'Traversal options' });
    await dialog.getByRole('button', { name: action, exact: true }).click();
    await page.waitForFunction(
      ({ id, locked }) => {
        const gm = window.gameManager;
        const door = gm.campaignWorld.getLogicalPassages().find((c) => c.id === id);
        return !gm.campaignViewBusy && door.locked === locked && !door.open;
      },
      { id: entrance.id, locked }
    );
    await page.keyboard.press('Escape');
    await guest.bringToFront();
    await guest.waitForFunction(
      ({ id, locked }) => {
        const gm = window.gameManager;
        const nearby = gm.playerInput.commands.getState().doors.find((c) => c.id === id);
        const passage = gm.campaignWorld.getLogicalPassages().find((c) => c.id === id);
        // Only nearby controls publish locks; the public opening exposes just its leaf.
        return nearby?.locked === locked && !nearby.open && passage?.open === false;
      },
      { id: entrance.id, locked }
    );
  };
  await denied();
  await control('Unlock door', false);
  await expect(open).toBeEnabled({ timeout: 30000 });
  await open.click();
  for (const target of [entrance.room, scout.ward]) {
    if (target === scout.ward) await select();
    await cross.click();
    await guest.waitForFunction(
      ({ target, id }) => {
        const gm = window.gameManager;
        return (
          gm.campaignMapId === target &&
          gm.placedTokens.some((t) => t.id === id && t.mapId === target)
        );
      },
      { target, id: scout.tokenId }
    );
    await waitForPlayerCheckpoint(guest, page);
    const position = await guest.evaluate(
      (id) => window.gameManager.placedTokens.find((t) => t.id === id).world,
      scout.tokenId
    );
    await expect
      .poll(() =>
        page.evaluate((id) => {
          const gm = window.gameManager;
          const actor = gm.placedTokens.find((t) => t.id === id);
          return {
            map: actor.mapId,
            position: actor.world,
            moving: gm.token3DAdapter.isMovementInProgress(actor),
          };
        }, scout.tokenId)
      )
      .toEqual({ map: target, position, moving: false });
  }
  await checkCastleExit(guest, scout, 0);
  await control('Close & lock door', true);
  await denied();
}

async function clickCastleLeaf(page, id) {
  const hit = await page.evaluate(async (id) => {
    const gm = window.gameManager;
    const { camera, three, scene, canvas } = gm.threeSceneManager;
    await gm.placeableMeshPool.whenSettled();
    scene.updateMatrixWorld(true);
    const leaf = scene.getObjectByName(`MapDoors:${id}`);
    if (!leaf?.visible || !leaf.material.map || scene.getObjectByName(`LogicalHatch:${id}`))
      throw new Error(`Missing or obscured native leaf ${id}`);
    const bounds = new three.Box3().setFromObject(leaf);
    const target = bounds.getCenter(new three.Vector3());
    const size = bounds.getSize(new three.Vector3());
    camera.position
      .copy(target)
      .add(size.y < 0.5 ? new three.Vector3(0.25, 3, 0.1) : new three.Vector3(1.2, 0.9, -1.6));
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    const rect = canvas.getBoundingClientRect();
    const p = target.project(camera);
    const x = rect.left + ((1 + p.x) * rect.width) / 2,
      y = rect.top + ((1 - p.y) * rect.height) / 2;
    return { id: gm.pickingService.pickConnectionSync(x, y)?.connection.id, x, y };
  }, id);
  expect(hit.id).toBe(id);
  await page.mouse.click(hit.x, hit.y);
}

async function walkCastlePlayer(page, guest, scout, point) {
  await guest.evaluate(
    async ({ tokenId, point }) => {
      const gm = window.gameManager,
        token = gm.placedTokens.find((t) => t.id === tokenId);
      const support = gm.campaignWorld.findLocalSupport(gm.campaignMapId, point, {
        geometry: gm.terrainEngine.geometry,
        clearanceFeet: 5,
      });
      const target = gm.spatial.worldToGrid(point.x, point.z);
      target.wallSurface = { point, kind: 'floor', surfaceId: support.id };
      const receipt = await gm.playerInput.requestMove(token, target);
      await receipt.presentation;
    },
    { tokenId: scout.tokenId, point }
  );
  await waitForPlayerCheckpoint(guest, page);
}

function castlePosition(point, digits = 10) {
  return Object.fromEntries(
    Object.entries(point).map(([axis, value]) => [axis, expect.closeTo(value, digits)])
  );
}

test('Minster Ward keeps a guest bedroom private across unlock, entry, return and relock', async ({
  page,
  browser,
}) => {
  await withCastleReview(page, 'Minster Ward', async ({ url }) => {
    const { scout, walk } = await startCastleWalk(page, [-18, 17]);
    await walk('Public reception to the sitting gallery', [
      'guest-entry-25',
      'guest:stair:MU22',
      [-8.3, 23.88, 3],
      { approach: 'guest3:door:inn3-east3', side: 0 },
    ]);
    const bedroom = await page.evaluate(async (scout) => {
      const gm = window.gameManager;
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
      const map = gm.campaignWorld.getMapSnapshot(gm.campaignMapId);
      const door = gm.campaignWorld
        .getConnections(map.id)
        .find((d) => d.id.endsWith(':inn3-east3'));
      const library = gm.characterServices.library;
      const guest = await library.create('Private lodger');
      await library.flush();
      const point = mapFeetToLocalWorld(map, { x: 50.25, y: 0, z: 32 });
      const { token } = await placeSavedCharacter(gm, guest, 10, 6, {
        appearance: 'knight',
        surface: { kind: 'floor', mapId: map.id, point },
      });
      await changeCampaignView(gm, { focusTokenId: scout.tokenId });
      await gm.sceneAutosave.flush();
      return {
        id: door.id,
        map: map.id,
        lodger: token.id,
        ends: door.ends.map((e) => mapFeetToLocalWorld(map, e.positionFeet)),
      };
    }, scout);
    await inviteCastleScout(
      page,
      browser,
      url,
      scout,
      async (guest) => {
        const popup = guest.getByRole('dialog', { name: 'Traversal options' });
        const view = async (client) =>
          client.evaluate(
            ({ scout, bedroom }) => {
              const gm = window.gameManager;
              const actor = gm.placedTokens.find((t) => t.id === scout.tokenId);
              const door = gm.campaignWorld
                .getConnections(bedroom.map)
                .find((d) => d.id === bedroom.id);
              return {
                map: actor.mapId,
                position: actor.world,
                facing: actor.facingAngle,
                open: door.open,
                locked: door.locked,
                moving: gm.token3DAdapter.isMovementInProgress(actor),
                seesLodger: gm.placedTokens.some((t) => t.id === bedroom.lodger),
              };
            },
            { scout, bedroom }
          );
        const sync = async (index, open, locked) => {
          await expect
            .poll(() => view(guest), { timeout: 45000 })
            .toMatchObject({
              map: bedroom.map,
              position: castlePosition(bedroom.ends[index], 5),
              open,
              locked,
              moving: false,
              seesLodger: open,
            });
          const { facing, position } = await view(guest);
          await expect
            .poll(() => view(page), { timeout: 45000 })
            .toMatchObject({ facing, position, open, locked, moving: false, seesLodger: true });
        };
        const dm = async (action) => {
          await page.bringToFront();
          await clickCastleLeaf(page, bedroom.id);
          const panel = page.getByRole('dialog', { name: 'Traversal options' });
          await panel.getByRole('button', { name: action, exact: true }).click();
          await page.waitForFunction(() => !window.gameManager.campaignViewBusy);
          await page.keyboard.press('Escape');
          await guest.bringToFront();
        };
        await sync(0, false, true);
        await clickCastleLeaf(guest, bedroom.id);
        const open = popup.getByRole('button', { name: 'Open door', exact: true });
        await expect(open).toBeDisabled();
        await expect(open).toHaveAttribute('title', /Ask the DM/);
        await expect(popup.getByRole('button', { name: 'Unlock door' })).toHaveCount(0);
        await dm('Unlock door');
        await sync(0, false, false);
        await expect(open).toBeEnabled();
        await open.click();
        await waitForPlayerCheckpoint(guest, page);
        await sync(0, true, false);
        await guest.keyboard.press('Escape');
        // Local partitions have no map transition. Walk through the actual opening.
        for (const index of [1, 0]) {
          await walkCastlePlayer(page, guest, scout, bedroom.ends[index]);
          await sync(index, true, false);
        }
        await dm('Close & lock door');
        await sync(0, false, true);
        await clickCastleLeaf(guest, bedroom.id);
        await expect(open).toBeDisabled();
        await expect(open).toHaveAttribute('title', /Ask the DM/);
      },
      bedroom.map
    );
    await expectNoSceneErrors(page);
  });
});

test('Minster Ward guards the Market flank and connects the Foundry wall to the central watch', async ({
  page,
}) => {
  await withCastleReview(page, 'Minster Ward', async () => {
    const { scout, walk } = await startCastleWalk(page);
    await walk('Market entrance to the north patrol', [
      [56, -28],
      [52, -28],
      'turret-m-north-0:door:ward',
      'turret-m-north-0:stair:turret-m-north-1',
      'turret-m-north-1:door:north',
      'turret-e-1:door:south',
      'turret-e-1:door:west',
    ]);
    await walk('Over Foundry and into the four-way watch', [
      'turret-2-east-1:door:east',
      'turret-2-east-1:stair:turret-2-east-2',
      'turret-2-east-2:door:gate',
      'turret-2-west-2:door:gate',
      'turret-2-west-1:stair:turret-2-west-2',
      'turret-2-west-1:door:west',
      'hub4-entry-1',
      'hub:stair:MU1',
    ]);
    const locked = await page.evaluate(() => {
      const world = window.gameManager.campaignWorld;
      return {
        watch: world.getLogicalPassages().find((p) => p.id.endsWith(':hub-entry-0')).locked,
        guards: world.getConnections().filter((c) => c.id.endsWith(':door:ward') && c.locked)
          .length,
      };
    });
    expect(locked).toEqual({ watch: true, guards: 23 });
    await walk('Unlock the separate street exit', ['hub-entry-0']);
    await checkCastleExit(page, scout, -Math.PI / 4);
    await expectNoSceneErrors(page);
  });
});

test('Minster Ward runs eight independent grilles and restores market day', async ({ page }) => {
  await withCastleReview(page, 'Minster Ward', async ({ gates }) => {
    for (const id of gates) await test.step(id, () => exerciseNativeGate(page, id));
    await expectNoSceneErrors(page);
  });
});

test('Minster Ward links Market Gate to the keyless circuit on all three levels', async ({
  page,
}) => {
  await withCastleReview(page, 'Minster Ward', async () => {
    const { scout, walk } = await startCastleWalk(page);
    const room = scout.ward.replace(/-exterior$/, '');
    await walk('Market street and hall frontage', [
      [56, -28],
      [28, -28],
      [11, -28],
      { approach: 'market-entry-15' },
    ]);
    const popup = page.getByRole('dialog', { name: 'Traversal options' });
    await clickCastleLeaf(page, `${room}:market:door:market-entry-15`);
    await popup.getByRole('button', { name: 'Open door', exact: true }).click();
    await expect(popup.getByRole('button', { name: 'Close door', exact: true })).toBeEnabled();
    await page.keyboard.press('Escape');
    await walk('Into the public stalls', ['market-entry-15']);
    await clickLogicalBuildingDoor(page, `${room}:market:window:84`, false);
    await expect(popup).toContainText(/window/i);
    await page.keyboard.press('Escape');
    await walk('Out the second door', ['market-entry-16']);
    await checkCastleExit(page, scout, 0);
    await walk('Foundry gate to the hatch in the craft yard', [
      [16, -18.75],
      [28, -18.75],
      [28, 0],
      [28, 27],
      [33, 27],
      { approach: 'b1:stair:D' },
    ]);
    const locks = () =>
      page.evaluate(() => {
        const world = window.gameManager.campaignWorld;
        return [...world.getConnections(), ...world.getLogicalPassages()]
          .filter((c) => c.locked)
          .map((c) => c.id)
          .sort();
      });
    const before = await locks();
    expect(before).toHaveLength(72);
    const lid = `${room}:b1:stair:D`;
    await clickCastleLeaf(page, lid);
    await popup.getByRole('button', { name: 'Open hatch' }).click();
    await page.waitForFunction(
      (id) =>
        !!window.gameManager.threeSceneManager.scene.getObjectByName(`InteriorStairPreview:${id}`),
      lid
    );
    await page.keyboard.press('Escape');
    await walk('B1 ring: craft to civic', [
      'b1:stair:D',
      [28, 26.5, -4],
      [23, 23, -4],
      [24, 12, -4],
      [28, 0, -4],
      [30.5, -16, -4],
    ]);
    await walk('B2 east depot to B3', [
      'b2:stair:S1',
      [33.5, -14, -8],
      [33.5, -8, -8],
      'b3:stair:S4',
    ]);
    await walk('Through the sluice vault and buried hall', [
      [24, -10, -12],
      [12, -12, -12],
      [-8, -10, -12],
      [-20, -4, -12],
      [-10, 1, -12],
      [-3, 7, -12],
      [0, 11, -12],
      'b3:stair:S3',
    ]);
    await walk('Dry western ledge and the manor stair', [
      [-5, 12, -8],
      [-12, 6.5, -8],
      [-24, 6.5, -8],
      [-29.5, 6.5, -8],
      [-29.5, 13.5, -8],
      [-31, 22, -8],
      'b2:stair:S2',
    ]);
    await walk('Finish the ring and return to day', [
      [-25.5, 28, -4],
      [-22, 26, -4],
      [-9, 25, -4],
      [0, 28, -4],
      [12, 26, -4],
      [28, 26.5, -4],
      'b1:stair:D',
    ]);
    expect(await page.evaluate(() => window.gameManager.campaignMapId)).toBe(scout.ward);
    expect(await locks()).toEqual(before);
    await expectNoSceneErrors(page);
  });
});

async function clickCastleStep(page, id) {
  const hit = await page.evaluate((id) => {
    const gm = window.gameManager;
    const { scene, camera, canvas, three } = gm.threeSceneManager;
    const foot = scene.getObjectByName(`LogicalStairFootHit:${id}`);
    const points = foot.geometry.getAttribute('position');
    const target = new three.Vector3();
    for (let i = points.count - 3; i < points.count; i++)
      target.add(new three.Vector3().fromBufferAttribute(points, i));
    target.divideScalar(3);
    camera.position.copy(target).add(new three.Vector3(0, 1.5, -0.08));
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const rect = canvas.getBoundingClientRect(),
      p = target.project(camera);
    const x = rect.left + ((1 + p.x) * rect.width) / 2,
      y = rect.top + ((1 - p.y) * rect.height) / 2;
    return { id: gm.pickingService.pickConnectionSync(x, y)?.connection.id, x, y };
  }, id);
  expect(hit.id).toBe(id);
  await page.mouse.click(hit.x, hit.y);
}

test('Minster Ward lets an invited Scout work the craft hatch from both landings and resume on a tread', async ({
  page,
  browser,
}) => {
  await withCastleReview(page, 'Minster Ward', async ({ url }) => {
    const { scout, walk } = await startCastleWalk(page, [33, 27]);
    await walk('Step onto the craft landing', [{ approach: 'b1:stair:D' }]);
    const { id, below, lower, upper, crypt, passage } = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { mapFeetToLocalWorld, campaignToLocalWorld } =
        await import('/src/campaigns/CampaignCoordinates.js');
      const { id, ends } = gm.campaignWorld.getLogicalPassages().find((p) => p.castleStair === 'D');
      const [lower, upper] = ends.map((e) =>
        mapFeetToLocalWorld(gm.campaignWorld.getMapSnapshot(e.mapId), e.landingFeet)
      );
      const board = gm.campaignWorld.getMapSnapshot(ends[0].mapId);
      const site = (x, z) =>
        campaignToLocalWorld(board, { x: x / 0.3, y: board.originFeet.y, z: z / 0.3 });
      return {
        id,
        below: board.id,
        lower,
        upper,
        crypt: site(-42, -37),
        passage: [site(28, 26.5), site(25, 25), site(23, 23), site(23.5, 17)],
      };
    });
    await inviteCastleScout(page, browser, url, scout, async (guest) => {
      const dialog = guest.getByRole('dialog', { name: 'Traversal options' });
      const position = (client) =>
        client.evaluate(
          ({ id, tokenId }) => {
            const gm = window.gameManager;
            const actor = gm.placedTokens.find((t) => t.id === tokenId);
            const p = gm.campaignWorld
              .getLogicalPassages(gm.campaignMapId)
              .find((p) => p.id === id);
            return {
              area: actor.mapId,
              world: actor.world,
              open: p.open,
              facing: actor.facingAngle,
            };
          },
          { id, tokenId: scout.tokenId }
        );
      const synced = async (area, open) => {
        await waitForPlayerCheckpoint(guest, page);
        const state = await position(guest);
        expect(state).toMatchObject({ area, open });
        // Local and campaign feet round-trip through different floor origins.
        await expect
          .poll(() => position(page), { timeout: 45000 })
          .toEqual({ ...state, world: castlePosition(state.world) });
        expect(
          await guest.evaluate(() => window.gameManager.campaignWorld.listMaps().map((m) => m.id))
        ).toEqual([area]);
        return state.world;
      };
      const operate = async (area, open) => {
        await dialog
          .getByRole('button', { name: open ? 'Open hatch' : 'Close hatch', exact: true })
          .click();
        await guest.waitForFunction(
          ({ id, open }) => {
            const gm = window.gameManager;
            return (
              gm.campaignWorld.getLogicalPassages(gm.campaignMapId).find((p) => p.id === id)
                ?.open === open
            );
          },
          { id, open }
        );
        await synced(area, open);
        await guest.keyboard.press('Escape');
      };
      const cross = async (area) => {
        await dialog.getByRole('button', { name: /^Walk stairs/ }).click();
        return synced(area, true);
      };
      await clickCastleLeaf(guest, id);
      await operate(scout.ward, true);
      await guest.waitForFunction(
        (id) =>
          !!window.gameManager.threeSceneManager.scene.getObjectByName(
            `InteriorStairPreview:${id}`
          ),
        id
      );
      await clickLogicalStair(guest, id, true);
      const first = await cross(below);
      expect(first.y).toBeGreaterThan(lower.y);
      await walkCastlePlayer(page, guest, scout, lower);
      expect(await synced(below, true)).toEqual(castlePosition(lower));
      const visibleBelow = (client) =>
        client.evaluate(
          ({ below, lower, crypt }) => {
            const world = window.gameManager.campaignWorld;
            const { terrain } = world.getMapSnapshot(below);
            const geometry = world.getMapGeometry(below);
            const floor = (point) =>
              !!world.findLocalSupport(below, point, { geometry, clearanceFeet: 5 });
            return {
              craft: floor(lower),
              crypt: floor(crypt),
              tombs: terrain.placeables.filter((p) => p.modelKey.includes('sarcophagus')).length,
              doors: world.getConnections(below).filter((c) => c.kind === 'door').length,
              stairs: world.getLogicalPassages(below).map((p) => p.id),
            };
          },
          { below, lower, crypt }
        );
      expect(await visibleBelow(page)).toMatchObject({
        craft: true,
        crypt: true,
        tombs: 6,
        doors: 4,
      });
      const craft = { craft: true, crypt: false, tombs: 0, doors: 0, stairs: [id] };
      expect(await visibleBelow(guest)).toEqual(craft);
      for (const point of passage) await walkCastlePlayer(page, guest, scout, point);
      expect(await visibleBelow(guest)).toEqual({ ...craft, craft: false, stairs: [] });
      for (const point of [...passage.slice(0, -1).reverse(), lower])
        await walkCastlePlayer(page, guest, scout, point);
      expect(await synced(below, true)).toEqual(castlePosition(lower));
      expect(await visibleBelow(guest)).toEqual(craft);
      for (const open of [false, true]) {
        await clickCastleStep(guest, id);
        await operate(below, open);
      }
      await clickCastleStep(guest, id);
      const stop = await cross(below);
      expect(stop.y).toBeGreaterThan(first.y);
      await expectNoSceneErrors(guest);
      await guest.reload();
      await waitForPlayerApplication(guest);
      expect(await synced(below, true)).toEqual(castlePosition(stop));
      await clickCastleStep(guest, id);
      expect(await cross(scout.ward)).toEqual(castlePosition(upper));
      await clickLogicalStair(guest, id, true);
      await operate(scout.ward, false);
    });
    await expectNoSceneErrors(page);
  });
});

async function clickAlarmRung(page, id, level) {
  const hit = await page.evaluate(async (level) => {
    const gm = window.gameManager;
    const { scene, camera, canvas, three } = gm.threeSceneManager;
    await gm.placeableMeshPool.whenSettled();
    scene.updateMatrixWorld(true);
    const part = scene.getObjectByName(`Placeables:hearthfold-minster-alarm-ladder-${level}`);
    if (!part?.visible || part.count !== 1)
      throw new Error(`Missing alarm ladder on level ${level}`);
    const bounds = new three.Box3().setFromObject(part);
    const center = bounds.getCenter(new three.Vector3());
    // The invited player sees both floors here. Stay below the upper deck.
    camera.position.copy(center).add(new three.Vector3(0.75, 0.85, -1.95));
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
    // Aim between the rails, at a rung clear of the Scout on each landing.
    const rung = new three.Vector3().lerpVectors(bounds.min, bounds.max, 0.58);
    rung.x = center.x;
    const p = rung.project(camera);
    const rect = canvas.getBoundingClientRect();
    const x = rect.left + ((1 + p.x) * rect.width) / 2;
    const y = rect.top + ((1 - p.y) * rect.height) / 2;
    return { x, y, id: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
  }, level);
  expect(hit.id).toBe(id);
  await page.mouse.click(hit.x, hit.y);
}

test('Minster Ward connects the Great Hall service doors, crypt, belfry and original alarm ladder', async ({
  page,
  browser,
}) => {
  await withCastleReview(page, 'Minster Ward', async ({ url }) => {
    const { walk, scout } = await startCastleWalk(page, [-36, 22.5]);
    await walk('Formal entrance', ['hall-entry-20']);
    const clusters = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      const count = (key) =>
        gm.threeSceneManager.scene.getObjectByName(`Placeables:hearthfold-${key}`)?.count;
      return [
        count('civic-table-feast-long-01'),
        count('cottage-chair'),
        count('civic-chandelier-iron-ring-01'),
      ];
    });
    expect(clusters).toEqual([4, 32, 4]);
    await walk('Serve from the range and clear through the buttery', [
      'hot:door:hot-hall',
      'hot:door:return-hall',
      'hall-entry-20',
    ]);
    await walk('Orchard gate to the Minster', [
      [-36, 22.5],
      [-18, 22.5],
      [-18, 5.3],
      [-28, 5.3],
      [-28, -5.4],
      [-22, -5.4],
      [-22, -31],
      [-36, -31],
      [-36, -40],
      'nave-entry-1',
    ]);
    await walk('Down to the locked crypt and back', ['b1:stair:A', 'b1:stair:A']);
    await walk('Climb the alarm ladder', [
      'bell:door:bell-nave',
      'bell:stair:MU5',
      [-73.52, -62.28, 4],
      'bell4:ladder:MU6',
    ]);
    expect(
      await page.evaluate(() => {
        const scene = window.gameManager.threeSceneManager.scene;
        return ['minster-alarm-ladder-1', 'civic-bell-alarm-frame-01'].map(
          (key) => scene.getObjectByName(`Placeables:hearthfold-${key}`)?.count
        );
      })
    ).toEqual([1, 1]);
    await walk('Descend, back clear of the rails and stand beside the ladder', [
      'bell4:ladder:MU6',
      [-73.52, -62.28, 4],
      [-74.25, -60.75, 4],
    ]);
    const { id, landings } = await page.evaluate(async () => {
      const world = window.gameManager.campaignWorld;
      const { mapFeetToLocalWorld } = await import('/src/campaigns/CampaignCoordinates.js');
      const { id, ends } = world.getConnections().find((c) => c.kind === 'ladder');
      return {
        id,
        landings: ends.map(({ mapId, positionFeet }) => ({
          area: mapId,
          world: mapFeetToLocalWorld(world.getMapSnapshot(mapId), positionFeet),
        })),
      };
    });
    await inviteCastleScout(
      page,
      browser,
      url,
      scout,
      async (guest) => {
        const position = (client) =>
          client.evaluate((tokenId) => {
            const gm = window.gameManager;
            const token = gm.placedTokens.find((t) => t.id === tokenId);
            return {
              area: token?.mapId,
              world: token?.world,
              moving: token && gm.token3DAdapter.isMovementInProgress(token),
            };
          }, scout.tokenId);
        const atLanding = async ({ area, world }) => {
          await waitForPlayerCheckpoint(guest, page);
          for (const client of [guest, page])
            await expect
              .poll(() => position(client), { timeout: 45000 })
              .toEqual({ area, world: castlePosition(world), moving: false });
        };
        const panel = guest.getByRole('dialog', { name: 'Traversal options' });
        const offer = panel.getByRole('button', { name: 'Use ladder (30 ft)', exact: true });
        expect((await position(guest)).world).not.toEqual(castlePosition(landings[0].world));
        for (const index of [1, 0]) {
          await clickAlarmRung(guest, id, 1 - index);
          await expect(offer).toBeEnabled({ timeout: 30000 });
          // The first click must walk to the mount and offer the climb without a second click.
          if (index === 1) await atLanding(landings[0]);
          await offer.click();
          await atLanding(landings[index]);
        }
      },
      landings.map((p) => p.area)
    );
    await walk('Leave the bell tower', [
      [-73.52, -62.28, 4],
      'bell:stair:MU5',
      'bell:door:bell-nave',
      'nave-entry-1',
    ]);
    await expectNoSceneErrors(page);
  });
});

async function checkGrandStairFinish() {
  const gm = window.gameManager;
  const { scene, three } = gm.threeSceneManager;
  const world = gm.campaignWorld;
  const stair = world.getConnections(gm.campaignMapId).find((c) => c.kind === 'stairs');
  const { getBiomeSceneryAsset } = await import('/src/config/assets/BiomeSceneryAssets.js');
  const mesh = scene.children.find(
    (object) =>
      object.visible &&
      object.count &&
      getBiomeSceneryAsset(object.name.replace(/^Placeables:/, ''))?.source ===
        'HF_Dun_Stairs_Straight_01'
  );
  if (!mesh?.material.map) throw new Error('Missing native grand stair');
  mesh.updateMatrixWorld(true);
  const metre = gm.spatial.tileWorldSize / 1.5;
  const down = new three.Raycaster(new three.Vector3(), new three.Vector3(0, -1, 0));
  const tones = new Set();
  for (const step of stair.pathFeet) {
    const p = world.toMapPosition(gm.campaignMapId, step);
    // Sweep across the tread, including the two former moss patches and the block joints.
    for (const dz of [-0.1, 0, 0.12])
      for (let i = -38; i <= 38; i++) {
        down.ray.origin.set(p.x + i * 0.05 * metre, p.y + 0.4 * metre, p.z + dz * metre);
        const hit = down.intersectObject(mesh, false)[0];
        if (!hit || Math.abs(hit.point.y - p.y) > 0.02 * metre)
          throw new Error(`Uneven or obstructed grand stair at ${JSON.stringify(step)}`);
        tones.add(Math.floor(hit.uv.x * 16));
      }
  }
  return { treads: stair.pathFeet.length, tones: tones.size };
}

test('Honour Spire opens the raised Hall to visitors but keeps the garden under DM control after restart', async ({
  page,
  browser,
}) => {
  await withCastleReview(page, 'Honour Spire', async ({ gates, restart }) => {
    expect(await page.evaluate(checkCastleMasonry)).toBe(55);
    await exerciseNativeGate(page, gates[0]);
    const { scout, walk } = await startCastleWalk(page);
    const initial = await page.evaluate(castleCheckpoint, scout.tokenId);
    expect(initial.locks).toHaveLength(29);
    await walk('Gate, porch and receiving gallery', [
      [0, -20],
      [0, -15.5],
      [0, -4],
      'receive:entrance',
      'receive:door:sw0',
      'receive:door:sw0',
    ]);
    expect(await page.evaluate(checkGrandStairFinish)).toEqual({ treads: 16, tones: 1 });
    await walk('Grand stair and side chapel', ['receive:stair:landing', 'landing:door:chapel']);
    await test.step('Select the Vestry by clicking the chapel leaf from above the aisle', async () => {
      const point = await page.evaluate(async () => {
        const gm = window.gameManager;
        const manager = gm.threeSceneManager;
        const leaf = manager.scene.getObjectByName(`MapDoors:${gm.campaignMapId}:door:sw1`);
        if (!leaf?.visible) throw new Error('Missing chapel door to the Vestry');
        const center = new manager.three.Box3()
          .setFromObject(leaf)
          .getCenter(new manager.three.Vector3());
        manager.restoreView({
          ...manager.snapshotView(),
          target: center,
          yaw: 1.7,
          pitch: 0.42,
          zoom: 1.91,
          topDown: false,
        });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = manager.canvas.getBoundingClientRect();
        center.project(manager.camera);
        return {
          x: rect.left + ((1 + center.x) * rect.width) / 2,
          y: rect.top + ((1 - center.y) * rect.height) / 2,
        };
      });
      await page.mouse.click(point.x, point.y);
      const dialog = page.getByRole('dialog', { name: 'Traversal options' });
      await expect(dialog.getByRole('heading')).toContainText('Vestry');
      await page.keyboard.press('Escape');
    });
    await walk('Vestry, drawing room and ceremonial aisle', [
      'chapel:door:sw1',
      'chapel:door:sw1',
      'landing:door:chapel',
      // The audience mark (18.62 m in plan) leaves room for the Scout in front of the dais.
      'landing:door:salon',
      'landing:door:salon',
      'landing:door:hall',
      [0, 18.62 * 1.5, 4],
      'landing:door:hall',
      'receive:stair:landing',
      'receive:entrance',
    ]);
    await checkCastleExit(page, scout, -Math.PI / 2);
    await walk('Carry the same Scout to the locked garden door', [
      [0, -10],
      [10, -10],
      [17, -3],
      [17, 18],
      { approach: 'garden:entrance' },
    ]);
    const before = await page.evaluate(castleCheckpoint, scout.tokenId);
    expect(before).toMatchObject({
      saved: true,
      dirty: false,
      writing: false,
      error: null,
      mapId: scout.ward,
      focus: scout.tokenId,
      scout: { id: scout.tokenId, characterId: scout.characterId, mapId: scout.ward },
      walking: 'physical',
      entrance: { open: false, locked: true },
      locks: initial.locks,
    });
    await expectNoSceneErrors(page);
    const url = await restart();
    expect(await page.evaluate(castleCheckpoint, scout.tokenId)).toEqual(before);
    await inviteCastleScout(page, browser, url, scout, (guest) =>
      exerciseSpireGarden(page, guest, scout, before.entrance)
    );
    await expectNoSceneErrors(page);
  });
});

test('Honour Spire separates guest chambers and the private household from the Crown stair', async ({
  page,
}) => {
  await withCastleReview(page, 'Honour Spire', async () => {
    const { scout, walk } = await startCastleWalk(page);
    await walk('Southeast stair, open gallery returns, both bedchambers and the library', [
      [0, -15.5],
      [0, -4],
      'receive:entrance',
      'se0:door:receive',
      'se0:stair:se1',
      'se1:stair:se2',
      'guest:door:se2',
      [7.5, 3, 8],
      'guest:door:guestE',
      'guest:door:guestE',
      'guest:door:guestW',
      'guest:door:guestW',
      [-7.5, 3, 8],
      'guest:door:sw2',
      'guest:door:sw2',
      'guest:door:se2',
      'se1:stair:se2',
      'se1:door:landing',
      'landing:door:hall',
    ]);
    await walk('Throne-side guard to family dining, royal gallery, bed, bath and study', [
      'hall:door:guard',
      'ne1:door:guard',
      'ne1:door:private',
      'private:door:dine',
      'china:door:dine',
      'china:door:dine',
      'private:door:dine',
      'ne1:door:private',
      'ne1:stair:ne2',
      'ne2:door:ante',
      'ante:door:bed',
      'ante:door:bed',
      'ante:door:robe',
      'ante:door:robe',
      'ante:door:study',
      'ante:door:study',
      'ne2:door:ante',
      'ne1:stair:ne2',
      'ne0:stair:ne1',
      'ne0:door:lower',
      'lower:door:linen',
      'lower:door:linen',
      'lower:door:garden',
      'garden:entrance',
    ]);
    await checkCastleExit(page, scout, 0);
    await walk('Independent rear entrance to the lookout past three locked rooms', [
      [17, 18],
      [17, 29],
      [13, 33],
      [0, 33],
      'c0:entrance',
      'c0:stair:c1',
      'c1:stair:c2',
      'c2:stair:c3',
      'c3:stair:c4',
      [2.835, 41.43, 16],
    ]);
    expect(
      await page.evaluate(
        () =>
          window.gameManager.campaignWorld
            .getConnections()
            .filter((c) => c.locked && /:door:(audience|treasury|maps)$/.test(c.id)).length
      )
    ).toBe(3);
    await walk('Unlock the business rooms separately, then connect to the high and low guard', [
      'c3:stair:c4',
      'c3:door:maps',
      'c3:door:maps',
      'c2:stair:c3',
      'c2:door:treasury',
      'c2:door:treasury',
      'c1:stair:c2',
      'c1:door:audience',
      'c1:door:audience',
      'c1:door:guard',
      'c1:door:guard',
      'c0:stair:c1',
      'c0:door:post',
      'post:door:issue',
      'post:door:issue',
      'c0:door:post',
      'c0:entrance',
    ]);
    await checkCastleExit(page, scout, Math.PI / 2);
    await expectNoSceneErrors(page);
  });
});

test('Honour Spire serves the Hall and clears by a separate stair, with a working lower household', async ({
  page,
}) => {
  await withCastleReview(page, 'Honour Spire', async () => {
    const { scout, walk } = await startCastleWalk(page);
    await walk('West road, well, larder, hot kitchen and serving flight', [
      [0, -12],
      [-12, -12],
      [-19, -5],
      [-19, 13],
      [-19, 18.2],
      [-19, 13],
      'dock:entrance',
      'dock:door:cook',
      'cook:stair:serve',
      'serve:door:hall',
    ]);
    await walk('Clearing, airing room, scullery and preparation stores', [
      'hall:door:clear',
      'nw1:door:clear',
      'nw1:stair:nw2',
      'nw1:stair:nw2',
      'nw0:stair:nw1',
      'nw0:door:sluice',
      'nw0:door:sluice',
      'cook:door:nw0',
      'cook:door:casks',
      'pass:door:casks',
    ]);
    await walk('Estate office, barracks, mess, staff beds and washroom', [
      'pass:door:clerk',
      'pass:door:clerk',
      'receive:door:pass',
      'receive:door:ready',
      'bunks:door:ready',
      'bunks:door:ready',
      'receive:door:ready',
      'receive:door:pass',
      'mess:door:pass',
      'staffLobby:door:mess',
      'staffLobby:door:staff',
      'staffLobby:door:staff',
      'staffLobby:door:wash',
      'staffLobby:door:wash',
      'staffLobby:door:mess',
      'dock:door:mess',
      'dock:entrance',
    ]);
    await checkCastleExit(page, scout, Math.PI);
    await expectNoSceneErrors(page);
  });
});

test('Honour Spire patrols all six conical towers via the high crossing and continuous curtain', async ({
  page,
}) => {
  await withCastleReview(page, 'Honour Spire', async () => {
    const { walk } = await startCastleWalk(page);
    const tower = (n) => `turret-honour-${n}`;
    const west = 'turret-gate-honour-west',
      east = 'turret-gate-honour-east';
    const stair = (name, i = 0) => `${name}-${i}:stair:${name}-${i + 1}`;
    await walk('Climb from the ward, cross the gate, descend to the curtain', [
      [0, -15.5],
      [-4.9, -15.5],
      `${west}-0:door:ward`,
      stair(west),
      stair(west, 1),
      `${west}-2:door:gate`,
      `${east}-2:door:gate`,
      stair(east, 1),
      `${east}-1:door:walk`,
    ]);
    await walk('Walk through all four corner towers and return to the starting gate', [
      ...[
        [3, 26, 8],
        [4, 0, 36],
        [5, -26, 8],
        [1, -15, -20],
      ].flatMap(([key, x, z]) => [
        `${tower(key)}-1:door:previous`,
        `${tower(key)}-1:door:next`,
        [x, z, 4.2],
      ]),
      `${west}-1:door:walk`,
      stair(west),
      `${west}-0:door:ward`,
    ]);
    await expectNoSceneErrors(page);
  });
});

const sceneryCases = BIOME_GENERATION_FAMILIES.flatMap((family) =>
  family.key === 'underground'
    ? family.variants.map((variant) => ({
        ...family,
        key: `${family.key}-${variant.key}`,
        label: `${family.label}: ${variant.label}`,
        variants: [variant],
      }))
    : [family]
);

for (const family of sceneryCases) {
  test(`Hearthfold ${family.label} scenery stages and renders for every selectable variant`, async ({
    page,
  }, testInfo) => {
    test.skip(
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The private Hearthfold preview key is not configured'
    );
    setBrowserTestTimeout(360000);
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), `taverntable-hearthfold-${family.key}-`)
    );
    let protectedHost;
    try {
      const host = launchHearthfoldHost(directory);
      protectedHost = host.childProcess;
      await page.goto(await host.ready);
      const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
      await login
        .getByLabel('Host access key')
        .fill((await fs.readFile(path.join(directory, 'host-access-key'), 'utf8')).trim());
      await login.getByRole('button', { name: 'Sign in as host' }).click();
      const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
      await picker
        .getByLabel('Campaign name', { exact: true })
        .fill(`Hearthfold ${family.label} fixture`);
      await picker.getByLabel('Campaign ruleset').selectOption('2014');
      await picker.getByRole('button', { name: 'Create & open campaign' }).click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      const keys = family.variants.map(({ key }) => key);
      const snapshots = new Set([
        'grassland',
        'desertHot',
        'oasis',
        'glacier',
        'swamp',
        'ocean',
        'fungalGrove',
        'crystalSpires',
        'obsidianPlain',
        'astralPlateau',
        'graveyard',
      ]);
      for (const biomeKey of keys) {
        await page.evaluate(async (biomeKey) => {
          const gm = window.gameManager;
          const { normalizeBiomeGenerationChoices } =
            await import('/src/config/biome/BiomeGenerationFamilies.js');
          const { CAVERN_BIOME_KEYS } = await import('/src/config/biome/BiomeConstants.js');
          const { replaceCampaignBiome, replaceCampaignDungeonInterior } =
            await import('/src/campaigns/CampaignBiomeGeneration.js');
          const options = normalizeBiomeGenerationChoices(biomeKey, {
            variant: biomeKey,
            assetPack: 'hearthfold',
          });
          delete options.canvasScale;
          try {
            if (biomeKey === 'dungeon' || CAVERN_BIOME_KEYS.includes(biomeKey)) {
              const { createAutomaticInteriorPlan } =
                await import('/src/campaigns/InteriorLayoutGeneration.js');
              const plan = createAutomaticInteriorPlan({
                biomeKey,
                cols: 25,
                rows: 25,
                seed: 42,
                floors: [{ id: 'floor', elevationFeet: 0, roomCount: 1 }],
              });
              await replaceCampaignDungeonInterior(gm, plan, {
                ...options,
                seed: 42,
                replaceInterior: true,
              });
            } else {
              await replaceCampaignBiome(
                gm,
                { ...options, seed: 42, structures: false },
                { cols: 25, rows: 25 }
              );
            }
            await gm.placeableMeshPool.whenSettled();
            await gm.sceneAutosave.flush();
            const placements = await gm.placeableMeshPool.snapshotPlacements();
            if (
              !placements.length ||
              placements.some(({ modelKey }) => !modelKey?.startsWith('hearthfold-'))
            )
              throw new Error('The rendered scenery is missing or uses another asset pack');
            await new Promise((resolve) => requestAnimationFrame(resolve));
          } catch (error) {
            throw new Error(`Hearthfold ${biomeKey} failed: ${error.message}`, { cause: error });
          }
        }, biomeKey);
        await page.waitForFunction(
          (key) =>
            window.gameManager?.terrainEngine?.biomeKey === key &&
            !window.gameManager?.terrainRebuilder?._timer &&
            window.gameManager?.threeSceneManager?.scene.getObjectByName('TerrainMesh'),
          biomeKey
        );
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        if (snapshots.has(biomeKey))
          await page.screenshot({ path: testInfo.outputPath(`${biomeKey}.png`) });
      }
    } finally {
      await stopFixtureHost(protectedHost);
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
}
