import * as three from 'three';
import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import { TerrainVolumeMeshBuilder } from '../../../../src/scene/terrain/TerrainVolumeMeshBuilder.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { createInteriorExteriorWalls } from '../../../../src/campaigns/InteriorExteriorWalls.js';
import { buildExteriorCavernWallGeometry } from '../../../../src/scene/terrain/ExteriorCavernWallView.js';
import {
  clipHearthfoldCaveWallFace,
  hearthfoldCaveWallCovered,
  hearthfoldCaveWallCoverage,
  hearthfoldCaveOpeningSides,
  hearthfoldCaveGripVisualStandOff,
  matchingHearthfoldCaveOpening,
} from '../../../../src/scene/terrain/HearthfoldCaveWalls.js';

const wall = {
  modelKey: 'hearthfold-cave-wall-a',
  gridX: 3,
  gridY: 4,
  gridOffsetX: 0.5,
  gridOffsetY: -0.5,
  angleRadians: 0,
  persistedScale: { x: 1, y: 2, z: 1 },
};

test.each([
  { normal: { x: 0, z: 1 }, angle: 0, gridX: 10, gridY: 19, x: 10.5, z: 19 },
  { normal: { x: 0, z: -1 }, angle: Math.PI, gridX: 10, gridY: 18, x: 10.5, z: 19 },
  { normal: { x: 1, z: 0 }, angle: Math.PI / 2, gridX: 19, gridY: 10, x: 19, z: 10.5 },
  { normal: { x: -1, z: 0 }, angle: -Math.PI / 2, gridX: 18, gridY: 10, x: 19, z: 10.5 },
])('the straight cave ledge has a face-specific climbing stand-off: $normal', (face) => {
  const geometry = new three.BoxGeometry(2, 2, 1);
  const entry = {
    source: {
      modelKey: 'hearthfold-cave-ledge-straight-full',
      generatedBiome: true,
      gridX: face.gridX,
      gridY: face.gridY,
      angleRadians: face.angle,
    },
    position: { x: face.x, y: 0, z: face.z },
    scale: { x: 1, y: 1, z: 1 },
  };
  const pool = {
    _metadata: new Map([['ledge', new Map([[0, entry]])]]),
    _groups: new Map([['ledge', { instancedMesh: { geometry } }]]),
  };
  const grip = {
    pointFeet: { x: face.x * 5, y: 2.5, z: face.z * 5 },
    normal: { ...face.normal, y: 0 },
    offsetFeet: 0.5,
  };
  try {
    const standOff = hearthfoldCaveGripVisualStandOff(pool, grip, { y: -0.5 }, 1);
    expect(standOff).toBeGreaterThan(0.5);
    delete entry.source.generatedBiome;
    expect(hearthfoldCaveGripVisualStandOff(pool, grip, { y: -0.5 }, 1)).toBe(standOff);
    for (const part of ['left', 'right']) {
      entry.source.modelKey = `hearthfold-cave-ledge-straight-${part}`;
      expect(hearthfoldCaveGripVisualStandOff(pool, grip, { y: -0.5 }, 1)).toBe(standOff);
    }
    entry.source.modelKey = 'hearthfold-cave-ledge-straight-full';
    const along = face.normal.x ? 'z' : 'x';
    expect(
      hearthfoldCaveGripVisualStandOff(
        pool,
        { ...grip, pointFeet: { ...grip.pointFeet, [along]: grip.pointFeet[along] + 10 } },
        { y: -0.5 },
        1
      )
    ).toBe(0);
    expect(
      hearthfoldCaveGripVisualStandOff(
        pool,
        { ...grip, normal: { x: -face.normal.x, y: 0, z: -face.normal.z } },
        { y: -0.5 },
        1
      )
    ).toBe(0);
    expect(hearthfoldCaveGripVisualStandOff(pool, grip, { y: 5 }, 1)).toBe(0);
  } finally {
    geometry.dispose();
  }
});

test('other cave wall and ledge-corner models keep their existing climbing placement', () => {
  const geometry = new three.BoxGeometry(2, 2, 1);
  const source = {
    generatedBiome: true,
    gridX: 10,
    gridY: 18,
    angleRadians: Math.PI,
  };
  const entry = { source, position: { x: 11, y: 0, z: 19 }, scale: { x: 1, y: 1, z: 1 } };
  const pool = {
    _metadata: new Map([['wall', new Map([[0, entry]])]]),
    _groups: new Map([['wall', { instancedMesh: { geometry } }]]),
  };
  const grip = {
    pointFeet: { x: 52.5, y: 2.5, z: 95 },
    normal: { x: 0, y: 0, z: -1 },
    offsetFeet: 0.5,
  };
  try {
    for (const modelKey of ['hearthfold-cave-wall-a-full', 'hearthfold-cave-ledge-corner-x']) {
      source.modelKey = modelKey;
      expect(hearthfoldCaveGripVisualStandOff(pool, grip, { y: -0.5 }, 1)).toBe(0);
    }
  } finally {
    geometry.dispose();
  }
});

test('cave tiles replace only the matching terrain wall faces', () => {
  const coverage = hearthfoldCaveWallCoverage([wall], 1);
  const terrain = { id: 'terrain' };
  const face = [
    [15, 0, 20],
    [30, 0, 20],
    [30, 10, 20],
    [15, 10, 20],
  ];
  const remaining = clipHearthfoldCaveWallFace(coverage, terrain, face);
  expect(remaining).toHaveLength(1);
  expect(Math.min(...remaining[0].map(({ x }) => x))).toBeCloseTo(25);
  expect(Math.max(...remaining[0].map(({ x }) => x))).toBeCloseTo(30);
  expect(clipHearthfoldCaveWallFace(coverage, { id: 'authored-wall' }, face)).toEqual([face]);
  const floor = [
    [15, 0, 20],
    [25, 0, 20],
    [25, 0, 25],
    [15, 0, 25],
  ];
  expect(clipHearthfoldCaveWallFace(coverage, terrain, floor)).toEqual([floor]);
});

test('a modular cavern hides only the old outer cliff faces, not its floor or authored walls', () => {
  const coverage = hearthfoldCaveWallCoverage([wall], 1);
  const outer = [
    [0, -10, 10],
    [0, -10, 15],
    [0, 10, 15],
    [0, 10, 10],
  ];
  const bounds = { widthFeet: 125, depthFeet: 125 };
  expect(clipHearthfoldCaveWallFace(coverage, { id: 'terrain' }, outer, bounds)).toEqual([]);
  expect(clipHearthfoldCaveWallFace(coverage, { id: 'authored-wall' }, outer, bounds)).toEqual([
    outer,
  ]);
  expect(clipHearthfoldCaveWallFace(new Set(), { id: 'terrain' }, outer, bounds)).toEqual([outer]);
  const floor = [
    [0, -10, 10],
    [5, -10, 10],
    [5, -10, 15],
    [0, -10, 15],
  ];
  expect(clipHearthfoldCaveWallFace(coverage, { id: 'terrain' }, floor, bounds)).toEqual([floor]);
});

test('only generated cave entrance collision faces are replaced by authored models', () => {
  const coverage = hearthfoldCaveWallCoverage([wall], 1);
  const face = [
    [15, 0, 20],
    [20, 0, 20],
    [20, 10, 20],
    [15, 10, 20],
  ];
  const opening = { id: 'generated-hearthfold-cave-opening-north-lintel', source: 'generated' };
  expect(clipHearthfoldCaveWallFace(coverage, opening, face)).toEqual([face]);
  expect(clipHearthfoldCaveWallFace(coverage, opening, face, null, new Set(['north']))).toEqual([]);
  expect(clipHearthfoldCaveWallFace(coverage, opening, face, null, new Set(['east']))).toEqual([
    face,
  ]);
  expect(clipHearthfoldCaveWallFace(new Set(), opening, face)).toEqual([face]);
  expect(clipHearthfoldCaveWallFace(coverage, { ...opening, source: 'manual' }, face)).toEqual([
    face,
  ]);
});

test('a moved or missing cave doorway cannot hide its physical collision frame', () => {
  const volumes = new Map([
    [
      'generated-hearthfold-cave-opening-north-lintel',
      {
        source: 'generated',
        bounds: { min: { x: 61.75, y: -4.9, z: 0 }, max: { x: 68.25, y: 18, z: 5 } },
      },
    ],
    [
      'generated-hearthfold-cave-opening-north-left',
      {
        source: 'generated',
        bounds: { min: { x: 60, y: -12, z: 0 }, max: { x: 61.75, y: 18, z: 5 } },
      },
    ],
  ]);
  const geometry = { getVolume: (id) => volumes.get(id) };
  const entry = {
    source: {
      modelKey: 'hearthfold-cave-wall-opening-aligned',
      alignedCaveModules: true,
      angleRadians: 0,
    },
    position: { x: 13, y: -2.4, z: 1 },
    scale: { x: 1, y: 1, z: 1 },
  };
  expect(matchingHearthfoldCaveOpening(entry, geometry, 1)).toEqual({
    side: 'north',
    storey: 0,
    storeys: 3,
  });
  const cap = (y) => ({
    ...entry,
    source: { ...entry.source, modelKey: 'hearthfold-cave-wall-opening-aligned-cap' },
    position: { ...entry.position, y },
  });
  expect(hearthfoldCaveOpeningSides([entry, cap(-0.4), cap(1.6)], geometry, 1)).toEqual(
    new Set(['north'])
  );
  expect(hearthfoldCaveOpeningSides([entry, cap(1.6)], geometry, 1)).toEqual(new Set());
  expect(
    matchingHearthfoldCaveOpening({ ...entry, position: { ...entry.position, x: 14 } }, geometry, 1)
  ).toBeNull();
  volumes.delete('generated-hearthfold-cave-opening-north-left');
  expect(matchingHearthfoldCaveOpening(entry, geometry, 1)).toBeNull();
});

test('raised cave geometry does not expose internal cliff faces between solid rock cells', () => {
  const engine = new TerrainEngine(25, 25);
  engine.configureGeometryScale(1.5);
  engine.generateBiomeElevation('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  expect(engine.getHeightAt(3, 24)).toBeGreaterThan(-5);
  expect(engine.getHeightAt(4, 24)).toBeGreaterThan(-5);
  const geometry = new TerrainVolumeMeshBuilder().build({
    geometry: engine.geometry,
    three,
    worldUnitsPerFoot: 0.2,
  });
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const mesh = new three.Mesh(geometry, material);
  const ray = new three.Raycaster(
    new three.Vector3(3.5, -0.6, 24.6),
    new three.Vector3(1, 0, 0),
    0,
    0.9
  );
  try {
    expect(ray.intersectObject(mesh)).toHaveLength(0);
  } finally {
    geometry.dispose();
    material.dispose();
  }
});

test('full, partial, and corner modules replace exactly their covered wall edges', () => {
  const tile = (modelKey, gridX, gridY, gridOffsetX, gridOffsetY) => ({
    modelKey,
    gridX,
    gridY,
    gridOffsetX,
    gridOffsetY,
    angleRadians: 0,
    persistedScale: { x: 1, y: 1, z: 1 },
  });
  const coverage = hearthfoldCaveWallCoverage(
    [
      tile('hearthfold-cave-wall-a-left', 2, 4, 0.5, -0.5),
      tile('hearthfold-cave-wall-a-right', 3, 4, -0.5, -0.5),
      tile('hearthfold-cave-wall-b-relief-3-full', 4, 4, 0.5, -0.5),
      tile('hearthfold-cave-wall-corner-inner', 6, 4, 0.5, -0.5),
    ],
    1
  );
  expect([...coverage].sort()).toEqual(['h:2:4', 'h:3:4', 'h:4:4', 'h:5:4', 'h:6:4', 'v:7:4']);
});

test('a tiled heightfield wall is removed visually without removing its floor or adjacent wall', () => {
  const coverage = hearthfoldCaveWallCoverage(
    [{ ...wall, gridX: 0, gridY: 1, persistedScale: { x: 0.5, y: 1, z: 1 } }],
    1
  );
  const builder = new TerrainMeshBuilder({
    tileWorldSize: 1,
    elevationUnit: 1,
    forceAdvanced: true,
  });
  const geometry = builder.build({
    cols: 2,
    rows: 2,
    getHeight: (_x, z) => (z === 0 ? 2 : 0),
    three,
    getWallVisible: (x, z, side) => !hearthfoldCaveWallCovered(coverage, x, z, side),
  });

  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const mesh = new three.Mesh(geometry, material);
  const ray = (x) =>
    new three.Raycaster(
      new three.Vector3(x, 1, 1.5),
      new three.Vector3(0, 0, -1),
      0,
      0.75
    ).intersectObject(mesh);
  try {
    expect(ray(0.5)).toHaveLength(0);
    expect(ray(1.5).length).toBeGreaterThan(0);
  } finally {
    geometry.dispose();
    material.dispose();
  }
});

test('exterior room rock uses the same unpadded wall coverage as the cave tiles', () => {
  const map = {
    id: 'room',
    grid: {
      cols: 4,
      rows: 4,
      tileWorldSize: 1,
      exteriorWalls: true,
      interiorMask: Array.from({ length: 4 }, () => Array(4).fill(true)),
    },
    terrain: {
      biome: 'cavern',
      seed: 42,
      worldElevationUnit: 0.3,
      cavern: { version: 14 },
      heights: Array.from({ length: 4 }, () => Array(4).fill(-8)),
    },
  };
  const shell = createInteriorExteriorWalls(map, []);
  const world = { getExteriorInteriorWalls: () => shell };
  const coverage = hearthfoldCaveWallCoverage(
    [{ ...wall, gridX: 1, gridY: 0, persistedScale: { x: 0.5, y: 1, z: 1 } }],
    1
  );
  const original = buildExteriorCavernWallGeometry({ world, map, three });
  const replaced = buildExteriorCavernWallGeometry({
    world,
    map,
    three,
    clipWallFace: (source, points) => clipHearthfoldCaveWallFace(coverage, source, points),
  });
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const ray = new three.Raycaster(
    new three.Vector3(1.5, -1, 0.5),
    new three.Vector3(0, 0, -1),
    0,
    0.75
  );
  try {
    expect(ray.intersectObject(new three.Mesh(original, material)).length).toBeGreaterThan(0);
    expect(ray.intersectObject(new three.Mesh(replaced, material))).toHaveLength(0);
  } finally {
    original.dispose();
    replaced.dispose();
    material.dispose();
  }
});
