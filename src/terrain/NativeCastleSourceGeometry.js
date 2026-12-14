const ATTRIBUTE_NAMES = new Set(['position', 'normal', 'uv', 'uv1', 'color', 'tangent']);
const finiteArray = (value) =>
  Array.isArray(value) && value.every((number) => Number.isFinite(number));
const fail = (message) => {
  throw new Error(`Native castle source geometry ${message}`);
};

function protectedOriginal(node) {
  for (let parent = node; parent; parent = parent.parent)
    if (typeof parent.userData?.sourceAsset === 'string') return true;
  return false;
}

function materialData(material) {
  if (!material?.color?.getHex) fail('requires a supported architectural surface material');
  return {
    name: material.name,
    color: material.color.getHex(),
    side: material.side,
    opacity: material.opacity,
    transparent: material.transparent,
    ...(Number.isFinite(material.roughness) ? { roughness: material.roughness } : {}),
    ...(Number.isFinite(material.metalness) ? { metalness: material.metalness } : {}),
  };
}

export function captureNativeCastleGeometry(root) {
  if (!root?.traverse || !root.updateWorldMatrix)
    fail('capture requires the actual composed source object');
  root.updateWorldMatrix(true, true);
  const snapshots = [];
  root.traverse((node) => {
    if (!node.isMesh || protectedOriginal(node)) return;
    const geometry = node.geometry;
    if (!geometry?.getAttribute('position') || geometry.morphAttributes?.position?.length)
      fail('requires static, positioned architectural meshes');
    const attributes = Object.fromEntries(
      Object.entries(geometry.attributes).map(([name, attribute]) => {
        if (!ATTRIBUTE_NAMES.has(name) || attribute.isInterleavedBufferAttribute)
          fail(`contains an unsupported architectural attribute: ${name}`);
        return [
          name,
          {
            itemSize: attribute.itemSize,
            normalized: attribute.normalized,
            array: Array.from(attribute.array),
          },
        ];
      })
    );
    const parameters = geometry.parameters ?? {};
    const numericParameters = Object.fromEntries(
      [
        ['depth', parameters.options?.depth],
        ...[
          'radius',
          'radiusTop',
          'radiusBottom',
          'height',
          'radialSegments',
          'tubularSegments',
          'widthSegments',
          'heightSegments',
        ].map((name) => [name, parameters[name]]),
      ].filter(([, value]) => Number.isFinite(value))
    );
    const snapshot = {
      version: 1,
      geometryType: geometry.type,
      parameters: numericParameters,
      attributes,
      index: geometry.index
        ? Array.from(geometry.index.array)
        : Array.from({ length: geometry.getAttribute('position').count }, (_, index) => index),
      groups: geometry.groups.map(({ start, count, materialIndex }) => ({
        start,
        count,
        materialIndex,
      })),
      matrixWorld: node.matrixWorld.toArray(),
      materialArray: Array.isArray(node.material),
      materials: (Array.isArray(node.material) ? node.material : [node.material]).map(materialData),
    };
    validateSnapshot(snapshot);
    snapshots.push(snapshot);
  });
  return snapshots;
}

function validateSnapshot(snapshot) {
  const position = snapshot?.attributes?.position;
  if (
    snapshot?.version !== 1 ||
    typeof snapshot.geometryType !== 'string' ||
    position?.itemSize !== 3 ||
    !finiteArray(position.array) ||
    !position.array.length ||
    position.array.length > 3000000 ||
    position.array.length % 3 ||
    !finiteArray(snapshot.matrixWorld) ||
    snapshot.matrixWorld.length !== 16 ||
    !Array.isArray(snapshot.index) ||
    !snapshot.index.length ||
    snapshot.index.length % 3 ||
    snapshot.index.some(
      (index) => !Number.isInteger(index) || index < 0 || index >= position.array.length / 3
    ) ||
    !Array.isArray(snapshot.materials) ||
    !snapshot.materials.length ||
    snapshot.materials.length > 32 ||
    typeof snapshot.materialArray !== 'boolean'
  )
    fail('has invalid positions, transform, materials or triangle indices');
  const count = position.array.length / 3;
  for (const [name, attribute] of Object.entries(snapshot.attributes))
    if (
      !ATTRIBUTE_NAMES.has(name) ||
      !Number.isInteger(attribute.itemSize) ||
      attribute.itemSize < 1 ||
      attribute.itemSize > 4 ||
      typeof attribute.normalized !== 'boolean' ||
      !finiteArray(attribute.array) ||
      attribute.array.length !== count * attribute.itemSize
    )
      fail(`has an invalid ${name} attribute`);
  if (
    !Array.isArray(snapshot.groups) ||
    snapshot.groups.some(
      ({ start, count, materialIndex }) =>
        !Number.isInteger(start) ||
        start < 0 ||
        !Number.isInteger(count) ||
        count < 0 ||
        start % 3 ||
        count % 3 ||
        start + count > snapshot.index.length ||
        !Number.isInteger(materialIndex) ||
        materialIndex < 0 ||
        (snapshot.materialArray && materialIndex >= snapshot.materials.length)
    )
  )
    fail('has invalid architectural material groups');
  for (const material of snapshot.materials)
    if (
      !Number.isInteger(material.color) ||
      material.color < 0 ||
      material.color > 0xffffff ||
      ![0, 1, 2].includes(material.side) ||
      !Number.isFinite(material.opacity) ||
      material.opacity < 0 ||
      material.opacity > 1 ||
      typeof material.transparent !== 'boolean'
    )
      fail('has an invalid architectural material');
}

export function compactNativeCastleGeometry(snapshots) {
  const geometries = [],
    instances = [],
    indices = new Map();
  for (const snapshot of snapshots) {
    validateSnapshot(snapshot);
    const { matrixWorld, materials, materialArray, ...geometry } = snapshot;
    const key = JSON.stringify(geometry);
    let index = indices.get(key);
    if (index === undefined) {
      index = geometries.length;
      indices.set(key, index);
      geometries.push(geometry);
    }
    instances.push({ version: 1, geometryIndex: index, matrixWorld, materials, materialArray });
  }
  return { geometries, instances };
}

export function restoreNativeCastleGeometry(three, snapshot, geometries) {
  if (snapshot?.geometryIndex !== undefined) {
    const index = snapshot.geometryIndex;
    if (
      snapshot.version !== 1 ||
      !Array.isArray(geometries) ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= geometries.length
    )
      fail('has an invalid shared architectural geometry reference');
    snapshot = {
      ...geometries[index],
      matrixWorld: snapshot.matrixWorld,
      materials: snapshot.materials,
      materialArray: snapshot.materialArray,
    };
  }
  validateSnapshot(snapshot);
  const geometry = new three.BufferGeometry();
  for (const [name, attribute] of Object.entries(snapshot.attributes))
    geometry.setAttribute(
      name,
      new three.Float32BufferAttribute(attribute.array, attribute.itemSize, attribute.normalized)
    );
  geometry.setIndex(snapshot.index);
  for (const { start, count, materialIndex } of snapshot.groups)
    geometry.addGroup(start, count, materialIndex);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const materials = snapshot.materials.map(
    ({ name, ...properties }) => new three.MeshStandardMaterial({ ...properties, name })
  );
  const mesh = new three.Mesh(geometry, snapshot.materialArray ? materials : materials[0]);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.fromArray(snapshot.matrixWorld);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
