export const DICE_AUTO_REROLLS = 2;
export const DICE_ATTEMPT_SECONDS = 6;
export const DICE_TRACE_STEP = 1 / 60;
export const DICE_TRACE_FRAME_LIMIT =
  1 + Math.ceil(DICE_ATTEMPT_SECONDS / DICE_TRACE_STEP) * (1 + DICE_AUTO_REROLLS) + 2;

const epsilon = 1e-8;

export function diceBoardPolygon({ cols, rows, tileSize }) {
  const width = cols * tileSize;
  const depth = rows * tileSize;
  return [
    { x: 0, z: 0 },
    { x: width, z: 0 },
    { x: width, z: depth },
    { x: 0, z: depth },
  ];
}

export function diceRegion(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3 || polygon.length > 10) return null;
  if (polygon.some((point) => !Number.isFinite(point?.x) || !Number.isFinite(point?.z)))
    return null;
  const center = { x: 0, z: 0 };
  const planes = [];
  for (const [index, a] of polygon.entries()) {
    const b = polygon[(index + 1) % polygon.length];
    center.x += a.x / polygon.length;
    center.z += a.z / polygon.length;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len <= epsilon) return null;
    const x = (a.z - b.z) / len;
    const z = (b.x - a.x) / len;
    planes.push({ x, z, constant: -x * a.x - z * a.z });
  }
  const distance = (plane, point) => plane.x * point.x + plane.z * point.z + plane.constant;
  const room = Math.min(...planes.map((plane) => distance(plane, center)));
  if (
    room <= epsilon ||
    planes.some((plane) => polygon.some((point) => distance(plane, point) < -epsilon))
  )
    return null;
  return { polygon, planes, center, room };
}

export function clipDicePolygon(polygon, plane) {
  if (!polygon.length) return polygon;
  const signed = ({ x, z }) => plane.x * x + plane.z * z + plane.constant;
  const clipped = [];
  for (let index = 0; index < polygon.length; index++) {
    const point = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    const from = signed(point);
    const to = signed(next);
    if (from >= -epsilon) clipped.push(point);
    if ((from < -epsilon && to > epsilon) || (from > epsilon && to < -epsilon)) {
      const t = from / (from - to);
      clipped.push({ x: point.x + (next.x - point.x) * t, z: point.z + (next.z - point.z) * t });
    }
  }
  return clipped;
}

export function diceRegionReach(region, origin, dx, dz, inset = 0) {
  let length = Infinity;
  for (const plane of region.planes) {
    const slope = plane.x * dx + plane.z * dz;
    if (slope < -epsilon)
      length = Math.min(
        length,
        (plane.x * origin.x + plane.z * origin.z + plane.constant - inset) / -slope
      );
  }
  return Math.max(0, length);
}

export function fitDiceScale(scale, radius, region) {
  return Math.min(scale, (region.room * 0.72) / radius);
}

export function fitDicePosition(point, source, target, sourceRadius, targetRadius) {
  const x = point.x - source.center.x;
  const z = point.z - source.center.z;
  const distance = Math.hypot(x, z);
  if (distance <= epsilon) return target.center;
  const dx = x / distance;
  const dz = z / distance;
  const fraction = Math.min(
    1,
    distance / diceRegionReach(source, source.center, dx, dz, sourceRadius)
  );
  const reach = diceRegionReach(target, target.center, dx, dz, targetRadius);
  return { x: target.center.x + dx * fraction * reach, z: target.center.z + dz * fraction * reach };
}

export function diceGroundAt(heights, { cols, rows, tileSize }, x, z) {
  return heights[Math.max(0, Math.min(rows - 1, Math.floor(z / tileSize)))][
    Math.max(0, Math.min(cols - 1, Math.floor(x / tileSize)))
  ];
}
