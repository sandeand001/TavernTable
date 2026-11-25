import {
  getCavernSurfaceColor,
  SHAPED_CAVERN_NATURAL_WALL_VERSION,
} from '../../terrain/generation/CavernInteriors.js';
import { lightenColor } from '../../utils/color/ColorUtils.js';
import { TerrainVolumeMeshBuilder } from './TerrainVolumeMeshBuilder.js';
import { getTerrainMaterialStyle } from './TerrainMaterialFactory.js';

export function buildExteriorCavernWallGeometry({
  world,
  map,
  three,
  getBoundaryWallCell = null,
  includeLintelAttribute = false,
  recordRoofSurfaces = false,
  visibleLayers = null,
}) {
  const shell = world.getExteriorCavernWalls?.(map.id);
  if (!shell) return null;
  const unit = map.grid.tileWorldSize / 5;
  const paddingCells = shell.paddingFeet / 5;
  const wallId = `${shell.areaId}:shape:wall`;
  const openings = includeLintelAttribute
    ? shell.geometry
        .save()
        .volumes.filter(
          (volume) =>
            volume.operation === 'subtract' && volume.id.startsWith(`${shell.areaId}:opening:`)
        )
    : [];
  const lintelBounds = (span, polygon) => {
    const bottom = span.bounds?.min.y ?? span.bottom;
    return (
      openings.find(
        ({ bounds }) =>
          Number.isFinite(bottom) &&
          bottom >= bounds.max.y - 1e-8 &&
          ['x', 'z'].every((axis) => {
            const coordinate = axis === 'x' ? 0 : 2;
            const values = polygon.map((point) =>
              Array.isArray(point) ? point[coordinate] : point[axis]
            );
            return (
              Math.max(...values) >= bounds.min[axis] - 1e-8 &&
              Math.min(...values) <= bounds.max[axis] + 1e-8
            );
          })
      )?.bounds ?? null
    );
  };
  const geometry = new TerrainVolumeMeshBuilder().build({
    geometry: shell.geometry,
    three,
    worldUnitsPerFoot: unit,
    visibleLayers,
    recordRoofSurfaces,
    clipFace: (span, points) => (span.materialRole === 'rock' ? [points] : []),
    getColor: (x, z, y, span) => {
      const color = getCavernSurfaceColor(x - shell.paddingFeet, z - shell.paddingFeet, y, span);
      return shell.version >= SHAPED_CAVERN_NATURAL_WALL_VERSION
        ? lightenColor(color, 0.15)
        : color;
    },
    getStyle: (_x, _z, _y, span) => getTerrainMaterialStyle(span, null, map.terrain.biome),
    ...(getBoundaryWallCell
      ? {
          getBoundaryWallCell: (x, z, span) =>
            getBoundaryWallCell(
              Math.max(0, Math.min(map.grid.cols - 1, x - paddingCells)),
              Math.max(0, Math.min(map.grid.rows - 1, z - paddingCells)),
              { ...span, id: wallId }
            ),
        }
      : {}),
    ...(includeLintelAttribute ? { getDungeonLintelBounds: lintelBounds } : {}),
  });
  geometry.translate(-shell.paddingFeet * unit, 0, -shell.paddingFeet * unit);
  return geometry;
}
