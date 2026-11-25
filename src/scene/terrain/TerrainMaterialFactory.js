import {
  getConstructionPalette,
  CONSTRUCTION_MATERIALS,
} from '../../config/biome/ConstructionPalettes.js';
import { GRID_CONFIG } from '../../config/GameConstants.js';
import { getBiomeColorWithHydrology } from '../../config/biome/BiomePalettes.js';
import { CAVERN_BIOME_KEYS } from '../../config/biome/BiomeConstants.js';
import {
  cavernRockColor,
  getCavernSurfaceColor,
} from '../../terrain/generation/CavernInteriors.js';
import { getBuildingFloorReference } from './InteriorCutaway.js';

export function getBuildingFloorAppearance(world, mapId) {
  if (!world || !mapId) return null;
  const map = world.getMap(mapId);
  if (typeof world.getBuildingFloorRenderContext === 'function') {
    if (!getBuildingFloorReference(world, map)) return null;
    const context = world.getBuildingFloorRenderContext(mapId);
    if (!context || !Object.hasOwn(context, 'floorAppearance'))
      throw new Error('The public building floor appearance is missing');
    return context.floorAppearance;
  }
  if (!map.building) return null;
  return (
    world
      .getMapGeometry(map.building.ownerMapId)
      .getStructures()
      .find((spec) => spec.id === map.building.structureId)?.appearance ?? null
  );
}

export function getTerrainLayerColor(
  layerId,
  biomeKey = null,
  materialRole = null,
  materialColor = undefined
) {
  if (materialColor !== undefined) {
    if (!Number.isInteger(materialColor) || materialColor < 0 || materialColor > 0xffffff)
      throw new Error('A terrain material colour must be a 24-bit integer');
    return materialColor;
  }
  if (biomeKey && materialRole) return getConstructionPalette(biomeKey)[materialRole];
  return (
    {
      bridge: 0x9c744b,
      cave: 0x858e91,
      dome: 0xb9a98a,
      castle: 0x92979d,
      ground: 0x808179,
      upper: 0xb9a98a,
      roof: 0x784c43,
    }[layerId] ?? 0x99938c
  );
}

export function getTerrainMaterialStyle(span, floorAppearance, biomeKey) {
  const style =
    floorAppearance && span.materialColor === undefined
      ? floorAppearance.floorMaterial
      : span.id === 'terrain' && biomeKey === 'dungeon'
        ? 'paving'
        : (span.materialStyle ?? 'none');
  return CONSTRUCTION_MATERIALS[style];
}

export function getNaturalCavernColor(x, z, height, span, biomeKey, cavernStyle) {
  const shapedWall =
    span.source === 'generated' &&
    span.materialRole === 'rock' &&
    typeof span.id === 'string' &&
    span.id.endsWith(':shape:wall');
  if (
    !cavernStyle ||
    !CAVERN_BIOME_KEYS.includes(biomeKey) ||
    (span.id !== 'terrain' && !shapedWall)
  )
    return null;
  return getCavernSurfaceColor(x, z, height, {
    materialColor: shapedWall
      ? (span.materialColor ?? cavernRockColor(biomeKey))
      : cavernRockColor(biomeKey),
  });
}

export function getMapTerrainAppearance(world, map) {
  const floor = getBuildingFloorAppearance(world, map.id);
  const feetPerLevel = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
  return {
    getStyle: (_x, _z, _y, span) => getTerrainMaterialStyle(span, floor, map.terrain.biome),
    getColor: (x, z, height, span) => {
      const natural = getNaturalCavernColor(
        x,
        z,
        height,
        span,
        map.terrain.biome,
        map.terrain.cavern?.version >= 2 || map.terrain.renderStyle === 'cavern'
      );
      if (natural !== null) return natural;
      return span.materialColor !== undefined
        ? getTerrainLayerColor(
            span.layerId,
            map.terrain.biome,
            span.materialRole,
            span.materialColor
          )
        : floor
          ? floor.floorColor
          : span.id === 'terrain'
            ? map.terrain.biome
              ? getBiomeColorWithHydrology(map.terrain.biome, height / feetPerLevel)
              : GRID_CONFIG.TILE_COLOR
            : getTerrainLayerColor(span.layerId, map.terrain.biome, span.materialRole);
    },
  };
}

export function createTerrainMaterial(three, { color = 0x777766 } = {}) {
  try {
    return new three.MeshStandardMaterial({ color, flatShading: false });
  } catch (_) {
    // Fallback stub for non-WebGL test environments.
    return { isMaterial: true, color };
  }
}
