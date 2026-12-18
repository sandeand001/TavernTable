import {
  Box3,
  Matrix4,
  MirroredRepeatWrapping,
  NearestFilter,
  RepeatWrapping,
  RGBAFormat,
  Sphere,
  UnsignedByteType,
  Vector2,
  Vector3,
} from 'three';

const influenceBounds = new WeakMap();
const texturePixels = new WeakMap();
const SKIN_WEIGHT_EPSILON = 1e-5;

export function isVisibleInScene(object, scene) {
  for (let node = object; node; node = node.parent) {
    if (node.visible === false) return false;
    if (node === scene) return true;
  }
  return !scene?.isScene;
}

function boundsByInfluence(geometry) {
  if (influenceBounds.has(geometry)) return influenceBounds.get(geometry);
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const bounds = new Map();
  const point = new Vector3();
  for (let vertex = 0; vertex < position.count; vertex++) {
    let total = 0;
    point.fromBufferAttribute(position, vertex);
    for (let slot = 0; slot < 4; slot++) {
      const weight = skinWeight.getComponent(vertex, slot);
      if (weight < 0) return null;
      if (!weight) continue;
      total += weight;
      const joint = skinIndex.getComponent(vertex, slot);
      if (!bounds.has(joint)) bounds.set(joint, new Box3());
      bounds.get(joint).expandByPoint(point);
    }
    if (Math.abs(total - 1) > SKIN_WEIGHT_EPSILON) return null;
  }
  influenceBounds.set(geometry, bounds);
  return bounds;
}

function refreshSkinBounds(mesh) {
  const byJoint = mesh.morphTargetInfluences?.some((weight) => weight !== 0)
    ? null
    : boundsByInfluence(mesh.geometry);
  if (!byJoint) {
    mesh.computeBoundingSphere();
    if (mesh.boundingBox) mesh.computeBoundingBox();
    return;
  }
  const posed = (mesh.boundingBox ??= new Box3()).makeEmpty();
  const matrix = new Matrix4();
  const box = new Box3();
  for (const [joint, bound] of byJoint) {
    matrix
      .multiplyMatrices(mesh.bindMatrixInverse, mesh.skeleton.bones[joint].matrixWorld)
      .multiply(mesh.skeleton.boneInverses[joint])
      .multiply(mesh.bindMatrix);
    posed.union(box.copy(bound).applyMatrix4(matrix));
  }
  // Normalized skin weights blend points inside this union. Only the raycast can accept a hit.
  const bindOrigin = new Vector3().setFromMatrixPosition(mesh.bindMatrixInverse);
  posed.expandByScalar(
    Math.max(posed.min.distanceTo(bindOrigin), posed.max.distanceTo(bindOrigin)) *
      SKIN_WEIGHT_EPSILON
  );
  posed.getBoundingSphere((mesh.boundingSphere ??= new Sphere()));
}

function pixelsFor(texture) {
  const image = texture.image;
  const width = image?.naturalWidth ?? image?.width;
  const height = image?.naturalHeight ?? image?.height;
  if (!(width > 0 && height > 0)) return null;
  const cached = texturePixels.get(texture);
  if (cached?.image === image && cached.version === texture.version) return cached;

  let data;
  if (texture.isDataTexture) {
    if (texture.format !== RGBAFormat || texture.type !== UnsignedByteType)
      throw new Error('Creature picking requires readable RGBA texture data');
    data = image.data;
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Creature picking cannot read texture opacity');
    ctx.drawImage(image, 0, 0, width, height);
    data = ctx.getImageData(0, 0, width, height).data;
  }
  const pixels = { image, version: texture.version, width, height, data };
  texturePixels.set(texture, pixels);
  return pixels;
}

function wrapIndex(index, size, mode) {
  if (mode === RepeatWrapping) return ((index % size) + size) % size;
  if (mode === MirroredRepeatWrapping) {
    const doubled = size * 2;
    const reflected = ((index % doubled) + doubled) % doubled;
    return reflected < size ? reflected : doubled - reflected - 1;
  }
  return Math.max(0, Math.min(size - 1, index));
}

function textureOpacity(hit, texture, component) {
  const { channel = 0 } = texture;
  let uv = channel === 0 ? hit.uv : channel === 1 ? hit.uv1 : null;
  if (!uv && hit.barycoord && hit.face) {
    const attribute = hit.object.geometry.getAttribute(channel ? `uv${channel}` : 'uv');
    if (attribute) {
      const { a, b, c } = hit.face;
      const { x, y, z } = hit.barycoord;
      uv = new Vector2(
        x * attribute.getX(a) + y * attribute.getX(b) + z * attribute.getX(c),
        x * attribute.getY(a) + y * attribute.getY(b) + z * attribute.getY(c)
      );
    }
  }
  if (!uv) return 0;
  const pixels = pixelsFor(texture);
  if (!pixels) return 0;
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  const { x, y } = texture.transformUv(uv.clone());
  const { width, height, data } = pixels;
  const sample = (u, v) =>
    data[
      (wrapIndex(v, height, texture.wrapT) * width + wrapIndex(u, width, texture.wrapS)) * 4 +
        component
    ] / 255;
  if (texture.magFilter === NearestFilter)
    return sample(Math.floor(x * width), Math.floor(y * height));
  const px = x * width - 0.5;
  const py = y * height - 0.5;
  const left = Math.floor(px);
  const top = Math.floor(py);
  const dx = px - left;
  const dy = py - top;
  return (
    (1 - dy) * ((1 - dx) * sample(left, top) + dx * sample(left + 1, top)) +
    dy * ((1 - dx) * sample(left, top + 1) + dx * sample(left + 1, top + 1))
  );
}

export function hitMaterial(hit) {
  const { material } = hit.object;
  return Array.isArray(material) ? material[hit.face?.materialIndex] : material;
}

export function materialRendersColor(material) {
  return (
    material && material.visible !== false && material.colorWrite !== false && material.opacity > 0
  );
}

export function visibleHitOpacity(hit, raycaster) {
  const material = hitMaterial(hit);
  if (
    !materialRendersColor(material) ||
    !Number.isFinite(hit.distance) ||
    !isVisibleInScene(hit.object)
  )
    return 0;
  if (raycaster.camera?.isCamera) {
    const depth = hit.point.clone().project(raycaster.camera).z;
    if (depth < -1 || depth > 1) return 0;
  }
  if (!material.transparent && !material.alphaTest && !material.alphaHash) return 1;

  let opacity = material.opacity;
  if (material.map) opacity *= textureOpacity(hit, material.map, 3);
  if (material.alphaMap) opacity *= textureOpacity(hit, material.alphaMap, 1);
  if (material.vertexColors && hit.barycoord && hit.face) {
    const colors = hit.object.geometry.getAttribute('color');
    if (colors?.itemSize === 4) {
      const { a, b, c } = hit.face;
      const { x, y, z } = hit.barycoord;
      opacity *= x * colors.getW(a) + y * colors.getW(b) + z * colors.getW(c);
    }
  }
  if (opacity < material.alphaTest) return 0;
  return material.transparent || material.alphaHash ? opacity : opacity > 0 ? 1 : 0;
}

export function pickVisibleTokenHit(raycaster, root, hits, scene) {
  if (!isVisibleInScene(root, scene)) return null;
  root.parent?.updateWorldMatrix(true, false);
  root.updateMatrixWorld(true);
  const visit = (object) => {
    if (
      object.visible === false ||
      object.userData.__ttTokenIndicator ||
      (object.userData.__ttTokenDecoration && !object.userData.__ttTokenEquipment)
    )
      return;
    if (object.isMesh && object.layers.test(raycaster.layers)) {
      if (object.isSkinnedMesh) refreshSkinBounds(object);
      object.raycast(raycaster, hits);
    }
    for (const child of object.children) visit(child);
  };
  hits.length = 0;
  try {
    visit(root);
    hits.sort((a, b) => a.distance - b.distance);
    return hits.find((hit) => visibleHitOpacity(hit, raycaster) > 0) ?? null;
  } finally {
    hits.length = 0;
  }
}
