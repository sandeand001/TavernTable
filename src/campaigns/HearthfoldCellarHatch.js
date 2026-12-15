import { createBoxCell } from '../terrain/ConvexGeometry.js';
import { campaignToMapFeet, mapFeetToCampaign } from './CampaignCoordinates.js';

export const HEARTHFOLD_CELLAR_HATCH = 'hearthfold-cellar-hatch';
export const HEARTHFOLD_ROOF_HATCH = 'hearthfold-roof-hatch';
export const HEARTHFOLD_CELLAR_HATCH_MODEL = 'hearthfold-castles-dun-trapdoor-iron-01-599201c4';
export const HEARTHFOLD_HATCH_THICKNESS_FEET = 0.24;

export function isHearthfoldCastleHatch({ doorProfile }) {
  return doorProfile === HEARTHFOLD_CELLAR_HATCH || doorProfile === HEARTHFOLD_ROOF_HATCH;
}

export function installAlderCellarHatch(scene) {
  const stair = scene.connections.find(({ id }) => id.endsWith(':stair:cellar-stair'));
  const [foot, landing] = stair?.ends ?? [];
  const lower = scene.maps.find(({ id }) => id === foot?.mapId);
  const upper = scene.maps.find(({ id }) => id === landing?.mapId);
  const volume = upper?.terrain.geometry.volumes.find(({ id }) => id.endsWith(':buttery:well:0'));
  const id = stair && `${stair.id}:hatch`;
  if (!lower || !volume || scene.connections.some((connection) => connection.id === id))
    throw new Error('The enclosed cellar stair needs its original unmodified hatch well');
  const center = Object.fromEntries(
    ['x', 'z'].map((axis) => [axis, (volume.bounds.min[axis] + volume.bounds.max[axis]) / 2])
  );
  const upperPoint = { ...center, y: landing.positionFeet.y };
  const lowerPoint = {
    ...campaignToMapFeet(lower, mapFeetToCampaign(upper, upperPoint)),
    y: foot.positionFeet.y,
  };
  scene.connections.push({
    id,
    name: 'Cellar hatch',
    kind: 'door',
    doorProfile: HEARTHFOLD_CELLAR_HATCH,
    open: false,
    locked: false,
    feature: { mapId: upper.id, volumeIds: [volume.id] },
    ends: [
      { mapId: lower.id, positionFeet: lowerPoint },
      { mapId: upper.id, positionFeet: upperPoint },
    ],
    pathFeet: [],
  });
  return id;
}

export function installAlderRoofHatch(scene, stair, volumeId, name) {
  scene.connections.push({
    id: `${stair.id}:hatch`,
    name,
    kind: 'door',
    doorProfile: HEARTHFOLD_ROOF_HATCH,
    open: false,
    locked: false,
    feature: { mapId: stair.ends[1].mapId, volumeIds: [volumeId] },
    ends: stair.ends,
    pathFeet: [],
  });
}

export function hearthfoldCastleHatch(connection, geometry) {
  if (!isHearthfoldCastleHatch(connection)) return null;
  const { feature, ends, open } = connection;
  const aperture = geometry.getVolume(feature.volumeIds[0]);
  const floor = ends[1].positionFeet.y;
  if (aperture?.operation !== 'subtract' || aperture.bounds.max.y < floor - 1e-6)
    throw new Error('The castle hatch no longer has its fitted stair opening');
  return {
    id: connection.id,
    mapId: feature.mapId,
    lowerMapId: ends[0].mapId,
    open,
    nativeCastle: true,
    hingeAtMinZ:
      connection.doorProfile === HEARTHFOLD_ROOF_HATCH &&
      ends[1].positionFeet.z > (aperture.bounds.min.z + aperture.bounds.max.z) / 2 + 1e-6,
    bounds: {
      min: { ...aperture.bounds.min, y: floor - HEARTHFOLD_HATCH_THICKNESS_FEET },
      max: { ...aperture.bounds.max, y: floor },
    },
  };
}

export function castleHatchPanel({ id, bounds, open, hingeAtMinZ = false }) {
  const box = open
    ? {
        min: {
          ...bounds.min,
          y: bounds.max.y,
          z: hingeAtMinZ ? bounds.min.z : bounds.max.z - HEARTHFOLD_HATCH_THICKNESS_FEET,
        },
        max: {
          ...bounds.max,
          y: bounds.max.y + bounds.max.z - bounds.min.z,
          z: hingeAtMinZ ? bounds.min.z + HEARTHFOLD_HATCH_THICKNESS_FEET : bounds.max.z,
        },
      }
    : bounds;
  const cell = createBoxCell(box, { id: `hatch:${id}`, materialColor: 0x57524b });
  if (!cell) throw new Error('The castle hatch has invalid panel geometry');
  return cell;
}
