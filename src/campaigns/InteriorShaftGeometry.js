import { isAlignedShaftConnection } from './InteriorLayoutPlan.js';
import { interiorAreaContains } from './InteriorAreaShape.js';
import { hearthfoldCastleHatch, isHearthfoldCastleHatch } from './HearthfoldCellarHatch.js';
import { mappedCastleHatch } from './HearthfoldMappedStair.js';
import { stairPointToLower } from './InteriorStairGeometry.js';

export function hatchMapBounds(hatch, upper, map) {
  if (map.id === hatch.mapId) return hatch.bounds;
  if (map.id !== hatch.lowerMapId) throw new Error('The hatch is not connected to this map');
  const corners = [hatch.bounds.min.x, hatch.bounds.max.x].flatMap((x) =>
    [hatch.bounds.min.z, hatch.bounds.max.z].map((z) =>
      hatch.projection
        ? stairPointToLower(hatch.flight, { x, z })
        : {
            x: x + hatch.lower.xFeet - hatch.upper.xFeet,
            z: z + hatch.lower.zFeet - hatch.upper.zFeet,
          }
    )
  );
  const y = upper.originFeet.y - map.originFeet.y;
  return {
    min: {
      x: Math.min(...corners.map((p) => p.x)),
      y: hatch.bounds.min.y + y,
      z: Math.min(...corners.map((p) => p.z)),
    },
    max: {
      x: Math.max(...corners.map((p) => p.x)),
      y: hatch.bounds.max.y + y,
      z: Math.max(...corners.map((p) => p.z)),
    },
  };
}

export function interiorShaftOpening(plan, connection, areaId) {
  if (
    !['ladder', 'rope', 'trap-door'].includes(connection?.kind) ||
    !Array.isArray(connection.ends) ||
    connection.ends.length !== 2 ||
    !isAlignedShaftConnection(plan, connection)
  )
    throw new Error('A physical shaft requires aligned ladder, rope or trap-door endpoints');
  const entries = connection.ends.map((end) => ({
    end,
    area: plan.areas.find(({ id }) => id === end.areaId),
  }));
  const local = entries.find(({ area }) => area?.id === areaId);
  if (!local || entries.some(({ area }) => !area))
    throw new Error('A physical shaft requires two existing interior rooms');
  const axis = (coordinate, extent) => {
    const lowWall = entries.some(({ end }) => end[coordinate] === 0);
    const highWall = entries.some(({ area, end }) => end[coordinate] + 5 === area[extent]);
    const low = [lowWall ? 1.02 : 0.1, 2.4];
    const high = [2.6, highWall ? 3.98 : 4.9];
    const options = [low, high].sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
    if (options[0][1] - options[0][0] <= 1)
      throw new Error('A shaft needs a clear opening and a supported landing');
    return options;
  };
  const xOptions = axis('xFeet', 'widthFeet');
  const zOptions = axis('zFeet', 'depthFeet');
  const candidates = xOptions.flatMap((x) => zOptions.map((z) => ({ x, z })));
  const chosen = entries.some(({ area }) => area.shape)
    ? candidates.find(({ x, z }) =>
        entries.every(({ area, end }) => {
          if (!area.shape) return true;
          const points = [
            ...x.flatMap((px) => z.map((pz) => [end.xFeet + px, end.zFeet + pz])),
            [end.xFeet + 2.5, end.zFeet + 2.5],
          ];
          return points.every(([px, pz]) =>
            [-1, 1].every((dx) =>
              [-1, 1].every((dz) => interiorAreaContains(area, px + dx, pz + dz))
            )
          );
        })
      )
    : candidates[0];
  if (!chosen) throw new Error('A shaft needs a clear opening and landing inside both room shapes');
  return {
    min: { x: local.end.xFeet + chosen.x[0], z: local.end.zFeet + chosen.z[0] },
    max: { x: local.end.xFeet + chosen.x[1], z: local.end.zFeet + chosen.z[1] },
  };
}

export function validateShaftOpenings(plan) {
  const areas = new Map(plan.areas.map((area) => [area.id, area]));
  const floors = new Map(plan.floors.map((floor) => [floor.id, floor.elevationFeet]));
  const openings = new Map();
  for (const connection of plan.connections) {
    if (!['ladder', 'rope', 'trap-door'].includes(connection.kind)) continue;
    const [a, b] = connection.ends;
    const upper =
      floors.get(areas.get(a.areaId).floorId) > floors.get(areas.get(b.areaId).floorId) ? a : b;
    const key = JSON.stringify([upper.areaId, upper.xFeet, upper.zFeet]);
    const opening = interiorShaftOpening(plan, connection, upper.areaId);
    if (
      openings
        .get(key)
        ?.some(
          (other) =>
            opening.min.x < other.max.x &&
            opening.max.x > other.min.x &&
            opening.min.z < other.max.z &&
            opening.max.z > other.min.z
        )
    )
      throw new Error('Interior layout: floor openings cannot overlap; move one shaft');
    if (!openings.has(key)) openings.set(key, []);
    openings.get(key).push(opening);
  }
}

export function plannedInteriorHatches(scene, geometryForMap, { mapIds = null } = {}) {
  const hatches = (scene.connections ?? [])
    .filter(
      (connection) =>
        isHearthfoldCastleHatch(connection) && (!mapIds || mapIds.has(connection.feature.mapId))
    )
    .map((connection) =>
      hearthfoldCastleHatch(connection, geometryForMap(connection.feature.mapId))
    );
  for (const passage of scene.logicalPassages ?? []) {
    if (!passage.castleStair) continue;
    const upper = passage.ends[1].mapId;
    if (!mapIds || mapIds.has(upper))
      hatches.push(mappedCastleHatch(passage, geometryForMap(upper)));
  }
  if (!(scene.interiorLayouts || []).some((layout) => layout.connectorFixtureVersion === 4))
    return hatches;
  const maps = new Map((scene.maps || []).map((map) => [map.id, map]));
  const passages = new Map((scene.logicalPassages || []).map((passage) => [passage.id, passage]));
  for (const layout of scene.interiorLayouts || []) {
    if (!layout.connectorFixtureVersion === 4) continue;
    const areaMaps = new Map(layout.areas.map(({ areaId, mapId }) => [areaId, mapId]));
    const areas = new Map(layout.plan.areas.map((area) => [area.id, area]));
    const floors = new Map(layout.plan.floors.map((floor) => [floor.id, floor.elevationFeet]));
    const connections = new Map(
      layout.connections.map(({ connectionId, passageId }) => [connectionId, passageId])
    );
    for (const connection of layout.plan.connections) {
      if (connection.kind !== 'trap-door') continue;
      const [a, b] = connection.ends;
      const upper =
        floors.get(areas.get(a.areaId).floorId) > floors.get(areas.get(b.areaId).floorId) ? a : b;
      const lower = upper === a ? b : a;
      const mapId = areaMaps.get(upper.areaId);
      if (mapIds && !mapIds.has(mapId)) continue;
      const map = maps.get(mapId);
      const passage = passages.get(connections.get(connection.id));
      const hole = geometryForMap(mapId)?.getVolume(
        `${upper.areaId}:shaft:opening:${connection.id}`
      );
      if (!hole?.throughTerrain) continue;
      const floor =
        (map.terrain.heights[upper.zFeet / 5][upper.xFeet / 5] *
          map.terrain.worldElevationUnit *
          5) /
        map.grid.tileWorldSize;
      if (hole.bounds.max.y < floor - 1e-6) continue;
      hatches.push({
        id: passage.id,
        mapId,
        lowerMapId: areaMaps.get(lower.areaId),
        upper,
        lower,
        open: passage.open,
        bounds: {
          min: { ...hole.bounds.min, y: floor - 0.1 },
          max: { ...hole.bounds.max, y: floor },
        },
      });
    }
  }
  return hatches;
}

export function plannedHatchSupport(
  hatch,
  map,
  geometry,
  world,
  { surfaceId = null, clearanceFeet = 0 } = {}
) {
  const scale = 5 / map.grid.tileWorldSize;
  const x = world.x * scale;
  const y = world.y * scale;
  const z = world.z * scale;
  const id = `hatch:${hatch.id}`;
  if (
    hatch.open ||
    (surfaceId !== null && surfaceId !== id) ||
    x < hatch.bounds.min.x - 1e-6 ||
    x > hatch.bounds.max.x + 1e-6 ||
    z < hatch.bounds.min.z - 1e-6 ||
    z > hatch.bounds.max.z + 1e-6 ||
    y < hatch.bounds.max.y - 1e-5
  )
    return null;
  if (
    clearanceFeet > 0 &&
    !geometry.isSpaceClear({
      min: { x: x - 1e-6, y: hatch.bounds.max.y + 1e-6, z: z - 1e-6 },
      max: { x: x + 1e-6, y: hatch.bounds.max.y + clearanceFeet, z: z + 1e-6 },
    })
  )
    return null;
  return {
    id,
    heightFeet: hatch.bounds.max.y,
    heightWorld: hatch.bounds.max.y / scale,
    ceilingFeet: null,
    layerId: 'ground',
  };
}
