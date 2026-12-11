const CELL_FEET = 5;
const MAX_PARTS = 128;
const EPS = 1e-7;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));
const increment = (value, min, max) =>
  Number.isSafeInteger(value) && value >= min && value <= max && value % CELL_FEET === 0;
const halfCellOffset = (value, min, max) =>
  typeof value === 'number' &&
  Number.isSafeInteger(value * 2) &&
  value >= min &&
  value <= max &&
  value % (CELL_FEET / 2) === 0;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function interiorAreaParts(area) {
  return (
    area.shape?.parts || [
      {
        kind: 'rectangle',
        xFeet: 0,
        zFeet: 0,
        widthFeet: area.widthFeet,
        depthFeet: area.depthFeet,
      },
    ]
  );
}

function partsIntersect(a, b, join = false, clearance = 0) {
  if (a.kind === 'rectangle' && b.kind === 'rectangle') {
    const width =
      Math.min(a.xFeet + a.widthFeet, b.xFeet + b.widthFeet) - Math.max(a.xFeet, b.xFeet);
    const depth =
      Math.min(a.zFeet + a.depthFeet, b.zFeet + b.depthFeet) - Math.max(a.zFeet, b.zFeet);
    return join ? width >= 0 && depth >= 0 && (width > 0 || depth > 0) : width > 0 && depth > 0;
  }
  if (a.kind === 'circle' && b.kind === 'circle') {
    return (
      Math.hypot(
        a.xFeet + a.widthFeet / 2 - b.xFeet - b.widthFeet / 2,
        a.zFeet + a.depthFeet / 2 - b.zFeet - b.depthFeet / 2
      ) <
      (a.widthFeet + b.widthFeet) / 2 - clearance * 2 - EPS
    );
  }
  const circle = a.kind === 'circle' ? a : b;
  const rectangle = a.kind === 'rectangle' ? a : b;
  const x = circle.xFeet + circle.widthFeet / 2;
  const z = circle.zFeet + circle.depthFeet / 2;
  return (
    Math.hypot(
      x - clamp(x, rectangle.xFeet, rectangle.xFeet + rectangle.widthFeet),
      z - clamp(z, rectangle.zFeet, rectangle.zFeet + rectangle.depthFeet)
    ) <
    circle.widthFeet / 2 - clearance - EPS
  );
}

export function validInteriorAreaShape(area) {
  if (area.shape === undefined) return true;
  if (
    !only(area.shape, ['version', 'parts']) ||
    (area.shape.version !== undefined && area.shape.version !== 1) ||
    !Array.isArray(area.shape.parts) ||
    !area.shape.parts.length ||
    area.shape.parts.length > MAX_PARTS
  )
    return false;
  const parts = area.shape.parts;
  if (
    parts.some(
      (part) =>
        !only(part, ['kind', 'xFeet', 'zFeet', 'widthFeet', 'depthFeet']) ||
        !['rectangle', 'circle'].includes(part.kind) ||
        !halfCellOffset(part.xFeet, 0, area.widthFeet - CELL_FEET) ||
        !halfCellOffset(part.zFeet, 0, area.depthFeet - CELL_FEET) ||
        !increment(part.widthFeet, CELL_FEET, area.widthFeet) ||
        !increment(part.depthFeet, CELL_FEET, area.depthFeet) ||
        part.xFeet + part.widthFeet > area.widthFeet ||
        part.zFeet + part.depthFeet > area.depthFeet ||
        (part.kind === 'circle' && part.widthFeet !== part.depthFeet)
    ) ||
    Math.min(...parts.map((part) => part.xFeet)) !== 0 ||
    Math.min(...parts.map((part) => part.zFeet)) !== 0 ||
    Math.max(...parts.map((part) => part.xFeet + part.widthFeet)) !== area.widthFeet ||
    Math.max(...parts.map((part) => part.zFeet + part.depthFeet)) !== area.depthFeet
  )
    return false;
  const connected = new Set([0]);
  const pending = [0];
  for (let index = 0; index < pending.length; index++)
    for (const [other, part] of parts.entries())
      if (!connected.has(other) && partsIntersect(parts[pending[index]], part, true, 1.5)) {
        connected.add(other);
        pending.push(other);
      }
  return connected.size === parts.length;
}

export function interiorAreaContains(area, x, z) {
  return interiorAreaParts(area).some((part) => {
    if (part.kind === 'circle')
      return (
        Math.hypot(x - part.xFeet - part.widthFeet / 2, z - part.zFeet - part.depthFeet / 2) <=
        part.widthFeet / 2 + EPS
      );
    return (
      x >= part.xFeet &&
      x <= part.xFeet + part.widthFeet &&
      z >= part.zFeet &&
      z <= part.zFeet + part.depthFeet
    );
  });
}

export function interiorAreaCellMask(area) {
  const cols = area.widthFeet / CELL_FEET;
  const rows = area.depthFeet / CELL_FEET;
  return Array.from({ length: rows }, (_, z) =>
    Array.from({ length: cols }, (_, x) => {
      const minX = x * CELL_FEET;
      const maxX = minX + CELL_FEET;
      const minZ = z * CELL_FEET;
      const maxZ = minZ + CELL_FEET;
      return interiorAreaParts(area).some((part) => {
        if (part.kind === 'circle') {
          const centerX = part.xFeet + part.widthFeet / 2;
          const centerZ = part.zFeet + part.depthFeet / 2;
          return (
            Math.hypot(centerX - (minX + maxX) / 2, centerZ - (minZ + maxZ) / 2) <=
            part.widthFeet / 2 + EPS
          );
        }
        return (
          minX < part.xFeet + part.widthFeet &&
          maxX > part.xFeet &&
          minZ < part.zFeet + part.depthFeet &&
          maxZ > part.zFeet
        );
      });
    })
  );
}

export function interiorMaskRectangles(mask) {
  const rectangles = [];
  let active = new Map();
  for (const [z, row] of mask.entries()) {
    const next = new Map();
    for (let x = 0; x < row.length;) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      const key = `${start}:${x}`;
      const rectangle = active.get(key) ?? { minX: start, maxX: x, minZ: z, maxZ: z };
      rectangle.maxZ = z + 1;
      next.set(key, rectangle);
      if (!active.has(key)) rectangles.push(rectangle);
    }
    active = next;
  }
  return rectangles;
}

export function interiorAreaFootprintPlanes(area) {
  return interiorAreaParts(area).map((part) => {
    if (part.kind === 'circle') {
      const centerX = part.xFeet + part.widthFeet / 2;
      const centerZ = part.zFeet + part.depthFeet / 2;
      const radius = part.widthFeet / 2;
      return Array.from({ length: 64 }, (_, index) => {
        const angle = (index * Math.PI * 2) / 64;
        const x = Math.cos(angle);
        const z = Math.sin(angle);
        return {
          normal: { x, y: 0, z },
          distance: centerX * x + centerZ * z + radius,
        };
      });
    }
    return [
      { normal: { x: -1, y: 0, z: 0 }, distance: -part.xFeet },
      { normal: { x: 1, y: 0, z: 0 }, distance: part.xFeet + part.widthFeet },
      { normal: { x: 0, y: 0, z: -1 }, distance: -part.zFeet },
      { normal: { x: 0, y: 0, z: 1 }, distance: part.zFeet + part.depthFeet },
    ];
  });
}

export function interiorAreaBoundary(area) {
  const segments = [];
  const add = (x1, z1, x2, z2, nx, nz, midpoint = null) => {
    const mx = midpoint?.x ?? (x1 + x2) / 2;
    const mz = midpoint?.z ?? (z1 + z2) / 2;
    if (!interiorAreaContains(area, mx + nx * 0.001, mz + nz * 0.001))
      segments.push([x1, z1, x2, z2]);
  };
  for (const part of interiorAreaParts(area)) {
    if (part.kind === 'circle') {
      const cx = part.xFeet + part.widthFeet / 2;
      const cz = part.zFeet + part.depthFeet / 2;
      const radius = part.widthFeet / 2;
      for (let i = 0; i < 96; i++) {
        const a = (i * Math.PI * 2) / 96;
        const b = ((i + 1) * Math.PI * 2) / 96;
        const middle = (a + b) / 2;
        add(
          cx + radius * Math.cos(a),
          cz + radius * Math.sin(a),
          cx + radius * Math.cos(b),
          cz + radius * Math.sin(b),
          Math.cos(middle),
          Math.sin(middle),
          { x: cx + radius * Math.cos(middle), z: cz + radius * Math.sin(middle) }
        );
      }
      continue;
    }
    for (const [side, length] of [
      ['north', part.widthFeet],
      ['east', part.depthFeet],
      ['south', part.widthFeet],
      ['west', part.depthFeet],
    ])
      for (let start = 0; start < length; start += 1.25) {
        const end = Math.min(length, start + 1.25);
        if (side === 'north')
          add(part.xFeet + start, part.zFeet, part.xFeet + end, part.zFeet, 0, -1);
        if (side === 'south')
          add(
            part.xFeet + start,
            part.zFeet + part.depthFeet,
            part.xFeet + end,
            part.zFeet + part.depthFeet,
            0,
            1
          );
        if (side === 'west')
          add(part.xFeet, part.zFeet + start, part.xFeet, part.zFeet + end, -1, 0);
        if (side === 'east')
          add(
            part.xFeet + part.widthFeet,
            part.zFeet + start,
            part.xFeet + part.widthFeet,
            part.zFeet + end,
            1,
            0
          );
      }
  }
  return segments;
}

export function interiorWallPosition(area, end) {
  const horizontal = ['north', 'south'].includes(end.side);
  const extent = horizontal ? area.depthFeet : area.widthFeet;
  const normal = end.wallFeet ?? (['north', 'west'].includes(end.side) ? 0 : extent);
  const along = end.offsetFeet + CELL_FEET / 2;
  const inside = ['north', 'west'].includes(end.side) ? 0.0001 : -0.0001;
  const contains = (offset) =>
    horizontal
      ? interiorAreaContains(area, along, normal + offset)
      : interiorAreaContains(area, normal + offset, along);
  return contains(inside) && !contains(-inside) ? normal : null;
}

export function interiorWallCell(area, end) {
  const horizontal = ['north', 'south'].includes(end.side);
  const extent = horizontal ? area.depthFeet : area.widthFeet;
  const normal = end.wallFeet ?? (['north', 'west'].includes(end.side) ? 0 : extent);
  const across = ['north', 'west'].includes(end.side)
    ? Math.ceil((normal - CELL_FEET / 2) / CELL_FEET)
    : Math.floor((normal - CELL_FEET / 2) / CELL_FEET);
  const along = end.offsetFeet / CELL_FEET;
  return horizontal ? { x: along, z: across } : { x: across, z: along };
}

export function interiorWallGridLocation(grid, end) {
  const directions = {
    north: [0, -1],
    east: [1, 0],
    south: [0, 1],
    west: [-1, 0],
  };
  const direction = directions[end.side];
  if (!direction || !Array.isArray(grid.interiorMask))
    throw new Error('A planned wall needs a valid room footprint and direction');
  const area = { widthFeet: grid.cols * CELL_FEET, depthFeet: grid.rows * CELL_FEET };
  let { x, z } = interiorWallCell(area, end);
  if (!grid.interiorMask[z]?.[x]) throw new Error('An opening does not meet the room footprint');
  while (grid.interiorMask[z + direction[1]]?.[x + direction[0]]) {
    x += direction[0];
    z += direction[1];
  }
  const wallFeet =
    end.side === 'north'
      ? z * CELL_FEET
      : end.side === 'south'
        ? (z + 1) * CELL_FEET
        : end.side === 'west'
          ? x * CELL_FEET
          : (x + 1) * CELL_FEET;
  return { x, z, wallFeet };
}

export function validInteriorWallCoordinate(area, end) {
  if (end.wallFeet === undefined) return true;
  const horizontal = ['north', 'south'].includes(end.side);
  const extent = horizontal ? area.depthFeet : area.widthFeet;
  if (!Number.isFinite(end.wallFeet) || end.wallFeet < 0 || end.wallFeet > extent) return false;
  const cell = interiorWallCell(area, { ...end, offsetFeet: 0 });
  const across = horizontal ? cell.z : cell.x;
  return across >= 0 && across < extent / CELL_FEET;
}

export function interiorWallSlotSuffix(area, end) {
  const extent = ['north', 'south'].includes(end.side) ? area.depthFeet : area.widthFeet;
  const outer = ['north', 'west'].includes(end.side) ? 0 : extent;
  return end.wallFeet === undefined || end.wallFeet === outer ? '' : `:${end.wallFeet}`;
}

export function interiorAreaWallAt(area, x, z, tolerance = 1.5) {
  const candidates = [];
  const add = (side, offsetFeet, wallFeet, distance) => {
    const horizontal = ['north', 'south'].includes(side);
    const extent = horizontal ? area.depthFeet : area.widthFeet;
    const outer = ['north', 'west'].includes(side) ? 0 : extent;
    const end = {
      areaId: area.id,
      side,
      offsetFeet,
      ...(Math.abs(wallFeet - outer) < EPS ? {} : { wallFeet }),
    };
    if (distance <= tolerance && interiorWallPosition(area, end) !== null)
      candidates.push({ end, distance });
  };
  for (const part of interiorAreaParts(area)) {
    if (part.kind === 'circle') {
      const cx = part.xFeet + part.widthFeet / 2;
      const cz = part.zFeet + part.depthFeet / 2;
      const radius = part.widthFeet / 2;
      const dx = x - cx;
      const dz = z - cz;
      const side =
        Math.abs(dx) >= Math.abs(dz) ? (dx < 0 ? 'west' : 'east') : dz < 0 ? 'north' : 'south';
      const horizontal = ['north', 'south'].includes(side);
      const along = horizontal ? x : z;
      const offset = Math.floor(along / CELL_FEET) * CELL_FEET;
      const centerAlong = horizontal ? cx : cz;
      const delta = offset + CELL_FEET / 2 - centerAlong;
      if (Math.abs(delta) >= radius) continue;
      const centerNormal = horizontal ? cz : cx;
      const normal =
        centerNormal +
        (['north', 'west'].includes(side) ? -1 : 1) * Math.sqrt(radius * radius - delta * delta);
      add(side, offset, normal, Math.abs(Math.hypot(dx, dz) - radius));
      continue;
    }
    for (const side of ['north', 'east', 'south', 'west']) {
      const horizontal = ['north', 'south'].includes(side);
      const start = horizontal ? part.xFeet : part.zFeet;
      const length = horizontal ? part.widthFeet : part.depthFeet;
      const normal = {
        north: part.zFeet,
        east: part.xFeet + part.widthFeet,
        south: part.zFeet + part.depthFeet,
        west: part.xFeet,
      }[side];
      const along = horizontal ? x : z;
      const perpendicular = horizontal ? z : x;
      for (let offset = start; offset < start + length; offset += CELL_FEET)
        add(
          side,
          offset,
          normal,
          Math.hypot(perpendicular - normal, along - clamp(along, offset, offset + CELL_FEET))
        );
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0]?.end ?? null;
}

function areasIntersect(a, b, join) {
  const absolute = (area, part) => ({
    ...part,
    xFeet: area.xFeet + part.xFeet,
    zFeet: area.zFeet + part.zFeet,
  });
  return interiorAreaParts(a).some((first) =>
    interiorAreaParts(b).some((second) =>
      partsIntersect(absolute(a, first), absolute(b, second), join)
    )
  );
}

export function interiorAreasOverlap(a, b) {
  return areasIntersect(a, b, false);
}

export function reshapeInteriorArea(area, parts) {
  if (!parts.length) throw new Error('A room needs at least one shape.');
  const left = Math.min(...parts.map((part) => part.xFeet));
  const top = Math.min(...parts.map((part) => part.zFeet));
  return {
    ...area,
    xFeet: area.xFeet + left,
    zFeet: area.zFeet + top,
    widthFeet: Math.max(...parts.map((part) => part.xFeet + part.widthFeet)) - left,
    depthFeet: Math.max(...parts.map((part) => part.zFeet + part.depthFeet)) - top,
    shape: {
      version: 1,
      parts: parts.map((part) => ({ ...part, xFeet: part.xFeet - left, zFeet: part.zFeet - top })),
    },
  };
}

export function rebaseInteriorAreaEnd(end, previous, next) {
  if (!end.side)
    return {
      ...end,
      areaId: next.id,
      xFeet: previous.xFeet + end.xFeet - next.xFeet,
      zFeet: previous.zFeet + end.zFeet - next.zFeet,
    };
  const horizontal = ['north', 'south'].includes(end.side);
  const oldExtent = horizontal ? previous.depthFeet : previous.widthFeet;
  const newExtent = horizontal ? next.depthFeet : next.widthFeet;
  const oldOrigin = horizontal ? previous.zFeet : previous.xFeet;
  const newOrigin = horizontal ? next.zFeet : next.xFeet;
  const normal =
    oldOrigin +
    (end.wallFeet ?? (['north', 'west'].includes(end.side) ? 0 : oldExtent)) -
    newOrigin;
  const outer = ['north', 'west'].includes(end.side) ? 0 : newExtent;
  return {
    areaId: next.id,
    side: end.side,
    offsetFeet:
      end.offsetFeet + (horizontal ? previous.xFeet - next.xFeet : previous.zFeet - next.zFeet),
    ...(normal === outer ? {} : { wallFeet: normal }),
  };
}

export function joinInteriorArea(plan, incoming, defaultBiome = null) {
  const isNew = !plan.areas.some((area) => area.id === incoming.id);
  const areas = isNew
    ? [...plan.areas, incoming]
    : plan.areas.map((area) => (area.id === incoming.id ? incoming : area));
  const joined = new Set([incoming.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const area of areas) {
      if (joined.has(area.id) || area.floorId !== incoming.floorId) continue;
      if (areas.some((other) => joined.has(other.id) && areasIntersect(area, other, true))) {
        joined.add(area.id);
        changed = true;
      }
    }
  }
  if (joined.size === 1) return { plan: { ...plan, areas }, areaId: incoming.id, joined: 0 };
  const members = areas.filter((area) => joined.has(area.id));
  const primary = members.find((area) => !isNew || area.id !== incoming.id) || incoming;
  const floor = plan.floors.find((entry) => entry.id === primary.floorId);
  const biome = (area) => area.biomeKey ?? floor?.biomeKey ?? defaultBiome;
  if (members.some((area) => (!isNew || area.id !== incoming.id) && biome(area) !== biome(primary)))
    throw new Error('Rooms with different biomes cannot be joined; choose the same biome first.');
  const parts = members.flatMap((area) =>
    interiorAreaParts(area).map((part) => ({
      ...part,
      xFeet: part.xFeet + area.xFeet,
      zFeet: part.zFeet + area.zFeet,
    }))
  );
  const xFeet = Math.min(...parts.map((part) => part.xFeet));
  const zFeet = Math.min(...parts.map((part) => part.zFeet));
  const widthFeet = Math.max(...parts.map((part) => part.xFeet + part.widthFeet)) - xFeet;
  const depthFeet = Math.max(...parts.map((part) => part.zFeet + part.depthFeet)) - zFeet;
  const merged = {
    ...primary,
    xFeet,
    zFeet,
    widthFeet,
    depthFeet,
    shape: {
      version: 1,
      parts: parts.map((part) => ({
        ...part,
        xFeet: part.xFeet - xFeet,
        zFeet: part.zFeet - zFeet,
      })),
    },
  };
  const translate = (end) => {
    if (!joined.has(end.areaId)) return end;
    const old = members.find((area) => area.id === end.areaId);
    return rebaseInteriorAreaEnd(end, old, merged);
  };
  const connections = plan.connections
    .filter(
      (connection) =>
        !(
          ['door', 'passage'].includes(connection.kind) &&
          connection.ends.every((end) => joined.has(end.areaId))
        )
    )
    .map((connection) => ({ ...connection, ends: connection.ends.map(translate) }));
  return {
    plan: {
      ...plan,
      areas: areas.flatMap((area) =>
        area.id === primary.id ? [merged] : joined.has(area.id) ? [] : [area]
      ),
      connections,
    },
    areaId: primary.id,
    joined: members.length - 1,
  };
}
