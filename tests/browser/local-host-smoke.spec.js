const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { createCanvas, loadImage } = require('canvas');
const { test: baseTest, expect } = require('@playwright/test');
// Keep the CSS viewport while reducing software rendering work on hosted runners.
const browserContextOptions = {
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: process.env.CI ? 0.5 : 1,
};
const modelOpeningTimeout = process.env.CI ? 120000 : 60000;
function disableShadows() {
  window.__TT_ENABLE_SHADOWS__ = false;
}
const test = baseTest.extend({
  ...browserContextOptions,
  context: async ({ context }, use) => {
    if (process.env.CI) await context.addInitScript(disableShadows);
    await use(context);
  },
});
const { encryptProtectedAsset } = require('../../tools/cloud/protected-assets.js');
const { syntheticGlb } = require('../helpers/protectedModel.js');
const { HEARTHFOLD_DUNGEON_WALL } = require('../../src/config/assets/HearthfoldAssets.js');
const { BIOME_GENERATION_FAMILIES } = require('../../src/config/biome/BiomeGenerationFamilies.js');
const {
  PLANNED_CAVERN_HEIGHTFIELD_VERSION,
} = require('../../src/terrain/generation/CavernInteriors.js');
const { interiorStairLayout } = require('../../src/campaigns/InteriorStairGeometry.js');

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

function launchHearthfoldHost(dataDirectory) {
  const childProcess = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', dataDirectory],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: process.env }
  );
  let errors = '';
  childProcess.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4000)));
  const ready = new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error(`Hearthfold host timed out: ${errors}`)),
      15000
    );
    childProcess.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    childProcess.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Hearthfold host exited ${code}: ${errors}`));
    });
    childProcess.stdout.on('data', (chunk) => {
      output += chunk;
      const line = output.split('\n').find((entry) => entry.startsWith('TavernTable host ready '));
      if (!line) return;
      clearTimeout(timer);
      resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
    });
  });
  return { childProcess, ready };
}

async function stopFixtureHost(childProcess) {
  if (!childProcess || childProcess.exitCode !== null || childProcess.signalCode !== null) return;
  const exited = new Promise((resolve) => childProcess.once('exit', resolve));
  childProcess.kill('SIGTERM');
  const timeout = setTimeout(() => childProcess.kill('SIGKILL'), 5000);
  try {
    await exited;
  } finally {
    clearTimeout(timeout);
  }
}

async function createBrowserContext(browser) {
  const context = await browser.newContext(browserContextOptions);
  if (process.env.CI) await context.addInitScript(disableShadows);
  return context;
}

async function waitForPlayerApplication(target) {
  await target.waitForFunction(() => !!window.gameManager?.playerApplication, null, {
    timeout: modelOpeningTimeout,
  });
  await expect(target.getByRole('dialog', { name: 'Opening campaign' })).toBeHidden({
    timeout: modelOpeningTimeout,
  });
}

async function openPlayerPage(target, url) {
  await target.goto(url);
  await waitForPlayerApplication(target);
}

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

async function clickLogicalPortal(target, id) {
  await target.waitForFunction(
    (key) => !!window.gameManager?.threeSceneManager?.scene.getObjectByName(`LogicalPortal:${key}`),
    id
  );
  const point = await target.evaluate((key) => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    manager.setTopDownView(true);
    gm.terrainRebuilder.refreshLogicalPassageMarkers();
    const visible = manager.scene.getObjectByName(`LogicalPortal:${key}`);
    const indicator = manager.scene.getObjectByName(`LogicalPassage:${key}`);
    manager.scene.updateMatrixWorld(true);
    const world = visible.getWorldPosition(new manager.three.Vector3());
    manager.camera.position.set(world.x, world.y + 20, world.z);
    manager.camera.lookAt(world);
    manager.camera.updateMatrixWorld(true);
    const screen = world.project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const x = rect.left + ((screen.x + 1) * rect.width) / 2;
    const y = rect.top + ((1 - screen.y) * rect.height) / 2;
    return {
      x,
      y,
      portalVisible: visible.visible,
      markerVisible: indicator?.visible ?? null,
      hit: gm.pickingService.pickConnectionSync(x, y, manager.canvas)?.connection.id ?? null,
    };
  }, id);
  expect(point.hit).toBe(id);
  await target.mouse.click(point.x, point.y);
  return point;
}

async function clickLogicalAccess(target, id) {
  await target.waitForFunction(
    (key) =>
      !!window.gameManager?.threeSceneManager?.scene.getObjectByName(`LogicalPassage:${key}`),
    id
  );
  const point = await target.evaluate((key) => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const passage = gm.campaignWorld
      .getLogicalPassages(gm.campaignMapId)
      .find(({ id }) => id === key);
    if (!passage || !['door', 'ladder'].includes(passage.kind))
      throw new Error('The expected door or ladder is missing');
    const door = passage.kind === 'door';
    manager.setTopDownView(!door);
    gm.terrainRebuilder.refreshLogicalPassageMarkers();
    const marker = manager.scene.getObjectByName(
      `${door ? 'LogicalPassageOpeningHit' : 'LogicalPassageHit'}:${key}`
    );
    if (!marker) throw new Error('The expected passage hit target is missing');
    manager.scene.updateMatrixWorld(true);
    const world = marker.getWorldPosition(new manager.three.Vector3());
    if (door) {
      const end = passage.ends.find(({ mapId }) => mapId === gm.campaignMapId);
      const direction = {
        north: { x: 0, z: -1 },
        east: { x: 1, z: 0 },
        south: { x: 0, z: 1 },
        west: { x: -1, z: 0 },
      }[end.side];
      manager.camera.position.set(
        world.x - direction.x * 0.75,
        world.y + 0.6,
        world.z - direction.z * 0.75
      );
    } else manager.camera.position.set(world.x, world.y + 20, world.z);
    manager.camera.lookAt(world);
    manager.camera.updateMatrixWorld(true);
    const screen = world.project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const x = rect.left + ((screen.x + 1) * rect.width) / 2;
    const y = rect.top + ((1 - screen.y) * rect.height) / 2;
    return {
      x,
      y,
      hit: gm.pickingService.pickConnectionSync(x, y, manager.canvas)?.connection.id ?? null,
    };
  }, id);
  expect(point.hit).toBe(id);
  await target.mouse.click(point.x, point.y);
}

async function waitForHostSceneRevision(target, revision) {
  await target.bringToFront();
  await expect
    .poll(
      () =>
        target.evaluate((expected) => {
          const gm = window.gameManager;
          const library = gm.characterServices.library;
          return {
            revision:
              library.sceneRevision >= expected ? 'synced' : `${library.sceneRevision}/${expected}`,
            clean: !gm.sceneAutosave.dirty && !gm.sceneAutosave.writing,
            idle: !gm.campaignViewBusy && !library.isSaving,
            error: gm.sceneAutosave.error?.message ?? null,
          };
        }, revision),
      { timeout: 30000 }
    )
    .toEqual({ revision: 'synced', clean: true, idle: true, error: null });
}

async function waitForPlayerCheckpoint(player, host) {
  const revision = await player.evaluate(async () => {
    const app = window.gameManager.playerApplication;
    await app.commands.idle;
    await Promise.all(app.presentationTasks);
    if (app.commands.failure) throw app.commands.failure;
    return app.state.sceneRevision;
  });
  await waitForHostSceneRevision(host, revision);
  await player.bringToFront();
}

async function clickLogicalBuildingDoor(target, id, outside) {
  await target.waitForFunction(
    (key) =>
      !!window.gameManager?.threeSceneManager?.scene.getObjectByName(
        `LogicalPassageOpeningHit:${key}`
      ),
    id,
    { timeout: 60000 }
  );
  const point = await target.evaluate(
    ({ id, outside }) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const opening = manager.scene.getObjectByName(`LogicalPassageOpeningHit:${id}`);
      manager.scene.updateMatrixWorld(true);
      const world = new manager.three.Vector3().setFromMatrixPosition(opening.matrixWorld);
      manager.camera.position.set(world.x - 3, world.y + 4, world.z + (outside ? 7 : -7));
      manager.camera.lookAt(world);
      manager.camera.updateMatrixWorld(true);
      const projected = world.project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const x = rect.left + ((projected.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - projected.y) * rect.height) / 2;
      return { x, y, id: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
    },
    { id, outside }
  );
  expect(point.id).toBe(id);
  await target.mouse.click(point.x, point.y);
}

async function clickMappedWindow(target, id) {
  await target.waitForFunction(
    (key) =>
      !!window.gameManager?.threeSceneManager?.scene.getObjectByName(
        `LogicalPassageOpeningHit:${key}`
      ),
    id,
    { timeout: 60000 }
  );
  const point = await target.evaluate((key) => {
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const marker = manager.scene.getObjectByName(`LogicalPassageOpeningHit:${key}`);
    const passage = gm.campaignWorld
      .getLogicalPassages(gm.campaignMapId)
      .find(({ id }) => id === key);
    const end = passage.ends?.find(({ mapId }) => mapId === gm.campaignMapId) || passage;
    const direction = {
      north: { x: 0, z: -1 },
      east: { x: 1, z: 0 },
      south: { x: 0, z: 1 },
      west: { x: -1, z: 0 },
    }[end.side];
    if (!marker || !direction) throw new Error('The mapped window has no visible hit target');
    manager.scene.updateMatrixWorld(true);
    const world = new manager.three.Vector3().setFromMatrixPosition(marker.matrixWorld);
    manager.camera.position.set(
      world.x - 1.8 * direction.x,
      world.y + 0.3,
      world.z - 1.8 * direction.z
    );
    manager.camera.lookAt(world);
    manager.camera.updateMatrixWorld(true);
    manager._boundaryWallCutaway?.update(manager.camera);
    const projected = world.project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const x = rect.left + ((projected.x + 1) * rect.width) / 2;
    const y = rect.top + ((1 - projected.y) * rect.height) / 2;
    return { x, y, id: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
  }, id);
  expect(point.id).toBe(id);
  await target.mouse.click(point.x, point.y);
}

async function clickPhysicalWindow(target, id) {
  const point = await target.evaluate(async (key) => {
    const gm = window.gameManager;
    const world = gm.campaignWorld;
    const mapId = gm.campaignMapId;
    const manager = gm.threeSceneManager;
    const connection = world.getConnections(mapId).find(({ id }) => id === key);
    if (!connection) throw new Error('The physical window is missing');
    const { connectionFeatureBounds, connectionOpeningAxis } =
      await import('/src/campaigns/CampaignConnectionGeometry.js');
    const bounds = connectionFeatureBounds(world, connection, {
      mapId,
      geometry: gm.terrainEngine.geometry,
    })[0];
    const first = world.toMapPosition(mapId, bounds.min);
    const second = world.toMapPosition(mapId, bounds.max);
    const low = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, Math.min(first[axis], second[axis])])
    );
    const high = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, Math.max(first[axis], second[axis])])
    );
    const axis = connectionOpeningAxis(
      world.getMapSnapshot(connection.feature.mapId),
      connection,
      bounds
    );
    const origin = world.toMapPosition(mapId, { x: 0, y: 0, z: 0 });
    const forward = world.toMapPosition(mapId, {
      x: axis === 'x' ? 1 : 0,
      y: 0,
      z: axis === 'z' ? 1 : 0,
    });
    const normal = Math.abs(forward.x - origin.x) > Math.abs(forward.z - origin.z) ? 'x' : 'z';
    const end = connection.ends.find((entry) => entry.mapId === mapId);
    const unit = world.getMap(mapId).grid.tileWorldSize / 5;
    const sign = Math.sign(end.positionFeet[normal] * unit - (low[normal] + high[normal]) / 2);
    const marker = new manager.three.Vector3(
      (low.x + high.x) / 2,
      (low.y + high.y) / 2,
      (low.z + high.z) / 2
    );
    marker[normal] = sign < 0 ? low[normal] : high[normal];
    manager.camera.position.set(
      marker.x + (normal === 'x' ? sign * 1.8 : 0),
      marker.y + 0.3,
      marker.z + (normal === 'z' ? sign * 1.8 : 0)
    );
    manager.camera.lookAt(marker);
    manager.camera.updateMatrixWorld(true);
    manager._boundaryWallCutaway?.update(manager.camera);
    const projected = marker.project(manager.camera);
    const rect = manager.canvas.getBoundingClientRect();
    const x = rect.left + ((projected.x + 1) * rect.width) / 2;
    const y = rect.top + ((1 - projected.y) * rect.height) / 2;
    return { x, y, id: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
  }, id);
  expect(point.id).toBe(id);
  await target.mouse.click(point.x, point.y);
}

async function clickLogicalStair(target, id, upper = false) {
  await target.waitForFunction(
    ({ key, upper }) =>
      !!window.gameManager?.threeSceneManager?.scene.getObjectByName(
        upper ? `LogicalStairwellHit:${key}` : `LogicalStairFootHit:${key}`
      ),
    { key: id, upper },
    { timeout: 60000 }
  );
  const point = await target.evaluate(
    ({ key, upper }) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const marker = manager.scene.getObjectByName(
        upper ? `LogicalStairwellHit:${key}` : `LogicalStairFootHit:${key}`
      );
      if (!marker) throw new Error('The visible staircase has no clickable target');
      manager.scene.updateMatrixWorld(true);
      const world = upper
        ? new manager.three.Box3().setFromObject(marker).getCenter(new manager.three.Vector3())
        : (() => {
            const step = gm.campaignWorld.getPlannedStairNavigationPoints(gm.campaignMapId)[1];
            const unit = gm.spatial.tileWorldSize / 5;
            return new manager.three.Vector3(step.x * unit, step.y * unit, step.z * unit);
          })();
      if (upper) {
        world.x += 0.3 * gm.spatial.tileWorldSize;
        manager.camera.position.set(world.x, world.y + 8, world.z + 0.1);
      } else manager.camera.position.set(world.x + 3, world.y + 5, world.z + 7);
      manager.camera.lookAt(world);
      manager.camera.updateMatrixWorld(true);
      manager._boundaryWallCutaway?.update(manager.camera);
      const projected = world.project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const x = rect.left + ((projected.x + 1) * rect.width) / 2;
      const y = rect.top + ((1 - projected.y) * rect.height) / 2;
      return { x, y, id: gm.pickingService.pickConnectionSync(x, y)?.connection.id };
    },
    { key: id, upper }
  );
  expect(point.id).toBe(id);
  await target.mouse.click(point.x, point.y);
}

async function expectMountedInteriorWindows(target, modelKey, count) {
  await target.waitForFunction(
    ({ modelKey, count }) => {
      const gm = window.gameManager;
      const entries = [...gm.placeableMeshPool._metadata.values()].flatMap((group) => [
        ...group.values(),
      ]);
      return (
        entries.filter(({ source }) => source?.modelKey === modelKey).length === count &&
        gm.threeSceneManager._boundaryWallCutaway?.wallModels
          .flatMap(({ instances }) => instances || [])
          .filter(({ entry }) => entry?.source?.modelKey === modelKey).length === count
      );
    },
    { modelKey, count },
    { timeout: 60000 }
  );
  const windows = await target.evaluate(async (modelKey) => {
    const { mappedWindowView } = await import('/src/campaigns/CampaignLogicalPassages.js');
    const gm = window.gameManager;
    const manager = gm.threeSceneManager;
    const pool = gm.placeableMeshPool;
    const three = manager.three;
    const tile = gm.spatial.tileWorldSize;
    const cutaway = manager._boundaryWallCutaway;
    manager.scene.updateMatrixWorld(true);
    cutaway.restore();
    const terrain = manager.scene.getObjectByName('TerrainMesh');
    const result = [];
    for (const [key, entries] of pool._metadata) {
      const mesh = pool._groups.get(key)?.instancedMesh;
      if (!mesh) continue;
      mesh.geometry.computeBoundingBox();
      for (const [index, item] of entries) {
        if (item.source?.modelKey !== modelKey) continue;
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
          center.clone().addScaledVector(facing, tile),
          facing.clone().negate()
        );
        const pane = ray.intersectObject(mesh, false).find((hit) => hit.instanceId === index);
        const wall = ray.intersectObject(terrain, false)[0];
        const horizontal = Math.abs(Math.sin(item.source.angleRadians)) < 0.5;
        const side = horizontal
          ? Math.cos(item.source.angleRadians) > 0
            ? 'north'
            : 'south'
          : Math.sin(item.source.angleRadians) > 0
            ? 'west'
            : 'east';
        const alongCell = horizontal ? item.source.gridX : item.source.gridY;
        const passage = gm.campaignWorld
          .getLogicalPassages(gm.campaignMapId)
          .find(
            (p) =>
              p.kind === 'window' &&
              (p.version === 6
                ? p.ends.some(
                    (end) =>
                      end.mapId === gm.campaignMapId &&
                      end.side === side &&
                      Math.floor(end.offsetFeet / 5) === alongCell
                  )
                : p.mapId === gm.campaignMapId &&
                  p.side === side &&
                  Math.floor(p.offsetFeet / 5) === alongCell)
          );
        const opening =
          passage &&
          (passage.version === 6
            ? mappedWindowView(gm.campaignWorld, passage, gm.campaignMapId)
            : passage.window);
        const edgeWalls = opening
          ? [-1, 1].map((sign) => {
              const origin = ray.ray.origin.clone();
              origin[horizontal ? 'x' : 'z'] += (sign * (opening.widthFeet / 2 + 0.25) * tile) / 5;
              return new three.Raycaster(origin, ray.ray.direction).intersectObject(
                terrain,
                false
              )[0]?.distance;
            })
          : [];
        result.push({
          visible: !!pane && (!wall || pane.distance < wall.distance),
          wall:
            !!pane &&
            ((!!wall && Math.abs(wall.distance - pane.distance) <= tile / 10) ||
              (edgeWalls.length === 2 &&
                edgeWalls.every(
                  (distance) =>
                    Number.isFinite(distance) && Math.abs(distance - pane.distance) <= tile / 10
                ))),
          gridX: item.source.gridX,
          gridY: item.source.gridY,
          angle: item.source.angleRadians,
        });
      }
    }
    cutaway.update(manager.camera);
    return result;
  }, modelKey);
  expect(windows).toHaveLength(count);
  for (const window of windows)
    expect(window, JSON.stringify(window)).toMatchObject({ visible: true, wall: true });
}

async function expectVisibleInteriorWindowsHaveWalls(target, modelKey) {
  await expect
    .poll(
      () =>
        target.evaluate((modelKey) => {
          const gm = window.gameManager;
          const manager = gm.threeSceneManager;
          const three = manager.three;
          manager._boundaryWallCutaway.update(manager.camera);
          manager.scene.updateMatrixWorld(true);
          const result = [];
          for (const model of manager._boundaryWallCutaway.wallModels) {
            for (const instance of model.instances || []) {
              if (instance.entry?.source?.modelKey !== modelKey) continue;
              const matrix = new three.Matrix4();
              model.object.getMatrixAt(instance.index, matrix);
              const hidden = Math.abs(matrix.determinant()) < 1e-8;
              const wallHidden =
                instance.cells.length > 0 &&
                instance.cells.every((cell) => manager._boundaryWallCutaway.hidden[cell]);
              if (!instance.cells.length || hidden !== wallHidden)
                result.push({
                  gridX: instance.entry.source.gridX,
                  gridY: instance.entry.source.gridY,
                  angle: instance.entry.source.angleRadians,
                });
            }
          }
          return result;
        }, modelKey),
      { timeout: 5000 }
    )
    .toEqual([]);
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

async function submitBiomeReview(page, submit, { cancel = false, skipWarning = false } = {}) {
  await submit.click();
  const warning = page.getByRole('dialog', { name: 'Replace this map?' });
  await expect(warning).toContainText(/replac(?:e|ing).*terrain.*scenery/i);
  if (skipWarning) await warning.getByLabel("Don't show me this again").check();
  await warning.getByRole('button', { name: cancel ? 'Cancel' : 'Replace map' }).click();
}

async function plannerGridMetrics(grid) {
  const box = await grid.boundingBox();
  if (!box) throw new Error('The interior planning grid is not visible');
  const [, , cols, rows] = (await grid.getAttribute('viewBox')).split(' ').map(Number);
  return { box, cellX: box.width / cols, cellZ: box.height / rows };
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

test.beforeAll(async () => {
  dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-browser-smoke-'));
  child = spawn(
    process.execPath,
    [path.join(root, 'tools', 'local-host.js'), '--port', '0', '--data-dir', dataDirectory],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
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

test('live rendering diagnostics refresh, retain stalls and stay clear of the sidebar', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('taverntable.performance-monitor.visible', 'true');
  });
  await page.goto(hostURL);
  const overlay = page.getByRole('region', { name: 'Live rendering diagnostics' });
  await expect(overlay).toContainText(/\d+ FPS/);
  const firstText = await overlay.textContent();
  await expect(overlay).not.toHaveText(firstText);

  const slowFrames = await page.evaluate(() => window.__TT_METRICS__.three.slowFrameCount);
  await page.evaluate(() => {
    const manager = window.gameManager.threeSceneManager;
    const remove = manager.addAnimationCallback(() => {
      remove();
      const until = performance.now() + 80;
      while (performance.now() < until) {
        // Reproduce one main-thread hitch without loading or changing a campaign.
      }
    });
  });
  await expect
    .poll(() => page.evaluate(() => window.__TT_METRICS__.three.slowFrameCount))
    .toBeGreaterThan(slowFrames);

  const load = await page.evaluate(() => window.__TT_METRICS__.three.render);
  expect(load.drawCalls).toBeGreaterThan(0);
  expect(load.triangles).toBeGreaterThan(0);
  const layout = await overlay.evaluate((element) => ({
    right: element.getBoundingClientRect().right,
    sidebarLeft: document.getElementById('right-sidebar').getBoundingClientRect().left,
    pointerEvents: getComputedStyle(element).pointerEvents,
  }));
  expect(layout.right).toBeLessThanOrEqual(layout.sidebarLeft);
  expect(layout.pointerEvents).toBe('none');
});

test('performance monitor visibility follows Settings and persists after reload', async ({
  page,
}) => {
  const campaignName = 'Playwright performance monitor';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Settings/ }).click();

  const toggle = page.getByRole('checkbox', { name: 'Show Performance Monitor', exact: true });
  const overlay = page.getByRole('region', { name: 'Live rendering diagnostics' });
  await expect(toggle).not.toBeChecked();
  await expect(overlay).toBeHidden();
  await toggle.check();
  await expect(overlay).toBeVisible();

  await page.evaluate(() => window.gameManager.sceneAutosave.flush());
  await page.reload();
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: campaignName, exact: true }) })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.getByRole('tab', { name: /Settings/ }).click();
  await expect(toggle).toBeChecked();
  await expect(overlay).toBeVisible();
  await toggle.uncheck();
  await expect(overlay).toBeHidden();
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
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
        timeout: modelOpeningTimeout,
      });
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
  await page.addStyleTag({
    content: '.interior-layout-planner aside button { font-size: 22px !important; }',
  });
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
      const panelBox = panel.getBoundingClientRect();
      const sidebarBox = sidebar.getBoundingClientRect();
      return {
        inside:
          gridBox.left >= viewportBox.left - 1 &&
          gridBox.right <= viewportBox.right + 1 &&
          gridBox.top >= viewportBox.top - 1 &&
          gridBox.bottom <= viewportBox.bottom + 1,
        gridFits: viewport.scrollHeight <= viewport.clientHeight + 1,
        panelFits: panel.scrollHeight <= panel.clientHeight + 1,
        sidebarFits:
          sidebarBox.top >= panelBox.top &&
          sidebarBox.bottom <= panelBox.bottom &&
          sidebar.scrollWidth <= sidebar.clientWidth + 1 &&
          getComputedStyle(sidebar).overflowY === 'auto',
      };
    });
    expect(metrics).toEqual({ inside: true, gridFits: true, panelFits: true, sidebarFits: true });
    const lastControl = dialog.getByRole('button', { name: 'Remove selected room piece' });
    await lastControl.scrollIntoViewIfNeeded();
    expect(
      await lastControl.evaluate((button) => {
        const sidebar = button.closest('aside').getBoundingClientRect();
        const control = button.getBoundingClientRect();
        return control.top >= sidebar.top - 1 && control.bottom <= sidebar.bottom + 1;
      })
    ).toBe(true);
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
  const apply = editor.getByRole('button', { name: 'Apply portal destination' });
  await apply.scrollIntoViewIfNeeded();
  const applyBounds = await apply.boundingBox();
  expect(applyBounds.y + applyBounds.height).toBeLessThanOrEqual(bounds.y + bounds.height);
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
  await page.mouse.click(box.x + cellX * 5.4, box.y + cellZ * 5.1, { button: 'right' });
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await page.waitForFunction(
    (modelKey) =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('ConstructionAssets')
        ?.children.some((child) => child.name.includes(modelKey)),
    HEARTHFOLD_DUNGEON_WALL,
    { timeout: 30000 }
  );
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await page.waitForFunction(
    () =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('ConstructionAssets')
        ?.children.some((child) => child.name.includes('exterior:wall:')),
    null,
    { timeout: 30000 }
  );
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
        {
          id: 'portal',
          kind: 'portal',
          oneWay: false,
          ends: [
            { areaId: 'joined', xFeet: 5, zFeet: 5 },
            { areaId: 'round', xFeet: 30, zFeet: 25 },
          ],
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
      portalId: layout.connections.find(({ connectionId }) => connectionId === 'portal').passageId,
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
    expect(terrain.cavern.version).toBe(14);
    expect(new Set(heights).size).toBeGreaterThan(1);
  }
  await page.waitForFunction(
    (id) =>
      !!window.gameManager?.threeSceneManager?.scene.getObjectByName(
        `LogicalPortal:${id}:portal:0`
      ),
    fixture.portalId
  );
  const portalTarget = fixture.rooms.find(({ areaId }) => areaId === 'round').mapId;
  const portalPopup = page.getByRole('dialog', { name: 'Traversal options' });
  await clickLogicalPortal(page, `${fixture.portalId}:portal:0`);
  await portalPopup.getByRole('button', { name: 'View area' }).click();
  await page.waitForFunction((id) => window.gameManager.campaignMapId === id, portalTarget);
  await clickLogicalPortal(page, `${fixture.portalId}:portal:1`);
  await portalPopup.getByRole('button', { name: 'View area' }).click();
  await page.waitForFunction(() => window.gameManager.campaignMapId === 'map-main');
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
    (id) =>
      !!window.gameManager?.threeSceneManager?.scene.getObjectByName(
        `LogicalPortal:${id}:portal:1`
      ),
    fixture.portalId
  );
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
    upper.mapId,
    { timeout: modelOpeningTimeout }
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
  const playerContext = await createBrowserContext(browser);
  try {
    const player = await playerContext.newPage();
    observeShaderErrors(player);
    await openPlayerPage(player, `${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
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
        const shell = world.getExteriorInteriorWalls(map.id);
        const mesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
        mesh.geometry.computeBoundingBox();
        return {
          shell: Boolean(shell),
          minX: mesh.geometry.boundingBox.min.x,
          maxX: mesh.geometry.boundingBox.max.x,
          mask: map.grid.interiorMask,
          heights: map.terrain.heights,
          maps: world.listMaps().map(({ id }) => id),
        };
      });
    const hostView = await inspect(page);
    const playerView = await inspect(player);
    expect(hostView.shell && playerView.shell).toBe(true);
    expect(playerView.mask).toEqual(hostView.mask);
    expect(playerView.heights).toEqual(hostView.heights);
    expect(playerView.minX).toBeCloseTo(-2);
    expect(playerView.maxX).toBeCloseTo(14);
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
      portalId: scene.interiorLayouts[0].connections[0].passageId,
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
  await clickLogicalPortal(page, `${generated.portalId}:portal:0`);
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
  const context = await createBrowserContext(browser);
  try {
    const player = await context.newPage();
    await openPlayerPage(
      player,
      `${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`
    );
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
    const click = await clickLogicalPortal(player, fixture.portalId);
    expect(click).toMatchObject({ portalVisible: true, markerVisible: false });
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

test('biome generation adds a named map without replacing the interior', async ({ page }) => {
  const campaignName = 'Playwright biome addition';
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
  );
  const reopened = await page.evaluate(() => window.gameManager.campaignWorld.save());
  expect(reopened.interiorLayouts).toEqual(before.interiorLayouts);
  expect(reopened.maps.some(({ name }) => name === 'Meadow outside')).toBe(true);
});

test('biome generation confirms replacing a whole planned interior', async ({ page }) => {
  const campaignName = 'Playwright interior replacement';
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
    timeout: modelOpeningTimeout,
  });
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const id = await library.create('Concurrent map hero');
    await library.flush();
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    await placeSavedCharacter(gm, id, 3, 3, { appearance: 'mannequin' });
    await gm.sceneAutosave.flush();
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await page.waitForFunction(
    (id) => window.gameManager?.sceneAutosave?.ready && window.gameManager?.campaignMapId === id,
    upper.id,
    { timeout: modelOpeningTimeout }
  );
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
    await page.getByRole('tab', { name: /Map creation/ }).click();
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
        window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
      null,
      { timeout: modelOpeningTimeout }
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
    timeout: modelOpeningTimeout,
  });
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
    await page.getByRole('tab', { name: /Map creation/ }).click();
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
    await review.locator('[name="interiorConnector"]').selectOption('ladder');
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 2,
    null,
    { timeout: modelOpeningTimeout }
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
  const context = await createBrowserContext(browser);
  try {
    const player = await context.newPage();
    await openPlayerPage(
      player,
      `${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`
    );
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await review.locator('[name="interiorConnector"]').selectOption('ladder');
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await review.locator('[name="variant"]').selectOption('cavern');
  await review.getByLabel('Room layout').selectOption('automatic');
  await review.getByLabel('Grid width (squares)').fill('5');
  await review.getByLabel('Grid height (squares)').fill('5');
  await review.getByLabel('Number of floors').fill('2');
  await review.locator('[name="interiorConnector"]').selectOption('ladder');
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
  expect(
    before.terrain.every(({ cavern }) => cavern?.version === PLANNED_CAVERN_HEIGHTFIELD_VERSION)
  ).toBe(true);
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  await review.locator('[name="interiorConnector"]').selectOption('ramp');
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
  const physical = interiorStairLayout(layout.plan, ramp);
  const positions = [physical.lowerPath[0], physical.lowerPath.at(-1)].map(({ x, z }) => [x, z]);
  expect(positions[0]).not.toEqual(positions[1]);
  expect(physical.lowerPath.at(-1).y).toBeGreaterThan(physical.lowerPath[0].y);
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  expect(before.layout.scenery).toEqual({
    densityMultiplier: 1.65,
    assetPack: 'hearthfold',
    constructedAssetPack: 'hearthfold',
  });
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
  await expect(overview.getByRole('status')).toContainText('Interior layout saved.', {
    timeout: 60000,
  });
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
  expect(map.terrain.cavern.version).toBe(14);
  expect(map.grid.interiorMask).toEqual([[true]]);
  expect(
    await page.evaluate(
      () => window.gameManager.campaignWorld.getExteriorInteriorWalls('map-main').cells.length
    )
  ).toBeGreaterThan(0);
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
  const popup = page.getByRole('dialog', { name: 'Traversal options' });
  const viewThrough = async (id, mapId) => {
    await clickLogicalAccess(page, id);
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
  const playerContext = await createBrowserContext(browser);
  try {
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`
    );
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
          const observer = gm.placedTokens.find(
            ({ id }) => id === gm.playerApplication.state.observerTokenId
          );
          points.sort(
            (a, b) => a.distanceToSquared(observer.world) - b.distanceToSquared(observer.world)
          );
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
    await waitForHostSceneRevision(
      page,
      await player.evaluate(() => window.gameManager.playerApplication.state.sceneRevision)
    );
    await page.evaluate(async (id) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { conditions: ['prone'] });
      await library.flush();
    }, fixture.visibleId);
    await player.bringToFront();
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
    await player.bringToFront();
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
      { seed: 1, densityMultiplier: 1.65, assetPack: 'hearthfold' }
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
  const context = await createBrowserContext(browser);
  try {
    const player = await context.newPage();
    await openPlayerPage(player, `${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () => {
        const gm = window.gameManager;
        return (
          gm?.playerApplication?.state?.observerTokenId &&
          gm?.publicPlayerPresentation?.revision >= 0 &&
          gm?.threeSceneManager?.scene.visible &&
          gm.placedTokens.some(({ id }) => id === gm.playerApplication.state.observerTokenId) &&
          gm?.campaignWorld?.getPlannedStairNavigationPoints?.(gm.campaignMapId).length &&
          gm?.threeSceneManager?.scene.getObjectByName('TerrainMesh')
        );
      },
      null,
      { timeout: 60000 }
    );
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
  const playerContext = await createBrowserContext(browser);
  try {
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`
    );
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
    await waitForPlayerApplication(player);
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
  const playerContext = await createBrowserContext(browser);
  try {
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${hostURL}/player.html#invite=${encodeURIComponent(fixture.invite)}`
    );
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
    await waitForPlayerApplication(player);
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
    grid: { cols: 1, rows: 1, plannedInterior: true },
    plan: {
      areas: [
        { id: 'room', widthFeet: 5, depthFeet: 5 },
        { id: 'second', widthFeet: 5, depthFeet: 5 },
      ],
    },
  });
  // The five-foot room remains one cell; its physical wall surround adds one foot per side.
  expect(rendered.width).toBeCloseTo(7 / 5, 6);
  expect(rendered.depth).toBeCloseTo(7 / 5, 6);
  await page.reload();
  const reopened = page.getByRole('dialog', { name: 'Choose your campaign' });
  await reopened
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(
    () =>
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
      window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
    null,
    { timeout: modelOpeningTimeout }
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
    playerContext = await createBrowserContext(browser);
    await playerContext.route('**/assets/protected/pure-poly-stalagmite-0*.ttasset', intercept);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${host.url}/player.html#invite=${encodeURIComponent(fixture.invite)}`
    );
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
    const legacy = await page.evaluate(async ({ insideId }) => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const context = { ruleset: library.ruleset, library };
      const { captureCampaignScene, reconcileCampaignScene } =
        await import('/src/campaigns/SceneWorld.js');
      const { encodeScene } = await import('/src/campaigns/CampaignScene.js');
      await gm.sceneAutosave.flush();
      const scene = await captureCampaignScene(gm, library);
      const map = scene.maps.find(({ id }) => id === insideId);
      map.terrain.placeables = map.terrain.placeables.filter(
        ({ modelKey }) => modelKey !== 'hearthfold-tavern-interior-window'
      );
      map.terrain.sceneryVisibility.models = map.terrain.sceneryVisibility.models.filter(
        ({ modelKey }) => modelKey !== 'hearthfold-tavern-interior-window'
      );
      const shelf = map.terrain.placeables.find(
        ({ modelKey }) => modelKey === 'hearthfold-village-shop-shelves'
      );
      shelf.gridOffsetX = -0.1;
      shelf.angleRadians = 0;
      await reconcileCampaignScene(gm, scene, library, gm.characterServices.combat);
      await library.saveScene(() => ({ scene, value: encodeScene(scene, context) }));
      gm.sceneAutosave.changed('legacy tavern fixture');
      await gm.sceneAutosave.flush();
      const saved = gm.campaignWorld.save();
      return {
        creatures: saved.creatures,
        passages: saved.logicalPassages,
        otherMaps: saved.maps.filter(({ id }) => id !== insideId),
      };
    }, fixture);
    await page.evaluate(async () => {
      const { updateHearthfoldPlayableTavern } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await updateHearthfoldPlayableTavern(window.gameManager);
    });
    const retained = await page.evaluate(({ insideId }) => {
      const saved = window.gameManager.campaignWorld.save();
      return {
        creatures: saved.creatures,
        passages: saved.logicalPassages,
        otherMaps: saved.maps.filter(({ id }) => id !== insideId),
      };
    }, fixture);
    expect(retained).toEqual(legacy);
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
        await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
    const legacy = await page.evaluate(async ({ exteriorId, groundId, upperId }) => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const context = { ruleset: library.ruleset, library };
      const { captureCampaignScene, reconcileCampaignScene } =
        await import('/src/campaigns/SceneWorld.js');
      const { encodeScene } = await import('/src/campaigns/CampaignScene.js');
      await gm.sceneAutosave.flush();
      const scene = await captureCampaignScene(gm, library);
      const facade = scene.maps
        .find(({ id }) => id === exteriorId)
        .terrain.geometry.structures.find(({ id }) => id === 'playable-inn');
      delete facade.building.facadeWindowLayout;
      for (const map of scene.maps.filter(({ id }) => [groundId, upperId].includes(id))) {
        map.terrain.placeables = map.terrain.placeables.filter(
          ({ modelKey }) => modelKey !== 'hearthfold-tavern-interior-window'
        );
        map.terrain.sceneryVisibility.models = map.terrain.sceneryVisibility.models.filter(
          ({ modelKey }) => modelKey !== 'hearthfold-tavern-interior-window'
        );
      }
      const shelf = scene.maps
        .find(({ id }) => id === groundId)
        .terrain.placeables.find(({ modelKey }) => modelKey === 'hearthfold-village-shop-shelves');
      shelf.gridOffsetX = -0.1;
      shelf.angleRadians = 0;
      await reconcileCampaignScene(gm, scene, library, gm.characterServices.combat);
      await library.saveScene(() => ({ scene, value: encodeScene(scene, context) }));
      gm.sceneAutosave.changed('legacy inn fixture');
      await gm.sceneAutosave.flush();
      const saved = gm.campaignWorld.save();
      return {
        creatures: saved.creatures,
        passages: saved.logicalPassages,
        connections: saved.connections,
        otherMaps: saved.maps.filter(({ id }) => ![groundId, upperId].includes(id)),
      };
    }, fixture);
    await page.evaluate(async () => {
      const { updateHearthfoldPlayableInn } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await updateHearthfoldPlayableInn(window.gameManager);
    });
    const retained = await page.evaluate(({ exteriorId, groundId, upperId }) => {
      const saved = window.gameManager.campaignWorld.save();
      const facade = saved.maps
        .find(({ id }) => id === exteriorId)
        .terrain.geometry.structures.find(({ id }) => id === 'playable-inn');
      const facadeUpdated =
        facade.building.facadeWindowLayout === 'hearthfold-inn-guest-windows-v1';
      delete facade.building.facadeWindowLayout;
      return {
        facadeUpdated,
        creatures: saved.creatures,
        passages: saved.logicalPassages,
        connections: saved.connections,
        otherMaps: saved.maps.filter(({ id }) => ![groundId, upperId].includes(id)),
      };
    }, fixture);
    expect(retained.facadeUpdated).toBe(true);
    delete retained.facadeUpdated;
    expect(retained).toEqual(legacy);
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
        await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
        await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
    const legacy = await page.evaluate(async ({ insideId }) => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const context = { ruleset: library.ruleset, library };
      const { captureCampaignScene, reconcileCampaignScene } =
        await import('/src/campaigns/SceneWorld.js');
      const { encodeScene } = await import('/src/campaigns/CampaignScene.js');
      const { prepareBiomePlacements } =
        await import('/src/scene/terrain/PrepareBiomePlacements.js');
      await gm.sceneAutosave.flush();
      const scene = await captureCampaignScene(gm, library);
      const map = scene.maps.find(({ id }) => id === insideId);
      const template = map.terrain.placeables.find(
        ({ modelKey }) => modelKey === 'hearthfold-chapel-pew'
      );
      map.terrain.placeables = map.terrain.placeables.filter(
        ({ modelKey }) => modelKey !== 'hearthfold-chapel-pew'
      );
      for (const z of [9, 31])
        for (const x of [17, 26, 35])
          map.terrain.placeables.push({
            ...template,
            gridX: Math.floor(x / 5),
            gridY: Math.floor(z / 5),
            gridOffsetX: x / 5 - Math.floor(x / 5) - 0.5,
            gridOffsetY: z / 5 - Math.floor(z / 5) - 0.5,
          });
      for (const candle of map.terrain.placeables.filter(
        ({ modelKey }) => modelKey === 'hearthfold-chapel-votive-rack'
      ))
        candle.angleRadians = 0;
      const staged = await prepareBiomePlacements(
        gm,
        {
          biomeKey: 'town',
          seed: map.terrain.seed,
          heights: map.terrain.heights,
          placements: map.terrain.placeables,
        },
        { captureVisibility: true }
      );
      map.terrain.placeables = staged.placements;
      map.terrain.sightBounds = staged.sightBounds;
      map.terrain.coverBounds = staged.coverBounds;
      map.terrain.sceneryVisibility = {
        version: 2,
        models: staged.visibilityModels,
        sightOwners: staged.visibilityOwners,
      };
      await reconcileCampaignScene(gm, scene, library, gm.characterServices.combat);
      await library.saveScene(() => ({ scene, value: encodeScene(scene, context) }));
      gm.sceneAutosave.changed('legacy chapel fixture');
      await gm.sceneAutosave.flush();
      const saved = gm.campaignWorld.save();
      return {
        creatures: saved.creatures,
        passages: saved.logicalPassages,
        otherMaps: saved.maps.filter(({ id }) => id !== insideId),
      };
    }, fixture);
    await page.evaluate(async () => {
      const { updateHearthfoldPlayableChapel } =
        await import('/src/campaigns/CampaignBiomeGeneration.js');
      await updateHearthfoldPlayableChapel(window.gameManager);
    });
    const retained = await page.evaluate(({ insideId }) => {
      const saved = window.gameManager.campaignWorld.save();
      return {
        creatures: saved.creatures,
        passages: saved.logicalPassages,
        otherMaps: saved.maps.filter(({ id }) => id !== insideId),
      };
    }, fixture);
    expect(retained).toEqual(legacy);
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
        await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
        await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
          await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
          await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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
            await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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

test('Hearthfold cloth palettes vary every bolt without recoloring the supporting crate', async ({
  page,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(180000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-cloth-palettes-'));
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
    await picker.getByLabel('Campaign name', { exact: true }).fill('Cloth palette fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const result = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { PlaceableMeshPool } = await import('/src/scene/terrain/PlaceableMeshPool.js');
      const { HEARTHFOLD_CLOTH_PALETTES: palettes, HEARTHFOLD_TAILOR_KIT: tailor } =
        await import('/src/config/assets/HearthfoldAssets.js');
      const three = gm.threeSceneManager.three;
      const renderer = gm.threeSceneManager.renderer;
      const scene = new three.Scene();
      scene.background = new three.Color(0xe8e0d2);
      scene.add(new three.AmbientLight(0xffffff, 1.5));
      const light = new three.DirectionalLight(0xffffff, 1.5);
      light.position.set(0.7, 1.5, 3);
      scene.add(light);
      const camera = new three.OrthographicCamera(-0.34, 0.34, 0.28, -0.28, 0.01, 10);
      camera.position.set(0, 0.21, 3);
      camera.lookAt(0, 0.21, 0);
      camera.updateMatrixWorld(true);
      const pool = new PlaceableMeshPool({
        gameManager: {
          is3DModeActive: () => true,
          threeSceneManager: { scene },
          terrainEngine: { biomeKey: 'town', biomeSeed: 0 },
          modelAssetCache: gm.modelAssetCache,
          spatial: {
            tileWorldSize: 1,
            elevationUnit: 0.5,
            gridToWorld: (x, z) => ({ x, y: 0, z }),
          },
          getTerrainHeight: () => 0,
        },
        initialCapacity: 1,
        maxCapacity: 1,
      });
      const width = 384;
      const height = 400;
      const target = new three.WebGLRenderTarget(width, height);
      target.texture.colorSpace = three.SRGBColorSpace;
      const previous = {
        target: renderer.getRenderTarget(),
        toneMapping: renderer.toneMapping,
        autoClear: renderer.autoClear,
      };
      const sheet = document.createElement('canvas');
      sheet.width = width * 4;
      sheet.height = height + 40;
      const context = sheet.getContext('2d');
      context.fillStyle = '#e8e0d2';
      context.fillRect(0, 0, sheet.width, sheet.height);
      const offsets = ([x0, x1, y0, y1]) => {
        const project = (x, y) => {
          const point = new three.Vector3((x * 3) / 20, (y * 3) / 20, 0).project(camera);
          return [
            Math.round(((point.x + 1) * width) / 2),
            Math.round(((point.y + 1) * height) / 2),
          ];
        };
        const low = project(x0, y0);
        const high = project(x1, y1);
        const result = [];
        for (let y = low[1]; y < high[1]; y++)
          for (let x = low[0]; x < high[0]; x++) result.push((y * width + x) * 4);
        return result;
      };
      const fabric = [
        [-1.4, -1.18, 1.2, 1.5],
        [-0.93, -0.7, 2.55, 2.7],
        [-0.45, -0.2, 1.6, 1.9],
        [0.3, 0.45, 2.15, 2.35],
      ].map(offsets);
      const wood = offsets([-0.65, 0.25, 0.65, 0.9]);
      const changed = (first, second, region, threshold) =>
        region.filter(
          (index) =>
            Math.abs(first[index] - second[index]) +
              Math.abs(first[index + 1] - second[index + 1]) +
              Math.abs(first[index + 2] - second[index + 2]) >
            threshold
        ).length;
      let baseline;
      const comparisons = [];
      const groups = [];
      try {
        for (const palette of [null, ...Object.values(palettes)]) {
          const handle = await pool.addPlaceable(
            {
              modelKey: tailor.cloth,
              variantKey: palette?.variantKey,
              biomeKey: 'town',
              type: 'structure',
              renderProfile: 'model',
              gridX: 0,
              gridY: 0,
              angleRadians: 0,
              persistedScale: { x: 1, y: 1, z: 1 },
            },
            { strict: true }
          );
          const group = pool._groups.get(handle.key);
          group.instancedMesh.setMatrixAt(handle.index, new three.Matrix4());
          group.instancedMesh.instanceMatrix.needsUpdate = true;
          groups.push(group);
          for (const entry of groups) entry.instancedMesh.visible = entry === group;
          renderer.setRenderTarget(target);
          renderer.toneMapping = three.NoToneMapping;
          renderer.autoClear = true;
          renderer.render(scene, camera);
          const pixels = new Uint8Array(width * height * 4);
          renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
          if (!palette) {
            baseline = pixels;
            continue;
          }
          comparisons.push({
            palette: palette.variantKey,
            cloth: fabric.map((region) => ({
              changed: changed(baseline, pixels, region, 8),
              total: region.length,
            })),
            woodChanged: changed(baseline, pixels, wood, 0),
            alphaChanged: pixels.filter(
              (value, index) => index % 4 === 3 && value !== baseline[index]
            ).length,
          });
          const tile = document.createElement('canvas');
          tile.width = width;
          tile.height = height;
          const tileContext = tile.getContext('2d');
          const image = tileContext.createImageData(width, height);
          for (let y = 0; y < height; y++)
            image.data.set(
              pixels.subarray(y * width * 4, (y + 1) * width * 4),
              (height - y - 1) * width * 4
            );
          tileContext.putImageData(image, 0, 0);
          const column = comparisons.length - 1;
          context.drawImage(tile, column * width, 40);
          context.fillStyle = '#292822';
          context.font = '22px sans-serif';
          context.fillText(
            palette.variantKey.replace('hearthfold-cloth-palette-', ''),
            column * width + 20,
            28
          );
        }
        return {
          comparisons,
          shaderFailures: renderer.info.programs
            .filter((program) => program.diagnostics?.runnable === false)
            .map((program) => program.diagnostics.programLog),
          image: sheet.toDataURL('image/png'),
        };
      } finally {
        renderer.setRenderTarget(previous.target);
        renderer.toneMapping = previous.toneMapping;
        renderer.autoClear = previous.autoClear;
        target.dispose();
        pool.dispose();
      }
    });
    const image = testInfo.outputPath('cloth-palette-comparison.png');
    await fs.writeFile(image, Buffer.from(result.image.split(',')[1], 'base64'));
    await testInfo.attach('Cloth palettes', { path: image, contentType: 'image/png' });
    expect(result.shaderFailures).toEqual([]);
    expect(result.comparisons).toHaveLength(4);
    for (const comparison of result.comparisons) {
      for (const cloth of comparison.cloth)
        expect(cloth.changed, comparison.palette).toBeGreaterThan(cloth.total / 2);
      expect(comparison.woodChanged, comparison.palette).toBe(0);
      expect(comparison.alphaChanged, comparison.palette).toBe(0);
    }
  } finally {
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Hearthfold shelf finishes recolor paint without changing merchandise or unpainted wood', async ({
  page,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(180000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-shelf-finishes-'));
  let protectedHost;
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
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
    await picker.getByLabel('Campaign name', { exact: true }).fill('Shelf finish fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    const rendered = await page.evaluate(async () => {
      const gm = window.gameManager;
      const { PlaceableMeshPool } = await import('/src/scene/terrain/PlaceableMeshPool.js');
      const { HEARTHFOLD_SHELF_FINISHES: finishes, HEARTHFOLD_VILLAGE_SHOP_KIT: shop } =
        await import('/src/config/assets/HearthfoldAssets.js');
      const three = gm.threeSceneManager.three;
      const renderer = gm.threeSceneManager.renderer;
      const scene = new three.Scene();
      scene.background = new three.Color(0xe8e0d2);
      scene.add(new three.AmbientLight(0xffffff, 1.5));
      const light = new three.DirectionalLight(0xffffff, 1.5);
      light.position.set(0.7, 1.5, 3);
      scene.add(light);
      const camera = new three.OrthographicCamera(-0.31, 0.31, 0.505, -0.505, 0.01, 10);
      camera.position.set(0, 0.434, 3);
      camera.lookAt(0, 0.434, 0);
      camera.updateMatrixWorld(true);
      const pool = new PlaceableMeshPool({
        gameManager: {
          is3DModeActive: () => true,
          threeSceneManager: { scene },
          terrainEngine: { biomeKey: 'town', biomeSeed: 0 },
          modelAssetCache: gm.modelAssetCache,
          spatial: {
            tileWorldSize: 1,
            elevationUnit: 0.5,
            gridToWorld: (x, z) => ({ x, y: 0, z }),
          },
          getTerrainHeight: () => 0,
        },
        initialCapacity: 1,
        maxCapacity: 1,
      });
      const width = 384;
      const height = 640;
      const target = new three.WebGLRenderTarget(width, height);
      target.texture.colorSpace = three.SRGBColorSpace;
      const previous = {
        target: renderer.getRenderTarget(),
        toneMapping: renderer.toneMapping,
        autoClear: renderer.autoClear,
      };
      const sheet = document.createElement('canvas');
      sheet.width = width * 4;
      sheet.height = height + 40;
      const context = sheet.getContext('2d');
      context.fillStyle = '#e8e0d2';
      context.fillRect(0, 0, sheet.width, sheet.height);
      const images = [];
      const groups = [];
      const rect = (x0, x1, y0, y1) => {
        const project = (x, y) => {
          const point = new three.Vector3((x * 3) / 20, (y * 3) / 20, 0).project(camera);
          return [
            Math.round(((point.x + 1) * width) / 2),
            Math.round(((point.y + 1) * height) / 2),
          ];
        };
        const low = project(x0, y0);
        const high = project(x1, y1);
        const offsets = [];
        for (let y = low[1]; y < high[1]; y++)
          for (let x = low[0]; x < high[0]; x++) offsets.push((y * width + x) * 4);
        return offsets;
      };
      const frame = rect(-1.5, -1.4, 1.8, 2.3);
      const interior = rect(-1.25, 1.25, 0.55, 4.75);
      const jar = rect(-1.1, -0.75, 3.8, 4.3);
      const changed = (first, second, offsets, threshold = 0) =>
        offsets.filter(
          (offset) =>
            Math.abs(first[offset] - second[offset]) +
              Math.abs(first[offset + 1] - second[offset + 1]) +
              Math.abs(first[offset + 2] - second[offset + 2]) >
            threshold
        ).length;
      try {
        for (const finish of [null, ...Object.values(finishes)]) {
          const handle = await pool.addPlaceable(
            {
              modelKey: shop.shelves,
              variantKey: finish?.variantKey,
              biomeKey: 'town',
              type: 'structure',
              renderProfile: 'model',
              gridX: 0,
              gridY: 0,
              angleRadians: 0,
              persistedScale: { x: 1, y: 1, z: 1 },
            },
            { strict: true }
          );
          const group = pool._groups.get(handle.key);
          group.instancedMesh.setMatrixAt(handle.index, new three.Matrix4());
          group.instancedMesh.instanceMatrix.needsUpdate = true;
          groups.push(group);
          for (const entry of groups) entry.instancedMesh.visible = entry === group;
          renderer.setRenderTarget(target);
          renderer.toneMapping = three.NoToneMapping;
          renderer.autoClear = true;
          renderer.render(scene, camera);
          const pixels = new Uint8Array(width * height * 4);
          renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
          images.push(pixels);
          if (finish) {
            const image = context.createImageData(width, height);
            for (let y = 0; y < height; y++)
              image.data.set(
                pixels.subarray(y * width * 4, (y + 1) * width * 4),
                (height - y - 1) * width * 4
              );
            const tile = document.createElement('canvas');
            tile.width = width;
            tile.height = height;
            tile.getContext('2d').putImageData(image, 0, 0);
            const column = images.length - 2;
            context.drawImage(tile, column * width, 40);
            context.fillStyle = '#292822';
            context.font = '22px sans-serif';
            context.fillText(
              finish.variantKey.replace('hearthfold-shelf-finish-', ''),
              column * width + 20,
              28
            );
          }
        }
        const shaderFailures = renderer.info.programs
          .filter((program) => program.diagnostics?.runnable === false)
          .map((program) => program.diagnostics.programLog);
        const baseline = images[0];
        return {
          shaderFailures,
          greenChanged: changed(
            baseline,
            images[1],
            Array.from({ length: width * height }, (_, index) => index * 4)
          ),
          finishes: images.slice(2).map((pixels, index) => ({
            name: ['wood', 'blue', 'burgundy'][index],
            frameChanged: changed(baseline, pixels, frame, 12),
            frameTotal: frame.length,
            interiorChanged: changed(baseline, pixels, interior),
            jarChanged: changed(baseline, pixels, jar),
            alphaChanged: pixels.filter(
              (value, offset) => offset % 4 === 3 && value !== baseline[offset]
            ).length,
            mean: [0, 1, 2].map(
              (channel) =>
                frame.reduce((sum, offset) => sum + pixels[offset + channel], 0) / frame.length
            ),
          })),
          comparison: sheet.toDataURL('image/png'),
        };
      } finally {
        renderer.setRenderTarget(previous.target);
        renderer.toneMapping = previous.toneMapping;
        renderer.autoClear = previous.autoClear;
        target.dispose();
        pool.dispose();
      }
    });
    expect(rendered.shaderFailures).toEqual([]);
    expect(rendered.greenChanged).toBe(0);
    for (const finish of rendered.finishes) {
      expect(finish.frameChanged, finish.name).toBeGreaterThan(finish.frameTotal / 2);
      expect(finish.interiorChanged, finish.name).toBe(0);
      expect(finish.jarChanged, finish.name).toBe(0);
      expect(finish.alphaChanged, finish.name).toBe(0);
    }
    const [wood, blue, burgundy] = rendered.finishes.map(({ mean }) => mean);
    expect(wood[0]).toBeGreaterThan(wood[1]);
    expect(wood[1]).toBeGreaterThan(wood[2]);
    expect(blue[2]).toBeGreaterThan(blue[1]);
    expect(blue[1]).toBeGreaterThan(blue[0]);
    expect(burgundy[0]).toBeGreaterThan(burgundy[2]);
    expect(burgundy[2]).toBeGreaterThan(burgundy[1]);
    const screenshot = testInfo.outputPath('shelf-finish-comparison.png');
    await fs.writeFile(screenshot, Buffer.from(rendered.comparison.split(',')[1], 'base64'));
    await testInfo.attach('Shelf finishes', { path: screenshot, contentType: 'image/png' });
    expect(errors).toEqual([]);
  } finally {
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
              await import('/src/scene/token-adapter/movement/SurfaceMotion.js');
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

for (const scenario of [
  {
    name: 'normal cottage',
    windowId: 'playable-cottage:window:0:north:0',
    blockedSize: 'large',
    allowedSize: 'medium',
  },
  {
    name: 'narrow chapel',
    windowId: 'playable-chapel:window:0:west:0',
    blockedSize: 'medium',
    allowedSize: 'small',
  },
  {
    name: 'small smithy',
    physical: true,
    blockedSize: 'medium',
    allowedSize: 'small',
  },
]) {
  test(`a player uses a ${scenario.name} window only when their creature fits`, async ({
    page,
    browser,
  }) => {
    test.skip(
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The private Hearthfold preview key is not configured'
    );
    setBrowserTestTimeout(360000);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-player-window-'));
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
      await picker.getByLabel('Campaign name', { exact: true }).fill('Player window fixture');
      await picker.getByLabel('Campaign ruleset').selectOption('2014');
      await picker.getByRole('button', { name: 'Create & open campaign' }).click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      const fixture = await page.evaluate(
        async ({ windowId, physical, blockedSize, allowedSize }) => {
          const gm = window.gameManager;
          const { generateHearthfoldAllBuildingsOverview } =
            await import('/src/campaigns/CampaignBiomeGeneration.js');
          const { ConnectionUnavailableError } =
            await import('/src/campaigns/CampaignConnectionGeometry.js');
          await generateHearthfoldAllBuildingsOverview(gm, { accessibleWindows: true });
          const world = gm.campaignWorld;
          const exteriorId = gm.campaignMapId;
          const passage = physical
            ? world
                .getConnections(exteriorId)
                .find(
                  ({ kind, building }) =>
                    kind === 'window' && building?.structureId === 'hearthfold-overview-smithy'
                )
            : world.getLogicalPassages(exteriorId).find(({ id }) => id === windowId);
          if (!passage) throw new Error('The selected window is missing');
          windowId = passage.id;
          const map = world.getMap(exteriorId);
          const center = physical
            ? passage.ends.find(({ mapId }) => mapId === exteriorId).positionFeet
            : passage.window.exterior;
          const insideId = passage.ends.find(({ mapId }) => mapId !== exteriorId).mapId;
          let entry = null;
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
            const gridX = Math.floor(center.x / 5) + dx;
            const gridY = Math.floor(center.z / 5) + dz;
            if (gridX < 0 || gridY < 0 || gridX >= map.grid.cols || gridY >= map.grid.rows)
              continue;
            try {
              const point = {
                x: (gridX + 0.5) * map.grid.tileWorldSize,
                y: 0,
                z: (gridY + 0.5) * map.grid.tileWorldSize,
              };
              const plan = physical
                ? world.planConnection(windowId, exteriorId, point, { creatureSize: allowedSize })
                : world.planLogicalPassage(windowId, exteriorId, point, {
                    creatureSize: allowedSize,
                  });
              if (plan.targetMapId === insideId) {
                entry = { gridX, gridY };
                break;
              }
            } catch (error) {
              if (!(error instanceof ConnectionUnavailableError)) throw error;
              failures.push({ gridX, gridY, reason: error.message });
            }
          }
          if (!entry)
            throw new Error(
              `The selected window has no clear outside approach: ${JSON.stringify(failures)}`
            );
          const library = gm.characterServices.library;
          const characterId = await library.create('Window visitor');
          await library.flush();
          const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
          const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, entry.gridY, {
            appearance: 'mannequin',
          });
          await token.__threeMeshPromise;
          token.creatureSize = blockedSize;
          await gm.token3DAdapter.setSelectedToken(token);
          gm.sceneAutosave.changed('oversized window visitor');
          await gm.sceneAutosave.flush();
          const invite = await library.store.sessionCall('createInvite', [
            gm.campaign.id,
            { name: 'Window player' },
          ]);
          await library.store.sessionCall('assignCharacter', [
            gm.campaign.id,
            invite.id,
            characterId,
            true,
          ]);
          return {
            windowId,
            exteriorId,
            insideId,
            tokenId: token.id,
            invite: invite.invite,
            blockedSize,
            allowedSize,
          };
        },
        scenario
      );
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      const clickWindow = async () => {
        const projected = await player.evaluate(
          (id) =>
            window.gameManager.campaignWorld
              .getLogicalPassages(window.gameManager.campaignMapId)
              .some((passage) => passage.id === id),
          fixture.windowId
        );
        return projected
          ? clickMappedWindow(player, fixture.windowId)
          : clickPhysicalWindow(player, fixture.windowId);
      };
      await openPlayerPage(
        player,
        `${url}/player.html#invite=${encodeURIComponent(fixture.invite)}`
      );
      await player.waitForFunction(
        ({ exteriorId, tokenId, blockedSize }) => {
          const gm = window.gameManager;
          return (
            gm?.campaignMapId === exteriorId &&
            gm.playerInput &&
            document.querySelector('[aria-label="Traversal options"]') &&
            gm.placedTokens.some(
              (token) =>
                token.id === tokenId && token.creatureSize === blockedSize && token.__threeMesh
            )
          );
        },
        fixture,
        { timeout: 60000 }
      );
      await clickWindow();
      const popup = player.getByRole('dialog', { name: 'Traversal options' });
      await expect(popup.getByRole('button', { name: /^Enter/ })).toBeDisabled();
      await expect(popup).toContainText(/too small/i);
      await popup.getByRole('button', { name: 'Cancel' }).click();
      await page.evaluate(async ({ tokenId, allowedSize }) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        token.creatureSize = allowedSize;
        gm.sceneAutosave.changed('fitting window visitor');
        await gm.sceneAutosave.flush();
      }, fixture);
      await player.waitForFunction(
        ({ tokenId, allowedSize }) =>
          window.gameManager.placedTokens.some(
            (token) => token.id === tokenId && token.creatureSize === allowedSize
          ),
        fixture,
        { timeout: 60000 }
      );
      await clickWindow();
      await expect(popup.getByRole('button', { name: /^Enter/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Enter/ }).click();
      await player.waitForFunction(
        ({ insideId, tokenId }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return (
            gm.campaignMapId === insideId &&
            token?.mapId === insideId &&
            !gm.campaignViewBusy &&
            !gm.playerInput.commands.pending &&
            !gm.token3DAdapter.isMovementInProgress(token)
          );
        },
        fixture,
        { timeout: 60000 }
      );
      await clickWindow();
      await expect(popup.getByRole('button', { name: /^Exit/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Exit/ }).click();
      await player.waitForFunction(
        ({ exteriorId, tokenId }) =>
          window.gameManager.campaignMapId === exteriorId &&
          window.gameManager.placedTokens.some(
            ({ id, mapId }) => id === tokenId && mapId === exteriorId
          ),
        fixture,
        { timeout: 60000 }
      );
      if (scenario.allowedSize === 'small') {
        await player.waitForFunction(
          ({ tokenId, windowId }) => {
            const gm = window.gameManager;
            const token = gm.placedTokens.find(({ id }) => id === tokenId);
            return (
              token?.openingHold?.openingId === windowId &&
              !gm.playerInput.commands.pending &&
              !gm.token3DAdapter.isMovementInProgress(token)
            );
          },
          fixture,
          { timeout: 60000 }
        );
        await clickWindow();
        await expect(popup.getByRole('button', { name: /^Climb down/ })).toBeEnabled();
        await popup.getByRole('button', { name: /^Climb down/ }).click();
        await player.waitForFunction(
          (tokenId) => {
            const gm = window.gameManager;
            const token = gm.placedTokens.find(({ id }) => id === tokenId);
            return (
              token && !token.openingHold && !token.surfaceHold && !gm.playerInput.commands.pending
            );
          },
          fixture.tokenId,
          { timeout: 60000 }
        );
      }
    } finally {
      await playerContext?.close();
      await stopFixtureHost(protectedHost);
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
}

for (const release of ['climb down', 'let go']) {
  test(`a player can hang, reenter, and ${release} from an upper mapped window`, async ({
    page,
    browser,
  }) => {
    test.skip(
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The private Hearthfold preview key is not configured'
    );
    setBrowserTestTimeout(360000);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-upper-window-'));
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
      await picker.getByLabel('Campaign name', { exact: true }).fill('Upper window fixture');
      await picker.getByLabel('Campaign ruleset').selectOption('2014');
      await picker.getByRole('button', { name: 'Create & open campaign' }).click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      const fixture = await page.evaluate(async () => {
        const gm = window.gameManager;
        const { generateHearthfoldAllBuildingsOverview } =
          await import('/src/campaigns/CampaignBiomeGeneration.js');
        const { logicalPassageEndpoint } =
          await import('/src/campaigns/CampaignLogicalPassageTravel.js');
        const { ConnectionUnavailableError } =
          await import('/src/campaigns/CampaignConnectionGeometry.js');
        await generateHearthfoldAllBuildingsOverview(gm, { accessibleWindows: true });
        const world = gm.campaignWorld;
        const exteriorId = gm.campaignMapId;
        const passage = world
          .getLogicalPassages(exteriorId)
          .find(({ id }) => id === 'playable-townhouse:window:1:north:0');
        if (!passage) throw new Error('The upper townhouse window is missing');
        const insideId = passage.ends[1].mapId;
        const map = world.getMap(insideId);
        const endpoint = logicalPassageEndpoint(map, passage.ends[1]);
        let entry = null;
        for (const [dx, dz] of [
          [0, 0],
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [-1, -1],
        ]) {
          const gridX = endpoint.gridX + dx;
          const gridY = endpoint.gridY + dz;
          if (gridX < 0 || gridY < 0 || gridX >= map.grid.cols || gridY >= map.grid.rows) continue;
          try {
            const point = {
              x: (gridX + 0.5) * map.grid.tileWorldSize,
              y: 0,
              z: (gridY + 0.5) * map.grid.tileWorldSize,
            };
            const plan = world.planLogicalPassage(passage.id, insideId, point, {
              creatureSize: 'medium',
            });
            if (plan.targetMapId === exteriorId && plan.targetPose.kind === 'ledge') {
              entry = { gridX, gridY };
              break;
            }
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
          }
        }
        if (!entry) throw new Error('The upper window has no clear inside approach');
        const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
        await changeCampaignView(gm, { mapId: insideId });
        const library = gm.characterServices.library;
        const characterId = await library.create('Upper window visitor');
        await library.flush();
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, entry.gridY, {
          appearance: 'mannequin',
        });
        await token.__threeMeshPromise;
        await gm.token3DAdapter.setSelectedToken(token);
        await gm.sceneAutosave.flush();
        const invite = await library.store.sessionCall('createInvite', [
          gm.campaign.id,
          { name: 'Upper window player' },
        ]);
        await library.store.sessionCall('assignCharacter', [
          gm.campaign.id,
          invite.id,
          characterId,
          true,
        ]);
        return {
          windowId: passage.id,
          exteriorId,
          insideId,
          tokenId: token.id,
          invite: invite.invite,
        };
      });
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(
        player,
        `${url}/player.html#invite=${encodeURIComponent(fixture.invite)}`
      );
      await player.waitForFunction(
        ({ insideId, tokenId }) =>
          window.gameManager?.campaignMapId === insideId &&
          document.querySelector('[aria-label="Traversal options"]') &&
          window.gameManager.placedTokens.some(
            (token) => token.id === tokenId && token.__threeMesh
          ),
        fixture,
        { timeout: 60000 }
      );
      await clickMappedWindow(player, fixture.windowId);
      const popup = player.getByRole('dialog', { name: 'Traversal options' });
      await expect(popup.getByRole('button', { name: /^Exit/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Exit/ }).click();
      await player.waitForFunction(
        ({ exteriorId, tokenId, windowId }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return (
            gm.campaignMapId === exteriorId &&
            token?.openingHold?.openingId === windowId &&
            gm.token3DAdapter._tokenAnimationData.get(token)?.openingHoldClip === 'ledgeHang'
          );
        },
        fixture,
        { timeout: 60000 }
      );
      await player.reload();
      await waitForPlayerApplication(player);
      await player.waitForFunction(
        ({ exteriorId, tokenId, windowId }) => {
          const gm = window.gameManager;
          const token = gm?.placedTokens.find(({ id }) => id === tokenId);
          return (
            gm?.campaignMapId === exteriorId &&
            document.querySelector('[aria-label="Traversal options"]') &&
            token?.openingHold?.openingId === windowId
          );
        },
        fixture,
        { timeout: 60000 }
      );
      await clickMappedWindow(player, fixture.windowId);
      await expect(popup.getByRole('button', { name: /^Enter/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Enter/ }).click();
      await player.waitForFunction(
        ({ insideId, tokenId }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return (
            gm.campaignMapId === insideId &&
            token?.mapId === insideId &&
            !gm.campaignViewBusy &&
            !gm.playerInput.commands.pending &&
            !gm.token3DAdapter.isMovementInProgress(token)
          );
        },
        fixture,
        { timeout: 60000 }
      );
      await clickMappedWindow(player, fixture.windowId);
      await expect(popup.getByRole('button', { name: /^Exit/ })).toBeEnabled();
      await popup.getByRole('button', { name: /^Exit/ }).click();
      await player.waitForFunction(
        ({ exteriorId, tokenId, windowId }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return (
            gm.campaignMapId === exteriorId &&
            token?.openingHold?.openingId === windowId &&
            !gm.campaignViewBusy &&
            !gm.playerInput.commands.pending &&
            !gm.token3DAdapter.isMovementInProgress(token)
          );
        },
        fixture,
        { timeout: 60000 }
      );
      await clickMappedWindow(player, fixture.windowId);
      const releaseButton = popup.getByRole('button', {
        name: release === 'climb down' ? /^Climb down/ : /^Let go/,
      });
      await expect(releaseButton).toBeEnabled();
      if (release === 'let go') player.once('dialog', (dialog) => dialog.accept());
      await releaseButton.click();
      await player.waitForFunction(
        ({ exteriorId, tokenId }) => {
          const gm = window.gameManager;
          const token = gm.placedTokens.find(({ id }) => id === tokenId);
          return (
            gm.campaignMapId === exteriorId &&
            token &&
            !token.openingHold &&
            !token.surfaceHold &&
            Math.abs(token.world.y) < 1e-6 &&
            !gm.playerInput.commands.pending
          );
        },
        fixture,
        { timeout: 60000 }
      );
    } finally {
      await playerContext?.close();
      await stopFixtureHost(protectedHost);
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
}

test('a player can use a level entrance and a guarded proportional staircase', async ({
  page,
  browser,
}) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(360000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-level-stairs-'));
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
    await picker.getByLabel('Campaign name', { exact: true }).fill('Level entrance fixture');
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
      const door = world
        .getLogicalPassages(exteriorId)
        .find(({ id }) => id === 'playable-townhouse-door');
      const groundId = door.ends[1].mapId;
      const stairs = world.getLogicalPassages(groundId).find(({ kind }) => kind === 'stairs');
      const upperId = stairs.ends.find(({ mapId }) => mapId !== groundId).mapId;
      const { logicalPassageEndpoint, logicalStairLowerEntry } =
        await import('/src/campaigns/CampaignLogicalPassageTravel.js');
      const entry = logicalPassageEndpoint(world.getMap(exteriorId), door.ends[0]);
      const insideDoor = logicalPassageEndpoint(world.getMap(groundId), door.ends[1]);
      const foot = logicalStairLowerEntry(
        world.getMap(groundId),
        world.getPlannedStairLayout(stairs.id),
        0
      );
      const library = gm.characterServices.library;
      const characterId = await library.create('Level entrance visitor');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, characterId, entry.gridX, entry.gridY + 1, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.token3DAdapter.setSelectedToken(token);
      return {
        exteriorId,
        groundId,
        upperId,
        doorId: door.id,
        stairsId: stairs.id,
        characterId,
        tokenId: token.id,
        footX: foot.gridX,
        footY: foot.gridY,
        doorX: insideDoor.gridX,
        doorY: insideDoor.gridY,
      };
    });
    await clickLogicalBuildingDoor(page, fixture.doorId, true);
    const hostDoor = page.getByRole('dialog', { name: 'Traversal options' });
    await hostDoor.getByRole('button', { name: 'Open door' }).click();
    await expect(hostDoor.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await hostDoor.getByRole('button', { name: /^Go through/ }).click();
    await page.waitForFunction(
      ({ groundId, tokenId }) =>
        window.gameManager.campaignMapId === groundId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === groundId
        ),
      fixture,
      { timeout: 60000 }
    );
    const invitation = await page.evaluate(async (characterId) => {
      const gm = window.gameManager;
      await gm.sceneAutosave.flush();
      const store = gm.characterServices.library.store;
      const invite = await store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Level entrance player' },
      ]);
      await store.sessionCall('assignCharacter', [gm.campaign.id, invite.id, characterId, true]);
      return invite.invite;
    }, fixture.characterId);
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invitation)}`);
    await player.waitForFunction(
      ({ groundId, tokenId }) => {
        const gm = window.gameManager;
        const token = gm?.placedTokens.find(({ id }) => id === tokenId);
        return gm?.campaignMapId === groundId && token?.__threeMesh && gm.playerInput;
      },
      fixture,
      { timeout: 60000 }
    );
    await player.evaluate(async ({ tokenId, footX, footY }) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: footX + 1, gridY: footY });
      await receipt?.presentation;
    }, fixture);
    await player.waitForFunction(
      ({ tokenId, footX, footY }) => {
        const token = window.gameManager.placedTokens.find(({ id }) => id === tokenId);
        return token?.gridX === footX + 1 && token?.gridY === footY;
      },
      fixture,
      { timeout: 60000 }
    );
    await waitForPlayerCheckpoint(player, page);
    await clickLogicalStair(player, fixture.stairsId);
    const stairDialog = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(stairDialog.getByRole('button', { name: /^Use\b/ })).toBeEnabled();
    await stairDialog.getByRole('button', { name: /^Use\b/ }).click();
    await player.waitForFunction(
      ({ upperId, tokenId }) =>
        window.gameManager.campaignMapId === upperId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === upperId
        ),
      fixture,
      { timeout: 60000 }
    );
    await expectMountedInteriorWindows(player, 'hearthfold-tavern-interior-window', 5);
    await expectVisibleInteriorWindowsHaveWalls(player, 'hearthfold-tavern-interior-window');
    await clickLogicalStair(player, fixture.stairsId, true);
    await expect(stairDialog.getByRole('button', { name: /^Use\b/ })).toBeEnabled();
    await stairDialog.getByRole('button', { name: /^Use\b/ }).click();
    await player.waitForFunction(
      ({ groundId, tokenId }) =>
        window.gameManager.campaignMapId === groundId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === groundId
        ),
      fixture,
      { timeout: 60000 }
    );
    await player.evaluate(async ({ tokenId, doorX, doorY }) => {
      const gm = window.gameManager;
      const token = gm.placedTokens.find(({ id }) => id === tokenId);
      const receipt = await gm.playerInput.requestMove(token, { gridX: doorX + 1, gridY: doorY });
      await receipt?.presentation;
    }, fixture);
    await player.waitForFunction(
      ({ tokenId, doorX, doorY }) => {
        const gm = window.gameManager;
        const token = gm.placedTokens.find(({ id }) => id === tokenId);
        return (
          token?.gridX === doorX + 1 &&
          token?.gridY === doorY &&
          !gm.campaignViewBusy &&
          !gm.playerInput?.commands?.pending &&
          !gm.token3DAdapter.isMovementInProgress(token)
        );
      },
      fixture,
      { timeout: 60000 }
    );
    await clickLogicalBuildingDoor(player, fixture.doorId, false);
    const playerDoor = player.getByRole('dialog', { name: 'Traversal options' });
    await expect(playerDoor.getByRole('button', { name: /^Go through/ })).toBeEnabled();
    await playerDoor.getByRole('button', { name: /^Go through/ }).click();
    await player.waitForFunction(
      ({ exteriorId, tokenId }) =>
        window.gameManager.campaignMapId === exteriorId &&
        window.gameManager.placedTokens.some(
          ({ id, mapId }) => id === tokenId && mapId === exteriorId
        ),
      fixture,
      { timeout: 60000 }
    );
  } finally {
    await playerContext?.close();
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

for (const [biomeKey, familyKey, familyLabel, wallModel] of [
  ['town', 'settlement', 'Settlement', 'hearthfold-mod-wall-plaster'],
  ['city', 'settlement', 'Settlement', 'hearthfold-mod-wall-brick'],
  ['castle', 'castle', 'Castle', 'hearthfold-mod-wall-stone'],
  ['ruinedCastle', 'castle', 'Castle', 'hearthfold-mod-wall-stone'],
]) {
  test(`planned Hearthfold ${biomeKey} rooms render for host and player`, async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(
      !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
      'The private Hearthfold preview key is not configured'
    );
    setBrowserTestTimeout(180000);
    page.setDefaultTimeout(15000);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-room-'));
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
      await picker.getByLabel('Campaign name', { exact: true }).fill(`Hearthfold ${biomeKey} room`);
      await picker.getByLabel('Campaign ruleset').selectOption('2014');
      await picker.getByRole('button', { name: 'Create & open campaign' }).click();
      await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
      await page.evaluate(() => window.gameManager.terrainEngine.setBiomeSeed(42));
      await page.getByRole('tab', { name: /Map creation/ }).click();
      await page.locator(`[data-biome-family="${familyKey}"]`).click();
      if (!(await page.locator('#biome-seed-lock').isChecked()))
        await page.locator('label[for="biome-seed-lock"]').click();
      await page.getByRole('button', { name: 'Generate', exact: true }).click();
      const review = page.getByRole('dialog', { name: familyLabel });
      await review.locator('[name="variant"]').selectOption(biomeKey);
      await expect(review.getByLabel('Room layout')).toHaveValue('manual');
      await expect(
        review.getByLabel('Room layout').locator('option[value="automatic"]')
      ).toBeDisabled();
      await expect(review.locator('[name="assetPack"]')).toHaveCount(0);
      await review.getByRole('button', { name: 'Cancel' }).click();
      await page.evaluate(async (key) => {
        const { replaceCampaignDungeonInterior } =
          await import('/src/campaigns/CampaignBiomeGeneration.js');
        await replaceCampaignDungeonInterior(
          window.gameManager,
          {
            version: 1,
            floors: [{ id: 'floor', elevationFeet: 0 }],
            areas: [
              { id: 'room', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 80, depthFeet: 80 },
            ],
            connections: [
              {
                id: 'outside',
                kind: 'outside',
                ends: [{ areaId: 'room', side: 'west', offsetFeet: 5 }],
              },
            ],
          },
          { seed: 42, biomeKey: key, assetPack: 'hearthfold' }
        );
      }, biomeKey);
      const rendered = (key) =>
        window.gameManager?.threeSceneManager?.scene
          .getObjectByName('ConstructionAssets')
          ?.userData?.replacements?.some(({ modelKey }) => modelKey === key);
      await page.waitForFunction(rendered, wallModel);
      const placements = await page.evaluate(() =>
        window.gameManager.placeableMeshPool.snapshotPlacements()
      );
      expect(placements.some(({ modelKey }) => modelKey === 'hearthfold-dungeon-torch')).toBe(true);
      expect(placements.some(({ modelKey }) => modelKey === 'source-dungeon-torch')).toBe(false);
      const invite = await page.evaluate(async () => {
        const gm = window.gameManager;
        const library = gm.characterServices.library;
        const id = await library.create('Room explorer');
        await library.flush();
        const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
        const { token } = await placeSavedCharacter(gm, id, 4, 4, { appearance: 'mannequin' });
        await token.__threeMeshPromise;
        await gm.sceneAutosave.flush();
        const invitation = await library.store.sessionCall('createInvite', [
          gm.campaign.id,
          { name: 'Room player' },
        ]);
        await library.store.sessionCall('assignCharacter', [
          gm.campaign.id,
          invitation.id,
          id,
          true,
        ]);
        return invitation.invite;
      });
      await page.screenshot({ path: testInfo.outputPath(`${biomeKey}-host.png`) });
      playerContext = await createBrowserContext(browser);
      const player = await playerContext.newPage();
      await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invite)}`);
      await player.waitForFunction(rendered, wallModel, { timeout: 60000 });
      await player.waitForFunction(
        () =>
          [...(window.gameManager?.placeableMeshPool?._metadata?.values() || [])].some((entries) =>
            [...entries.values()].some(
              ({ source }) => source?.modelKey === 'hearthfold-dungeon-torch'
            )
          ),
        null,
        { timeout: 60000 }
      );
      await player.screenshot({ path: testInfo.outputPath(`${biomeKey}-player.png`) });
    } finally {
      await playerContext?.close();
      await stopFixtureHost(protectedHost);
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
}

test('planned Hearthfold Dungeon rooms render, preserve shafts and reopen', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(180000);
  page.setDefaultTimeout(15000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-hearthfold-interior-'));
  let protectedHost;
  let playerContext;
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
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold planned Dungeon');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await page.evaluate(() => window.gameManager.terrainEngine.setBiomeSeed(42));
    await page.getByRole('tab', { name: /Map creation/ }).click();
    await page.locator('[data-biome-family="underground"]').click();
    await page.locator('label[for="biome-seed-lock"]').click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Underground' });
    await review.locator('[name="variant"]').selectOption('dungeon');
    await review.getByLabel('Room layout').selectOption('automatic');
    await review.getByLabel('Grid width (squares)').fill('16');
    await review.getByLabel('Grid height (squares)').fill('16');
    await review.getByLabel('Number of floors').fill('2');
    await review.locator('[name="interiorConnector"]').selectOption('ladder');
    await review.getByLabel('Rooms on floor 1').fill('1');
    await review.getByLabel('Rooms on floor 2').fill('1');
    await submitBiomeReview(page, review.locator('button[type="submit"]'));
    await expect(page.locator('#biome-generation-status')).toContainText('Generated Dungeon');
    await page.waitForFunction(() =>
      window.gameManager?.threeSceneManager?.scene
        .getObjectByName('ConstructionAssets')
        ?.userData?.replacements?.some(({ modelKey }) => modelKey === 'hearthfold-dungeon-wall')
    );
    const before = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      await gm.sceneAutosave.flush();
      const scene = gm.campaignWorld.save();
      const layout = scene.interiorLayouts[0];
      return {
        layout,
        maps: layout.areas.map(({ mapId }) => scene.maps.find(({ id }) => id === mapId)),
      };
    });
    expect(before.layout.scenery.assetPack).toBe('hearthfold');
    expect(before.layout.plan.connections.some(({ kind }) => kind === 'ladder')).toBe(true);
    const allPlacements = before.maps.flatMap(({ terrain }) => terrain.placeables);
    expect(allPlacements.some(({ modelKey }) => modelKey === 'hearthfold-dungeon-torch')).toBe(
      true
    );
    expect(allPlacements.some(({ modelKey }) => modelKey === 'source-dungeon-torch')).toBe(false);
    for (const map of before.maps) {
      const tiles = map.terrain.placeables.filter(({ modelKey }) =>
        modelKey?.startsWith('hearthfold-dungeon-floor')
      );
      expect(tiles.length).toBeGreaterThan(0);
      for (const { bounds } of map.terrain.geometry.volumes.filter(
        ({ throughTerrain }) => throughTerrain
      ))
        for (const tile of tiles) {
          const size = tile.modelKey === 'hearthfold-dungeon-floor' ? 10 : 5;
          expect(
            tile.gridX * 5 < bounds.max.x &&
              tile.gridX * 5 + size > bounds.min.x &&
              tile.gridY * 5 < bounds.max.z &&
              tile.gridY * 5 + size > bounds.min.z
          ).toBe(false);
        }
    }
    await page.screenshot({ path: testInfo.outputPath('planned-dungeon-lower.png') });
    const invite = await page.evaluate(async () => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const id = await library.create('Dungeon explorer');
      await library.flush();
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, id, 4, 4, { appearance: 'mannequin' });
      await token.__threeMeshPromise;
      await gm.sceneAutosave.flush();
      const invitation = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Dungeon player' },
      ]);
      await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
      return invitation.invite;
    });
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(
      player,
      `${await host.ready}/player.html#invite=${encodeURIComponent(invite)}`
    );
    await player.waitForFunction(
      () =>
        window.gameManager?.threeSceneManager?.scene
          .getObjectByName('ConstructionAssets')
          ?.userData?.replacements?.some(({ modelKey }) => modelKey === 'hearthfold-dungeon-wall'),
      null,
      { timeout: 60000 }
    );
    await player.evaluate(() => window.gameManager.placeableMeshPool.whenSettled());
    const floorInteraction = await player.evaluate(() => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const three = manager.three;
      const token = gm.placedTokens.find((entry) => entry.__ttSelectionIndicator?.visible);
      if (!token) throw new Error('The selected player token has no visible selection ring');
      token.__ttSelectionIndicator.updateWorldMatrix(true, false);
      const ring = token.__ttSelectionIndicator.getWorldPosition(new three.Vector3());
      let floorTop = -Infinity;
      for (const [key, entries] of gm.placeableMeshPool._metadata) {
        const mesh = gm.placeableMeshPool._groups.get(key)?.instancedMesh;
        if (!mesh) continue;
        for (const [index, entry] of entries) {
          if (!entry.source?.modelKey?.startsWith('hearthfold-dungeon-floor')) continue;
          mesh.geometry.computeBoundingBox();
          const matrix = new three.Matrix4();
          mesh.getMatrixAt(index, matrix);
          mesh.updateWorldMatrix(true, false);
          const bounds = mesh.geometry.boundingBox
            .clone()
            .applyMatrix4(new three.Matrix4().multiplyMatrices(mesh.matrixWorld, matrix));
          if (
            ring.x >= bounds.min.x - 1e-5 &&
            ring.x <= bounds.max.x + 1e-5 &&
            ring.z >= bounds.min.z - 1e-5 &&
            ring.z <= bounds.max.z + 1e-5
          )
            floorTop = Math.max(floorTop, bounds.max.y);
        }
      }
      const center = gm.spatial.gridToWorld(3.5, 3.5, 0);
      const projected = new three.Vector3(center.x, center.y, center.z).project(manager.camera);
      const rect = manager.canvas.getBoundingClientRect();
      const picked = gm.pickingService.pickGroundSync(
        rect.left + ((projected.x + 1) * rect.width) / 2,
        rect.top + ((1 - projected.y) * rect.height) / 2
      );
      return { ringY: ring.y, floorTop, grid: picked?.grid };
    });
    expect(Number.isFinite(floorInteraction.floorTop)).toBe(true);
    expect(floorInteraction.ringY).toBeGreaterThan(floorInteraction.floorTop);
    expect(floorInteraction.grid).toEqual({ gx: 3, gy: 3 });
    await player.screenshot({ path: testInfo.outputPath('planned-dungeon-player.png') });
    await playerContext.close();
    playerContext = null;
    await page.bringToFront();
    await page.reload();
    // The scene-ready wait below owns model loading, not the click's navigation barrier.
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold planned Dungeon' })
      .getByRole('button', { name: 'Open', exact: true })
      .click({ noWaitAfter: true });
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.campaignWorld?.save().interiorLayouts?.length === 1,
      null,
      { timeout: modelOpeningTimeout }
    );
    const after = await page.evaluate(() => {
      const scene = window.gameManager.campaignWorld.save();
      const layout = scene.interiorLayouts[0];
      return {
        layout,
        maps: layout.areas.map(({ mapId }) => scene.maps.find(({ id }) => id === mapId)),
      };
    });
    expect(after.layout).toEqual(before.layout);
    for (let index = 0; index < before.maps.length; index++) {
      const { placeables: beforePlaceables, ...beforeTerrain } = before.maps[index].terrain;
      const { placeables: afterPlaceables, ...afterTerrain } = after.maps[index].terrain;
      expect({ ...after.maps[index], terrain: afterTerrain }).toEqual({
        ...before.maps[index],
        terrain: beforeTerrain,
      });
      expect(afterPlaceables.map((item) => JSON.stringify(item)).sort()).toEqual(
        beforePlaceables.map((item) => JSON.stringify(item)).sort()
      );
    }
  } finally {
    await playerContext?.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
  }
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

test('Hearthfold Conifer Forest renders and reopens for host and player', async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE,
    'The private Hearthfold preview key is not configured'
  );
  setBrowserTestTimeout(180000);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-conifer-preview-'));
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
    await picker.getByLabel('Campaign name', { exact: true }).fill('Hearthfold Conifer fixture');
    await picker.getByLabel('Campaign ruleset').selectOption('2014');
    await picker.getByRole('button', { name: 'Create & open campaign' }).click();
    await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
    await page.getByRole('tab', { name: /Map creation/ }).click();
    await page.getByRole('button', { name: /Forest/ }).click();
    await page.evaluate(() => window.gameManager.terrainEngine.setBiomeSeed(42));
    if (!(await page.locator('#biome-seed-lock').isChecked()))
      await page.locator('label[for="biome-seed-lock"]').click();
    await page.locator('#biome-structures-toggle').uncheck();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Forest' });
    await review.locator('[name="variant"]').selectOption('forestConifer');
    await submitBiomeReview(page, review.locator('button[type="submit"]'));
    await expect(page.locator('#biome-generation-status')).toContainText(
      'Generated Conifer Forest'
    );
    const generated = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      await gm.sceneAutosave.flush();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        terrain: gm.terrainEngine.save(),
        placements: await gm.placeableMeshPool.snapshotPlacements(),
      };
    });
    expect(generated.terrain.generationRecipe.values.assetPack).toBe('hearthfold');
    expect(generated.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))).toBe(
      true
    );
    expect(generated.placements.some(({ modelKey }) => /^hearthfold-pine-/.test(modelKey))).toBe(
      true
    );
    expect(generated.placements.some(({ modelKey }) => /^hearthfold-spruce-/.test(modelKey))).toBe(
      true
    );
    await page.screenshot({ path: testInfo.outputPath('conifer-host.png') });

    const invite = await page.evaluate(async () => {
      const gm = window.gameManager;
      const library = gm.characterServices.library;
      const id = await library.create('Conifer explorer');
      await library.flush();
      const placements = await gm.placeableMeshPool.snapshotPlacements();
      const occupied = new Set(placements.map(({ gridX, gridY }) => `${gridX}:${gridY}`));
      const position = Array.from({ length: 25 }, (_, index) => ({
        x: 10 + (index % 5),
        y: 10 + Math.floor(index / 5),
      })).find(({ x, y }) => !occupied.has(`${x}:${y}`));
      if (!position) throw new Error('The preview has no open central tile');
      const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
      const { token } = await placeSavedCharacter(gm, id, position.x, position.y, {
        appearance: 'mannequin',
      });
      await token.__threeMeshPromise;
      await gm.sceneAutosave.flush();
      const invitation = await library.store.sessionCall('createInvite', [
        gm.campaign.id,
        { name: 'Conifer player' },
      ]);
      await library.store.sessionCall('assignCharacter', [gm.campaign.id, invitation.id, id, true]);
      return invitation.invite;
    });
    playerContext = await createBrowserContext(browser);
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${url}/player.html#invite=${encodeURIComponent(invite)}`);
    await player.waitForFunction(
      () =>
        [...(window.gameManager?.placeableMeshPool?._metadata?.values() || [])].some((entries) =>
          [...entries.values()].some(({ source }) =>
            /^hearthfold-(pine|spruce)-/.test(source?.modelKey)
          )
        ),
      null,
      { timeout: 60000 }
    );
    await player.evaluate(() => window.gameManager.placeableMeshPool.whenSettled());
    await player.screenshot({ path: testInfo.outputPath('conifer-player.png') });

    await page.bringToFront();
    await page.reload();
    await page
      .getByRole('dialog', { name: 'Choose your campaign' })
      .locator('article', { hasText: 'Hearthfold Conifer fixture' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
    await page.waitForFunction(
      () =>
        window.gameManager?.sceneAutosave?.ready &&
        window.gameManager?.terrainEngine?.biomeKey === 'forestConifer',
      null,
      { timeout: modelOpeningTimeout }
    );
    const restored = await page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.placeableMeshPool.whenSettled();
      return {
        terrain: gm.terrainEngine.save(),
        placements: await gm.placeableMeshPool.snapshotPlacements(),
      };
    });
    const sorted = (placements) =>
      [...placements].sort(
        (a, b) =>
          a.gridY - b.gridY ||
          a.gridX - b.gridX ||
          a.placeableId.localeCompare(b.placeableId) ||
          a.modelKey.localeCompare(b.modelKey)
      );
    expect(restored.terrain).toEqual(generated.terrain);
    expect(sorted(restored.placements)).toEqual(sorted(generated.placements));
  } finally {
    if (playerContext) await playerContext.close();
    await stopFixtureHost(protectedHost);
    await fs.rm(directory, { recursive: true, force: true });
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
  await page.evaluate(() => window.gameManager.modelAssetCache.setProtectedAssetKeyProvider(null));
  await page.getByRole('tab', { name: /Map creation/ }).click();
  await page.getByRole('button', { name: /Underground/ }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Underground' });
  await expect(review.locator('[name="assetPack"]')).toHaveCount(0);
  await expect(review.locator('button[type="submit"]')).toBeDisabled();
  await expect(review.locator('[data-scenery-availability]')).toContainText(
    'Hearthfold scenery unavailable'
  );
  await review.getByRole('button', { name: 'Cancel' }).click();
  await page.evaluate(() => {
    window.gameManager.modelAssetCache.setProtectedAssetKeyProvider(async () => {
      throw new Error('Configured key service is unavailable');
    });
  });
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const failedReview = page.getByRole('dialog', { name: 'Underground' });
  await expect(failedReview.locator('[data-scenery-availability]')).toContainText(
    'Configured key service is unavailable'
  );
  await expect(failedReview.locator('[name="assetPack"]')).toHaveCount(0);
  await expect(failedReview.locator('button[type="submit"]')).toBeDisabled();
  await failedReview.getByRole('button', { name: 'Cancel' }).click();
  const result = await page.evaluate(async () => {
    const gm = window.gameManager;
    gm.modelAssetCache.setProtectedAssetKeyProvider(null);
    const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
    gm.terrainEngine.setHeightAt(2, 2, 3);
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
        { biomeKey: 'cavern', seed: 42, assetPack: 'hearthfold' },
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
      window.gameManager?.sceneAutosave?.ready &&
      window.gameManager?.campaign?.name === 'Playwright host smoke' &&
      window.gameManager?.threeSceneManager?.scene?.visible === true,
    null,
    { timeout: modelOpeningTimeout }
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
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
      window.gameManager?.campaign?.name === 'Playwright biome draft',
    null,
    { timeout: modelOpeningTimeout }
  );
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
    persistedBefore
  );
  await page.getByRole('tab', { name: /Map creation/ }).click();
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
      window.gameManager?.campaign?.name === 'Playwright planned forest',
    null,
    { timeout: modelOpeningTimeout }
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
  { biomeKey: 'deadForest', family: 'Forest', hasWater: false },
  { biomeKey: 'ashWastes', family: 'Ash & Obsidian', hasWater: false },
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
    await page.getByRole('tab', { name: /Map creation/ }).click();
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
      campaignName,
      { timeout: modelOpeningTimeout }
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

    await page.getByRole('tab', { name: /Map creation/ }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const reopenedReview = page.getByRole('dialog', { name: family });
    if (family === 'Water & Coast') {
      await reopenedReview.locator('[name="variant"]').selectOption('ocean');
      await expect(reopenedReview.locator('[data-field="density"]')).toBeVisible();
    }
    await reopenedReview.getByRole('button', { name: 'Cancel' }).click();
    expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
      saved.terrain
    );
  });
}

test('a staged Hearthfold biome replacement resizes and survives a hosted campaign reopening', async ({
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
      { biomeKey: 'grassland', assetPack: 'hearthfold', seed: 42, densityMultiplier: 0 },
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
      { biomeKey: 'grassland', assetPack: 'hearthfold', seed: 42, densityMultiplier: 0 },
      { cols: 15, rows: 12 }
    );
  });
  await page.waitForFunction(
    () =>
      window.gameManager.terrainEngine.biomeKey === 'grassland' &&
      window.gameManager.threeSceneManager.scene.getObjectByName('TerrainMesh')?.geometry
        ?.attributes.position.count > 0
  );
  const generated = await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.sceneAutosave.flush();
    return { cols: gm.cols, rows: gm.rows, terrain: gm.terrainEngine.save() };
  });
  expect([generated.cols, generated.rows]).toEqual([15, 12]);
  expect(generated.terrain.biomeKey).toBe('grassland');
  expect(generated.terrain.generationRecipe.values.assetPack).toBe('hearthfold');

  await page.reload();
  const reopened = page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName });
  await reopened.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForFunction(
    () =>
      window.gameManager?.campaign?.name === 'Playwright replacement' &&
      window.gameManager?.terrainEngine?.biomeKey === 'grassland' &&
      window.gameManager?.sceneAutosave?.ready,
    null,
    { timeout: modelOpeningTimeout }
  );
  const restored = await page.evaluate(() => ({
    cols: window.gameManager.cols,
    rows: window.gameManager.rows,
    terrain: window.gameManager.terrainEngine.save(),
  }));
  expect([restored.cols, restored.rows]).toEqual([15, 12]);
  expect(restored.terrain).toEqual(generated.terrain);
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
        { biomeKey: 'grassland', assetPack: 'hearthfold', seed: 42, densityMultiplier: 0 },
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

test('equipped weapon selection updates the real sprite and survives campaign reopening', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright equipped weapon';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const ids = await page.evaluate(async () => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const character = await library.create('Weapon showcase');
    await library.add(character, 'item:longsword', { equip: true });
    const axe = await library.add(character, 'item:battleaxe', { equip: true });
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const { token } = await placeSavedCharacter(gm, character, 5, 5, { appearance: 'knight' });
    await gm.sceneAutosave.flush();
    const { default: CharacterSheetWindow } =
      await import('/src/ui/components/CharacterSheetWindow.js');
    window.weaponTestSheet = new CharacterSheetWindow({ gameManager: gm }).attach();
    await window.weaponTestSheet.open(token);
    return { character, token: token.id, axe };
  });
  const appearance = () =>
    page.evaluate(
      (id) =>
        window.gameManager.placedTokens
          .find((token) => token.id === id)
          ?.__threeMesh?.getObjectByName('EquippedWeapon')?.userData.weaponVisual ?? null,
      ids.token
    );
  await expect.poll(appearance).toBe('sword');
  await page.getByRole('button', { name: 'Equipment', exact: true }).click();
  await page.getByLabel('Weapon shown on sprite').selectOption(ids.axe);
  await expect.poll(appearance).toBe('axe');
  await page.evaluate(async () => {
    const gm = window.gameManager;
    await gm.characterServices.library.flush();
    await gm.sceneAutosave.flush();
  });
  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
    timeout: modelOpeningTimeout,
  });
  await expect.poll(appearance).toBe('axe');
  const animation = await page.evaluate(async (id) => {
    const gm = window.gameManager;
    const token = gm.placedTokens.find((entry) => entry.id === id);
    await gm.token3DAdapter.playTokenAction(token, 'action-sword-strike');
    return gm.token3DAdapter._tokenAnimationData.get(token).current;
  }, ids.token);
  expect(animation).toBe('actionSwordStrike');
});

test('a newly placed creature is selected after its connected campaign checkpoint', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright creature placement');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { createCampaignLocation } = await import('/src/campaigns/CampaignLocationEditing.js');
    await createCampaignLocation(gm, 'Separate location');
    gm.selectToken('knight');
    await gm.inputCoordinator.handleTokenInteraction(5, 5);
  });
  await page.waitForFunction(() => {
    const gm = window.gameManager;
    const token = gm.placedTokens.find((entry) => entry.type === 'knight');
    return (
      token &&
      gm.campaignWorld.save().creatures.some((entry) => entry.id === token.id) &&
      gm.token3DAdapter.getSelectedToken()?.id === token.id
    );
  });
  expect(errors).toEqual([]);
});

test('the location overview displays and refreshes tactical portraits', async ({ page }) => {
  setBrowserTestTimeout(120000);
  const portrait = (top, bottom) => {
    const canvas = createCanvas(120, 80);
    const context = canvas.getContext('2d');
    context.fillStyle = top;
    context.fillRect(0, 0, 120, 40);
    context.fillStyle = bottom;
    context.fillRect(0, 40, 120, 40);
    return canvas.toDataURL('image/png');
  };
  const firstImage = portrait('#ed2534', '#264cea');
  const replacement = portrait('#27ce52', '#27ce52');
  const campaignName = 'Playwright overview portraits';
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill(campaignName);
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const tokens = await page.evaluate(async (image) => {
    const gm = window.gameManager;
    const library = gm.characterServices.library;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const { changeCampaignView } = await import('/src/campaigns/SceneWorld.js');
    const { placeSavedCharacter } = await import('/src/campaigns/SavedCharacterPlacement.js');
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        {
          id: 'portrait',
          name: 'Portrait room',
          floorId: 'floor',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 35,
          depthFeet: 35,
        },
        {
          id: 'plain',
          name: 'Plain room',
          floorId: 'floor',
          xFeet: 40,
          zFeet: 0,
          widthFeet: 35,
          depthFeet: 35,
        },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'portrait', side: 'east', offsetFeet: 10 },
            { areaId: 'plain', side: 'west', offsetFeet: 10 },
          ],
        },
      ],
    };
    await replaceCampaignDungeonInterior(gm, plan, {
      seed: 42,
      biomeKey: 'dungeon',
      densityMultiplier: 0,
    });
    const maps = gm.campaignWorld.save().maps;
    const portraitMap = maps.find(({ name }) => name === 'Portrait room');
    const plainMap = maps.find(({ name }) => name === 'Plain room');
    await changeCampaignView(gm, { mapId: plainMap.id });
    const plainId = await library.create('Plain explorer');
    await library.flush();
    const plain = await placeSavedCharacter(gm, plainId, 3, 3, { appearance: 'mannequin' });
    await changeCampaignView(gm, { mapId: portraitMap.id });
    const heroId = await library.create('Portrait explorer');
    await library.edit(heroId, { portraitImage: image });
    await library.flush();
    const hero = await placeSavedCharacter(gm, heroId, 3, 3, { appearance: 'knight' });
    gm.threeSceneManager.setTopDownView(true);
    gm.token3DAdapter._syncTacticalTokens();
    await gm.sceneAutosave.flush();
    return {
      heroId,
      heroToken: hero.token.id,
      plainToken: plain.token.id,
      tacticalSource: gm.token3DAdapter._tacticalTokens.get(hero.token)?.source,
    };
  }, firstImage);
  expect(tokens.tacticalSource).toBe(firstImage);
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  const image = overview.locator(`[data-overview-portrait="${tokens.heroToken}"]`);
  const marker = overview.locator(`[data-overview-creature="${tokens.heroToken}"]`);
  await expect(image).toHaveAttribute('href', tokens.tacticalSource);
  await expect(overview.locator(`[data-overview-creature="${tokens.plainToken}"]`)).toBeVisible();
  await expect(overview.locator(`[data-overview-portrait="${tokens.plainToken}"]`)).toHaveCount(0);

  const sample = async (position) => {
    const box = await image.boundingBox();
    const screenshot = await page.screenshot({
      clip: {
        x: Math.floor(box.x + box.width / 2),
        y: Math.floor(box.y + box.height * position),
        width: 1,
        height: 1,
      },
    });
    const canvas = createCanvas(1, 1);
    const context = canvas.getContext('2d');
    context.drawImage(await loadImage(screenshot), 0, 0);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    if (red > 180 && green < 100 && blue < 100) return 'red';
    if (blue > 180 && red < 100 && green < 120) return 'blue';
    if (green > 150 && red < 100 && blue < 120) return 'green';
    return `${red},${green},${blue}`;
  };
  await expect.poll(() => sample(0.3)).toBe('red');
  await expect.poll(() => sample(0.7)).toBe('blue');

  await overview.getByRole('button', { name: 'Close location overview' }).click();
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { default: CampaignWorld } = await import('/src/campaigns/CampaignWorld.js');
    const { default: LocationOverviewView } =
      await import('/src/ui/campaigns/LocationOverviewView.js');
    const scene = gm.campaignWorld.save();
    scene.interiorLayouts = [];
    scene.maps.find(({ id }) => id === gm.campaignMapId).quarterTurns = 1;
    const world = CampaignWorld.fromScene(scene, {
      ruleset: gm.characterServices.library.ruleset,
      library: gm.characterServices.library,
    });
    const view = new LocationOverviewView({ gameManager: gm, onViewMap: async () => true });
    view.scene = scene;
    view.world = world;
    view.populateLocations(world.getLocationId(gm.campaignMapId));
    view.root.hidden = false;
    view.render();
    view.fitZoom();
    window.__rotatedOverview = view;
  });
  await expect(image).toHaveAttribute('href', firstImage);
  await expect.poll(() => sample(0.3)).toBe('red');
  await expect.poll(() => sample(0.7)).toBe('blue');
  await page.evaluate(() => {
    window.__rotatedOverview.dispose();
    delete window.__rotatedOverview;
  });
  await page.getByRole('button', { name: 'Open location overview' }).click();

  const box = await image.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20);
  await page.mouse.up();
  await expect(overview).toBeVisible();
  await overview.getByRole('button', { name: 'Fit overview' }).click();

  await page.evaluate(
    async ({ id, image }) => {
      const library = window.gameManager.characterServices.library;
      await library.edit(id, { portraitImage: image });
      await library.flush();
    },
    { id: tokens.heroId, image: replacement }
  );
  await overview.getByRole('button', { name: 'Refresh overview' }).click();
  await expect(image).toHaveAttribute('href', replacement);
  await expect.poll(() => sample(0.3)).toBe('green');

  await page.reload();
  await page
    .getByRole('dialog', { name: 'Choose your campaign' })
    .locator('article', { hasText: campaignName })
    .getByRole('button', { name: 'Open' })
    .click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready, null, {
    timeout: modelOpeningTimeout,
  });
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  await expect(image).toHaveAttribute('href', replacement);
  await expect.poll(() => sample(0.3)).toBe('green');

  await page.evaluate(async (id) => {
    const library = window.gameManager.characterServices.library;
    await library.edit(id, { portraitImage: null });
    await library.flush();
  }, tokens.heroId);
  await overview.getByRole('button', { name: 'Refresh overview' }).click();
  await expect(image).toHaveCount(0);
  await expect(marker).toBeVisible();
  await marker.click();
  await expect(overview).toBeHidden();
});

test('a four-floor overview fits the viewport and supports wheel zoom and drag panning', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright overview navigation');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  await page.evaluate(async () => {
    const gm = window.gameManager;
    const { replaceCampaignDungeonInterior } =
      await import('/src/campaigns/CampaignBiomeGeneration.js');
    const floors = Array.from({ length: 4 }, (_, index) => ({
      id: `floor-${index}`,
      elevationFeet: index * 10,
    }));
    const areas = floors.map((floor, index) => ({
      id: `room-${index}`,
      name: `Floor ${index + 1} room`,
      floorId: floor.id,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 80,
      depthFeet: 80,
    }));
    const connections = floors.slice(1).map((_, index) => ({
      id: `ladder-${index}`,
      kind: 'ladder',
      ends: [areas[index].id, areas[index + 1].id].map((areaId) => ({
        areaId,
        xFeet: 25,
        zFeet: 25,
      })),
    }));
    await replaceCampaignDungeonInterior(
      gm,
      { version: 1, floors, areas, connections },
      { seed: 42, biomeKey: 'dungeon', densityMultiplier: 0 }
    );
    await gm.sceneAutosave.flush();
  });
  await page.locator('.campaign-map-controls summary').click();
  await page.getByRole('button', { name: 'Open location overview' }).click();
  const overview = page.getByRole('dialog', { name: 'DM location overview' });
  const viewport = overview.getByRole('region', { name: 'Connected area map' });
  const svg = overview.getByRole('img', { name: 'Top-down connected areas' });
  await expect(overview.locator('[data-overview-map]')).toHaveCount(4);
  const fit = await viewport.evaluate((element) => {
    const svg = element.querySelector('svg');
    const box = element.getBoundingClientRect();
    const graphic = svg.getBoundingClientRect();
    const nodes = [...svg.querySelectorAll('[data-overview-map]')].map((node) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y };
    });
    return {
      width: box.width,
      height: box.height,
      graphicWidth: graphic.width,
      graphicHeight: graphic.height,
      columns: new Set(nodes.map(({ x }) => Math.round(x))).size,
      rows: new Set(nodes.map(({ y }) => Math.round(y))).size,
    };
  });
  expect(fit.columns).toBeGreaterThan(1);
  expect(fit.rows).toBeGreaterThan(1);
  expect(fit.graphicWidth / fit.width).toBeGreaterThan(0.55);
  expect(fit.graphicHeight / fit.height).toBeGreaterThan(0.8);

  const box = await viewport.boundingBox();
  const pointer = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.35 };
  const fittedScroll = await viewport.evaluate((element) => ({
    left: element.scrollLeft,
    top: element.scrollTop,
  }));
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.down();
  await page.mouse.move(pointer.x - 30, pointer.y - 25, { steps: 3 });
  await page.mouse.up();
  const fittedPan = await viewport.evaluate((element) => ({
    left: element.scrollLeft,
    top: element.scrollTop,
  }));
  expect(fittedPan.left).toBeGreaterThan(fittedScroll.left + 20);
  expect(fittedPan.top).toBeGreaterThan(fittedScroll.top + 15);
  await expect(overview).toBeVisible();
  await overview.getByRole('button', { name: 'Fit overview' }).click();
  const coordinates = () =>
    svg.evaluate((element, point) => {
      const rect = element.getBoundingClientRect();
      return {
        x: ((point.x - rect.left) * element.viewBox.baseVal.width) / rect.width,
        y: ((point.y - rect.top) * element.viewBox.baseVal.height) / rect.height,
      };
    }, pointer);
  const before = await coordinates();
  const width = Number(await svg.getAttribute('width'));
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => Number(await svg.getAttribute('width'))).toBeGreaterThan(width);
  const after = await coordinates();
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  const zoomedWidth = Number(await svg.getAttribute('width'));
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => Number(await svg.getAttribute('width'))).toBeLessThan(zoomedWidth);
  const zoomedOut = await coordinates();
  expect(Math.abs(zoomedOut.x - before.x)).toBeLessThan(2);
  expect(Math.abs(zoomedOut.y - before.y)).toBeLessThan(2);
  for (let index = 0; index < 4; index++) await page.mouse.wheel(0, -120);
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeGreaterThan(100);
  const scroll = () =>
    viewport.evaluate((element) => ({ left: element.scrollLeft, top: element.scrollTop }));
  const initialScroll = await scroll();
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.down();
  await page.mouse.move(pointer.x - 70, pointer.y - 60, { steps: 5 });
  await page.mouse.up();
  const panned = await scroll();
  expect(panned.left).toBeGreaterThan(initialScroll.left + 30);
  expect(panned.top).toBeGreaterThan(initialScroll.top + 30);
  await expect(overview).toBeVisible();
  await page.mouse.move(pointer.x, pointer.y);
  const beforePannedZoom = await coordinates();
  const pannedWidth = Number(await svg.getAttribute('width'));
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => Number(await svg.getAttribute('width'))).toBeLessThan(pannedWidth);
  const afterPannedZoom = await coordinates();
  expect(Math.abs(afterPannedZoom.x - beforePannedZoom.x)).toBeLessThan(2);
  expect(Math.abs(afterPannedZoom.y - beforePannedZoom.y)).toBeLessThan(2);

  const centerCoordinates = () =>
    viewport.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const graphic = element.querySelector('svg').getBoundingClientRect();
      const viewBox = element.querySelector('svg').viewBox.baseVal;
      return {
        x: ((bounds.left + bounds.width / 2 - graphic.left) / graphic.width) * viewBox.width,
        y: ((bounds.top + bounds.height / 2 - graphic.top) / graphic.height) * viewBox.height,
      };
    });
  const centerBeforeRefresh = await centerCoordinates();
  const widthBeforeRefresh = Number(await svg.getAttribute('width'));
  await overview.getByRole('button', { name: 'Refresh overview' }).click();
  await expect(overview.getByRole('status')).toHaveText('Overview updated.');
  expect(Number(await svg.getAttribute('width'))).toBeCloseTo(widthBeforeRefresh);
  await expect
    .poll(async () => {
      const center = await centerCoordinates();
      return Math.max(
        Math.abs(center.x - centerBeforeRefresh.x),
        Math.abs(center.y - centerBeforeRefresh.y)
      );
    })
    .toBeLessThan(2);

  const centerBeforeResize = await centerCoordinates();
  const oldWidth = await viewport.evaluate((element) => element.clientWidth);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect
    .poll(async () => viewport.evaluate((element) => element.clientWidth))
    .not.toBe(oldWidth);
  await expect
    .poll(async () => {
      const center = await centerCoordinates();
      return Math.max(
        Math.abs(center.x - centerBeforeResize.x),
        Math.abs(center.y - centerBeforeResize.y)
      );
    })
    .toBeLessThan(2);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(async () => viewport.evaluate((element) => element.clientWidth)).toBe(oldWidth);
  await expect
    .poll(async () => {
      const center = await centerCoordinates();
      return Math.max(
        Math.abs(center.x - centerBeforeResize.x),
        Math.abs(center.y - centerBeforeResize.y)
      );
    })
    .toBeLessThan(2);

  const roomPoint = await viewport.evaluate((element) => {
    const viewport = element.getBoundingClientRect();
    for (const room of element.querySelectorAll('[data-overview-map]')) {
      const rect = room.getBoundingClientRect();
      const left = Math.max(rect.left, viewport.left + 10);
      const right = Math.min(rect.right, viewport.right - 10);
      const top = Math.max(rect.top, viewport.top + 10);
      const bottom = Math.min(rect.bottom, viewport.bottom - 10);
      if (right - left > 20 && bottom - top > 20)
        return { x: (left + right) / 2, y: (top + bottom) / 2 };
    }
    throw new Error('No room is available for the drag test');
  });
  await page.mouse.move(roomPoint.x, roomPoint.y);
  await page.mouse.down();
  await page.mouse.move(roomPoint.x + 12, roomPoint.y + 12, { steps: 3 });
  await page.mouse.up();
  await expect(overview).toBeVisible();
  await overview.getByRole('button', { name: 'Fit overview' }).click();
  const fitMetrics = () =>
    viewport.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const graphic = element.querySelector('svg').getBoundingClientRect();
      return {
        width: graphic.width / box.width,
        height: graphic.height / box.height,
        offsetX: Math.abs(graphic.left + graphic.width / 2 - (box.left + box.width / 2)),
        offsetY: Math.abs(graphic.top + graphic.height / 2 - (box.top + box.height / 2)),
      };
    });
  const fitAgain = await fitMetrics();
  expect(fitAgain.width).toBeLessThan(1);
  expect(fitAgain.height).toBeLessThan(1);
  expect(fitAgain.offsetX).toBeLessThan(2);
  expect(fitAgain.offsetY).toBeLessThan(2);

  const currentBox = await viewport.boundingBox();
  const panStart = { x: currentBox.x + 15, y: currentBox.y + 15 };
  const panTarget = await page.evaluateHandle(
    (point) => document.elementFromPoint(point.x, point.y),
    panStart
  );
  await page.mouse.move(panStart.x, panStart.y);
  await page.mouse.down();
  await page.mouse.move(panStart.x + 20, panStart.y + 20);
  expect(await panTarget.evaluate((element) => element.hasPointerCapture(1))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(overview).toBeHidden();
  expect(await panTarget.evaluate((element) => element.hasPointerCapture(1))).toBe(false);
  await page.mouse.up();
  await page.getByRole('button', { name: 'Open location overview' }).click();

  await overview
    .getByRole('button', { name: 'Browse Floor 2 room, Level +10 ft', exact: true })
    .click();
  await expect(overview).toBeHidden();
  expect(
    await page.evaluate(
      () => window.gameManager.campaignWorld.getMap(window.gameManager.campaignMapId).name
    )
  ).toBe('Floor 2 room');

  await page.getByRole('button', { name: 'Open location overview' }).click();
  await page.evaluate(() => {
    const world = window.gameManager.campaignWorld;
    const upperFloor = world.save().maps.find(({ name }) => name === 'Floor 4 room');
    upperFloor.id = 'additional-overview-floor';
    upperFloor.name = 'Floor 5 room';
    upperFloor.originFeet.y += 10;
    world.addMap(upperFloor);
  });
  await overview.getByRole('button', { name: 'Refresh overview' }).click();
  await expect(overview.locator('[data-overview-map]')).toHaveCount(5);
  const refreshedFit = await fitMetrics();
  expect(refreshedFit.width).toBeLessThan(1);
  expect(refreshedFit.height).toBeLessThan(1);
  expect(refreshedFit.offsetX).toBeLessThan(2);
  expect(refreshedFit.offsetY).toBeLessThan(2);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect
    .poll(async () =>
      viewport.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const graphic = element.querySelector('svg').getBoundingClientRect();
        return Math.max(graphic.width / box.width, graphic.height / box.height);
      })
    )
    .toBeLessThan(1);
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

test('a wet Swamp displays more supported scenery at dense settings', async ({ page }) => {
  setBrowserTestTimeout(120000);
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright swamp density');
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
          ...normalizeBiomeGenerationChoices('swamp', {
            variant: 'swamp',
            assetPack: 'hearthfold',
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
        supported: placements.every(
          ({ gridX, gridY }) => gm.getTerrainHeight(gridX, gridY) >= -3.2
        ),
      };
    };
    return { sparse: await generate('sparse'), dense: await generate('dense') };
  });
  expect(result.dense.placements).toBeGreaterThan(result.sparse.placements);
  expect(result.dense.supported).toBe(true);
});

test('Hearthfold Grassland relief changes the rendered terrain and survives reopening', async ({
  page,
}) => {
  setBrowserTestTimeout(120000);
  const campaignName = 'Playwright Grassland relief';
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
      {
        biomeKey: 'grassland',
        assetPack: 'hearthfold',
        seed: 42,
        relief: 1,
        waterBias: 0,
        structures: false,
      },
      { cols: 12, rows: 12 }
    );
    await gm.sceneAutosave.flush();
  });
  const old = await page.evaluate(() => window.gameManager.terrainEngine.save());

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
        window.gameManager?.terrainEngine?.biomeKey === 'grassland',
      null,
      { timeout: modelOpeningTimeout }
    );
  };
  await reopen();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(old);
  const generate = async (relief) => {
    await page.evaluate(
      async ({ relief, seed }) => {
        const { replaceCampaignBiome } = await import('/src/campaigns/CampaignBiomeGeneration.js');
        await replaceCampaignBiome(
          window.gameManager,
          {
            biomeKey: 'grassland',
            assetPack: 'hearthfold',
            seed,
            relief,
            waterBias: 0,
            structures: false,
          },
          { cols: 12, rows: 12 }
        );
      },
      { relief, seed: old.biomeSeed }
    );
    await page.waitForFunction(
      (value) =>
        window.gameManager?.terrainEngine?.generationRecipe?.values?.relief === value &&
        !window.gameManager?.terrainRebuilder?._timer,
      relief
    );
    return page.evaluate(async () => {
      const gm = window.gameManager;
      await gm.sceneAutosave.flush();
      const mesh = gm.threeSceneManager.scene.getObjectByName('TerrainMesh');
      const positions = mesh?.geometry?.attributes?.position;
      if (!positions?.count) throw new Error('Grassland terrain did not render');
      const ys = new Set();
      for (let index = 0; index < positions.count; index++) ys.add(positions.getY(index));
      return {
        terrain: gm.terrainEngine.save(),
        renderedHeights: [...ys].sort((a, b) => a - b),
      };
    });
  };
  const gentle = await generate(0.7);
  const dramatic = await generate(1.4);
  expect(dramatic.terrain.biomeSeed).toBe(gentle.terrain.biomeSeed);
  expect(dramatic.terrain.heights).not.toEqual(gentle.terrain.heights);
  const span = (heights) => heights.at(-1) - heights[0];
  expect(span(dramatic.renderedHeights)).toBeGreaterThan(span(gentle.renderedHeights) + 0.05);
  await reopen();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
    dramatic.terrain
  );
});

test('temporarily hidden biomes are unavailable in generation and interior selectors', async ({
  page,
}) => {
  await page.goto(hostURL);
  const login = page.getByRole('dialog', { name: 'Sign in to TavernTable' });
  await login.getByLabel('Host access key').fill(hostKey);
  await login.getByRole('button', { name: 'Sign in as host' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose your campaign' });
  await picker.getByLabel('Campaign name', { exact: true }).fill('Playwright hidden biomes');
  await picker.getByLabel('Campaign ruleset').selectOption('2014');
  await picker.getByRole('button', { name: 'Create & open campaign' }).click();
  await page.waitForFunction(() => window.gameManager?.sceneAutosave?.ready);
  const saved = await page.evaluate(() => window.gameManager.terrainEngine.save());
  await page.getByRole('tab', { name: /Map creation/ }).click();

  for (const { family, label, hidden, available } of [
    { family: 'frozen', label: 'Frozen', hidden: ['frozenLake'], available: 'glacier' },
    { family: 'wetland', label: 'Wetland', hidden: ['mangrove'], available: 'bloodMarsh' },
    { family: 'underground', label: 'Underground', hidden: ['eldritchRift'], available: 'cavern' },
    {
      family: 'volcanic',
      label: 'Ash & Obsidian',
      hidden: ['volcanic', 'lavaFields'],
      available: 'obsidianPlain',
    },
    { family: 'exotic', label: 'Exotic', hidden: [], available: 'astralPlateau' },
  ]) {
    await page.locator(`[data-biome-family="${family}"]`).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    const review = page.getByRole('dialog', { name: label });
    for (const key of hidden)
      await expect(review.locator(`[name="variant"] option[value="${key}"]`)).toHaveCount(0);
    await expect(review.locator(`[name="variant"] option[value="${available}"]`)).toHaveCount(1);
    await review.locator('[data-cancel]').click();
  }

  await page.evaluate(async () => {
    const { openInteriorLayoutPlanner } =
      await import('/src/ui/campaigns/InteriorLayoutPlanner.js');
    window.plannerResult = openInteriorLayoutPlanner({
      gridSize: { cols: 10, rows: 10 },
      floors: [{ id: 'floor-1', elevationFeet: 0 }],
      defaultBiome: 'dungeon',
    });
  });
  const planner = page.getByRole('dialog', { name: 'Interior layout planner' });
  await planner.getByRole('button', { name: 'Edit interior biomes' }).click();
  for (const label of ['Floor biome', 'Selected room biome'])
    await expect(planner.getByLabel(label).locator('option[value="eldritchRift"]')).toHaveCount(0);
  await planner.getByRole('button', { name: 'Cancel interior biomes' }).click();
  await planner.getByRole('button', { name: 'Cancel interior plan' }).click();
  expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(saved);
});

for (const [biomeKey, size, structures, seed] of [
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
              ...normalizeBiomeGenerationChoices(biomeKey, {
                variant: biomeKey,
                assetPack: 'hearthfold',
                density,
              }),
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
      biomeKey,
      { timeout: modelOpeningTimeout }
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
        ...normalizeBiomeGenerationChoices('riverLake', {
          variant: 'riverLake',
          assetPack: 'hearthfold',
        }),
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

  const context = await createBrowserContext(browser);
  try {
    const player = await context.newPage();
    await openPlayerPage(
      player,
      `${hostURL}/player.html#invite=${encodeURIComponent(setup.invite)}`
    );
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
      window.gameManager?.threeSceneManager?.scene.getObjectByName('TerrainWater'),
    null,
    { timeout: modelOpeningTimeout }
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
      {
        biomeKey: 'riverLake',
        assetPack: 'hearthfold',
        seed: 42,
        densityMultiplier: 0,
        structures: false,
        waterBias: 0,
      },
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
            assetPack: 'hearthfold',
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
      window.gameManager?.terrainEngine?.biomeKey === 'bloodMarsh',
    null,
    { timeout: modelOpeningTimeout }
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

test('Swamp and Wetlands keep wet pockets and grounded scenery', async ({ page, browser }) => {
  // Four generated maps and three character loads take longer on software WebGL.
  setBrowserTestTimeout(process.env.CI ? 720000 : 120000);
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
            assetPack: 'hearthfold',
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
  const playerContext = await createBrowserContext(browser);
  try {
    const player = await playerContext.newPage();
    await openPlayerPage(player, `${hostURL}/player.html#invite=${encodeURIComponent(invite)}`);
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
      window.gameManager?.terrainEngine?.biomeKey === 'wetlands',
    null,
    { timeout: modelOpeningTimeout }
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

for (const [biomeKey, seed, relief, belowZero, size] of [
  ['steppe', 1, 'balanced', false, 12],
  ['tundra', 7, 'balanced', false, 12],
  ['screeSlope', 42, 'balanced', true, 25],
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
      async ({ key, fixedSeed, reliefChoice, allowBelowZero, size }) => {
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
                assetPack: 'hearthfold',
                density,
                relief: reliefChoice,
              }),
              seed: fixedSeed,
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
      { key: biomeKey, fixedSeed: seed, reliefChoice: relief, allowBelowZero: belowZero, size }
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
      biomeKey,
      { timeout: modelOpeningTimeout }
    );
    expect(await page.evaluate(() => window.gameManager.terrainEngine.save())).toEqual(
      generated.dense.terrain
    );
  });
}
