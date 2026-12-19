import { MINSTER_SHAFTS } from '../config/assets/HearthfoldMinsterPlan.js';
import { compactSpiralTemplate } from './InteriorStairGeometry.js';
import { HEARTHFOLD_HATCH_THICKNESS_FEET } from './HearthfoldCellarHatch.js';

const feet = (metres) => metres / 0.3;
const near = (a, b) => Math.abs(a - b) < 1e-5;
const slot = (value) => Math.floor(value / 5) * 5;
const shafts = new Map(MINSTER_SHAFTS.map((spec) => [spec.id, spec]));

export function mappedCastleStair(stair, shaft) {
  return {
    version: 3,
    id: stair.id,
    kind: 'trap-door',
    castleStair: shaft.id,
    open: false,
    locked: false,
    ends: stair.ends.map(({ mapId, positionFeet }) => ({
      mapId,
      xFeet: slot(positionFeet.x),
      zFeet: slot(positionFeet.z),
      landingFeet: positionFeet,
    })),
  };
}

export function castleShaftOpeningId(passage) {
  return `${passage.ends[1].mapId}:well:${passage.castleStair}`;
}

function centre({ dx, dz }, landing, lower) {
  const offset = feet(lower ? 1.82 : -1.82);
  return { x: landing.x + offset * dx, z: landing.z + offset * dz };
}

function centres(passage) {
  const shaft = shafts.get(passage.castleStair);
  return passage.ends.map(({ landingFeet }, i) => centre(shaft, landingFeet, i === 0));
}

// Both the saved scene and each single-board player view must agree with
// the local masonry, even when two different landings occupy the same tile.
function fitsLanding(map, shaft, passageId, landing, lower) {
  if (!near(landing.y, lower ? 0 : feet(shaft.deck))) return false;
  const p = centre(shaft, landing, lower);
  const featureId = lower ? `${passageId}:column` : `${map.id}:well:${shaft.id}`;
  const volume = map.terrain.geometry?.volumes.find(({ id }) => id === featureId);
  if (lower)
    return (
      volume?.operation === 'add' &&
      ['x', 'z'].every((axis) =>
        near((volume.bounds.min[axis] + volume.bounds.max[axis]) / 2, p[axis])
      )
    );
  return (
    volume?.operation === 'subtract' &&
    volume.throughTerrain &&
    volume.bounds.min.y < landing.y &&
    volume.bounds.max.y >= landing.y - 1e-5 &&
    ['x', 'z'].every(
      (axis) =>
        near(volume.bounds.min[axis], p[axis] - 3.15) &&
        near(volume.bounds.max[axis], p[axis] + 3.15)
    )
  );
}

export function validPublicCastleLanding(passage, map) {
  const shaft = shafts.get(passage.id.split(':').at(-1));
  if (!shaft || passage.kind !== 'trap-door') return false;
  const up = passage.direction === 'up';
  const lower = `:minster:${shaft.lowerFloor}`;
  const upper =
    shaft.upperFloor === 'street' ? ':minster-exterior' : `:minster:${shaft.upperFloor}`;
  const suffix = up ? lower : upper;
  const root = map.id.slice(0, -suffix.length);
  return (
    map.id.endsWith(suffix) &&
    passage.id === `${root}${lower}:stair:${shaft.id}` &&
    (up || passage.direction === 'down') &&
    fitsLanding(map, shaft, passage.id, passage.landingFeet, up) &&
    (up ? passage.openingId === undefined : passage.openingId === `${map.id}:well:${shaft.id}`) &&
    (!passage.stairRelief || passage.open)
  );
}

export function validCastleStair(passage, maps) {
  const shaft = shafts.get(passage.castleStair);
  if (!shaft || passage.version !== 3 || passage.kind !== 'trap-door') return false;
  const [foot, head] = passage.ends;
  const lower = maps.get(foot.mapId);
  const upper = maps.get(head.mapId);
  const suffix = `:minster:${shaft.lowerFloor}`;
  const root = lower.id.slice(0, -suffix.length);
  const outdoor = shaft.upperFloor === 'street';
  if (
    !lower.castleRoom ||
    !lower.id.endsWith(suffix) ||
    (!outdoor && !upper.castleRoom) ||
    upper.id !== root + (outdoor ? ':minster-exterior' : `:minster:${shaft.upperFloor}`) ||
    passage.id !== `${lower.id}:stair:${shaft.id}` ||
    lower.quarterTurns !== upper.quarterTurns ||
    passage.ends.some(
      ({ landingFeet: p, xFeet, zFeet }) =>
        !p ||
        Object.keys(p).length !== 3 ||
        ![p.x, p.y, p.z].every(Number.isFinite) ||
        slot(p.x) !== xFeet ||
        slot(p.z) !== zFeet
    ) ||
    !near(upper.originFeet.y + head.landingFeet.y - lower.originFeet.y, feet(shaft.rise))
  )
    return false;
  return (
    fitsLanding(lower, shaft, passage.id, foot.landingFeet, true) &&
    fitsLanding(upper, shaft, passage.id, head.landingFeet, false)
  );
}

export function mappedCastleHatch(passage, geometry) {
  const { dx, dz, deck } = shafts.get(passage.castleStair);
  const [foot, head] = passage.ends;
  const [a, b] = centres(passage);
  const opening = geometry.getVolume(castleShaftOpeningId(passage));
  const top = head.landingFeet.y;
  if (
    opening?.operation !== 'subtract' ||
    !opening.throughTerrain ||
    opening.bounds.max.y < top - 1e-5
  )
    throw new Error('The fitted hatch has lost its upper opening');
  return {
    id: passage.id,
    nativeCastle: true,
    mapped: true,
    open: passage.open,
    mapId: head.mapId,
    lowerMapId: foot.mapId,
    lower: { xFeet: a.x, zFeet: a.z },
    upper: { xFeet: b.x, zFeet: b.z },
    roof: deck > 0,
    hingeSide: dx ? (dx > 0 ? 'minX' : 'maxX') : dz > 0 ? 'minZ' : 'maxZ',
    bounds: {
      min: { ...opening.bounds.min, y: top - HEARTHFOLD_HATCH_THICKNESS_FEET },
      max: { ...opening.bounds.max, y: top },
    },
  };
}

// Rebuild the same tread centres as the native castle flight, in the lower
// board's feet. Only the final landing is expressed in the other board's frame.
export function castleStairLayout(passage, lowerMap, upperMap) {
  const { dx, dz, deck } = shafts.get(passage.castleStair);
  const [lower, upper] = passage.ends;
  const [a, b] = centres(passage);
  const rise = upperMap.originFeet.y + upper.landingFeet.y - lowerMap.originFeet.y;
  const template = compactSpiralTemplate(
    rise,
    0,
    rise - HEARTHFOLD_HATCH_THICKNESS_FEET - 0.04,
    deck > 0
  );
  const path = template.path.slice(1).map(({ x, y, z }) => ({
    x: a.x + dx * x - dz * z,
    z: a.z + dz * x + dx * z,
    y: Math.min(y, rise - feet(0.12)),
  }));
  return {
    stairProfile: 'hearthfold-compact-spiral',
    connectionId: passage.castleStair,
    castleFlight: passage.id,
    lowerMapId: lower.mapId,
    upperMapId: upper.mapId,
    lower,
    upper,
    steps: template.steps,
    openingId: castleShaftOpeningId(passage),
    upperOpening: { min: { x: b.x - 3.15, z: b.z - 3.15 }, max: { x: b.x + 3.15, z: b.z + 3.15 } },
    lowerPath: [
      lower.landingFeet,
      ...path,
      { x: a.x + dx * feet(1.82), z: a.z + dz * feet(1.82), y: rise },
    ],
    upperPath: [upper.landingFeet],
  };
}
