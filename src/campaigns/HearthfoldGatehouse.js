import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import { createBoxCell } from '../terrain/ConvexGeometry.js';
import { logicalBuildingDoorView } from './CampaignLogicalPassages.js';
import { hearthfoldBuildingModules } from '../terrain/generation/HearthfoldCottage.js';
import { buildingLocalToFeet } from '../terrain/BuildingModel.js';
import { getBiomeSceneryAsset } from '../config/assets/BiomeSceneryAssets.js';
import { ALDER_GATE, ALDER_GATE_LEVER } from './HearthfoldAlderFittings.js';
import { isCastleExterior } from '../config/assets/HearthfoldCastleMaps.js';

export function publicHearthfoldPortcullis(world, door) {
  const gate = hearthfoldPortcullis(world, door);
  if (!gate) return null;
  const { spec, definition } = gate;
  const part = hearthfoldBuildingModules(spec).find(
    (part) => part.modelKey === definition.modelKey
  );
  if (!part) throw new Error('The native portcullis requires its original source module');
  const asset = getBiomeSceneryAsset(part.modelKey);
  return {
    id: door.id,
    modelKey: part.modelKey,
    positionFeet: buildingLocalToFeet(spec, part.positionFeet),
    angleRadians: part.angleRadians - spec.angleRadians,
    scaleFeet: 10 / 3 / asset.unitScale,
    dropFeet: (definition.raisedMetres - definition.closedMetres) / 0.3,
    center: logicalBuildingDoorView(world, door, door.building.ownerMapId).center,
  };
}

export function hearthfoldPortcullis(world, door) {
  if (door?.version !== 5 || door.kind !== 'door' || !door.building) return null;
  const owner = world.getMapSnapshot
    ? world.getMapSnapshot(door.building.ownerMapId)
    : world.getMap(door.building.ownerMapId);
  const spec = owner.terrain.geometry?.structures?.find(
    ({ id }) => id === door.building.structureId
  );
  const definition = getHearthfoldVillageSupport(spec)?.portcullis;
  return definition?.entryId === (door.building.entryId ?? 'main') ? { spec, definition } : null;
}

export function hearthfoldPortcullisCells(world, door, mapId) {
  const gate = hearthfoldPortcullis(world, door);
  if (!gate) return [];
  const end = door.ends.find((entry) => entry.mapId === mapId);
  if (!end) throw new Error('The portcullis does not belong to this map');
  const view = logicalBuildingDoorView(world, door, mapId);
  const horizontal = ['north', 'south'].includes(end.side);
  const along = horizontal ? 'x' : 'z',
    normal = horizontal ? 'z' : 'x';
  const direction = ['south', 'east'].includes(end.side) ? 1 : -1;
  const shift = door.open ? (gate.definition.raisedMetres - gate.definition.closedMetres) / 0.3 : 0;
  const plane =
    view.center[normal] +
    (mapId === door.building.ownerMapId
      ? (-direction * gate.definition.facadeOffsetMetres) / 0.3
      : 0);
  const bottom =
    mapId === door.building.ownerMapId
      ? gate.spec.baseFeet + gate.definition.closedMetres / 0.3
      : view.center.y;
  return gate.definition.bars.map(({ min, max }, index) =>
    createBoxCell(
      {
        min: {
          [along]: view.center[along] + min[0] / 0.3,
          y: bottom + shift + min[1] / 0.3,
          [normal]: plane + min[2] / 0.3,
        },
        max: {
          [along]: view.center[along] + max[0] / 0.3,
          y: bottom + shift + max[1] / 0.3,
          [normal]: plane + max[2] / 0.3,
        },
      },
      {
        id: `${door.id}:portcullis:${index}`,
        layerId: 'ground',
        materialRole: 'timber',
        materialColor: 0x795438,
        materialStyle: 'timber',
      }
    )
  );
}

export function hearthfoldPortcullisGroups(world, mapId) {
  const groups = [];
  for (const door of world.getLogicalPassages?.() || []) {
    if (!hearthfoldPortcullis(world, door)) continue;
    for (const end of door.ends) {
      if (!world.sharesLocation(mapId, end.mapId)) continue;
      groups.push({
        id: door.id,
        map: world.getMap(end.mapId),
        local: end.mapId === mapId,
        cells: hearthfoldPortcullisCells(world, door, end.mapId),
        nativeExterior: end.mapId === door.building.ownerMapId,
        render: end.mapId !== door.building.ownerMapId && !door.open,
      });
    }
  }
  return groups;
}

export function hearthfoldGateControls(world, mapId) {
  const controls = [];
  if (isCastleExterior(mapId)) {
    const map = world.getMapSnapshot(mapId);
    const levers = map.terrain.placeables.filter(({ modelKey }) => modelKey === ALDER_GATE_LEVER);
    for (const door of world
      .getConnections(mapId)
      .filter(({ doorProfile }) => doorProfile === ALDER_GATE)) {
      const inside = door.ends[1].positionFeet;
      const matches = levers.filter(
        (part) =>
          Math.hypot(
            (part.gridX + 0.5 + part.gridOffsetX) * 5 - inside.x - 2.15 / 0.3,
            (part.gridY + 0.5 + part.gridOffsetY) * 5 - inside.z - 0.28 / 0.3
          ) < 0.05
      );
      if (matches.length !== 1) throw new Error(`${door.name} needs one inside wall lever`);
      const [placement] = matches;
      const x = (placement.gridX + 0.5 + placement.gridOffsetX) * 5;
      const y = (placement.heightOffset * 5) / map.grid.tileWorldSize;
      const z = (placement.gridY + 0.5 + placement.gridOffsetY) * 5;
      controls.push({
        door,
        name: 'Gate lever',
        control: {
          kind: 'portcullis',
          mapId,
          bounds: {
            min: { x: x - 0.31 / 0.3, y, z: z - 0.09 / 0.3 },
            max: { x: x + 0.26 / 0.3, y: y + 0.67 / 0.3, z: z + 0.26 / 0.3 },
          },
        },
      });
    }
  }
  const layout = world
    .getInteriorLayouts?.()
    .find((entry) => entry.areas.some((area) => area.mapId === mapId));
  const map = world.getMap(mapId);
  const maps = new Set(layout?.areas.map((area) => area.mapId) ?? []);
  const unit = map.grid.tileWorldSize / 5;
  for (const door of world.getLogicalPassages()) {
    const gate = hearthfoldPortcullis(world, door);
    if (!gate) continue;
    const native = gate.spec.building.nativeRoofAccess === 1;
    if (native ? mapId !== door.building.ownerMapId : !maps.has(door.ends[1].mapId)) continue;
    const { definition } = gate;
    for (const placement of map.terrain.placeables) {
      if (placement.modelKey !== definition.controlModelKey) continue;
      const height = map.terrain.heights[placement.gridY]?.[placement.gridX];
      if (
        !Number.isFinite(height) ||
        !['x', 'y', 'z'].every((axis) => Number.isFinite(placement.persistedScale?.[axis]))
      )
        throw new Error('The gate capstan requires its saved model position and scale');
      const origin = {
        x: (placement.gridX + 0.5 + (placement.gridOffsetX ?? 0)) * 5,
        y: (height * map.terrain.worldElevationUnit + (placement.heightOffset ?? 0)) / unit,
        z: (placement.gridY + 0.5 + (placement.gridOffsetY ?? 0)) * 5,
      };
      if (native) {
        const floor = world
          .getMapGeometry(mapId)
          .getVolume(`${gate.spec.id}-native-roof-house-floor`);
        if (!floor)
          throw new Error('The native gate capstan requires its physical control-room floor');
        if (
          origin.x < floor.bounds.min.x ||
          origin.x > floor.bounds.max.x ||
          origin.z < floor.bounds.min.z ||
          origin.z > floor.bounds.max.z ||
          Math.abs(origin.y - floor.bounds.max.y) > 1e-5
        )
          continue;
      }
      const angle = placement.angleRadians ?? 0;
      const points = [];
      for (const x of [0, 1])
        for (const y of [0, 1])
          for (const z of [0, 1]) {
            const values = [x, y, z].map((side, axis) => {
              const dimension = ['x', 'y', 'z'][axis];
              return (
                ((definition.controlBoundsMetres[side ? 'max' : 'min'][axis] / 0.3) *
                  placement.persistedScale[dimension]) /
                ((map.grid.tileWorldSize * 4) / 3)
              );
            });
            points.push({
              x: origin.x + values[0] * Math.cos(angle) + values[2] * Math.sin(angle),
              y: origin.y + values[1],
              z: origin.z - values[0] * Math.sin(angle) + values[2] * Math.cos(angle),
            });
          }
      controls.push({
        door,
        name: 'Gate capstan',
        control: {
          kind: 'portcullis',
          mapId,
          bounds: {
            min: Object.fromEntries(
              ['x', 'y', 'z'].map((axis) => [axis, Math.min(...points.map((point) => point[axis]))])
            ),
            max: Object.fromEntries(
              ['x', 'y', 'z'].map((axis) => [axis, Math.max(...points.map((point) => point[axis]))])
            ),
          },
        },
      });
    }
  }
  return controls;
}
