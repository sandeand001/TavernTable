import * as three from 'three';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import { TerrainVolumeMeshBuilder } from '../../../../src/scene/terrain/TerrainVolumeMeshBuilder.js';
import {
  BoundaryWallCutaway,
  dungeonBoundaryWalls,
} from '../../../../src/scene/terrain/BoundaryWallCutaway.js';
import { createDungeonAreaWalls } from '../../../../src/campaigns/InteriorDungeonWalls.js';

const cols = 9;
const rows = 9;
const floor = -8;
const elevationUnit = 0.3;

test('a current narrow planned room cuts away its boundary without closing the entrance', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      {
        id: 'room',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 20,
        shape: { parts: [{ kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 20 }] },
      },
    ],
    connections: [
      {
        id: 'entrance',
        kind: 'outside',
        ends: [{ areaId: 'room', side: 'west', offsetFeet: 5 }],
      },
    ],
  };
  const generated = createDungeonAreaWalls(plan, 'room', { seed: 42 });
  const reference = new TerrainGeometry({
    widthFeet: 15,
    depthFeet: 20,
    getTerrainHeightFeet: () => 0,
  });
  reference.load(generated);
  const boundary = dungeonBoundaryWalls({
    geometry: reference,
    cols: 3,
    rows: 4,
    tileWorldSize: 1,
    plannedInterior: true,
  });
  const cutaway = new BoundaryWallCutaway({
    cols: 3,
    rows: 4,
    getHeight: () => 0,
    tileWorldSize: 1,
    elevationUnit,
    three,
    boundary,
  });
  const geometry = new TerrainVolumeMeshBuilder().build({
    geometry: reference,
    three,
    worldUnitsPerFoot: 0.2,
    getBoundaryWallCell: (x, z, span) => cutaway.boundaryCell(x, z, span),
    getDungeonLintelBounds: boundary.lintelBoundsFor,
  });
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const mesh = new three.Mesh(geometry, material);
  const camera = new three.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(1.5, 25, 2);
  camera.lookAt(1.5, -2.4, 2);
  camera.updateProjectionMatrix();
  cutaway.attach(mesh);
  const overhead = (z) =>
    new three.Raycaster(new three.Vector3(0.1, 25, z), new three.Vector3(0, -1, 0)).intersectObject(
      mesh
    )[0].point.y;
  try {
    expect(overhead(1.5)).toBeCloseTo(2);
    cutaway.update(camera);
    expect(overhead(1.5)).toBeCloseTo(0);
    expect(overhead(2.5)).toBeCloseTo(2);
    expect(reference.save()).toEqual(generated);
  } finally {
    geometry.dispose();
    material.dispose();
  }
});

function fixture({
  interior = false,
  connectedInterior = false,
  volume = false,
  curved = false,
  perspective = false,
  entrances = false,
} = {}) {
  const heights = Array.from({ length: rows }, (_, z) =>
    Array.from({ length: cols }, (_, x) =>
      x === 0 || z === 0 || x === cols - 1 || z === rows - 1 ? 8 : floor
    )
  );
  if (interior) heights[5][4] = 8;
  if (connectedInterior) for (let x = 1; x <= 4; x++) heights[5][x] = 8;
  if (entrances)
    for (const x of [4, 5]) {
      heights[0][x] = floor;
      heights[rows - 1][x] = floor;
    }
  const getHeight = (x, z) => heights[z][x];
  const cutaway = new BoundaryWallCutaway({
    cols,
    rows,
    getHeight,
    tileWorldSize: 1,
    elevationUnit,
    three,
  });
  let geometry;
  let physical;
  if (volume || curved) {
    physical = new TerrainGeometry({
      widthFeet: cols * 5,
      depthFeet: rows * 5,
      getTerrainHeightFeet: (x, z) =>
        getHeight(Math.floor(x / 5), Math.floor(z / 5)) * elevationUnit * 5,
    });
    if (volume)
      physical.addSolid({
        id: 'interior-wall',
        layerId: 'castle',
        bounds: {
          min: { x: 20, y: floor * elevationUnit * 5, z: 25 },
          max: { x: 25, y: 10, z: 30 },
        },
      });
    if (curved)
      physical.addSolid({
        id: 'curved-interior',
        layerId: 'castle',
        bounds: {
          min: { x: 5, y: floor * elevationUnit * 5, z: 5 },
          max: { x: 10, y: 5, z: 10 },
        },
        shape: { kind: 'ellipsoid' },
      });
    geometry = new TerrainVolumeMeshBuilder().build({
      geometry: physical,
      three,
      worldUnitsPerFoot: 0.2,
      getBoundaryWallCell: (x, z, span) => cutaway.boundaryCell(x, z, span),
    });
  } else {
    geometry = new TerrainMeshBuilder({ tileWorldSize: 1, elevationUnit }).build({
      cols,
      rows,
      getHeight,
      three,
      getBoundaryWallCell: (x, z) => cutaway.boundaryCell(x, z),
    });
  }
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const mesh = new three.Mesh(geometry, material);
  cutaway.attach(mesh);
  const target = new three.Vector3(4.5, floor * elevationUnit, 4.5);
  const camera = perspective
    ? new three.PerspectiveCamera(60, 1, 0.1, 100)
    : new three.OrthographicCamera(-12, 12, 12, -12, 0.1, 100);
  const look = (z, y = 5) => {
    camera.position.set(4.5, y, z);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    cutaway.update(camera);
  };
  const hitFloorTarget = () => {
    const projected = target.clone().project(camera);
    const ray = new three.Raycaster();
    ray.setFromCamera(new three.Vector2(projected.x, projected.y), camera);
    return ray.intersectObject(mesh)[0];
  };
  const hitWallFromFloor = (direction) => {
    const ray = new three.Raycaster(
      new three.Vector3(4.5, floor * elevationUnit + 1, 4.5),
      new three.Vector3(0, 0, direction)
    );
    return ray.intersectObject(mesh)[0];
  };
  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };
  return {
    cutaway,
    target,
    camera,
    mesh,
    look,
    hitFloorTarget,
    hitWallFromFloor,
    physical,
    dispose,
  };
}

test('only the foreground boundary changes with the camera, retaining floor and far wall', () => {
  const view = fixture();
  try {
    view.look(18);
    expect(view.hitFloorTarget().point.distanceTo(view.target)).toBeLessThan(1e-5);
    expect(view.hitWallFromFloor(-1)).toBeDefined();
    expect(view.hitWallFromFloor(1)).toBeUndefined();
    view.look(-9);
    expect(view.hitFloorTarget().point.distanceTo(view.target)).toBeLessThan(1e-5);
    expect(view.hitWallFromFloor(1)).toBeDefined();
    expect(view.hitWallFromFloor(-1)).toBeUndefined();
    view.camera.position.set(4.5, 30, 4.5);
    view.camera.lookAt(view.target);
    view.cutaway.update(view.camera);
    expect(view.hitWallFromFloor(1)).toBeDefined();
    expect(view.hitWallFromFloor(-1)).toBeDefined();
  } finally {
    view.dispose();
  }
});

test.each([
  'hearthfold-cave-wall-a',
  'hearthfold-cave-wall-a-left',
  'hearthfold-cave-wall-b-full',
  'hearthfold-cave-wall-a-relief-1-left',
  'hearthfold-cave-wall-b-relief-3-full',
  'hearthfold-cave-wall-corner-inner',
  'hearthfold-cave-wall-corner-outer',
])('%s follows the physical cavern wall cutaway', (modelKey) => {
  const view = fixture();
  const geometry = new three.BoxGeometry(1, 2, 1);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  const original = new three.Matrix4().makeTranslation(4.5, 0, 8);
  mesh.setMatrixAt(0, original);
  const pool = {
    _groups: new Map([['wall', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'wall',
        new Map([
          [
            0,
            {
              source: {
                modelKey,
                gridX: 4,
                gridY: 7,
                ...(modelKey.endsWith('-inner')
                  ? { gridOffsetX: -0.5, gridOffsetY: 0.5 }
                  : modelKey.endsWith('-outer')
                    ? { gridOffsetX: 0.5, gridOffsetY: 0.5 }
                    : {}),
                angleRadians: Math.PI,
              },
              scale: { x: modelKey === 'hearthfold-cave-wall-a' ? 0.5 : 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    view.look(18);
    const hidden = new three.Matrix4();
    mesh.getMatrixAt(0, hidden);
    expect(hidden.elements[0]).toBe(0);
    view.look(-9);
    const restored = new three.Matrix4();
    mesh.getMatrixAt(0, restored);
    expect(restored.elements).toEqual(original.elements);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('wall-mounted interior windows hide and restore with their own boundary wall', () => {
  const view = fixture();
  const geometry = new three.BoxGeometry(1, 1, 0.1);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 2);
  const south = new three.Matrix4().makeTranslation(4.5, 0.5, 8.1);
  const north = new three.Matrix4().makeTranslation(4.5, 0.5, 0.1);
  mesh.setMatrixAt(0, south);
  mesh.setMatrixAt(1, north);
  const pool = {
    _groups: new Map([['windows', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'windows',
        new Map([
          [0, { source: { modelKey: 'hearthfold-tavern-interior-window', gridX: 4, gridY: 8 } }],
          [1, { source: { modelKey: 'hearthfold-tavern-interior-window', gridX: 4, gridY: 0 } }],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[8 * cols + 4] = 1;
    view.cutaway._updateWallModels(hidden);
    const first = new three.Matrix4();
    const second = new three.Matrix4();
    mesh.getMatrixAt(0, first);
    mesh.getMatrixAt(1, second);
    expect(first.elements[0]).toBe(0);
    second.elements.forEach((value, index) => expect(value).toBeCloseTo(north.elements[index]));
    hidden.fill(0);
    view.cutaway._updateWallModels(hidden);
    mesh.getMatrixAt(0, first);
    first.elements.forEach((value, index) => expect(value).toBeCloseTo(south.elements[index]));
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test.each(['hearthfold-carpenter-tool-rack', 'hearthfold-herbalist-drying-rack'])(
  'wall-mounted %s follows its wall while free-standing copies remain visible',
  (modelKey) => {
    const view = fixture();
    const geometry = new three.BoxGeometry(1, 1, 0.1);
    const material = new three.MeshBasicMaterial();
    const mesh = new three.InstancedMesh(geometry, material, 2);
    const mounted = new three.Matrix4().makeTranslation(4.5, 1, 8.8);
    const free = new three.Matrix4().makeTranslation(4.5, 1, 8.5);
    mesh.setMatrixAt(0, mounted);
    mesh.setMatrixAt(1, free);
    const pool = {
      _groups: new Map([['decor', { instancedMesh: mesh }]]),
      _metadata: new Map([
        [
          'decor',
          new Map([
            [0, { source: { modelKey, gridX: 4, gridY: 8, gridOffsetY: 0.3 } }],
            [1, { source: { modelKey, gridX: 4, gridY: 8 } }],
          ]),
        ],
      ]),
    };
    try {
      view.cutaway.attachSceneryWallModels(pool);
      const hidden = new Uint8Array(cols * rows);
      hidden[8 * cols + 4] = 1;
      view.cutaway._updateWallModels(hidden);
      const first = new three.Matrix4();
      const second = new three.Matrix4();
      mesh.getMatrixAt(0, first);
      mesh.getMatrixAt(1, second);
      expect(first.elements[0]).toBe(0);
      second.elements.forEach((value, index) => expect(value).toBeCloseTo(free.elements[index]));
      hidden.fill(0);
      view.cutaway._updateWallModels(hidden);
      mesh.getMatrixAt(0, first);
      first.elements.forEach((value, index) => expect(value).toBeCloseTo(mounted.elements[index]));
    } finally {
      view.dispose();
      geometry.dispose();
      material.dispose();
    }
  }
);

test.each(['camera update', 'terrain rebuild', 'height resync'])(
  'an old cave cutaway cannot move a replacement wall during a %s',
  (operation) => {
    const view = fixture();
    const geometry = new three.BoxGeometry(1, 2, 1);
    const material = new three.MeshBasicMaterial();
    const mesh = new three.InstancedMesh(geometry, material, 1);
    const entry = (gridY, angleRadians) => ({
      source: {
        modelKey: 'hearthfold-cave-wall-a-full',
        gridX: 4,
        gridY,
        angleRadians,
      },
      scale: { x: 1, y: 1, z: 1 },
      position: { x: 4.5, y: 0, z: gridY === 7 ? 8 : 1 },
    });
    const originalEntry = entry(7, Math.PI);
    const pool = {
      _groups: new Map([['wall', { instancedMesh: mesh }]]),
      _metadata: new Map([['wall', new Map([[0, originalEntry]])]]),
    };
    const original = new three.Matrix4().makeTranslation(4.5, 0, 8);
    const replacement =
      operation === 'height resync'
        ? new three.Matrix4().makeTranslation(4.5, 1, 8)
        : new three.Matrix4().makeTranslation(4.5, 0, 1);
    mesh.setMatrixAt(0, original);
    try {
      view.cutaway.attachSceneryWallModels(pool);
      view.look(18);
      if (operation === 'height resync') originalEntry.position = { x: 4.5, y: 1, z: 8 };
      else pool._metadata.set('wall', new Map([[0, entry(1, 0)]]));
      mesh.setMatrixAt(0, replacement);
      if (operation === 'camera update') view.look(-9);
      else view.cutaway.restore();
      const actual = new three.Matrix4();
      mesh.getMatrixAt(0, actual);
      expect(actual.elements).toEqual(replacement.elements);
    } finally {
      view.dispose();
      geometry.dispose();
      material.dispose();
    }
  }
);

test.each([
  'hearthfold-cave-wall-opening',
  'hearthfold-cave-wall-opening-cap',
  'hearthfold-cave-wall-opening-aligned',
  'hearthfold-cave-wall-opening-aligned-cap',
])('%s cuts away at the near entrance and remains visible at the far entrance', (modelKey) => {
  const view = fixture({ entrances: true });
  const geometry = new three.BoxGeometry(2, 2, 1);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 2);
  const north = new three.Matrix4().makeTranslation(5, floor * elevationUnit, 1);
  const south = new three.Matrix4().makeTranslation(5, floor * elevationUnit, 8);
  mesh.setMatrixAt(0, north);
  mesh.setMatrixAt(1, south);
  const pool = {
    _groups: new Map([['openings', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'openings',
        new Map([
          [
            0,
            {
              source: {
                modelKey,
                gridX: 4,
                gridY: 1,
                gridOffsetX: 0.5,
                gridOffsetY: -0.5,
                angleRadians: 0,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
          [
            1,
            {
              source: {
                modelKey,
                gridX: 4,
                gridY: 7,
                gridOffsetX: 0.5,
                gridOffsetY: 0.5,
                angleRadians: Math.PI,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  const matrixAt = (index) => {
    const matrix = new three.Matrix4();
    mesh.getMatrixAt(index, matrix);
    return matrix;
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    view.look(-9);
    expect(matrixAt(0).elements[0]).toBe(0);
    matrixAt(1).elements.forEach((value, index) =>
      expect(value).toBeCloseTo(south.elements[index])
    );
    view.look(18);
    matrixAt(0).elements.forEach((value, index) =>
      expect(value).toBeCloseTo(north.elements[index])
    );
    expect(matrixAt(1).elements[0]).toBe(0);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('cutting away one side of a cave corner keeps its other wall visible', () => {
  const view = fixture();
  const geometry = new three.BoxGeometry(2, 2, 2);
  const material = new three.MeshBasicMaterial();
  const vertical = new three.InstancedMesh(geometry, material, 1);
  const horizontal = new three.InstancedMesh(geometry, material, 1);
  const matrix = new three.Matrix4().makeTranslation(1, floor * elevationUnit, 1);
  vertical.setMatrixAt(0, matrix);
  horizontal.setMatrixAt(0, matrix);
  const source = {
    gridX: 1,
    gridY: 1,
    gridOffsetX: -0.5,
    gridOffsetY: -0.5,
    angleRadians: Math.PI / 2,
  };
  const pool = {
    _groups: new Map([
      ['vertical', { instancedMesh: vertical }],
      ['horizontal', { instancedMesh: horizontal }],
    ]),
    _metadata: new Map([
      [
        'vertical',
        new Map([
          [
            0,
            {
              source: { ...source, modelKey: 'hearthfold-cave-wall-corner-inner-x' },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
      [
        'horizontal',
        new Map([
          [
            0,
            {
              source: { ...source, modelKey: 'hearthfold-cave-wall-corner-inner-z' },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[cols] = 1;
    view.cutaway._updateWallModels(hidden);
    const west = new three.Matrix4();
    const north = new three.Matrix4();
    vertical.getMatrixAt(0, west);
    horizontal.getMatrixAt(0, north);
    expect(west.elements[0]).toBe(0);
    north.elements.forEach((value, index) => expect(value).toBeCloseTo(matrix.elements[index]));
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a shared rock cell cuts only the foreground-facing arm of an outer cave corner', () => {
  const view = fixture({ connectedInterior: true });
  const geometry = new three.BoxGeometry(2, 2, 2);
  const material = new three.MeshBasicMaterial();
  const vertical = new three.InstancedMesh(geometry, material, 1);
  const horizontal = new three.InstancedMesh(geometry, material, 1);
  const matrix = new three.Matrix4().makeTranslation(5, floor * elevationUnit, 6);
  vertical.setMatrixAt(0, matrix);
  horizontal.setMatrixAt(0, matrix);
  const source = {
    gridX: 4,
    gridY: 5,
    gridOffsetX: 0.5,
    gridOffsetY: 0.5,
    angleRadians: Math.PI / 2,
  };
  const pool = {
    _groups: new Map([
      ['vertical', { instancedMesh: vertical }],
      ['horizontal', { instancedMesh: horizontal }],
    ]),
    _metadata: new Map([
      [
        'vertical',
        new Map([
          [
            0,
            {
              source: { ...source, modelKey: 'hearthfold-cave-wall-corner-outer-x' },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
      [
        'horizontal',
        new Map([
          [
            0,
            {
              source: { ...source, modelKey: 'hearthfold-cave-wall-corner-outer-z' },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[5 * cols + 4] = 1;
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, 1));
    const near = new three.Matrix4();
    const side = new three.Matrix4();
    horizontal.getMatrixAt(0, near);
    vertical.getMatrixAt(0, side);
    expect(near.elements[0]).toBe(0);
    expect(side.elements[0]).toBe(1);
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, -1));
    horizontal.getMatrixAt(0, near);
    expect(near.elements[0]).toBe(1);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a rock inset in the foreground does not leave a standing corner fragment', () => {
  const view = fixture({ connectedInterior: true });
  const geometry = new three.BoxGeometry(2, 2, 2);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new three.Matrix4().makeTranslation(5, floor * elevationUnit, 6));
  const pool = {
    _groups: new Map([['corner', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'corner',
        new Map([
          [
            0,
            {
              source: {
                modelKey: 'hearthfold-cave-wall-corner-outer-x',
                alignedCaveModules: true,
                gridX: 4,
                gridY: 5,
                gridOffsetX: 0.5,
                gridOffsetY: 0.5,
                angleRadians: Math.PI / 2,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[5 * cols + 4] = 1;
    view.cutaway.floorRays.push([5, 0, 9, 5, -2.4, 4.5]);
    const result = new three.Matrix4();
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, -1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(0);
    view.cutaway.floorRays.length = 0;
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, 1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(1);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a corner overlapping an adjacent foreground rock cell cuts only if it obstructs a floor ray', () => {
  const view = fixture({ connectedInterior: true });
  const geometry = new three.BoxGeometry(3, 2, 2);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new three.Matrix4().makeTranslation(5, floor * elevationUnit, 6));
  const pool = {
    _groups: new Map([['corner', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'corner',
        new Map([
          [
            0,
            {
              source: {
                modelKey: 'hearthfold-cave-wall-corner-outer-x',
                alignedCaveModules: true,
                gridX: 4,
                gridY: 5,
                gridOffsetX: 0.5,
                gridOffsetY: 0.5,
                angleRadians: Math.PI / 2,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[5 * cols + 3] = 1;
    view.cutaway.floorRays.push([3.8, 0, 9, 3.8, -2.4, 4.5]);
    const result = new three.Matrix4();
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, -1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(0);
    view.cutaway.floorRays[0] = [1, 0, 9, 1, -2.4, 4.5];
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, -1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(1);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a partially obscuring foreground wall module does not leave a standing fragment', () => {
  const view = fixture();
  const geometry = new three.BoxGeometry(2, 2, 1);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new three.Matrix4().makeTranslation(4, floor * elevationUnit, 1));
  const pool = {
    _groups: new Map([['wall', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'wall',
        new Map([
          [
            0,
            {
              source: {
                modelKey: 'hearthfold-cave-wall-a-full',
                gridX: 3,
                gridY: 1,
                gridOffsetX: 0.5,
                gridOffsetY: -0.5,
                angleRadians: 0,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[3] = 1;
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, 1));
    const result = new three.Matrix4();
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(0);
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, -1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(1);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a foreground corridor side wall cuts away when viewed along the passage', () => {
  const view = fixture();
  const geometry = new three.BoxGeometry(1, 2, 1);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new three.Matrix4().makeTranslation(1, floor * elevationUnit, 3.5));
  const pool = {
    _groups: new Map([['wall', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'wall',
        new Map([
          [
            0,
            {
              source: {
                modelKey: 'hearthfold-cave-wall-a-recess-right',
                gridX: 1,
                gridY: 3,
                gridOffsetX: -0.5,
                gridOffsetY: -0.5,
                angleRadians: Math.PI / 2,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[3 * cols] = 1;
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, 0, -1));
    const result = new three.Matrix4();
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(0);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('both walls of a foreground cave entrance cut away even when one faces the camera', () => {
  const view = fixture({ entrances: true });
  const geometry = new three.BoxGeometry(1, 2, 1);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  mesh.setMatrixAt(0, new three.Matrix4().makeTranslation(4, floor * elevationUnit, 8.5));
  const pool = {
    _groups: new Map([['wall', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'wall',
        new Map([
          [
            0,
            {
              source: {
                modelKey: 'hearthfold-cave-wall-a-right',
                alignedCaveModules: true,
                gridX: 4,
                gridY: 8,
                gridOffsetX: -0.5,
                gridOffsetY: 0.5,
                angleRadians: Math.PI / 2,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[8 * cols + 3] = 1;
    const result = new three.Matrix4();
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(-1, 0, -1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(0);
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(-1, 0, 1));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(1);
    view.cutaway._updateWallModels(hidden, false, new three.Vector3(0, -1, 0));
    mesh.getMatrixAt(0, result);
    expect(result.elements[0]).toBe(1);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a nearby cutaway cell does not hide a different cave wall section', () => {
  const view = fixture();
  const geometry = new three.BoxGeometry(4, 2, 2);
  const material = new three.MeshBasicMaterial();
  const mesh = new three.InstancedMesh(geometry, material, 1);
  const original = new three.Matrix4().makeTranslation(4, floor * elevationUnit, 1);
  mesh.setMatrixAt(0, original);
  const pool = {
    _groups: new Map([['wall', { instancedMesh: mesh }]]),
    _metadata: new Map([
      [
        'wall',
        new Map([
          [
            0,
            {
              source: {
                modelKey: 'hearthfold-cave-wall-a-relief-1-full',
                gridX: 3,
                gridY: 1,
                gridOffsetX: 0.5,
                gridOffsetY: -0.5,
                angleRadians: 0,
              },
              scale: { x: 1, y: 1, z: 1 },
            },
          ],
        ]),
      ],
    ]),
  };
  try {
    view.cutaway.attachSceneryWallModels(pool);
    const hidden = new Uint8Array(cols * rows);
    hidden[2] = 1;
    view.cutaway._updateWallModels(hidden);
    const current = new three.Matrix4();
    mesh.getMatrixAt(0, current);
    expect(current.elements[0]).toBe(1);
    hidden[3] = 1;
    view.cutaway._updateWallModels(hidden);
    mesh.getMatrixAt(0, current);
    expect(current.elements[0]).toBe(1);
    hidden[4] = 1;
    view.cutaway._updateWallModels(hidden);
    mesh.getMatrixAt(0, current);
    expect(current.elements[0]).toBe(0);
  } finally {
    view.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('floor corners as well as tile centers remain pickable behind the foreground rim', () => {
  const view = fixture();
  try {
    view.look(18);
    const ray = new three.Raycaster();
    for (const x of [1.05, 2.5, 4.5, 6.5, 7.95])
      for (const z of [1.05, 2.5, 4.5, 6.5, 7.95]) {
        const target = new three.Vector3(x, floor * elevationUnit, z);
        const point = target.clone().project(view.camera);
        if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
        ray.setFromCamera(new three.Vector2(point.x, point.y), view.camera);
        expect(ray.intersectObject(view.mesh)[0].point.distanceTo(target)).toBeLessThan(1e-5);
      }
  } finally {
    view.dispose();
  }
});

test('interior terrain remains visible when it obstructs a floor', () => {
  const view = fixture({ interior: true });
  try {
    view.look(18);
    expect(view.hitFloorTarget().point.z).toBeGreaterThan(5);
  } finally {
    view.dispose();
  }
});

test('a boundary-connected partition behind foreground floor remains visible', () => {
  const view = fixture({ connectedInterior: true });
  try {
    view.look(18);
    expect(view.hitFloorTarget().point.z).toBeGreaterThan(5);
  } finally {
    view.dispose();
  }
});

test('raised boundary caps cannot intercept the floor in perspective view', () => {
  const view = fixture({ perspective: true });
  try {
    view.look(18, 13);
    expect(view.hitFloorTarget().point.distanceTo(view.target)).toBeLessThan(1e-5);
  } finally {
    view.dispose();
  }
});

test('constructed interior walls remain visible and physical geometry is unchanged', () => {
  const view = fixture({ volume: true });
  try {
    const before = view.physical.save();
    view.look(18);
    expect(view.hitFloorTarget().point.z).toBeGreaterThan(5);
    expect(view.physical.save()).toEqual(before);
  } finally {
    view.dispose();
  }
});

test('the cutaway also follows terrain provenance in curved volume geometry', () => {
  const view = fixture({ curved: true });
  try {
    view.look(18);
    expect(view.hitFloorTarget().point.distanceTo(view.target)).toBeLessThan(1e-5);
    expect(view.hitWallFromFloor(-1)).toBeDefined();
  } finally {
    view.dispose();
  }
});
