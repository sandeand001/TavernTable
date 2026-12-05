const fs = require('node:fs/promises');

const os = require('node:os');

const path = require('node:path');

const { spawn } = require('node:child_process');

const { test: baseTest, expect } = require('@playwright/test');

const fixtureSourceDirectory = require('node:path').resolve(__dirname, '../browser');

const fixtureState = {
  child: undefined,
  dataDirectory: undefined,
  hostURL: undefined,
  hostKey: undefined,
  stopping: undefined,
};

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

const root = path.resolve(fixtureSourceDirectory, '..', '..');

function setBrowserTestTimeout(timeout) {
  test.setTimeout(Math.max(timeout, test.info().timeout));
}

function stopHost() {
  if (fixtureState.stopping) return fixtureState.stopping;
  fixtureState.stopping = (async () => {
    if (
      !fixtureState.child ||
      fixtureState.child.exitCode !== null ||
      fixtureState.child.signalCode !== null
    )
      return;
    const exited = new Promise((resolve) => fixtureState.child.once('exit', resolve));
    fixtureState.child.kill('SIGTERM');
    const timeout = setTimeout(() => fixtureState.child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timeout);
  })();
  return fixtureState.stopping;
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
      const passage = gm.campaignWorld
        .getLogicalPassages(gm.campaignMapId)
        .find((passage) => passage.id === id);
      const end = passage.ends?.find((end) => end.mapId === gm.campaignMapId) ?? passage;
      const direction = { north: [0, 1], east: [-1, 0], south: [0, -1], west: [1, 0] }[end.side];
      if (!direction) throw new Error('The building doorway has no usable wall orientation');
      manager.scene.updateMatrixWorld(true);
      const world = new manager.three.Vector3().setFromMatrixPosition(opening.matrixWorld);
      const tangent = outside ? -3 : 3;
      manager.camera.position.set(
        world.x + direction[0] * 7 + direction[1] * tangent,
        world.y + 4,
        world.z + direction[1] * 7 - direction[0] * tangent
      );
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

async function clickLogicalStair(target, id, upper = false) {
  await target.waitForFunction(
    ({ key, upper }) => {
      const scene = window.gameManager?.threeSceneManager?.scene;
      return !!(
        scene?.getObjectByName(
          upper ? `LogicalStairwellHit:${key}` : `LogicalStairFootHit:${key}`
        ) ||
        (!upper && scene?.getObjectByName(`LogicalPassageHit:${key}`))
      );
    },
    { key: id, upper },
    { timeout: 60000 }
  );
  const point = await target.evaluate(
    ({ key, upper }) => {
      const gm = window.gameManager;
      const manager = gm.threeSceneManager;
      const marker =
        manager.scene.getObjectByName(
          upper ? `LogicalStairwellHit:${key}` : `LogicalStairFootHit:${key}`
        ) ||
        (!upper && manager.scene.getObjectByName(`LogicalPassageHit:${key}`));
      if (!marker) throw new Error('The visible staircase has no clickable target');
      manager.scene.updateMatrixWorld(true);
      const genericFoot = marker.name === `LogicalPassageHit:${key}`;
      const world =
        upper || genericFoot
          ? new manager.three.Box3().setFromObject(marker).getCenter(new manager.three.Vector3())
          : (() => {
              const step = gm.campaignWorld.getPlannedStairNavigationPoints(gm.campaignMapId)[1];
              const unit = gm.spatial.tileWorldSize / 5;
              return new manager.three.Vector3(step.x * unit, step.y * unit, step.z * unit);
            })();
      if (genericFoot) world.x += 0.3 * gm.spatial.tileWorldSize;
      if (upper || genericFoot) {
        if (upper) world.x += 0.3 * gm.spatial.tileWorldSize;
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
  const modelKeys = Array.isArray(modelKey) ? modelKey : [modelKey];
  await target.waitForFunction(
    ({ modelKeys, count }) => {
      const gm = window.gameManager;
      const entries = [...gm.placeableMeshPool._metadata.values()].flatMap((group) => [
        ...group.values(),
      ]);
      return (
        entries.filter(({ source }) => modelKeys.includes(source?.modelKey)).length === count &&
        gm.threeSceneManager._boundaryWallCutaway?.wallModels
          .flatMap(({ instances }) => instances || [])
          .filter(({ entry }) => modelKeys.includes(entry?.source?.modelKey)).length === count
      );
    },
    { modelKeys, count },
    { timeout: 60000 }
  );
  const windows = await target.evaluate(async (modelKeys) => {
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
        if (!modelKeys.includes(item.source?.modelKey)) continue;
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
        const passage = gm.campaignWorld.getLogicalPassages(gm.campaignMapId).find(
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
                Math.floor(p.offsetFeet / 5) === alongCell) &&
            (p.version !== 6 ||
              (() => {
                const frame = mappedWindowView(
                  gm.campaignWorld,
                  p,
                  gm.campaignMapId
                ).frameBoundsFeet;
                return (
                  !frame ||
                  Math.abs(((frame.min.y + frame.max.y) * tile) / 10 - center.y) < tile / 20
                );
              })())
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
  }, modelKeys);
  expect(windows).toHaveLength(count);
  for (const window of windows)
    expect(window, JSON.stringify(window)).toMatchObject({ visible: true, wall: true });
}

async function expectVisibleInteriorWindowsHaveWalls(target, modelKey) {
  const modelKeys = Array.isArray(modelKey) ? modelKey : [modelKey];
  await expect
    .poll(
      () =>
        target.evaluate((modelKeys) => {
          const gm = window.gameManager;
          const manager = gm.threeSceneManager;
          const three = manager.three;
          manager._boundaryWallCutaway.update(manager.camera);
          manager.scene.updateMatrixWorld(true);
          const result = [];
          for (const model of manager._boundaryWallCutaway.wallModels) {
            for (const instance of model.instances || []) {
              if (!modelKeys.includes(instance.entry?.source?.modelKey)) continue;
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
        }, modelKeys),
      { timeout: 5000 }
    )
    .toEqual([]);
}

function installFixtureHooks() {
  test.beforeAll(async () => {
    fixtureState.dataDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'taverntable-browser-smoke-')
    );
    fixtureState.child = spawn(
      process.execPath,
      [
        path.join(root, 'tools', 'local-host.js'),
        '--port',
        '0',
        '--data-dir',
        fixtureState.dataDirectory,
      ],
      {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      }
    );
    let errors = '';
    fixtureState.child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4000)));
    fixtureState.hostURL = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error(`Local host timed out: ${errors}`)), 15000);
      fixtureState.child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      fixtureState.child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Local host exited ${code}: ${errors}`));
      });
      fixtureState.child.stdout.on('data', (chunk) => {
        output += chunk;
        const line = output
          .split('\n')
          .find((entry) => entry.startsWith('TavernTable host ready '));
        if (!line) return;
        clearTimeout(timer);
        resolve(JSON.parse(line.slice('TavernTable host ready '.length)).url);
      });
    });
    fixtureState.hostKey = (
      await fs.readFile(path.join(fixtureState.dataDirectory, 'host-access-key'), 'utf8')
    ).trim();
  });
  test.afterAll(async () => {
    await stopHost();
    if (fixtureState.dataDirectory)
      await fs.rm(fixtureState.dataDirectory, { recursive: true, force: true });
  });
}

module.exports = {
  clickLogicalBuildingDoor,
  clickLogicalStair,
  createBrowserContext,
  expectMountedInteriorWindows,
  expectVisibleInteriorWindowsHaveWalls,
  fixtureState,
  installFixtureHooks,
  launchHearthfoldHost,
  modelOpeningTimeout,
  openPlayerPage,
  root,
  setBrowserTestTimeout,
  stopFixtureHost,
  test,
  waitForHostSceneRevision,
  waitForPlayerApplication,
  waitForPlayerCheckpoint,
};
