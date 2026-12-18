import * as three from 'three';
import { PickingService } from '../../../../src/scene/picking/PickingService.js';
import { Token3DAdapter } from '../../../../src/scene/Token3DAdapter.js';
import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import { updateLogicalPassageMarkers } from '../../../../src/scene/terrain/LogicalPassageMarkers.js';

describe('Actual terrain-face wall picking', () => {
  let scene;
  let gm;
  let camera;
  let picking;

  beforeEach(() => {
    scene = new three.Scene();
    const terrain = new three.Mesh(new three.BoxGeometry(1, 10, 1), new three.MeshBasicMaterial());
    terrain.name = 'TerrainMesh';
    terrain.position.set(1.5, 5, 0.5);
    scene.add(terrain);
    camera = new three.PerspectiveCamera(35, 1, 0.1, 100);
    camera.position.set(-10, 4, 0.5);
    camera.lookAt(1, 4, 0.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    gm = {
      cols: 2,
      rows: 1,
      placedTokens: [],
      is3DModeActive: () => true,
      getTerrainHeight: (x) => (x === 1 ? 10 : 0),
      spatial: {
        tileWorldSize: 1,
        elevationUnit: 1,
        worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
      },
      threeSceneManager: {
        three,
        scene,
        camera,
        canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
      },
    };
    picking = new PickingService({ gameManager: gm });
  });

  afterEach(() => {
    scene.traverse((object) => {
      if (object.isMesh) {
        object.geometry.dispose();
        object.material.dispose();
      }
    });
  });

  test('preserves the real hit height and outward normal separately from legacy grid inset', () => {
    const hit = picking.pickGroundSync(100, 100);
    expect(hit.surface).toMatchObject({
      kind: 'wall',
      point: { x: 1, y: 4 },
      normal: { x: -1, y: 0, z: 0 },
    });
    expect(hit.surface.point.z).toBeCloseTo(0.5);
    expect(hit.world.x).toBeCloseTo(1.1);
    expect(hit.grid).toEqual({ gx: 1, gy: 0 });
    camera.position.y = 6;
    camera.lookAt(1, 6, 0.5);
    camera.updateMatrixWorld(true);
    expect(picking.pickGroundSync(100, 100).surface.point.y).toBeCloseTo(6);
    expect(hit.surface.point.y).toBe(4);
  });

  test('an oversized invisible creature collider does not block a reachable wall click', () => {
    const mesh = new three.Group();
    mesh.position.set(0.84, 4, 0.5);
    const body = new three.Mesh(
      new three.BoxGeometry(0.2, 0.9, 0.2),
      new three.MeshBasicMaterial()
    );
    body.position.y = 0.45;
    const invisible = new three.Mesh(
      new three.CylinderGeometry(0.46, 0.46, 2.3),
      new three.MeshBasicMaterial({ transparent: true, opacity: 0 })
    );
    invisible.position.y = 1.15;
    mesh.add(body, invisible);
    scene.add(mesh);
    const token = { id: 'hanging', __threeMesh: mesh };
    gm.placedTokens.push(token);
    const adapter = new Token3DAdapter(gm);
    gm.token3DAdapter = adapter;
    camera.position.y = 5.2;
    camera.lookAt(1, 5.2, 0.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const ray = new three.Raycaster();
    ray.setFromCamera(new three.Vector2(0, 0), camera);
    expect(adapter.pickTokenByRay(ray)).toBeNull();
    const hit = picking.pickGroundSync(100, 100);
    expect(hit.surface.point.y).toBeCloseTo(5.2);
    expect(hit.token).toBeNull();
  });

  test('only visible held gear, not a decoration, can win a click in front of another creature', () => {
    const adapter = new Token3DAdapter(gm);
    const creature = (id, x, z) => {
      const mesh = new three.Group();
      mesh.position.set(x, 0, z);
      const body = new three.Mesh(
        new three.BoxGeometry(0.18, 0.8, 0.18),
        new three.MeshBasicMaterial()
      );
      body.position.y = 0.4;
      mesh.add(body);
      scene.add(mesh);
      const token = { id, __threeMesh: mesh };
      gm.placedTokens.push(token);
      return token;
    };
    const swordsman = creature('swordsman', 0, 0);
    const axeBearer = creature('axe-bearer', 0.24, 1);
    const axe = new three.Group();
    axe.userData.__ttTokenDecoration = true;
    axe.position.set(-0.24, 0.13, 0);
    axe.add(new three.Mesh(new three.BoxGeometry(0.12, 0.08, 0.08), new three.MeshBasicMaterial()));
    axeBearer.__threeMesh.add(axe);
    scene.updateMatrixWorld(true);

    const ray = new three.Raycaster(new three.Vector3(0, 0.13, 3), new three.Vector3(0, 0, -1));
    expect(adapter.pickTokenByRay(ray)?.token.id).toBe(swordsman.id);
    axe.userData.__ttTokenEquipment = true;
    expect(adapter.pickTokenByRay(ray)?.token.id).toBe(axeBearer.id);
    axe.visible = false;
    expect(adapter.pickTokenByRay(ray)?.token.id).toBe(swordsman.id);
    ray.ray.origin.x = 0.11;
    expect(adapter.pickTokenByRay(ray)).toBeNull();
  });

  test('clicking through a transparent cutout picks the visible creature behind it', () => {
    const map = new three.DataTexture(new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]), 2, 1);
    const front = new three.Mesh(
      new three.PlaneGeometry(1, 1),
      new three.MeshBasicMaterial({ map, alphaTest: 0.5 })
    );
    front.position.z = 1;
    const rear = new three.Mesh(new three.PlaneGeometry(1, 1), new three.MeshBasicMaterial());
    scene.add(front, rear);
    gm.placedTokens.push(
      { id: 'foreground', __threeMesh: front },
      { id: 'rear', __threeMesh: rear }
    );
    const adapter = new Token3DAdapter(gm);
    const ray = new three.Raycaster(new three.Vector3(-0.25, 0, 3), new three.Vector3(0, 0, -1));
    try {
      expect(adapter.pickTokenByRay(ray)?.token.id).toBe('rear');
      ray.ray.origin.x = 0.25;
      expect(adapter.pickTokenByRay(ray)?.token.id).toBe('foreground');
    } finally {
      map.dispose();
    }
  });

  test('solid map scenery blocks a creature pick without turning the click into a ground miss', () => {
    const body = new three.Mesh(
      new three.BoxGeometry(0.2, 0.8, 0.2),
      new three.MeshBasicMaterial()
    );
    body.position.set(0.5, 4, 0.5);
    const scenery = new three.Mesh(
      new three.BoxGeometry(0.12, 0.8, 0.3),
      new three.MeshBasicMaterial()
    );
    scenery.name = 'Placeables:foreground';
    scenery.position.set(0, 4, 0.5);
    scene.add(body, scenery);
    scene.updateMatrixWorld(true);
    const token = { id: 'behind-scenery', __threeMesh: body };
    gm.placedTokens.push(token);
    gm.token3DAdapter = new Token3DAdapter(gm);
    expect(picking.pickGroundSync(100, 100)).toMatchObject({
      token: null,
      surface: { kind: 'wall' },
    });
    scenery.material.transparent = true;
    scenery.material.opacity = 0.3;
    expect(picking.pickGroundSync(100, 100).token).toBe(token);
    scenery.material.transparent = false;
    scenery.material.opacity = 1;
    scenery.visible = false;
    expect(picking.pickGroundSync(100, 100).token).toBe(token);
  });

  test('a connected-room marker alone is not a map target', () => {
    const group = new three.Group();
    const marker = new three.Mesh(
      new three.CylinderGeometry(0.25, 0.25, 0.2, 12),
      new three.MeshBasicMaterial()
    );
    marker.position.set(0.5, 4, 0.5);
    marker.userData.logicalTargetId = 'visible-target';
    group.add(marker);
    scene.add(group);
    gm.publicPlayerPresentation = { logicalGlimpses: group };
    scene.updateMatrixWorld(true);
    expect(picking.pickLogicalTargetSync(100, 100)).toBeNull();
    expect(picking.pickGroundSync(100, 100).surface.kind).toBe('wall');
    group.visible = false;
    expect(picking.pickLogicalTargetSync(100, 100)).toBeNull();
    group.visible = true;
    scene.visible = false;
    expect(picking.pickLogicalTargetSync(100, 100)).toBeNull();
  });

  test('connected-room native models can be targeted without picking a hidden model', () => {
    const group = new three.Group();
    const root = new three.Group();
    const model = new three.Group();
    model.userData.logicalTargetId = 'connected-model';
    const body = new three.Mesh(
      new three.BoxGeometry(0.5, 0.8, 0.5),
      new three.MeshBasicMaterial()
    );
    body.position.set(0.5, 4, 0.5);
    model.add(body);
    root.add(model);
    scene.add(group, root);
    gm.publicPlayerPresentation = { logicalGlimpses: group, logicalActorRoot: root };
    scene.updateMatrixWorld(true);
    expect(picking.pickLogicalTargetSync(100, 100)).toBe('connected-model');
    body.position.x = 1.5;
    scene.updateMatrixWorld(true);
    expect(picking.pickLogicalTargetSync(100, 100)).toBeNull();
    body.position.x = 0.5;
    scene.updateMatrixWorld(true);
    model.visible = false;
    expect(picking.pickLogicalTargetSync(100, 100)).toBeNull();
    model.visible = true;
    body.position.x = 1.5;
    const invisible = new three.Mesh(
      new three.BoxGeometry(0.5, 0.8, 0.5),
      new three.MeshBasicMaterial({ transparent: true, opacity: 0 })
    );
    invisible.position.set(0.5, 4, 0.5);
    model.add(invisible);
    scene.updateMatrixWorld(true);
    expect(picking.pickLogicalTargetSync(100, 100)).toBeNull();
  });

  test('an inset wall passage is clickable at the doorway without a selected creature', () => {
    const terrain = scene.getObjectByName('TerrainMesh');
    terrain.geometry.dispose();
    terrain.geometry = new three.BoxGeometry(24, 0.1, 19).translate(12, -0.05, 9.5);
    terrain.position.set(0, 0, 0);
    const map = {
      id: 'main',
      grid: { cols: 24, rows: 19, tileWorldSize: 1 },
      terrain: {
        heights: Array.from({ length: 19 }, () => Array(24).fill(0)),
        worldElevationUnit: 0.3,
      },
    };
    const passage = {
      id: 'inset',
      kind: 'chamber',
      ends: [
        { mapId: 'main', side: 'west', offsetFeet: 80, wallFeet: 75 },
        { mapId: 'other', side: 'east', offsetFeet: 20 },
      ],
    };
    gm.cols = 24;
    gm.rows = 19;
    gm.campaignMapId = 'main';
    gm.campaignWorld = {
      getMap: () => map,
      getConnections: () => [],
      getLogicalPassages: () => [passage],
      toCampaignPosition: (_id, point) => ({ x: point.x * 5, y: point.y * 5, z: point.z * 5 }),
    };
    gm.terrainEngine = { getHeightAt: () => 0 };
    updateLogicalPassageMarkers(terrain, gm, three);
    camera.position.set(17, 5, 16.5);
    camera.lookAt(15, 0.8, 16.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    expect(picking.pickConnectionSync(100, 100)?.connection.id).toBe('inset');
    const blocker = new three.Mesh(new three.BoxGeometry(0.2, 3, 1), new three.MeshBasicMaterial());
    blocker.name = 'MapInteriorWalls';
    blocker.position.set(16, 2.9, 16.5);
    scene.add(blocker);
    scene.updateMatrixWorld(true);
    expect(picking.pickConnectionSync(100, 100)).toBeNull();
    blocker.visible = false;
    passage.ends[0].side = 'east';
    gm.playerInput = {};
    updateLogicalPassageMarkers(terrain, gm, three);
    camera.position.set(13, 5, 16.5);
    camera.lookAt(15, 0.8, 16.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    expect(picking.pickConnectionSync(100, 100)?.connection.id).toBe('inset');
  });

  test('a visible connected-room wall is not accepted as a floor destination', () => {
    const group = new three.Group();
    const wall = new three.Mesh(
      new three.PlaneGeometry(1, 1),
      new three.MeshBasicMaterial({ side: three.DoubleSide })
    );
    wall.rotation.y = Math.PI / 2;
    wall.position.set(0.5, 4, 0.5);
    wall.userData.authorizedLogicalTerrain = true;
    wall.raycast = () => {};
    group.add(wall);
    scene.add(group);
    gm.publicPlayerPresentation = { logicalGlimpses: group };
    scene.updateMatrixWorld(true);
    expect(picking.pickAreaGroundSync(100, 100)).toBeNull();
  });

  test('animated model picking follows the current pose, not the initial skin bounds', async () => {
    const geometry = new three.BoxGeometry(40, 180, 40);
    geometry.translate(0, 90, 0);
    const vertices = geometry.attributes.position.count;
    const weights = new Float32Array(vertices * 4);
    for (let vertex = 0; vertex < vertices; vertex++) weights[vertex * 4] = 1;
    geometry.setAttribute(
      'skinIndex',
      new three.Uint16BufferAttribute(new Uint16Array(vertices * 4), 4)
    );
    geometry.setAttribute('skinWeight', new three.Float32BufferAttribute(weights, 4));
    const body = new three.SkinnedMesh(geometry, new three.MeshBasicMaterial());
    const hips = new three.Bone();
    hips.name = 'mixamorigHips';
    body.add(hips);
    body.bind(new three.Skeleton([hips]));
    const clone = new three.Group();
    clone.add(body);
    clone.scale.setScalar(0.005);
    const token = {
      id: 'animated',
      type: 'mannequin',
      gridX: 0,
      gridY: 0,
      world: { x: 0.84, y: 0, z: 0.5 },
      facingAngle: 0,
    };
    gm.placedTokens.push(token);
    const adapter = new Token3DAdapter(gm);
    gm.token3DAdapter = adapter;
    adapter._threePromise = Promise.resolve(three);
    jest.spyOn(adapter, '_loadModelTemplate').mockResolvedValue({ template: clone });
    jest.spyOn(adapter, '_cloneTemplate').mockResolvedValue(clone);
    jest.spyOn(adapter, '_refreshVisualState').mockResolvedValue(undefined);
    jest.spyOn(adapter, '_setupAnimationSet').mockImplementation(async () => {
      scene.updateMatrixWorld(true);
      body.boundingBox = new three.Box3(
        new three.Vector3(-0.2, 0, -0.2),
        new three.Vector3(0.2, 0.9, 0.2)
      );
      body.boundingSphere = new three.Sphere(new three.Vector3(0, 0.5, 0), 0.53);
    });
    expect(await adapter._create3DToken(token, scene, { path: 'fixture.fbx' })).not.toBeNull();
    camera.position.y = 0.45;
    camera.lookAt(1, 0.45, 0.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const ray = new three.Raycaster();
    ray.setFromCamera(new three.Vector2(0, 0), camera);
    expect(adapter.pickTokenByRay(ray)?.token.id).toBe(token.id);
    expect(picking.pickGroundSync(100, 100).token?.id).toBe(token.id);

    hips.position.y = 400;
    expect(adapter.pickTokenByRay(ray)).toBeNull();
    ray.ray.origin.y += 2;
    expect(adapter.pickTokenByRay(ray)?.token.id).toBe(token.id);
  });

  test('production heightfield walls resolve the high side even when triangle winding faces inward', () => {
    const mesh = scene.getObjectByName('TerrainMesh');
    mesh.geometry.dispose();
    mesh.geometry = new TerrainMeshBuilder({
      tileWorldSize: 1,
      elevationUnit: 1,
      forceAdvanced: true,
    }).build({ cols: 2, rows: 1, getHeight: gm.getTerrainHeight, three });
    mesh.position.set(0, 0, 0);
    mesh.material.side = three.DoubleSide;
    scene.updateMatrixWorld(true);
    const hit = picking.pickGroundSync(100, 100);
    expect(hit.surface.normal.x).toBe(-1);
    expect(hit.surface.point.y).toBeCloseTo(4);
    expect(hit.grid).toEqual({ gx: 1, gy: 0 });
  });

  test('a traversable ramp is picked as a floor rather than a ceiling', () => {
    const mesh = scene.getObjectByName('TerrainMesh');
    mesh.geometry.dispose();
    mesh.geometry = new three.BoxGeometry(1, 0.1, 1);
    mesh.position.set(0.5, 2, 0.5);
    mesh.rotation.z = Math.atan(0.5);
    gm.terrainEngine = {
      geometry: {
        hasVolumes: true,
        findSupport: () => ({ id: 'ramp', layerId: 'stairs' }),
        isCurvedSupport: (id) => id === 'ramp',
      },
    };
    camera.position.set(0.5, 10, 0.5);
    camera.lookAt(0.5, 2, 0.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    expect(picking.pickGroundSync(100, 100).surface).toMatchObject({
      kind: 'floor',
      surfaceId: 'ramp',
    });
  });

  test.each([
    ['accessIndicator', true],
    ['accessIndicator', false],
    ['accessHitTarget', true],
  ])('access object %s does not change the terrain picked when visible is %s', (kind, visible) => {
    const terrain = scene.getObjectByName('TerrainMesh');
    terrain.geometry.dispose();
    terrain.geometry = new three.BoxGeometry(1, 0.1, 1);
    terrain.position.set(0.5, 0, 0.5);
    const indicator = new three.Mesh(
      new three.CircleGeometry(0.4, 24),
      new three.MeshBasicMaterial({ side: three.DoubleSide })
    );
    indicator.userData[kind] = true;
    indicator.visible = visible;
    indicator.position.set(0, 1, 0);
    indicator.rotation.x = -Math.PI / 2;
    terrain.add(indicator);
    camera.position.set(0.5, 10, 0.5);
    camera.lookAt(0.5, 0, 0.5);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    expect(picking.pickGroundSync(100, 100).world.y).toBeCloseTo(0.05);
  });
});
