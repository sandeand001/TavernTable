import * as three from 'three';
import { webcrypto } from 'node:crypto';
import TerrainSightMask from '../../../../src/scene/terrain/TerrainSightMask.js';
import {
  applySceneryVisibilityMask,
  buildSceneryVisibilityMask,
} from '../../../../src/scene/terrain/SceneryVisibilityMask.js';
import { encodeBase64 } from '../../../../src/storage/base64.js';

function floor() {
  const geometry = new three.BufferGeometry();
  geometry.setAttribute(
    'position',
    new three.Float32BufferAttribute(
      [5, 0, -10, 5, 0, 10, 15, 0, 10, 5, 0, -10, 15, 0, 10, 15, 0, -10],
      3
    )
  );
  geometry.setAttribute('color', new three.Float32BufferAttribute(Array(18).fill(0.5), 3));
  geometry.setAttribute(
    'constructionMaterial',
    new three.Float32BufferAttribute(Array(6).fill(4), 1)
  );
  geometry.computeVertexNormals();
  return geometry;
}

const walls = [
  { min: { x: 0, y: 0, z: -10 }, max: { x: 1, y: 10, z: -1 } },
  { min: { x: 0, y: 0, z: 1 }, max: { x: 1, y: 10, z: 10 } },
];

function hits(geometry, x, z) {
  const mesh = new three.Mesh(geometry, new three.MeshBasicMaterial({ side: three.DoubleSide }));
  try {
    return new three.Raycaster(new three.Vector3(x, 5, z), new three.Vector3(0, -1, 0))
      .intersectObject(mesh)
      .map((hit) => hit.point.toArray());
  } finally {
    mesh.material.dispose();
  }
}

test('a doorway clips large floor triangles to the real eye-to-aperture sight cone', () => {
  const source = floor();
  const mask = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: walls,
  });
  const visible = mask.apply(source);
  try {
    expect(hits(visible, 10, 0).length).toBeGreaterThan(0);
    expect(hits(visible, 10, 5)).toHaveLength(0);
    expect(hits(visible, 10, -5)).toHaveLength(0);
    expect(hits(visible, 10, 2.4).length).toBeGreaterThan(0);
    expect(hits(visible, 10, 2.6)).toHaveLength(0);
    expect([...new Set(visible.getAttribute('constructionMaterial').array)]).toEqual([4]);
    expect([...new Set(visible.getAttribute('color').array)]).toEqual([0.5]);
    expect(Array.from(visible.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    expect(visible.getAttribute('position').count % 3).toBe(0);
  } finally {
    source.dispose();
    visible.dispose();
  }
});

test('closing the doorway removes every hidden-room triangle, not just its center samples', () => {
  const source = floor();
  const visible = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: [...walls, { min: { x: 0.4, y: 0, z: -1 }, max: { x: 0.6, y: 8, z: 1 } }],
  }).apply(source);
  try {
    expect(visible.getAttribute('position').count).toBe(0);
  } finally {
    source.dispose();
    visible.dispose();
  }
});

test('a fully hidden courtyard face stops the sight query at the blocking wall', () => {
  const source = new three.BufferGeometry();
  source.setAttribute(
    'position',
    new three.Float32BufferAttribute([-1, 0, 95, 0, 0, 99, 1, 0, 95], 3)
  );
  const mask = new TerrainSightMask({
    three,
    observerFeet: { x: 0, y: 0, z: 0 },
    obstacles: [
      { min: { x: -5, y: 0, z: 1 }, max: { x: 5, y: 10, z: 2 } },
      { min: { x: -5, y: 0, z: 100 }, max: { x: 5, y: 10, z: 101 } },
    ],
  });
  const rows = jest.spyOn(mask.index, 'inBounds');
  const visible = mask.apply(source);
  try {
    expect(visible.getAttribute('position').count).toBe(0);
    expect(rows).toHaveBeenCalledTimes(1);
  } finally {
    rows.mockRestore();
    source.dispose();
    visible.dispose();
  }
});

test('a zero-thickness scenery blocker still occludes sight without failing the view', () => {
  const source = floor();
  const plane = { min: { x: 0.5, y: 0, z: -1 }, max: { x: 0.5, y: 8, z: 1 } };
  const visible = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: [plane],
  }).apply(source);
  try {
    expect(hits(visible, 10, 0)).toHaveLength(0);
    expect(hits(visible, 10, 4).length).toBeGreaterThan(0);
  } finally {
    source.dispose();
    visible.dispose();
  }
});

test('a shared sight mask updates blockers without retaining stale shadows', () => {
  const source = floor();
  const door = { min: { x: 0.4, y: 0, z: -1 }, max: { x: 0.6, y: 8, z: 1 } };
  const mask = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: walls,
  });
  const first = mask.apply(source);
  mask.setObstacles([...walls, door], { preserveShadows: true });
  const closed = mask.apply(source);
  door.min.z = 20;
  door.max.z = 22;
  mask.setObstacles([...walls, door]);
  const reopened = mask.apply(source);
  try {
    expect(hits(first, 10, 0).length).toBeGreaterThan(0);
    expect(hits(closed, 10, 0)).toHaveLength(0);
    expect(hits(reopened, 10, 0).length).toBeGreaterThan(0);
  } finally {
    source.dispose();
    first.dispose();
    closed.dispose();
    reopened.dispose();
  }
});

test('surface masking keeps map rotation, render scale and outward normals', () => {
  const source = floor();
  const toView = new three.Matrix4().makeRotationY(Math.PI / 2);
  toView.scale(new three.Vector3(0.4, 0.4, 0.4));
  const visible = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: walls,
  }).apply(source, { toView });
  try {
    expect(hits(visible, 0, -4).length).toBeGreaterThan(0);
    expect(hits(visible, 2, -4)).toHaveLength(0);
    expect([...new Set(visible.getAttribute('normal').array)]).toEqual([0, 1]);
  } finally {
    source.dispose();
    visible.dispose();
  }
});

test('floor cuts interpolate attributes at crossings without slicing every original vertex', () => {
  const source = floor();
  const positions = source.getAttribute('position');
  const uv = [];
  for (let i = 0; i < positions.count; i++) uv.push(positions.getX(i) / 5, positions.getZ(i) / 10);
  source.setAttribute('uv', new three.Float32BufferAttribute(uv, 2));
  const copies = jest.spyOn(source.getAttribute('uv').array, 'slice');
  const mask = new TerrainSightMask({ three, unrestricted: true });
  const options = {
    toCampaign: new three.Matrix4().makeTranslation(3, 0, 0),
    excludeSolids: [{ min: { x: 0, y: -1, z: -20 }, max: { x: 13, y: 1, z: 20 } }],
    excludeSolidsForTriangle: (start) => start === 0,
  };
  const result = mask.apply(source, options);
  try {
    const points = result.getAttribute('position');
    const coords = result.getAttribute('uv');
    expect(points.count).toBe(6);
    expect(points.getX(0)).toBeCloseTo(10, 3);
    for (let i = 0; i < points.count; i++) {
      expect(coords.getX(i)).toBeCloseTo(points.getX(i) / 5);
      expect(coords.getY(i)).toBeCloseTo(points.getZ(i) / 10);
    }
    expect([...coords.array.subarray(6)]).toEqual(uv.slice(6));
    expect(copies).not.toHaveBeenCalled();
    expect(() => mask.apply(source, { ...options, maxTriangles: 1 })).toThrow(/too complex/);
  } finally {
    copies.mockRestore();
    result.dispose();
    source.dispose();
  }
});

test('room-boundary clipping trims existing faces without creating vertical cap faces', () => {
  const source = floor();
  const visible = new TerrainSightMask({ three, unrestricted: true }).apply(source, {
    excludeSolids: [
      {
        min: { x: -100, y: -1, z: -100 },
        max: { x: 10, y: 100, z: 100 },
      },
    ],
  });
  try {
    expect(hits(visible, 7, 0)).toHaveLength(0);
    expect(hits(visible, 12, 0).length).toBeGreaterThan(0);
    expect([...new Set(visible.getAttribute('normal').array)]).toEqual([0, 1]);
  } finally {
    source.dispose();
    visible.dispose();
  }
});

test('visibility planes clip actual triangles without exposing geometry outside the beam', () => {
  const source = floor();
  const visible = new TerrainSightMask({ three, unrestricted: true }).apply(source, {
    clipPlanes: [
      { normal: { x: -1, y: 0, z: 0 }, distance: -10 },
      { normal: { x: 0, y: 0, z: 1 }, distance: 3 },
    ],
  });

  try {
    expect(hits(visible, 7, 0)).toHaveLength(0);
    expect(hits(visible, 12, 0).length).toBeGreaterThan(0);
    expect(hits(visible, 12, 5)).toHaveLength(0);
    expect([...new Set(visible.getAttribute('normal').array)]).toEqual([0, 1]);
  } finally {
    source.dispose();
    visible.dispose();
  }
});

test('whole-model visibility rejects even a narrow hidden interior and ignores only its own blocker', () => {
  const box = { min: { x: 10, y: 2, z: -0.5 }, max: { x: 11, y: 3, z: 0.5 } };
  const self = { min: { x: 10.1, y: 2.1, z: -0.2 }, max: { x: 10.9, y: 2.9, z: 0.2 } };
  const mask = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: [...walls, self],
  });
  expect(mask.isBoxFullyVisible(box, { ignoreSolid: self })).toBe(true);
  expect(mask.isBoxFullyVisible(box)).toBe(false);
  expect(mask.maySeeBox(box, { ignoreSolid: self })).toBe(true);
  const middle = { min: { x: 0.25, y: 2, z: -0.05 }, max: { x: 0.75, y: 5, z: 0.05 } };
  mask.setObstacles([...walls, self, middle]);
  expect(mask.isBoxFullyVisible(box, { ignoreSolid: self })).toBe(false);
  expect(mask.maySeeBox(box, { ignoreSolid: self })).toBe(true);
  mask.setObstacles(walls);
  expect(
    mask.isBoxFullyVisible(box, {
      clipPlanes: [{ normal: { x: 0, y: 0, z: 1 }, distance: 0.25 }],
    })
  ).toBe(false);
  expect(
    mask.maySeeBox(box, {
      clipPlanes: [{ normal: { x: 0, y: 0, z: 1 }, distance: -1 }],
    })
  ).toBe(false);
});

test('a partial scenery mask reconstructs only visible model surfaces without publishing vertices', async () => {
  const source = floor();
  source.setAttribute(
    'uv',
    new three.Float32BufferAttribute([0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0], 2)
  );
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const sight = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: walls,
  });
  let visible;
  try {
    const { mask } = await buildSceneryVisibilityMask({
      three,
      geometry: source,
      material,
      sight,
      crypto: webcrypto,
    });
    expect(Object.keys(mask).sort()).toEqual([
      'barycentric',
      'geometryKey',
      'materials',
      'triangles',
    ]);
    expect(mask.geometryKey).toMatch(/^[a-f0-9]{64}$/);
    visible = await applySceneryVisibilityMask({
      three,
      geometry: source,
      material,
      mask,
      crypto: webcrypto,
    });
    expect(hits(visible, 10, 0).length).toBeGreaterThan(0);
    expect(hits(visible, 10, 2.4).length).toBeGreaterThan(0);
    expect(hits(visible, 10, 2.6)).toHaveLength(0);
    expect(hits(visible, 10, -5)).toHaveLength(0);
    expect(visible.getAttribute('uv').count).toBe(visible.getAttribute('position').count);

    const changed = source.clone();
    changed.getAttribute('position').setX(0, 5.25);
    await expect(
      applySceneryVisibilityMask({ three, geometry: changed, material, mask, crypto: webcrypto })
    ).rejects.toThrow(/model.*changed/i);
    changed.dispose();
    const indices = new Float32Array([999]);
    await expect(
      applySceneryVisibilityMask({
        three,
        geometry: source,
        material,
        mask: { ...mask, triangles: encodeBase64(new Uint8Array(indices.buffer)) },
        crypto: webcrypto,
      })
    ).rejects.toThrow(/mask/i);
  } finally {
    source.dispose();
    visible?.dispose();
    material.dispose();
  }
});

test('partial scenery ignores only its own verified blocker and never reveals fully hidden models', async () => {
  const source = floor();
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const self = { min: { x: 5.1, y: 0, z: -0.1 }, max: { x: 5.5, y: 5, z: 0.1 } };
  const door = { min: { x: 0.4, y: 0, z: -1 }, max: { x: 0.6, y: 8, z: 1 } };
  const sight = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: [...walls, self],
  });
  const geometries = [];
  try {
    for (const ignoreSolid of [null, self]) {
      const { mask } = await buildSceneryVisibilityMask({
        three,
        geometry: source,
        material,
        sight,
        ignoreSolid,
        crypto: webcrypto,
      });
      geometries.push(
        await applySceneryVisibilityMask({
          three,
          geometry: source,
          material,
          mask,
          crypto: webcrypto,
        })
      );
    }
    expect(hits(geometries[0], 10, 0)).toHaveLength(0);
    expect(hits(geometries[1], 10, 0).length).toBeGreaterThan(0);
    sight.setObstacles([...walls, self, door]);
    expect(
      await buildSceneryVisibilityMask({
        three,
        geometry: source,
        material,
        sight,
        ignoreSolid: self,
        crypto: webcrypto,
      })
    ).toBeNull();
  } finally {
    source.dispose();
    material.dispose();
    geometries.forEach((geometry) => geometry.dispose());
  }
});

test('partial scenery preserves indexed material groups and omits invisible surfaces', async () => {
  const source = floor();
  source.setIndex([0, 1, 2, 3, 4, 5]);
  source.addGroup(0, 3, 0);
  source.addGroup(3, 3, 1);
  const materials = [
    new three.MeshBasicMaterial({ side: three.DoubleSide }),
    new three.MeshBasicMaterial({ side: three.DoubleSide, transparent: true, opacity: 0 }),
  ];
  const sight = new TerrainSightMask({
    three,
    observerFeet: { x: -5, y: 0, z: 0 },
    obstacles: walls,
  });
  let visible;
  try {
    const { mask } = await buildSceneryVisibilityMask({
      three,
      geometry: source,
      material: materials,
      sight,
      crypto: webcrypto,
    });
    visible = await applySceneryVisibilityMask({
      three,
      geometry: source,
      material: materials,
      mask,
      crypto: webcrypto,
    });
    expect(visible.groups.every((group) => group.materialIndex === 0)).toBe(true);
    expect(hits(visible, 8, 1).length).toBeGreaterThan(0);
    expect(hits(visible, 12, -1)).toHaveLength(0);
  } finally {
    source.dispose();
    visible?.dispose();
    materials.forEach((material) => material.dispose());
  }
});

test('a clipped transparent vertex-color surface is not identified when its visible part is discarded', async () => {
  const source = new three.BufferGeometry();
  source.setAttribute(
    'position',
    new three.Float32BufferAttribute([10, 0, -5, 10, 0, 5, 15, 0, 5], 3)
  );
  source.setAttribute(
    'color',
    new three.Float32BufferAttribute([1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1], 4)
  );
  const material = new three.MeshBasicMaterial({
    side: three.DoubleSide,
    vertexColors: true,
    transparent: true,
    alphaTest: 0.9,
  });
  const sight = new TerrainSightMask({ three, unrestricted: true });
  try {
    expect(
      await buildSceneryVisibilityMask({
        three,
        geometry: source,
        material,
        sight,
        clipPlanes: [{ normal: { x: 0, y: 0, z: 1 }, distance: -4 }],
        crypto: webcrypto,
      })
    ).toBeNull();
  } finally {
    source.dispose();
    material.dispose();
  }
});

test('a texture alpha map reveals only fragments containing visible color and alpha', async () => {
  const source = new three.BufferGeometry();
  source.setAttribute('position', new three.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  source.setAttribute('uv', new three.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  const image = {};
  Object.defineProperty(image, 'sceneryGreen', {
    value: {
      width: 2,
      height: 2,
      minimum: 0,
      maximum: 1,
      values: new Uint8Array([0, 0, 255, 255]),
    },
  });
  const alphaMap = new three.Texture(image);
  alphaMap.flipY = false;
  const material = new three.MeshBasicMaterial({
    side: three.DoubleSide,
    transparent: true,
    alphaTest: 0.1,
    alphaMap,
  });
  const options = {
    three,
    geometry: source,
    material,
    sight: new TerrainSightMask({ three, unrestricted: true }),
    crypto: webcrypto,
  };
  try {
    expect(
      await buildSceneryVisibilityMask({
        ...options,
        clipPlanes: [{ normal: { x: 0, y: 1, z: 0 }, distance: 0.2 }],
      })
    ).toBeNull();
    expect(
      await buildSceneryVisibilityMask({
        ...options,
        clipPlanes: [{ normal: { x: 0, y: -1, z: 0 }, distance: -0.75 }],
      })
    ).not.toBeNull();
  } finally {
    source.dispose();
    alphaMap.dispose();
    material.dispose();
  }
});
