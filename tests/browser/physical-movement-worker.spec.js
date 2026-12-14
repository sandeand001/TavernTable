const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { launchHearthfoldHost, stopFixtureHost } = require('../helpers/localHostBrowserFixtures.js');
const { sceneState } = require('../helpers/sceneState.js');
const { createCellarLadderScene } = require('../helpers/cellarLadderScene.js');
const { TerrainEngine } = require('../../src/terrain/TerrainEngine.js');
const {
  prepareHearthfoldCityResidencesLayout,
} = require('../../src/campaigns/HearthfoldCityResidencesReview.js');

let host;
let dataDirectory;
let url;
let nativeInterior;
let nativeLadder;

test.beforeAll(async () => {
  dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-outline-worker-'));
  host = launchHearthfoldHost(dataDirectory);
  url = await host.ready;
  const scene = sceneState();
  const terrain = new TerrainEngine(25, 25);
  scene.version = 2;
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  scene.terrain.heights = terrain.save().heights;
  scene.terrain.geometry = terrain.geometry.save();
  scene.creatures = [];
  const residences = prepareHearthfoldCityResidencesLayout(scene, {
    ruleset: '2014',
    library: { list: () => [] },
  });
  const layout = residences.interiorLayouts.find((entry) =>
    entry.areas.some((area) => area.areaId === 'tenement-room-1')
  );
  nativeInterior = {
    scene: residences,
    mapId: layout.areas.find((area) => area.areaId === 'tenement-room-1').mapId,
  };
  nativeLadder = createCellarLadderScene();
});

test.afterAll(async () => {
  await stopFixtureHost(host?.childProcess);
  if (dataDirectory) await fs.rm(dataDirectory, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
  const index = await page.request.get(url);
  const importMap = (await index.text()).match(/<script type="importmap">[\s\S]*?<\/script>/)?.[0];
  if (!importMap) throw new Error('The application import map is missing');
  await page.route('**/__physical_outline_test__', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Outline worker test</title>${importMap}`,
    })
  );
  await page.goto(`${url}/__physical_outline_test__`);
});

test('native browser ladder modules preserve a fractional attachment across save and continuation', async ({
  page,
}) => {
  const result = await page.evaluate(async (scene) => {
    const [{ default: CampaignWorld }, { encodeScene, decodeScene }] = await Promise.all([
      import('/src/campaigns/CampaignWorld.js'),
      import('/src/campaigns/CampaignScene.js'),
    ]);
    const context = { ruleset: '2014', library: { list: () => [] } };
    const world = CampaignWorld.fromScene(scene, context);
    const actor = world.getCreature('token-1');
    const ladder = world.getConnections().find(({ kind }) => kind === 'ladder');
    const partial = world.planConnection(ladder.id, actor.mapId, actor.pose.world, {
      allowanceFeet: 3.25,
    });
    const checkpoint = world.save();
    Object.assign(checkpoint.creatures[0], {
      facingAngle: partial.targetFacingAngle,
      pose: partial.targetPose,
    });
    const reopened = CampaignWorld.fromScene(
      decodeScene(encodeScene(checkpoint, context), context),
      context
    );
    const saved = reopened.getCreature(actor.id);
    const continued = reopened.planConnection(ladder.id, saved.mapId, saved.pose.world, {
      surfaceGrip: saved.pose.grip,
      allowanceFeet: 30,
    });
    return {
      firstCost: partial.costFeet,
      firstHeightFeet: (partial.targetWorld.y - actor.pose.world.y) * 5,
      firstMapId: partial.targetMapId,
      sourceMapId: actor.mapId,
      poseKind: saved.pose.kind,
      continuedCost: continued.costFeet,
      landingKind: continued.targetPose.kind,
      landingMapId: continued.targetMapId,
      upperMapId: ladder.ends[1].mapId,
      validGrip: reopened.isSurfaceGripValid(saved.mapId, saved.pose.world, saved.pose.grip),
    };
  }, nativeLadder);
  expect(result.firstCost).toBeCloseTo(3.25, 8);
  expect(result.firstHeightFeet).toBeCloseTo(3.25, 8);
  expect(result.firstMapId).toBe(result.sourceMapId);
  expect(result.poseKind).toBe('grip');
  expect(result.validGrip).toBe(true);
  expect(result.firstCost + result.continuedCost).toBeCloseTo(13, 6);
  expect(result.landingKind).toBe('ground');
  expect(result.landingMapId).toBe(result.upperMapId);
});

test('the native swimming worker preserves the exact mixed-speed boundary without floor support', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const [{ TerrainEngine }, { PhysicalAreaWorker }, { physicalAreaSnapshot }] = await Promise.all(
      [
        import('/src/terrain/TerrainEngine.js'),
        import('/src/scene/token-adapter/pathing/PhysicalAreaWorker.js'),
        import('/src/entities/creatures/movement/physicalAreaContext.js'),
      ]
    );
    const terrainEngine = new TerrainEngine(5, 5);
    terrainEngine.configureGeometryScale(1.5);
    terrainEngine.setMovementMedia({
      version: 1,
      regions: [
        {
          id: 'pool',
          kind: 'water',
          bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 25, y: 20, z: 25 } },
        },
      ],
    });
    const token = {
      id: 'swimmer',
      type: 'mannequin',
      mapId: 'map-main',
      swimActive: true,
      world: { x: 1, y: 1, z: 1 },
      movementSettings: { speed: 30, mode: 'walk', type: 'default' },
    };
    const gm = {
      cols: 5,
      rows: 5,
      placedTokens: [token],
      terrainEngine,
      spatial: { tileWorldSize: 1, elevationUnit: 0.3 },
    };
    let worker, timer;
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('The swimming worker did not return a complete contour')),
          15000
        );
        worker = new PhysicalAreaWorker({
          onResult: (positions, _query, complete) => {
            if (!complete) return;
            resolve({
              count: positions.length,
              maximumX: Math.max(...positions.filter((_value, index) => index % 3 === 0)),
            });
          },
          onError: reject,
        });
        worker.request('swimming', () => physicalAreaSnapshot(gm, token), {
          tokenId: token.id,
          start: { x: 5, y: 5, z: 5 },
          allowanceFeet: 12,
          mediumBudget: { allowanceFeet: 12, groundAllowanceFeet: 12, specialAllowanceFeet: 4 },
          travelMode: 'swim',
          creatureSize: 'medium',
          appearanceType: 'mannequin',
          prone: false,
          squeezing: false,
          occupied: [],
        });
      });
    } finally {
      clearTimeout(timer);
      worker?.dispose();
    }
  });
  expect(result.count).toBeGreaterThan(0);
  expect(Math.abs(result.maximumX - 13)).toBeLessThanOrEqual(0.01);
});

test('the browser outline worker starts and returns shrinking physical perimeters', async ({
  page,
}) => {
  const outlines = await page.evaluate(async () => {
    const [{ TerrainEngine }, { PhysicalAreaWorker }, { physicalAreaSnapshot }] = await Promise.all(
      [
        import('/src/terrain/TerrainEngine.js'),
        import('/src/scene/token-adapter/pathing/PhysicalAreaWorker.js'),
        import('/src/entities/creatures/movement/physicalAreaContext.js'),
        import('/src/scene/Token3DAdapter.js'),
        import('/src/scene/picking/PickingService.js'),
      ]
    );
    const gm = {
      cols: 20,
      rows: 20,
      terrainEngine: new TerrainEngine(20, 20),
      spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
    };
    const token = { id: 'worker-actor', mapId: 'map-main', world: { x: 10, y: 0, z: 10 } };
    const results = [];
    const insideOutline = (positions, x, z) => {
      let inside = false;
      for (let index = 0; index < positions.length; index += 6) {
        const ax = positions[index];
        const az = positions[index + 2];
        const bx = positions[index + 3];
        const bz = positions[index + 5];
        if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
      }
      return inside;
    };
    let adapter;
    let timer;
    try {
      await new Promise((resolve, reject) => {
        const request = () => {
          if (results.length === 6)
            gm.terrainEngine.addVolume({
              id: 'wall-below-flight',
              bounds: { min: { x: 55, y: 0, z: 45 }, max: { x: 60, y: 10, z: 55 } },
            });
          const allowanceFeet = [30, 12.5, 0, 20, 20, 5, 30, 12.5, 0][results.length];
          const occupied = results.length >= 3 && results.length < 6;
          adapter.request(
            results.length >= 6 ? 'browser-flight' : 'browser-floor',
            () => physicalAreaSnapshot(gm, token),
            {
              tokenId: token.id,
              start: {
                x: results.length === 5 ? 58 : occupied ? 50 : 80 - allowanceFeet,
                y: results.length >= 6 ? 15 : 0,
                z: 50,
              },
              allowanceFeet,
              prone: false,
              travelMode: results.length >= 6 ? 'fly' : 'ground',
              occupied: occupied
                ? [
                    {
                      xFeet: 60.3,
                      zFeet: 50.7,
                      heightFeet: 0,
                      creatureSize: results.length === 4 ? 'large' : 'medium',
                    },
                  ]
                : [],
              incomingDirection: { x: 1, z: 0 },
            }
          );
        };
        timer = setTimeout(
          () => reject(new Error('The browser outline worker did not answer')),
          10000
        );
        adapter = new PhysicalAreaWorker({
          onError: reject,
          onResult: (positions, query, complete) => {
            if (!complete) return;
            const xs = positions.filter((_value, index) => index % 3 === 0);
            const blocker = query.occupied[0];
            const halfSize = blocker?.creatureSize === 'large' ? 5 : 2.5;
            const holeX = [];
            const holeZ = [];
            if (blocker)
              for (let index = 0; index < positions.length; index += 3) {
                const x = positions[index];
                const z = positions[index + 2];
                if (
                  Math.abs(x - blocker.xFeet) <= halfSize + 0.02 &&
                  Math.abs(z - blocker.zFeet) <= halfSize + 0.02
                ) {
                  holeX.push(x);
                  holeZ.push(z);
                }
              }
            results.push({
              allowanceFeet: query.allowanceFeet,
              vertices: positions.length / 3,
              finite: positions.every(Number.isFinite),
              heights: [...new Set(positions.filter((_value, index) => index % 3 === 1))],
              radii: positions
                .filter((_value, index) => index % 3 === 0)
                .map((x, index) =>
                  Math.hypot(x - query.start.x, positions[index * 3 + 2] - query.start.z)
                ),
              minX: xs.length ? Math.min(...xs) : null,
              maxX: xs.length ? Math.max(...xs) : null,
              footprintWidth: holeX.length ? Math.max(...holeX) - Math.min(...holeX) : null,
              footprintDepth: holeZ.length ? Math.max(...holeZ) - Math.min(...holeZ) : null,
              blockedCornersReachable:
                blocker && query.allowanceFeet === 20
                  ? [-1, 1].some((dx) =>
                      [-1, 1].some((dz) =>
                        insideOutline(
                          positions,
                          blocker.xFeet + dx * (halfSize - 0.1),
                          blocker.zFeet + dz * (halfSize - 0.1)
                        )
                      )
                    )
                  : null,
            });
            if (results.length === 9) resolve();
            else request();
          },
        });
        request();
      });
    } finally {
      clearTimeout(timer);
      adapter?.dispose();
    }
    return results;
  });
  expect(outlines).toHaveLength(9);
  expect(outlines.every((outline) => outline.finite)).toBe(true);
  expect(outlines[0].vertices).toBeGreaterThan(0);
  expect(outlines[0].minX).toBeCloseTo(20, 2);
  expect(outlines[0].maxX).toBeCloseTo(80, 2);
  expect(outlines[1].minX).toBeCloseTo(55, 2);
  expect(outlines[1].maxX).toBeCloseTo(80, 2);
  expect(outlines[2].vertices).toBe(0);
  for (const [index, size] of [
    [3, 5],
    [4, 10],
  ]) {
    expect(outlines[index].footprintWidth).not.toBeNull();
    expect(outlines[index].footprintDepth).not.toBeNull();
    expect(Math.abs(outlines[index].footprintWidth - size)).toBeLessThanOrEqual(0.022);
    expect(Math.abs(outlines[index].footprintDepth - size)).toBeLessThanOrEqual(0.022);
    expect(outlines[index].blockedCornersReachable).toBe(false);
  }
  expect(outlines[5].vertices).toBeGreaterThan(0);
  expect(outlines[6].minX).toBeCloseTo(20, 2);
  expect(outlines[6].maxX).toBeCloseTo(80, 2);
  expect(outlines[6].heights).toEqual([0]);
  expect(Math.max(...outlines[6].radii)).toBeLessThanOrEqual(30 + 1e-6);
  expect(Math.min(...outlines[6].radii)).toBeGreaterThanOrEqual(30 - 0.011);
  expect(outlines[7].minX).toBeCloseTo(55, 2);
  expect(outlines[7].maxX).toBeCloseTo(80, 2);
  expect(Math.max(...outlines[7].radii)).toBeLessThanOrEqual(12.5 + 1e-6);
  expect(outlines[7].heights).toContain(10);
  expect(outlines[8].vertices).toBe(0);
});

test('the browser outline worker respects creature size for walking and flight', async ({
  page,
}) => {
  const results = await page.evaluate(async () => {
    const [{ TerrainEngine }, { PhysicalAreaWorker }, { physicalAreaSnapshot }] = await Promise.all(
      [
        import('/src/terrain/TerrainEngine.js'),
        import('/src/scene/token-adapter/pathing/PhysicalAreaWorker.js'),
        import('/src/entities/creatures/movement/physicalAreaContext.js'),
      ]
    );
    const gm = {
      cols: 10,
      rows: 5,
      terrainEngine: new TerrainEngine(10, 5),
      spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
    };
    for (const [minZ, maxZ] of [
      [0, 6.55],
      [8.45, 25],
    ])
      gm.terrainEngine.addVolume({
        id: `body-gap-${minZ}`,
        bounds: { min: { x: 20, y: 0, z: minZ }, max: { x: 21, y: 25, z: maxZ } },
      });
    const token = { id: 'sized-worker', mapId: 'map-main', world: { x: 1.5, y: 0, z: 1.5 } };
    const cases = [
      ['ground', 'tiny'],
      ['ground', 'large'],
      ['fly', 'tiny'],
      ['fly', 'large'],
    ];
    const results = [];
    let worker, timer;
    try {
      await new Promise((resolve, reject) => {
        const request = () => {
          const [travelMode, creatureSize] = cases[results.length];
          worker.request('browser-sized-bodies', () => physicalAreaSnapshot(gm, token), {
            tokenId: token.id,
            creatureSize,
            travelMode,
            start: { x: 7.5, y: travelMode === 'fly' ? 5 : 0, z: 7.5 },
            allowanceFeet: 35,
            prone: false,
            occupied: [],
            incomingDirection: { x: 1, z: 0 },
          });
        };
        timer = setTimeout(
          () => reject(new Error('The sized browser outline did not settle')),
          10000
        );
        worker = new PhysicalAreaWorker({
          onError: reject,
          onResult: (positions, query, complete) => {
            if (!complete) return;
            const degrees = new Map();
            for (let index = 0; index < positions.length; index += 3) {
              const key = positions
                .slice(index, index + 3)
                .map((value) => value.toFixed(6))
                .join(':');
              degrees.set(key, (degrees.get(key) ?? 0) + 1);
            }
            let allowed = false;
            for (let index = 0; index < positions.length; index += 6) {
              const ax = positions[index],
                az = positions[index + 2];
              const bx = positions[index + 3],
                bz = positions[index + 5];
              if (az > 7.5 !== bz > 7.5 && 32.5 < ((bx - ax) * (7.5 - az)) / (bz - az) + ax)
                allowed = !allowed;
            }
            results.push({
              size: query.creatureSize,
              mode: query.travelMode,
              allowed,
              vertices: positions.length / 3,
              finite: positions.every(Number.isFinite),
              closed: [...degrees.values()].every((degree) => degree % 2 === 0),
            });
            if (results.length === cases.length) resolve();
            else request();
          },
        });
        request();
      });
    } finally {
      clearTimeout(timer);
      worker?.dispose();
    }
    return results;
  });
  expect(results.map(({ allowed }) => allowed)).toEqual([true, false, true, false]);
  expect(results.every(({ finite, closed, vertices }) => finite && closed && vertices > 0)).toBe(
    true
  );
});

test('the native Dash ring expands and follows actual unspent movement with a live worker', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const [
      three,
      { Token3DAdapter },
      { TerrainEngine },
      { CharacterLibrary },
      { linkTokenCharacter },
      { connectCharacterServices },
      { validateAreaEffect },
    ] = await Promise.all([
      import('three'),
      import('/src/scene/Token3DAdapter.js'),
      import('/src/terrain/TerrainEngine.js'),
      import('/src/entities/characters/CharacterLibrary.js'),
      import('/src/entities/creatures/TokenMovement.js'),
      import('/src/ui/characters/characterServices.js'),
      import('/src/entities/characters/combat/targetingEffects.js'),
    ]);
    const scene = new three.Scene();
    const mesh = new three.Group();
    mesh.userData.__tt3DToken = true;
    mesh.position.set(12.5, 0, 12.5);
    scene.add(mesh);
    const token = {
      id: 'dash-scout',
      type: 'mannequin',
      gridX: 12,
      gridY: 12,
      facingAngle: 0,
      world: { x: 12.5, y: 0, z: 12.5 },
      __threeMesh: mesh,
    };
    const gm = {
      cols: 25,
      rows: 25,
      placedTokens: [token],
      terrainEngine: new TerrainEngine(25, 25),
      threeSceneManager: { scene, three },
      is3DModeActive: () => true,
      getTerrainHeight: () => 0,
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 0.5,
        worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
        gridToWorld: (x, z, height) => ({ x, y: height * 0.5, z }),
      },
    };
    const adapter = new Token3DAdapter(gm);
    gm.token3DAdapter = adapter;
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    linkTokenCharacter(token, library, library.create('Dash Scout'));
    library.edit(token.characterSheetId, { speed: 30 });
    const { combat, falling, targeting } = connectCharacterServices(gm, {
      library,
      catalog: { ruleset: '2014' },
    });
    gm.playerInput = {
      movementAllowance: () => combat.movementAllowance(token),
      movementMetric: () => 'physical',
    };
    const action = { getClip: () => ({ duration: 1, tracks: [] }), isScheduled: () => false };
    adapter._tokenAnimationData.set(token, {
      actions: { idle: action, walk: action },
      profile: { walkSpeed: 2 },
    });
    adapter._setAnimation = () => {};
    const measure = async () => {
      adapter.refreshMovementRange();
      const deadline = performance.now() + 15000;
      while (
        !adapter._physicalAreaState?.hasCompleteOutline ||
        adapter._physicalAreaWorker.active ||
        adapter._physicalAreaWorker.pending
      ) {
        if (performance.now() > deadline) throw new Error('The live Dash outline did not settle');
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const overlay = scene.getObjectByName('TokenMovementRange');
      const positions = overlay.geometry.attributes.position;
      let maxX = -Infinity;
      for (let index = 0; index < positions.count; index++)
        maxX = Math.max(maxX, positions.getX(index));
      return {
        remaining: adapter._physicalAreaRemaining,
        forwardFeet: (maxX - token.world.x) * 5,
        visible: overlay.visible,
        key: adapter._physicalAreaLastQuery.key,
      };
    };
    try {
      combat.startTurn(token);
      await adapter.setSelectedToken(token);
      const ordinary = await measure();
      const terrainRevision = gm.terrainEngine.geometry.revision;
      combat.effects = [
        validateAreaEffect({
          version: 1,
          id: 'temporary-difficult-ground',
          casterTokenId: token.id,
          characterId: token.characterSheetId,
          label: 'Temporary difficult ground',
          sourceId: 'custom:terrain-fixture',
          remainingTurns: 10,
          expiry: 'start',
          createdTurn: combat.turn,
          lastTickTurn: combat.turn,
          concentrationSpellId: null,
          difficultTerrain: true,
          followCaster: false,
          exclusions: [],
          area: {
            shape: 'square',
            origin: { x: 12.5, y: 0, z: 12.5 },
            direction: { x: 1, y: 0, z: 0 },
            size: 25,
            width: 1,
            height: 1,
          },
        }),
      ];
      combat._publish();
      const rough = await measure();
      combat.effects = [];
      combat._publish();
      const cleared = await measure();
      if (gm.terrainEngine.geometry.revision !== terrainRevision)
        throw new Error('Temporary spell coverage changed the permanent map geometry');
      await combat.useAction(token, 'dash');
      const dashed = await measure();
      const move = adapter.requestMoveToSurface(token, {
        point: { x: 24.5, y: 0, z: 12.5 },
        normal: { x: 0, y: 1, z: 0 },
      });
      if (!move || !scene.getObjectByName('TokenMovementRange').visible)
        throw new Error('The Dash ring vanished when movement was reserved');
      const moving = [];
      for (const frames of [1, 30, 90]) {
        for (let frame = 0; frame < frames; frame++) {
          adapter._updateForwardMovements(1 / 60);
          adapter._updatePlannedMovements();
          if (!scene.getObjectByName('TokenMovementRange').visible)
            throw new Error('The Dash ring vanished before its allowance was spent');
        }
        moving.push(await measure());
      }
      for (let frame = 0; frame < 1000 && adapter.isMovementInProgress(token); frame++) {
        adapter._updateForwardMovements(1 / 60);
        adapter._updatePlannedMovements();
      }
      return {
        ordinary,
        rough,
        cleared,
        dashed,
        moving,
        completed: !adapter.isMovementInProgress(token),
        spent: combat.status(token).movement.spent,
        finalVisible: scene.getObjectByName('TokenMovementRange').visible,
      };
    } finally {
      adapter.disposeMovementRange();
      targeting.dispose();
      falling.dispose();
      combat.dispose();
    }
  });
  expect(result.ordinary.remaining).toBe(30);
  expect(Math.abs(result.ordinary.forwardFeet - 30)).toBeLessThanOrEqual(0.011);
  expect(Math.abs(result.rough.forwardFeet - 15)).toBeLessThanOrEqual(0.011);
  expect(result.rough.key).not.toBe(result.ordinary.key);
  expect(Math.abs(result.cleared.forwardFeet - 30)).toBeLessThanOrEqual(0.011);
  expect(result.cleared.key).toBe(result.ordinary.key);
  expect(result.dashed.remaining).toBe(60);
  expect(Math.abs(result.dashed.forwardFeet - 60)).toBeLessThanOrEqual(0.011);
  let previous = 60;
  for (const step of result.moving) {
    expect(step.visible).toBe(true);
    expect(step.remaining).toBeLessThan(previous);
    expect(step.remaining).toBeGreaterThan(30);
    expect(Math.abs(step.forwardFeet - step.remaining)).toBeLessThanOrEqual(0.011);
    previous = step.remaining;
  }
  expect(result.completed).toBe(true);
  expect(result.spent).toBeCloseTo(60, 8);
  expect(result.finalVisible).toBe(false);
});

test('a native indoor perimeter visibly shrinks while movement is still playing', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const result = await page.evaluate(async ({ scene: saved, mapId }) => {
    const [
      three,
      { TerrainEngine },
      { default: CampaignWorld },
      { Token3DAdapter },
      { CharacterLibrary },
      { linkTokenCharacter, setTokenMovementSettings },
      { connectCharacterServices },
    ] = await Promise.all([
      import('three'),
      import('/src/terrain/TerrainEngine.js'),
      import('/src/campaigns/CampaignWorld.js'),
      import('/src/scene/Token3DAdapter.js'),
      import('/src/entities/characters/CharacterLibrary.js'),
      import('/src/entities/creatures/TokenMovement.js'),
      import('/src/ui/characters/characterServices.js'),
    ]);
    const scene = new three.Scene();
    const renderer = new three.WebGLRenderer();
    renderer.setSize(640, 640);
    document.body.appendChild(renderer.domElement);
    const camera = new three.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(4, 13, 4.5);
    camera.up.set(0, 0, -1);
    camera.lookAt(4, 0, 4.5);
    const mesh = new three.Group();
    mesh.userData.__tt3DToken = true;
    mesh.position.set(4.5, 0, 0.5);
    scene.add(mesh);
    const token = {
      id: 'indoor-scout',
      type: 'mannequin',
      mapId,
      gridX: 4,
      gridY: 0,
      facingAngle: 0,
      world: { x: 4.5, y: 0, z: 0.5 },
      __threeMesh: mesh,
    };
    setTokenMovementSettings(token, { mode: 'run', speed: 30 });
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    linkTokenCharacter(token, library, library.create('Indoor Scout'));
    library.edit(token.characterSheetId, { speed: 30 });
    const world = CampaignWorld.fromScene(saved, { ruleset: '2014', library: { list: () => [] } });
    world.setWalkingMetric('physical');
    const map = world.getMap(mapId);
    const engine = new TerrainEngine(map.grid.cols, map.grid.rows);
    engine.load(map.terrain);
    engine.configureGeometryScale((map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize);
    const gm = {
      cols: map.grid.cols,
      rows: map.grid.rows,
      placedTokens: [token],
      campaignWorld: world,
      campaignMapId: mapId,
      terrainEngine: engine,
      threeSceneManager: { scene, three, camera },
      is3DModeActive: () => true,
      getTerrainHeight: (x, y) => engine.getHeightAt(x, y),
      spatial: {
        tileWorldSize: map.grid.tileWorldSize,
        elevationUnit: map.terrain.worldElevationUnit,
        worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
        gridToWorld: (x, z, height) => ({ x, y: height * map.terrain.worldElevationUnit, z }),
      },
    };
    const adapter = new Token3DAdapter(gm);
    gm.token3DAdapter = adapter;
    const { combat, falling, targeting } = connectCharacterServices(gm, {
      library,
      catalog: { ruleset: '2014' },
    });
    gm.playerInput = {
      movementAllowance: () => combat.movementAllowance(token),
      movementMetric: () => 'physical',
    };
    const mixer = new three.AnimationMixer(mesh);
    const actions = Object.fromEntries(
      ['idle', 'walk', 'run'].map((key) => [
        key,
        mixer.clipAction(new three.AnimationClip(key, 1, [])),
      ])
    );
    adapter._tokenAnimationData.set(token, {
      actions,
      mixer,
      profile: { walkSpeed: 2, runSpeed: 4 },
    });
    adapter._setAnimation = () => {};
    let running = true;
    let began = null,
      completedAt = null,
      firstUsefulMs = null;
    let previous = performance.now(),
      appliedAllowance = 30;
    const fingerprint = () => {
      const overlay = scene.getObjectByName('TokenMovementRange');
      const attribute = overlay?.geometry.attributes.position;
      if (!overlay?.visible || !attribute) return 'hidden';
      const bits = new Uint32Array(
        attribute.array.buffer,
        attribute.array.byteOffset,
        attribute.count * 3
      );
      let hash = 2166136261;
      for (const value of bits) hash = Math.imul(hash ^ value, 16777619);
      return `${attribute.count}:${hash >>> 0}`;
    };
    let initial;
    const draw = (now) => {
      if (!running) return;
      adapter._updateForwardMovements(Math.min((now - previous) / 1000, 0.05));
      adapter._updatePlannedMovements();
      previous = now;
      renderer.render(scene, camera);
      if (began !== null) {
        const moving = adapter.isMovementInProgress(token);
        if (!moving && completedAt === null) completedAt = now - began;
        if (moving && appliedAllowance <= 29 && fingerprint() !== initial)
          firstUsefulMs ??= now - began;
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
    try {
      combat.startTurn(token);
      await adapter.setSelectedToken(token);
      const deadline = performance.now() + 30000;
      while (
        !adapter._physicalAreaState?.hasCompleteOutline ||
        adapter._physicalAreaWorker.active ||
        adapter._physicalAreaWorker.pending
      ) {
        if (performance.now() > deadline)
          throw new Error('The native indoor outline did not settle');
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      initial = fingerprint();
      const worker = adapter._physicalAreaWorker;
      const onResult = worker.onResult;
      worker.onResult = (positions, query, complete) => {
        const before = fingerprint();
        onResult(positions, query, complete);
        if (before !== fingerprint()) appliedAllowance = query.allowanceFeet;
      };
      began = performance.now();
      const move = adapter.requestMoveToSurface(token, {
        point: { x: 5.03, y: 0, z: 3.31 },
        normal: { x: 0, y: 1, z: 0 },
      });
      if (!move?.goal) throw new Error('The native indoor walking route was not accepted');
      while (completedAt === null) {
        if (performance.now() - began > 10000) throw new Error('The indoor walk did not finish');
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return {
        firstUsefulMs,
        completedAt,
        cost: move.cost,
        remaining: combat.movementAllowance(token),
        world: { ...token.world },
      };
    } finally {
      running = false;
      adapter.disposeMovementRange();
      targeting.dispose();
      falling.dispose();
      combat.dispose();
      renderer.dispose();
    }
  }, nativeInterior);
  expect(result.firstUsefulMs).not.toBeNull();
  expect(result.firstUsefulMs, JSON.stringify(result)).toBeLessThan(750);
  expect(result.firstUsefulMs).toBeLessThan(result.completedAt);
  expect(result.remaining).toBeCloseTo(30 - result.cost, 8);
  expect(result.world).toEqual({ x: 5.03, y: 0, z: 3.31 });
  expect(errors).toEqual([]);
});
