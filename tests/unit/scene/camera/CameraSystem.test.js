import * as three from 'three';
import { ThreeSceneManager } from '../../../../src/scene/ThreeSceneManager.js';
import { PickingService } from '../../../../src/scene/picking/PickingService.js';
import { StateCoordinator } from '../../../../src/coordinators/StateCoordinator.js';

class CameraHarness extends ThreeSceneManager {
  constructor({ cols = 25, rows = 25, tileSize = 1, width = 1000, height = 700 } = {}) {
    super({ cols, rows });
    this.three = three;
    this.viewport = { width, height };
    const container = document.createElement('div');
    Object.defineProperties(container, {
      clientWidth: { get: () => this.viewport.width },
      clientHeight: { get: () => this.viewport.height },
    });
    this.canvas = document.createElement('canvas');
    container.appendChild(this.canvas);
    this.canvas.width = width * 2;
    this.canvas.height = height * 2;
    this.canvas.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: this.viewport.width,
      height: this.viewport.height,
    });
    this.renderer = { domElement: this.canvas };
    this.camera = new three.OrthographicCamera(-20, 20, 20, -20, -100, 500);
    this.scene = new three.Scene();
    Object.assign(this.gameManager, {
      tileWidth: 64,
      tileHeight: 32,
      getViewMode: () => 'isometric',
      is3DModeActive: () => true,
      getTerrainHeight: () => 0,
      spatial: {
        tileWorldSize: tileSize,
        elevationUnit: 0.3,
        worldToGrid: (x, z) => ({
          gridX: Math.floor(x / tileSize),
          gridY: Math.floor(z / tileSize),
        }),
      },
      cameraRig: { attach: jest.fn() },
      threeSceneManager: this,
    });
    this._isoMode = true;
    this._isoYaw = 4.686209041604776;
    this._isoPitch = 0.17352511420554814;
    this._isoManualLock = true;
    this._isoPresetPitchDeg = 35.264389682754654;
    this._zoomEase = 0;
    this._updateSunCoverage = jest.fn();
  }
}

test('campaign camera state preserves focus, zoom, top-down mode and its return orbit', () => {
  const first = new CameraHarness();
  first.setCameraTarget(8, 11, 3);
  first.setIsoAngles({ yaw: 2.4, pitch: 0.6 });
  first.setZoom(1.7);
  first.setTopDownView(true);
  const saved = first.snapshotView();
  const second = new CameraHarness();
  second.restoreView(saved);
  expect(second.snapshotView()).toEqual(saved);
  expect(second.camera.isOrthographicCamera).toBe(true);
  second.setTopDownView(false);
  expect(second.snapshotView()).toMatchObject({
    yaw: 2.4,
    pitch: 0.6,
    topDown: false,
    zoom: 1.7,
    target: { x: 8, y: 3, z: 11 },
  });
});

test.each([
  ['arcade roof', { min: { x: 90, y: 13, z: 66 }, max: { x: 110, y: 15, z: 102 } }],
  ['opposite tower', { min: { x: 90, y: 0, z: 45 }, max: { x: 110, y: 38, z: 70 } }],
  ['left battlement', { min: { x: 96, y: 21, z: 42 }, max: { x: 99, y: 35, z: 62 } }],
  ['right battlement', { min: { x: 101, y: 21, z: 42 }, max: { x: 104, y: 35, z: 62 } }],
])('an exit clears the %s without carrying the close-up into another room', (_, obstruction) => {
  const manager = new CameraHarness({ cols: 47, rows: 47 });
  manager.gameManager.campaignMapId = 'outside';
  manager.gameManager.campaignWorld = {
    toCampaignPosition: (id, p) => ({ x: p.x * 5, y: p.y * 5, z: p.z * 5 }),
    getObstacles: () => [obstruction],
  };
  const view = {
    ...manager.snapshotView(),
    target: { x: 20, y: 0, z: 20 },
    pitch: 0.5044,
    yaw: -Math.PI / 2,
    zoom: 1.6,
  };
  manager.restoreView(view);
  const ordinary = manager.camera.position.clone();
  manager.restoreView({ ...view, frameExit: true });
  const position = manager.camera.position;
  expect(position.x).toBeCloseTo(view.target.x);
  expect(position.z).toBeLessThan(view.target.z);
  expect(position.z).toBeGreaterThan(ordinary.z);
  expect(position.y * 5 < obstruction.min.y || position.z * 5 > obstruction.max.z).toBe(true);
  for (const height of [0, 1.15, 2]) {
    const point = new three.Vector3(20, height, 20).project(manager.camera);
    expect(Math.abs(point.y)).toBeLessThan(1);
  }
  expect(manager.snapshotView().zoom).toBe(view.zoom);
  manager.setTopDownView(true);
  expect(manager.snapshotView()).toMatchObject({
    zoom: view.zoom,
    orbit: { yaw: view.yaw, pitch: view.pitch },
  });
  manager.restoreView(view);
  expect(manager.camera.position).toEqual(ordinary);
});

test('a close curtain wall still leaves a clear view of the sprite and the Crown door', () => {
  const manager = new CameraHarness({ cols: 45, rows: 49, width: 900, height: 900 });
  const wall = new three.Box3(new three.Vector3(0, 0, 21.9), new three.Vector3(45, 3.75, 23.7));
  manager.gameManager.campaignMapId = 'outside';
  manager.gameManager.campaignWorld = {
    toCampaignPosition: (_, point) => point,
    getObstacles: () => [wall],
  };
  const view = {
    ...manager.snapshotView(),
    target: { x: 20, y: 0, z: 20 },
    yaw: Math.PI / 2,
    frameExit: true,
  };
  manager.restoreView(view);
  const eye = manager.camera.position;
  expect(eye.x).toBeCloseTo(view.target.x);
  expect(eye.z).toBeGreaterThan(view.target.z);
  for (const [x, y, z] of [
    [0, 0.05, 0],
    [0, 1, 0],
    [-0.5, 1.5, -0.4],
    [0.5, 1.5, -0.4],
    [0, 1.9, -0.4],
  ]) {
    const point = new three.Vector3(20 + x, y, 20 + z);
    const segment = new three.Line3(eye, point);
    const ray = new three.Ray(eye, segment.delta(new three.Vector3()).normalize());
    const hit = ray.intersectBox(wall, new three.Vector3());
    if (hit) expect(hit.distanceTo(eye)).toBeGreaterThan(segment.distance());
    const projected = point.project(manager.camera);
    expect(Math.max(Math.abs(projected.x), Math.abs(projected.y))).toBeLessThan(1);
  }
  expect(manager.snapshotView().pitch).toBe(view.pitch);
});

test('an unobstructed exterior arrival retains the original orbit and framing', () => {
  const manager = new CameraHarness();
  manager.gameManager.campaignMapId = 'outside';
  manager.gameManager.campaignWorld = {
    toCampaignPosition: (_, point) => point,
    getObstacles: () => [],
  };
  const view = { ...manager.snapshotView(), pitch: 0.52, zoom: 2.3 };
  manager.restoreView(view);
  const original = manager.camera.position.clone();
  manager.restoreView({ ...view, frameExit: true });
  expect(manager.snapshotView()).toEqual(view);
  expect(manager.camera.position).toEqual(original);
});

test('camera-only interactions never dirty scene state during a zoom sequence', () => {
  const camera = new CameraHarness();
  const changed = jest.fn();
  camera.gameManager.sceneAutosave = { changed };
  camera.reframe();
  changed.mockClear();
  camera.reframe();
  camera.reframe();
  expect(changed).not.toHaveBeenCalled();
  camera._zoomEase = 0.1;
  camera.setZoom(1.7);
  expect(changed).not.toHaveBeenCalled();
  for (let frame = 0; frame < 60; frame++) camera._updateZoom(16);
  expect(changed).not.toHaveBeenCalled();
  camera.setCameraTarget(8, 11, 3);
  expect(changed).not.toHaveBeenCalled();
  camera.setCameraTarget(8, 11, 3);
  expect(changed).not.toHaveBeenCalled();
});

test.each([
  { role: 'DM', player: false, previousMaximum: 3, topDown: false },
  { role: 'DM', player: false, previousMaximum: 3, topDown: true },
  { role: 'player', player: true, previousMaximum: 6, topDown: false },
  { role: 'player', player: true, previousMaximum: 6, topDown: true },
])(
  '$role can magnify beyond the previous limit without clipping the focus; topdown=$topDown',
  ({ player, previousMaximum, topDown }) => {
    const camera = new CameraHarness({ cols: 4, rows: 4 });
    if (player) camera.gameManager.playerInput = {};
    camera._isoPitch = 0.65;
    camera.setTopDownView(topDown);
    camera.reframe();
    const target = camera.getCameraTarget();
    const center = new three.Vector3(target.x, target.y, target.z);
    const point = center
      .clone()
      .add(new three.Vector3(Math.sin(camera._isoYaw) * 0.1, 0, -Math.cos(camera._isoYaw) * 0.1));
    const projectedSize = () => {
      const a = project(camera, center);
      const b = project(camera, point);
      return Math.hypot(b.x - a.x, b.y - a.y);
    };
    camera.setZoom(previousMaximum);
    camera._updateZoom(16);
    const previousSize = projectedSize();

    camera.setZoom(30);
    camera._updateZoom(16);

    expect(camera.getZoom()).toBe(30);
    expect(projectedSize() / previousSize).toBeCloseTo(30 / previousMaximum, 6);
    const { ndc } = project(camera, center);
    expect(Math.abs(ndc.x)).toBeLessThan(1);
    expect(Math.abs(ndc.y)).toBeLessThan(1);
    expect(Math.abs(ndc.z)).toBeLessThan(1);
    camera.setZoom(100);
    camera._updateZoom(16);
    expect(camera.getZoom()).toBe(30);
    camera.setTopDownView(!topDown);
    expect(camera.getZoom()).toBe(30);
    camera.setZoom(0);
    camera._updateZoom(16);
    expect(camera.getZoom()).toBe(0.35);
  }
);

test('player camera follows the active assigned creature, ignores panning and permits close zoom', () => {
  const camera = new CameraHarness({ cols: 60, rows: 60 });
  const token = {
    id: 'hero',
    owned: true,
    mapId: 'map-main',
    world: { x: 17, y: 2, z: 23 },
  };
  camera.gameManager.playerInput = {};
  camera.gameManager.placedTokens = [token];
  camera.gameManager.campaignMapId = 'map-main';
  camera.gameManager.campaignView = { focusTokenId: token.id };
  camera.syncPlayerCameraFollow();
  expect(camera.getCameraTarget()).toEqual({ x: 17, y: 2, z: 23 });

  token.world = { x: 19, y: 2.5, z: 26 };
  camera.syncPlayerCameraFollow();
  expect(camera.getCameraTarget()).toEqual({ x: 19, y: 2.5, z: 26 });

  camera.panBy(120, -80);
  expect(camera.getCameraTarget()).toEqual({ x: 19, y: 2.5, z: 26 });
  camera.setZoom(30);
  camera._updateZoom(16);
  expect(camera.getZoom()).toBe(30);
  camera._screenToGround = jest
    .fn()
    .mockReturnValueOnce({ x: 10, y: 0, z: 10 })
    .mockReturnValueOnce({ x: 12, y: 0, z: 12 });
  camera.zoomAtScreenPoint(1.1, 50, 50);
  expect(camera.getZoom()).toBe(30);
  expect(camera.getCameraTarget()).toEqual({ x: 19, y: 2.5, z: 26 });
  camera.setCameraTarget(0, 0, 0);
  camera.resetCameraTarget();
  expect(camera.getCameraTarget()).toEqual({ x: 19, y: 2.5, z: 26 });
});

test.each([
  { distance: 36, topDown: false },
  { distance: 700, topDown: false },
  { distance: 700, topDown: true },
])(
  'a player can frame an authorized room at $distance with top-down $topDown',
  ({ distance, topDown }) => {
    const camera = new CameraHarness({ cols: 4, rows: 4 });
    const token = {
      id: 'hero',
      owned: true,
      mapId: 'map-main',
      world: { x: 3.5, y: 0, z: 1.5 },
    };
    camera.gameManager.playerInput = {};
    camera.gameManager.placedTokens = [token];
    camera.gameManager.campaignMapId = 'map-main';
    camera.gameManager.campaignView = { focusTokenId: token.id };
    camera.syncPlayerCameraFollow();
    if (topDown) camera.setTopDownView(true);
    if (!topDown) camera.camera.far = 3500;
    camera.setPlayerSightBounds({
      min: { x: distance - 1, y: 0, z: 1 },
      max: { x: distance, y: 1, z: 2 },
    });
    expect(camera.getMinimumZoom()).toBeLessThan(0.35);
    camera.setZoom(camera.getMinimumZoom());
    camera._updateZoom(16);
    const point = new three.Vector3(distance - 0.5, 0.5, 1.5).project(camera.camera);
    expect(Math.abs(point.x)).toBeLessThan(1);
    expect(Math.abs(point.y)).toBeLessThan(1);
    expect(Math.abs(point.z)).toBeLessThan(1);
    camera.setZoom(1);
    camera._updateZoom(16);
    camera.zoomAtScreenPoint(0.0001, 50, 50);
    expect(camera.getZoom()).toBeCloseTo(camera.getMinimumZoom(), 6);
    camera.panBy(120, -80);
    expect(camera.getCameraTarget()).toEqual(token.world);
    camera.setPlayerSightBounds(null);
    expect(camera._targetZoom).toBe(0.35);
    if (!topDown) expect(camera.camera.far).toBe(3500);
    camera._updateZoom(16);
  }
);

test('closing a distant player view restores perspective depth even from top-down mode', () => {
  const camera = new CameraHarness({ cols: 4, rows: 4 });
  const token = { id: 'hero', owned: true, mapId: 'map-main', world: { x: 2, y: 0, z: 2 } };
  camera.gameManager.playerInput = {};
  camera.gameManager.placedTokens = [token];
  camera.gameManager.campaignMapId = 'map-main';
  camera.gameManager.campaignView = { focusTokenId: token.id };
  camera.syncPlayerCameraFollow();
  camera.reframe();
  expect(camera.camera.isPerspectiveCamera).toBe(true);
  camera.camera.far = 3500;
  camera.setPlayerSightBounds({
    min: { x: 700, y: 0, z: 0 },
    max: { x: 701, y: 1, z: 1 },
  });
  camera.setZoom(camera.getMinimumZoom());
  camera._updateZoom(16);
  expect(camera.camera.far).toBeGreaterThan(3500);
  expect(camera._playerSightBaseFar).toBe(3500);
  camera.setTopDownView(true);
  camera.setPlayerSightBounds(null);
  expect(camera._perspectiveCamera.far).toBe(3500);
  camera.setTopDownView(false);
  expect(camera.camera.far).toBe(3500);
});

function project(manager, point) {
  manager.camera.updateMatrixWorld(true);
  const ndc = point.clone().project(manager.camera);
  return {
    x: ((ndc.x + 1) * manager.viewport.width) / 2,
    y: ((1 - ndc.y) * manager.viewport.height) / 2,
    ndc,
  };
}

function oppositeEdges(manager) {
  const { cols, rows, spatial } = manager.gameManager;
  const width = cols * spatial.tileWorldSize;
  const depth = rows * spatial.tileWorldSize;
  const acrossX = Math.abs(Math.cos(manager._isoYaw)) < 0.5;
  const pairs = acrossX
    ? [
        [new three.Vector3(0, 0, 0), new three.Vector3(width, 0, 0)],
        [new three.Vector3(0, 0, depth), new three.Vector3(width, 0, depth)],
      ]
    : [
        [new three.Vector3(0, 0, 0), new three.Vector3(0, 0, depth)],
        [new three.Vector3(width, 0, 0), new three.Vector3(width, 0, depth)],
      ];
  return pairs
    .map(([a, b]) => {
      const p = project(manager, a);
      const q = project(manager, b);
      const middle = a.clone().add(b).multiplyScalar(0.5);
      return {
        width: Math.hypot(p.x - q.x, p.y - q.y),
        distance: -middle.applyMatrix4(manager.camera.matrixWorldInverse).z,
      };
    })
    .sort((a, b) => a.distance - b.distance);
}

function groundPoint(manager, x, y, height = 0) {
  manager.camera.updateMatrixWorld(true);
  const raycaster = new three.Raycaster();
  raycaster.setFromCamera(
    new three.Vector2((x / manager.viewport.width) * 2 - 1, 1 - (y / manager.viewport.height) * 2),
    manager.camera
  );
  return raycaster.ray.intersectPlane(
    new three.Plane(new three.Vector3(0, 1, 0), -height),
    new three.Vector3()
  );
}

describe('Natural 3D perspective and tactical top-down', () => {
  afterEach(() => localStorage.removeItem('taverntable.viewMode'));

  test.each([0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2, 4.686209041604776])(
    'the near edge is wider at side-on yaw %s',
    (yaw) => {
      const manager = new CameraHarness();
      manager._isoYaw = yaw;
      manager.reframe();
      const [near, far] = oppositeEdges(manager);

      expect(manager.camera.isPerspectiveCamera).toBe(true);
      expect(manager.camera.near).toBeGreaterThan(0);
      expect(near.width / far.width).toBeGreaterThan(1.1);
    }
  );

  test.each([
    [25, 25, 1, 1400, 800],
    [25, 25, 1, 600, 900],
    [50, 12, 2, 900, 700],
  ])(
    'frames a %sx%s board at tile size %s in a %sx%s viewport',
    (cols, rows, tileSize, width, height) => {
      const manager = new CameraHarness({ cols, rows, tileSize, width, height });
      manager.reframe();

      expect(manager.camera.aspect).toBeCloseTo(width / height);
      for (const x of [0, cols * tileSize]) {
        for (const z of [0, rows * tileSize]) {
          const { ndc } = project(manager, new three.Vector3(x, 0, z));
          expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(ndc.y)).toBeLessThanOrEqual(1);
          expect(ndc.z).toBeGreaterThan(-1);
          expect(ndc.z).toBeLessThan(1);
        }
      }
    }
  );

  test('top-down is orthographic and returning restores the orbit pose and focus', () => {
    const manager = new CameraHarness();
    manager.reframe();
    manager.setCameraTarget(8, 11);
    manager.setZoom(1.2);
    manager._updateZoom(16);
    const orbit = { yaw: manager._isoYaw, pitch: manager._isoPitch };

    manager.setTopDownView(true);
    expect(manager.camera.isOrthographicCamera).toBe(true);
    const [near, far] = oppositeEdges(manager);
    expect(near.width / far.width).toBeCloseTo(1, 8);

    manager.setTopDownView(false);
    expect(manager.camera.isPerspectiveCamera).toBe(true);
    expect(manager._isoYaw).toBe(orbit.yaw);
    expect(manager._isoPitch).toBe(orbit.pitch);
    expect(manager._panCx).toBe(8);
    expect(manager._panCz).toBe(11);
    expect(manager.getZoom()).toBe(1.2);
    expect(manager.gameManager.cameraRig.attach.mock.lastCall[0]).toBe(manager.camera);
  });

  test.each([false, true])(
    'close zoom keeps the cursor ground point fixed using CSS pixels; topdown=%s',
    (topDown) => {
      const manager = new CameraHarness();
      manager._isoPitch = 0.65;
      manager.setTopDownView(topDown);
      manager.reframe();
      const before = groundPoint(manager, 650, 420);

      manager.zoomAtScreenPoint(30, 650, 420);

      expect(manager.getZoom()).toBe(30);
      expect(groundPoint(manager, 650, 420).distanceTo(before)).toBeLessThan(1e-6);
      manager.zoomAtScreenPoint(2, 650, 420);
      expect(manager.getZoom()).toBe(30);
      expect(groundPoint(manager, 650, 420).distanceTo(before)).toBeLessThan(1e-6);
      manager.zoomAtScreenPoint(1 / 30, 650, 420);
      expect(manager.getZoom()).toBe(1);
      expect(groundPoint(manager, 650, 420).distanceTo(before)).toBeLessThan(1e-6);
    }
  );

  test('perspective panning grabs the ground without changing the orbit angle', () => {
    const manager = new CameraHarness();
    manager._isoPitch = 0.65;
    manager.reframe();
    const point = new three.Vector3(12.5, 0, 12.5);
    const before = project(manager, point);
    const yaw = manager._isoYaw;

    manager.panBy(35, -20);

    const after = project(manager, point);
    expect(after.x - before.x).toBeCloseTo(35);
    expect(after.y - before.y).toBeCloseTo(-20);
    expect(manager._isoYaw).toBe(yaw);
  });

  test('orbiting after panning preserves the chosen focus', () => {
    const manager = new CameraHarness();
    manager.reframe();
    manager.setCameraTarget(7, 9);

    manager.setIsoAngles({ yaw: 0.7, pitch: 0.5 });

    const focus = project(manager, new three.Vector3(7, 0, 9));
    expect(focus.x).toBeCloseTo(manager.viewport.width / 2);
    expect(focus.y).toBeCloseTo(manager.viewport.height / 2);
  });

  test.each([
    [true, false],
    [false, false],
    [true, true],
  ])(
    'elevated focus stays centered without zoom or orbit changes: iso=%s, topdown=%s',
    (isoMode, topDown) => {
      const manager = new CameraHarness();
      manager._isoMode = isoMode;
      manager._isoPitch = 0.65;
      manager._zoom = 1.35;
      manager._targetZoom = 1.8;
      manager.reframe();
      if (topDown) manager.setTopDownView(true);
      const previous = manager.getCameraTarget();
      const relative = manager.camera.position
        .clone()
        .sub(new three.Vector3(previous.x, previous.y || 0, previous.z));
      const direction = manager.camera.getWorldDirection(new three.Vector3());
      const angles = { yaw: manager._isoYaw, pitch: manager._isoPitch };

      manager.setCameraTarget(7, 9, 6);

      const point = project(manager, new three.Vector3(7, 6, 9));
      expect(point.x).toBeCloseTo(manager.viewport.width / 2);
      expect(point.y).toBeCloseTo(manager.viewport.height / 2);
      expect(
        manager.camera.position
          .clone()
          .sub(new three.Vector3(7, 6, 9))
          .distanceTo(relative)
      ).toBeLessThan(1e-6);
      expect(
        manager.camera.getWorldDirection(new three.Vector3()).distanceTo(direction)
      ).toBeLessThan(1e-6);
      expect(manager._isoYaw).toBe(angles.yaw);
      expect(manager._isoPitch).toBe(angles.pitch);
      expect(manager._zoom).toBe(1.35);
      expect(manager._targetZoom).toBe(1.8);
    }
  );

  test.each([false, true])(
    'grabbing away from screen center keeps the held grid point beneath the pointer; topdown=%s',
    (topDown) => {
      const manager = new CameraHarness();
      manager._isoPitch = 0.65;
      manager.setCameraTarget(7, 9, 4);
      manager.setTopDownView(topDown);
      const point = groundPoint(manager, 170, 240, 4);
      manager.panBy(95, -55, { x: 170, y: 240 });
      const moved = project(manager, point);
      expect(moved.x).toBeCloseTo(265, 5);
      expect(moved.y).toBeCloseTo(185, 5);
      expect(manager.getCameraTarget().y).toBe(4);
    }
  );

  test('pan, cursor zoom, orbit and view switches retain focus elevation until reset', () => {
    const manager = new CameraHarness();
    manager._isoPitch = 0.65;
    manager.reframe();
    manager.setCameraTarget(7, 9, 6);
    const cursor = groundPoint(manager, 650, 420, 6);
    manager.zoomAtScreenPoint(1.2, 650, 420);
    expect(groundPoint(manager, 650, 420, 6).distanceTo(cursor)).toBeLessThan(1e-6);
    manager.panBy(30, -20);
    expect(manager.getCameraTarget().y).toBe(6);
    manager.setIsoAngles({ yaw: 0.7, pitch: 0.5 });
    manager.setTopDownView(true);
    manager.setTopDownView(false);
    expect(manager.getCameraTarget().y).toBe(6);
    const target = manager.getCameraTarget();
    const pixel = project(manager, new three.Vector3(target.x, target.y, target.z));
    expect(pixel.x).toBeCloseTo(manager.viewport.width / 2);
    expect(pixel.y).toBeCloseTo(manager.viewport.height / 2);
    manager.resetCameraTarget();
    expect(manager.getCameraTarget().y).toBe(0);
  });

  test('picking follows the active lens when switching views', () => {
    const manager = new CameraHarness();
    manager._isoPitch = 0.65;
    manager.reframe();
    const picker = new PickingService({ gameManager: manager.gameManager });
    const point = new three.Vector3(7.5, 0, 10.5);
    for (const topDown of [false, true, false]) {
      manager.setTopDownView(topDown);
      const pixel = project(manager, point);
      const hit = picker._executeGroundPick(three, pixel.x, pixel.y, manager.canvas);
      expect(hit.grid).toEqual({ gx: 7, gy: 10 });
      expect(
        new three.Vector3(hit.world.x, hit.world.y, hit.world.z).distanceTo(point)
      ).toBeLessThan(1e-6);
    }
  });

  test('view-mode changes update the lens without relying on settings-panel listeners', () => {
    const manager = new CameraHarness();
    const coordinator = new StateCoordinator(manager.gameManager);
    manager.gameManager.getViewMode = () => coordinator.getViewMode();
    manager.reframe();

    coordinator.setViewMode('topdown');
    expect(manager.camera.isOrthographicCamera).toBe(true);
    coordinator.setViewMode('isometric');
    expect(manager.camera.isPerspectiveCamera).toBe(true);
  });

  test('startup restores the stored top-down lens before settings controls exist', () => {
    const key = 'taverntable.viewMode';
    const previous = localStorage.getItem(key);
    try {
      localStorage.setItem(key, 'topdown');
      const manager = new CameraHarness();
      const coordinator = new StateCoordinator(manager.gameManager);
      manager.gameManager.getViewMode = () => coordinator.getViewMode();

      coordinator.initializeViewMode();

      expect(coordinator.getViewMode()).toBe('topdown');
      expect(manager.camera.isOrthographicCamera).toBe(true);
      expect(manager._isoPitch).toBeCloseTo((89.9 * Math.PI) / 180);
      coordinator.setViewMode('isometric');
      expect(manager.camera.isPerspectiveCamera).toBe(true);
    } finally {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
  });
});
