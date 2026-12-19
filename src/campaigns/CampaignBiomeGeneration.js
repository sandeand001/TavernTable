import { GRID_CONFIG } from '../config/GameConstants.js';
import { getSettlementProfile } from '../config/biome/SettlementProfiles.js';
import { CAVERN_BIOME_KEYS } from '../config/biome/BiomeConstants.js';
import {
  PROTECTED_SCENERY_PACKS,
  supportsBiomeSceneryPack,
} from '../config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_INTERIOR_WALLS } from '../config/assets/HearthfoldAssets.js';
import { validateConstructionEdit } from './CampaignConstruction.js';
import {
  captureCampaignScene,
  captureReadyCampaignScene,
  reconcileCampaignScene,
  restoreCampaignScene,
} from './SceneWorld.js';
import {
  assertBiomeGenerationReady,
  planCampaignBiomeReplacement,
  removeMapCreatures,
  removePlannedInterior,
} from './CampaignBiomePlan.js';
import { encodeScene, validateScene } from './CampaignScene.js';
import { sameJsonValue } from '../utils/JsonValue.js';
import { manualCavernExits } from './CavernAssembly.js';
import { verifyRejectedSceneSave } from './CampaignSaveOutcome.js';
import CampaignWorld from './CampaignWorld.js';
import { validateInteriorLayout } from './InteriorLayoutPlan.js';
import { prepareDungeonInteriorScene } from './InteriorDungeonAssembly.js';
import { prepareDungeonInteriorEdit } from './InteriorDungeonEditing.js';
import { planInteriorAreaScenery, shapedInteriorRoutes } from './InteriorAreaTerrain.js';
import { prepareBiomePlacements } from '../scene/terrain/PrepareBiomePlacements.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';
import { logicalPassageEndpoint, logicalStairLowerEntry } from './CampaignLogicalPassageTravel.js';
import { portalPassageEntries } from './CampaignLogicalPassages.js';
import { addBlankLocationMap, ensureCampaignLocations } from './CampaignLocations.js';
import {
  prepareHearthfoldBuildingShowcase,
  prepareHearthfoldAllBuildingsOverview,
  prepareHearthfoldFarmBuildingsShowcase,
  prepareHearthfoldSmithyShowcase,
  prepareHearthfoldTradeShowcase,
  prepareHearthfoldWorkshopShowcase,
  prepareHearthfoldVenueShowcase,
  prepareHearthfoldLandmarkShowcase,
  prepareHearthfoldPlayableChapel,
  prepareHearthfoldCompactInteriorShowcase,
  prepareHearthfoldPlayableInn,
  prepareHearthfoldPlayableShop,
  prepareHearthfoldPlayableTavern,
  prepareHearthfoldTownhouseShowcase,
  prepareHearthfoldCottagePilot,
} from './HearthfoldCottagePilot.js';
import { prepareHearthfoldVillageSupportReview } from './HearthfoldVillageSupportReview.js';
import { prepareHearthfoldVillageHomesReview } from './HearthfoldVillageHomesReview.js';
import { prepareHearthfoldCityResidencesReview } from './HearthfoldCityResidencesReview.js';
import {
  prepareAlderCourtReview,
  prepareAlderNativeCastleReview,
} from './HearthfoldCastleAssembly.js';
import {
  prepareHearthfoldCityCommerceReview,
  prepareHearthfoldCityCraftsReview,
  prepareHearthfoldCityHospitalityReview,
  prepareHearthfoldCityCivicReview,
  prepareHearthfoldCityServicesReview,
  prepareHearthfoldCityDefencesReview,
} from './HearthfoldCityCommerceReview.js';

function generationSignature(gm) {
  return JSON.stringify({
    geometry: gm.terrainEngine.geometry.save(),
    heights: gm.terrainEngine.save().heights,
    floors:
      gm.campaignWorld
        ?.listLocationMaps(gm.campaignMapId)
        .map((entry) => gm.campaignWorld.getMap(entry.id))
        .filter((map) => map.building)
        .map((map) => ({ id: map.id, name: map.name, terrain: map.terrain })) ?? [],
    plants: gm.placeableMeshPool?.getStats().instances ?? 0,
  });
}

async function rememberDefaultCanvas(gm) {
  await gm.placeableMeshPool?.whenSettled?.();
  gm._settlementDefaultCanvas = {
    cols: gm.terrainEngine.cols,
    rows: gm.terrainEngine.rows,
    mapId: gm.campaignMapId ?? null,
    signature: generationSignature(gm),
  };
}

function notifyGenerationState(gm) {
  gm.characterServices?.combat?.syncMovementStatus();
  gm.campaignRequests?.flush();
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent('taverntable:campaignViewStateChanged', {
        detail: { gameManager: gm },
      })
    );
}

function committedGenerationFailure(cause, subject = 'generated map') {
  return Object.assign(
    new Error(
      `The ${subject} was saved, but its local view could not finish updating. Reload the campaign.`,
      { cause }
    ),
    { committed: true }
  );
}

export async function replaceCampaignBiome(gm, options = {}, size = {}, destination = {}) {
  return commitCampaignBiome(gm, options, size, destination);
}

export async function addCampaignBiome(
  gm,
  options = {},
  size = {},
  { locationName, expectedScene } = {}
) {
  if (typeof locationName !== 'string' || !locationName.trim() || locationName.trim().length > 100)
    throw new Error('Choose a location name of at most 100 characters');
  return commitCampaignBiome(gm, options, size, {
    locationName: locationName.trim(),
    expectedScene,
  });
}

async function generateHearthfoldPilot(gm, prepare, subject) {
  const library = gm?.characterServices?.library;
  const combat = gm?.characterServices?.combat;
  if (!library?.saveScene || !combat) throw new Error('Open a saved campaign before generating');
  await gm.sceneAutosave?.flush({ waitForScene: false });
  await library.flush?.();
  const engine = gm.terrainEngine;
  assertBiomeGenerationReady(gm, engine);
  const captureOptions = { completedActionsOnly: true };
  const before = await captureCampaignScene(gm, library, captureOptions);
  const scene = await prepare(before, { ruleset: library.ruleset, library }, gm);
  const current = await captureCampaignScene(gm, library, captureOptions);
  assertBiomeGenerationReady(gm, engine);
  if (gm.terrainEngine !== engine || !sameJsonValue(before, current))
    throw new Error(`The active map changed while the ${subject} was being prepared`);
  return commitPreparedCampaignBiome(
    gm,
    library,
    engine,
    { before, scene },
    {
      subject,
      change: subject,
      restore: `${subject} restored`,
    }
  );
}

export async function generateHearthfoldCottagePilot(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldCottagePilot, 'cottage pilot');
}

export async function generateHearthfoldVillageSupportReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldVillageSupportReview,
    'source-backed village architecture review'
  );
}

export async function generateHearthfoldVillageHomesReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldVillageHomesReview,
    'village homes and mills review'
  );
}

export async function generateHearthfoldCityResidencesReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldCityResidencesReview,
    'city residences review'
  );
}

export async function generateHearthfoldCityCommerceReview(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldCityCommerceReview, 'city commerce review');
}

export async function generateHearthfoldCityCraftsReview(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldCityCraftsReview, 'city crafts review');
}

export async function generateHearthfoldCityHospitalityReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldCityHospitalityReview,
    'city storage and hospitality review'
  );
}

export async function generateHearthfoldCityCivicReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldCityCivicReview,
    'city civic buildings review'
  );
}

export async function generateHearthfoldCityServicesReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldCityServicesReview,
    'city library, school, infirmary and barracks review'
  );
}

export async function generateHearthfoldCityDefencesReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldCityDefencesReview,
    'city guardhouse, public stable, gatehouse and modular walls review'
  );
}

export async function generateAlderCourtReview(gm) {
  return generateHearthfoldPilot(gm, prepareAlderCourtReview, 'Alder Court linked-room review');
}

export async function generateAlderNativeCastleReview(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareAlderNativeCastleReview,
    'Alder Court native castle review'
  );
}

export async function generateBaileyNativeCastleReview(gm) {
  const { prepareBaileyNativeCastleReview } = await import('./HearthfoldBailey.js');
  return generateHearthfoldPilot(
    gm,
    prepareBaileyNativeCastleReview,
    'Three-Gate Bailey native castle review'
  );
}

export async function generateSpireNativeCastleReview(gm) {
  const { prepareSpireNativeCastleReview } = await import('./HearthfoldSpire.js');
  return generateHearthfoldPilot(
    gm,
    prepareSpireNativeCastleReview,
    'Honour Spire native castle review'
  );
}

export async function generateMinsterNativeCastleReview(gm) {
  const { prepareMinsterNativeCastleReview } = await import('./HearthfoldMinster.js');
  return generateHearthfoldPilot(
    gm,
    prepareMinsterNativeCastleReview,
    'Minster Ward native castle review'
  );
}

export async function generateHearthfoldBuildingShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldBuildingShowcase, 'building showcase');
}

export async function generateHearthfoldAllBuildingsOverview(gm, options = {}) {
  return generateHearthfoldPilot(
    gm,
    (scene, context, manager) =>
      prepareHearthfoldAllBuildingsOverview(scene, context, manager, options),
    'all-buildings overview'
  );
}

export async function generateHearthfoldFarmBuildingsShowcase(gm, options = {}) {
  return generateHearthfoldPilot(
    gm,
    (scene, context, manager) =>
      prepareHearthfoldFarmBuildingsShowcase(scene, context, manager, options),
    'farm-buildings showcase'
  );
}

export async function generateHearthfoldTownhouseShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldTownhouseShowcase, 'townhouse showcase');
}

export async function generateHearthfoldSmithyShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldSmithyShowcase, 'blacksmith showcase');
}

export async function generateHearthfoldTradeShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldTradeShowcase, 'trade showcase');
}

export async function generateHearthfoldWorkshopShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldWorkshopShowcase, 'workshop showcase');
}

export async function generateHearthfoldVenueShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldVenueShowcase, 'venue showcase');
}

export async function generateHearthfoldLandmarkShowcase(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldLandmarkShowcase, 'landmark showcase');
}

export async function generateHearthfoldPlayableChapel(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldPlayableChapel, 'playable chapel pilot');
}

export async function generateHearthfoldPlayableShop(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldPlayableShop, 'playable shop pilot');
}

export async function generateHearthfoldCompactInteriorShowcase(gm) {
  return generateHearthfoldPilot(
    gm,
    prepareHearthfoldCompactInteriorShowcase,
    'compact interior showcase'
  );
}

export async function generateHearthfoldPlayableInn(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldPlayableInn, 'playable inn pilot');
}

export async function generateHearthfoldPlayableTavern(gm) {
  return generateHearthfoldPilot(gm, prepareHearthfoldPlayableTavern, 'playable tavern pilot');
}

async function commitCampaignBiome(gm, options, size, destination = {}) {
  const library = gm?.characterServices?.library;
  const combat = gm?.characterServices?.combat;
  if (!library?.saveScene || !combat) throw new Error('Open a saved campaign before generating');
  await gm.sceneAutosave?.flush({ waitForScene: false });
  await library.flush?.();
  const engine = gm.terrainEngine;
  const prepared = await planCampaignBiomeReplacement(gm, options, size, destination);
  const captureOptions = { completedActionsOnly: true };
  const current = await captureCampaignScene(gm, library, captureOptions);
  assertBiomeGenerationReady(gm, engine);
  if (gm.terrainEngine !== engine || !sameJsonValue(prepared.before, current))
    throw new Error('The active map changed while generation was being prepared');
  return commitPreparedCampaignBiome(gm, library, engine, prepared);
}

async function commitPreparedCampaignBiome(
  gm,
  library,
  engine,
  prepared,
  { subject = 'generated map', change = 'biome generation', restore = 'generation restored' } = {}
) {
  const combat = gm.characterServices.combat;
  const context = { ruleset: library.ruleset, library };
  const value = encodeScene(prepared.scene, context);
  const previousRevision = library.sceneRevision;
  const previousCharactersRevision = library.revision;
  const previousSavedScene = library.savedScene;
  const history = engine.captureHistory();
  const selectedId = gm.token3DAdapter.getSelectedToken()?.id ?? null;
  const changingView =
    prepared.before.version !== 3 ||
    prepared.before.view.mapId !== prepared.scene.view.mapId ||
    prepared.before.maps.some((map) => !prepared.scene.maps.some((next) => next.id === map.id));
  let committed = false;
  let saveAttempted = false;
  let failure = null;
  gm.campaignViewBusy = true;
  gm.campaignMapTransition = true;
  try {
    notifyGenerationState(gm);
    await reconcileCampaignScene(gm, prepared.scene, library, combat, {
      useSceneView: changingView,
    });
    gm.threeSceneManager.restoreView(prepared.scene.view.camera);
    gm.campaignView?.setCamera(prepared.scene.view.camera);
    saveAttempted = true;
    await library.saveScene(() => ({ scene: prepared.scene, value }));
    committed = true;
    delete gm._settlementDefaultCanvas;
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
    if (committed) {
      gm.campaignMapFailure = committedGenerationFailure(error, subject);
      failure = gm.campaignMapFailure;
    } else {
      const uncertainSave = saveAttempted
        ? await verifyRejectedSceneSave(library, error, {
            sceneRevision: previousRevision,
            charactersRevision: previousCharactersRevision,
            scene: previousSavedScene,
          })
        : null;
      try {
        await reconcileCampaignScene(gm, prepared.before, library, combat, {
          useSceneView: changingView,
        });
        if (gm.terrainEngine !== engine)
          throw new Error('The terrain engine changed during rollback');
        engine.restoreHistory(history);
        const selected = gm.placedTokens.find((token) => token.id === selectedId) || null;
        if (gm.campaignView && selected) gm.campaignView.focus(selected.id);
        await gm.token3DAdapter.setSelectedToken(selected);
        if (gm.campaignView && prepared.before.version === 3)
          gm.campaignView.focus(prepared.before.view.focusTokenId);
        const camera =
          prepared.before.version === 3 ? prepared.before.view.camera : prepared.before.camera;
        gm.stateCoordinator.setViewMode(camera.topDown ? 'topdown' : 'isometric', {
          remember: false,
        });
        gm.threeSceneManager.restoreView(camera);
        gm.campaignView?.setCamera(camera);
        if (typeof window !== 'undefined') {
          const terrain =
            prepared.before.version === 3
              ? prepared.before.maps.find((map) => map.id === prepared.before.view.mapId).terrain
              : prepared.before.terrain;
          window.richShadingSettings = JSON.parse(JSON.stringify(terrain.richShading));
        }
      } catch (rollbackError) {
        gm.campaignMapFailure = new AggregateError(
          [error, rollbackError],
          'The previous map could not be restored. Reload the last saved campaign scene.'
        );
        failure = gm.campaignMapFailure;
      }
      if (!gm.campaignMapFailure && uncertainSave) {
        gm.campaignMapFailure = new AggregateError(
          [error, uncertainSave],
          'The replacement save could not be verified. Reload the campaign before making changes.'
        );
        failure = gm.campaignMapFailure;
      }
    }
  } finally {
    gm.campaignMapTransition = false;
    gm.campaignViewBusy = false;
    try {
      if (!gm.campaignMapFailure) gm.sceneAutosave?.changed(committed ? change : restore);
      notifyGenerationState(gm);
    } catch (notificationError) {
      gm.campaignMapFailure = committed
        ? committedGenerationFailure(notificationError, subject)
        : new AggregateError(
            [gm.campaignMapFailure || failure, notificationError].filter(Boolean),
            'The previous scene could not finish updating. Reload the campaign.'
          );
      failure = gm.campaignMapFailure;
    }
  }
  if (failure) throw failure;
  return true;
}

async function commitInteriorPlan(gm, plan, prepare, options = {}) {
  const { expectedScene, ...commitOptions } = options;
  const library = gm?.characterServices?.library;
  const combat = gm?.characterServices?.combat;
  if (!library?.saveScene || !combat) throw new Error('Open a saved campaign before generating');
  validateInteriorLayout(plan);
  const requested = JSON.parse(JSON.stringify(plan));
  await gm.sceneAutosave?.flush({ waitForScene: false });
  await library.flush?.();
  const engine = gm.terrainEngine;
  assertBiomeGenerationReady(gm, engine);
  const captureOptions = { completedActionsOnly: true };
  const before = await captureCampaignScene(gm, library, captureOptions);
  if (expectedScene !== undefined && !sameJsonValue(before, expectedScene))
    throw new Error('The active map changed while confirming the interior');
  const context = { ruleset: library.ruleset, library };
  const original = before.version === 3 ? before : CampaignWorld.fromScene(before, context).save();
  const mapId = gm.campaignMapId ?? original.view.mapId;
  const scene = await prepare(original, context, requested, mapId);
  const current = await captureCampaignScene(gm, library, captureOptions);
  assertBiomeGenerationReady(gm, engine);
  if (
    gm.terrainEngine !== engine ||
    (gm.campaignMapId ?? original.view.mapId) !== mapId ||
    !sameJsonValue(before, current)
  )
    throw new Error('The active map changed while the interior was being prepared');
  return commitPreparedCampaignBiome(gm, library, engine, { before, scene }, commitOptions);
}

async function stageInteriorScenery(gm, scene, layout, context) {
  if (!layout.scenery) return;
  const cache = gm.modelAssetCache;
  const modelAssetCache = cache?.getModel
    ? {
        async getModel(key) {
          const model = await cache.getModel(key);
          if (model) await cache.whenModelReady?.(key);
          return model;
        },
      }
    : cache;
  if (layout.scenery.constructedAssetPack === 'hearthfold') {
    const world = CampaignWorld.fromScene(scene, context);
    const examples = new Map();
    for (const { mapId } of layout.areas) {
      const map = world.getMap(mapId);
      const modelKey = HEARTHFOLD_INTERIOR_WALLS[map.terrain.biome];
      if (!modelKey || examples.has(modelKey)) continue;
      const spec = world
        .getExteriorInteriorWalls(mapId)
        ?.specs.find(({ appearance }) => appearance?.facadeModelKey === modelKey);
      if (!spec) throw new Error('The planned Hearthfold room is missing its wall presentation');
      examples.set(modelKey, spec);
    }
    if (examples.size) {
      const construction = await buildConstructionAssets({
        specs: [...examples.values()],
        three: gm.threeSceneManager?.three,
        worldUnitsPerFoot: gm.spatial.tileWorldSize / 5,
        modelAssetCache,
        strict: true,
      });
      releaseConstructionAssets(construction);
    }
  }
  const staged = new Set();
  for (const mapping of layout.areas) {
    if (mapping.scenery) continue;
    const map = scene.maps.find(({ id }) => id === mapping.mapId);
    const terrain = {
      heights: map.terrain.heights,
      geometry: map.terrain.geometry ?? { version: 1, volumes: [] },
      cavern: map.terrain.cavern,
      interiorMask: map.grid.interiorMask,
    };
    const options = {
      biomeKey: map.terrain.biome,
      seed: map.terrain.seed,
      densityMultiplier: layout.scenery.densityMultiplier,
      assetPack:
        CAVERN_BIOME_KEYS.includes(map.terrain.biome) ||
        (Object.hasOwn(HEARTHFOLD_INTERIOR_WALLS, map.terrain.biome) &&
          layout.scenery.constructedAssetPack === 'hearthfold')
          ? layout.scenery.assetPack
          : 'standard',
      plan: layout.plan,
      areaId: mapping.areaId,
    };
    const placements = planInteriorAreaScenery(terrain, options);
    const area = layout.plan.areas.find(({ id }) => id === mapping.areaId);
    const cavernRouteCells =
      area.shape && terrain.cavern?.version >= 10
        ? shapedInteriorRoutes(layout.plan, area, terrain).map(({ min }) => ({
            x: Math.round(min.x / 5),
            z: Math.round(min.z / 5),
          }))
        : undefined;
    const scenery = await prepareBiomePlacements(
      gm,
      { ...terrain, ...options, placements, ...(cavernRouteCells ? { cavernRouteCells } : {}) },
      {
        elevationUnit: map.terrain.worldElevationUnit,
        modelAssetCache,
        captureVisibility: true,
      }
    );
    map.terrain.treeDensity = layout.scenery.densityMultiplier;
    map.terrain.placeables = scenery.placements;
    map.terrain.sightBounds = scenery.sightBounds;
    if (scenery.visibilityModels.length)
      map.terrain.sceneryVisibility = {
        version: 2,
        models: scenery.visibilityModels,
        sightOwners: scenery.visibilityOwners,
      };
    else delete map.terrain.sceneryVisibility;
    if (scenery.coverBounds.length) map.terrain.coverBounds = scenery.coverBounds;
    else delete map.terrain.coverBounds;
    mapping.scenery = JSON.parse(
      JSON.stringify({
        placeables: scenery.placements,
        sightBounds: scenery.sightBounds,
        coverBounds: scenery.coverBounds,
      })
    );
    staged.add(map.id);
  }
  validateScene(scene, context);
  if (!staged.size) return;
  const preview = JSON.parse(JSON.stringify(scene));
  const passageIds = new Set(layout.connections.map(({ passageId }) => passageId));
  const passages = preview.logicalPassages.filter(
    (passage) => passageIds.has(passage.id) && passage.ends.some(({ mapId }) => staged.has(mapId))
  );
  for (const passage of passages)
    if (['door', 'trap-door'].includes(passage.kind)) {
      passage.open = true;
      passage.locked = false;
    }
  const world = CampaignWorld.fromScene(preview, context);
  for (const passage of passages) {
    const entries =
      passage.kind === 'portal'
        ? portalPassageEntries(passage).map((entry) => ({ id: entry.id, end: entry.ends[0] }))
        : passage.ends.map((end) => ({ id: passage.id, end }));
    for (const { id, end } of entries) {
      const map = world.getMap(end.mapId);
      let position = logicalPassageEndpoint(map, end).world;
      const flight = world.getPlannedStairLayout(passage.id);
      if (flight?.lowerMapId === end.mapId)
        position = logicalStairLowerEntry(map, flight, position.y).world;
      try {
        world.planLogicalPassage(id, end.mapId, position);
      } catch (error) {
        throw new Error('Generated scenery would block a connected interior entrance', {
          cause: error,
        });
      }
    }
  }
}

async function prepareGeneratedInterior(
  gm,
  scene,
  context,
  requested,
  mapId,
  { seed, biomeKey, densityMultiplier, assetPack, replaceContent }
) {
  const prepared = prepareDungeonInteriorScene(scene, context, requested, {
    mapId,
    seed,
    biomeKey,
    replaceContent,
  });
  if (densityMultiplier !== undefined || assetPack !== undefined) {
    const layout = prepared.scene.interiorLayouts.at(-1);
    if (Object.hasOwn(PROTECTED_SCENERY_PACKS, assetPack)) {
      const caves = layout.areas
        .map(({ mapId }) => prepared.scene.maps.find(({ id }) => id === mapId).terrain.biome)
        .filter((biome) => CAVERN_BIOME_KEYS.includes(biome));
      const hearthfoldConstruction =
        assetPack === 'hearthfold' &&
        layout.areas.some(({ mapId }) =>
          Object.hasOwn(
            HEARTHFOLD_INTERIOR_WALLS,
            prepared.scene.maps.find(({ id }) => id === mapId).terrain.biome
          )
        );
      if (!caves.length && !hearthfoldConstruction)
        throw new Error(
          'Protected scenery requires a supported cavern or Hearthfold constructed room'
        );
      if (caves.some((biome) => !supportsBiomeSceneryPack(assetPack, biome)))
        throw new Error('The protected scenery pack does not support one of the selected caverns');
    }
    layout.scenery = {
      densityMultiplier: densityMultiplier ?? 1,
      assetPack: assetPack ?? 'standard',
      ...(assetPack === 'hearthfold' ? { constructedAssetPack: 'hearthfold' } : {}),
    };
    validateScene(prepared.scene, context);
    await stageInteriorScenery(gm, prepared.scene, layout, context);
  }
  return prepared.scene;
}

export async function replaceCampaignDungeonInterior(
  gm,
  plan,
  {
    seed,
    biomeKey = 'dungeon',
    densityMultiplier,
    assetPack,
    expectedScene,
    replaceInterior = false,
  } = {}
) {
  if (typeof replaceInterior !== 'boolean')
    throw new Error('Choose whether to replace the entire existing interior');
  return commitInteriorPlan(
    gm,
    plan,
    async (scene, context, requested, mapId) => {
      const replacement = JSON.parse(JSON.stringify(scene));
      const layout = replacement.interiorLayouts?.find((entry) =>
        entry.areas.some((area) => area.mapId === mapId)
      );
      if (layout && !replaceInterior)
        throw new Error('Confirm replacing the entire interior or add a separate area instead');
      if (layout) removePlannedInterior(replacement, layout, mapId);
      else removeMapCreatures(replacement, [mapId]);
      return prepareGeneratedInterior(gm, replacement, context, requested, mapId, {
        seed,
        biomeKey,
        densityMultiplier,
        assetPack,
        replaceContent: true,
      });
    },
    { expectedScene }
  );
}

export async function addCampaignDungeonInterior(
  gm,
  plan,
  { seed, biomeKey = 'dungeon', densityMultiplier, assetPack, expectedScene, locationName } = {}
) {
  if (typeof locationName !== 'string' || !locationName.trim() || locationName.trim().length > 100)
    throw new Error('Choose a location name of at most 100 characters');
  return commitInteriorPlan(
    gm,
    plan,
    async (scene, context, requested, mapId) => {
      const addition = JSON.parse(JSON.stringify(scene));
      ensureCampaignLocations(addition);
      if (addition.maps.length >= 128 || addition.locations.length >= 128)
        throw new Error('The new interior exceeds the campaign map limit');
      const source = addition.maps.find(({ id }) => id === mapId);
      const grid = {
        ...source.grid,
        cols: Math.max(source.grid.cols, GRID_CONFIG.MIN_COLS),
        rows: Math.max(source.grid.rows, GRID_CONFIG.MIN_ROWS),
      };
      delete grid.plannedInterior;
      delete grid.interiorMask;
      delete grid.exteriorWalls;
      const newMapId = addBlankLocationMap(addition, source, locationName.trim(), { grid });
      addition.view.cameras ||= [];
      const previous = addition.view.cameras.find((camera) => camera.mapId === mapId);
      if (previous) previous.camera = JSON.parse(JSON.stringify(addition.view.camera));
      else
        addition.view.cameras.push({
          mapId,
          camera: JSON.parse(JSON.stringify(addition.view.camera)),
        });
      addition.view.mapId = newMapId;
      addition.view.focusTokenId = null;
      return prepareGeneratedInterior(gm, addition, context, requested, newMapId, {
        seed,
        biomeKey,
        densityMultiplier,
        assetPack,
        replaceContent: false,
      });
    },
    { expectedScene }
  );
}

export async function editCampaignDungeonInterior(gm, layoutId, plan, { expectedPlan } = {}) {
  if (expectedPlan !== undefined) validateInteriorLayout(expectedPlan);
  const expected =
    expectedPlan === undefined ? undefined : JSON.parse(JSON.stringify(expectedPlan));
  return commitInteriorPlan(
    gm,
    plan,
    async (scene, context, requested, mapId) => {
      const layout = scene.interiorLayouts?.find(({ id }) => id === layoutId);
      if (!layout?.areas.some((area) => area.mapId === mapId))
        throw new Error('Open a room in the saved interior before editing its layout');
      if (expected && !sameJsonValue(layout.plan, expected))
        throw new Error('The interior layout changed while it was being edited');
      const edited = prepareDungeonInteriorEdit(scene, context, layoutId, requested);
      await stageInteriorScenery(
        gm,
        edited,
        edited.interiorLayouts.find(({ id }) => id === layoutId),
        context
      );
      return edited;
    },
    {
      subject: 'interior layout',
      change: 'interior layout edit',
      restore: 'interior layout restored',
    }
  );
}

export async function generateCampaignBiome(gm, options = {}) {
  const engine = gm?.terrainEngine;
  if (!engine) throw new Error('Terrain generation is not ready');
  const biomeKey = options.biomeKey ?? engine.biomeKey;
  const profile = getSettlementProfile(biomeKey);
  const canvasScale = options.canvasScale ?? 1;
  if (!Number.isFinite(canvasScale) || canvasScale < 0.5 || canvasScale > 2)
    throw new Error('Generation canvas scale must be between 0.5 and 2');
  const include = options.structures ?? engine.structureGenerationEnabled;
  const pool = gm.placeableMeshPool;
  const world = gm.campaignWorld;
  if (world?.getMap(gm.campaignMapId).cavern?.parentMapId)
    throw new Error('Return to the main cavern map before regenerating its connected areas');
  options = {
    ...options,
    preserveCavernAreas: true,
    preserveOtherMaps: !!world?.listMaps().some(({ id }) => id !== gm.campaignMapId),
    cavernManualExits: manualCavernExits(
      world?.getConnections(gm.campaignMapId) || [],
      gm.campaignMapId
    ),
  };
  const hasLocalActors = (gm.placedTokens || []).some(
    (token) => !world || world.sharesLocation(token.mapId, gm.campaignMapId)
  );
  const marker = gm._settlementDefaultCanvas;
  const managedDefault =
    marker &&
    marker.cols === engine.cols &&
    marker.rows === engine.rows &&
    marker.mapId === (gm.campaignMapId ?? null) &&
    marker.signature === generationSignature(gm);
  const safe =
    profile &&
    include &&
    typeof gm.resizeGrid === 'function' &&
    Array.isArray(gm.placedTokens) &&
    !hasLocalActors &&
    !engine.canUndo &&
    !engine.canRedo &&
    (!world || !world.getMap(gm.campaignMapId).building);
  const emptyDefault =
    profile &&
    include &&
    typeof gm.resizeGrid === 'function' &&
    engine.cols === GRID_CONFIG.DEFAULT_COLS &&
    engine.rows === GRID_CONFIG.DEFAULT_ROWS &&
    Array.isArray(gm.placedTokens) &&
    !hasLocalActors &&
    !engine.geometry.hasVolumes &&
    !engine.canUndo &&
    !engine.canRedo &&
    (!pool || (typeof pool.getStats === 'function' && pool.getStats().instances === 0)) &&
    (!world ||
      (world.listLocationMaps(gm.campaignMapId).length === 1 &&
        !world.getMap(gm.campaignMapId).building &&
        world
          .getConnections()
          .filter((connection) => world.sharesLocation(connection.ends[0].mapId, gm.campaignMapId))
          .length === 0));
  const before = safe && (emptyDefault || managedDefault) ? engine.save() : null;
  const auto = before && before.heights.every((row) => row.every((height) => height === 0));
  const targetCols = profile ? Math.min(100, Math.round((profile.cols * canvasScale) / 5) * 5) : 0;
  const targetRows = profile ? Math.min(100, Math.round((profile.rows * canvasScale) / 5) * 5) : 0;
  const expand = auto && (targetCols > engine.cols || targetRows > engine.rows);
  if (!expand) {
    const result = engine.generateBiomeElevation(biomeKey, options);
    if (auto && result) await rememberDefaultCanvas(gm);
    return result;
  }
  validateConstructionEdit(gm, engine.geometry);
  const library = gm.characterServices?.library;
  const scene = library
    ? captureReadyCampaignScene(gm, library, { completedActionsOnly: true })
    : null;
  try {
    gm.resizeGrid(Math.max(targetCols, engine.cols), Math.max(targetRows, engine.rows), true);
    const result = engine.generateBiomeElevation(biomeKey, options);
    if (!result) throw new Error('Terrain generation could not begin');
    await rememberDefaultCanvas(gm);
    return result;
  } catch (error) {
    if (scene) await restoreCampaignScene(gm, scene, library, gm.characterServices.combat);
    else {
      gm.resizeGrid(before.heights[0].length, before.heights.length, true);
      engine.load(before);
    }
    throw error;
  }
}
