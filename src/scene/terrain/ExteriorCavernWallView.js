import {
  getCavernSurfaceColor,
  SHAPED_CAVERN_NATURAL_WALL_VERSION,
} from '../../terrain/generation/CavernInteriors.js';
import { lightenColor } from '../../utils/color/ColorUtils.js';
import { TerrainVolumeMeshBuilder } from './TerrainVolumeMeshBuilder.js';
import { getTerrainMaterialStyle } from './TerrainMaterialFactory.js';

function buildGridExterior({
  shell,
  map,
  three,
  getBoundaryWallCell,
  includeLintelAttribute,
  recordRoofSurfaces,
  visibleLayers,
  clipWallFace,
}) {
  const unit = map.grid.tileWorldSize / 5;
  const geometry = {
    hasCurves: true,
    widthFeet: shell.widthFeet,
    depthFeet: shell.depthFeet,
    getSolidCells: () => shell.cells,
  };
  const natural = map.terrain.cavern || map.terrain.renderStyle === 'cavern';
  const feetPerLevel = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
  const built = new TerrainVolumeMeshBuilder().build({
    geometry,
    three,
    worldUnitsPerFoot: unit,
    visibleLayers,
    recordRoofSurfaces,
    preserveHeightfieldWallColor: !!natural,
    ...(clipWallFace
      ? {
          clipFace: (cell, points) => {
            const local = points.map((point) => {
              const value = Array.isArray(point)
                ? { x: point[0], y: point[1], z: point[2] }
                : point;
              return { x: value.x - shell.paddingFeet, y: value.y, z: value.z - shell.paddingFeet };
            });
            return clipWallFace(cell, local).map((polygon) =>
              polygon.map((point) => ({
                x: point.x + shell.paddingFeet,
                y: point.y,
                z: point.z + shell.paddingFeet,
              }))
            );
          },
        }
      : {}),
    getColor: (_x, _z, _y, cell) =>
      natural
        ? getCavernSurfaceColor(
            cell.gridX * 5,
            cell.gridZ * 5,
            feetPerLevel > 0 ? cell.bounds.max.y / feetPerLevel : 0,
            cell
          )
        : cell.materialColor,
    getStyle: (_x, _z, _y, cell) => getTerrainMaterialStyle(cell, null, map.terrain.biome),
    ...(getBoundaryWallCell
      ? {
          getBoundaryWallCell: (_x, _z, cell) =>
            getBoundaryWallCell(
              Math.max(0, Math.min(map.grid.cols - 1, cell.gridX)),
              Math.max(0, Math.min(map.grid.rows - 1, cell.gridZ)),
              { ...cell, id: 'exterior:wall' }
            ),
        }
      : {}),
    ...(includeLintelAttribute
      ? { getDungeonLintelBounds: (cell) => (cell.lintel ? cell.bounds : null) }
      : {}),
  });
  built.translate(-shell.paddingFeet * unit, 0, -shell.paddingFeet * unit);
  return built;
}

export function buildExteriorCavernWallGeometry({
  world,
  map,
  three,
  getBoundaryWallCell = null,
  includeLintelAttribute = false,
  recordRoofSurfaces = false,
  visibleLayers = null,
  clipWallFace = null,
}) {
  const shell = world.getExteriorInteriorWalls?.(map.id) ?? world.getExteriorCavernWalls?.(map.id);
  if (!shell) return null;
  if (shell.kind === 'grid')
    return buildGridExterior({
      shell,
      map,
      three,
      getBoundaryWallCell,
      includeLintelAttribute,
      recordRoofSurfaces,
      visibleLayers,
      clipWallFace,
    });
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
    clipFace: (span, points) => {
      if (span.materialRole !== 'rock') return [];
      if (!clipWallFace) return [points];
      const local = points.map((point) => {
        const value = Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point;
        return { x: value.x - shell.paddingFeet, y: value.y, z: value.z - shell.paddingFeet };
      });
      return clipWallFace(span, local).map((polygon) =>
        polygon.map((point) => ({
          x: point.x + shell.paddingFeet,
          y: point.y,
          z: point.z + shell.paddingFeet,
        }))
      );
    },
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
