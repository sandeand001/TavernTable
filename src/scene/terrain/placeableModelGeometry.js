import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getBiomeSceneryAsset } from '../../config/assets/BiomeSceneryAssets.js';
import { getModelSupportBounds } from '../../core/ModelPostProcessing.js';
import { opaqueModelBounds } from './placeableSight.js';
import TerrainSightMask from './TerrainSightMask.js';
import { connectedComponents } from './modelConnectedComponents.js';

function completeOptionalAttributes(three, geometries) {
  const templates = new Map();
  for (const geometry of geometries)
    for (const [name, attribute] of Object.entries(geometry.attributes))
      if (!templates.has(name)) templates.set(name, attribute);
  for (const geometry of geometries)
    for (const [name, template] of templates) {
      if (geometry.hasAttribute(name)) continue;
      if (name !== 'color' && !/^uv[1-9]$/.test(name) && !name.startsWith('_'))
        throw new Error(`Static placeable mesh is missing required "${name}" data`);
      if (template.isInterleavedBufferAttribute)
        throw new Error('Optional static model attributes must use noninterleaved buffers');
      const ArrayType = template.array.constructor;
      const attribute = new three.BufferAttribute(
        new ArrayType(geometry.attributes.position.count * template.itemSize),
        template.itemSize,
        template.normalized
      );
      attribute.gpuType = template.gpuType;
      if (name === 'color') {
        if (![3, 4].includes(template.itemSize))
          throw new Error('Static vertex colours must use RGB or RGBA components');
        // White preserves uncoloured materials; missing UVs and sway weights stay neutral.
        for (let index = 0; index < attribute.count; index++) {
          attribute.setXYZ(index, 1, 1, 1);
          if (template.itemSize === 4) attribute.setW(index, 1);
        }
      }
      geometry.setAttribute(name, attribute);
    }
}

export function createAuthoredModelAnimation(three, source, asset) {
  const target = source.getObjectByName(asset.meshNode);
  const clip = source.animations.find(({ name }) => name === asset.animationClip);
  if (!target || !clip || !Number.isFinite(clip.duration) || clip.duration <= 0)
    throw new Error(`The model is missing its declared animation: ${asset.id}`);
  const chain = [];
  for (let node = target; node; node = node.parent) {
    chain.unshift(node);
    if (node === source) break;
  }
  const model = new three.Group();
  let parent = model;
  for (const node of chain) {
    const copy = node === target ? node.clone(true) : new three.Group().copy(node, false);
    parent.add(copy);
    parent = copy;
  }
  model.animations = source.animations.slice();
  const mixer = new three.AnimationMixer(model);
  mixer.clipAction(clip).play();
  mixer.setTime(0);
  model.updateMatrixWorld(true);
  return { model, mixer, target: parent, restInverse: parent.matrixWorld.clone().invert() };
}

function retainComponents(geometry, components, vertexIndex) {
  geometry.setIndex(
    components.flatMap(({ triangles }) =>
      triangles.flatMap((triangle) => [0, 1, 2].map((corner) => vertexIndex(triangle * 3 + corner)))
    )
  );
  geometry.clearGroups();
  return geometry.toNonIndexed();
}

function dressStoneFlight(geometry, { depth, heights, recess }) {
  const { components, vertexIndex } = connectedComponents(geometry);
  // In the half-scale source only the backing and side courses span multiple
  // steps. Repeat the intact, bevelled seventh slab instead of moss and split blocks.
  const run = depth / 2;
  const base = components.filter((c) => c.maxZ - c.minZ > 2 * run);
  const slab = components.find((c) => Math.abs(c.minZ - run) < 1e-4 && c.maxX - c.minX > 1.99);
  if (!base.length || !slab || !geometry.getAttribute('uv'))
    throw new Error('The dressed stair needs its original stone backing, tread and palette');
  // The split treads are fractionally wider. Fit the slab to their exact saved visibility bounds.
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const sx = (max.x - min.x) / (slab.maxX - slab.minX);
  const flight = retainComponents(geometry, [...base, ...heights.map(() => slab)], vertexIndex);
  const { position, uv } = flight.attributes;
  const count = 3 * slab.triangles.length;
  let start = position.count - heights.length * count;
  for (const [i, height] of heights.entries()) {
    const top = (height + recess) / 2;
    const back = (heights.length / 2 - i - 1) * run;
    // Only the bottom step has no preceding tread to overhang.
    const sy = i === 0 ? top / (slab.maxY - slab.minY) : 1;
    const sz = i === 0 ? run / (slab.maxZ - slab.minZ) : 1;
    for (let j = start; j < start + count; j++) {
      position.setX(j, min.x + (position.getX(j) - slab.minX) * sx);
      position.setY(j, top + (position.getY(j) - slab.maxY) * sy);
      position.setZ(j, back + (position.getZ(j) - slab.minZ) * sz);
    }
    start += count;
  }
  // Keep the original shading gradient in the gallery columns' marble swatch.
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.4253, uv.getY(i) - 0.125);
  return flight;
}

function retainGroundComponent(geometry) {
  const { components, vertexIndex } = connectedComponents(geometry);
  const area = ({ minX, maxX, minZ, maxZ }) => (maxX - minX) * (maxZ - minZ);
  const ground = components.sort((a, b) => area(b) - area(a))[0];
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const footprint = bounds && (bounds.max.x - bounds.min.x) * (bounds.max.z - bounds.min.z);
  if (!ground || !Number.isFinite(footprint) || footprint <= 0 || area(ground) < footprint * 0.9)
    throw new Error('The cave floor has no complete ground component');
  return retainComponents(geometry, [ground], vertexIndex);
}

export function applyHearthfoldTableCandleGlow(three, geometry, material) {
  const uv = geometry.getAttribute('uv');
  if (!uv || Array.isArray(material) || !material?.emissive || !material.map)
    throw new Error('The Hearthfold tabletop candles need their original palette');
  const { components, vertexIndex } = connectedComponents(geometry);
  const mask = new Float32Array(uv.count);
  for (const component of components) {
    const faces = component.triangles.map((triangle) =>
      [0, 1, 2].map((corner) => vertexIndex(triangle * 3 + corner))
    );
    // The tip swatch identifies each complete flame without making its wax and holder emissive.
    const ignited = faces.some((face) =>
      face.every(
        (i) => uv.getX(i) >= 0.16 && uv.getX(i) <= 0.22 && uv.getY(i) >= 0.57 && uv.getY(i) <= 0.575
      )
    );
    if (ignited) for (const face of faces) for (const vertex of face) mask[vertex] = 1;
  }
  if (!mask.includes(1) || !mask.includes(0))
    throw new Error('The Hearthfold tabletop candles lost their flame geometry');
  // Keep the original triangle order and material groups for authorized visibility masks.
  geometry.setAttribute('hearthfoldFlame', new three.Float32BufferAttribute(mask, 1));
  const previousCompile = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey.call(material);
  material.onBeforeCompile = function (shader, renderer) {
    previousCompile.call(this, shader, renderer);
    if (
      !shader.vertexShader.includes('#include <begin_vertex>') ||
      !shader.fragmentShader.includes('#include <emissivemap_fragment>')
    )
      throw new Error('Hearthfold candle flames need the standard emissive shader');
    shader.vertexShader =
      'attribute float hearthfoldFlame;\nvarying float vHearthfoldFlame;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvHearthfoldFlame = hearthfoldFlame;'
      );
    shader.fragmentShader =
      'varying float vHearthfoldFlame;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += 1.65 * diffuseColor.rgb * vHearthfoldFlame;'
      );
  };
  material.customProgramCacheKey = () => `${previousKey}|hearthfold-candle-flame`;
  material.needsUpdate = true;
}

function retainBoundedComponents(geometry, bounds) {
  const { minX, maxX, minY, maxY, minZ, maxZ } = bounds;
  if (
    ![minX, maxX, minZ, maxZ].every(Number.isFinite) ||
    minX >= maxX ||
    minZ >= maxZ ||
    ((minY !== undefined || maxY !== undefined) &&
      (!Number.isFinite(minY) || !Number.isFinite(maxY) || minY >= maxY))
  )
    throw new Error('A modular model has invalid component bounds');
  const { components, vertexIndex } = connectedComponents(geometry);
  const retained = components.filter(
    (component) =>
      component.minX >= minX &&
      component.maxX <= maxX &&
      component.minZ >= minZ &&
      component.maxZ <= maxZ &&
      (minY === undefined || (component.minY >= minY && component.maxY <= maxY))
  );
  if (!retained.length) throw new Error('A modular model has no components inside its bounds');
  return retainComponents(geometry, retained, vertexIndex);
}

export function excludeBoundedComponents(geometry, exclusions, keepExcluded = false) {
  if (
    !Array.isArray(exclusions) ||
    !exclusions.length ||
    exclusions.some((bounds) =>
      ['X', 'Y', 'Z'].some(
        (axis) =>
          !Number.isFinite(bounds?.[`min${axis}`]) ||
          !Number.isFinite(bounds?.[`max${axis}`]) ||
          bounds[`min${axis}`] >= bounds[`max${axis}`]
      )
    )
  )
    throw new Error('A modular model has invalid component exclusions');
  const { components, vertexIndex } = connectedComponents(geometry);
  const retained = components.filter(
    (component) =>
      keepExcluded ===
      exclusions.some((bounds) =>
        ['X', 'Y', 'Z'].every(
          (axis) =>
            component[`min${axis}`] >= bounds[`min${axis}`] &&
            component[`max${axis}`] <= bounds[`max${axis}`]
        )
      )
  );
  if (!retained.length || retained.length === components.length)
    throw new Error('A modular component exclusion must remove only its intended source parts');
  return retainComponents(geometry, retained, vertexIndex);
}

function retainUpwardFaces(geometry) {
  const positions = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index?.count ?? positions?.count;
  if (!positions || positions.itemSize !== 3 || !count || count % 3)
    throw new Error('A flattened floor requires valid triangular geometry');
  const vertexIndex = (offset) => (index ? index.getX(offset) : offset);
  const triangles = [];
  for (let offset = 0; offset < count; offset += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => vertexIndex(offset + corner));
    const bx = positions.getX(b) - positions.getX(a);
    const bz = positions.getZ(b) - positions.getZ(a);
    const cx = positions.getX(c) - positions.getX(a);
    const cz = positions.getZ(c) - positions.getZ(a);
    if (bz * cx - bx * cz > 1e-10) triangles.push(a, b, c);
  }
  if (!triangles.length) throw new Error('A flattened floor has no upward-facing surface');
  geometry.setIndex(triangles);
  geometry.clearGroups();
  return geometry.toNonIndexed();
}

function addCaveWallRelief(geometry, profile, partial) {
  if (![1, 2, 3].includes(profile)) throw new Error('A cave wall relief profile is invalid');
  const position = geometry.getAttribute('position');
  if (!position || position.itemSize !== 3)
    throw new Error('A cave wall needs position geometry for its relief');
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (!bounds || bounds.isEmpty()) throw new Error('A cave wall has no measurable geometry');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  if (!normal || normal.itemSize !== 3)
    throw new Error('A cave wall needs valid normals for its relief');
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    if (
      ![x, y, z].every(Number.isFinite) ||
      x < -1.00001 ||
      x > 1.00001 ||
      y < -0.00001 ||
      y > 2.00001
    )
      throw new Error('A cave wall has unsupported modular dimensions');
    const horizontal = partial ? Math.sin(Math.PI * x) ** 2 : Math.cos((Math.PI * x) / 2) ** 2;
    const horizontalSlope = partial
      ? Math.PI * Math.sin(2 * Math.PI * x)
      : -(Math.PI / 2) * Math.sin(Math.PI * x);
    const vertical = Math.sin((Math.PI * y) / 2) ** 2;
    const verticalSlope = (Math.PI / 2) * Math.sin(Math.PI * y);
    const phase =
      profile === 1 ? 2.3 * x + 1.4 * y : profile === 2 ? 2.1 * x - 1.6 * y : 2.8 * x - 1.7 * y;
    const direction =
      profile === 1
        ? 0.65 + 0.35 * Math.sin(phase)
        : profile === 2
          ? -(0.65 + 0.35 * Math.cos(phase))
          : Math.sin(phase);
    const gradient =
      profile === 2 ? 0.35 * Math.sin(phase) : (profile === 1 ? 0.35 : 1) * Math.cos(phase);
    const directionX = gradient * (profile === 1 ? 2.3 : profile === 2 ? 2.1 : 2.8);
    const directionY = gradient * (profile === 1 ? 1.4 : profile === 2 ? -1.6 : -1.7);
    const depth = z + 0.4 * horizontal * vertical * direction;
    const bounded = Math.max(bounds.min.z, Math.min(bounds.max.z, depth));
    position.setZ(index, bounded);
    // Transform the original smooth normal by the depth field's Jacobian.
    const active = depth >= bounds.min.z && depth <= bounds.max.z;
    const dx = active
      ? 0.4 * vertical * (horizontalSlope * direction + horizontal * directionX)
      : 0;
    const dy = active ? 0.4 * horizontal * (verticalSlope * direction + vertical * directionY) : 0;
    const nx = normal.getX(index) * Number(active) - normal.getZ(index) * dx;
    const ny = normal.getY(index) * Number(active) - normal.getZ(index) * dy;
    const nz = normal.getZ(index);
    const length = Math.hypot(nx, ny, nz);
    if (length > 1e-8) normal.setXYZ(index, nx / length, ny / length, nz / length);
  }
  position.needsUpdate = true;
  normal.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/** Bake the complete cached model pose into geometry owned by one instance group. */
export function createPlaceableModelGeometry(three, root, modelKey = null) {
  const asset = getBiomeSceneryAsset(modelKey);
  const selected = asset?.meshNode ? root.getObjectByName(asset.meshNode) : root;
  if (!selected)
    throw new Error(`The source model is missing its declared mesh: ${asset.meshNode}`);
  let subtree = selected;
  if (asset?.meshNode) {
    root.updateMatrixWorld(true);
    subtree = selected.clone(false);
    if (selected.parent) subtree.applyMatrix4(selected.parent.matrixWorld);
    subtree.updateMatrixWorld(true);
  }
  const supportBounds = getModelSupportBounds(three, subtree);
  const sightBounds = opaqueModelBounds(three, subtree);
  const rotationY = asset?.meshRotationY;
  if (rotationY !== undefined && !Number.isFinite(rotationY))
    throw new Error('A modular terrain model has an invalid rotation');
  const modelScale = {};
  const modelOffset = {};
  for (const axis of ['x', 'y', 'z']) {
    const scale = asset?.[`meshScale${axis.toUpperCase()}`];
    const offset = asset?.[`meshOffset${axis.toUpperCase()}`];
    if (scale !== undefined && (!Number.isFinite(scale) || scale <= 0))
      throw new Error('A modular terrain model has an invalid dimension scale');
    if (offset !== undefined && !Number.isFinite(offset))
      throw new Error('A modular terrain model has an invalid dimension offset');
    modelScale[axis] = scale ?? 1;
    modelOffset[axis] = offset ?? 0;
  }
  const clip = asset?.meshClip;
  const planes = clip
    ? Object.entries(clip).map(([axis, sign]) => {
        if (!['x', 'z', 'diagonal'].includes(axis) || ![-1, 1].includes(sign))
          throw new Error('A modular terrain model has an invalid clip');
        return {
          normal: {
            x: axis === 'x' || axis === 'diagonal' ? -sign : 0,
            y: 0,
            z: axis === 'z' || axis === 'diagonal' ? -sign : 0,
          },
          distance: 0,
        };
      })
    : [];
  if (asset?.meshClipY !== undefined) {
    const { side, height } = asset.meshClipY;
    if (!['above', 'below'].includes(side) || !Number.isFinite(height))
      throw new Error('A modular terrain model has an invalid height clip');
    const direction = side === 'above' ? -1 : 1;
    planes.push({ normal: { x: 0, y: direction, z: 0 }, distance: direction * height });
  }
  if (asset?.meshClipPlanes !== undefined) {
    if (
      !Array.isArray(asset.meshClipPlanes) ||
      !asset.meshClipPlanes.length ||
      asset.meshClipPlanes.some(
        ({ normal, distance }) =>
          !normal ||
          !['x', 'y', 'z'].every((axis) => Number.isFinite(normal[axis])) ||
          Math.hypot(normal.x, normal.y, normal.z) < 1e-8 ||
          !Number.isFinite(distance)
      )
    )
      throw new Error('A modular model has invalid source clipping planes');
    planes.push(...asset.meshClipPlanes);
  }
  const parts = [];
  try {
    subtree.traverse((child) => {
      if (!child.isMesh) return;
      if (planes.length && Array.isArray(child.material))
        throw new Error('A clipped modular terrain model must use one material per mesh');
      let geometry = child.geometry.clone().applyMatrix4(child.matrixWorld);
      try {
        // Baking a reflection removes the renderer's negative-scale front-face correction.
        if (child.matrixWorld.determinant() < 0) {
          if (!geometry.index) {
            geometry.setIndex(
              Array.from({ length: geometry.attributes.position.count }, (_, index) => index)
            );
          }
          const index = geometry.index;
          for (let i = 0; i < index.count; i += 3) {
            const second = index.getX(i + 1);
            index.setX(i + 1, index.getX(i + 2));
            index.setX(i + 2, second);
          }
        }
        if (asset?.groundComponentOnly) {
          if (Array.isArray(child.material))
            throw new Error('A plain cave floor must use one material per mesh');
          const ground = retainGroundComponent(geometry);
          geometry.dispose();
          geometry = ground;
        }
        if (asset?.meshDressedStair) {
          const dressed = dressStoneFlight(geometry, asset.meshDressedStair);
          geometry.dispose();
          geometry = dressed;
        }
        if (asset?.meshComponentBounds) {
          if (Array.isArray(child.material))
            throw new Error('A bounded modular model must use one material per mesh');
          const retained = retainBoundedComponents(geometry, asset.meshComponentBounds);
          geometry.dispose();
          geometry = retained;
        }
        if (asset?.meshComponentExclusions) {
          if (Array.isArray(child.material))
            throw new Error('Component exclusions require one material per mesh');
          const retained = excludeBoundedComponents(geometry, asset.meshComponentExclusions);
          geometry.dispose();
          geometry = retained;
        }
        if (
          asset?.meshCutouts !== undefined &&
          (!Array.isArray(asset.meshCutouts) || !asset.meshCutouts.length)
        )
          throw new Error('A cut modular surface requires physical exclusion solids');
        if (planes.length || asset?.meshCutouts?.length) {
          const clipped = new TerrainSightMask({ three, unrestricted: true }).apply(geometry, {
            clipPlanes: planes,
            excludeSolids: asset?.meshCutouts ?? [],
          });
          geometry.dispose();
          geometry = clipped;
          if (!geometry.getAttribute('position').count) return;
        }
        if (asset?.wallRelief !== undefined)
          addCaveWallRelief(geometry, asset.wallRelief, asset.meshClip?.x !== undefined);
        if (asset?.flattenTopFacesOnly) {
          if (!asset.flattenGround || Array.isArray(child.material))
            throw new Error('An upward-only floor requires a single flattened material');
          const retained = retainUpwardFaces(geometry);
          geometry.dispose();
          geometry = retained;
        }
        if (asset?.flattenGround) {
          const positions = geometry.getAttribute('position');
          if (!positions || positions.itemSize !== 3)
            throw new Error('A flattened floor requires valid position geometry');
          for (let index = 0; index < positions.count; index++) positions.setY(index, 0);
          positions.needsUpdate = true;
          geometry.computeVertexNormals();
        }
        geometry.translate(modelOffset.x, modelOffset.y, modelOffset.z);
        geometry.scale(modelScale.x, modelScale.y, modelScale.z);
        if (rotationY !== undefined) geometry.rotateY(rotationY);
        parts.push({ geometry, material: child.material });
        geometry = null;
      } finally {
        geometry?.dispose();
      }
    });
  } catch (error) {
    for (const part of parts) part.geometry.dispose();
    if (modelKey && error instanceof Error) error.message = `${modelKey}: ${error.message}`;
    throw error;
  }
  if (!parts.length) throw new Error('Static placeable model contains no meshes');
  if (
    rotationY !== undefined ||
    Object.values(modelScale).some((value) => value !== 1) ||
    Object.values(modelOffset).some((value) => value !== 0)
  ) {
    const transform = new three.Matrix4();
    if (rotationY !== undefined) transform.makeRotationY(rotationY);
    transform.multiply(new three.Matrix4().makeScale(modelScale.x, modelScale.y, modelScale.z));
    transform.multiply(
      new three.Matrix4().makeTranslation(modelOffset.x, modelOffset.y, modelOffset.z)
    );
    supportBounds.applyMatrix4(transform);
    sightBounds?.applyMatrix4(transform);
  }
  if (parts.length === 1) return { ...parts[0], supportBounds, sightBounds };

  const geometries = [];
  const materials = [];
  const groups = [];
  let vertexOffset = 0;
  try {
    for (const part of parts) {
      const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
      geometries.push(geometry);
      const sourceMaterials = Array.isArray(part.material) ? part.material : [part.material];
      const materialOffset = materials.length;
      materials.push(...sourceMaterials);
      if (Array.isArray(part.material) && geometry.groups.length) {
        for (const group of geometry.groups) {
          groups.push({
            start: vertexOffset + group.start,
            count: group.count,
            materialIndex: materialOffset + group.materialIndex,
          });
        }
      } else {
        groups.push({
          start: vertexOffset,
          count: geometry.attributes.position.count,
          materialIndex: materialOffset,
        });
      }
      vertexOffset += geometry.attributes.position.count;
    }
    completeOptionalAttributes(three, geometries);
    const geometry = mergeGeometries(geometries, false);
    if (!geometry) throw new Error('Static placeable meshes have incompatible vertex attributes');
    geometry.clearGroups();
    for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex);
    return { geometry, material: materials, supportBounds, sightBounds };
  } finally {
    const ownedParts = new Set([...parts.map((part) => part.geometry), ...geometries]);
    for (const geometry of ownedParts) geometry.dispose();
  }
}
