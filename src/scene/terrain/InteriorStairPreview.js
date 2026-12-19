import { isPlayerCampaignView } from '../../campaigns/CampaignTravel.js';
import {
  interiorStairReliefDepthFeet,
  stairPointToLower,
} from '../../campaigns/InteriorStairGeometry.js';
import { TerrainGeometry } from '../../terrain/TerrainGeometry.js';
import { volumeCell } from '../../terrain/TerrainVolumeShape.js';
import { isSpireReceivingGallery } from '../../config/assets/HearthfoldCastleMaps.js';
import { CAVERN_BIOME_KEYS } from '../../config/biome/BiomeConstants.js';
import {
  CONSTRUCTION_MATERIALS,
  getConstructionAppearance,
} from '../../config/biome/ConstructionPalettes.js';
import { cavernRockColor } from '../../terrain/generation/CavernInteriors.js';
import { darkenColor, lightenColor } from '../../utils/color/ColorUtils.js';
import { TerrainVolumeMeshBuilder } from './TerrainVolumeMeshBuilder.js';
import { getMapTerrainAppearance } from './TerrainMaterialFactory.js';

const EPS = 1e-6;

// The upper view uses the clipped supports, not the gallery model. Shade each
// slab from its exposed lip to the riser so it still reads as a step from above.
function dressGrandStairPreview(geometry, three) {
  const { position, normal, color, constructionMaterial } = geometry.attributes;
  const lip = new Map();
  for (let i = 0; i < position.count; i++) {
    if (normal.getY(i) < 0.99) continue;
    const y = position.getY(i);
    lip.set(y, Math.min(lip.get(y) ?? Infinity, position.getZ(i)));
  }
  const light = new three.Color(0xe0d9c8).multiplyScalar(0.95);
  const shadow = new three.Color(0xbbb7af).multiplyScalar(0.95);
  const riser = new three.Color(0xbbb7af).multiplyScalar(0.8);
  for (let i = 0; i < position.count; i++) {
    const stone =
      normal.getY(i) < 0.99
        ? riser
        : position.getZ(i) === lip.get(position.getY(i))
          ? light
          : shadow;
    color.setXYZ(i, stone.r, stone.g, stone.b);
    constructionMaterial.setX(i, CONSTRUCTION_MATERIALS.none);
  }
}

// Only the flight is projected, not the room below it. The outside of the open
// sleeve stops a shallow view from seeing the steps beyond a cutaway floor edge.
export function lineOpenStairwell(stairs, well, map, floorFeet, three) {
  if (isSpireReceivingGallery(stairs.userData.campaignMapId))
    dressGrandStairPreview(stairs.geometry, three);
  const unit = map.grid.tileWorldSize / 5;
  const floor = floorFeet * unit;
  const sides = volumeCell(well).faces.filter(({ plane }) => Math.abs(plane.normal.y) < EPS);
  stairs.geometry.computeBoundingBox();
  const bottom = stairs.geometry.boundingBox.min.y;
  const positions = [];
  for (const { vertices } of sides) {
    for (let i = 1; i < vertices.length - 1; i++) {
      for (const { x, y, z } of [vertices[0], vertices[i], vertices[i + 1]])
        positions.push(x * unit, y > well.bounds.min.y + EPS ? floor : bottom, z * unit);
    }
  }
  const shell = new three.BufferGeometry();
  shell.setAttribute('position', new three.Float32BufferAttribute(positions, 3));
  shell.computeVertexNormals();
  const mask = new three.Mesh(
    shell,
    new three.MeshBasicMaterial({
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  mask.renderOrder = stairs.renderOrder - 1;
  const lining = new three.Mesh(
    shell,
    new three.MeshLambertMaterial({
      color: 0x6b5e51,
      side: three.BackSide,
    })
  );
  mask.raycast = lining.raycast = () => {};
  stairs.add(mask, lining);
  stairs.geometry.addEventListener('dispose', () => {
    shell.dispose();
    mask.material.dispose();
    lining.material.dispose();
  });

  // Picking uses the same upper aperture, but still hits the actual lower treads.
  const cast = stairs.raycast.bind(stairs);
  stairs.raycast = (caster, hits) => {
    const { origin, direction } = caster.ray;
    if (direction.y >= 0 || origin.y < floor) return;
    const t = (floor - origin.y) / direction.y;
    const x = (origin.x + direction.x * t) / unit;
    const z = (origin.z + direction.z * t) / unit;
    if (
      sides.every(
        ({ plane: { normal, distance } }) => x * normal.x + z * normal.z <= distance + EPS
      )
    )
      cast(caster, hits);
  };
}

function release(preview) {
  if (!preview) return;
  preview.traverse((object) => object.geometry?.dispose());
  preview.removeFromParent();
}

export function interiorStairwellOpenings(gm) {
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  if (!world?.getLogicalPassages || !gm.terrainEngine?.geometry) return [];
  if (isPlayerCampaignView(gm))
    return world.getLogicalPassages(mapId).flatMap((passage) => {
      if (!passage.stairRelief || !passage.openingId) return [];
      const opening = gm.terrainEngine.geometry.getVolume(passage.openingId);
      return opening && (opening.throughTerrain || passage.heightFeet !== undefined)
        ? [{ passage, opening }]
        : [];
    });
  if (!world.getPlannedStairLayout || !world.getPlannedShaftOpening || !world.getMapGeometry)
    return [];
  const entries = [];
  for (const passage of world.getLogicalPassages(mapId)) {
    if (
      (passage.castleStair ? !passage.open : passage.kind !== 'trap-door') &&
      !['stairs', 'spiral-stairs', 'ramp'].includes(passage.kind)
    )
      continue;
    const flight = world.getPlannedStairLayout(passage.id);
    if (!flight || flight.upperMapId !== mapId) continue;
    const opening = world.getPlannedShaftOpening(passage.id, mapId, {
      geometry: gm.terrainEngine.geometry,
    });
    if (!opening) continue;
    entries.push({ passage, flight, opening });
  }
  return entries;
}

function clipPolygon(points, axis, boundary, keepGreater) {
  const result = [];
  for (let index = 0; index < points.length; index++) {
    const first = points[index];
    const second = points[(index + 1) % points.length];
    const a = (first[axis] - boundary) * (keepGreater ? 1 : -1);
    const b = (second[axis] - boundary) * (keepGreater ? 1 : -1);
    if (a >= -EPS) result.push(first);
    if ((a < -EPS && b > EPS) || (a > EPS && b < -EPS)) {
      const ratio = a / (a - b);
      result.push(
        Object.fromEntries(
          ['x', 'y', 'z'].map((key) => [key, first[key] + (second[key] - first[key]) * ratio])
        )
      );
    }
  }
  return result;
}

function clipToOpening(points, bounds) {
  let polygon = points.map((point) =>
    Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point
  );
  for (const [axis, boundary, greater] of [
    ['x', bounds.min.x, true],
    ['x', bounds.max.x, false],
    ['z', bounds.min.z, true],
    ['z', bounds.max.z, false],
    ['y', bounds.min.y, true],
    ['y', bounds.max.y, false],
  ]) {
    polygon = clipPolygon(polygon, axis, boundary, greater);
    if (polygon.length < 3) return [];
  }
  return [polygon];
}

export function clipInteriorStairwellFace(source, points, openings) {
  if (source?.id !== 'terrain' || !openings.length) return [points];
  const vertices = points.map((point) =>
    Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point
  );
  const minimumY = Math.min(...vertices.map(({ y }) => y));
  const maximumY = Math.max(...vertices.map(({ y }) => y));
  if (maximumY - minimumY <= EPS) return [points];
  const isSide = openings.some(({ opening }) => {
    const bounds = opening.bounds;
    if (maximumY > bounds.max.y + EPS) return false;
    if (opening.shape?.kind === 'prism')
      return opening.shape.points.some((a, index, points) => {
        const b = points[(index + 1) % points.length];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        return vertices.every((point) => {
          const along = ((point.x - a.x) * dx + (point.z - a.z) * dz) / length;
          return (
            Math.abs((point.x - a.x) * dz - (point.z - a.z) * dx) <= EPS * length &&
            along >= -EPS &&
            along <= length + EPS
          );
        });
      });
    return ['x', 'z'].some((axis) => {
      const along = axis === 'x' ? 'z' : 'x';
      return (
        ['min', 'max'].some((side) =>
          vertices.every((point) => Math.abs(point[axis] - bounds[side][axis]) <= EPS)
        ) &&
        vertices.every(
          (point) =>
            point[along] >= bounds.min[along] - EPS && point[along] <= bounds.max[along] + EPS
        )
      );
    });
  });
  return isSide ? [] : [points];
}

export function createInteriorStairReliefGeometry({
  world,
  map,
  flight,
  opening,
  upperHeight,
  upperElevationUnit = map.terrain.worldElevationUnit,
  three,
}) {
  const lower = world.getMap(flight.lowerMapId);
  const lowerExit = flight.lowerPath.at(-1);
  const upperExit = flight.upperPath.at(-1);
  const offset = {
    x: upperExit.x - lowerExit.x,
    y: lower.originFeet.y - map.originFeet.y,
    z: upperExit.z - lowerExit.z,
  };
  const floor =
    flight.upper.landingFeet?.y ?? (upperHeight * upperElevationUnit * 5) / map.grid.tileWorldSize;
  const lowerHeight = lower.terrain.heights[flight.lower.zFeet / 5][flight.lower.xFeet / 5];
  const lowerFloor =
    (lowerHeight * lower.terrain.worldElevationUnit * 5) / lower.grid.tileWorldSize;
  const depth = floor - (lowerFloor + offset.y);
  if (!(depth > EPS)) throw new Error('The stairwell has invalid floor elevations');
  const compact = flight.stairProfile === 'hearthfold-compact-spiral';
  const physicalRelief = compact || flight.stairProfile === 'hearthfold-straight';
  const reliefDepth = interiorStairReliefDepthFeet(flight);
  const corners = [opening.bounds.min.x, opening.bounds.max.x].flatMap((x) =>
    [opening.bounds.min.z, opening.bounds.max.z].map((z) => stairPointToLower(flight, { x, z }))
  );
  const bounds = {
    min: {
      x: Math.min(...corners.map((p) => p.x)),
      y: physicalRelief ? Math.max(lowerFloor, floor - offset.y - reliefDepth) : lowerFloor,
      z: Math.min(...corners.map((p) => p.z)),
    },
    max: {
      x: Math.max(...corners.map((p) => p.x)),
      y: floor - offset.y,
      z: Math.max(...corners.map((p) => p.z)),
    },
  };
  const prefix = `${flight.castleFlight ?? `${flight.lowerAreaId}:stairs:${flight.connectionId}`}:`;
  const cavern = CAVERN_BIOME_KEYS.includes(map.terrain.biome);
  const appearance = cavern ? null : getConstructionAppearance(map.terrain.biome);
  const color = cavern ? cavernRockColor(map.terrain.biome) : appearance.wallColor;
  const visibleSteps = compact
    ? new Set(
        flight.steps
          .filter(({ id }) => id.startsWith('step-'))
          .slice(-4, -1)
          .map(({ id }) => id)
      )
    : null;
  const volumes = world
    .getMapGeometry(lower.id)
    .save()
    .volumes.filter(
      (volume) =>
        volume.operation === 'add' &&
        (flight.castleFlight || volume.source === 'generated') &&
        volume.id.startsWith(prefix) &&
        (!visibleSteps ||
          visibleSteps.has(volume.id.split(':').at(-1)) ||
          (flight.castleFlight &&
            (volume.id.endsWith(':landing') || volume.id.includes(':step-'))) ||
          volume.id.endsWith(':column'))
    )
    .map(
      ({ id, operation, layerId, bounds, shape, materialRole, materialColor, materialStyle }) => ({
        id,
        operation,
        layerId,
        bounds,
        ...(shape ? { shape } : {}),
        materialRole: materialRole === 'timber' ? materialRole : cavern ? 'rock' : 'masonry',
        materialColor:
          materialRole === 'timber'
            ? materialColor
            : id.includes(':trim:')
              ? darkenColor(color, 0.35)
              : id.includes(':step-')
                ? lightenColor(color, 0.35)
                : color,
        materialStyle:
          materialRole === 'timber' ? materialStyle : cavern ? 'rock' : appearance.wallMaterial,
        source: 'generated',
      })
    );
  if (!volumes.length) return null;
  const geometry = new TerrainGeometry({
    widthFeet: lower.grid.cols * 5,
    depthFeet: lower.grid.rows * 5,
    getTerrainHeightFeet: () => lowerFloor,
  });
  geometry.load({ version: volumes.some((volume) => volume.shape) ? 2 : 1, volumes });
  const built = new TerrainVolumeMeshBuilder().build({
    geometry,
    three,
    worldUnitsPerFoot: map.grid.tileWorldSize / 5,
    ...getMapTerrainAppearance(world, map),
    clipFace: (_source, points) => clipToOpening(points, bounds),
  });
  const scale = map.grid.tileWorldSize / 5;
  built.translate(-lowerExit.x * scale, 0, -lowerExit.z * scale);
  if (flight.upperRotation)
    built.rotateY(-Math.atan2(flight.upperRotation.sine, flight.upperRotation.cosine));
  built.translate(upperExit.x * scale, offset.y * scale, upperExit.z * scale);
  const floorWorld = (floor * map.grid.tileWorldSize) / 5;
  const reliefScale = physicalRelief ? 1 : Math.min(1, reliefDepth / depth);
  built.translate(0, -floorWorld, 0);
  built.scale(1, reliefScale, 1);
  built.translate(0, floorWorld, 0);
  return built;
}

export function updateInteriorStairPreview(terrainMesh, gm, three) {
  const previous = terrainMesh.getObjectByName('InteriorStairPreview');
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  const openings = interiorStairwellOpenings(gm);
  if (!openings.length) {
    release(previous);
    return;
  }
  const map = world.getMap(mapId);
  const player = isPlayerCampaignView(gm);
  const pieces = [];
  for (const { passage, flight, opening } of openings) {
    if (player) {
      pieces.push({ passageId: passage.id, relief: passage.stairRelief });
      continue;
    }
    const lower = world.getMap(flight.lowerMapId);
    const height =
      flight.upper.heightFeet !== undefined
        ? (flight.upper.heightFeet * map.grid.tileWorldSize) / (5 * map.terrain.worldElevationUnit)
        : (gm.terrainEngine.getHeightAt?.(flight.upper.xFeet / 5, flight.upper.zFeet / 5) ??
          map.terrain.heights[flight.upper.zFeet / 5][flight.upper.xFeet / 5]);
    const unit = gm.spatial?.elevationUnit ?? map.terrain.worldElevationUnit;
    const geometry = world.getMapGeometry(lower.id);
    pieces.push({ passageId: passage.id, flight, opening, lower, geometry, height, unit });
  }
  const signature = JSON.stringify([
    mapId,
    map.grid.tileWorldSize,
    pieces.map((piece) =>
      player
        ? [piece.passageId, piece.relief]
        : [
            piece.passageId,
            piece.lower.terrain.heights,
            piece.geometry.save(),
            piece.flight,
            piece.opening,
            piece.height,
            piece.unit,
          ]
    ),
  ]);
  if (previous?.userData.signature === signature) {
    previous.traverse((object) => {
      if (object.isMesh) object.material = terrainMesh.material;
    });
    return;
  }
  release(previous);
  if (!pieces.length) return;
  const preview = new three.Group();
  preview.name = 'InteriorStairPreview';
  preview.userData = { signature, renderOnly: true };
  try {
    for (const piece of pieces) {
      let built;
      if (player) {
        built = new three.BufferGeometry();
        built.setAttribute('position', new three.Float32BufferAttribute(piece.relief.positions, 3));
        built.setAttribute('color', new three.Float32BufferAttribute(piece.relief.colors, 3));
        built.setAttribute(
          'constructionMaterial',
          new three.Float32BufferAttribute(piece.relief.materials, 1)
        );
        built.computeVertexNormals();
      } else {
        built = createInteriorStairReliefGeometry({
          world,
          map,
          flight: piece.flight,
          opening: piece.opening,
          upperHeight: piece.height,
          upperElevationUnit: piece.unit,
          three,
        });
      }
      if (!built) continue;
      const surface = new three.Mesh(built, terrainMesh.material);
      surface.name = `InteriorStairPreview:${piece.passageId}`;
      surface.userData.renderOnly = true;
      surface.raycast = () => {};
      surface.castShadow = true;
      surface.receiveShadow = true;
      preview.add(surface);
    }
  } catch (error) {
    release(preview);
    throw error;
  }
  terrainMesh.add(preview);
}
