import CampaignWorld from './CampaignWorld.js';
import { captureCampaignScene, isCampaignActionInProgress } from './SceneWorld.js';
import { applyBuildingScene } from './CampaignBuildingEditor.js';
import { encodeScene } from './CampaignScene.js';
import { getCharacterDefinition, normalizeCreatureType } from '../config/CharacterCatalog.js';
import {
  getAutomaticCreatureName,
  syncLinkedCreatureNames,
} from '../entities/creatures/CreatureNames.js';
import { linkTokenCharacter } from '../entities/creatures/TokenMovement.js';
import { placementPose } from './CharacterPlacementGeometry.js';

export { placementFloor, placementPose } from './CharacterPlacementGeometry.js';

function notify(gm) {
  gm.characterServices.combat.syncMovementStatus();
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent('taverntable:campaignViewStateChanged', {
        detail: { gameManager: gm },
      })
    );
}

export async function placeSavedCharacter(
  gm,
  characterId,
  gridX,
  gridY,
  { surface = null, appearance, copy = false } = {}
) {
  const services = gm.characterServices;
  const library = services?.library;
  if (services?.sessionRole === 'player' || library?.store?.identity?.role === 'player')
    throw new Error('Player character placement requires an authorized DM command');
  const original = library.get(characterId);
  if (typeof copy !== 'boolean') throw new Error('Choose Copy or Move for character placement');
  const existing = gm.placedTokens.find((token) => token.characterSheetId === characterId);
  if (copy && (original.characterKind !== 'npc' || !existing))
    throw new Error('Only already placed NPCs can be duplicated');
  if (
    !library?.saveScene ||
    gm.sceneAutosave?.ready === false ||
    gm.campaignViewBusy ||
    gm.campaignMapFailure ||
    gm.terrainEngine.hasPendingStroke ||
    isCampaignActionInProgress(gm)
  )
    throw new Error(
      'Finish the current action, movement or terrain preview before retrieving a character'
    );
  gm.campaignViewBusy = true;
  let committed = false;
  let placedCharacterId = characterId;
  try {
    notify(gm);
    await gm.sceneAutosave?.flush({ waitForScene: false });
    await library.flush();
    const character = library.get(characterId);
    const definition = getCharacterDefinition(
      existing?.type || appearance || character.tokenAppearance
    );
    if (!definition) throw new Error('Choose an available token appearance for placement');
    const type = definition.id;
    if (definition.model.protectedKeyId) {
      if (!gm.token3DAdapter?.prepareTokenAppearance)
        throw new Error('Protected character model loading is unavailable');
      await gm.token3DAdapter.prepareTokenAppearance(type);
    }
    const scene = await captureCampaignScene(gm, library, {
      completedActionsOnly: true,
      rollLog: gm.sceneAutosave?.getRollLog() || [],
    });
    const context = { ruleset: library.ruleset, library };
    const world = CampaignWorld.fromScene(scene, context);
    const mapId = scene.version === 3 ? gm.campaignMapId || scene.view.mapId : 'map-main';
    const placed = scene.creatures.find((token) => token.characterId === characterId);
    if (existing && !placed)
      throw new Error('Refresh the existing character before moving its token');
    const pose = placementPose(gm, scene, world, mapId, gridX, gridY, surface, {
      ignoredCreatureId: copy ? null : (placed?.id ?? null),
    });
    const typeCounts = new Map(scene.tokenCounters.types);
    const instanceNumber = (typeCounts.get(type) || 0) + 1;
    const nextId = scene.tokenCounters.nextId + 1;
    let checkpoint;
    const capture = (engine, id) => {
      const record = engine.get(id);
      for (const token of scene.creatures)
        if (token.characterId) token.name = engine.get(token.characterId).name;
      checkpoint =
        placed && !copy
          ? {
              ...placed,
              ...(scene.version === 3 ? { mapId } : {}),
              gridX,
              gridY,
              pose,
            }
          : {
              id: `token-${nextId}`,
              type,
              instanceNumber,
              name: record.name,
              nameMode: 'character',
              characterId: id,
              ...(scene.version === 3 ? { mapId } : {}),
              gridX,
              gridY,
              facingAngle: copy ? placed.facingAngle : 0,
              movement: copy ? { ...placed.movement } : { mode: 'walk', type: 'default' },
              allegiance:
                record.characterKind === 'npc' ? (record.disposition ?? 'neutral') : 'neutral',
              creatureType: copy ? (placed.creatureType ?? 'humanoid') : 'humanoid',
              creatureSize: copy ? (placed.creatureSize ?? 'medium') : 'medium',
              pose,
            };
      if (placed && !copy) scene.creatures[scene.creatures.indexOf(placed)] = checkpoint;
      else {
        for (const token of scene.creatures)
          if (
            !token.characterId &&
            token.nameMode === 'automatic' &&
            normalizeCreatureType(token.type) === type
          )
            token.name = getAutomaticCreatureName(type, token.instanceNumber, instanceNumber);
        scene.creatures.push(checkpoint);
        typeCounts.set(type, instanceNumber);
        scene.tokenCounters = { nextId, types: [...typeCounts] };
      }
      if (scene.version === 3) scene.view.focusTokenId = checkpoint.id;
      else scene.selection = checkpoint.id;
      return { scene, value: encodeScene(scene, { ruleset: library.ruleset, library: engine }) };
    };
    if (copy) {
      if (!library.copyNpcWithScene) throw new Error('Atomic NPC copying is unavailable');
      await library.copyNpcWithScene(characterId, (engine, id) => {
        placedCharacterId = id;
        engine.edit(id, { tokenAppearance: type });
        return capture(engine, id);
      });
    } else {
      await library.saveScene(() => capture(library, characterId));
    }
    committed = true;
    if (gm.campaignWorld) gm.campaignWorld.acceptCheckpoint(scene);
    else if (scene.version === 3)
      applyBuildingScene(gm, scene, CampaignWorld.fromScene(scene, context));
    if (!existing || copy) {
      const creature = gm.tokenManager.createCreatureByType(type);
      if (!creature) throw new Error('The saved token appearance could not be initialized');
      gm.tokenManager.addTokenToCollection(creature, gridX, gridY, type, null, checkpoint);
    }
    const token =
      (!copy && existing) || gm.placedTokens.find((entry) => entry.id === checkpoint.id);
    if (!token) throw new Error('The saved token could not be registered in the current scene');
    token.characterSheetId = placedCharacterId;
    token.gridX = gridX;
    token.gridY = gridY;
    if (scene.version === 3) token.mapId = mapId;
    linkTokenCharacter(token, library, placedCharacterId);
    if (copy) syncLinkedCreatureNames(gm, characterId);
    await gm.token3DAdapter.restoreStablePlacement(token, checkpoint);
    if (gm.is3DModeActive?.() && !token.__threeMesh)
      throw new Error('The saved character appearance could not finish loading');
    gm.campaignView?.focus(token.id);
    await gm.token3DAdapter.setSelectedToken(token);
    gm.token3DAdapter.refreshTokenAppearance?.(token);
    gm.token3DAdapter.syncProneState?.(token);
    return { token, created: !placed || copy };
  } catch (error) {
    if (committed || error.committed) {
      gm.campaignMapFailure = new Error(
        'The character placement was saved, but its local appearance could not finish. Reload to restore the saved character.',
        { cause: error }
      );
      throw gm.campaignMapFailure;
    }
    throw error;
  } finally {
    gm.campaignViewBusy = false;
    notify(gm);
  }
}
