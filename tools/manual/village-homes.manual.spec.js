const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const stableStringify = require('fast-json-stable-stringify');
const { expect } = require('@playwright/test');
const {
  test,
  fixtureState,
  installFixtureHooks,
  expectMountedInteriorWindows,
  expectVisibleInteriorWindowsHaveWalls,
  clickLogicalBuildingDoor,
  clickLogicalStair,
  createBrowserContext,
  openPlayerPage,
  waitForPlayerCheckpoint,
} = require('../../tests/helpers/localHostBrowserFixtures.js');

installFixtureHooks();

async function auditPlayability(page, testInfo) {
  const report = await page.evaluate(async () => {
    const gm = window.gameManager;
    const { default: CampaignWorld } = await import('/src/campaigns/CampaignWorld.js');
    const { logicalPassageEndpoint, logicalStairLowerEntry } =
      await import('/src/campaigns/CampaignLogicalPassageTravel.js');
    const {
      ConnectionUnavailableError,
      connectionFeatureBounds,
      connectionOpeningAxis,
      windowCreatureDimensions,
    } = await import('/src/campaigns/CampaignConnectionGeometry.js');
    const library = gm.characterServices.library;
    const world = CampaignWorld.fromScene(gm.campaignWorld.save(), {
      ruleset: library.ruleset,
      library,
    });
    const passages = world.getLogicalPassages();
    const errors = [];
    const windowPlans = [];
    const axes = [];
    for (const door of [...passages, ...world.getConnections()].filter(
      ({ kind }) => kind === 'door'
    ))
      world.setDoorState(door.id, { open: true });
    const crossing = (passage, map, start, options = {}) => {
      try {
        return world.planLogicalPassage(passage.id, map.id, start, options);
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        errors.push({ passage: passage.id, map: map.name, error: error.message });
        return null;
      }
    };
    for (const passage of passages.filter(({ version }) => version === 5)) {
      for (const end of passage.ends) {
        const map = world.getMap(end.mapId);
        const point = logicalPassageEndpoint(map, end).world;
        const campaign = world.toCampaignPosition(map.id, point);
        const support = world.findSupportBelow(
          { ...campaign, y: campaign.y + 1e-5 },
          { mapId: map.id }
        );
        if (!support) throw new Error(`Missing door support: ${passage.id} on ${map.name}`);
        crossing(passage, map, {
          ...point,
          y: ((support.positionFeet.y - map.originFeet.y) * map.grid.tileWorldSize) / 5,
        });
      }
    }
    for (const passage of passages.filter(({ kind }) => kind === 'stairs')) {
      const flight = world.getPlannedStairLayout(passage.id);
      for (const end of passage.ends) {
        const map = world.getMap(end.mapId);
        crossing(
          passage,
          map,
          map.id === flight.lowerMapId
            ? logicalStairLowerEntry(map, flight, 0).world
            : logicalPassageEndpoint(map, end).world
        );
      }
    }
    for (const passage of passages.filter(({ version }) => version === 6)) {
      const owner = world.getMap(passage.ends[0].mapId);
      const connection = world.getConnections().find(({ id }) => id === passage.id);
      axes.push({
        id: passage.id,
        side: passage.ends[0].side,
        axis: connectionOpeningAxis(
          owner,
          connection,
          connectionFeatureBounds(world, connection)[0]
        ),
      });
      const end = passage.ends[1];
      const map = world.getMap(end.mapId);
      const entry = logicalPassageEndpoint(map, end);
      const creatureSize = passage.window.maxCreatureSize;
      const failures = [];
      let outward;
      for (const [dx, dz] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        const x = entry.gridX + dx;
        const z = entry.gridY + dz;
        if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows) continue;
        try {
          outward = world.planLogicalPassage(
            passage.id,
            map.id,
            {
              x: (x + 0.5) * map.grid.tileWorldSize,
              y: 0,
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
        errors.push({
          passage: passage.id,
          map: map.name,
          error: [...new Set(failures)].join('; '),
        });
        continue;
      }
      windowPlans.push({
        id: passage.id,
        creatureSize,
        targetMapId: outward.targetMapId,
        targetWorld: outward.targetWorld,
        pose: outward.targetPose,
        cost: outward.costFeet,
        sourceTile: map.grid.tileWorldSize,
        targetTile: world.getMap(outward.targetMapId).grid.tileWorldSize,
        opening: outward.openingCrossing,
        facade: passage.window.facade,
      });
      if (outward.targetMapId !== passage.ends[0].mapId)
        errors.push({ passage: passage.id, error: 'The complete climb did not cross the window' });
      if (passage.building.floor > 0) {
        const sill = world.getMapGeometry(owner.id).getVolume(passage.building.apertureId).bounds
          .min.y;
        const hands =
          (outward.targetWorld.y * 5) / owner.grid.tileWorldSize +
          windowCreatureDimensions(creatureSize).height;
        if (!['ledge', 'grip'].includes(outward.targetPose.kind) || Math.abs(hands - sill) > 1e-4)
          errors.push({
            passage: passage.id,
            error: 'An upper crossing did not retain its actual sill-height hold',
          });
      }
      crossing(passage, world.getMap(outward.targetMapId), outward.targetWorld, {
        creatureSize,
        ...(outward.targetPose.kind === 'ledge' ? { openingHold: passage.id } : {}),
        ...(outward.targetPose.kind === 'grip' ? { surfaceGrip: outward.targetPose.grip } : {}),
      });
    }
    return {
      errors,
      windowPlans,
      axes,
      doors: passages.filter(({ version }) => version === 5).length,
      stairs: passages.filter(({ kind }) => kind === 'stairs').length,
      windows: passages.filter(({ version }) => version === 6).length,
    };
  });
  await fs.writeFile(
    testInfo.outputPath('real-model-access-audit.json'),
    JSON.stringify(report, null, 2)
  );
  expect(report.errors).toEqual([]);
}

async function exercisePlayer(host, browser, review, testInfo, kind) {
  const visitor = await host.evaluate(
    async ({ exterior, kind }) => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const { logicalPassageEndpoint, logicalStairLowerEntry } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const doors = gm.campaignWorld
        .getLogicalPassages(exterior)
        .filter(
          (passage) => passage.version === 5 && passage.building.structureId === `playable-${kind}`
        );
      const characterId = await library.create('Village reviewer');
      await library.flush();
      const { token } = await placeSavedCharacter(gm, characterId, 19, 17, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      await gm.sceneAutosave.flush();
      const invite = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Village review player' },
      ]);
      await library.store.sessionCall('assignCharacter', [
        gm.campaign.id,
        invite.id,
        characterId,
        true,
      ]);
      return {
        characterId,
        tokenId: token.id,
        invitation: invite.invite,
        doors: doors.map((door) => ({
          id: door.id,
          entryId: door.building.entryId ?? 'main',
          insideId: door.ends[1].mapId,
          inside: logicalPassageEndpoint(gm.campaignWorld.getMap(door.ends[1].mapId), door.ends[1]),
          outside: logicalPassageEndpoint(gm.campaignWorld.getMap(exterior), door.ends[0]),
        })),
        stairs: gm.campaignWorld
          .getLogicalPassages()
          .filter(({ kind }) => kind === 'stairs')
          .map((passage) => {
            const flight = gm.campaignWorld.getPlannedStairLayout(passage.id);
            return {
              id: passage.id,
              lower: flight.lowerMapId,
              upper: flight.upperMapId,
              foot: logicalStairLowerEntry(gm.campaignWorld.getMap(flight.lowerMapId), flight, 0),
              top: logicalPassageEndpoint(
                gm.campaignWorld.getMap(flight.upperMapId),
                passage.ends.find((end) => end.mapId === flight.upperMapId)
              ),
            };
          }),
      };
    },
    { exterior: review.exterior, kind }
  );
  const context = await createBrowserContext(browser);
  const player = await context.newPage();
  const errors = [];
  let step = 'opening player';
  player.on('pageerror', (error) => errors.push(error.message));
  const waitOnMap = async (mapId) => {
    await player.bringToFront();
    await player.waitForFunction(
      ({ mapId, tokenId }) => {
        const gm = window.gameManager;
        return (
          gm?.campaignMapId === mapId &&
          !gm.campaignViewBusy &&
          gm.placedTokens.some(
            (token) => token.id === tokenId && token.mapId === mapId && token.__threeMesh
          )
        );
      },
      { mapId, tokenId: visitor.tokenId },
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, host);
  };
  const relocate = async (mapId, point) => {
    await host.bringToFront();
    const revision = await host.evaluate(
      async ({ mapId, point, characterId }) => {
        const gm = window.gameManager;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        await changeCampaignView(gm, { mapId });
        const map = gm.campaignWorld.getMap(mapId);
        const unit = map.grid.tileWorldSize / 5;
        const x = point.gridX * 5 + 2.5;
        const z = point.gridY * 5 + 2.5;
        const belowFeet =
          point.world?.y === undefined
            ? (map.terrain.heights[point.gridY][point.gridX] * map.terrain.worldElevationUnit) /
              unit
            : point.world.y / unit;
        const support = gm.campaignWorld
          .getMapGeometry(mapId)
          .findSupport(x, z, { belowFeet: belowFeet + 1e-5, clearanceFeet: 5 });
        if (!support) throw new Error('The review actor needs a real supported approach floor');
        const { token } = await placeSavedCharacter(gm, characterId, point.gridX, point.gridY, {
          surface: {
            kind: 'floor',
            mapId,
            point: { x: x * unit, y: support.heightFeet * unit, z: z * unit },
          },
        });
        await token.__threeMeshPromise;
        await gm.token3DAdapter.setSelectedToken(token);
        await gm.sceneAutosave.flush();
        return gm.characterServices.library.sceneRevision;
      },
      { mapId, point, characterId: visitor.characterId }
    );
    await player.bringToFront();
    await player.waitForFunction(
      ({ mapId, point, tokenId, revision }) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find((token) => token.id === tokenId);
        return (
          gm?.playerApplication.state.sceneRevision >= revision &&
          gm.campaignMapId === mapId &&
          token?.gridX === point.gridX &&
          token?.gridY === point.gridY &&
          !gm.campaignViewBusy
        );
      },
      { mapId, point, tokenId: visitor.tokenId, revision },
      { timeout: 60000 }
    );
  };
  const useStair = async (stair, up) => {
    step = `${stair.id}:${up ? 'up' : 'down'}`;
    const mapId = up ? stair.lower : stair.upper;
    const approach = await host.evaluate(
      async ({ mapId, stairId, point, tokenId }) => {
        const { ConnectionUnavailableError } =
          await import('/src/campaigns/CampaignConnectionGeometry.js');
        const { blocksCreatureMovement } = await import('/src/terrain/PlaceableCollision.js');
        const world = window.gameManager.campaignWorld;
        const map = world.getMap(mapId);
        const current = world.getCreature(tokenId);
        if (current.mapId === mapId) {
          try {
            world.planLogicalPassage(stairId, mapId, current.pose.world);
            return { current: true };
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
          }
        }
        for (const [dx, dz] of [
          [1, 0],
          [0, 0],
          [-1, 0],
          [0, 1],
          [1, 1],
          [-1, 1],
          [0, -1],
        ]) {
          const gridX = point.gridX + dx;
          const gridY = point.gridY + dz;
          if (gridX < 0 || gridY < 0 || gridX >= map.grid.cols || gridY >= map.grid.rows) continue;
          if (map.grid.exteriorWalls && !map.grid.interiorMask[gridY][gridX]) continue;
          if (
            map.terrain.placeables.some(
              (item) => item.gridX === gridX && item.gridY === gridY && blocksCreatureMovement(item)
            )
          )
            continue;
          try {
            world.planLogicalPassage(stairId, mapId, {
              x: (gridX + 0.5) * map.grid.tileWorldSize,
              y: 0,
              z: (gridY + 0.5) * map.grid.tileWorldSize,
            });
            return { gridX, gridY };
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
          }
        }
        throw new Error('The stairs have no supported free approach cell');
      },
      { mapId, stairId: stair.id, point: up ? stair.foot : stair.top, tokenId: visitor.tokenId }
    );
    if (!approach.current) await relocate(mapId, approach);
    const check = await host.evaluate(
      ({ stairId, tokenId }) => {
        const world = window.gameManager.campaignWorld;
        const creature = world.getCreature(tokenId);
        try {
          return {
            pose: creature.pose,
            plan: world.planLogicalPassage(stairId, creature.mapId, creature.pose.world),
          };
        } catch (error) {
          return { pose: creature.pose, error: error.message };
        }
      },
      { stairId: stair.id, tokenId: visitor.tokenId }
    );
    await fs.writeFile(
      testInfo.outputPath('latest-live-stair-plan.json'),
      JSON.stringify(check, null, 2)
    );
    if (check.error) throw new Error(`The live stair pose is blocked: ${check.error}`);
    await clickLogicalStair(player, stair.id, !up);
    const popup = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(popup.getByRole('button', { name: /^Use\b/ })).toBeEnabled();
    await popup.getByRole('button', { name: /^Use\b/ }).click();
    await waitOnMap(up ? stair.upper : stair.lower);
  };
  try {
    await openPlayerPage(
      player,
      `${fixtureState.hostURL}/player.html#invite=${encodeURIComponent(visitor.invitation)}`
    );
    await waitOnMap(review.exterior);
    if (kind === 'familyCottage') {
      await player.waitForFunction(
        async () => {
          const gm = window.gameManager;
          const { publicNativeBuildingModelsReady } =
            await import('/src/scene/terrain/ConstructionAssets.js');
          return (
            publicNativeBuildingModelsReady(
              gm.campaignWorld.getMap(gm.campaignMapId),
              gm.placeableMeshPool
            ) &&
            [...gm.placeableMeshPool._groups.values()].filter((group) => group.animation).length ===
              2
          );
        },
        null,
        { timeout: 60000 }
      );
      const before = await player.evaluate(() => {
        const gm = window.gameManager;
        return [...gm.placeableMeshPool._groups]
          .filter(([, group]) => group.animation)
          .map(([key, group]) => {
            const index = gm.placeableMeshPool._metadata.get(key).keys().next().value;
            const matrix = new gm.threeSceneManager.three.Matrix4();
            group.instancedMesh.getMatrixAt(index, matrix);
            return { key, index, matrix: matrix.toArray() };
          });
      });
      await player.waitForFunction(
        (previous) =>
          previous.every(({ key, index, matrix }) => {
            const gm = window.gameManager;
            const next = new gm.threeSceneManager.three.Matrix4();
            gm.placeableMeshPool._groups.get(key).instancedMesh.getMatrixAt(index, next);
            return next.toArray().some((value, axis) => Math.abs(value - matrix[axis]) > 0.02);
          }),
        before,
        { timeout: 10000 }
      );
      await player.screenshot({ path: testInfo.outputPath('player-native-exteriors.png') });
    }
    for (const door of visitor.doors) {
      step = `${door.id}:entry`;
      await relocate(review.exterior, door.outside);
      await clickLogicalBuildingDoor(player, door.id, true);
      const popup = player.getByRole('dialog', { name: 'Traversal options' });
      await popup.getByRole('button', { name: 'Open door' }).click();
      await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Go through/ }).click();
      await waitOnMap(door.insideId);
      const climbed = [];
      if (door.entryId === 'main') {
        let next = visitor.stairs.find((stair) => stair.lower === door.insideId);
        while (next) {
          await useStair(next, true);
          climbed.push(next);
          next = visitor.stairs.find((stair) => stair.lower === next.upper);
        }
        for (const stair of climbed.reverse()) await useStair(stair, false);
      }
      if (climbed.length) await relocate(door.insideId, door.inside);
      await clickLogicalBuildingDoor(player, door.id, false);
      await expect(popup.getByRole('button', { name: /^Go through/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Go through/ }).click();
      await waitOnMap(review.exterior);
    }
    expect(errors).toEqual([]);
    return { characterId: visitor.characterId, tokenId: visitor.tokenId };
  } catch (error) {
    const diagnostic = await player.evaluate(() => {
      const gm = window.gameManager;
      return {
        mapId: gm?.campaignMapId,
        busy: gm?.campaignViewBusy,
        mapFailure: gm?.campaignMapFailure?.message,
        commandFailure: gm?.playerApplication?.commands.failure?.message,
        revision: gm?.playerApplication?.state.sceneRevision,
        creatures: gm?.placedTokens.map((token) => ({
          id: token.id,
          mapId: token.mapId,
          gridX: token.gridX,
          gridY: token.gridY,
          pose: token.pose,
        })),
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map(
          (dialog) => dialog.textContent
        ),
      };
    });
    await fs.writeFile(
      testInfo.outputPath('player-failure-state.json'),
      JSON.stringify({ step, errors, ...diagnostic }, null, 2)
    );
    await player.screenshot({ path: testInfo.outputPath('player-failure.png') });
    throw error;
  } finally {
    await context.close();
  }
}

for (const kind of ['familyCottage', 'longhouse', 'windmill', 'watermill'])
  test(`review the approved ${kind} while its design is being built`, async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180000);
    if (!process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE)
      throw new Error('This manual design review requires the approved Hearthfold keyring');
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(fixtureState.hostURL);
    const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
    await login.getByLabel('Host access key').fill(fixtureState.hostKey);
    await login.getByRole('button', { name: 'Sign in as host' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
    await picker.getByLabel('Campaign name', { exact: true }).fill(`Village design - ${kind}`);
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await page.getByRole('tab', { name: /Map creation/ }).click();
    await page.getByLabel('New map name', { exact: true }).fill('Homes and mills');
    await page.getByRole('button', { name: 'Add map', exact: true }).click();
    await page.waitForFunction(
      () => !!window.gameManager?.campaignMapId && !window.gameManager.campaignViewBusy
    );
    const review = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { generateHearthfoldVillageHomesReview } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await generateHearthfoldVillageHomesReview(gm);
      await gm.placeableMeshPool.whenSettled();
      const saved = gm.campaignWorld.save();
      const owner = saved.maps.find(({ id }) => id === gm.campaignMapId);
      return {
        exterior: owner.id,
        buildings: owner.terrain.geometry.structures.map(({ id, name }) => ({ id, name })),
        windows: saved.logicalPassages.filter(({ version }) => version === 6).length,
        floors: saved.interiorLayouts.flatMap(({ areas }) =>
          areas.map(({ mapId }) => ({
            id: mapId,
            name: saved.maps.find(({ id }) => id === mapId).name,
          }))
        ),
      };
    });
    if (kind === 'familyCottage') {
      expect(review.buildings).toHaveLength(4);
      expect(review.floors).toHaveLength(8);
      expect(review.windows).toBe(25);
      await fs.writeFile(
        testInfo.outputPath('village-homes-review-scene.json'),
        JSON.stringify(await page.evaluate(() => window.gameManager.campaignWorld.save()), null, 2)
      );
      await auditPlayability(page, testInfo);
      await page.bringToFront();
      await page.waitForFunction(() => {
        const assets =
          window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets');
        return assets?._constructionMotion?.length === 2;
      });
      const before = await page.evaluate(() => {
        const assets =
          window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets');
        return assets._constructionMotion.map(({ model }) => {
          const part = model.getObjectByProperty('isMesh', true);
          return part.quaternion.toArray();
        });
      });
      await page.waitForFunction(
        (previous) => {
          const assets =
            window.gameManager.threeSceneManager.scene.getObjectByName('ConstructionAssets');
          return assets._constructionMotion.every(({ model }, index) => {
            const part = model.getObjectByProperty('isMesh', true);
            return part.quaternion
              .toArray()
              .some((value, axis) => Math.abs(value - previous[index][axis]) > 0.1);
          });
        },
        before,
        { timeout: 10000 }
      );
    }
    const visitor = await exercisePlayer(page, browser, review, testInfo, kind);
    if (kind !== 'familyCottage') {
      expect(errors).toEqual([]);
      return;
    }
    await page.evaluate(async (mapId) => {
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(window.gameManager, { mapId });
    }, review.exterior);
    for (const building of review.buildings) {
      await page.evaluate(({ id }) => {
        const manager = window.gameManager.threeSceneManager;
        const three = manager.three;
        manager.scene.updateMatrixWorld(true);
        const bounds = new three.Box3();
        manager.scene.traverse((node) => {
          if (node.name.startsWith(`ConstructionAsset:${id}:`)) bounds.expandByObject(node, true);
        });
        if (bounds.isEmpty()) throw new Error(`Missing native building: ${id}`);
        const span = Math.max(...bounds.getSize(new three.Vector3()).toArray()) * 1.6;
        const target = bounds.getCenter(new three.Vector3());
        const distance = span / (2 * Math.tan((manager.camera.fov * Math.PI) / 360));
        manager.camera.position
          .copy(target)
          .add(new three.Vector3(1.2, 0.9, 1.5).normalize().multiplyScalar(distance));
        manager.camera.lookAt(target);
        manager.camera.zoom = 1;
        manager.camera.updateProjectionMatrix();
        manager.renderer.render(manager.scene, manager.camera);
      }, building);
      await page.screenshot({ path: testInfo.outputPath(`${building.id}-exterior.png`) });
    }
    for (const [index, floor] of review.floors.entries()) {
      await page.evaluate(async ({ id }) => {
        const gm = window.gameManager;
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: id });
        await gm.placeableMeshPool.whenSettled();
        const manager = gm.threeSceneManager;
        const three = manager.three;
        const bounds = new three.Box3().setFromObject(manager.scene.getObjectByName('TerrainMesh'));
        const target = bounds.getCenter(new three.Vector3());
        const span = Math.max(...bounds.getSize(new three.Vector3()).toArray()) * 1.3;
        const distance = span / (2 * Math.tan((manager.camera.fov * Math.PI) / 360));
        manager.camera.position
          .copy(target)
          .add(new three.Vector3(0.9, 1.5, 1.2).normalize().multiplyScalar(distance));
        manager.camera.lookAt(target);
        manager.camera.zoom = 1;
        manager.camera.updateProjectionMatrix();
        manager.renderer.render(manager.scene, manager.camera);
      }, floor);
      const windows = await page.evaluate(
        () =>
          window.gameManager.campaignWorld
            .getLogicalPassages(window.gameManager.campaignMapId)
            .filter(({ version }) => version === 6).length
      );
      if (windows) {
        const modelKeys = await page.evaluate(
          async () =>
            (await import('/src/config/assets/HearthfoldAssets.js')).HEARTHFOLD_INTERIOR_WINDOWS
        );
        await expectMountedInteriorWindows(page, modelKeys, windows);
        await expectVisibleInteriorWindowsHaveWalls(page, modelKeys);
      }
      await page.screenshot({
        path: testInfo.outputPath(`floor-${index}-${floor.name.replace(/[^a-z0-9]+/gi, '-')}.png`),
      });
    }
    await page.evaluate(async ({ exterior }) => {
      const gm = window.gameManager;
      const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
      await changeCampaignView(gm, { mapId: exterior });
      await gm.sceneAutosave.flush();
    }, review);
    const saved = await page.evaluate(() => window.gameManager.campaignWorld.save());
    await fs.writeFile(
      testInfo.outputPath('village-homes-review-scene.json'),
      JSON.stringify(saved, null, 2)
    );
    const persistent = await page.evaluate(
      async ({ characterId, exterior }) => {
        const gm = window.gameManager;
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { changeCampaignDoor } = await import('/src/campaigns/CampaignDoorActions.js');
        await placeSavedCharacter(gm, characterId, 19, 17);
        for (const passage of gm.campaignWorld
          .getLogicalPassages(exterior)
          .filter(({ version }) => version === 5))
          await changeCampaignDoor(gm, passage.id, { open: false });
        await gm.sceneAutosave.flush();
        return {
          campaignId: gm.campaign.id,
          campaignName: gm.campaign.name,
          scene: gm.campaignWorld.save(),
          backup: await gm.campaignContext.workspace.exportBackup(gm.campaign.id),
        };
      },
      { characterId: visitor.characterId, exterior: review.exterior }
    );
    await fs.writeFile(
      testInfo.outputPath('Hearthfold-Village-Homes-and-Mills.campaign.json'),
      persistent.backup
    );
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: persistent.campaignName })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      (campaignId) =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager.campaign.id === campaignId &&
        !window.gameManager.campaignViewBusy,
      persistent.campaignId,
      { timeout: 60000 }
    );
    const reopened = await page.evaluate(() => window.gameManager.campaignWorld.save());
    const fingerprint = (value) =>
      createHash('sha256').update(stableStringify(value)).digest('hex');
    for (const key of ['maps', 'logicalPassages', 'interiorLayouts', 'creatures'])
      expect(fingerprint(reopened[key])).toBe(fingerprint(persistent.scene[key]));
    expect(errors).toEqual([]);
  });
