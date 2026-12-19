import {
  getTokenBodyDimensions,
  getTokenCharacterRecord,
  getTokenConditions,
  getTokenMovementSettings,
  getTokenTravelMode,
} from '../TokenMovement.js';
import { movementOccupants, navigationGeometry } from './surfaceGeometry.js';
import { createMediumMovementContext } from './physicalMediumMovement.js';

export function proneConditionClearance(gm, token, character) {
  const conditions = character.conditions ?? [];
  if (conditions.includes('prone')) return { allowed: true, reason: '' };
  const prone = { ...character, conditions: [...conditions, 'prone'] };
  // Some sprites' measured prone bodies are taller than their squeezing posture.
  if (
    getTokenBodyDimensions(token, prone).height <= getTokenBodyDimensions(token, character).height
  )
    return { allowed: true, reason: '' };
  return postureChangeAvailability(gm, token, { character: prone });
}

export function postureChangeAvailability(
  gm,
  token,
  {
    standing = false,
    squeezing = getTokenMovementSettings(token).squeezing === true,
    character = getTokenCharacterRecord(token),
  } = {}
) {
  if (typeof standing !== 'boolean' || typeof squeezing !== 'boolean')
    throw new Error('A posture change requires explicit standing and squeezing choices');
  if (squeezing && (token.creatureSize ?? 'medium') === 'tiny')
    return { allowed: false, reason: 'Tiny creatures have no smaller supported squeezing space' };
  const conditions = getTokenConditions(token, character);
  const candidateCharacter = character
    ? {
        ...character,
        conditions: standing ? conditions.filter((condition) => condition !== 'prone') : conditions,
      }
    : null;
  const candidate = {
    ...token,
    conditions: standing ? conditions.filter((condition) => condition !== 'prone') : conditions,
    movementSettings: { ...getTokenMovementSettings(token, character), squeezing },
  };
  const body = getTokenBodyDimensions(candidate, candidateCharacter);
  if (getTokenTravelMode(token) === 'burrow' && gm.terrainEngine?.geometry) {
    const context = createMediumMovementContext(gm, candidate, 'burrow');
    const point = {
      x: token.world.x * context.scale,
      y: token.world.y * context.scale,
      z: token.world.z * context.scale,
    };
    return context.clear(point)
      ? { allowed: true, reason: '' }
      : { allowed: false, reason: 'The burrowing posture no longer fits marked soft earth' };
  }
  if (!gm.terrainEngine?.geometry) return { allowed: true, reason: '' };
  const scale = 5 / gm.spatial.tileWorldSize;
  const point = {
    x: token.world.x * scale,
    y: token.world.y * scale + body.bottomOffsetFeet,
    z: token.world.z * scale,
  };
  const positionOf = (other) => {
    if (gm.token3DAdapter?.getTokenViewPosition)
      return gm.token3DAdapter.getTokenViewPosition(other);
    return gm.campaignWorld && other.mapId !== gm.campaignMapId
      ? gm.campaignWorld.toMapPosition(
          gm.campaignMapId,
          gm.campaignWorld.toCampaignPosition(other.mapId, other.world)
        )
      : other.world;
  };
  const geometry = navigationGeometry(gm, null, {
    bodyHeightFeet: body.height,
    bodyRadiusFeet: body.width / 2,
    occupied: movementOccupants(gm, token, positionOf),
  });
  const epsilon = 1e-6;
  if (
    !geometry.isSpaceClear({
      min: {
        x: point.x - body.width / 2 + epsilon,
        y: point.y + epsilon,
        z: point.z - body.width / 2 + epsilon,
      },
      max: {
        x: point.x + body.width / 2 - epsilon,
        y: point.y + body.height - epsilon,
        z: point.z + body.width / 2 - epsilon,
      },
    }) ||
    !geometry.isOccupiedSpaceClear(point, body.height)
  )
    return { allowed: false, reason: 'Not enough room for the requested posture' };
  if (getTokenTravelMode(token) === 'ground' && !token.surfaceHold && !token.openingHold) {
    const support = geometry.findSupport(point.x, point.z, {
      belowFeet: point.y + 1e-5,
      clearanceFeet: body.height,
    });
    if (!support || Math.abs(support.heightFeet - point.y) > 1e-5)
      return { allowed: false, reason: 'This posture needs clear supported ground' };
  }
  return { allowed: true, reason: '' };
}
