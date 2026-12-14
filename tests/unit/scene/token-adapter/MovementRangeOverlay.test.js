import * as three from 'three';
import { Token3DAdapter } from '../../../../src/scene/Token3DAdapter.js';
import { ThreeSceneManager } from '../../../../src/scene/ThreeSceneManager.js';
import {
  linkTokenCharacter,
  setTokenMovementSettings,
} from '../../../../src/entities/creatures/TokenMovement.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { connectCharacterServices } from '../../../../src/ui/characters/characterServices.js';
import { MovementRangeOverlay } from '../../../../src/scene/token-adapter/MovementRangeOverlay.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { PhysicalAreaWorker } from '../../../../src/scene/token-adapter/pathing/PhysicalAreaWorker.js';

function fixture(getHeight = () => 2) {
  const scene = new three.Scene();
  const mesh = new three.Group();
  mesh.userData.__tt3DToken = true;
  scene.add(mesh);
  const token = {
    id: 'token-1',
    type: 'mannequin',
    gridX: 12,
    gridY: 12,
    world: { x: 12.5, y: getHeight(12, 12) * 0.5, z: 12.5 },
    __threeMesh: mesh,
  };
  mesh.position.set(token.world.x, token.world.y, token.world.z);
  const gm = {
    cols: 25,
    rows: 25,
    placedTokens: [token],
    is3DModeActive: () => true,
    getTerrainHeight: getHeight,
    threeSceneManager: { scene, three },
    spatial: {
      tileWorldSize: 1,
      elevationUnit: 0.5,
      gridToWorld: (x, y, height) => ({
        x: x * gm.spatial.tileWorldSize,
        y: height * gm.spatial.elevationUnit,
        z: y * gm.spatial.tileWorldSize,
      }),
      worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
    },
  };
  const adapter = new Token3DAdapter(gm);
  gm.token3DAdapter = adapter;
  return { adapter, token, gm, scene };
}

describe('Terrain-aligned reachable-tile overlay', () => {
  test('worker requests coalesce during motion and canceled selections cannot redraw an old area', () => {
    const previousWorker = global.Worker;
    const messages = [];
    let worker;
    global.Worker = class {
      constructor() {
        worker = this;
      }
      postMessage(message) {
        messages.push(message);
      }
      terminate() {}
    };
    const onResult = jest.fn();
    const onError = jest.fn();
    const range = new PhysicalAreaWorker({ onResult, onError });
    try {
      const snapshot = jest.fn(() => ({ geometry: 'fixture' }));
      range.request('map-1', snapshot, { allowanceFeet: 30 });
      range.request('map-1', snapshot, { allowanceFeet: 25 });
      range.request('map-1', snapshot, { allowanceFeet: 20 });
      expect(messages).toHaveLength(1);
      worker.onmessage({
        data: {
          id: messages[0].id,
          contextKey: 'map-1',
          positions: [1, 0, 1, 2, 0, 2],
          complete: true,
        },
      });
      expect(onResult).toHaveBeenCalledTimes(1);
      expect(messages).toHaveLength(2);
      expect(messages[1].query.allowanceFeet).toBe(20);
      expect(snapshot).toHaveBeenCalledTimes(1);
      range.cancel();
      worker.onmessage({
        data: {
          id: messages[1].id,
          contextKey: 'map-1',
          positions: [1, 0, 1, 2, 0, 2],
          complete: true,
        },
      });
      expect(onResult).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      range.dispose();
      global.Worker = previousWorker;
    }
  });

  test('physical selection waits for a complete perimeter rather than drawing a worker fragment', async () => {
    const previousWorker = global.Worker;
    const messages = [];
    let worker;
    global.Worker = class {
      constructor() {
        worker = this;
      }
      postMessage(message) {
        messages.push(message);
      }
      terminate() {}
    };
    const { adapter, token, scene, gm } = fixture(() => 0);
    gm.terrainEngine = new TerrainEngine(25, 25);
    gm.playerInput = { movementAllowance: () => 30, movementMetric: () => 'physical' };
    setTokenMovementSettings(token, { speed: 30 });
    try {
      await adapter.setSelectedToken(token);
      const overlay = scene.getObjectByName('TokenMovementRange');
      expect(overlay.visible).toBe(false);
      const message = {
        id: messages[0].id,
        contextKey: messages[0].contextKey,
        positions: [60, 0, 60, 65, 0, 60],
        complete: false,
      };
      worker.onmessage({ data: message });
      expect(overlay.visible).toBe(false);
      expect(adapter._physicalAreaState.hasCompleteOutline).toBe(false);
      worker.onmessage({
        data: {
          ...message,
          positions: [
            60, 0, 60, 65, 0, 60, 65, 0, 60, 65, 0, 65, 65, 0, 65, 60, 0, 65, 60, 0, 65, 60, 0, 60,
          ],
          complete: true,
        },
      });
      expect(overlay.visible).toBe(true);
      expect(overlay.geometry.attributes.position.count).toBe(8);
      expect(adapter._physicalAreaState.hasCompleteOutline).toBe(true);
    } finally {
      adapter.disposeMovementRange();
      global.Worker = previousWorker;
    }
  });

  test('physical selection draws an area perimeter, never a traversal line, and cancels stale builds', async () => {
    const { adapter, token, scene, gm } = fixture(() => 0);
    gm.terrainEngine = new TerrainEngine(25, 25);
    gm.playerInput = {
      movementAllowance: () => 30,
      movementMetric: () => 'physical',
    };
    setTokenMovementSettings(token, { speed: 30 });
    await adapter.setSelectedToken(token);
    for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
      adapter._updatePlannedMovements();
    const overlay = scene.getObjectByName('TokenMovementRange');
    expect(adapter._physicalRangeBuild).toBeNull();
    expect(overlay.visible).toBe(true);
    expect(overlay.geometry.attributes.position.count).toBeGreaterThan(0);
    expect(scene.getObjectByName('PhysicalMovementRoute')).toBeUndefined();
    expect(scene.getObjectByName('PhysicalMovementStop')).toBeUndefined();
    adapter._movementRoutes.set(token, { layered: true });
    adapter.refreshMovementRange();
    expect(overlay.visible).toBe(false);
    adapter._movementRoutes.clear();
    adapter.refreshMovementRange();
    expect(adapter._physicalRangeBuild).not.toBeNull();
    await adapter.setSelectedToken(null);
    adapter._updatePlannedMovements();
    expect(adapter._physicalRangeBuild).toBeNull();
    expect(overlay.visible).toBe(false);
    adapter.disposeMovementRange();
  });

  test('a moving physical creature keeps its perimeter visible until its allowance reaches zero', async () => {
    const { adapter, token, scene, gm } = fixture(() => 0);
    gm.terrainEngine = new TerrainEngine(25, 25);
    gm.playerInput = { movementAllowance: () => 30, movementMetric: () => 'physical' };
    setTokenMovementSettings(token, { speed: 30 });
    await adapter.setSelectedToken(token);
    for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
      adapter._updatePlannedMovements();
    const overlay = scene.getObjectByName('TokenMovementRange');
    expect(overlay.visible).toBe(true);
    const range = adapter._movementRange;
    const job = { physical: true, layered: true, range, settings: { speed: 30 }, spent: 5 };
    adapter._movementRoutes.set(token, job);
    adapter._movementStates.set(token, { phase: 'surface', surfaceMotion: { spentFeet: 5 } });
    token.world.x += 2;
    token.__threeMesh.position.x = token.world.x;
    adapter.refreshMovementRange();
    expect(overlay.visible).toBe(true);
    for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
      adapter._updatePlannedMovements();
    const positions = overlay.geometry.attributes.position;
    const xs = Array.from({ length: positions.count }, (_, index) => positions.getX(index));
    expect(Math.max(...xs) - token.world.x).toBeCloseTo(4, 2);
    expect(adapter._physicalAreaRemaining).toBe(20);
    job.spent = 25;
    adapter._updatePlannedMovements();
    expect(overlay.visible).toBe(false);
    adapter._movementRoutes.clear();
    adapter._movementStates.clear();
    adapter.disposeMovementRange();
  });

  test.each([20, 60])(
    'Dash keeps its physical area during an actual %s-foot walking route',
    async (distance) => {
      localStorage.clear();
      const { adapter, token, scene, gm } = fixture(() => 0);
      gm.terrainEngine = new TerrainEngine(25, 25);
      token.facingAngle = 0;
      const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
      linkTokenCharacter(token, library, library.create('Dash Scout'));
      library.edit(token.characterSheetId, { speed: 30 });
      const { combat } = connectCharacterServices(gm, {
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
      adapter._setAnimation = jest.fn();
      try {
        combat.startTurn(token);
        await combat.useAction(token, 'dash');
        expect(combat.movementAllowance(token)).toBe(60);
        await adapter.setSelectedToken(token);
        for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
          adapter._updatePlannedMovements();
        const overlay = scene.getObjectByName('TokenMovementRange');
        expect(overlay.visible).toBe(true);
        expect(
          adapter.requestMoveToSurface(token, {
            point: { x: 12.5 + distance / 5, y: 0, z: 12.5 },
            normal: { x: 0, y: 1, z: 0 },
          }).cost
        ).toBeCloseTo(distance, 8);
        expect(overlay.visible).toBe(true);
        for (let frame = 0; frame < 1000 && adapter.isMovementInProgress(token); frame++) {
          adapter._updateForwardMovements(1 / 60);
          adapter._updatePlannedMovements();
          const remaining = 60 - (token.world.x - 12.5) * 5;
          expect(adapter._physicalAreaRemaining).toBeCloseTo(Math.max(0, remaining), 5);
          if (remaining > 1e-6) expect(overlay.visible).toBe(true);
        }
        expect(adapter.isMovementInProgress(token)).toBe(false);
        for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
          adapter._updatePlannedMovements();
        expect(combat.movementAllowance(token)).toBeCloseTo(60 - distance, 8);
        expect(adapter._physicalAreaRemaining).toBeCloseTo(60 - distance, 8);
        expect(overlay.visible).toBe(distance < 60);
      } finally {
        adapter.disposeMovementRange();
        gm.characterServices.falling.dispose();
        gm.characterServices.targeting.dispose();
        combat.dispose();
      }
    }
  );

  test.each(['surface', 'connection'])(
    'a %s stair animation redraws the area from its next affordable supported stop',
    async (kind) => {
      const { adapter, token, scene, gm } = fixture(() => 0);
      gm.terrainEngine = new TerrainEngine(25, 25);
      gm.terrainEngine.addVolume({
        id: 'raised-tread',
        layerId: 'stairs',
        bounds: { min: { x: 60, y: 0, z: 65 }, max: { x: 65, y: 1, z: 70 } },
      });
      gm.playerInput = { movementAllowance: () => 30, movementMetric: () => 'physical' };
      setTokenMovementSettings(token, { speed: 30 });
      await adapter.setSelectedToken(token);
      for (let frame = 0; frame < 2000 && adapter._physicalRangeBuild; frame++)
        adapter._updatePlannedMovements();
      const overlay = scene.getObjectByName('TokenMovementRange');
      const original = Array.from(overlay.geometry.attributes.position.array);
      const target = { x: 12.5, y: 0.2, z: 13.5 };
      const cost = Math.hypot(5, 1);
      const job = {
        physical: true,
        layered: true,
        connection: kind === 'connection',
        range: adapter._movementRange,
        settings: { speed: 30 },
        segmentCost: cost,
        spent: kind === 'connection' ? cost / 2 : 0,
      };
      adapter._movementRoutes.set(token, job);
      adapter._movementStates.set(
        token,
        kind === 'surface'
          ? {
              phase: 'surface',
              surfaceMotion: {
                start: { ...token.world },
                target,
                spentFeet: cost / 2,
                walking: null,
                fall: false,
                followSurface: false,
              },
            }
          : {
              phase: 'opening-crossing',
              openingCrossing: {
                physicalJob: job,
                physicalSpent: 0,
                index: 0,
                phases: [{ points: [{ ...token.world }, target], costFeet: cost }],
              },
            }
      );
      token.world = { x: 12.5, y: 0.1, z: 13 };
      token.__threeMesh.position.set(token.world.x, token.world.y, token.world.z);
      try {
        adapter.refreshMovementRange();
        expect(adapter._physicalAreaRemaining).toBeCloseTo(30 - cost / 2, 8);
        expect(adapter._physicalAreaLastQuery.query.start).toEqual({ x: 62.5, y: 1, z: 67.5 });
        expect(adapter._physicalAreaLastQuery.query.allowanceFeet).toBeCloseTo(30 - cost, 8);
        for (let frame = 0; frame < 2000 && adapter._physicalRangeBuild; frame++)
          adapter._updatePlannedMovements();
        expect(adapter._physicalRangeBuild).toBeNull();
        expect(overlay.visible).toBe(true);
        expect(Array.from(overlay.geometry.attributes.position.array)).not.toEqual(original);
      } finally {
        adapter._movementRoutes.clear();
        adapter._movementStates.clear();
        adapter.disposeMovementRange();
      }
    }
  );

  test('physical flight keeps a shrinking ground-projected outline through repeated updates', async () => {
    const { adapter, token, scene, gm } = fixture(() => 0);
    gm.terrainEngine = new TerrainEngine(25, 25);
    gm.playerInput = { movementAllowance: () => 40, movementMetric: () => 'physical' };
    token.flightActive = true;
    token.fallTraits = { flySpeed: 40 };
    token.world.y = 3;
    token.__threeMesh.position.y = 3;
    await adapter.setSelectedToken(token);
    for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
      adapter._updatePlannedMovements();
    const overlay = scene.getObjectByName('TokenMovementRange');
    expect(overlay.visible).toBe(true);
    const range = adapter._movementRange;
    const job = {
      physical: true,
      flight: true,
      range,
      settings: { speed: 40 },
      spent: 5,
      segmentCost: 5,
    };
    adapter._movementRoutes.set(token, job);
    adapter._movementStates.set(token, {
      phase: 'flight',
      flightMotion: { elapsed: 0.5, duration: 1 },
    });
    token.world.x += 1.5;
    token.__threeMesh.position.x = token.world.x;
    adapter.refreshMovementRange();
    for (let frame = 0; frame < 1000 && adapter._physicalRangeBuild; frame++)
      adapter._updatePlannedMovements();
    expect(overlay.visible).toBe(true);
    expect(adapter._physicalAreaRemaining).toBeCloseTo(32.5, 8);
    const positions = overlay.geometry.attributes.position;
    const xs = Array.from({ length: positions.count }, (_, index) => positions.getX(index));
    const ys = Array.from({ length: positions.count }, (_, index) => positions.getY(index));
    expect(Math.max(...xs) - token.world.x).toBeCloseTo(6.5, 2);
    expect(Math.max(...ys)).toBeLessThan(0.02);
    job.spent = 40;
    adapter._updatePlannedMovements();
    expect(overlay.visible).toBe(false);
    adapter._movementRoutes.clear();
    adapter._movementStates.clear();
    adapter.disposeMovementRange();
  });

  test('normal exploration retains the outer reachable perimeter', async () => {
    const { adapter, token, scene, gm } = fixture();
    await adapter.setSelectedToken(token);
    gm.characterServices = { combat: { active: false, isActionBusy: () => false } };
    adapter.refreshMovementRange();
    expect(scene.getObjectByName('TokenMovementRange').visible).toBe(true);
    expect(adapter.getTokenMovementRange(token).tiles.size).toBeGreaterThan(1);
    adapter.disposeMovementRange();
  });

  test('the layered outer perimeter ignores obstacle holes and duplicate fractional nodes', () => {
    const layered = true;
    const scene = new three.Scene();
    const overlay = new MovementRangeOverlay(three, scene, 9, 1);
    const cells = [];
    for (let x = 0; x < 3; x++)
      for (let z = 0; z < 3; z++)
        if (x !== 1 || z !== 1)
          cells.push({ gridX: x, gridY: z, height: 0, heightFeet: 0, layerId: 'ground' });
    const range = {
      layered,
      tiles: new Map(
        cells.map((cell) => [
          layered ? `${cell.gridX},${cell.gridY}@terrain:0` : `${cell.gridX},${cell.gridY}`,
          cell,
        ])
      ),
      walls: new Map(),
    };
    range.tiles.set('0,0@terrain:0#nav-1', { ...cells[0], xFeet: 0.6, zFeet: 0.6 });
    try {
      overlay.update(range, { gridToWorld: (x, z, y) => ({ x, y, z }) });
      const positions = overlay.mesh.geometry.getAttribute('position');
      expect(positions.count).toBe(24);
      for (let i = 0; i < positions.count; i++)
        expect([0, 3].includes(positions.getX(i)) || [0, 3].includes(positions.getZ(i))).toBe(true);
    } finally {
      overlay.dispose();
    }
  });

  test('remains above a raised visual floor when the grid uses extra clearance', async () => {
    const { adapter, token, scene, gm } = fixture();
    gm.threeSceneManager._gridOverlayLineOffset = 0.045;
    await adapter.setSelectedToken(token);
    const positions = scene.getObjectByName('TokenMovementRange').geometry.attributes.position;
    expect(positions.count).toBeGreaterThan(0);
    for (let index = 0; index < positions.count; index++)
      expect(positions.getY(index)).toBeGreaterThan(token.world.y + 0.03);
    adapter.disposeMovementRange();
  });

  test('flight outline projects onto the ground while altitude still controls reachability', async () => {
    const { adapter, token, scene } = fixture((x) => (x >= 13 ? 2 : 1));
    token.fallTraits = { flySpeed: 60 };
    token.flightActive = true;
    token.world.y = 5;
    await adapter.setSelectedToken(token);
    const positions = scene.getObjectByName('TokenMovementRange').geometry.attributes.position;
    const heights = Array.from({ length: positions.count }, (_, index) => positions.getY(index));
    expect(Math.max(...heights)).toBeCloseTo(1.008, 5);
    expect(Math.min(...heights)).toBeCloseTo(0.508, 5);
    expect(adapter._movementRange.flightWorldY).toBe(5);
    expect(adapter._movementRange.tiles.get('13,12').cost).toBe(5);
    expect(token.world.y).toBe(5);
    adapter.disposeMovementRange();
  });

  test('flight projection follows edited terrain without changing the creature altitude', async () => {
    let height = 1;
    const { adapter, token, scene } = fixture(() => height);
    token.fallTraits = { flySpeed: 60 };
    token.flightActive = true;
    token.world.y = 5;
    await adapter.setSelectedToken(token);
    const overlay = scene.getObjectByName('TokenMovementRange');
    expect(overlay.geometry.attributes.position.getY(0)).toBeCloseTo(0.508, 5);
    height = 2;
    adapter.resyncHeights();
    adapter._updatePlannedMovements();
    expect(overlay.geometry.attributes.position.getY(0)).toBeCloseTo(1.008, 5);
    expect(token.world.y).toBe(5);
    adapter.disposeMovementRange();
  });

  test('selection outlines the reachable perimeter at terrain height without participating in picking', async () => {
    const { adapter, token, scene } = fixture();
    await adapter.setSelectedToken(token);
    const overlay = scene.getObjectByName('TokenMovementRange');
    expect(overlay.isLineSegments).toBe(true);
    const positions = overlay.geometry.attributes.position;
    expect(positions.count).toBe(168);
    for (let i = 0; i < positions.count; i++) {
      expect(positions.getY(i)).toBeCloseTo(1.008);
      expect([2, 23].includes(positions.getX(i)) || [2, 23].includes(positions.getZ(i))).toBe(true);
    }
    expect(overlay.material.depthTest).toBe(true);
    expect(overlay.material.depthWrite).toBe(false);
    expect(overlay.material.opacity).toBeLessThan(1);
    const hits = [];
    overlay.raycast(new three.Raycaster(), hits);
    expect(hits).toHaveLength(0);
    adapter.disposeMovementRange();
  });

  test('settings update the overlay without accumulating scene meshes', async () => {
    const { adapter, token, scene } = fixture();
    await adapter.setSelectedToken(token);
    const original = scene.getObjectByName('TokenMovementRange');
    setTokenMovementSettings(token, { speed: 10 });
    adapter.refreshMovementRange();
    expect(scene.getObjectByName('TokenMovementRange')).toBe(original);
    expect(original.geometry.attributes.position.count).toBe(40);
    expect(scene.children.filter((item) => item.name === 'TokenMovementRange')).toHaveLength(1);
    adapter.disposeMovementRange();
  });

  test('movement and deselection hide the range; becoming idle restores it', async () => {
    const { adapter, token, scene } = fixture();
    await adapter.setSelectedToken(token);
    const overlay = scene.getObjectByName('TokenMovementRange');
    adapter._movementRoutes.set(token, {});
    adapter.refreshMovementRange();
    expect(overlay.visible).toBe(false);
    adapter._movementRoutes.clear();
    adapter.refreshMovementRange();
    expect(overlay.visible).toBe(true);
    await adapter.setSelectedToken(null);
    expect(overlay.visible).toBe(false);
    adapter.disposeMovementRange();
  });

  test('terrain resync and board resize rebuild current positions and dispose old capacity', async () => {
    let height = 2;
    const { adapter, token, scene, gm } = fixture(() => height);
    await adapter.setSelectedToken(token);
    const original = scene.getObjectByName('TokenMovementRange');
    const geometryDispose = jest.spyOn(original.geometry, 'dispose');
    height = 4;
    adapter.resyncHeights();
    adapter._updatePlannedMovements();
    expect(token.world.y).toBe(2);
    expect(original.geometry.attributes.position.getY(0)).toBeCloseTo(2.008);
    const currentGeometryDispose = jest.spyOn(original.geometry, 'dispose');
    gm.cols = 30;
    adapter.refreshMovementRange();
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(currentGeometryDispose).toHaveBeenCalledTimes(1);
    expect(scene.getObjectByName('TokenMovementRange')).not.toBe(original);
    expect(original.parent).toBeNull();
    adapter.disposeMovementRange();
  });

  test('disposing the range removes its owned rendering resources', async () => {
    const { adapter, token, scene } = fixture();
    await adapter.setSelectedToken(token);
    const overlay = scene.getObjectByName('TokenMovementRange');
    const geometryDispose = jest.spyOn(overlay.geometry, 'dispose');
    const materialDispose = jest.spyOn(overlay.material, 'dispose');
    adapter.disposeMovementRange();
    expect(scene.getObjectByName('TokenMovementRange')).toBeUndefined();
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
  });

  test('a terrain-scale change updates costs and overlay heights without reselecting the creature', async () => {
    const { adapter, token, gm, scene } = fixture((x) => (x >= 13 ? 4 : 0));
    setTokenMovementSettings(token, { speed: 15 });
    await adapter.setSelectedToken(token);
    expect(adapter._movementRange.tiles.has('13,12')).toBe(false);
    adapter._updatePlannedMovements();

    gm.spatial.elevationUnit = 0.25;
    adapter._updatePlannedMovements();

    expect(adapter._movementRange.tiles.get('13,12').cost).toBe(15);
    const positions = scene.getObjectByName('TokenMovementRange').geometry.attributes.position;
    expect(
      Array.from({ length: positions.count }, (_, index) => positions.getY(index)).some(
        (height) => Math.abs(height - 1.008) < 1e-5
      )
    ).toBe(true);
    adapter.disposeMovementRange();
  });

  test('another moving creature changing cells invalidates the selected idle creature range', async () => {
    const { adapter, token, gm } = fixture();
    setTokenMovementSettings(token, { speed: 10 });
    const other = { id: 'token-2', gridX: 14, gridY: 12 };
    gm.placedTokens.push(other);
    adapter._movementRoutes.set(other, { cellKey: '14,12' });
    adapter._movementStates.set(other, { phase: 'walk', pathActive: true });
    await adapter.setSelectedToken(token);
    expect(adapter._movementRange.tiles.has('14,12')).toBe(false);
    adapter._updatePlannedMovements();

    other.gridX = 15;
    adapter._updatePlannedMovements();

    expect(adapter._movementRange.tiles.get('14,12').cost).toBe(10);
    adapter.disposeMovementRange();
  });

  test('scene teardown disposes the overlay, not scene construction', () => {
    const disposeMovementRange = jest.fn();
    const scene = new ThreeSceneManager({ token3DAdapter: { disposeMovementRange } });
    expect(disposeMovementRange).not.toHaveBeenCalled();
    scene.dispose();
    expect(disposeMovementRange).toHaveBeenCalledTimes(1);
  });
});
