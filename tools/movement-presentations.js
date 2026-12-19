const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { PublishedMaps } = require('./published-maps.js');

const copy = (value) => JSON.parse(JSON.stringify(value));
const invalid = (message) =>
  Object.assign(new Error(message), { status: 422, code: 'invalid-scene-presentation' });

async function validateMovementPresentations({ root, previous, scene, presentations }) {
  if (
    !Array.isArray(presentations) ||
    presentations.length > 256 ||
    new Set(presentations.map((entry) => `${entry?.kind}:${entry?.commandId}`)).size !==
      presentations.length ||
    !scene ||
    !Array.isArray(scene.creatures) ||
    (scene.version === 3 && !Array.isArray(scene.maps))
  )
    throw invalid('Shared movement requires a valid scene and bounded unique presentations');
  const [
    { validatePlayerMotion, validatePlayerVisual, validatePlayerDicePresentation },
    { samePlacement, sceneActorPlacement, combatTargetMatchesScene },
  ] = await Promise.all([
    import(pathToFileURL(path.join(root, 'src', 'campaigns', 'PlayerPublicProtocol.js')).href),
    import(
      pathToFileURL(path.join(root, 'src', 'scene', 'token-adapter', 'SavedPlacements.js')).href
    ),
  ]);
  const published = new PublishedMaps(root);
  const currentMaps = new Map(published.maps(scene).map((map) => [map.id, map]));
  const previousMaps = new Map(published.maps(previous).map((map) => [map.id, map]));
  const maps = new Map(previousMaps);
  for (const [id, map] of currentMaps) {
    const old = maps.get(id);
    if (!map.grid || !Number.isSafeInteger(map.grid.cols) || !Number.isSafeInteger(map.grid.rows))
      throw invalid('Shared movement requires valid map dimensions');
    maps.set(id, {
      ...map,
      grid: {
        ...map.grid,
        cols: Math.max(map.grid.cols, old?.grid.cols ?? 0),
        rows: Math.max(map.grid.rows, old?.grid.rows ?? 0),
      },
    });
  }
  for (const entry of presentations) {
    if (entry?.kind === 'dice') {
      validatePlayerDicePresentation(entry, currentMaps);
      if (entry.tokenId !== null && !scene.creatures.some(({ id }) => id === entry.tokenId))
        throw invalid('The dice presentation has no committed actor');
      continue;
    }
    if (entry?.kind === 'emote') {
      try {
        validatePlayerVisual(entry, currentMaps);
      } catch (error) {
        if (!['invalid-player-state', 'invalid-saved-placement'].includes(error.code)) throw error;
        throw Object.assign(invalid(error.message), { cause: error });
      }
      const actor = scene.creatures.find(({ id }) => id === entry.tokenId);
      if (
        !actor ||
        !previous?.creatures.some(({ id }) => id === entry.tokenId) ||
        !samePlacement(entry.placement, sceneActorPlacement(scene, actor)) ||
        !combatTargetMatchesScene(scene, entry)
      )
        throw invalid('The visual action must match a real committed actor');
      continue;
    }
    if (
      !entry ||
      Object.keys(entry).some((key) => !['commandId', 'tokenId', 'kind', 'motion'].includes(key)) ||
      typeof entry.commandId !== 'string' ||
      !/^[a-zA-Z0-9_-]{8,100}$/.test(entry.commandId) ||
      entry.kind !== 'move'
    )
      throw invalid('The shared movement presentation is invalid');
    try {
      validatePlayerMotion(entry.motion, maps);
    } catch (error) {
      if (!['invalid-player-state', 'invalid-saved-placement'].includes(error.code)) throw error;
      throw Object.assign(invalid(error.message), { cause: error });
    }
    if (
      ![entry.motion.from, ...entry.motion.route].every((point) =>
        [currentMaps.get(point.mapId), previousMaps.get(point.mapId)].some(
          (map) => map && point.gridX < map.grid.cols && point.gridY < map.grid.rows
        )
      )
    )
      throw invalid('A shared waypoint is outside the before/after map bounds');
    const actor = scene.creatures.find(({ id }) => id === entry.tokenId);
    const origin = previous?.creatures.find(({ id }) => id === entry.tokenId);
    if (
      !actor ||
      !origin ||
      !samePlacement(entry.motion.from, sceneActorPlacement(previous, origin)) ||
      !samePlacement(entry.motion.route.at(-1), sceneActorPlacement(scene, actor))
    )
      throw invalid('Shared movement must connect the previous and committed poses');
  }
}

async function visibleMovementPresentations({
  root,
  scene,
  library,
  view,
  updates,
  state,
  sinceSceneRevision,
  previousView = null,
  world: snapshotWorld = null,
}) {
  if (!scene || !view.observerTokenId || !updates.length) return [];
  const [
    { default: CampaignWorld },
    { physicalSightObstacles },
    { minsterPlayerSight },
    { samePlacement, coalesceMovementPresentations, combatTargetMatchesScene },
    { scopeVisualMissiles },
  ] = await Promise.all([
    import(pathToFileURL(path.join(root, 'src', 'campaigns', 'CampaignWorld.js')).href),
    import(pathToFileURL(path.join(root, 'src', 'campaigns', 'CreatureVisibility.js')).href),
    import(pathToFileURL(path.join(root, 'src', 'campaigns', 'HearthfoldMinsterSight.js')).href),
    import(
      pathToFileURL(path.join(root, 'src', 'scene', 'token-adapter', 'SavedPlacements.js')).href
    ),
    import(
      pathToFileURL(path.join(root, 'src', 'entities', 'characters', 'combat', 'ActionVisuals.js'))
        .href
    ),
  ]);
  const world =
    snapshotWorld ?? CampaignWorld.fromScene(scene, { ruleset: scene.ruleset, library });
  const observer = scene.creatures.find(({ id }) => id === view.observerTokenId);
  const observerMapId = scene.version === 3 ? observer.mapId : 'map-main';
  const origin = world.toCampaignPosition(observerMapId, observer.pose.world);
  const geometry = {
    mapId: observerMapId,
    obstacles: physicalSightObstacles(world, observerMapId),
  };
  const maps = new Set(view.maps.map(({ id }) => id));
  const actors = new Map(view.publicScene.actors.map((actor) => [actor.id, actor]));
  const area = minsterPlayerSight(world, observer);
  const seesPoint = (actor, point) =>
    maps.has(point.mapId) &&
    point.gridX < world.getMapSnapshot(point.mapId).grid.cols &&
    point.gridY < world.getMapSnapshot(point.mapId).grid.rows &&
    (!area || actor.id === observer.id || area.seesWorld(point.pose.world)) &&
    (actor.owned ||
      world.hasLineOfSight(
        origin,
        world.toCampaignPosition(point.mapId, point.pose.world),
        geometry
      ));
  const visible = new Map();
  for (const entry of updates) {
    if (
      entry.kind !== 'dice' ||
      entry.sceneRevision > state.sceneRevision ||
      entry.charactersRevision > state.revision ||
      (sinceSceneRevision !== undefined && entry.sceneRevision <= sinceSceneRevision) ||
      (entry.tokenId !== null && !actors.has(entry.tokenId)) ||
      !entry.rolls.every((roll) => maps.has(roll.mapId))
    )
      continue;
    visible.set(`dice:${entry.commandId}`, copy(entry));
  }
  const current = updates.filter(
    (update) =>
      update.motion &&
      update.sceneRevision <= state.sceneRevision &&
      update.charactersRevision <= state.revision &&
      (sinceSceneRevision === undefined || update.sceneRevision > sinceSceneRevision)
  );
  for (const update of coalesceMovementPresentations(current)) {
    const actor = actors.get(update.tokenId);
    if (
      !actor ||
      !samePlacement(update.motion.route.at(-1), actor) ||
      ![update.motion.from, ...update.motion.route].every((point) => seesPoint(actor, point))
    )
      continue;
    const presented = copy(update);
    if (!actor.owned) {
      delete presented.costFeet;
      delete presented.budget;
    }
    visible.set(presented.commandId, presented);
  }
  const previouslyVisible = new Set(
    previousView?.publicScene.actors.map((actor) => actor.id) || []
  );
  for (const entry of updates) {
    const actor = actors.get(entry.tokenId);
    if (
      entry.kind !== 'emote' ||
      entry.sceneRevision > state.sceneRevision ||
      entry.charactersRevision > state.revision ||
      (sinceSceneRevision !== undefined && entry.sceneRevision <= sinceSceneRevision) ||
      !previouslyVisible.has(entry.tokenId) ||
      (entry.resolution && !actors.has(entry.resolution.targetId)) ||
      !combatTargetMatchesScene(scene, entry) ||
      !samePlacement(entry.placement, actor) ||
      ![...(entry.from ? [entry.from] : []), entry.placement].every((point) =>
        seesPoint(actor, point)
      )
    )
      continue;
    const presented = copy(scopeVisualMissiles(entry, actors));
    if (presented.spellImpact) {
      const { spellImpact } = presented;
      if (
        !maps.has(spellImpact.mapId) ||
        !world.hasLineOfSight(
          origin,
          world.toCampaignPosition(spellImpact.mapId, {
            ...spellImpact.origin,
            y: spellImpact.origin.y + 0.05,
          }),
          geometry
        )
      )
        delete presented.spellImpact;
      else spellImpact.cues = spellImpact.cues.filter(({ targetId }) => actors.has(targetId));
      if (!presented.spellImpact) continue;
    }
    visible.set(entry.commandId, presented);
  }
  return [...visible.values()];
}

module.exports = { validateMovementPresentations, visibleMovementPresentations };
