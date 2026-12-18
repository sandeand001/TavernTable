import { createBoxCell } from '../terrain/ConvexGeometry.js';
import { campaignToMapFeet, mapFeetToCampaign } from './CampaignCoordinates.js';

export const HEARTHFOLD_CELLAR_HATCH = 'hearthfold-cellar-hatch';
export const HEARTHFOLD_ROOF_HATCH = 'hearthfold-roof-hatch';
export const HEARTHFOLD_CELLAR_HATCH_MODEL = 'hearthfold-castles-dun-trapdoor-iron-01-599201c4';
export const HEARTHFOLD_HATCH_THICKNESS_FEET = 0.24;
export const HATCH_HINGE_SIDES = Object.freeze(['minZ', 'maxX', 'maxZ', 'minX']);

export function rotateHatchHinge(side, quarterTurns) {
  const index = HATCH_HINGE_SIDES.indexOf(side);
  if (index < 0 || !Number.isInteger(quarterTurns)) throw new Error('Invalid castle hatch hinge');
  return HATCH_HINGE_SIDES[(index + quarterTurns + 4) % 4];
}

export function isHearthfoldCastleHatch({ doorProfile }) {
  return doorProfile === HEARTHFOLD_CELLAR_HATCH || doorProfile === HEARTHFOLD_ROOF_HATCH;
}

function guardCellarWell(upper, stair, volume) {
  const { min, max } = volume.bounds;
  const floor = stair.ends[1].positionFeet.y;
  const center = (min.x + max.x) / 2;
  if (stair.ends[1].positionFeet.z >= min.z)
    throw new Error('The cellar hatch guard needs its separate stair landing');
  const radius = 0.055;
  const left = min.x - 0.15;
  const right = max.x + 0.15;
  const entrance = min.z - 0.15;
  const back = max.z + 0.15;
  const edges = [
    [left, entrance, left, back],
    [left, back, right, back],
    [right, entrance, right, back],
    [left, entrance, center - 1.4, entrance],
    [center + 1.4, entrance, right, entrance],
  ];
  const box = (suffix, x0, z0, x1, z1, bottom, top) => {
    upper.terrain.geometry.volumes.push({
      id: `${stair.id}:well-guard:${suffix}`,
      operation: 'add',
      layerId: 'stairs',
      materialColor: 0x514138,
      bounds: {
        min: { x: x0 - radius, y: floor + bottom, z: z0 - radius },
        max: { x: x1 + radius, y: floor + top, z: z1 + radius },
      },
    });
  };
  for (const [index, [x0, z0, x1, z1]] of edges.entries())
    box(`rail-${index}`, x0, z0, x1, z1, 2.92, 3.03);
  const posts = new Map(
    edges
      .flatMap(([x0, z0, x1, z1]) => [
        [x0, z0],
        [x1, z1],
      ])
      .map(([x, z]) => [`${x},${z}`, [x, z]])
  );
  for (const [index, [x, z]] of [...posts.values()].entries())
    box(`post-${index}`, x, z, x, z, 0, 3);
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
  // The iron-banded lid seats in the whole square, not on the corners of the round stair cut.
  delete volume.shape;
  guardCellarWell(upper, stair, volume);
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
  const offset = (axis) =>
    ends[1].positionFeet[axis] - (aperture.bounds.min[axis] + aperture.bounds.max[axis]) / 2;
  const axis = Math.abs(offset('x')) >= Math.abs(offset('z')) - 1e-6 ? 'x' : 'z';
  return {
    id: connection.id,
    mapId: feature.mapId,
    lowerMapId: ends[0].mapId,
    open,
    nativeCastle: true,
    roof: connection.doorProfile === HEARTHFOLD_ROOF_HATCH,
    hingeSide:
      connection.doorProfile === HEARTHFOLD_ROOF_HATCH
        ? `${offset(axis) > 0 ? 'min' : 'max'}${axis.toUpperCase()}`
        : 'maxZ',
    bounds: {
      min: { ...aperture.bounds.min, y: floor - HEARTHFOLD_HATCH_THICKNESS_FEET },
      max: { ...aperture.bounds.max, y: floor },
    },
  };
}

export function castleHatchPanel({ id, bounds, open, hingeSide }) {
  const axis = hingeSide.endsWith('X') ? 'x' : 'z';
  const minSide = hingeSide.startsWith('min');
  const { min, max } = bounds;
  const box = open
    ? {
        min: {
          ...min,
          y: max.y,
          [axis]: minSide ? min[axis] : max[axis] - HEARTHFOLD_HATCH_THICKNESS_FEET,
        },
        max: {
          ...max,
          y: max.y + max[axis] - min[axis],
          [axis]: minSide ? min[axis] + HEARTHFOLD_HATCH_THICKNESS_FEET : max[axis],
        },
      }
    : bounds;
  const cell = createBoxCell(box, { id: `hatch:${id}`, materialColor: 0x57524b });
  if (!cell) throw new Error('The castle hatch has invalid panel geometry');
  return cell;
}
