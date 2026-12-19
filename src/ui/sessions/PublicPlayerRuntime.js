import { applyMapTerrain } from '../../campaigns/SceneWorld.js';
import { doorwayArrivalCamera } from '../../campaigns/CampaignConnectionGeometry.js';
import {
  linkTokenCharacter,
  unlinkTokenCharacter,
} from '../../entities/creatures/TokenMovement.js';
import PublicPlayerLocation from '../../campaigns/PublicPlayerLocation.js';
import {
  decodePlayerTerrainBuffer,
  validatePlayerState,
  validatePlayerAssets,
} from '../../campaigns/PlayerPublicProtocol.js';
import { samePlacement } from '../../scene/token-adapter/SavedPlacements.js';
import { configureConstructionMaterial } from '../../scene/terrain/ConstructionMaterials.js';
import { PlaceableMeshPool } from '../../scene/terrain/PlaceableMeshPool.js';
import { physicalTerrainSightObstacles } from '../../campaigns/CreatureVisibility.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

function applyPublicWeapons(token, actor) {
  token.publicWeaponVisual = actor.weaponVisual ?? null;
  token.publicWeaponDrawn = actor.weaponDrawn;
  if (Object.hasOwn(actor, 'weaponLoadout')) token.publicWeaponLoadout = actor.weaponLoadout;
  else delete token.publicWeaponLoadout;
}

async function refreshPublicWeapons(adapter, token, settle = false) {
  try {
    await adapter.refreshTokenWeapon?.(token, null, { settle });
    return true;
  } catch (error) {
    GameErrors.rendering(error, {
      component: 'PublicPlayerRuntime',
      operation: 'refreshTokenWeapon',
      tokenId: token.id,
    });
    return false;
  }
}

export default class PublicPlayerRuntime {
  constructor({ gameManager }) {
    this.gameManager = gameManager;
    this.assetKey = null;
    this.mapId = null;
    this.revision = -1;
    this.requestedRevision = -1;
    this.generation = 0;
    this.pending = Promise.resolve();
    this.logicalActors = new Map();
  }

  async update(
    state,
    { movement = null, placementGrantId = null, scopedRoutes = false, doorway } = {}
  ) {
    if (state.publicScene?.version !== 1)
      throw new Error(
        'The host does not provide the interactive player snapshot. Update the host before playing.'
      );
    if (!Number.isSafeInteger(state.sceneRevision) || state.sceneRevision < 0)
      throw new Error('The host returned an invalid player scene revision');
    if (state.sceneRevision < Math.max(this.revision, this.requestedRevision))
      return { applied: false, reason: 'stale-snapshot' };
    validatePlayerState(state, { cachedAssets: this.assets });
    state = JSON.parse(JSON.stringify(state));
    movement = movement ? JSON.parse(JSON.stringify(movement)) : null;
    this.requestedRevision = state.sceneRevision;
    const generation = ++this.generation;
    const gm = this.gameManager;
    this.visibleIds = new Set(state.publicScene.actors.map(({ id }) => id));
    gm.publicPlayerPresentation = this;
    gm.threeSceneManager.scene.visible = false;
    for (const token of [...gm.placedTokens])
      if (!this.visibleIds.has(token.id)) gm.tokenManager.removeToken(token);
    const apply = async () => {
      if (generation !== this.generation) return { applied: false, reason: 'superseded-snapshot' };
      try {
        return await this._hydrate(
          state,
          { movement, placementGrantId, scopedRoutes, doorway },
          generation
        );
      } catch (error) {
        this.assetKey = null;
        this.mapId = null;
        throw error;
      }
    };
    const result = this.pending.then(apply, apply);
    this.pending = result;
    return result;
  }

  updateArtwork(state) {
    validatePlayerState(state, { cachedAssets: this.assets });
    if (
      state.sceneRevision !== this.revision ||
      state.publicScene.assetKey !== this.assetKey ||
      state.observerTokenId !== this.observerId ||
      state.publicScene.presentation.mapId !== this.mapId ||
      state.publicScene.actors.length !== this.visibleIds.size ||
      state.publicScene.actors.some((actor) => !this.visibleIds.has(actor.id))
    )
      return { applied: false, reason: 'superseded-artwork' };
    const actors = new Map(state.publicScene.actors.map((actor) => [actor.id, actor]));
    for (const token of this.gameManager.placedTokens) {
      const actor = actors.get(token.id);
      if (!actor) continue;
      token.publicPortraitImage = actor.portraitImage;
      this.gameManager.token3DAdapter.refreshTokenAppearance(token);
    }
    return { applied: true };
  }

  async _hydrate(state, { movement, placementGrantId, scopedRoutes, doorway }, generation) {
    const current = () => generation === this.generation;
    const superseded = { applied: false, reason: 'superseded-snapshot' };
    const snapshot = state.publicScene;
    const gm = this.gameManager;
    if (state.observerTokenId === null && placementGrantId)
      return this._hydrateArrival(state, placementGrantId, generation);
    if (state.observerTokenId === null) {
      await this.clear({ invalidate: false });
      if (!current()) return superseded;
      if (
        snapshot.assets !== null ||
        snapshot.assetKey !== null ||
        snapshot.presentation?.mapId !== null ||
        snapshot.presentation?.focusTokenId !== null ||
        !Array.isArray(snapshot.actors) ||
        snapshot.actors.length ||
        !Array.isArray(snapshot.updates) ||
        snapshot.updates.length
      )
        throw new Error('The host returned an invalid no-observer player snapshot');
      gm.token3DAdapter.disposeTacticalTokens();
      gm.token3DAdapter.disposeMapProjectionTerrain();
      this.location = null;
      this.assets = null;
      this.mapId = null;
      this.assetKey = null;
      gm.campaignWorld = null;
      gm.campaignMapId = null;
      gm.campaignView = null;
      gm.publicPlayerPresentation = this;
      this.revision = state.sceneRevision;
      return { applied: true };
    }

    const selectedId = gm.token3DAdapter.getSelectedToken()?.id;
    const changedObserver = this.observerId !== snapshot.presentation.focusTokenId;
    const assetsChanged = this.assetKey !== snapshot.assetKey;
    if (snapshot.assets && (!this.location || this.assetKey !== snapshot.assetKey)) {
      this.location = new PublicPlayerLocation(snapshot.assets);
      this.assets = snapshot.assets;
      this.assetKey = snapshot.assetKey;
    } else if (this.assetKey !== snapshot.assetKey) {
      throw new Error('The public location assets are not cached. Request the complete snapshot.');
    }
    const mapId = snapshot.presentation.mapId;
    const continuingView = this.mapId === mapId && !changedObserver;
    this.location.viewMapId = mapId;
    const map = this.location.getMap(mapId);
    const changingMap = this.mapId !== mapId || gm.campaignWorld !== this.location;
    gm.campaignWorld = this.location;
    gm.campaignMapId = mapId;
    this.location.setDifficultTerrainAreas(
      new Map(
        state.gameplay.ownedTokens.map(({ mapId: id, difficultTerrainAreas }) => [
          id,
          difficultTerrainAreas ?? [],
        ])
      )
    );
    gm.campaignView = {
      mapId,
      focusTokenId: snapshot.presentation.focusTokenId,
      focus(token) {
        this.focusTokenId = token?.id || null;
      },
    };
    gm.playerVisibleMapIds = new Set(this.location.listMaps().map(({ id }) => id));
    gm.playerSightObstacles = physicalTerrainSightObstacles(this.location, mapId);
    if (changingMap) {
      gm.token3DAdapter.disposeMapProjectionTerrain();
      gm.token3DAdapter.disposeTacticalTokens();
      await applyMapTerrain(gm, map);
      if (!current()) return superseded;
      this.mapId = mapId;
    }
    const visible = new Set(snapshot.actors.map(({ id }) => id));
    this.visibleIds = visible;
    gm.publicPlayerPresentation = this;
    for (const token of [...gm.placedTokens])
      if (!visible.has(token.id)) gm.tokenManager.removeToken(token);
    const adapter = gm.token3DAdapter;
    const lagged = new Set();
    if (continuingView && (!assetsChanged || scopedRoutes))
      for (const actor of snapshot.actors) {
        const token = gm.placedTokens.find(({ id }) => id === actor.id);
        if (
          token?.type === actor.type &&
          adapter.isLaggedMovementCheckpoint(token, actor, state.sceneRevision)
        )
          lagged.add(actor.id);
      }
    const sharedMovements = snapshot.updates
      .filter((update) => {
        const token = gm.placedTokens.find(({ id }) => id === update.tokenId);
        return (
          update.motion &&
          this.revision >= 0 &&
          continuingView &&
          (!assetsChanged || scopedRoutes) &&
          update.sceneRevision > this.revision &&
          movement?.tokenId !== update.tokenId &&
          !lagged.has(update.tokenId) &&
          (adapter.canContinueApprovedMovement?.(token, update.motion) === true ||
            (token &&
              !adapter.isMovementInProgress(token) &&
              samePlacement(token, update.motion.from)))
        );
      })
      .map((update) => ({
        tokenId: update.tokenId,
        commandId: update.commandId,
        ...update.motion,
      }));
    const movements = new Map(
      [...sharedMovements, ...(movement ? [movement] : [])].map((entry) => [entry.tokenId, entry])
    );
    const sharedVisuals = snapshot.updates.filter(
      (entry) =>
        entry.kind === 'emote' &&
        this.revision >= 0 &&
        !assetsChanged &&
        entry.sceneRevision > this.revision
    );
    const sharedDice = snapshot.updates.filter(
      (entry) =>
        entry.kind === 'dice' &&
        this.revision >= 0 &&
        continuingView &&
        entry.sceneRevision > this.revision
    );
    for (const actor of snapshot.actors) {
      if (!current()) return superseded;
      const presented =
        movements.get(actor.id)?.from ||
        sharedVisuals.find((entry) => entry.tokenId === actor.id)?.from ||
        actor;
      let token = gm.placedTokens.find(({ id }) => id === actor.id);
      if (!token) {
        token = {
          id: actor.id,
          creature: gm.tokenManager.createCreatureByType(actor.type),
        };
        gm.placedTokens.push(token);
      } else if (token.type !== actor.type) {
        gm.token3DAdapter.onTokenRemoved(token);
        token.creature = gm.tokenManager.createCreatureByType(actor.type);
      }
      applyPublicWeapons(token, actor);
      const moving = gm.token3DAdapter.isMovementInProgress(token);
      const reachedByRoute = moving && gm.token3DAdapter.reconcileApprovedMovement?.(token, actor);
      if (
        token.type === actor.type &&
        (lagged.has(actor.id) ||
          (moving &&
            (movements.has(actor.id)
              ? gm.token3DAdapter.canContinueApprovedMovement?.(token, movements.get(actor.id)) ===
                true
              : reachedByRoute)))
      ) {
        Object.assign(token, {
          name: actor.name,
          nameMode: actor.owned ? 'character' : 'custom',
          movementSettings: {
            ...actor.movement,
            ...(actor.flags.squeezing ? { squeezing: true } : {}),
          },
          conditions: actor.flags.prone ? ['prone'] : [],
          publicPortraitImage: actor.portraitImage,
          publicCombatStance: actor.combatStance ?? null,
          publicSizeMultiplier: actor.sizeMultiplier ?? 1,
          creatureSize: actor.creatureSize || 'medium',
          owned: actor.owned,
        });
        if (actor.owned && actor.characterId)
          linkTokenCharacter(token, gm.characterServices.library, actor.characterId);
        else unlinkTokenCharacter(token, actor.movement);
        await refreshPublicWeapons(adapter, token);
        continue;
      }
      if (moving) gm.token3DAdapter.cancelApprovedMovement(token);
      Object.assign(token, {
        name: actor.name,
        nameMode: actor.owned ? 'character' : 'custom',
        type: actor.type,
        mapId: presented.mapId,
        gridX: presented.gridX,
        gridY: presented.gridY,
        world: { ...presented.pose.world },
        facingAngle: presented.facingAngle,
        flightActive: presented.pose.kind === 'flight',
        swimActive: presented.pose.kind === 'swim',
        burrowActive: presented.pose.kind === 'burrow',
        movementSettings: {
          ...actor.movement,
          ...(actor.flags.squeezing ? { squeezing: true } : {}),
        },
        conditions: actor.flags.prone ? ['prone'] : [],
        publicPortraitImage: actor.portraitImage,
        publicCombatStance: actor.combatStance ?? null,
        publicSizeMultiplier: actor.sizeMultiplier ?? 1,
        creatureSize: actor.creatureSize || 'medium',
        owned: actor.owned,
      });
      if (actor.owned && actor.characterId)
        linkTokenCharacter(token, gm.characterServices.library, actor.characterId);
      else unlinkTokenCharacter(token, actor.movement);
      const placement = {
        gridX: presented.gridX,
        gridY: presented.gridY,
        facingAngle: presented.facingAngle,
        pose: presented.pose,
      };
      await gm.token3DAdapter.onTokenAdded(token, placement);
      await refreshPublicWeapons(adapter, token, !continuingView);
      if (!current()) {
        if (!this.visibleIds.has(token.id)) {
          if (gm.placedTokens.includes(token)) gm.tokenManager.removeToken(token);
          else gm.token3DAdapter.onTokenRemoved(token);
        }
        return superseded;
      }
      await gm.token3DAdapter.restoreStablePlacement(token, placement);
      if (!current()) return superseded;
    }
    const focused = gm.placedTokens.find(({ id }) => id === snapshot.presentation.focusTokenId);
    const selected = gm.placedTokens.find(({ id }) => id === selectedId);
    gm.campaignView.focusTokenId = snapshot.presentation.focusTokenId;
    if (changingMap || changedObserver || !selected)
      await gm.token3DAdapter.setSelectedToken(focused || null, { restorePlayerSnapshot: true });
    else if (gm.token3DAdapter.getSelectedToken() !== selected)
      await gm.token3DAdapter.setSelectedToken(selected, { restorePlayerSnapshot: true });
    if (!current()) return superseded;
    this.observerId = snapshot.presentation.focusTokenId;
    await gm.token3DAdapter.syncMapProjections();
    if (!current()) return superseded;
    this._setLogicalGlimpses(snapshot.glimpses || [], map);
    await this._syncLogicalActors(snapshot.glimpses || [], map, generation);
    if (!current()) return superseded;
    await this._syncLogicalScenery(snapshot.glimpses || [], map, generation);
    if (!current()) return superseded;
    if (doorway && focused) {
      const camera = gm.threeSceneManager;
      camera.restoreView(doorwayArrivalCamera(camera.snapshotView(), focused.world, doorway));
    }
    this.revision = state.sceneRevision;
    gm.threeSceneManager.scene.visible = true;
    return {
      applied: true,
      ...(sharedMovements.length ? { sharedMovements } : {}),
      ...(sharedVisuals.length ? { sharedVisuals } : {}),
      ...(sharedDice.length ? { sharedDice } : {}),
    };
  }

  async _hydrateArrival(state, placementGrantId, generation) {
    const grant = state.placementGrants?.find(({ id }) => id === placementGrantId);
    const view = state.view;
    const presentation = view?.presentation;
    if (
      !grant ||
      view?.mode !== 'placement-preview' ||
      view.id !== grant.mapId ||
      presentation?.version !== 1 ||
      typeof presentation.assetKey !== 'string' ||
      !Array.isArray(view.tokens) ||
      view.tokens.length ||
      state.observers.length ||
      state.gameplay.ownedTokens.length
    )
      throw new Error('The host did not provide an authorized actorless arrival preview');
    const assets =
      presentation.assets || (this.assetKey === presentation.assetKey ? this.assets : null);
    if (!assets)
      throw new Error('The arrival assets are not cached. Request the full grant preview.');
    validatePlayerAssets(assets);
    const gm = this.gameManager;
    await this.clear({ invalidate: false });
    if (generation !== this.generation) return { applied: false, reason: 'superseded-snapshot' };
    if (!this.location || this.assetKey !== presentation.assetKey) {
      this.location = new PublicPlayerLocation(assets);
      this.assets = assets;
      this.assetKey = presentation.assetKey;
    }
    const map = this.location.getMap(grant.mapId);
    if (
      !Number.isInteger(grant.gridX) ||
      !Number.isInteger(grant.gridY) ||
      grant.gridX < 0 ||
      grant.gridY < 0 ||
      grant.gridX >= map.grid.cols ||
      grant.gridY >= map.grid.rows
    )
      throw new Error('The host arrival destination is outside its authorized map');
    const changingMap = this.mapId !== map.id || gm.campaignWorld !== this.location;
    this.location.viewMapId = map.id;
    gm.campaignWorld = this.location;
    gm.campaignMapId = map.id;
    gm.campaignView = { mapId: map.id, focusTokenId: null };
    gm.publicPlayerPresentation = this;
    gm.playerVisibleMapIds = new Set(this.location.listMaps().map(({ id }) => id));
    gm.playerSightObstacles = physicalTerrainSightObstacles(this.location, map.id);
    if (changingMap) {
      gm.token3DAdapter.disposeMapProjectionTerrain();
      gm.token3DAdapter.disposeTacticalTokens();
      await applyMapTerrain(gm, map);
    }
    if (generation !== this.generation) return { applied: false, reason: 'superseded-snapshot' };
    this.mapId = map.id;
    await gm.token3DAdapter.syncMapProjections();
    if (generation !== this.generation) return { applied: false, reason: 'superseded-snapshot' };
    this.revision = state.sceneRevision;
    gm.threeSceneManager.scene.visible = true;
    return { applied: true };
  }

  hasActor(id) {
    return this.visibleIds?.has(id) === true;
  }

  _removeLogicalActor(entry) {
    const mesh = entry.token.__threeMesh;
    this.gameManager.token3DAdapter.releaseTokenVisual(entry.token);
    mesh?.removeFromParent();
  }

  _clearLogicalActors() {
    for (const entry of this.logicalActors.values()) this._removeLogicalActor(entry);
    this.logicalActors.clear();
    this.logicalActorRoot?.removeFromParent();
    this.logicalActorRoot = null;
  }

  _clearLogicalScenery() {
    if (!this.logicalScenery) return;
    for (const fragment of this.logicalScenery.fragments) fragment.geometry.dispose();
    this.logicalScenery.pool.dispose();
    this.logicalScenery.root.removeFromParent();
    this.logicalScenery = null;
  }

  async _syncLogicalScenery(glimpses, map, generation) {
    const entries = glimpses.flatMap((glimpse) => glimpse.scenery || []);
    const signature = JSON.stringify([map.grid.tileWorldSize, entries]);
    if (this.logicalScenery?.signature === signature) return;
    if (!entries.length) {
      this._clearLogicalScenery();
      return;
    }
    const gm = this.gameManager;
    if (typeof gm.modelAssetCache?.getModel !== 'function')
      throw new Error('The authorized connected-room scenery asset provider is unavailable');
    const three = gm.threeSceneManager.three;
    const root = new three.Group();
    root.name = 'AuthorizedLogicalScenery';
    root.userData.renderOnly = true;
    const manager = {
      is3DModeActive: () => true,
      terrainEngine: { biomeKey: null, biomeSeed: 0 },
      modelAssetCache: {
        async getModel(key) {
          const model = await gm.modelAssetCache.getModel(key);
          if (model) await gm.modelAssetCache.whenModelReady?.(key);
          return model;
        },
      },
      getTerrainHeight: () => 0,
      spatial: {
        tileWorldSize: map.grid.tileWorldSize,
        elevationUnit: 1,
        gridToWorld: () => ({ x: 0, y: 0, z: 0 }),
      },
      threeSceneManager: { scene: root, camera: gm.threeSceneManager.camera },
    };
    const pool = new PlaceableMeshPool({
      gameManager: manager,
      maxCapacity: Math.max(4096, entries.length),
      publishMetrics: false,
    });
    const fragments = [];
    let installed = false;
    try {
      const results = await Promise.allSettled(
        entries.map(async (entry) => {
          const handle = await pool.addPlaceable(
            {
              type: entry.type,
              modelKey: entry.modelKey,
              variantKey: entry.variantKey,
              placeableId: entry.placeableId,
              biomeKey: entry.biomeKey,
              appearanceVariant: entry.appearanceVariant,
              gridX: 0,
              gridY: 0,
              persistedScale: { x: 1, y: 1, z: 1 },
            },
            { strict: true }
          );
          const matrix = new three.Matrix4().fromArray(entry.matrix);
          if (entry.mask) {
            const fragment = await pool.createMaskedProjection(
              handle,
              matrix,
              entry.bounds,
              entry.mask
            );
            fragments.push(fragment);
            root.add(fragment.root);
          } else pool.setProjectionMatrix(handle, matrix, entry.bounds);
        })
      );
      const failure = results.find((result) => result.status === 'rejected');
      if (generation !== this.generation) return;
      if (failure) throw failure.reason;
      this._clearLogicalScenery();
      gm.threeSceneManager.scene.add(root);
      this.logicalScenery = { root, pool, fragments, signature };
      installed = true;
    } finally {
      if (!installed) {
        for (const fragment of fragments) fragment.geometry.dispose();
        pool.dispose();
        root.removeFromParent();
      }
    }
  }

  async _syncLogicalActors(glimpses, map, generation) {
    const gm = this.gameManager;
    const adapter = gm.token3DAdapter;
    const desired = new Map();
    for (const [index, glimpse] of glimpses.entries())
      for (const actor of glimpse.actors)
        if (
          (['ground', 'flight'].includes(actor.poseKind) ||
            (['wall', 'ledge', 'grip'].includes(actor.poseKind) && actor.hold)) &&
          Number.isFinite(actor.facingAngle) &&
          typeof actor.prone === 'boolean' &&
          Number.isFinite(actor.sizeMultiplier) &&
          !this.visibleIds.has(actor.id)
        )
          desired.set(`${index}:${actor.id}:${actor.type}:${actor.sizeMultiplier}`, actor);
    for (const [key, entry] of this.logicalActors)
      if (!desired.has(key)) {
        this._removeLogicalActor(entry);
        this.logicalActors.delete(key);
      }
    if (!desired.size) {
      this.logicalActorRoot?.removeFromParent();
      this.logicalActorRoot = null;
      return;
    }
    if (!this.logicalActorRoot) {
      this.logicalActorRoot = new gm.threeSceneManager.three.Group();
      this.logicalActorRoot.name = 'AuthorizedLogicalActors';
      this.logicalActorRoot.userData.renderOnly = true;
      gm.threeSceneManager.scene.add(this.logicalActorRoot);
    }
    const root = this.logicalActorRoot;
    const pending = [...desired].map(async ([key, actor]) => {
      const signature = JSON.stringify([
        map.id,
        actor.world,
        actor.facingAngle,
        actor.poseKind,
        actor.prone,
        actor.squeezing,
        actor.hold,
        actor.weaponVisual,
        actor.weaponDrawn,
        actor.weaponLoadout,
        actor.combatStance,
      ]);
      let entry = this.logicalActors.get(key);
      if (entry?.signature === signature) return;
      if (!entry) {
        const creature = gm.tokenManager.createCreatureByType(actor.type);
        if (!creature) throw new Error('A visible connected-room creature model is unavailable');
        const token = {
          id: actor.id,
          name: actor.name,
          type: actor.type,
          creature,
          mapId: map.id,
          gridX: Math.floor(actor.world.x / map.grid.tileWorldSize),
          gridY: Math.floor(actor.world.z / map.grid.tileWorldSize),
          world: { ...actor.world },
          facingAngle: actor.facingAngle,
          movementSettings: {
            mode: 'walk',
            type: 'default',
            ...(actor.squeezing ? { squeezing: true } : {}),
          },
          conditions: actor.prone ? ['prone'] : [],
          publicSizeMultiplier: actor.sizeMultiplier,
          publicCombatStance: actor.combatStance ?? null,
          presentationOnly: true,
        };
        applyPublicWeapons(token, actor);
        entry = { token, signature: null };
        this.logicalActors.set(key, entry);
        const mesh = await adapter.onTokenAdded(token, {}, { parent: root });
        if (!mesh || !token.__threeMesh)
          throw new Error('A visible connected-room creature model did not load');
        if (generation !== this.generation || this.logicalActors.get(key) !== entry) {
          this._removeLogicalActor(entry);
          return;
        }
        mesh.userData.logicalTargetId = actor.id;
      } else applyPublicWeapons(entry.token, actor);
      Object.assign(entry.token, {
        mapId: map.id,
        name: actor.name,
        gridX: Math.floor(actor.world.x / map.grid.tileWorldSize),
        gridY: Math.floor(actor.world.z / map.grid.tileWorldSize),
        publicCombatStance: actor.combatStance ?? null,
      });
      const weaponsReady = await refreshPublicWeapons(adapter, entry.token);
      await adapter.updatePresentationToken(entry.token, {
        ...(actor.squeezing === true ? { squeezing: true } : {}),
        world: actor.world,
        facingAngle: actor.facingAngle,
        poseKind: actor.poseKind,
        prone: actor.prone,
        hold: actor.hold,
      });
      entry.signature = weaponsReady ? signature : null;
    });
    const settled = await Promise.allSettled(pending);
    const failure = settled.find((result) => result.status === 'rejected');
    if (failure || generation !== this.generation) {
      this._clearLogicalActors();
      if (generation === this.generation && failure) throw failure.reason;
    }
  }

  _clearLogicalGlimpses({ resetSight = true } = {}) {
    if (this.logicalGlimpses) {
      this.logicalGlimpses.traverse((object) => {
        object.geometry?.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          material?.map?.dispose();
          material?.dispose();
        }
      });
      this.logicalGlimpses.removeFromParent();
      this.logicalGlimpses = null;
    }
    if (resetSight) this.gameManager.threeSceneManager.setPlayerSightBounds?.(null);
  }

  _setLogicalGlimpses(glimpses, map) {
    this._clearLogicalGlimpses({ resetSight: false });
    const manager = this.gameManager.threeSceneManager;
    if (!glimpses.length) {
      manager.setPlayerSightBounds?.(null);
      return;
    }
    const three = manager.three;
    const tile = map.grid.tileWorldSize;
    const bounds = new three.Box3();
    const group = new three.Group();
    group.name = 'AuthorizedLogicalSight';
    group.userData.renderOnly = true;
    this.logicalGlimpses = group;
    try {
      for (const glimpse of glimpses) {
        const geometry = new three.BufferGeometry();
        geometry.setAttribute(
          'position',
          new three.Float32BufferAttribute(decodePlayerTerrainBuffer(glimpse.positions), 3)
        );
        geometry.setAttribute(
          'color',
          new three.Float32BufferAttribute(decodePlayerTerrainBuffer(glimpse.colors), 3)
        );
        geometry.setAttribute(
          'normal',
          new three.Float32BufferAttribute(decodePlayerTerrainBuffer(glimpse.normals), 3)
        );
        geometry.setAttribute(
          'constructionMaterial',
          new three.Float32BufferAttribute(
            decodePlayerTerrainBuffer(glimpse.constructionMaterials),
            1
          )
        );
        geometry.computeBoundingSphere();
        if (geometry.getAttribute('position').count) {
          geometry.computeBoundingBox();
          bounds.union(geometry.boundingBox);
        }
        const material = new three.MeshLambertMaterial({
          vertexColors: true,
          side: three.DoubleSide,
        });
        configureConstructionMaterial(material, tile / 5);
        const terrain = new three.Mesh(geometry, material);
        terrain.userData.authorizedLogicalTerrain = true;
        terrain.raycast = () => {};
        group.add(terrain);
        for (const actor of glimpse.actors) {
          const radius = tile * 2 * (actor.sizeMultiplier ?? 1);
          if (!Number.isFinite(radius))
            throw new Error('A connected-room creature is too large to frame safely');
          bounds.expandByPoint(
            new three.Vector3(
              actor.world.x - radius,
              actor.world.y - radius,
              actor.world.z - radius
            )
          );
          bounds.expandByPoint(
            new three.Vector3(
              actor.world.x + radius,
              actor.world.y + radius,
              actor.world.z + radius
            )
          );
          const marker = new three.Mesh(
            new three.CylinderGeometry(tile * 0.22, tile * 0.22, tile * 0.1, 16),
            new three.MeshBasicMaterial({
              color:
                actor.allegiance === 'hostile'
                  ? 0xfb7185
                  : actor.allegiance === 'friendly'
                    ? 0x34d399
                    : 0x94a3b8,
              depthTest: false,
            })
          );
          marker.position.set(actor.world.x, actor.world.y + tile * 0.08, actor.world.z);
          marker.raycast = () => {};
          marker.renderOrder = 10;
          group.add(marker);
          const canvas = document.createElement('canvas');
          canvas.width = 256;
          canvas.height = 48;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Adjoining creature labels require a canvas context');
          context.fillStyle = '#111827';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = '#ffffff';
          context.font = '22px sans-serif';
          context.textAlign = 'center';
          context.fillText(actor.name, 128, 31, 246);
          const texture = new three.CanvasTexture(canvas);
          texture.colorSpace = three.SRGBColorSpace;
          const label = new three.Sprite(
            new three.SpriteMaterial({ map: texture, depthTest: false })
          );
          label.position.set(actor.world.x, actor.world.y + tile * 0.65, actor.world.z);
          label.scale.set(tile * 1.1, tile * 0.21, 1);
          label.raycast = () => {};
          label.renderOrder = 11;
          group.add(label);
        }
        for (const entry of glimpse.scenery || []) {
          bounds.expandByPoint(
            new three.Vector3(entry.bounds.min.x, entry.bounds.min.y, entry.bounds.min.z)
          );
          bounds.expandByPoint(
            new three.Vector3(entry.bounds.max.x, entry.bounds.max.y, entry.bounds.max.z)
          );
        }
      }
      manager.scene.add(group);
      manager.setPlayerSightBounds?.(
        bounds.isEmpty()
          ? null
          : {
              min: { x: bounds.min.x, y: bounds.min.y, z: bounds.min.z },
              max: { x: bounds.max.x, y: bounds.max.y, z: bounds.max.z },
            }
      );
    } catch (error) {
      this._clearLogicalGlimpses();
      throw error;
    }
  }

  async clear({ invalidate = true } = {}) {
    if (invalidate) this.generation++;
    const gm = this.gameManager;
    gm.threeSceneManager.scene.visible = false;
    gm.playerVisibleMapIds = new Set();
    gm.playerSightObstacles = [];
    this._clearLogicalGlimpses();
    this._clearLogicalActors();
    this._clearLogicalScenery();
    this.visibleIds = new Set();
    const release = async () => {
      for (const token of [...gm.placedTokens]) gm.tokenManager.removeToken(token);
      await gm.token3DAdapter.setSelectedToken(null);
      this.observerId = null;
    };
    if (!invalidate) return release();
    // Hide immediately, but do not remove a sprite during its in-flight model restoration.
    this.pending = this.pending.then(release, release);
    return this.pending;
  }

  async destroy() {
    const gm = this.gameManager;
    await this.clear();
    gm.token3DAdapter.disposeTacticalTokens();
    gm.token3DAdapter.disposeMapProjectionTerrain();
    if (gm.publicPlayerPresentation === this) delete gm.publicPlayerPresentation;
    delete gm.playerVisibleMapIds;
    delete gm.playerSightObstacles;
  }
}
