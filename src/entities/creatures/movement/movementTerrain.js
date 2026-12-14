import {
  createDifficultTerrainContext,
  normalizeDifficultTerrainAreas,
} from '../../../terrain/DifficultTerrain.js';

const EMPTY = Object.freeze([]);

function compiledAreas(gm) {
  if (gm.difficultTerrainAreas !== undefined) return gm.difficultTerrainAreas;
  if (gm.campaignWorld?.getDifficultTerrainAreas)
    return gm.campaignWorld.getDifficultTerrainAreas(gm.campaignMapId);
  return gm.publicPlayerPresentation ? EMPTY : null;
}

function effectSources(gm) {
  return (
    gm.characterServices?.combat?.effects ??
    gm.campaignWorld?.getDifficultTerrainEffects?.() ??
    EMPTY
  );
}

function followingCaster(gm, effect) {
  const caster =
    gm.placedTokens?.find(({ id }) => id === effect.casterTokenId) ??
    gm.campaignWorld?.getCreature?.(effect.casterTokenId);
  const world = caster?.world ?? caster?.pose?.world;
  if (!world) throw new Error('Spell-created difficult terrain lost its following caster');
  return { mapId: caster.mapId, world };
}

export function movementDifficultTerrainAreas(gm) {
  const compiled = compiledAreas(gm);
  if (compiled !== null) return normalizeDifficultTerrainAreas(compiled);
  const effects = effectSources(gm);
  if (!effects.some((effect) => effect.difficultTerrain === true)) return EMPTY;
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  const scale = 5 / gm.spatial.tileWorldSize;
  if (!Number.isFinite(scale) || scale <= 0)
    throw new Error('Spell-created difficult terrain requires a valid map scale');
  const localFeet = (point) => {
    const local = world ? world.toMapPosition(mapId, point) : point;
    return { x: local.x * scale, y: local.y * scale, z: local.z * scale };
  };
  const areas = [];
  for (const effect of effects) {
    if (effect.difficultTerrain !== true) continue;
    const caster = effect.followCaster ? followingCaster(gm, effect) : null;
    const owningMapId = caster ? caster.mapId : effect.mapId;
    if (world) {
      if (!owningMapId)
        throw new Error('Spell-created difficult terrain requires its targeted map');
      if (
        owningMapId !== mapId ||
        (!caster &&
          effect.locationId !== undefined &&
          effect.locationId !== world.getLocationId(mapId))
      )
        continue;
    } else if (owningMapId !== undefined && mapId !== undefined && owningMapId !== mapId) continue;
    const origin = caster
      ? world
        ? world.toCampaignPosition(caster.mapId, caster.world)
        : caster.world
      : effect.area.origin;
    const localOrigin = localFeet(origin);
    const tip = localFeet({
      x: origin.x + effect.area.direction.x,
      y: origin.y + effect.area.direction.y,
      z: origin.z + effect.area.direction.z,
    });
    const direction = {
      x: tip.x - localOrigin.x,
      y: tip.y - localOrigin.y,
      z: tip.z - localOrigin.z,
    };
    const length = Math.hypot(direction.x, direction.y, direction.z);
    const sizeScale = world ? 1 : scale;
    areas.push({
      id: effect.id,
      area: {
        ...effect.area,
        origin: localOrigin,
        direction: { x: direction.x / length, y: direction.y / length, z: direction.z / length },
        size: effect.area.size * sizeScale,
        width: effect.area.width * sizeScale,
        height: effect.area.height * sizeScale,
      },
    });
  }
  return normalizeDifficultTerrainAreas(areas);
}

export function createMovementTerrainResolver(gm, policy = null) {
  const defaults = {
    includeFloorPaint: true,
    ignoreDifficultTerrain: false,
    ignoreNonmagicalDifficultTerrain: false,
    forceDifficult: false,
  };
  if (
    policy !== null &&
    (!policy ||
      typeof policy !== 'object' ||
      Array.isArray(policy) ||
      Object.keys(policy).some((key) => !Object.hasOwn(defaults, key)))
  )
    throw new Error('Movement terrain requires a valid actor policy');
  const selected = Object.freeze({ ...defaults, ...policy });
  if (Object.values(selected).some((value) => typeof value !== 'boolean'))
    throw new Error('Movement terrain policy flags must be boolean');
  const custom =
    !selected.includeFloorPaint ||
    selected.ignoreDifficultTerrain ||
    selected.ignoreNonmagicalDifficultTerrain ||
    selected.forceDifficult;
  const policyKey = custom ? JSON.stringify(selected) : '';
  let previousSource;
  let previousBase;
  let previousPose;
  let previousAreas;
  let following = EMPTY;
  let current;
  return () => {
    const base = gm.terrainEngine.geometry.movementTerrain;
    const compiled = compiledAreas(gm);
    const source = compiled ?? effectSources(gm);
    if (source !== previousSource)
      following =
        compiled === null
          ? source.filter((effect) => effect.difficultTerrain === true && effect.followCaster)
          : EMPTY;
    const pose = following.length
      ? JSON.stringify(following.map((effect) => followingCaster(gm, effect)))
      : null;
    if (source === previousSource && base === previousBase && pose === previousPose) return current;
    const areas = selected.ignoreDifficultTerrain ? EMPTY : movementDifficultTerrainAreas(gm);
    const key = JSON.stringify(areas);
    if (base !== previousBase || key !== previousAreas)
      current =
        areas.length || (custom && base)
          ? createDifficultTerrainContext({
              widthFeet: gm.terrainEngine.geometry.widthFeet,
              depthFeet: gm.terrainEngine.geometry.depthFeet,
              cells:
                selected.includeFloorPaint &&
                !selected.ignoreDifficultTerrain &&
                !selected.ignoreNonmagicalDifficultTerrain
                  ? (base?.cells ?? [])
                  : [],
              areas,
              forceDifficult:
                selected.forceDifficult &&
                !selected.ignoreDifficultTerrain &&
                !selected.ignoreNonmagicalDifficultTerrain,
              policyKey,
            })
          : base;
    previousSource = source;
    previousBase = base;
    previousPose = pose;
    previousAreas = key;
    return current;
  };
}
