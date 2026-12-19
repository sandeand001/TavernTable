import * as three from 'three';
import { updateLogicalPassageMarkers } from '../../../../src/scene/terrain/LogicalPassageMarkers.js';
import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';
import { mappedWindowView } from '../../../../src/campaigns/CampaignLogicalPassages.js';
import { hearthfoldCityDefenceInteriorPlan } from '../../../../src/campaigns/HearthfoldCityDefencePlans.js';
import { interiorStairLayout } from '../../../../src/campaigns/InteriorStairGeometry.js';

test('public rope body and base targets stay bound to the correct visible fixture', () => {
  const volumes = [5.5, 8.5].map((x, index) => ({
    id: `rope-volume-${index}`,
    operation: 'add',
    bounds: { min: { x, y: 0, z: x }, max: { x: x + 0.2, y: 10, z: x + 0.1 } },
  }));
  const passages = volumes.map(({ id }, index) => ({
    id: `rope-${index}`,
    mapId: 'room',
    kind: 'rope',
    xFeet: 5,
    zFeet: 5,
    floorDistanceFeet: 10,
    direction: 'up',
    ropeVolumeId: id,
  }));
  const map = {
    id: 'room',
    grid: { cols: 4, rows: 4, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 4 }, () => Array(4).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const mesh = new three.Group();
  updateLogicalPassageMarkers(
    mesh,
    {
      campaignMapId: map.id,
      publicPlayerPresentation: true,
      campaignWorld: { getMap: () => map, getLogicalPassages: () => passages },
      terrainEngine: { getHeightAt: () => 0, geometry: { save: () => ({ volumes }) } },
    },
    three
  );
  mesh.updateMatrixWorld(true);
  const targets = mesh.getObjectByName('LogicalPassageHitTargets').children;
  for (const [index, volume] of volumes.entries()) {
    for (const body of [true, false]) {
      const target = new three.Vector3(
        (volume.bounds.min.x + volume.bounds.max.x) / 10 + (body ? 0 : 0.07),
        body ? 1 : 0.005,
        (volume.bounds.min.z + volume.bounds.max.z) / 10
      );
      const origin = target.clone().add(new three.Vector3(0, 7, 3));
      const ray = new three.Raycaster(origin, target.clone().sub(origin).normalize());
      expect(ray.intersectObjects(targets, false)[0]?.object.userData.passageId).toBe(
        passages[index].id
      );
    }
  }
});

test('a fitted hatch is selectable on the exposed opening above and the first tread below', () => {
  const id = 'b1:stair:D';
  const well = {
    id: 'street:well:D',
    throughTerrain: true,
    bounds: { min: { x: 6.85, y: -1, z: 6.85 }, max: { x: 13.15, y: 0, z: 13.15 } },
  };
  const step = {
    id: `${id}:step-0`,
    bounds: { min: { x: 7, y: 0.3, z: 9 }, max: { x: 9, y: 0.5, z: 10 } },
  };
  for (const up of [true, false]) {
    const mapId = up ? 'b1' : 'street';
    const map = {
      id: mapId,
      grid: { tileWorldSize: 1, cols: 5, rows: 5 },
      terrain: { geometry: { volumes: [up ? step : well] } },
    };
    const passage = {
      id,
      mapId,
      kind: 'trap-door',
      open: true,
      direction: up ? 'up' : 'down',
      landingFeet: { x: up ? 4 : 16, y: 0, z: 10 },
      xFeet: up ? 0 : 15,
      zFeet: 10,
      ...(up ? { stairTop: { x: 12, y: 12.9, z: 10 } } : { openingId: well.id }),
    };
    const mesh = new three.Group();
    updateLogicalPassageMarkers(
      mesh,
      {
        campaignMapId: mapId,
        publicPlayerPresentation: true,
        campaignWorld: { getMap: () => map, getLogicalPassages: () => [passage] },
        terrainEngine: { getHeightAt: () => 0 },
      },
      three
    );
    mesh.updateMatrixWorld(true);
    const point = up ? [8, 1, 9.5] : [12, 1, 12];
    const ray = new three.Raycaster(
      new three.Vector3(...point).multiplyScalar(0.2),
      new three.Vector3(0, -1, 0)
    );
    const hits = mesh.getObjectByName('LogicalPassageHitTargets');
    expect(ray.intersectObjects(hits.children, false)[0]?.object.userData.passageId).toBe(id);
    expect(mesh.getObjectByName(`LogicalHatch:${id}`)).toBeUndefined();
  }
});

test('compact spiral traversal is clickable on its actual lower treads, not only the top landing', () => {
  const plan = hearthfoldCityDefenceInteriorPlan('cityGuardhouse');
  const flight = {
    ...interiorStairLayout(plan, plan.connections[0]),
    lowerMapId: 'lower',
    upperMapId: 'upper',
  };
  const map = {
    id: 'lower',
    grid: { cols: 9, rows: 10, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 10 }, () => Array(9).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const passage = {
    id: 'compact',
    kind: 'spiral-stairs',
    direction: 'up',
    ends: [
      { mapId: 'lower', xFeet: 15, zFeet: 5 },
      { mapId: 'upper', xFeet: 20, zFeet: 5 },
    ],
  };
  const mesh = new three.Group();
  updateLogicalPassageMarkers(
    mesh,
    {
      campaignMapId: 'lower',
      campaignWorld: {
        getMap: () => map,
        getLogicalPassages: () => [passage],
        getPlannedStairLayout: () => flight,
      },
      terrainEngine: { getHeightAt: () => 0 },
    },
    three
  );
  mesh.updateMatrixWorld(true);
  const targets = mesh.getObjectByName('LogicalPassageHitTargets').children;
  for (const point of flight.lowerPath.filter((point) => point.y > 0).slice(0, 3)) {
    const ray = new three.Raycaster(
      new three.Vector3(point.x / 5, (point.y + 0.5) / 5, point.z / 5),
      new three.Vector3(0, -1, 0)
    );
    expect(ray.intersectObjects(targets, false)[0]?.object.userData.passageId).toBe(passage.id);
    const target = new three.Vector3(point.x / 5, point.y / 5, point.z / 5);
    const origin = target.clone().add(new three.Vector3(5, 1, 5));
    const oblique = new three.Raycaster(origin, target.clone().sub(origin).normalize());
    expect(oblique.intersectObjects(targets, false)[0]?.object.userData.passageId).toBe(passage.id);
  }
});

test.each(['host', 'player'])(
  'compact castle stairs are clickable without a spiral icon for the %s',
  (role) => {
    const map = {
      id: 'upper',
      grid: { cols: 9, rows: 10, tileWorldSize: 1 },
      originFeet: { x: 10, y: 15, z: 20 },
      quarterTurns: 0,
      terrain: {},
    };
    const approach = {
      id: 'archive-stairs',
      mapId: map.id,
      kind: 'spiral-stairs',
      stairProfile: 'hearthfold-compact-spiral',
      pointFeet: { x: 19, y: 0, z: 24 },
      markerFeet: { x: 15, y: 0, z: 24 },
    };
    const flight = {
      id: approach.id,
      kind: 'stairs',
      stairProfile: approach.stairProfile,
      ends: [{ mapId: 'lower' }, { mapId: map.id, positionFeet: approach.pointFeet }],
      pathFeet: [{ x: 25, y: 15, z: 44 }],
    };
    const root = new three.Group();
    updateLogicalPassageMarkers(
      root,
      {
        campaignMapId: map.id,
        campaignWorld: {
          getMap: () => map,
          getMapSnapshot: () => map,
          getConnections: () => (role === 'host' ? [flight] : []),
          getLogicalPassages: () => (role === 'player' ? [approach] : []),
        },
        threeSceneManager: { _topDownView: role === 'host' },
        ...(role === 'player' ? { playerInput: {} } : {}),
      },
      three
    );
    expect(root.getObjectByName(`LogicalPassage:${approach.id}`)).toBeUndefined();
    root.updateMatrixWorld(true);
    const ray = new three.Raycaster(new three.Vector3(3, 5, 4.8), new three.Vector3(0, -1, 0));
    const hits = ray.intersectObjects(root.getObjectByName('LogicalPassageHitTargets').children);
    expect(hits[0]?.object.userData.passageId).toBe(approach.id);
  }
);

test.each([
  ['hearthfold-tavern-interior-window', 'north', 0],
  ['hearthfold-chapel-interior-window', 'east', -Math.PI / 2],
])(
  'legacy %s provides its visible frame to the shared window target',
  (modelKey, side, angleRadians) => {
    const horizontal = side === 'north';
    const chapel = modelKey === 'hearthfold-chapel-interior-window';
    const scale = chapel ? 0.6 : 4 / 3;
    const sillFeet = 2.5 + (chapel ? 0.93 : 0.1175) * scale * 5;
    const heightFeet = (chapel ? 1.01255 : 0.5) * scale * 5;
    const map = {
      id: 'inside',
      grid: { cols: 6, rows: 6, tileWorldSize: 1 },
      terrain: {
        heights: Array.from({ length: 6 }, () => Array(6).fill(0)),
        worldElevationUnit: 0.3,
        placeables: [
          {
            modelKey,
            type: 'path',
            gridX: horizontal ? 1 : 5,
            gridY: horizontal ? 0 : 1,
            gridOffsetX: horizontal ? 0 : 0.3,
            gridOffsetY: horizontal ? -0.3 : 0,
            heightOffset: 0.5,
            persistedScale: { x: scale, y: scale, z: scale },
            angleRadians,
          },
        ],
      },
    };
    const passage = {
      version: 6,
      kind: 'window',
      id: 'legacy',
      building: { ownerMapId: 'owner', apertureId: 'opening' },
      ends: [
        { mapId: 'owner', side: 'south', wallFeet: 0, offsetFeet: 5 },
        { mapId: map.id, side, wallFeet: horizontal ? 0 : 30, offsetFeet: 5 },
      ],
      window: {
        interior: horizontal ? { x: 7.5, y: 0, z: 2.5 } : { x: 27.5, y: 0, z: 7.5 },
        sillFeet,
        heightFeet,
      },
    };
    const world = {
      getMap: () => map,
      getMapGeometry: () => ({
        getVolume: () => ({
          bounds: {
            min: { x: 5, y: sillFeet, z: 0 },
            max: { x: 7.6, y: sillFeet + heightFeet, z: 1 },
          },
        }),
      }),
    };
    const view = mappedWindowView(world, passage, map.id);
    expect(view.frameBoundsFeet).toBeDefined();
    const mesh = new three.Group();
    updateLogicalPassageMarkers(
      mesh,
      {
        playerInput: {},
        campaignMapId: map.id,
        campaignWorld: {
          getMap: () => map,
          getLogicalPassages: () => [
            {
              ...passage.ends[1],
              id: passage.id,
              kind: 'window',
              window: view,
            },
          ],
        },
        terrainEngine: { getHeightAt: () => 0 },
      },
      three
    );
    const target = mesh.getObjectByName('LogicalPassageOpeningHit:legacy');
    target.geometry.computeBoundingBox();
    expect(target.geometry.boundingBox.getSize(new three.Vector3()).y).toBeGreaterThan(
      view.heightFeet / 5
    );
    expect(target.position.y * 5).toBeCloseTo(
      (view.frameBoundsFeet.min.y + view.frameBoundsFeet.max.y) / 2
    );
    mesh.updateMatrixWorld(true);
    const box = view.frameBoundsFeet;
    const along = horizontal ? 'x' : 'z';
    const normal = horizontal ? 'z' : 'x';
    for (const u of [0.05, 0.95])
      for (const v of [0.05, 0.95]) {
        const point = new three.Vector3();
        point[along] = (box.min[along] + u * (box.max[along] - box.min[along])) / 5;
        point.y = (box.min.y + v * (box.max.y - box.min.y)) / 5;
        point[normal] = (horizontal ? box.max[normal] : box.min[normal]) / 5;
        const direction = new three.Vector3();
        direction[normal] = horizontal ? -1 : 1;
        const ray = new three.Raycaster(point.addScaledVector(direction, -1), direction);
        expect(ray.intersectObject(target)[0]?.object.userData.passageId).toBe('legacy');
      }
  }
);

test('an arched door follows its supplied silhouette instead of filling the stone haunches', () => {
  const map = {
    id: 'main',
    grid: { cols: 4, rows: 4, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 4 }, () => Array(4).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const passage = {
    id: 'arch',
    mapId: map.id,
    side: 'north',
    offsetFeet: 5,
    wallFeet: 1,
    kind: 'door',
    open: false,
    heightFeet: 0,
    door: {
      widthFeet: 4,
      heightFeet: 7,
      center: { x: 7.5, y: 0, z: 0 },
      outlineFeet: [
        [-2, 0],
        [2, 0],
        [2, 5],
        [0, 7],
        [-2, 5],
      ],
    },
  };
  const root = new three.Group();
  updateLogicalPassageMarkers(
    root,
    {
      campaignMapId: map.id,
      campaignWorld: { getMap: () => map, getLogicalPassages: () => [passage] },
      terrainEngine: { getHeightAt: () => 0 },
    },
    three
  );
  root.updateMatrixWorld(true);
  const door = root.getObjectByName('LogicalDoor:arch');
  const hit = root.getObjectByName('LogicalPassageOpeningHit:arch');
  expect(hit.position.z).toBeCloseTo(door.position.z);
  const intersects = (x, y) =>
    new three.Raycaster(
      new three.Vector3(x / 5, y / 5, 1),
      new three.Vector3(0, 0, -1)
    ).intersectObject(door).length > 0;
  expect(intersects(7.5, 6)).toBe(true);
  expect(intersects(9.3, 6.8)).toBe(false);
});

test('window interaction covers the visible frame at its real wall depth', () => {
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const frame = { min: { x: 6, y: 3.5, z: -0.5 }, max: { x: 9, y: 7.5, z: 0.25 } };
  const passage = {
    id: 'window',
    mapId: map.id,
    kind: 'window',
    side: 'north',
    offsetFeet: 5,
    wallFeet: 0,
    heightFeet: 0,
    window: {
      exterior: false,
      sillFeet: 4,
      widthFeet: 2,
      heightFeet: 3,
      centerFeet: 7.5,
      faceFeet: 0,
      centerNormalFeet: 0,
      insideFaceFeet: 0,
      maxCreatureSize: 'small',
      approachFeet: { x: 7.5, z: 2.5 },
      frameBoundsFeet: frame,
    },
  };
  const mesh = new three.Group();
  updateLogicalPassageMarkers(
    mesh,
    {
      campaignMapId: map.id,
      campaignWorld: { getMap: () => map, getLogicalPassages: () => [passage] },
      terrainEngine: { getHeightAt: () => 0 },
    },
    three
  );
  mesh.updateMatrixWorld(true);
  const bounds = new three.Box3().setFromObject(
    mesh.getObjectByName('LogicalPassageOpeningHit:window')
  );
  for (const edge of ['min', 'max'])
    for (const axis of ['x', 'y', 'z'])
      expect(bounds[edge][axis] * 5).toBeCloseTo(frame[edge][axis]);
});

test('access indicators appear only for a DM in top-down mode while doors remain visible', () => {
  const mesh = new three.Group();
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const door = {
    id: 'door',
    kind: 'door',
    open: false,
    ends: [
      { mapId: 'main', side: 'east', offsetFeet: 0 },
      { mapId: 'other', side: 'west', offsetFeet: 0 },
    ],
  };
  const gm = {
    campaignMapId: 'main',
    campaignWorld: { getMap: () => map, getLogicalPassages: () => [door] },
    terrainEngine: { getHeightAt: () => 0 },
    threeSceneManager: { _topDownView: false },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalPassage:door').visible).toBe(false);
  expect(mesh.getObjectByName('LogicalDoor:door').visible).toBe(true);
  const hit = mesh.getObjectByName('LogicalPassageHit:door');
  expect(hit.visible).toBe(true);
  expect(hit.material.opacity).toBe(0);
  expect(hit.userData.passageId).toBe('door');
  gm.threeSceneManager._topDownView = true;
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalPassage:door').visible).toBe(true);
  gm.playerInput = {};
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalPassage:door').visible).toBe(false);
  expect(mesh.getObjectByName('LogicalDoor:door').visible).toBe(true);
});

test('only active-map logical entrances render and move with their grid edge', () => {
  const mesh = new three.Group();
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const gm = {
    campaignMapId: 'main',
    campaignWorld: {
      getMap: () => map,
      getLogicalPassages: () => [
        {
          id: 'passage-1',
          ends: [
            { mapId: 'main', side: 'east' },
            { mapId: 'secret', side: 'west' },
          ],
        },
      ],
    },
    terrainEngine: { getHeightAt: (x, y) => map.terrain.heights[y][x] },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  const markers = mesh.getObjectByName('LogicalPassageMarkers');
  expect(markers.children).toHaveLength(1);
  expect(markers.children[0].userData.passageId).toBe('passage-1');
  expect(markers.children[0].position.x).toBe(4.5);
  map.grid.cols = 8;
  for (const row of map.terrain.heights) row.push(0, 0, 0);
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalPassageMarkers').children[0].position.x).toBe(7.5);
  map.terrain.heights[2][7] = 3;
  gm.spatial = { elevationUnit: 0.6 };
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalPassageMarkers').children[0].position.y).toBeCloseTo(1.83);
});

test('a positioned logical door changes its marker when opened', () => {
  const mesh = new three.Group();
  mesh.name = 'TerrainMesh';
  const scene = new three.Scene();
  scene.add(mesh);
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const door = {
    id: 'door',
    kind: 'door',
    open: false,
    ends: [
      { mapId: 'main', side: 'east', offsetFeet: 0 },
      { mapId: 'secret', side: 'west', offsetFeet: 5 },
    ],
  };
  const gm = {
    campaignMapId: 'main',
    campaignWorld: { getMap: () => map, getLogicalPassages: () => [door] },
    terrainEngine: { getHeightAt: () => 0 },
    threeSceneManager: { scene, three },
  };
  const rebuilder = new TerrainRebuilder({ gameManager: gm });
  rebuilder.refreshLogicalPassageMarkers();
  let marker = mesh.getObjectByName('LogicalPassageMarkers').children[0];
  expect(marker.position.z).toBe(0.5);
  expect(marker.material.color.getHex()).toBe(0xb5765f);
  const panel = mesh.getObjectByName('LogicalDoor:door');
  expect(panel).toBeDefined();
  expect(panel.userData.passageId).toBe('door');
  expect(panel.position.x).toBeCloseTo(5);
  scene.updateMatrixWorld(true);
  const ray = new three.Raycaster(new three.Vector3(6, 0.8, 0.5), new three.Vector3(-1, 0, 0));
  expect(
    ray.intersectObjects(mesh.getObjectByName('LogicalPassageMarkers').children, false)[0].object
  ).toBe(panel);
  door.open = true;
  rebuilder.refreshLogicalPassageMarkers();
  marker = mesh.getObjectByName('LogicalPassageMarkers').children[0];
  expect(marker.material.color.getHex()).toBe(0xe7bd6a);
  expect(mesh.getObjectByName('LogicalDoor:door')).toBeUndefined();
});

test('a vertical connector has a distinct symbol at its selected floor cell', () => {
  const mesh = new three.Group();
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const gm = {
    campaignMapId: 'main',
    campaignWorld: {
      getMap: () => map,
      getLogicalPassages: () => [
        {
          id: 'stairs',
          kind: 'stairs',
          stairTop: { x: 12.5, y: 10, z: 12.5 },
          ends: [
            { mapId: 'main', xFeet: 5, zFeet: 10 },
            { mapId: 'upper', xFeet: 0, zFeet: 0 },
          ],
        },
      ],
    },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  const marker = mesh.getObjectByName('LogicalPassageMarkers').children[0];
  expect(marker.position).toMatchObject({ x: 1.5, z: 2.5 });
  expect(marker.material.color.getHex()).toBe(0x70c9e8);
  expect(marker.children[0].isLineSegments).toBe(true);
  const top = mesh.getObjectByName('LogicalPassageTop:stairs');
  expect(top.userData.passageId).toBe('stairs');
  expect(top.position).toMatchObject({ x: 2.5, z: 2.5 });
  expect(top.position.y).toBeCloseTo(2.03);
});

test('a player access target uses the exact fractional stair landing', () => {
  const mesh = new three.Group();
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const gm = {
    playerInput: {},
    campaignMapId: 'main',
    campaignWorld: {
      getMap: () => map,
      getLogicalPassages: () => [
        {
          id: 'ramp',
          kind: 'ramp',
          mapId: 'main',
          direction: 'up',
          xFeet: 5,
          zFeet: 5,
          stairEntry: { x: 7.9, z: 8.2 },
        },
      ],
    },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  const target = mesh.getObjectByName('LogicalPassageHit:ramp');
  expect(target.position.x).toBeCloseTo(7.9 / 5);
  expect(target.position.z).toBeCloseTo(8.2 / 5);
});

test.each([
  ['spiral-stairs', false],
  ['spiral-stairs', true],
  ['stairs', false],
  ['stairs', true],
])(
  'visible upper %s treads are clickable across the opening for player view %s',
  (kind, player) => {
    const mesh = new three.Group();
    const map = {
      id: 'upper',
      grid: { cols: 5, rows: 5, tileWorldSize: 1 },
      terrain: {
        heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
        worldElevationUnit: 0.3,
      },
    };
    const opening = {
      id: 'stair-opening',
      throughTerrain: true,
      bounds: { min: { x: 10, y: -1, z: 10 }, max: { x: 15, y: 1, z: 15 } },
    };
    const gm = {
      ...(player ? { playerInput: {} } : {}),
      campaignMapId: map.id,
      campaignWorld: {
        getMap: () => map,
        getLogicalPassages: () => [
          {
            id: 'spiral',
            mapId: map.id,
            kind,
            direction: 'down',
            xFeet: 5,
            zFeet: 5,
            openingId: opening.id,
          },
        ],
      },
      terrainEngine: { getHeightAt: () => 0, geometry: { save: () => ({ volumes: [opening] }) } },
    };
    updateLogicalPassageMarkers(mesh, gm, three);
    mesh.updateMatrixWorld(true);
    const targets = mesh.getObjectByName('LogicalPassageHitTargets').children;
    for (const [x, z] of [
      [2.15, 2.15],
      [2.85, 2.85],
    ]) {
      const ray = new three.Raycaster(new three.Vector3(x, 2, z), new three.Vector3(0, -1, 0));
      expect(ray.intersectObjects(targets, false)[0]?.object.userData.passageId).toBe('spiral');
    }
  }
);

test('a lower stair landing remains clickable near the edge of its grid square', () => {
  const mesh = new three.Group();
  const map = {
    id: 'lower',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const gm = {
    playerInput: {},
    campaignMapId: map.id,
    campaignWorld: {
      getMap: () => map,
      getLogicalPassages: () => [
        {
          id: 'spiral',
          mapId: map.id,
          kind: 'spiral-stairs',
          direction: 'up',
          xFeet: 5,
          zFeet: 5,
          stairEntry: { x: 7.5, z: 7.5 },
        },
      ],
    },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  mesh.updateMatrixWorld(true);
  const ray = new three.Raycaster(new three.Vector3(1.9, 2, 1.5), new three.Vector3(0, -1, 0));
  const targets = mesh.getObjectByName('LogicalPassageHitTargets').children;
  expect(ray.intersectObjects(targets, false)[0]?.object.userData.passageId).toBe('spiral');
});

test.each([false, true])(
  'an authored straight stair is selectable only at its lower landing for player view %s',
  (player) => {
    const mesh = new three.Group();
    const map = {
      id: 'lower',
      grid: { cols: 8, rows: 8, tileWorldSize: 1 },
      terrain: {
        heights: Array.from({ length: 8 }, () => Array(8).fill(0)),
        worldElevationUnit: 0.3,
        placeables: [
          {
            type: 'path',
            modelKey: 'hearthfold-townhouse-straight-stairs',
            gridX: 1,
            gridY: 5,
            gridOffsetY: -0.5,
          },
        ],
      },
    };
    const gm = {
      ...(player ? { playerInput: {} } : {}),
      campaignMapId: map.id,
      campaignWorld: {
        getMap: () => map,
        getLogicalPassages: () => [
          {
            id: 'stairs',
            mapId: map.id,
            kind: 'stairs',
            direction: 'up',
            xFeet: 5,
            zFeet: 25,
            stairEntry: { x: 7.5, z: 27.5 },
            stairTop: { x: 7.5, y: 10, z: 12.5 },
          },
        ],
      },
      terrainEngine: { getHeightAt: () => 0 },
    };
    updateLogicalPassageMarkers(mesh, gm, three);
    mesh.updateMatrixWorld(true);
    const targets = mesh.getObjectByName('LogicalPassageHitTargets').children;
    const hits = [5.5, 5, 4, 2.5].map((z) => {
      const ray = new three.Raycaster(new three.Vector3(1.5, 5, z), new three.Vector3(0, -1, 0));
      return ray.intersectObjects(targets, false)[0]?.object.userData.passageId;
    });
    expect(hits).toEqual(['stairs', 'stairs', undefined, undefined]);
  }
);

test.each([false, true])(
  'authored and generated stairs share bottom-step interaction for player view %s',
  (player) => {
    const mesh = new three.Group();
    const map = {
      id: 'lower',
      grid: { cols: 8, rows: 8, tileWorldSize: 1 },
      terrain: {
        heights: Array.from({ length: 8 }, () => Array(8).fill(0)),
        worldElevationUnit: 0.3,
        placeables: [
          {
            type: 'path',
            modelKey: 'hearthfold-townhouse-straight-stairs',
            gridX: 1,
            gridY: 5,
            gridOffsetY: -0.5,
          },
        ],
      },
    };
    const passages = [7.5, 27.5].map((x, index) => ({
      id: index ? 'other' : 'native',
      mapId: map.id,
      kind: 'stairs',
      direction: 'up',
      xFeet: x - 2.5,
      zFeet: 25,
      stairEntry: { x, z: 27.5 },
      stairTop: { x, y: 10, z: 12.5 },
    }));
    updateLogicalPassageMarkers(
      mesh,
      {
        ...(player ? { playerInput: {} } : {}),
        campaignMapId: map.id,
        campaignWorld: { getMap: () => map, getLogicalPassages: () => passages },
        terrainEngine: { getHeightAt: () => 0 },
      },
      three
    );
    expect(mesh.getObjectByName('LogicalStairFootHit:native')).toBeDefined();
    expect(mesh.getObjectByName('LogicalPassageTopHit:other')).toBeDefined();
    const targets = mesh.getObjectByName('LogicalPassageHitTargets').children;
    for (const [x, id] of [
      [1.5, 'native'],
      [5.5, 'other'],
    ]) {
      const ray = new three.Raycaster(new three.Vector3(x, 5, 5), new three.Vector3(0, -1, 0));
      expect(ray.intersectObjects(targets, false)[0]?.object.userData.passageId).toBe(id);
    }
  }
);

test('players see an opaque portal fixture without a floor access indicator', () => {
  const mesh = new three.Group();
  const map = {
    id: 'main',
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  const gm = {
    playerInput: {},
    campaignMapId: 'main',
    threeSceneManager: { _topDownView: true },
    campaignWorld: {
      getMap: () => map,
      getLogicalPassages: () => [
        { id: 'portal:portal:0', kind: 'portal', mapId: 'main', xFeet: 5, zFeet: 5 },
      ],
    },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalPassage:portal:portal:0').visible).toBe(false);
  const face = mesh.getObjectByName('LogicalPortal:portal:portal:0');
  expect(face.visible).toBe(true);
  expect(face.material.transparent).toBe(false);
  expect(mesh.getObjectByName('LogicalPassageHit:portal:portal:0')).toBeDefined();
});

test('shaft markers expose the physical opening and a closed hatch covers it', () => {
  const mesh = new three.Group();
  const map = (id, y) => ({
    id,
    originFeet: { x: 0, y, z: 0 },
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
      geometry: {
        version: 4,
        volumes: [
          {
            throughTerrain: true,
            bounds: { min: { x: 7.6, y: -1, z: 12.6 }, max: { x: 9.9, y: 0.1, z: 14.9 } },
          },
        ],
      },
    },
  });
  const maps = new Map([
    ['upper', map('upper', 10)],
    ['lower', map('lower', 0)],
  ]);
  const passage = {
    id: 'rope',
    kind: 'rope',
    openingId: 'shaft-opening',
    ends: [
      { mapId: 'upper', xFeet: 5, zFeet: 10 },
      { mapId: 'lower', xFeet: 5, zFeet: 10 },
    ],
  };
  maps.get('upper').terrain.geometry.volumes[0].id = 'shaft-opening';
  const gm = {
    campaignMapId: 'upper',
    campaignWorld: { getMap: (id) => maps.get(id), getLogicalPassages: () => [passage] },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  let marker = mesh.getObjectByName('LogicalPassage:rope');
  expect(marker.material.opacity).toBeLessThan(0.25);
  mesh.updateMatrixWorld(true);
  const ray = new three.Raycaster(new three.Vector3(1.75, 2, 2.75), new three.Vector3(0, -1, 0));
  const hit = mesh.getObjectByName('LogicalPassageHit:rope');
  expect(ray.intersectObject(hit, false)[0].object).toBe(hit);
  const hole = maps.get('upper').terrain.geometry.volumes[0];
  maps.get('upper').terrain.geometry.volumes = [];
  updateLogicalPassageMarkers(mesh, gm, three);
  marker = mesh.getObjectByName('LogicalPassage:rope');
  expect(marker.material.opacity).toBe(0.65);
  maps.get('upper').terrain.geometry.volumes = [hole];
  passage.kind = 'trap-door';
  passage.open = false;
  updateLogicalPassageMarkers(mesh, gm, three);
  const hatch = mesh.getObjectByName('LogicalHatch:rope');
  expect(hatch.position.x).toBeCloseTo((hole.bounds.min.x + hole.bounds.max.x) / 10);
  expect(hatch.position.z).toBeCloseTo((hole.bounds.min.z + hole.bounds.max.z) / 10);
  expect(hatch.geometry.parameters.width).toBeCloseTo((hole.bounds.max.x - hole.bounds.min.x) / 5);
  mesh.updateMatrixWorld(true);
  expect(ray.intersectObject(hatch, false)[0].object).toBe(hatch);
  passage.open = true;
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:rope')).toBeUndefined();
});

test('hatches in the same cell use their own physical openings', () => {
  const mesh = new three.Group();
  const map = {
    id: 'upper',
    originFeet: { x: 0, y: 10, z: 0 },
    grid: { cols: 3, rows: 3, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 3 }, () => Array(3).fill(0)),
      worldElevationUnit: 0.3,
      geometry: {
        version: 4,
        volumes: [
          {
            id: 'first-opening',
            throughTerrain: true,
            bounds: { min: { x: 5.1, y: -1, z: 5.1 }, max: { x: 7.4, y: 0.1, z: 7.4 } },
          },
          {
            id: 'second-opening',
            throughTerrain: true,
            bounds: { min: { x: 7.6, y: -1, z: 7.6 }, max: { x: 9.9, y: 0.1, z: 9.9 } },
          },
        ],
      },
    },
  };
  const passages = ['first', 'second'].map((id) => ({
    id,
    mapId: 'upper',
    kind: 'trap-door',
    xFeet: 5,
    zFeet: 5,
    direction: 'down',
    open: false,
    openingId: `${id}-opening`,
  }));
  const gm = {
    campaignMapId: 'upper',
    campaignWorld: { getMap: () => map, getLogicalPassages: () => passages },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:first').position.x).toBeCloseTo(1.25);
  expect(mesh.getObjectByName('LogicalHatch:second').position.x).toBeCloseTo(1.75);
  expect(mesh.getObjectByName('LogicalPassage:first').position.x).toBeCloseTo(1.25);
  expect(mesh.getObjectByName('LogicalPassage:second').position.x).toBeCloseTo(1.75);
});

test('a closed trap door has a clickable upper-floor hatch that disappears when opened', () => {
  const mesh = new three.Group();
  const map = (id, y) => ({
    id,
    originFeet: { x: 0, y, z: 0 },
    grid: { cols: 5, rows: 5, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
      worldElevationUnit: 0.3,
    },
  });
  const maps = new Map([
    ['upper', map('upper', 10)],
    ['lower', map('lower', 0)],
  ]);
  const hatch = {
    id: 'hatch',
    kind: 'trap-door',
    open: false,
    ends: [
      { mapId: 'upper', xFeet: 5, zFeet: 10 },
      { mapId: 'lower', xFeet: 5, zFeet: 10 },
    ],
  };
  const gm = {
    campaignMapId: 'upper',
    campaignWorld: { getMap: (id) => maps.get(id), getLogicalPassages: () => [hatch] },
    terrainEngine: { getHeightAt: () => 0 },
  };
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:hatch').userData.passageId).toBe('hatch');
  hatch.open = true;
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:hatch')).toBeUndefined();
  hatch.open = false;
  gm.campaignMapId = 'lower';
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:hatch')).toBeUndefined();

  maps.get('lower').originFeet.y = 20;
  maps.get('lower').terrain.heights[2][1] = -10;
  gm.terrainEngine.getHeightAt = (x, z) => maps.get(gm.campaignMapId).terrain.heights[z][x];
  gm.campaignMapId = 'upper';
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:hatch')).toBeDefined();
  gm.campaignMapId = 'lower';
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:hatch')).toBeUndefined();
  maps.get('lower').terrain.worldElevationUnit = 0.2;
  gm.campaignMapId = 'upper';
  updateLogicalPassageMarkers(mesh, gm, three);
  expect(mesh.getObjectByName('LogicalHatch:hatch')).toBeUndefined();
});
