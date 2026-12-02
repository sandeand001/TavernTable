import { isHearthfoldBuilding } from '../terrain/generation/HearthfoldCottage.js';
import { buildingLevels } from '../terrain/BuildingModel.js';
import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';

export function hearthfoldBuildingInteriorSpec(world, map, { includeExterior = true } = {}) {
  if (!map?.building) return null;
  const owner = world.getMap(map.building.ownerMapId);
  const building = owner.terrain.geometry?.structures?.find(
    (spec) => spec.id === map.building.structureId && isHearthfoldBuilding(spec)
  );
  if (!building || !buildingLevels(building).some(({ id }) => id === map.building.floor))
    return null;
  return {
    ...building,
    xFeet: map.building.offsetX + building.lengthFeet / 2,
    zFeet: map.building.offsetZ + building.widthFeet / 2,
    baseFeet: 0,
    angleRadians: 0,
    nativeInterior: true,
    nativeFloor: map.building.floor,
    ...(getHearthfoldVillageSupport(building)?.deckMetres
      ? { nativeVolumePrefix: `${map.id}:auto:village:` }
      : {}),
    ...(map.building.floor > 0 && includeExterior ? { nativeContext: true } : {}),
  };
}
