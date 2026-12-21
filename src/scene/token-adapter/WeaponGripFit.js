const fits = new WeakMap();
class GripFitUnavailable extends Error {}

function posedSurfaces(root, hand, three) {
  const surfaces = [];
  const inverse = hand.matrixWorld.clone().invert();
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const geometry = mesh.geometry;
    const matrix = inverse.clone().multiply(mesh.matrixWorld);
    const points = Array.from({ length: geometry.getAttribute('position').count }, (_, index) =>
      mesh.getVertexPosition(index, new three.Vector3()).applyMatrix4(matrix)
    );
    const triangles = [];
    const at = (index) => points[geometry.index?.getX(index) ?? index];
    for (let index = 0; index < (geometry.index?.count ?? points.length); index += 3)
      triangles.push(new three.Triangle(at(index), at(index + 1), at(index + 2)));
    surfaces.push({ triangles, bounds: new three.Box3().setFromPoints(points) });
  });
  return surfaces;
}

function rayDistances(surfaces, point, direction, three, epsilon) {
  const ray = new three.Ray(point, direction);
  const hit = new three.Vector3();
  return surfaces.map(({ triangles, bounds }) => {
    if (!ray.intersectsBox(bounds)) return [];
    const distances = [];
    for (const triangle of triangles)
      if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) {
        const distance = hit.distanceTo(point);
        if (distance > epsilon) distances.push(distance);
      }
    distances.sort((a, b) => a - b);
    return distances.filter(
      (distance, index) => !index || distance - distances[index - 1] > epsilon
    );
  });
}

function containsSkin(surfaces, point, three) {
  // Open cuffs make ray parity direction-dependent; use the surface winding instead.
  const a = new three.Vector3();
  const b = new three.Vector3();
  const c = new three.Vector3();
  const cross = new three.Vector3();
  return surfaces.some(({ triangles, bounds }) => {
    if (!bounds.containsPoint(point)) return false;
    let angle = 0;
    for (const triangle of triangles) {
      a.subVectors(triangle.a, point);
      b.subVectors(triangle.b, point);
      c.subVectors(triangle.c, point);
      const la = a.length(),
        lb = b.length(),
        lc = c.length();
      angle +=
        2 *
        Math.atan2(
          a.dot(cross.crossVectors(b, c)),
          la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb
        );
    }
    return Math.abs(angle) > 2 * Math.PI;
  });
}

function solveWeaponGrip(root, hand, pose, three) {
  const previous = pose.map(({ bone }) => bone.quaternion.clone());
  try {
    for (const { bone, grip } of pose) bone.quaternion.copy(grip);
    root.updateMatrixWorld(true);
    const joint = (part) => hand.getObjectByName(hand.name + part);
    const local = (bone) => hand.worldToLocal(bone.getWorldPosition(new three.Vector3()));
    const leading = joint('Index1');
    const trailing = joint('Pinky1') || joint('Ring1');
    if (!leading?.isBone || !trailing?.isBone)
      throw new Error('The equipped hand has no compatible knuckle joints');
    const index = local(leading);
    const outer = local(trailing);
    const span = index.distanceTo(outer);
    const axis = index.clone().sub(outer).normalize();
    const centers = [];
    const curlAxes = [];
    for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const name = `${hand.name}${finger}`;
      const second = hand.getObjectByName(`${name}2`);
      const third = hand.getObjectByName(`${name}3`);
      if (!second?.isBone || !third?.isBone) continue;
      // GLB rigs can export the fingertip as a leaf node or omit it entirely.
      const tip =
        third.getObjectByName(`${name}4`) ||
        third.getObjectByName(
          `${finger.toLowerCase()}_04_leaf_${hand.name.includes('Left') ? 'l' : 'r'}`
        );
      const a = local(second);
      const b = local(third);
      // Without a marker, extend the preceding segment in the posed distal frame.
      const c = tip ? local(tip) : hand.worldToLocal(third.localToWorld(third.position.clone()));
      const ab = b.clone().sub(a);
      const ac = c.clone().sub(a);
      const cross = ab.clone().cross(ac);
      if (cross.lengthSq() <= 1e-12 * ab.lengthSq() * ac.lengthSq()) continue;
      const curlAxis = cross.clone().normalize();
      if (curlAxis.dot(axis) < 0) curlAxis.negate();
      curlAxes.push(curlAxis);
      centers.push(
        a.clone().add(
          ac
            .clone()
            .cross(cross)
            .multiplyScalar(ab.lengthSq())
            .add(cross.clone().cross(ab).multiplyScalar(ac.lengthSq()))
            .divideScalar(2 * cross.lengthSq())
        )
      );
    }
    if (!centers.length) throw new Error('The equipped hand has no curved grasp to fit');
    axis.copy(
      curlAxes.reduce((sum, direction) => sum.add(direction), new three.Vector3()).normalize()
    );
    const u = index.clone().add(outer).multiplyScalar(0.5);
    u.addScaledVector(axis, -u.dot(axis)).normalize();
    const normal = u.clone().cross(axis).normalize();
    const center = centers
      .reduce((sum, point) => sum.add(point), new three.Vector3())
      .divideScalar(centers.length);
    const candidates = [];
    for (const along of [-0.25, 0, 0.25])
      for (const du of [-0.5, -0.25, 0, 0.25, 0.5])
        for (const dv of [-0.5, -0.25, 0, 0.25, 0.5])
          candidates.push(
            center
              .clone()
              .addScaledVector(axis, span * along)
              .addScaledVector(u, span * du)
              .addScaledVector(normal, span * dv)
          );
    const surfaces = posedSurfaces(root, hand, three);
    const epsilon = span * 0.0001;
    let best;
    let outside = 0;
    let enclosure = 0;
    const evaluate = (position) => {
      const stations = [-0.25, 0, 0.25].map((offset) =>
        position.clone().addScaledVector(axis, span * offset)
      );
      if (stations.some((point) => containsSkin(surfaces, point, three))) return null;
      outside++;
      const distances = [];
      for (const point of stations)
        for (let part = 0; part < 8; part++) {
          const angle = (part * Math.PI) / 4;
          const direction = u
            .clone()
            .multiplyScalar(Math.cos(angle))
            .addScaledVector(normal, Math.sin(angle));
          distances.push(
            Math.min(...rayDistances(surfaces, point, direction, three, epsilon).flat())
          );
        }
      const count = distances.slice(8, 16).filter((distance) => distance < span).length;
      enclosure = Math.max(enclosure, count);
      if (count < 6) return null;
      const radius = Math.min(...distances) * 0.9;
      if (radius < span * 0.08) return null;
      let contactGap = Infinity;
      for (let a = 0; a < distances.length; a++)
        for (let b = a + 1; b < distances.length; b++) {
          const separation = Math.abs((a % 8) - (b % 8));
          if (separation >= 2 && separation <= 6)
            contactGap = Math.min(
              contactGap,
              Math.max(distances[a] - radius, distances[b] - radius)
            );
        }
      return {
        position,
        radius,
        axis,
        u,
        normal,
        contactGap,
        // Clearance alone can leave a small shaft floating inside a large fist.
        score: radius - 2 * contactGap,
        span,
      };
    };
    for (const position of candidates) {
      const candidate = evaluate(position);
      if (candidate && (!best || candidate.score > best.score)) best = candidate;
    }
    if (best) {
      for (const step of [0.125, 0.0625, 0.03125, 0.015625])
        for (let pass = 0; pass < 2; pass++) {
          const origin = best.position;
          for (const direction of [axis, u, normal])
            for (const sign of [-1, 1]) {
              const candidate = evaluate(
                origin.clone().addScaledVector(direction, span * step * sign)
              );
              if (candidate && candidate.score > best.score + epsilon) best = candidate;
            }
        }
    }
    if (!best || !(best.radius > epsilon) || best.contactGap > span * 0.025) {
      const error = new GripFitUnavailable(
        `The closed hand has no clear weapon socket (${outside} exterior samples, ${enclosure}/8 enclosure)`
      );
      error.occluded = outside === 0;
      throw error;
    }
    return best;
  } finally {
    pose.forEach(({ bone }, index) => bone.quaternion.copy(previous[index]));
    root.updateMatrixWorld(true);
  }
}

export function fitWeaponGrip(root, hand, pose, template, three) {
  const neutralHand = template.getObjectByName(hand.name);
  const neutralPose = pose.map(({ bone, grip }) => ({
    bone: neutralHand.getObjectByName(bone.name),
    grip,
  }));
  const authored = pose.map(({ grip }) => grip.clone());
  const rest = neutralPose.map(({ bone }) => bone.quaternion);
  const apply = (amount) =>
    pose.forEach(({ grip }, index) => grip.copy(authored[index]).slerp(rest[index], amount));
  if (!fits.has(template)) fits.set(template, new Map());
  const sockets = fits.get(template);
  const cached = sockets.get(hand.name);
  if (cached) {
    apply(cached.relaxation);
    return cached;
  }
  let unavailable;
  const rigs = [[template, neutralHand, neutralPose]];
  if (hand.name === 'mixamorigRightHand') rigs.unshift([root, hand, pose]);
  for (const [rig, wrist, fingers] of rigs) {
    for (const relaxation of [0, 0.15, 0.3, 0.45, 0.6, 0.7]) {
      apply(relaxation);
      try {
        const result = { ...solveWeaponGrip(rig, wrist, fingers, three), relaxation };
        sockets.set(hand.name, result);
        return result;
      } catch (error) {
        if (!(error instanceof GripFitUnavailable)) throw error;
        unavailable = error;
        // If the resting hand crosses the torso, refit the original grip on the neutral rig.
        if (rig !== template && error.occluded) break;
      }
    }
    if (!unavailable.occluded) throw unavailable;
  }
  throw unavailable;
}

export function weaponHandleSection(template, height, three) {
  template.updateMatrixWorld(true);
  const inverse = template.matrixWorld.clone().invert();
  const points = [];
  template.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    const attribute = geometry.getAttribute('position');
    const matrix = inverse.clone().multiply(mesh.matrixWorld);
    const at = (index) =>
      new three.Vector3()
        .fromBufferAttribute(attribute, geometry.index?.getX(index) ?? index)
        .applyMatrix4(matrix);
    for (let index = 0; index < (geometry.index?.count ?? attribute.count); index += 3) {
      const triangle = [at(index), at(index + 1), at(index + 2)];
      for (let edge = 0; edge < 3; edge++) {
        const a = triangle[edge];
        const b = triangle[(edge + 1) % 3];
        if ((a.y - height) * (b.y - height) > 0 || Math.abs(a.y - b.y) < 1e-8) continue;
        points.push(a.clone().lerp(b, (height - a.y) / (b.y - a.y)));
      }
    }
  });
  if (!points.length) throw new Error('The weapon grip plane does not cross its handle');
  const center = new three.Box3().setFromPoints(points).getCenter(new three.Vector3());
  return { center, radius: Math.max(...points.map((point) => point.distanceTo(center))) };
}

export function fitWeaponHandleGeometry(model, section, girth, handleEnd, three) {
  model.updateMatrixWorld(true);
  const inverse = model.matrixWorld.clone().invert();
  const axis = section.axis ?? new three.Vector3(0, 1, 0);
  const span = handleEnd - section.center.dot(axis);
  if (!(span > 0) || !(section.radius > 0) || !(girth > 0))
    throw new Error('Invalid equipped weapon grip dimensions');
  const point = new three.Vector3();
  const radial = new three.Vector3();
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const basis = inverse.clone().multiply(mesh.matrixWorld);
    const toMesh = basis.clone().invert();
    const positions = mesh.geometry.getAttribute('position');
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index).applyMatrix4(basis);
      radial.copy(point).sub(section.center);
      const height = radial.dot(axis);
      radial.addScaledVector(axis, -height);
      // On grip-authored equipment, a string, knuckle guard or second limb may cross
      // the same plane. Fit only the wrap, not these separate parts of the silhouette.
      if (
        section.axis &&
        (Math.abs(height) >= span || radial.lengthSq() > (section.radius * 1.35) ** 2)
      )
        continue;
      const distance = section.axis ? Math.abs(height) : height;
      if (distance >= span) continue;
      const progress = three.MathUtils.clamp((distance / span - 0.85) / 0.15, 0, 1);
      const weight = 1 - progress * progress * (3 - 2 * progress);
      const scale = 1 + (girth - 1) * weight;
      point.addScaledVector(radial, scale - 1);
      point.applyMatrix4(toMesh);
      positions.setXYZ(index, point.x, point.y, point.z);
    }
    positions.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  });
}
