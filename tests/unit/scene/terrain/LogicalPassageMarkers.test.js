import * as three from 'three';
import { updateLogicalPassageMarkers } from '../../../../src/scene/terrain/LogicalPassageMarkers.js';
import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';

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

test('a native stair does not change the click targets of another staircase on the same map', () => {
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
      campaignMapId: map.id,
      campaignWorld: { getMap: () => map, getLogicalPassages: () => passages },
      terrainEngine: { getHeightAt: () => 0 },
    },
    three
  );
  expect(mesh.getObjectByName('LogicalStairFootHit:native')).toBeDefined();
  expect(mesh.getObjectByName('LogicalPassageTopHit:other')).toBeDefined();
  expect(mesh.getObjectByName('LogicalStairFootHit:other')).toBeUndefined();
});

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
