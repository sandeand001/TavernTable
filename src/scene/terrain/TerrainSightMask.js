import {
  createBoxCell,
  clipCell,
  pointInsideSolid,
  boxPlanes,
} from '../../terrain/ConvexGeometry.js';
import { FootprintIndex } from '../../terrain/FootprintIndex.js';

const EPSILON = 1e-5;

function boxPoints(three, bounds, clipPlanes) {
  if (
    !bounds ||
    !['min', 'max'].every((side) =>
      ['x', 'y', 'z'].every((axis) => Number.isFinite(bounds[side]?.[axis]))
    ) ||
    ['x', 'y', 'z'].some((axis) => bounds.min[axis] >= bounds.max[axis]) ||
    !Array.isArray(clipPlanes) ||
    clipPlanes.some(
      (plane) =>
        !Number.isFinite(plane?.distance) ||
        !['x', 'y', 'z'].every((axis) => Number.isFinite(plane.normal?.[axis])) ||
        !['x', 'y', 'z'].some((axis) => plane.normal[axis] !== 0)
    )
  )
    throw new Error('Scenery sight requires finite model bounds and clipping planes');
  return [bounds.min.x, bounds.max.x].flatMap((x) =>
    [bounds.min.y, bounds.max.y].flatMap((y) =>
      [bounds.min.z, bounds.max.z].map((z) => new three.Vector3(x, y, z))
    )
  );
}

function sightFootprint(points) {
  const sorted = [...points]
    .sort((a, b) => a.x - b.x || a.z - b.z)
    .filter(
      (point, index, values) =>
        index === 0 || point.x !== values[index - 1].x || point.z !== values[index - 1].z
    );
  const cross = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const half = (values) => {
    const hull = [];
    for (const point of values) {
      while (hull.length > 1 && cross(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
      hull.push(point);
    }
    return hull;
  };
  const lower = half(sorted),
    upper = half([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// -- Polygon clipping --

function component(vertex, key, attribute, offset) {
  return vertex.values
    ? vertex.values[key][offset]
    : attribute.array[vertex.index * attribute.itemSize + offset];
}

function interpolate(a, b, ratio) {
  return {
    point: a.point.clone().lerp(b.point, ratio),
    attributes: a.attributes,
    values: Object.fromEntries(
      a.attributes.map(([key, attribute]) => {
        const values = [];
        for (let i = 0; i < attribute.itemSize; i++) {
          const start = component(a, key, attribute, i);
          values.push(start + (component(b, key, attribute, i) - start) * ratio);
        }
        return [key, values];
      })
    ),
  };
}

function splitPolygon(polygon, plane) {
  const inside = [],
    outside = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length];
    const da = plane.normal.dot(a.point) - plane.distance;
    const db = plane.normal.dot(b.point) - plane.distance;
    if (da <= 0) inside.push(a);
    if (da >= 0) outside.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const crossing = interpolate(a, b, da / (da - db));
      inside.push(crossing);
      outside.push(crossing);
    }
  }
  return { inside, outside };
}

function subtractShadow(polygon, planes) {
  if (
    planes.some((plane) =>
      polygon.every((vertex) => plane.normal.dot(vertex.point) > plane.distance)
    )
  )
    return [polygon];
  const visible = [];
  let remainder = polygon;
  for (const plane of planes) {
    const { inside, outside } = splitPolygon(remainder, plane);
    if (outside.length >= 3) visible.push(outside);
    remainder = inside;
    if (remainder.length < 3) break;
  }
  return visible;
}

// -- Sight masks --

function indexExclusions(three, solids) {
  if (solids.length === 0) return null;
  return new FootprintIndex(
    solids.map((solid) => ({
      ...solid,
      clippingPlanes: (solid.planes ?? boxPlanes(solid)).map(({ normal, distance }) => ({
        normal: new three.Vector3(normal.x, normal.y, normal.z),
        distance: distance + 1e-4,
      })),
    }))
  );
}

export default class TerrainSightMask {
  constructor({
    three,
    observerFeet = null,
    obstacles = [],
    unrestricted = false,
    excludeSolids = [],
  }) {
    if (
      !three ||
      !Array.isArray(obstacles) ||
      (!unrestricted &&
        (!observerFeet || !['x', 'y', 'z'].every((axis) => Number.isFinite(observerFeet[axis]))))
    )
      throw new Error('Terrain sight requires an observer and physical sight blockers');
    this.three = three;
    this.eye = unrestricted
      ? null
      : new three.Vector3(observerFeet.x, observerFeet.y + 4, observerFeet.z);
    this.shadows = new Map();
    this.exclusionIndex = indexExclusions(three, excludeSolids);
    this.setObstacles(obstacles);
  }

  setObstacles(obstacles, { preserveShadows = false } = {}) {
    if (!Array.isArray(obstacles) || typeof preserveShadows !== 'boolean')
      throw new Error('Terrain sight requires valid physical sight blockers');
    // Reuse is safe only while retained blocker objects remain unchanged.
    if (!preserveShadows) this.shadows.clear();
    this.index = this.eye ? new FootprintIndex(obstacles) : null;
  }

  isBoxFullyVisible(bounds, { clipPlanes = [], ignoreSolid = null } = {}) {
    const points = boxPoints(this.three, bounds, clipPlanes);
    if (
      clipPlanes.some(({ normal, distance }) =>
        points.some(
          (point) =>
            normal.x * point.x + normal.y * point.y + normal.z * point.z > distance - EPSILON
        )
      )
    )
      return false;
    if (!this.eye) return true;
    for (const solid of this._nearbySolids(points.map((point) => ({ point })))) {
      if (solid === ignoreSolid) continue;
      let overlap = createBoxCell(bounds);
      for (const plane of this._shadow(solid)) {
        overlap = clipCell(overlap, plane);
        if (!overlap) break;
      }
      if (overlap) return false;
    }
    return true;
  }

  maySeeBox(bounds, { clipPlanes = [], ignoreSolid = null } = {}) {
    const points = boxPoints(this.three, bounds, clipPlanes);
    if (
      clipPlanes.some(({ normal, distance }) =>
        points.every(
          (point) =>
            normal.x * point.x + normal.y * point.y + normal.z * point.z > distance - EPSILON
        )
      )
    )
      return false;
    if (!this.eye) return true;
    for (const solid of this._nearbySolids(points.map((point) => ({ point })))) {
      if (solid === ignoreSolid) continue;
      const shadow = this._shadow(solid);
      if (
        points.every((point) =>
          shadow.every(({ normal, distance }) => normal.dot(point) <= distance)
        )
      )
        return false;
    }
    return true;
  }

  apply(
    geometry,
    {
      toCampaign = null,
      toView = null,
      acceptTriangle = null,
      allowBackfacesFor = null,
      ignoreObstaclesFor = null,
      ignoreSolid = null,
      excludeSolids = null,
      excludeSolidsForTriangle = null,
      clipPlanes = [],
      maxTriangles = Infinity,
    } = {}
  ) {
    if (geometry.index) {
      const expanded = geometry.toNonIndexed();
      try {
        return this.apply(expanded, {
          toCampaign,
          toView,
          acceptTriangle,
          allowBackfacesFor,
          ignoreObstaclesFor,
          ignoreSolid,
          excludeSolids,
          excludeSolidsForTriangle,
          clipPlanes,
          maxTriangles,
        });
      } finally {
        expanded.dispose();
      }
    }
    const three = this.three;
    if (maxTriangles !== Infinity && (!Number.isInteger(maxTriangles) || maxTriangles < 1))
      throw new Error('Terrain sight requires a valid triangle limit');
    if (
      !Array.isArray(clipPlanes) ||
      clipPlanes.some(
        (plane) =>
          !Number.isFinite(plane?.distance) ||
          !['x', 'y', 'z'].every((axis) => Number.isFinite(plane.normal?.[axis])) ||
          !['x', 'y', 'z'].some((axis) => plane.normal[axis] !== 0)
      )
    )
      throw new Error('Terrain sight requires valid clipping planes');
    const clippingPlanes = clipPlanes.map(({ normal, distance }) => ({
      normal: new three.Vector3(normal.x, normal.y, normal.z),
      distance,
    }));
    const exclusionIndex = excludeSolids
      ? indexExclusions(three, excludeSolids)
      : this.exclusionIndex;
    const attributes = Object.entries(geometry.attributes);
    const output = Object.fromEntries(attributes.map(([key]) => [key, []]));
    const positions = geometry.getAttribute('position');
    const transform = toCampaign ?? new three.Matrix4();
    const normal = new three.Vector3(),
      edge = new three.Vector3(),
      towardEye = new three.Vector3();
    // The mask clips in campaign space, but outputs the source attributes.
    // Only new edge crossings need their own interpolated values.
    const points = [new three.Vector3(), new three.Vector3(), new three.Vector3()];
    const polygon = points.map((point) => ({ point, attributes, index: 0 }));
    const faceBounds = new three.Box3();
    let triangleCount = 0;
    for (let start = 0; start < positions.count; start += 3) {
      if (acceptTriangle && !acceptTriangle(start)) continue;
      for (let i = 0; i < 3; i++) {
        polygon[i].index = start + i;
        points[i].fromBufferAttribute(positions, start + i).applyMatrix4(transform);
      }
      if (
        clippingPlanes.some((plane) =>
          points.every((point) => plane.normal.dot(point) > plane.distance)
        )
      )
        continue;
      normal.subVectors(points[1], points[0]).cross(edge.subVectors(points[2], points[0]));
      const backfacesAllowed =
        allowBackfacesFor !== null && geometry.getAttribute(allowBackfacesFor)?.getX(start) === 1;
      const ignoresObstacles =
        ignoreObstaclesFor !== null && geometry.getAttribute(ignoreObstaclesFor)?.getX(start) === 1;
      if (
        normal.lengthSq() < EPSILON ** 4 ||
        (!backfacesAllowed &&
          this.eye &&
          normal.dot(towardEye.subVectors(this.eye, points[0])) <= 0)
      )
        continue;
      let visible = [polygon];
      for (const plane of clippingPlanes) {
        visible = visible.flatMap((part) => {
          const { inside } = splitPolygon(part, plane);
          return inside.length >= 3 ? [inside] : [];
        });
        if (!visible.length) break;
      }
      if (!visible.length) continue;
      if (
        exclusionIndex &&
        (!excludeSolidsForTriangle || excludeSolidsForTriangle(start, normal))
      ) {
        faceBounds.setFromPoints(points);
        for (const solid of exclusionIndex.inBounds(faceBounds)) {
          if (solid.max.y < faceBounds.min.y - EPSILON || solid.min.y > faceBounds.max.y + EPSILON)
            continue;
          visible = visible.flatMap((part) => subtractShadow(part, solid.clippingPlanes));
          if (!visible.length) break;
        }
      }
      if (!visible.length) continue;
      if (this.eye && !ignoresObstacles) {
        const candidates = visible.flat();
        const bounds = {
          min: { x: this.eye.x, y: this.eye.y, z: this.eye.z },
          max: { x: this.eye.x, y: this.eye.y, z: this.eye.z },
        };
        for (const { point } of candidates)
          for (const axis of ['x', 'y', 'z']) {
            bounds.min[axis] = Math.min(bounds.min[axis], point[axis]);
            bounds.max[axis] = Math.max(bounds.max[axis], point[axis]);
          }
        for (const solid of this._nearbySolids(candidates)) {
          if (solid === ignoreSolid) continue;
          if (solid.max.y <= bounds.min.y + EPSILON || solid.min.y >= bounds.max.y - EPSILON)
            continue;
          const shadow = this._shadow(solid);
          visible = visible.flatMap((part) => subtractShadow(part, shadow));
          if (!visible.length) break;
        }
      }
      // Clip existing surfaces, not solids: solid clipping invents vertical cut caps.
      for (const part of visible)
        for (let index = 1; index < part.length - 1; index++) {
          const triangle = [part[0], part[index], part[index + 1]];
          normal
            .subVectors(triangle[1].point, triangle[0].point)
            .cross(edge.subVectors(triangle[2].point, triangle[0].point));
          if (normal.lengthSq() < EPSILON ** 4) continue;
          if (++triangleCount > maxTriangles)
            throw new Error('Terrain sight is too complex to publish safely');
          for (const [key, attribute] of attributes)
            for (const vertex of triangle)
              for (let i = 0; i < attribute.itemSize; i++)
                output[key].push(component(vertex, key, attribute, i));
        }
    }
    const result = new three.BufferGeometry();
    for (const [key, attribute] of attributes)
      result.setAttribute(key, new three.Float32BufferAttribute(output[key], attribute.itemSize));
    if (toView) result.applyMatrix4(toView);
    result.computeBoundingSphere();
    return result;
  }

  *_nearbySolids(polygon) {
    const footprint = sightFootprint([this.eye, ...polygon.map((vertex) => vertex.point)]);
    let minZ = Infinity,
      maxZ = -Infinity;
    for (const point of footprint) {
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
    }
    // Preserve blocker order but stop scanning rows once the face is hidden.
    const seen = new Set();
    const first = Math.max(this.index.minZ, Math.floor(minZ / 5));
    const last = Math.min(this.index.maxZ, Math.floor(maxZ / 5));
    for (let row = first; row <= last; row++) {
      const z0 = row * 5,
        z1 = z0 + 5;
      let minX = Infinity,
        maxX = -Infinity;
      for (let index = 0; index < footprint.length; index++) {
        const a = footprint[index],
          b = footprint[(index + 1) % footprint.length];
        if (Math.min(a.z, b.z) > z1 || Math.max(a.z, b.z) < z0) continue;
        const dz = b.z - a.z;
        const xAt = (z) =>
          Math.abs(dz) < EPSILON
            ? null
            : a.x + (b.x - a.x) * Math.max(0, Math.min(1, (z - a.z) / dz));
        const x0 = xAt(z0),
          x1 = xAt(z1);
        minX = Math.min(minX, x0 ?? a.x, x1 ?? b.x);
        maxX = Math.max(maxX, x0 ?? a.x, x1 ?? b.x);
      }
      if (!Number.isFinite(minX)) continue;
      for (const solid of this.index.inBounds({
        min: { x: minX, y: 0, z: z0 },
        max: { x: maxX, y: 0, z: z1 - EPSILON },
      })) {
        if (seen.has(solid)) continue;
        seen.add(solid);
        yield solid;
      }
    }
  }

  _shadow(solid) {
    const cached = this.shadows.get(solid);
    if (cached) return cached;
    if (pointInsideSolid(this.eye, solid)) {
      this.shadows.set(solid, []);
      return [];
    }
    const bounds = {
      min: { ...solid.min },
      max: { ...solid.max },
    };
    for (const axis of ['x', 'y', 'z']) {
      if (
        !Number.isFinite(bounds.min[axis]) ||
        !Number.isFinite(bounds.max[axis]) ||
        bounds.min[axis] > bounds.max[axis]
      )
        throw new Error('A sight blocker has invalid bounds');
      if (!solid.planes && bounds.max[axis] - bounds.min[axis] < 0.002) {
        const center = (bounds.min[axis] + bounds.max[axis]) / 2;
        bounds.min[axis] = center - 0.001;
        bounds.max[axis] = center + 0.001;
      }
    }
    let cell = createBoxCell(bounds);
    if (!cell) throw new Error('A sight blocker has no physical solid');
    if (solid.planes)
      for (const plane of solid.planes) {
        cell = clipCell(cell, plane);
        if (!cell) throw new Error('A sight blocker has no physical solid');
      }
    const three = this.three;
    const planes = cell.planes
      .filter(({ normal, distance }) => this.eye.dot(normal) > distance + EPSILON)
      .map(({ normal, distance }) => ({
        normal: new three.Vector3(normal.x, normal.y, normal.z),
        distance: distance - EPSILON,
      }));
    const points = cell.faces.flatMap((face) =>
      face.vertices.map((point) => new three.Vector3(point.x, point.y, point.z))
    );
    const seen = new Set();
    for (const face of cell.faces)
      for (let index = 0; index < face.vertices.length; index++) {
        const a = face.vertices[index],
          b = face.vertices[(index + 1) % face.vertices.length];
        const normal = new three.Vector3(a.x, a.y, a.z)
          .sub(this.eye)
          .cross(new three.Vector3(b.x, b.y, b.z).sub(this.eye));
        if (normal.lengthSq() < EPSILON ** 4) continue;
        normal.normalize();
        const distance = normal.dot(this.eye);
        let min = Infinity,
          max = -Infinity;
        for (const point of points) {
          const side = normal.dot(point) - distance;
          min = Math.min(min, side);
          max = Math.max(max, side);
        }
        if (min < -EPSILON && max > EPSILON) continue;
        if (max > EPSILON) normal.negate();
        const key = normal
          .toArray()
          .map((value) => Math.round(value / EPSILON))
          .join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        planes.push({ normal, distance: normal.dot(this.eye) });
      }
    this.shadows.set(solid, planes);
    return planes;
  }
}
