import {
  getManualAction,
  HEAVY_BLADE_ACTIONS,
  LIGHT_SWORD_ACTIONS,
  matchesStrikePlacement,
} from '../../config/HumanoidActionCatalog.js';
import {
  copyCombatContact,
  copyCombatDefence,
  matchesCombatDefence,
} from '../../entities/characters/combat/ActionVisuals.js';
import {
  allowsActiveEvasion,
  captureBonePose,
  restoreBonePose,
  stationaryEvasionOptions,
} from './StationaryEvasion.js';
import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import { boundsIntersectSolid } from '../../terrain/ConvexGeometry.js';
import {
  isThrownProjectileStyle,
  THROWN_PROJECTILES,
} from '../../config/CombatProjectileCatalog.js';
import {
  makeProjectile,
  makeThrownProjectile,
  positionBowString,
  releaseCombatProp,
} from './CombatProps.js';
import { applyBladeEdge } from './WeaponVisuals.js';
import {
  attackStepPhase,
  plantAttackHandoff,
  plantAttackStep,
  stepAnkles,
} from './PlantedAttackStep.js';

const samePoint = (a, b) =>
  a && b && ['x', 'y', 'z'].every((axis) => Math.abs(a[axis] - b[axis]) < 1e-6);
const normalizedAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const smooth = (value) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};
const collisionLayouts = new WeakMap();

function alignmentWeight(plan, time) {
  if (plan.combo?.keepReach && !plan.exit && time >= plan.impactTime) return 1;
  if (plan.footwork) return smooth(attackStepPhase(plan, time));
  const returnTime =
    plan.alignmentEnd *
    (1 - Math.min(1, (time - plan.recoveryStart) / (plan.duration - plan.recoveryStart)));
  return time <= plan.impactTime
    ? smooth((time - plan.alignmentStart) / (plan.alignmentEnd - plan.alignmentStart))
    : time <= plan.recoveryStart
      ? 1
      : plan.reverseStep
        ? smooth((returnTime - plan.alignmentStart) / (plan.alignmentEnd - plan.alignmentStart))
        : 1 - smooth((time - plan.recoveryStart) / (plan.duration - plan.recoveryStart));
}

function alignmentYaw(plan, yaw, time, elapsed) {
  const weight = alignmentWeight(plan, time);
  // Aim the whole heavy clip before it starts; its own hips and shoulders turn through the cut.
  return plan.prepareYaw !== undefined && time <= plan.recoveryStart
    ? yaw * smooth(elapsed / plan.prepareDuration)
    : yaw * weight;
}

function returningFromStrike(plan, time) {
  return plan.exit && time > plan.recoveryStart;
}

function poseHandoff(plan, preview, origin, rotation, opening, three) {
  const { frame, family } = plan.combo;
  const elapsed = plan.prepareDuration;
  const tile = plan.footwork?.tile;
  const axis = new three.Vector3(0, 1, 0);
  const yaw = new three.Quaternion().setFromAxisAngle(
    axis,
    alignmentYaw(plan, plan.yawDelta, 0, elapsed)
  );
  preview.position.copy(origin);
  preview.quaternion.copy(rotation);
  restoreBonePose(preview, frame.pose);
  const before = stepAnkles(preview, three);
  preview.quaternion.premultiply(yaw);
  restoreBonePose(preview, opening);
  const after = stepAnkles(preview, three);
  plan.handoff = {
    targets: before.map((foot, index) => [foot, after[index]]),
    three,
    tile,
    rightFirst: family === 'unarmed' && ['right-foot', 'right-knee'].includes(frame.limb),
  };
}

function handoffClearsSkin(plan, preview, origin, rotation, opening, body, tile, three) {
  const volume = strikeVolume(preview, plan.contact, tile, three);
  const weapon = preview.getObjectByName('EquippedWeapon');
  const axis = new three.Vector3(0, 1, 0);
  const turn = new three.Quaternion();
  const steps = Math.ceil(plan.prepareDuration * 30);
  preview.position.copy(origin);
  const sample = (progress) => {
    const elapsed = plan.prepareDuration * progress;
    restoreBonePose(preview, plan.combo.frame.pose, opening, progress);
    preview.quaternion
      .copy(rotation)
      .premultiply(turn.setFromAxisAngle(axis, alignmentYaw(plan, plan.yawDelta, 0, elapsed)));
    applyBladeEdge(weapon, plan.key, 0, plan.duration);
    preview.updateMatrixWorld(true);
    const restore = plantAttackHandoff(preview, plan, elapsed);
    try {
      return volume();
    } finally {
      restore?.();
    }
  };
  const clear = (from, before, to, after, depth = 0) => {
    if (sweepClearsSkin(after, before, body, body, 0, three)) return true;
    if (!sweepClearsSkin(after, null, body, null, 0, three) || depth === 6) return false;
    const midpoint = (from + to) / 2;
    const middle = sample(midpoint);
    return (
      clear(from, before, midpoint, middle, depth + 1) &&
      clear(midpoint, middle, to, after, depth + 1)
    );
  };
  let before = sample(0);
  if (!sweepClearsSkin(before, null, body, null, 0, three)) return false;
  for (let frame = 1; frame <= steps; frame++) {
    const after = sample(frame / steps);
    if (!clear((frame - 1) / steps, before, frame / steps, after)) return false;
    before = after;
  }
  return true;
}

function neutralizePreviewRoots(adapter, token, model) {
  for (const { bone, basePosition } of adapter._rootBones.get(token)) {
    const root = model.getObjectByName(bone.name);
    root.position.x = basePosition.x;
    root.position.z = basePosition.z;
  }
}

// -- Geometry --
function bladeVertices(weapon, three) {
  const model = weapon.children[0];
  const toModel = model.matrixWorld.clone().invert();
  const points = [];
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.getAttribute('position');
    const basis = toModel.clone().multiply(mesh.matrixWorld);
    for (let index = 0; index < positions.count; index++) {
      const local = new three.Vector3().fromBufferAttribute(positions, index);
      points.push({ mesh, local, model: local.clone().applyMatrix4(basis) });
    }
  });
  if (!points.length) throw new Error('The equipped weapon has no strike geometry');
  const bounds = new three.Box3().setFromPoints(points.map((point) => point.model));
  const headStrike = ['axe', 'handaxe', 'greataxe', 'pick'].includes(weapon.userData.weaponVisual);
  // Use the axe edge or pick point, not the shaft or sword guard.
  const cutting = points.filter((point) =>
    headStrike
      ? point.model.x <= bounds.min.x + (bounds.max.x - bounds.min.x) * 0.05
      : point.model.y >= bounds.min.y + (bounds.max.y - bounds.min.y) * 0.45
  );
  return [...new Map(cutting.map((point) => [point.model.toArray().join(','), point])).values()];
}

const STRIKING_BONES = {
  'left-hand': ['LeftHand'],
  'right-hand': ['RightHand'],
  'right-knee': ['RightLeg', 'RightUpLeg'],
  'right-foot': ['RightFoot', 'RightToeBase'],
};

function limbMeshes(root, limb, includeTriangles, three) {
  const parts = STRIKING_BONES[limb];
  if (!parts) throw new Error('The committed strike uses an unsupported limb');
  const knee = limb === 'right-knee' ? root.getObjectByName('mixamorigRightLeg') : null;
  const kneePoint = knee?.getWorldPosition(new three.Vector3());
  const kneeReach = knee
    ? kneePoint.distanceTo(
        root.getObjectByName('mixamorigRightFoot').getWorldPosition(new three.Vector3())
      ) * 0.55
    : 0;
  const point = new three.Vector3();
  const meshes = [];
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const bones = new Set(
      mesh.skeleton.bones.flatMap((bone, index) =>
        parts.some((part) => bone.name.startsWith(`mixamorig${part}`)) ? [index] : []
      )
    );
    if (!bones.size) return;
    const joints = mesh.geometry.getAttribute('skinIndex');
    const weights = mesh.geometry.getAttribute('skinWeight');
    const layout = collisionLayout(mesh);
    const involved = layout.vertices.map((vertex) => {
      let influence = 0;
      for (let slot = 0; slot < 4; slot++)
        if (bones.has(joints.getComponent(vertex, slot)))
          influence += weights.getComponent(vertex, slot);
      return (
        influence >= 0.5 &&
        (!knee || strikingPosition({ mesh, vertex }, point).distanceTo(kneePoint) <= kneeReach)
      );
    });
    const vertices = new Set();
    if (includeTriangles) {
      const { indices } = layout;
      for (let at = 0; at < indices.length; at += 3) {
        const [a, b, c] = [indices[at], indices[at + 1], indices[at + 2]];
        if (involved[a] || involved[b] || involved[c]) {
          vertices.add(layout.vertices[a]);
          vertices.add(layout.vertices[b]);
          vertices.add(layout.vertices[c]);
        }
      }
    } else {
      for (const [at, vertex] of layout.vertices.entries()) if (involved[at]) vertices.add(vertex);
    }
    if (vertices.size) meshes.push({ mesh, vertices });
  });
  if (!meshes.length) throw new Error('The unarmed strike has no posed skin surface');
  return meshes;
}

function strikingPosition({ mesh, local, vertex }, point) {
  if (vertex === undefined) point.copy(local);
  else mesh.getVertexPosition(vertex, point);
  return point.applyMatrix4(mesh.matrixWorld);
}

function strikingVertices(root, contact, three, tile) {
  if (!contact.limb) return bladeVertices(root.getObjectByName('EquippedWeapon'), three);
  const points = [];
  const point = new three.Vector3();
  for (const { mesh, vertices } of limbMeshes(root, contact.limb, false, three)) {
    for (const vertex of vertices) {
      const sample = { mesh, vertex };
      const world = strikingPosition(sample, point);
      points.push({ ...sample, reach: Math.hypot(world.x, world.z) });
    }
  }
  const reach = Math.max(...points.map((point) => point.reach));
  // Keep the leading skin surface without raycasting every dense finger/boot vertex.
  return points
    .filter((point) => point.reach >= reach - tile * 0.025)
    .sort((a, b) => b.reach - a.reach)
    .slice(0, 24);
}

function bodySize(mesh, three) {
  const at = (name) => {
    const bone = mesh.getObjectByName(`mixamorig${name}`);
    if (!bone?.isBone) throw new Error(`Melee alignment needs the ${name} bone`);
    return bone.getWorldPosition(new three.Vector3());
  };
  const radius = at('LeftArm').distanceTo(at('RightArm')) * 0.5;
  const hips = at('Hips');
  const neck = at('Neck');
  const head = at('Head');
  return {
    radius,
    center: at('Spine2'),
    minimumY: Math.min(hips.y - radius, at('LeftLeg').y, at('RightLeg').y),
    maximumY: neck.y + radius,
    top: head.y + head.distanceTo(neck),
  };
}

function collisionLayout(mesh) {
  const geometry = mesh.geometry;
  const attributes = [
    geometry.getAttribute('position'),
    geometry.getAttribute('skinIndex'),
    geometry.getAttribute('skinWeight'),
    ...(geometry.morphAttributes.position ?? []),
  ];
  if (attributes.slice(0, 3).some((attribute) => !attribute))
    throw new Error('Combat skin geometry is missing its skinning attributes');
  const cached = collisionLayouts.get(geometry);
  if (
    cached &&
    cached.attributes.length === attributes.length &&
    cached.attributes.every(
      (attribute, index) =>
        attribute === attributes[index] && cached.versions[index] === attribute.version
    ) &&
    cached.sourceIndex === geometry.index &&
    cached.sourceIndexVersion === geometry.index?.version
  )
    return cached;
  const unique = new Map();
  const vertices = [];
  const remap = new Uint32Array(attributes[0].count);
  for (let index = 0; index < remap.length; index++) {
    const key = attributes
      .flatMap((attribute) =>
        Array.from({ length: attribute.itemSize }, (_, slot) => attribute.getComponent(index, slot))
      )
      .join(',');
    if (!unique.has(key)) {
      unique.set(key, vertices.length);
      vertices.push(index);
    }
    remap[index] = unique.get(key);
  }
  const count = geometry.index?.count ?? remap.length;
  const indices = new Uint32Array(count);
  for (let index = 0; index < count; index++)
    indices[index] = remap[geometry.index?.getX(index) ?? index];
  // Weld only collision data: skinning, morphs, triangle order and winding stay exact.
  const layout = {
    attributes,
    versions: attributes.map((attribute) => attribute.version),
    sourceIndex: geometry.index,
    sourceIndexVersion: geometry.index?.version,
    vertices,
    indices,
  };
  collisionLayouts.set(geometry, layout);
  return layout;
}

function skinTree(position, layout) {
  const index = layout.indices;
  const centers = new Float64Array(index.length);
  const faces = Array.from({ length: index.length / 3 }, (_, face) => face * 3);
  for (const face of faces)
    for (let axis = 0; axis < 3; axis++)
      for (let corner = 0; corner < 3; corner++)
        centers[face + axis] += position.getComponent(layout.vertices[index[face + corner]], axis);
  const nodes = [];
  const partition = (start, end) => {
    if (end - start <= 16) {
      const vertices = new Set();
      for (let at = start; at < end; at++)
        for (let corner = 0; corner < 3; corner++) vertices.add(index[faces[at] + corner]);
      return nodes.push({ start, end, vertices: Uint32Array.from(vertices) }) - 1;
    }
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let face = start; face < end; face++)
      for (let axis = 0; axis < 3; axis++) {
        const value = centers[faces[face] + axis];
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    let axis = 0;
    for (let next = 1; next < 3; next++)
      if (max[next] - min[next] > max[axis] - min[axis]) axis = next;
    const sorted = faces.slice(start, end).sort((a, b) => centers[a + axis] - centers[b + axis]);
    for (let at = start; at < end; at++) faces[at] = sorted[at - start];
    const middle = Math.floor((start + end) / 2);
    const left = partition(start, middle);
    const right = partition(middle, end);
    return nodes.push({ left, right }) - 1;
  };
  const root = partition(0, faces.length);
  return { index, faces, nodes, root };
}

function posedTreeBounds({ tree: { nodes }, points }) {
  const bounds = new Float64Array(nodes.length * 6);
  for (let at = 0; at < nodes.length; at++) {
    const { left, right, vertices } = nodes[at];
    const offset = at * 6;
    if (left !== undefined) {
      for (let axis = 0; axis < 3; axis++) {
        bounds[offset + axis] = Math.min(bounds[left * 6 + axis], bounds[right * 6 + axis]);
        bounds[offset + axis + 3] = Math.max(
          bounds[left * 6 + axis + 3],
          bounds[right * 6 + axis + 3]
        );
      }
    } else {
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (let vertex = 0; vertex < vertices.length; vertex++) {
        const { x, y, z } = points[vertices[vertex]];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
      bounds[offset] = minX;
      bounds[offset + 1] = minY;
      bounds[offset + 2] = minZ;
      bounds[offset + 3] = maxX;
      bounds[offset + 4] = maxY;
      bounds[offset + 5] = maxZ;
    }
  }
  return bounds;
}

function sampleSkin(root, three) {
  const meshes = [];
  const bounds = new three.Box3();
  root.updateWorldMatrix(true, false);
  // SkinnedMesh refreshes its bind inverse through updateMatrixWorld.
  root.updateMatrixWorld(true);
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const layout = collisionLayout(mesh);
    layout.tree ??= skinTree(mesh.geometry.getAttribute('position'), layout);
    const points = layout.vertices.map((vertex) =>
      mesh.getVertexPosition(vertex, new three.Vector3()).applyMatrix4(mesh.matrixWorld)
    );
    const worldBounds = new three.Box3().setFromPoints(points);
    bounds.union(worldBounds);
    meshes.push({
      points,
      tree: layout.tree,
      worldBounds,
      material: mesh.material,
      groups: mesh.geometry.groups,
      mirrored: mesh.matrixWorld.determinant() < 0,
    });
  });
  if (!meshes.length) throw new Error('The defender has no posed skin for dodge clearance');
  const hip = root.getObjectByName('mixamorigHips');
  if (!hip?.isBone) throw new Error('Dodge clearance requires the defender motion root');
  return { meshes, bounds, root: hip.getWorldPosition(new three.Vector3()) };
}

function anySkinFace(mesh, touchesBounds, hitsFace) {
  const { index, faces, nodes, root } = mesh.tree;
  const bounds = (mesh.bounds ??= posedTreeBounds(mesh));
  const intersects = (node) => {
    if (!touchesBounds(bounds, node * 6)) return false;
    const { left, right, start, end } = nodes[node];
    if (left !== undefined) return intersects(left) || intersects(right);
    for (let at = start; at < end; at++) {
      const face = faces[at];
      if (
        hitsFace(
          mesh.points[index[face]],
          mesh.points[index[face + 1]],
          mesh.points[index[face + 2]],
          face
        )
      )
        return true;
    }
    return false;
  };
  return intersects(root);
}

function firstSkinContact(skin, ray, three) {
  let distance = Infinity;
  const box = new three.Box3();
  const hit = new three.Vector3();
  for (const mesh of skin.meshes) {
    if (!ray.intersectsBox(mesh.worldBounds)) continue;
    const check = (a, b, c, material) => {
      const reverse = (material.side === three.BackSide) !== mesh.mirrored;
      if (
        ray.intersectTriangle(
          reverse ? c : a,
          b,
          reverse ? a : c,
          material.side !== three.DoubleSide,
          hit
        )
      )
        distance = Math.min(distance, hit.distanceTo(ray.origin));
    };
    anySkinFace(
      mesh,
      (bounds, at) => {
        box.min.fromArray(bounds, at);
        box.max.fromArray(bounds, at + 3);
        return ray.intersectsBox(box);
      },
      (a, b, c, face) => {
        if (Array.isArray(mesh.material)) {
          for (const { start, count, materialIndex } of mesh.groups)
            if (face >= start && face < start + count) check(a, b, c, mesh.material[materialIndex]);
        } else check(a, b, c, mesh.material);
        return false;
      }
    );
  }
  return distance;
}

function sampleWeaponTriangles(weapon, three) {
  const triangles = [];
  weapon.updateWorldMatrix(true, true);
  weapon.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.visible) return;
    const positions = mesh.geometry.getAttribute('position');
    const indices = mesh.geometry.index;
    const count = indices?.count ?? positions.count;
    for (let index = 0; index < count; index += 3)
      triangles.push(
        [0, 1, 2].map((offset) =>
          new three.Vector3()
            .fromBufferAttribute(positions, indices?.getX(index + offset) ?? index + offset)
            .applyMatrix4(mesh.matrixWorld)
        )
      );
  });
  if (!triangles.length) throw new Error('The attacking weapon has no swept strike surface');
  return { triangles, frame: weapon.matrixWorld.clone() };
}

function weaponRegions(weapon, tile, three) {
  const sampled = sampleWeaponTriangles(weapon, three);
  const inverse = sampled.frame.clone().invert();
  const triangles = sampled.triangles.map((points) =>
    points.map((point) => point.applyMatrix4(inverse))
  );
  const bounds = new three.Box3().setFromPoints(triangles.flat());
  const size = bounds.getSize(new three.Vector3());
  const axis = ['x', 'y', 'z'].sort((a, b) => size[b] - size[a])[0];
  const count = Math.max(
    1,
    Math.min(48, Math.ceil((size[axis] * sampled.frame.getMaxScaleOnAxis()) / (tile * 0.04)))
  );
  const width = size[axis] / count;
  if (!(width > 0)) throw new Error('The equipped weapon has no usable strike extent');
  const regions = Array.from({ length: count }, () => new three.Box3());
  const clip = (polygon, value, sign) => {
    const result = [];
    for (let index = 0; index < polygon.length; index++) {
      const a = polygon[index];
      const b = polygon[(index + 1) % polygon.length];
      const inside = sign * (a[axis] - value) >= 0;
      if (inside) result.push(a);
      if (inside !== sign * (b[axis] - value) >= 0)
        result.push(a.clone().lerp(b, (value - a[axis]) / (b[axis] - a[axis])));
    }
    return result;
  };
  for (const triangle of triangles) {
    const band = (value) =>
      Math.max(0, Math.min(count - 1, Math.floor((value - bounds.min[axis]) / width)));
    const first = band(Math.min(...triangle.map((point) => point[axis])));
    const last = band(Math.max(...triangle.map((point) => point[axis])));
    for (let index = first; index <= last; index++) {
      const low = bounds.min[axis] + index * width;
      const polygon = clip(clip(triangle, low, 1), low + width, -1);
      for (const point of polygon) regions[index].expandByPoint(point);
    }
  }
  // Clip actual metal triangles into narrow bands; these bounds enclose every
  // blade, guard and handle surface without a costly box for every tiny facet.
  return regions.filter((region) => !region.isEmpty()).map((region) => boxCorners(region, three));
}

function boxCorners({ min, max }, three) {
  return Array.from(
    { length: 8 },
    (_, corner) =>
      new three.Vector3(
        corner & 1 ? max.x : min.x,
        corner & 2 ? max.y : min.y,
        corner & 4 ? max.z : min.z
      )
  );
}

function sampleWeaponRegions(weapon, regions) {
  weapon.updateWorldMatrix(true, true);
  return {
    regions: regions.map((points) =>
      points.map((point) => point.clone().applyMatrix4(weapon.matrixWorld))
    ),
    frame: weapon.matrixWorld.clone(),
  };
}

function strikeVolume(root, contact, tile, three) {
  const weapon = root.getObjectByName('EquippedWeapon');
  if (!weapon && !contact.limb) throw new Error('The committed strike has no weapon surface');
  const metal = weapon && weaponRegions(weapon, tile, three);
  if (!contact.limb) return () => sampleWeaponRegions(weapon, metal);
  const anchor = root.getObjectByName(`mixamorig${STRIKING_BONES[contact.limb][0]}`);
  const groups = limbMeshes(root, contact.limb, true, three);
  if (!anchor?.isBone) throw new Error('The unarmed strike has no joint for clearance sampling');
  const point = new three.Vector3();
  return () => {
    const frame = anchor.matrixWorld.clone();
    const inverse = frame.clone().invert();
    const regions = groups.map(({ mesh, vertices }) => {
      const box = new three.Box3();
      for (const vertex of vertices)
        box.expandByPoint(strikingPosition({ mesh, vertex }, point).applyMatrix4(inverse));
      return boxCorners(box, three).map((corner) => corner.applyMatrix4(frame));
    });
    if (weapon) regions.push(...sampleWeaponRegions(weapon, metal).regions);
    return { frame, regions };
  };
}

function maximumMotion(current, previous) {
  if (!previous || current === previous) return 0;
  let distanceSquared = 0;
  for (let index = 0; index < current.length; index++)
    distanceSquared = Math.max(distanceSquared, current[index].distanceToSquared(previous[index]));
  return Math.sqrt(distanceSquared);
}

function triangleBoundsOverlap(a, b, c, { min, max }) {
  return !(
    (a.x > max.x && b.x > max.x && c.x > max.x) ||
    (a.x < min.x && b.x < min.x && c.x < min.x) ||
    (a.y > max.y && b.y > max.y && c.y > max.y) ||
    (a.y < min.y && b.y < min.y && c.y < min.y) ||
    (a.z > max.z && b.z > max.z && c.z > max.z) ||
    (a.z < min.z && b.z < min.z && c.z < min.z)
  );
}

function sweepClearsSkin(strike, previousStrike, skin, previousSkin, margin, three) {
  const motion =
    maximumMotion(strike.regions.flat(), previousStrike?.regions.flat()) +
    Math.max(
      ...skin.meshes.map((mesh, index) =>
        maximumMotion(mesh.points, previousSkin?.meshes[index].points)
      )
    );
  // Swept metal regions plus pose-motion padding conservatively enclose the metal,
  // the intervening skin poses and the required body clearance, not just impact points.
  const basis = strike.frame.clone().invert();
  const padding = (margin + motion) * basis.getMaxScaleOnAxis();
  const sweeps = strike.regions.map((points, index) =>
    new three.Box3()
      .setFromPoints(
        [...points, ...(previousStrike?.regions[index] ?? [])].map((point) =>
          point.clone().applyMatrix4(basis)
        )
      )
      .expandByScalar(padding)
  );
  const bodyBounds = skin.bounds.clone().applyMatrix4(basis);
  const relevant = sweeps.filter((bounds) => bounds.intersectsBox(bodyBounds));
  if (!relevant.length) return true;
  const triangle = new three.Triangle();
  for (const sweep of relevant) {
    // Test only nearby triangles. Bounds are refit from the exact current skin;
    // the final intersection still uses the original triangle in weapon space.
    const world = sweep.clone().applyMatrix4(strike.frame);
    world.expandByScalar(32 * Number.EPSILON * Math.max(1, world.min.length(), world.max.length()));
    for (const mesh of skin.meshes) {
      if (!world.intersectsBox(mesh.worldBounds)) continue;
      if (
        anySkinFace(
          mesh,
          (bounds, at) =>
            bounds[at] <= world.max.x &&
            bounds[at + 3] >= world.min.x &&
            bounds[at + 1] <= world.max.y &&
            bounds[at + 4] >= world.min.y &&
            bounds[at + 2] <= world.max.z &&
            bounds[at + 5] >= world.min.z,
          (a, b, c) => {
            if (!triangleBoundsOverlap(a, b, c, world)) return false;
            triangle.a.copy(a).applyMatrix4(basis);
            triangle.b.copy(b).applyMatrix4(basis);
            triangle.c.copy(c).applyMatrix4(basis);
            return (
              triangleBoundsOverlap(triangle.a, triangle.b, triangle.c, sweep) &&
              sweep.intersectsTriangle(triangle)
            );
          }
        )
      ) {
        return false;
      }
    }
  }
  return true;
}

export async function verifyStationaryEvasion(
  adapter,
  plan,
  preview,
  defence,
  three,
  {
    clearance = lungeClearance(adapter, plan.contact.mapId, three),
    sampleStrike = strikeVolume(
      preview,
      plan.contact,
      adapter.gameManager.spatial.tileWorldSize,
      three
    ),
    skinCache = new Map(),
    strikeEnd = plan.duration,
  } = {}
) {
  plan.prepareDuration = defence.preparation;
  plan.defence = defence;
  const totalDuration = plan.prepareDuration + plan.duration;
  const strikeEndsAt = plan.prepareDuration + strikeEnd;
  if (defence.endAt > totalDuration + 1e-6)
    return 'The stationary evasion cannot finish within the authored attack recovery';
  const defender = defence.preview;
  const attackerMixer = new three.AnimationMixer(preview);
  const attackerAction = attackerMixer
    .clipAction(adapter._tokenAnimationData.get(plan.attacker).actions[plan.key].getClip())
    .setLoop(three.LoopOnce, 1);
  attackerAction.clampWhenFinished = true;
  const origin = plan.combo?.frame.world ?? plan.mesh.getWorldPosition(new three.Vector3());
  const facing = preview.quaternion.clone();
  const yaw = new three.Quaternion();
  const worldOffset = plan.worldOffset;
  const tile = adapter.gameManager.spatial.tileWorldSize;
  const frames = Math.ceil(totalDuration * 30);
  const weapon = preview.getObjectByName('EquippedWeapon');
  let radius = 0;
  let height = 0;
  const stationary = new three.Vector3();
  const defenderIsClear = () =>
    clearance(plan.target, plan.contact.origin, stationary, radius, height);
  let samples = 0;
  let yieldedAt = performance.now();
  const sample = async (elapsed, reusable = false) => {
    if (++samples > 768)
      throw new Error('This dodge exceeds the supported swept-clearance complexity');
    if (performance.now() - yieldedAt >= 8) {
      if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
      else await new Promise((resolve) => setTimeout(resolve, 0));
      if (!stillCurrent(adapter, plan))
        throw new Error('The melee participants changed during dodge preparation');
      yieldedAt = performance.now();
    }
    const time = Math.max(0, elapsed - plan.prepareDuration);
    attackerAction.reset().play();
    attackerMixer.setTime(time);
    if (plan.combo?.frame.pose && elapsed < plan.prepareDuration) {
      const start = captureBonePose(preview);
      restoreBonePose(preview, plan.combo.frame.pose, start, elapsed / plan.prepareDuration);
    }
    neutralizePreviewRoots(adapter, plan.attacker, preview);
    applyBladeEdge(weapon, plan.key, time, plan.duration);
    const weight = alignmentWeight(plan, time);
    let turn = alignmentYaw(plan, plan.yawDelta, time, elapsed);
    preview.position.copy(origin).addScaledVector(worldOffset, weight);
    if (returningFromStrike(plan, time)) {
      preview.position.addScaledVector(plan.exit.world.clone().sub(origin), 1 - weight);
      turn += normalizedAngle(plan.exit.yaw - plan.yaw) * (1 - weight);
    }
    preview.quaternion
      .copy(facing)
      .premultiply(yaw.setFromAxisAngle(new three.Vector3(0, 1, 0), turn));
    preview.updateMatrixWorld(true);
    const poseKey = defence.poseKey(elapsed);
    let skin = skinCache.get(poseKey);
    if (!skin) {
      defence.pose(defender, elapsed);
      skin = sampleSkin(defender, three);
      if (reusable || poseKey === 0 || poseKey === 1) skinCache.set(poseKey, skin);
    }
    const offset = new three.Vector3(
      skin.root.x - defence.hipOrigin.x,
      0,
      skin.root.z - defence.hipOrigin.z
    );
    if (offset.length() > tile * 0.00001)
      throw new Error('A stationary evasion moved the defender horizontally');
    radius = Math.max(
      radius,
      Math.hypot(
        Math.max(
          Math.abs(skin.bounds.min.x - skin.root.x),
          Math.abs(skin.bounds.max.x - skin.root.x)
        ),
        Math.max(
          Math.abs(skin.bounds.min.z - skin.root.z),
          Math.abs(skin.bounds.max.z - skin.root.z)
        )
      )
    );
    height = Math.max(height, skin.bounds.max.y - plan.contact.origin.y);
    const restoreAttackStep =
      plantAttackHandoff(preview, plan, elapsed) ?? plantAttackStep(preview, plan, time);
    let strike;
    try {
      strike = sampleStrike(time);
    } finally {
      restoreAttackStep?.();
    }
    return { elapsed, strike, skin };
  };
  let failureTime = null;
  const clear = async (before, after, depth = 0) => {
    if (before?.elapsed >= strikeEndsAt) return true;
    if (after.elapsed > strikeEndsAt) after = await sample(strikeEndsAt);
    if (
      sweepClearsSkin(
        after.strike,
        before?.strike,
        after.skin,
        before?.skin,
        adapter.gameManager.spatial.tileWorldSize * 0.02,
        three
      )
    )
      return true;
    if (!before || depth === 8) {
      failureTime = after.elapsed;
      return false;
    }
    const midpoint = await sample((before.elapsed + after.elapsed) / 2);
    return (await clear(before, midpoint, depth + 1)) && (await clear(midpoint, after, depth + 1));
  };
  try {
    const checkpoints = [
      0,
      defence.peak - 1 / 30,
      defence.peak,
      defence.peak + 1 / 120,
      plan.prepareDuration + plan.recoveryStart,
      defence.settle,
      defence.endAt,
    ].filter((time) => time >= 0 && time <= totalDuration);
    for (const time of checkpoints) {
      const current = await sample(time, true);
      if (
        time <= strikeEndsAt &&
        !sweepClearsSkin(current.strike, null, current.skin, null, tile * 0.02, three)
      )
        return `The ${defence.kind} intersects the full weapon sweep at ${time.toFixed(3)}s`;
      if (!defenderIsClear())
        return 'The defender has no clear supported space for stationary evasion';
    }
    const checked = new Set();
    const timeAt = (frame) => (totalDuration * frame) / frames;
    const checkRange = async (start, end, reusable) => {
      let before;
      for (let frame = start; frame <= end; frame++) {
        if (checked.has(frame)) {
          before = null;
          continue;
        }
        before ??= await sample(timeAt(frame - 1), reusable);
        const after = await sample(timeAt(frame), reusable);
        if (!(await clear(before, after))) return false;
        checked.add(frame);
        before = after;
      }
      return true;
    };
    // Reject near-impact and landing crossings first, then certify every remaining interval.
    for (const time of [defence.peak, defence.settle, plan.prepareDuration + plan.recoveryStart]) {
      const frame = Math.ceil((time / totalDuration) * frames);
      if (!(await checkRange(Math.max(1, frame - 2), Math.min(frames, frame + 2), true)))
        return `The ${defence.kind} does not clear the full weapon sweep at ${failureTime.toFixed(3)}s`;
    }
    if (!(await checkRange(1, frames, false)))
      return `The ${defence.kind} does not clear the full weapon sweep at ${failureTime.toFixed(3)}s`;
    if (!defenderIsClear())
      return 'The defender has no clear supported space for stationary evasion';
    plan.defenderClearance = { radius, height };
    return null;
  } finally {
    attackerMixer.stopAllAction();
    attackerMixer.uncacheRoot(preview);
  }
}

function _startCombatDefence(plan) {
  plan.defence?.pose(plan.targetMesh, 0);
}

function _poseCombatDefence(plan, elapsed) {
  plan.defence.pose(plan.targetMesh, elapsed);
}

function lungeClearance(adapter, mapId, three, retained = null) {
  const gm = adapter.gameManager;
  const tile = gm.spatial.tileWorldSize;
  const scale = 5 / tile;
  const covers = gm.placeableMeshPool?.targetingCoverBounds() || [];
  const world = gm.campaignWorld;
  const geometry = gm.terrainEngine?.geometry;
  const obstacles = world
    ? world.getObstacles({
        mapId: gm.campaignMapId,
        geometry,
        coverBounds: covers,
      })
    : covers;
  const occupants = gm.placedTokens.flatMap((token) => {
    const mesh = token.__threeMesh;
    if (!mesh || (token.mapId ?? 'map-main') !== mapId) return [];
    if (retained?.token === token) return [retained];
    mesh.updateWorldMatrix(true, true);
    const position = mesh.getWorldPosition(new three.Vector3());
    if (mesh.userData?.__tt3DToken) {
      const { radius, top } = bodySize(mesh, three);
      return [{ token, position, radius, top }];
    }
    const bounds = new three.Box3().setFromObject(mesh);
    return [
      {
        token,
        position,
        radius: Math.max(
          tile * 0.2,
          (bounds.max.x - bounds.min.x) / 2,
          (bounds.max.z - bounds.min.z) / 2
        ),
        top: bounds.max.y,
      },
    ];
  });
  return (actor, start, offset, radius, height) => {
    const steps = offset.lengthSq() > 0 ? 8 : 0;
    const point = new three.Vector3();
    for (let index = 0; index <= steps; index++) {
      point.set(start.x, start.y, start.z).addScaledVector(offset, steps ? index / steps : 0);
      const bounds = {
        min: { x: point.x - radius, y: point.y + tile * 0.002, z: point.z - radius },
        max: { x: point.x + radius, y: point.y + height, z: point.z + radius },
      };
      if (geometry) {
        const belowFeet = point.y * scale + 0.01;
        const support = geometry.findSupport(point.x * scale, point.z * scale, {
          belowFeet,
          clearanceFeet: height * scale,
        });
        if (!support || Math.abs(support.heightFeet - point.y * scale) > 0.05) return false;
        const feet = {
          min: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.min[axis] * scale])),
          max: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.max[axis] * scale])),
        };
        if (!geometry.isGroundSpaceClear(feet, belowFeet)) return false;
      } else {
        const grid = gm.spatial.worldToGrid(point.x, point.z);
        if (
          grid.gridX < 0 ||
          grid.gridY < 0 ||
          grid.gridX >= gm.cols ||
          grid.gridY >= gm.rows ||
          Math.abs(
            gm.getTerrainHeight(grid.gridX, grid.gridY) * gm.spatial.elevationUnit - point.y
          ) >
            tile * 0.01
        )
          return false;
      }
      const physical = world ? world.toCampaignBounds(gm.campaignMapId, bounds) : bounds;
      if (obstacles.some((obstacle) => boundsIntersectSolid(physical, obstacle, 1e-6)))
        return false;
      if (
        occupants.some(
          (other) =>
            other.token !== actor &&
            point.y < other.top &&
            point.y + height > other.position.y &&
            Math.hypot(point.x - other.position.x, point.z - other.position.z) <
              radius + other.radius
        )
      )
        return false;
    }
    return true;
  };
}

function stillCurrent(adapter, plan) {
  const gm = adapter.gameManager;
  return (
    (plan.detached ||
      (adapter._combatContacts?.get(plan.attacker) === plan &&
        adapter._combatContacts.get(plan.target) === plan)) &&
    gm.placedTokens.includes(plan.attacker) &&
    gm.placedTokens.includes(plan.target) &&
    plan.attacker.__threeMesh === plan.mesh &&
    plan.target.__threeMesh === plan.targetMesh &&
    plan.mesh.visible &&
    plan.targetMesh.visible &&
    samePoint(plan.attacker.world, plan.attackerWorld) &&
    samePoint(plan.target.world, plan.contact.origin) &&
    (plan.attacker.facingAngle ?? 0) === plan.attackerFacing &&
    (plan.target.facingAngle ?? 0) === plan.contact.facingAngle &&
    !plan.attacker.flightActive &&
    !plan.target.flightActive &&
    !gm.campaignMapFailure &&
    (gm.terrainEngine?.geometry ?? null) === plan.geometry &&
    (gm.terrainEngine?.geometry.revision ?? null) === plan.geometryRevision &&
    (gm.placeableMeshPool?._revision ?? null) === plan.sceneryRevision &&
    samePoint(plan.mesh.scale, plan.scale) &&
    (!plan.targetScale || samePoint(plan.targetMesh.scale, plan.targetScale)) &&
    ((!plan.detached && !plan.playing) ||
      plan.mesh.getObjectByName('EquippedWeapon') === plan.weapon) &&
    (!plan.combo?.emptyHands ||
      (!plan.mesh.getObjectByName('EquippedWeapon') &&
        !plan.mesh.getObjectByName('EquippedShield'))) &&
    (!plan.shield || plan.targetMesh.getObjectByName('EquippedShield') === plan.shield) &&
    (!plan.defence ||
      plan.defence.kind === 'whiff' ||
      allowsActiveEvasion(plan.attacker, plan.target)) &&
    ![...getTokenConditions(plan.attacker), ...getTokenConditions(plan.target)].some((condition) =>
      ['prone', 'unconscious', 'petrified', 'paralyzed'].includes(condition)
    )
  );
}

// -- Preparation and ownership --
async function _waitForCombatContact(token, targetId) {
  const target = this.gameManager.placedTokens.find((entry) => entry.id === targetId);
  const pending = new Set([this._combatContacts?.get(token), this._combatContacts?.get(target)]);
  await Promise.all([...pending].filter(Boolean).map((plan) => plan.finished));
}

function prepareHitReaction(adapter, plan, reaction, three) {
  const { targetData } = plan;
  const raw = targetData.actions[reaction.animation.key].getClip();
  const reactionKey =
    targetData.current === 'combatHitReaction0' ? 'combatHitReaction1' : 'combatHitReaction0';
  if (!targetData.actions[reactionKey]) {
    const clipped = three.AnimationUtils.subclip(
      raw,
      reactionKey,
      3,
      Math.round(raw.duration * 30) + 1,
      30
    );
    const action = targetData.mixer.clipAction(clipped);
    adapter._configureAction(action, reaction.animation, three);
    targetData.actions[reactionKey] = action;
    targetData.clips[reactionKey] = clipped.duration;
  }
  plan.reaction = {
    ...reaction,
    animation: { ...reaction.animation, key: reactionKey },
    playback: { ...reaction.playback, fadeIn: 0.04, fadeOut: 0.16 },
  };
}

async function prepareChainReaction(adapter, plan, three) {
  const { target, targetData, combo } = plan;
  const rig = combo.targetSample;
  const chest = rig.getObjectByName('mixamorigSpine2');
  const head = rig.getObjectByName('mixamorigHead');
  const hips = rig.getObjectByName('mixamorigHips');
  if (!chest?.isBone || !hips?.isBone || !head?.isBone)
    throw new Error('A linked hit needs a humanoid recoil rig');
  const height = plan.hitPoint.y;
  const point = new three.Vector3();
  const chestY = chest.getWorldPosition(point).y;
  const headY = head.getWorldPosition(point).y;
  const hipsY = hips.getWorldPosition(point).y;
  const side = chest.worldToLocal(plan.hitPoint.clone()).x;
  const torso = chestY - hipsY;
  const kind =
    height >= (chestY + headY) / 2
      ? 'head'
      : height < hipsY + torso * 0.6
        ? 'body'
        : Math.abs(side * rig.scale.x) > torso * 0.25
          ? side > 0
            ? 'left'
            : 'right'
          : 'chest';
  const { animation } = getManualAction(`action-${kind}-hit-preview`);
  await adapter._ensureTokenAnimation(target, animation);
  const clip = targetData.actions[animation.key].getClip();
  const duration = Math.min(plan.duration - plan.impactTime, combo.family === 'heavy' ? 0.42 : 0.3);
  if (duration < 0.17) throw new Error('The next strike leaves no readable hit reaction');
  const tracks = clip.tracks.flatMap((track) => {
    const match = /^(mixamorig(?:Spine\d?|Neck|Head))\.quaternion$/.exec(track.name);
    if (!match) return [];
    const sample = track.createInterpolant();
    return [
      {
        name: match[1],
        sample,
        inverse: new three.Quaternion().fromArray(sample.evaluate(0)).invert(),
      },
    ];
  });
  if (!tracks.length) throw new Error('The selected hit reaction has no upper-body tracks');
  const delta = new three.Quaternion();
  const neutral = new three.Quaternion();
  return {
    duration,
    restore(root) {
      restoreBonePose(root, combo.targetPose);
    },
    pose(root, seconds) {
      this.restore(root);
      const progress = seconds / duration;
      if (!(progress > 0 && progress < 1)) return;
      const weight = (1 - smooth((progress - 0.55) / 0.45)) * (combo.family === 'heavy' ? 1 : 0.85);
      for (const { name, sample, inverse } of tracks) {
        const bone = root.getObjectByName(name);
        if (!bone?.isBone) continue;
        delta.fromArray(sample.evaluate(Math.min(1, progress / 0.8) * clip.duration));
        bone.quaternion.multiply(delta.premultiply(inverse).slerp(neutral, 1 - weight));
      }
    },
  };
}

function freezeDefender(plan) {
  plan.position = plan.combo?.frame.position ?? plan.mesh.position.clone();
  plan.yaw = plan.combo?.frame.yaw ?? plan.mesh.rotation.y;
  plan.previousTimeScale = plan.targetData.mixer.timeScale;
  if (!(plan.previousTimeScale > 0)) throw new Error('Target animation playback is paused');
  if (plan.detached) return;
  plan.targetData.mixer.timeScale = 0;
  plan.frozen = true;
}

async function prepareProjectile(
  adapter,
  plan,
  definition,
  preview,
  origin,
  rotation,
  reaction,
  three
) {
  const { contact, targetMesh } = plan;
  const tile = adapter.gameManager.spatial.tileWorldSize;
  const { releaseTime, releaseHand } = definition.strike;
  if (!(releaseTime >= 0 && plan.impactTime > releaseTime && plan.impactTime < plan.duration))
    throw new Error('The projectile has no usable release and arrival timing');
  const scene = adapter.gameManager.threeSceneManager?.scene;
  const emitter = preview.getObjectByName(`mixamorig${releaseHand}Hand`);
  if (!scene || !emitter?.isBone) throw new Error('The projectile source is not available');
  const thrownStyle =
    contact.projectile === 'thrown'
      ? (contact.projectileWeapon ?? plan.weapon?.userData.weaponVisual)
      : null;
  if (contact.projectile === 'thrown' && !isThrownProjectileStyle(thrownStyle))
    throw new Error('The committed throw has no matching weapon appearance');
  const throwSpec = thrownStyle && THROWN_PROJECTILES[thrownStyle];
  const thrownWeapon =
    throwSpec && plan.weapon?.userData.weaponVisual === thrownStyle ? plan.weapon : null;
  const throwModel =
    thrownWeapon?.children[0] ??
    (throwSpec?.path ? await adapter._loadWeaponTemplate(throwSpec.path) : null);
  if (!stillCurrent(adapter, plan))
    throw new Error('The ranged participants changed while preparing the projectile');
  const body = sampleSkin(targetMesh, three);
  const center = bodySize(targetMesh, three).center;
  const toward = center.clone().sub(origin);
  toward.y = 0;
  if (toward.lengthSq() < 1e-8) throw new Error('The projectile has no horizontal aim direction');
  toward.normalize();
  const side = new three.Vector3(-toward.z, 0, toward.x);
  const authored = new three.Vector3(Math.cos(plan.entryFacing), 0, Math.sin(plan.entryFacing));
  const yawDelta = normalizedAngle(
    Math.atan2(authored.z, authored.x) - Math.atan2(toward.z, toward.x)
  );
  const aimYaw = rotation
    .clone()
    .premultiply(new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 1, 0), yawDelta));
  preview.position.copy(origin);
  preview.quaternion.copy(aimYaw);
  const mixer = new three.AnimationMixer(preview);
  const clip = adapter._tokenAnimationData.get(plan.attacker).actions[plan.key].getClip();
  const launch = new three.Vector3();
  const held = thrownWeapon?.clone(true);
  if (held) emitter.add(held);
  try {
    mixer.clipAction(clip).setLoop(three.LoopOnce, 1).play();
    mixer.setTime(releaseTime);
    neutralizePreviewRoots(adapter, plan.attacker, preview);
    preview.updateMatrixWorld(true);
    if (held) new three.Box3().setFromObject(held).getCenter(launch);
    else emitter.getWorldPosition(launch);
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(preview);
    held?.removeFromParent();
    preview.position.set(0, 0, 0);
    preview.quaternion.copy(rotation);
  }
  freezeDefender(plan);
  plan.offset = new three.Vector3();
  plan.worldOffset = new three.Vector3();
  plan.yawDelta = yawDelta;
  plan.alignmentStart = -0.01;
  plan.alignmentEnd = Math.min(0.14, releaseTime);
  plan.strikeHeight = center.y;
  const prop = throwSpec
    ? makeThrownProjectile(
        thrownStyle,
        tile * adapter._getTokenSizeMultiplier(plan.attacker),
        throwModel
      )
    : makeProjectile(contact.projectile, tile, contact.damageType);
  const bounds = new three.Box3().setFromObject(prop);
  const corners = boxCorners(bounds, three);
  const up = new three.Vector3(0, 1, 0);
  let axeEdge;
  if (thrownStyle === 'handaxe') {
    const edge = bladeVertices(prop, three).map((vertex) =>
      strikingPosition(vertex, new three.Vector3())
    );
    const middle = new three.Box3().setFromPoints(edge).getCenter(new three.Vector3());
    axeEdge = edge.reduce((closest, point) =>
      point.distanceToSquared(middle) < closest.distanceToSquared(middle) ? point : closest
    );
  }
  const ray = new three.Ray();
  function flight(end, stop) {
    const start = launch.clone();
    if (contact.projectile === 'arrow')
      start.addScaledVector(end.clone().sub(launch).normalize(), tile * 0.365);
    const delta = end.clone().sub(start);
    if (delta.lengthSq() < tile * tile * 0.0001)
      throw new Error('The displayed projectile has no flight space');
    const direction = delta.clone().normalize();
    const tumbleAxis = up.clone().cross(direction);
    if (tumbleAxis.lengthSq() < 1e-8) tumbleAxis.crossVectors(up, toward);
    tumbleAxis.normalize();
    // At impact the axe's cutting side (+X) leads, not the top of its shaft.
    const aim = axeEdge
      ? new three.Quaternion().setFromRotationMatrix(
          new three.Matrix4().makeBasis(
            direction,
            direction.clone().cross(tumbleAxis).normalize(),
            tumbleAxis.clone().negate()
          )
        )
      : new three.Quaternion().setFromUnitVectors(up, direction);
    if (stop && axeEdge) delta.sub(axeEdge.clone().applyQuaternion(aim));
    else if (stop && contact.projectile !== 'arrow')
      delta.addScaledVector(direction, -Math.max(0, bounds.max.y));
    if (delta.dot(direction) <= 0)
      throw new Error('The target is too close for the displayed projectile');
    const travelTime = plan.impactTime - releaseTime;
    const endTime = axeEdge
      ? Math.min(plan.duration, plan.impactTime + (stop ? 0.12 : 0.18))
      : undefined;
    const travelEnd = stop ? plan.impactTime : (endTime ?? releaseTime + travelTime * 1.24);
    const progress = (time) => Math.max(0, Math.min(time, travelEnd) - releaseTime) / travelTime;
    const position = (time) => start.clone().addScaledVector(delta, progress(time));
    const rotation = (time) =>
      throwSpec?.tumble
        ? aim
            .clone()
            .premultiply(
              new three.Quaternion().setFromAxisAngle(tumbleAxis, progress(time) * Math.PI * 4)
            )
        : aim;
    return {
      prop,
      scene,
      aim,
      releaseTime,
      endTime,
      arrow: contact.projectile === 'arrow',
      thrownWeapon,
      weaponWasVisible: thrownWeapon?.visible ?? false,
      position,
      rotation,
      sample(time) {
        const frame = new three.Matrix4().compose(
          position(time),
          rotation(time),
          new three.Vector3(1, 1, 1)
        );
        return {
          frame,
          regions: [corners.map((corner) => corner.clone().applyMatrix4(frame))],
        };
      },
    };
  }
  try {
    if (reaction) {
      ray.set(launch, center.clone().sub(launch).normalize());
      const distance = firstSkinContact(body, ray, three);
      if (!Number.isFinite(distance))
        throw new Error('The projectile cannot reach the target body');
      plan.delivery = flight(ray.at(distance + tile * 0.002, new three.Vector3()), true);
      prepareHitReaction(adapter, plan, reaction, three);
      return plan;
    }
    plan.strikeTravel = toward.clone();
    const options = await stationaryEvasionOptions(adapter, plan, definition, three);
    const width = Math.max(
      body.bounds.max.x - body.bounds.min.x,
      body.bounds.max.z - body.bounds.min.z
    );
    for (const defence of options) {
      const skinCache = new Map();
      const intercepts = defence.kind === 'shield' || defence.kind === 'ward';
      const laterals = intercepts
        ? [0]
        : !throwSpec
          ? [1, -1, 1.45, -1.45]
          : contact.profile === 'whiff'
            ? [1, -1, 1.45, -1.45, 2, -2]
            : [0, 0.45, -0.45, 1, -1, 1.45, -1.45];
      for (const lateral of laterals) {
        let endpoint = center.clone().addScaledVector(side, (width * 0.6 + tile * 0.06) * lateral);
        if (intercepts) {
          if (defence.kind === 'shield') plan.shield = targetMesh.getObjectByName('EquippedShield');
          defence.pose(defence.preview, defence.peak);
          const shield = defence.preview.getObjectByName(
            defence.kind === 'ward' ? 'CombatWard' : 'EquippedShield'
          );
          const aim = shield.getWorldPosition(new three.Vector3()).sub(launch).normalize();
          const surface = new three.Raycaster(launch, aim).intersectObject(shield, true)[0];
          if (!surface) continue;
          endpoint = surface.point;
        }
        const delivery = flight(endpoint, intercepts);
        const failure = await verifyStationaryEvasion(adapter, plan, preview, defence, three, {
          sampleStrike: delivery.sample,
          skinCache,
          strikeEnd: delivery.endTime,
        });
        if (!failure && stillCurrent(adapter, plan)) {
          plan.delivery = delivery;
          return plan;
        }
      }
    }
    throw new Error('No checked projectile path clears the defender');
  } finally {
    if (!plan.delivery) releaseCombatProp(prop);
  }
}

async function _prepareCombatContact(token, definition, key, requested, flow = null) {
  const committedContact =
    requested.result === 'miss' ? copyCombatDefence(requested) : copyCombatContact(requested);
  const committedDefinition = flow?.committedDefinition ?? definition;
  if (!matchesStrikePlacement(committedDefinition.strike, committedContact))
    throw new Error('The committed melee placement does not match the reviewed strike');
  if (
    committedContact.result === 'miss' &&
    !matchesCombatDefence(committedContact, committedDefinition)
  )
    throw new Error('The committed dodge does not match the reviewed attack arc');
  const contact =
    flow?.authored === 'unarmed'
      ? {
          ...committedContact,
          limb: definition.strike.limb,
          ...(['upper', 'low'].includes(committedContact.profile)
            ? { profile: definition.strike.evasion }
            : {}),
        }
      : committedContact;
  const target = this.gameManager.placedTokens.find((entry) => entry.id === contact.targetId);
  if (
    !target ||
    target === token ||
    (token.mapId ?? 'map-main') !== contact.mapId ||
    (target.mapId ?? 'map-main') !== contact.mapId ||
    !samePoint(target.world, contact.origin) ||
    (target.facingAngle ?? 0) !== contact.facingAngle
  )
    throw new Error('The committed melee target no longer matches this placement');
  const tile = this.gameManager.spatial.tileWorldSize;
  if (
    !contact.projectile &&
    Math.hypot(
      target.world.x - token.world.x,
      target.world.y - token.world.y,
      target.world.z - token.world.z
    ) >
      tile + 1e-6
  )
    throw new Error('The melee target is outside the supported five-foot presentation range');
  const data = this._tokenAnimationData.get(token);
  let finish;
  const plan = {
    attacker: token,
    target,
    contact,
    committedContact,
    attackerWorld: { ...token.world },
    attackerFacing: token.facingAngle ?? 0,
    entryFacing: flow?.frame.facing ?? this._combatAimFacings?.get(token) ?? token.facingAngle ?? 0,
    combo: flow,
    detached: !!flow,
    mesh: token.__threeMesh,
    weapon: token.__threeMesh.getObjectByName('EquippedWeapon'),
    targetMesh: target.__threeMesh,
    scale: token.__threeMesh.scale.clone(),
    targetScale: target.__threeMesh?.scale.clone() ?? null,
    geometry: this.gameManager.terrainEngine?.geometry ?? null,
    geometryRevision: this.gameManager.terrainEngine?.geometry.revision ?? null,
    sceneryRevision: this.gameManager.placeableMeshPool?._revision ?? null,
    impactTime: definition.strike.impactTime,
    alignmentStart: definition.strike.alignmentStart ?? 0,
    alignmentEnd: definition.strike.alignmentEnd ?? definition.strike.impactTime,
    recoveryStart: flow?.gatherForDefence
      ? Math.max(definition.strike.impactTime + 0.15, data.clips[key] - 0.18)
      : (definition.strike.recoveryStart ?? definition.strike.impactTime + 0.05),
    reverseStep: definition.strike.reverseStep === true,
    prepareDuration: definition.playback.prepareDuration ?? 0,
    duration: data.clips[key],
    key,
    playing: false,
    finished: new Promise((resolve) => {
      finish = resolve;
    }),
    finish: () => finish(),
  };
  if (!plan.detached) ownContact(this, plan);
  try {
    await target.__threeMeshPromise;
    plan.targetMesh = target.__threeMesh;
    plan.targetScale ??= target.__threeMesh?.scale.clone() ?? null;
    const targetData = this._tokenAnimationData.get(target);
    if (!targetData || !stillCurrent(this, plan))
      throw new Error('The melee target changed while loading its appearance');
    plan.targetData = targetData;
    const availability = this.getManualActionAvailability(target, 'action-hit', { approved: true });
    if (!availability.allowed) throw new Error(availability.reason);
    if (!plan.detached) {
      this.recordStablePlacement(token);
      this.recordStablePlacement(target);
    }
    const reaction = contact.result === 'miss' ? null : getManualAction('action-hit');
    if (contact.result === 'miss' && this._getManualAnimationState(target))
      throw new Error('Finish the defender visual action before playing its matched dodge');
    if (reaction && !plan.detached) await this._ensureTokenAnimation(target, reaction.animation);
    const three = await this._getThree();
    const model = await this._cloneTemplate(data.templateRoot);
    if (!model || !stillCurrent(this, plan))
      throw new Error('The melee participants changed while loading their animation');
    const weapon = token.__threeMesh.getObjectByName('EquippedWeapon');
    if (contact.weapon && weapon?.userData.weaponVisual !== contact.weapon)
      throw new Error('The displayed weapon changed before melee contact');
    plan.weapon = weapon;
    const preview = new three.Group();
    const origin = new three.Vector3();
    const rotation = new three.Quaternion();
    const scale = new three.Vector3();
    token.__threeMesh.updateWorldMatrix(true, true);
    token.__threeMesh.matrixWorld.decompose(origin, rotation, scale);
    if (flow) {
      origin.copy(flow.frame.world);
      rotation.copy(flow.frame.rotation);
      scale.copy(flow.frame.scale);
    }
    preview.quaternion.copy(rotation);
    preview.scale.copy(scale);
    preview.add(model);
    if (contact.projectile)
      return await prepareProjectile(
        this,
        plan,
        definition,
        preview,
        origin,
        rotation,
        reaction,
        three
      );
    const preparedWeapon = weapon?.clone(true);
    if (preparedWeapon) model.getObjectByName('mixamorigRightHand').add(preparedWeapon);
    const heavy = HEAVY_BLADE_ACTIONS.some(({ id }) => id === definition.id);
    if (heavy && plan.prepareDuration > 0) {
      const { x, z } = plan.attackerWorld;
      const dx = contact.origin.x - x;
      const dz = contact.origin.z - z;
      if (Math.hypot(dx, dz) > 1e-8)
        plan.prepareYaw = normalizedAngle(plan.entryFacing - Math.atan2(dz, dx));
    }
    const mixer = new three.AnimationMixer(preview);
    const action = mixer.clipAction(data.actions[key].getClip()).setLoop(three.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    mixer.setTime(plan.impactTime);
    for (const root of this._rootBones.get(token)) {
      const bone = model.getObjectByName(root.bone.name);
      bone.position.x = root.basePosition.x;
      bone.position.z = root.basePosition.z;
    }
    applyBladeEdge(preparedWeapon, key, plan.impactTime, plan.duration);
    preview.updateMatrixWorld(true);
    const ownBody = bodySize(preview, three);
    const clearanceHeight = Math.max(
      ownBody.top,
      bodySize(token.__threeMesh, three).top - origin.y
    );
    const targetSample = flow?.targetSample ?? target.__threeMesh;
    const targetBody = bodySize(targetSample, three);
    const direction = targetBody.center.clone().sub(origin);
    direction.y = 0;
    if (direction.lengthSq() < 1e-8)
      throw new Error('Melee participants have no usable separation');
    direction.normalize();
    const side = new three.Vector3(-direction.z, 0, direction.x);
    const body = sampleSkin(targetSample, three);
    const ray = new three.Ray();
    const sampleStrike =
      contact.result === 'miss' ? strikeVolume(preview, contact, tile, three) : null;
    const cutting = strikingVertices(preview, contact, three, tile);
    const positions = cutting.map((point) => strikingPosition(point, new three.Vector3()));
    plan.strikeHeight =
      positions.reduce((sum, point) => sum + origin.y + point.y, 0) / positions.length;
    const impactPose = captureBonePose(preview);
    const impactBlade = heavy ? preparedWeapon.quaternion.clone() : null;
    const incomingTime = Math.max(0, plan.impactTime - 2 / 30);
    let incomingCenter;
    if (contact.result === 'miss' && !['shield', 'ward'].includes(contact.profile)) {
      action.reset().play();
      mixer.setTime(incomingTime);
      neutralizePreviewRoots(this, token, preview);
      applyBladeEdge(preparedWeapon, key, incomingTime, plan.duration);
      preview.updateMatrixWorld(true);
      incomingCenter = new three.Vector3();
      const point = new three.Vector3();
      for (const vertex of cutting) incomingCenter.add(strikingPosition(vertex, point));
      incomingCenter.divideScalar(cutting.length);
    }
    const stepped = definition.animation.stepApproach;
    const light =
      flow?.authored === 'light' || LIGHT_SWORD_ACTIONS.some(({ id }) => id === definition.id);
    if (stepped || light || flow?.authored === 'unarmed') {
      const at = (time) => {
        action.reset().play();
        mixer.setTime(time);
        neutralizePreviewRoots(this, token, preview);
        return stepAnkles(preview, three);
      };
      if (stepped && !flow)
        plan.recoveryStart = Math.max(plan.impactTime, plan.duration - plan.alignmentEnd);
      plan.footwork = {
        three,
        origin,
        tile,
        start: at(plan.alignmentStart),
        approach: at(plan.alignmentEnd),
        retreat: at(plan.recoveryStart),
        end: at(plan.duration),
      };
    }
    let opening;
    if (flow?.frame.pose && plan.prepareDuration > 0) {
      action.reset().play();
      mixer.setTime(0);
      neutralizePreviewRoots(this, token, preview);
      opening = captureBonePose(preview);
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(preview);
    freezeDefender(plan);
    // Test the defender's space from the entering pose of this beat, not the pre-burst guard.
    const retained = flow?.frame.body
      ? { token, position: flow.frame.world, ...flow.frame.body }
      : null;
    const clearance = lungeClearance(this, contact.mapId, three, retained);
    const aimGroups = new Map();
    const block = ['shield', 'ward'].includes(contact.profile)
      ? (await stationaryEvasionOptions(this, plan, definition, three))[0]
      : null;
    let intercept;
    let shieldRay;
    let shieldBounds;
    let shieldCenter;
    if (block) {
      plan.shield = target.__threeMesh.getObjectByName('EquippedShield');
      block.pose(block.preview, block.peak);
      intercept = block.preview.getObjectByName(
        contact.profile === 'ward' ? 'CombatWard' : 'EquippedShield'
      );
      shieldRay = new three.Raycaster();
      shieldBounds = new three.Box3().setFromObject(intercept);
      shieldCenter = intercept.getWorldPosition(new three.Vector3());
    }
    // A broad axe head can meet the plate nearer its rim without clipping the
    // defender. Measure the plate's usable span, not just the defender's width.
    const samplePlate = block && heavy;
    const plateSpan = samplePlate ? shieldBounds.getSize(new three.Vector3()) : null;
    const lateralRadius = plateSpan
      ? (Math.abs(side.x) * plateSpan.x + Math.abs(side.z) * plateSpan.z) * 0.5
      : targetBody.radius;
    // The full authored greatsword path and broad greataxe head can need a wider near miss.
    const broadMiss =
      heavy &&
      ['greatsword', 'greataxe'].includes(contact.weapon) &&
      contact.result === 'miss' &&
      !block;
    const broadWhiff = broadMiss && contact.profile === 'whiff';
    const sword = contact.weapon === 'greatsword';
    const broadGap = sword ? (broadWhiff ? 0.25 : 0.22) : broadWhiff ? 0.28 : 0.23;
    const missGap = tile * (broadMiss ? broadGap : heavy ? 0.15 : 0.11);
    // The knee and uppercut fight from a closer planted stance than a fully extended strike.
    const reachLimit = tile * (flow?.authored === 'unarmed' ? 0.7 : 0.6);
    const lateralOptions = block
      ? samplePlate
        ? [0, -0.55, 0.55, -0.82, 0.82]
        : [0, -0.65, 0.65]
      : contact.profile === 'whiff'
        ? broadWhiff
          ? [-2.8, 2.8, -2, 2, -1.4, 1.4, 0]
          : [-2, 2, -1.4, 1.4, 0]
        : contact.result === 'miss'
          ? broadMiss
            ? [-2.4, 2.4, -1.4, 1.4, 0, -0.7, 0.7]
            : [-1.4, 1.4, 0, -0.7, 0.7]
          : [0, -0.7, 0.7];
    for (const position of positions) {
      const height = origin.y + position.y;
      if (
        height < (shieldBounds?.min.y ?? targetBody.minimumY) ||
        height > (shieldBounds?.max.y ?? targetBody.maximumY)
      )
        continue;
      const reach = Math.hypot(position.x, position.z);
      if (!(reach > 0)) continue;
      for (const lateral of lateralOptions) {
        const from = new three.Vector3(origin.x, height, origin.z);
        const aim = (shieldCenter ?? targetBody.center)
          .clone()
          .addScaledVector(side, lateralRadius * lateral);
        aim.y = height;
        const toward = aim.sub(from).normalize();
        shieldRay?.set(from, toward);
        const distanceToSkin = shieldRay
          ? (shieldRay.intersectObject(intercept, true)[0]?.distance ?? Infinity)
          : firstSkinContact(body, ray.set(from, toward), three);
        if (distanceToSkin === Infinity && (block || contact.result === 'hit')) continue;
        const approach =
          distanceToSkin === Infinity
            ? targetBody.center.clone().sub(from).dot(toward) - targetBody.radius
            : distanceToSkin;
        const gap = contact.result === 'miss' && !block ? -missGap : tile * 0.002;
        const reachAdjustment = approach + gap - reach;
        // Let the matched dodge clear the cut without pulling the attacker backwards.
        const distance =
          heavy && contact.result === 'miss' && !block && contact.profile !== 'whiff'
            ? Math.max(0, reachAdjustment)
            : reachAdjustment;
        if (Math.abs(distance) > reachLimit) continue;
        const offset = toward.clone().multiplyScalar(distance);
        const actualOffset = plan.combo
          ? origin.clone().sub(plan.combo.anchor.world).add(offset)
          : offset;
        if (actualOffset.length() > reachLimit) continue;
        const yaw = normalizedAngle(
          Math.atan2(position.z, position.x) - Math.atan2(toward.z, toward.x)
        );
        if (!clearance(token, plan.attackerWorld, actualOffset, ownBody.radius, clearanceHeight))
          continue;
        if (plan.combo && !clearance(token, origin, offset, ownBody.radius, clearanceHeight))
          continue;
        const entry = {
          lateral,
          offset,
          hitPoint: from.clone().addScaledVector(toward, approach),
          yaw:
            plan.prepareYaw === undefined
              ? yaw
              : plan.prepareYaw + normalizedAngle(yaw - plan.prepareYaw),
          score:
            Math.abs(distance) +
            Math.abs(normalizedAngle(yaw - (plan.prepareYaw ?? 0))) * tile * (heavy ? 0.15 : 0.05),
          outside: Math.abs(lateral) > 1,
        };
        if (!aimGroups.has(lateral)) aimGroups.set(lateral, []);
        aimGroups.get(lateral).push(entry);
      }
    }
    const aims = [...aimGroups.values()].flatMap((group) => {
      group.sort((a, b) => a.score - b.score);
      const indices =
        contact.result === 'hit'
          ? [0]
          : [...new Set([0, Math.floor((group.length - 1) / 2), group.length - 1])];
      return indices.map((index) => group[index]);
    });
    if (incomingCenter && aims.length) {
      const reference = aims.reduce((best, aim) => (aim.score < best.score ? aim : best));
      const up = new three.Vector3(0, 1, 0);
      const approach = alignmentWeight(plan, incomingTime);
      const impact = positions
        .reduce((sum, point) => sum.add(point), new three.Vector3())
        .divideScalar(positions.length)
        .applyAxisAngle(up, reference.yaw)
        .add(reference.offset);
      plan.strikeTravel = impact.sub(
        incomingCenter
          .applyAxisAngle(
            up,
            alignmentYaw(plan, reference.yaw, incomingTime, plan.prepareDuration + incomingTime)
          )
          .addScaledVector(reference.offset, approach)
      );
    }
    const options = block
      ? [block]
      : contact.result === 'miss'
        ? await stationaryEvasionOptions(this, plan, definition, three)
        : [null];
    const failures = new Set();
    let accepted = false;
    for (const defence of options) {
      if (!stillCurrent(this, plan))
        throw new Error('The melee participants changed during stationary evasion preparation');
      plan.defence = defence;
      const skinCache = new Map();
      let avoidedSkin = null;
      if (defence) {
        defence.pose(defence.preview, defence.peak);
        avoidedSkin = sampleSkin(defence.preview, three);
        skinCache.set(defence.poseKey(defence.peak), avoidedSkin);
        const bounds = avoidedSkin.bounds;
        const radius = Math.hypot(
          Math.max(
            Math.abs(bounds.min.x - contact.origin.x),
            Math.abs(bounds.max.x - contact.origin.x)
          ),
          Math.max(
            Math.abs(bounds.min.z - contact.origin.z),
            Math.abs(bounds.max.z - contact.origin.z)
          )
        );
        if (
          !clearance(
            target,
            contact.origin,
            new three.Vector3(),
            radius,
            bounds.max.y - contact.origin.y
          )
        ) {
          failures.add('The defender has no clear supported space for stationary evasion');
          continue;
        }
      }
      restoreBonePose(preview, impactPose);
      if (impactBlade) preparedWeapon.quaternion.copy(impactBlade);
      preview.position.set(0, 0, 0);
      preview.quaternion.copy(rotation);
      preview.updateMatrixWorld(true);
      const goals = new Map();
      for (const candidate of aims) {
        const { lateral, offset, yaw, score } = candidate;
        if (goals.has(lateral) && score >= goals.get(lateral).score) continue;
        if (avoidedSkin) {
          preview.position.copy(origin).add(offset);
          preview.quaternion
            .copy(rotation)
            .premultiply(new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 1, 0), yaw));
          preview.updateMatrixWorld(true);
          if (!sweepClearsSkin(sampleStrike(), null, avoidedSkin, null, tile * 0.02, three))
            continue;
        }
        goals.set(lateral, candidate);
      }
      preview.position.set(0, 0, 0);
      preview.quaternion.copy(rotation);
      if (!goals.size) {
        failures.add(`${defence?.kind ?? 'hit'} has no clear supported body-aligned approach`);
        continue;
      }
      for (const best of [...goals.values()]
        .sort(
          (a, b) =>
            (defence?.kind === 'hop'
              ? Number(a.outside) - Number(b.outside)
              : Number(b.outside) - Number(a.outside)) || a.score - b.score
        )
        .slice(0, samplePlate || broadMiss ? lateralOptions.length : 3)) {
        preview.position.set(0, 0, 0);
        preview.quaternion.copy(rotation);
        const end = origin.clone().add(best.offset);
        const parent = token.__threeMesh.parent;
        plan.offset = parent
          ? parent.worldToLocal(end).sub(parent.worldToLocal(origin.clone()))
          : best.offset;
        plan.yawDelta = best.yaw;
        plan.worldOffset = best.offset;
        plan.hitPoint = best.hitPoint;
        if (flow) {
          const strikeWorld = origin.clone().add(plan.worldOffset);
          const strikeYaw = plan.yaw + plan.yawDelta;
          if (flow.gatherForDefence) {
            const gather = 0.3;
            plan.exit = {
              position: plan.position.clone().add(plan.offset).lerp(flow.anchor.position, gather),
              world: strikeWorld.clone().lerp(flow.anchor.world, gather),
              yaw: strikeYaw + normalizedAngle(flow.anchor.yaw - strikeYaw) * gather,
            };
          } else if (!flow.keepReach) plan.exit = flow.anchor;
          if (
            plan.exit &&
            !clearance(
              token,
              strikeWorld,
              plan.exit.world.clone().sub(strikeWorld),
              ownBody.radius,
              clearanceHeight
            )
          )
            continue;
        }
        if (opening && plan.footwork) poseHandoff(plan, preview, origin, rotation, opening, three);
        preview.position.set(0, 0, 0);
        preview.quaternion.copy(rotation);
        if (defence) {
          const failure = await verifyStationaryEvasion(this, plan, preview, defence, three, {
            clearance,
            sampleStrike,
            skinCache,
          });
          if (failure) {
            failures.add(failure);
            continue;
          }
        } else if (
          opening &&
          !handoffClearsSkin(plan, preview, origin, rotation, opening, body, tile, three)
        ) {
          failures.add('The next wind-up does not clear the target during the handoff');
          continue;
        }
        accepted = true;
        break;
      }
      if (accepted) break;
    }
    if (!accepted) {
      if (contact.result === 'miss')
        throw Object.assign(
          new Error(`No stationary evasion clears this attack: ${[...failures].join('; ')}`),
          { code: 'unverified-stationary-evasion' }
        );
      throw Object.assign(
        new Error('There is no clear supported lunge that reaches the target body'),
        {
          code: 'unreachable-melee-contact',
        }
      );
    }
    if (flow) {
      plan.clearance = { radius: ownBody.radius, height: clearanceHeight, origin, three, retained };
      if (flow.keepReach) {
        const endMixer = new three.AnimationMixer(preview);
        const endAction = endMixer
          .clipAction(data.actions[key].getClip())
          .setLoop(three.LoopOnce, 1);
        endAction.clampWhenFinished = true;
        endAction.play();
        endMixer.setTime(plan.duration);
        neutralizePreviewRoots(this, token, preview);
        const yaw = plan.exit?.yaw ?? plan.yaw + plan.yawDelta;
        const angle = normalizedAngle(yaw - plan.yaw);
        const turn = new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 1, 0), angle);
        const world = plan.exit?.world ?? origin.clone().add(plan.worldOffset);
        const heading = rotation.clone().premultiply(turn);
        preview.position.copy(world);
        preview.quaternion.copy(heading);
        preview.updateMatrixWorld(true);
        const { radius, top } = bodySize(preview, three);
        plan.nextFrame = {
          position: plan.exit?.position ?? plan.position.clone().add(plan.offset),
          world,
          rotation: heading,
          scale,
          yaw,
          facing: plan.entryFacing - angle,
          pose: captureBonePose(preview),
          body: { radius, top },
          limb: contact.limb,
        };
        endMixer.uncacheRoot(preview);
      }
      if (reaction) plan.hitResponse = await prepareChainReaction(this, plan, three);
      if (!stillCurrent(this, plan))
        throw new Error('The linked strike changed during preparation');
    }
    if (contact.result === 'miss') {
      // Another creature or door can move while the full sweep yields.
      const currentClearance = lungeClearance(this, contact.mapId, three, retained);
      const { radius, height } = plan.defenderClearance;
      if (
        !stillCurrent(this, plan) ||
        !currentClearance(
          token,
          plan.attackerWorld,
          plan.worldOffset,
          ownBody.radius,
          clearanceHeight
        ) ||
        !currentClearance(target, contact.origin, new three.Vector3(), radius, height)
      )
        throw new Error('The melee space changed during stationary evasion preparation');
      return plan;
    }
    if (!flow) prepareHitReaction(this, plan, reaction, three);
    return plan;
  } catch (error) {
    if (!plan.detached) this._releaseCombatContact(plan);
    throw error;
  }
}

function ownContact(adapter, plan) {
  adapter._combatContacts ??= new Map();
  adapter._combatContacts.set(plan.attacker, plan);
  adapter._combatContacts.set(plan.target, plan);
}

function _activateCombatContact(plan) {
  if (
    !plan.detached ||
    !stillCurrent(this, plan) ||
    this._combatContacts?.has(plan.attacker) ||
    this._combatContacts?.has(plan.target) ||
    this._getManualAnimationState(plan.attacker) ||
    this._getManualAnimationState(plan.target) ||
    !samePoint(plan.mesh.position, plan.position) ||
    Math.abs(normalizedAngle(plan.mesh.rotation.y - plan.yaw)) > 1e-6 ||
    !(plan.targetData.mixer.timeScale > 0)
  )
    return false;
  const { radius, height, origin, three, retained } = plan.clearance;
  const clear = lungeClearance(this, plan.contact.mapId, three, retained);
  if (
    !clear(plan.attacker, origin, plan.worldOffset, radius, height) ||
    (plan.defenderClearance &&
      !clear(
        plan.target,
        plan.contact.origin,
        new three.Vector3(),
        plan.defenderClearance.radius,
        plan.defenderClearance.height
      ))
  )
    return false;
  plan.previousTimeScale = plan.targetData.mixer.timeScale;
  plan.detached = false;
  ownContact(this, plan);
  return true;
}

function _releaseCombatContact(plan) {
  if (plan.released) return;
  plan.released = true;
  plan.playing = false;
  plan.restoreAttackStep?.();
  const { delivery } = plan;
  if (delivery) {
    releaseCombatProp(delivery.prop);
    if (delivery.arrow) positionBowString(plan.weapon);
    if (delivery.thrownWeapon) delivery.thrownWeapon.visible = delivery.weaponWasVisible;
  }
  if (this._combatContacts?.get(plan.attacker) === plan) this._combatContacts.delete(plan.attacker);
  if (this._combatContacts?.get(plan.target) === plan) this._combatContacts.delete(plan.target);
  try {
    if (plan.frozen) (plan.defence ?? plan.hitResponse)?.restore(plan.targetMesh);
    if (plan.attacker.__threeMesh === plan.mesh && !plan.keepComboPlacement) {
      this._positionMesh(plan.mesh, plan.attacker);
      this._applyOrientationImmediate(plan.attacker, plan.attacker.facingAngle ?? 0);
    }
    if (plan.target.__threeMesh === plan.targetMesh)
      this._applyOrientationImmediate(plan.target, plan.target.facingAngle ?? 0);
  } finally {
    if (plan.frozen) plan.targetData.mixer.timeScale = plan.previousTimeScale;
    plan.frozen = false;
    plan.finish();
  }
}

function _cancelCombatContact(token) {
  const plan = this._combatContacts?.get(token);
  if (!plan) return;
  const manual = this._getManualAnimationState(plan.attacker);
  if (manual?.combatPlacement === plan) {
    this._clearManualAnimationState(plan.attacker);
    this._setAnimation(plan.attacker, 'idle', { force: true, __releaseManual: true });
  } else this._releaseCombatContact(plan);
}

function _advanceCombatContact(token, manual) {
  const plan = manual.combatPlacement;
  if (!plan?.playing) return;
  if (!stillCurrent(this, plan)) {
    this._cancelCombatContact(token);
    return;
  }
  const data = this._tokenAnimationData.get(token);
  const action = data.actions[plan.key];
  const { delivery } = plan;
  const recoilAt = plan.hitResponse && plan.impactTime + plan.hitResponse.duration * 0.45;
  const nextBeat =
    delivery && !delivery.released
      ? delivery.releaseTime
      : !plan.impacted
        ? plan.impactTime
        : recoilAt && !plan.responseShown
          ? recoilAt
          : null;
  const requested = plan.finishPlayback ? plan.duration : action.time;
  const presentBeat = nextBeat !== null && requested >= nextBeat - 1e-6;
  if (presentBeat || action.time !== requested) {
    // Render the actual release or impact pose even when a frame steps over its marker.
    action.time = presentBeat ? nextBeat : requested;
    data.mixer.update(0);
    for (const { bone, basePosition } of this._rootBones.get(token)) {
      bone.position.x = basePosition.x;
      bone.position.z = basePosition.z;
    }
  }
  const time = action.time;
  const elapsed = manual.preparation?.elapsed ?? plan.prepareDuration + time;
  const weight = alignmentWeight(plan, time);
  plan.mesh.position.copy(plan.position).addScaledVector(plan.offset, weight);
  plan.mesh.rotation.y = plan.yaw + alignmentYaw(plan, plan.yawDelta, time, elapsed);
  if (returningFromStrike(plan, time)) {
    plan.mesh.position.addScaledVector(plan.exit.position.clone().sub(plan.position), 1 - weight);
    plan.mesh.rotation.y += normalizedAngle(plan.exit.yaw - plan.yaw) * (1 - weight);
  }
  plan.restoreAttackStep =
    plantAttackHandoff(plan.mesh, plan, elapsed) ?? plantAttackStep(plan.mesh, plan, time);
  this._applyBowFacing(token);
  plan.mesh.updateMatrixWorld(true);
  if (delivery?.endTime !== undefined && time >= delivery.endTime) {
    delivery.prop.removeFromParent();
  } else if (delivery && (time >= delivery.releaseTime || delivery.arrow)) {
    const { prop, scene, aim, position, rotation, releaseTime, thrownWeapon } = delivery;
    if (!prop.parent) scene.add(prop);
    if (time >= releaseTime) {
      delivery.released = true;
      prop.position.copy(position(time));
      if (thrownWeapon) thrownWeapon.visible = false;
      if (delivery.arrow) positionBowString(plan.weapon);
    } else {
      const nock = plan.mesh.getObjectByName('mixamorigRightHand');
      const length = this.gameManager.spatial.tileWorldSize * 0.365;
      nock.getWorldPosition(prop.position);
      positionBowString(plan.weapon, prop.position);
      prop.position.add(prop.position.clone().set(0, length, 0).applyQuaternion(aim));
    }
    prop.quaternion.copy(rotation(time));
  }
  if (plan.defence) {
    this._poseCombatDefence(plan, elapsed);
    if (time >= plan.impactTime - 1e-6) plan.impacted = true;
  } else if (plan.hitResponse) {
    plan.hitResponse.pose(plan.targetMesh, time - plan.impactTime);
    if (time >= plan.impactTime - 1e-6) plan.impacted = true;
    if (time >= recoilAt - 1e-6) plan.responseShown = true;
    plan.targetMesh.updateMatrixWorld(true);
  } else if (!plan.impacted && time >= plan.impactTime - 1e-6) {
    plan.impacted = true;
    plan.targetData.mixer.timeScale = plan.previousTimeScale;
    plan.frozen = false;
    plan.reactionFinished = this._startPreparedTokenAction(
      plan.target,
      plan.reaction,
      plan.reaction.animation.key,
      { waitForFinish: manual.waitForFinish }
    );
  }
  if (plan.finishPlayback && !presentBeat) plan.finishPlayback();
}

export function installMeleeContactMethods(prototype) {
  Object.assign(prototype, {
    _waitForCombatContact,
    _prepareCombatContact,
    _activateCombatContact,
    _releaseCombatContact,
    _cancelCombatContact,
    _advanceCombatContact,
    _startCombatDefence,
    _poseCombatDefence,
  });
}
