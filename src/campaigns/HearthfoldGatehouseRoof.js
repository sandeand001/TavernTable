import {
  HEARTHFOLD_GATEHOUSE_ROOF as ROOF,
  gatehouseRoofHatchCut,
} from '../config/assets/HearthfoldGatehouseRoof.js';
import { gatehouseRoofPoint, gatehouseRoofVolume } from '../terrain/HearthfoldGatehouseRoof.js';
import { hearthfoldCityDefenceInteriorPlan } from './HearthfoldCityDefencePlans.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';

export function nativeGatehouseRoofs(scene) {
  const roofs = [];
  for (const owner of scene.maps || [])
    for (const spec of owner.terrain.geometry?.structures || []) {
      if (spec.building?.nativeRoofAccess !== ROOF.version) continue;
      const main = scene.logicalPassages?.find(
        (door) =>
          door.version === 5 &&
          door.building.ownerMapId === owner.id &&
          door.building.structureId === spec.id &&
          (door.building.entryId ?? 'main') === 'main'
      );
      const layout =
        main &&
        scene.interiorLayouts?.find((layout) =>
          layout.areas.some((area) => area.mapId === main.ends[1].mapId)
        );
      if (!layout) throw new Error('The native rooftop must retain its saved tower-room layout');
      const plan = hearthfoldCityDefenceInteriorPlan('cityGatehouse');
      const hatches = ROOF.hatches.map((definition) => {
        const id = `${spec.id}:roof-hatch:${definition.id}`;
        const passage = scene.logicalPassages.find((entry) => entry.id === id);
        const lowerMapId = layout.areas.find(
          (area) => area.areaId === `cityGatehouse-room-${definition.roomIndex}`
        )?.mapId;
        const connectionId = `cityGatehouse-${definition.connection}`;
        const mapping = layout.connections.find((entry) => entry.connectionId === connectionId);
        if (!passage || !lowerMapId || !mapping)
          throw new Error('The native rooftop hatch must retain its saved stair and door state');
        const center = gatehouseRoofPoint(spec, definition.center);
        const cut = gatehouseRoofHatchCut(definition);
        const hole = gatehouseRoofVolume(spec, `hatch-${definition.id}-opening`, cut.min, cut.max, {
          subtract: true,
          layer: 'floor',
        });
        const flight = interiorStairLayout(
          plan,
          plan.connections.find((entry) => entry.id === connectionId)
        );
        const upper = passage.ends.find((end) => end.mapId === owner.id);
        const lower = passage.ends.find((end) => end.mapId === lowerMapId);
        const landing = gatehouseRoofPoint(spec, definition.landing);
        const angle = Math.atan2(landing.z - center.z, landing.x - center.x);
        const cosine = Math.cos(angle),
          sine = Math.sin(angle);
        const originalCenter = {
          x: (flight.upperOpening.min.x + flight.upperOpening.max.x) / 2,
          z: (flight.upperOpening.min.z + flight.upperOpening.max.z) / 2,
        };
        const lowerCenter = {
          x: originalCenter.x + flight.lowerPath.at(-1).x - flight.upper.xFeet - 2.5,
          z: originalCenter.z + flight.lowerPath.at(-1).z - flight.upper.zFeet - 2.5,
        };
        const transform = (point) => ({
          x: center.x + (point.x - originalCenter.x) * cosine - (point.z - originalCenter.z) * sine,
          y: point.y,
          z: center.z + (point.x - originalCenter.x) * sine + (point.z - originalCenter.z) * cosine,
        });
        const lowerMap = scene.maps.find((map) => map.id === lowerMapId);
        const lowerFloor =
          (lowerMap.terrain.heights[lower.zFeet / 5][lower.xFeet / 5] *
            lowerMap.terrain.worldElevationUnit *
            5) /
          lowerMap.grid.tileWorldSize;
        const riseGap =
          owner.originFeet.y +
          center.y -
          lowerMap.originFeet.y -
          lowerFloor -
          flight.lowerPath.at(-1).y;
        return {
          id,
          mapId: owner.id,
          lowerMapId,
          upper,
          lower,
          open: passage.open,
          bounds: {
            min: { ...hole.bounds.min, y: center.y - 0.1 },
            max: { ...hole.bounds.max, y: center.y },
          },
          opening: {
            id: hole.id,
            operation: 'subtract',
            layerId: 'floor',
            bounds: hole.bounds,
            throughTerrain: true,
          },
          projection: { center, lowerCenter, cosine, sine },
          legacyPassageId: mapping.passageId,
          flight: {
            ...flight,
            connectionId,
            lowerMapId,
            upperMapId: owner.id,
            upperRotation: { cosine, sine },
            upper: {
              ...flight.upper,
              xFeet: upper.xFeet,
              zFeet: upper.zFeet,
              heightFeet: upper.heightFeet,
            },
            lowerPath: flight.lowerPath.map((point, index) =>
              index === flight.lowerPath.length - 1 ? { ...point, y: point.y + riseGap } : point
            ),
            upperOpening: {
              id: hole.id,
              min: { ...hole.bounds.min, y: -1000 },
              max: { ...hole.bounds.max, y: 1000 },
            },
            upperPath: flight.upperPath.map((point, index) =>
              transform({
                ...point,
                y: index === flight.upperPath.length - 1 ? 0 : point.y - riseGap,
              })
            ),
          },
        };
      });
      roofs.push({ owner, spec, layout, main, hatches });
    }
  return roofs;
}

export function nativeGatehouseHatches(scene) {
  return nativeGatehouseRoofs(scene).flatMap((roof) => roof.hatches);
}
