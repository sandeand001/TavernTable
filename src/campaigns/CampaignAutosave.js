import {
  captureCampaignScene,
  restoreCampaignScene,
  applySceneCharacterLinks,
  reconcileCampaignScene,
  isCampaignActionInProgress,
} from './SceneWorld.js';
import { decodeScene, encodeScene } from './CampaignScene.js';
import {
  SceneNotReadyError,
  samePlacement,
  sceneActorPlacement,
} from '../scene/token-adapter/SavedPlacements.js';
import { notifyCreatureNames } from '../entities/creatures/CreatureNames.js';
import { insertByInitiative } from '../entities/characters/combat/TurnOrder.js';
import { GameErrors } from '../utils/error/ErrorHandler.js';
import CampaignWorld from './CampaignWorld.js';
import { applyBuildingScene } from './CampaignBuildingEditor.js';
import { coalesceLiveMovementPresentations } from './LiveMovementPresentations.js';

const pause = (delay) => new Promise((resolve) => setTimeout(resolve, delay));
const ACTION_WAIT = 'Waiting for the current action to finish...';
const SAVE_DELAY = 2000;
const SHARED_ACTION_SAVE_DELAY = 100;
const SHARED_MOVEMENT_SAVE_DELAY = 2000;
const MAX_SAVE_WAIT = 10000;
const RETRY_DELAY = 100;
const COMBAT_CHANGES = ['combat', 'combat turn'];

const turnFields = ({ active, turn, activeTokenId, tracker } = {}) =>
  JSON.stringify({ active, turn, activeTokenId, tracker });

function sameMovementWorld(left, right) {
  if (left?.version !== right?.version) return false;
  return left?.version === 3
    ? JSON.stringify(left.maps) === JSON.stringify(right.maps)
    : JSON.stringify({
        ...left,
        creatures: null,
        combat: null,
        camera: null,
        selection: null,
        tokenCounters: null,
      }) ===
        JSON.stringify({
          ...right,
          creatures: null,
          combat: null,
          camera: null,
          selection: null,
          tokenCounters: null,
        });
}

const copyJson = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const conflict = (reason) =>
  Object.assign(new Error(reason), { status: 409, code: 'shared-scene-conflict' });

function mergeThreeWay(base, local, remote, reason) {
  if (sameJson(local, base)) return copyJson(remote);
  if (sameJson(remote, base) || sameJson(local, remote)) return copyJson(local);
  throw conflict(reason);
}

function mergeKeyed(base = [], local = [], remote = [], key, reason) {
  const rows = (source) => new Map(source.map((row) => [row[key], row]));
  const before = rows(base);
  const own = rows(local);
  const shared = rows(remote);
  const merged = [];
  for (const id of new Set([...shared.keys(), ...own.keys(), ...before.keys()])) {
    const row = mergeThreeWay(before.get(id), own.get(id), shared.get(id), reason(id));
    if (row) merged.push(row);
  }
  return merged;
}

function mergeTurnOrders(base, local, remote) {
  if (sameJson(local, base)) return copyJson(remote);
  if (sameJson(remote, base) || sameJson(local, remote)) return copyJson(local);
  if (!base || !local || !remote) throw conflict('The shared turn order changed concurrently');
  const outline = ({ phase, round, cursorTokenId, entries }) => ({
    phase,
    round,
    cursorTokenId,
    tokenIds: entries.map(({ tokenId }) => tokenId).sort(),
  });
  const merged = mergeThreeWay(
    outline(base),
    outline(local),
    outline(remote),
    'The shared turn order changed concurrently'
  );
  const value = (order, tokenId) => {
    const entry = order.entries.find((candidate) => candidate.tokenId === tokenId);
    return entry && { initiative: entry.initiative, modifier: entry.modifier };
  };
  const participants = new Set(merged.tokenIds);
  let entries = local.entries.filter(({ tokenId }) => participants.has(tokenId));
  for (const tokenId of merged.tokenIds) {
    const next = mergeThreeWay(
      value(base, tokenId),
      value(local, tokenId),
      value(remote, tokenId),
      `The shared initiative changed concurrently: ${tokenId}`
    ) ?? { initiative: null, modifier: null };
    if (sameJson(next, value(local, tokenId))) continue;
    entries = insertByInitiative(
      entries.filter((entry) => entry.tokenId !== tokenId),
      { tokenId, ...next }
    );
  }
  return {
    phase: merged.phase,
    round: merged.round,
    cursorTokenId: merged.cursorTokenId,
    entries,
  };
}

function mergeCombatSnapshots(base, local, remote) {
  if (sameJson(local, base)) return copyJson(remote);
  if (sameJson(local, remote)) return copyJson(local);
  for (const field of ['version', 'active', 'turn', 'activeTokenId', 'effects']) {
    if (!sameJson(local?.[field], base?.[field]))
      mergeThreeWay(base?.[field], local[field], remote?.[field], `The shared ${field} changed`);
  }
  const states = mergeKeyed(
    base?.states,
    local.states,
    remote?.states,
    'tokenId',
    (id) => `The shared actor changed concurrently: ${id}`
  );
  const histories = mergeKeyed(
    base?.histories,
    local.histories,
    remote?.histories,
    'characterId',
    (id) => `The shared roll history changed concurrently: ${id}`
  );
  const tracker = mergeTurnOrders(base?.tracker, local.tracker, remote?.tracker);
  const global = mergeThreeWay(
    {
      version: base.version,
      active: base.active,
      turn: base.turn,
      activeTokenId: base.activeTokenId,
      effects: base.effects,
    },
    {
      version: local.version,
      active: local.active,
      turn: local.turn,
      activeTokenId: local.activeTokenId,
      effects: local.effects,
    },
    {
      version: remote.version,
      active: remote.active,
      turn: remote.turn,
      activeTokenId: remote.activeTokenId,
      effects: remote.effects,
    },
    'The shared combat turn changed concurrently'
  );
  const carryRows = (snapshot) =>
    new Map((snapshot.weaponCarry?.drawn ?? []).map((row) => [row.tokenId, row]));
  const baseCarry = carryRows(base);
  const localCarry = carryRows(local);
  const remoteCarry = carryRows(remote);
  const drawn = [...new Set([...baseCarry.keys(), ...localCarry.keys(), ...remoteCarry.keys()])]
    .sort()
    .flatMap((id) => {
      const row = mergeThreeWay(
        baseCarry.get(id),
        localCarry.get(id),
        remoteCarry.get(id),
        `The drawn weapon changed concurrently for ${id}`
      );
      return row ? [row] : [];
    });
  const combatants = mergeThreeWay(
    base.weaponCarry?.combatants ?? [],
    local.weaponCarry?.combatants ?? [],
    remote.weaponCarry?.combatants ?? [],
    'The weapon carry combatants changed concurrently'
  );
  return {
    ...global,
    states,
    histories,
    ...(tracker ? { tracker } : {}),
    ...(drawn.length || combatants.length ? { weaponCarry: { combatants, drawn } } : {}),
  };
}

export default class CampaignAutosave {
  constructor({ gameManager, library, combat }) {
    this.gameManager = gameManager;
    this.library = library;
    this.combat = combat;
    this.generation = 0;
    this.acknowledged = 0;
    this.ready = false;
    this.error = null;
    this.waiting = null;
    this.listeners = new Set();
    this.disposers = [];
    this.writing = null;
    this.timer = null;
    this.firstDirtyAt = null;
    this.changeKinds = new Set();
    this.livePresentations = [];
    this.dicePresentations = new Map();
    this.liveTask = null;
    this.closed = false;
    gameManager.sceneAutosave = this;
  }

  get dirty() {
    return (
      this.generation > this.acknowledged || this.library.isSaving || this.library.pendingScenes > 0
    );
  }

  get status() {
    if (this.sharedConflict)
      return { state: 'error', text: `Paused / conflict: ${this.sharedConflict.message}` };
    if (this.error) return { state: 'error', text: `Not saved: ${this.error.message}` };
    if (!this.ready) return { state: 'loading', text: 'Restoring campaign...' };
    if (this.waiting) return { state: 'saving', text: this.waiting };
    if (this.dirty || this.writing) return { state: 'saving', text: 'Saving...' };
    const authority = this.library.store?.storageInfo?.kind;
    return {
      state: 'saved',
      text:
        authority === 'host' ? 'Saved to host' : authority === 'cloud' ? 'Saved to cloud' : 'Saved',
      savedAt: this.library.sceneSavedAt,
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.status);
    return () => this.listeners.delete(listener);
  }

  _publish() {
    this.combat.actionRequests?.flush();
    this.combat.persistenceRequests?.flush();
    this.gameManager.campaignRequests?.flush();
    for (const listener of this.listeners) {
      try {
        listener(this.status);
      } catch (error) {
        GameErrors.gameState(error, { component: 'CampaignAutosave', operation: 'notify' });
      }
    }
  }

  async start(scene = null) {
    if (this.ready || this.closed)
      throw new Error('This campaign save coordinator has already started or closed');
    try {
      if (scene) {
        await restoreCampaignScene(this.gameManager, scene, this.library, this.combat);
      }
      this.library.bindScene({
        capture: (engine, context) => this._capture(engine, context),
        saving: () => this._publish(),
        settled: () => this._publish(),
        committed: (captured) => {
          const tokens = applySceneCharacterLinks(this.gameManager, captured.scene, this.library);
          if (tokens.length) notifyCreatureNames(this.gameManager, tokens, { saved: true });
        },
        saved: (captured) => this._saved(captured),
      });
      this.disposers.push(this.gameManager.terrainEngine.onChanged(() => this.changed('terrain')));
      let combatSnapshot = this.combat.snapshot();
      let combatText = JSON.stringify(combatSnapshot);
      this.disposers.push(
        this.combat.subscribe(() => {
          const snapshot = this.combat.snapshot();
          const text = JSON.stringify(snapshot);
          if (text === combatText) return;
          const turnChanged = turnFields(snapshot) !== turnFields(combatSnapshot);
          combatSnapshot = snapshot;
          combatText = text;
          this.changed(turnChanged ? 'combat turn' : 'combat');
        })
      );
      const hidden = () => {
        if (document.visibilityState === 'hidden')
          void this.flush().catch((error) => this._failed(error));
      };
      document.addEventListener('visibilitychange', hidden);
      this.disposers.push(() => document.removeEventListener('visibilitychange', hidden));
      const leaving = (event) => {
        if (!this.dirty && !this.error) return;
        event.preventDefault();
        event.returnValue = '';
        void this.flush().catch((error) => this._failed(error));
      };
      window.addEventListener('beforeunload', leaving);
      this.disposers.push(() => window.removeEventListener('beforeunload', leaving));
      this.ready = true;
      this.changed('initial board');
      await this.flush();
    } catch (error) {
      this._failed(error);
      throw error;
    }
  }

  changed(reason = 'scene') {
    if (!this.ready || this.closed) return;
    this.changeKinds.add(reason);
    this.generation++;
    this.firstDirtyAt ??= performance.now();
    this._publish();
    this._schedule();
  }

  publishDiceRoll(roll) {
    if (this.closed) return;
    const commandId = crypto.randomUUID();
    const shared = JSON.parse(JSON.stringify(roll));
    shared.label = 'DM roll';
    shared.text = roll.rerollRequired
      ? 'DM roll: physical die cocked; reroll required.'
      : `DM roll: ${roll.expression} [${roll.values.join(', ')}] = ${roll.total}`;
    if (shared.summary) shared.summary.label = shared.label;
    this.dicePresentations.set(commandId, {
      commandId,
      tokenId: null,
      kind: 'dice',
      rolls: [shared],
    });
    this.changed('dice roll');
  }

  publishLivePresentation(presentation) {
    if (
      this.closed ||
      typeof this.library.store?.publishLivePresentations !== 'function' ||
      !presentation
    )
      return;
    this.livePresentations.push(JSON.parse(JSON.stringify(presentation)));
    if (this.livePresentations.length > 256)
      this.livePresentations.splice(0, this.livePresentations.length - 256);
    // One task per batch. Until it starts, later notices join the same packet.
    if (this.livePresentations.length === 1) {
      const task = (this.liveTask ?? Promise.resolve())
        .then(() => this._publishLivePresentations())
        .finally(() => {
          if (this.liveTask === task) this.liveTask = null;
        });
      this.liveTask = task;
    }
  }

  flushCombatTurn() {
    if (
      !this.ready ||
      this.closed ||
      typeof this.library.store?.publishLivePresentations !== 'function'
    )
      return null;
    const saved = this.library.savedScene ? JSON.parse(this.library.savedScene).combat : null;
    if (
      saved?.active === this.combat.active &&
      saved?.turn === this.combat.turn &&
      saved?.activeTokenId === (this.combat.activeToken?.id ?? null)
    )
      return null;
    // The queued intent has not moved; saving must not wait for that intent.
    return this._save({ allowMovementCheckpoint: true });
  }

  async _publishLivePresentations() {
    const queued = this.livePresentations.splice(0);
    if (this.closed || !queued.length) return;
    try {
      await this.library.store.publishLivePresentations(this.library.campaign.id, {
        sceneRevision: this.library.sceneRevision,
        charactersRevision: this.library.revision,
        presentations: coalesceLiveMovementPresentations(queued),
      });
    } catch (error) {
      GameErrors.gameState(error, {
        component: 'CampaignAutosave',
        operation: 'publishLivePresentations',
        campaignId: this.library.campaign.id,
      });
    }
  }

  pauseForSharedUpdate() {
    if (this.gameManager.characterServices?.sessionRole === 'player')
      throw new Error('Canonical shared-scene conflicts require the DM workspace');
    if (!this.sharedConflict) {
      this.sharedConflict = Object.assign(
        new Error(
          'The shared campaign changed while local work was pending. Local work is retained; discard or reapply it against a fresh canonical base before saving.'
        ),
        { code: 'shared-scene-conflict' }
      );
      GameErrors.gameState(this.sharedConflict, {
        component: 'CampaignAutosave',
        operation: 'sharedConflict',
      });
    }
    clearTimeout(this.timer);
    this.timer = null;
    this.gameManager.campaignMapFailure = this.sharedConflict;
    this._publish();
    return this.sharedConflict;
  }

  canRebaseSharedUpdate({ allowMovementInProgress = false } = {}) {
    const kinds = [...this.changeKinds];
    const combatOnly = kinds.length > 0 && kinds.every((kind) => COMBAT_CHANGES.includes(kind));
    const movement =
      this.changeKinds.has('movement checkpoint') &&
      kinds.every((kind) => ['movement checkpoint', ...COMBAT_CHANGES].includes(kind)) &&
      this.gameManager.token3DAdapter.hasSharedActorPatches?.();
    return !!(
      this.dirty &&
      this.ready &&
      !this.closed &&
      !this.writing &&
      !this.library.isSaving &&
      !this.library.pendingScenes &&
      !this.sharedConflict &&
      !isCampaignActionInProgress(this.gameManager, {
        allowMovementCheckpoint: allowMovementInProgress,
      }) &&
      (combatOnly || movement)
    );
  }

  canReconcileSharedUpdate(state, { allowMovementInProgress = false } = {}) {
    if (
      !allowMovementInProgress ||
      !this.ready ||
      this.closed ||
      this.dirty ||
      this.writing ||
      this.library.isSaving ||
      this.library.pendingScenes ||
      this.error ||
      this.sharedConflict ||
      isCampaignActionInProgress(this.gameManager, { allowMovementCheckpoint: true })
    )
      return false;
    const moving = this.gameManager.placedTokens.filter((token) =>
      this.gameManager.token3DAdapter.isMovementInProgress(token)
    );
    if (!moving.length) return false;
    const local = decodeScene(this.library.savedScene, {
      ruleset: this.library.ruleset,
      library: this.library,
    });
    const remote = decodeScene(state.scene, {
      ruleset: this.library.ruleset,
      library: this.library,
    });
    if (!sameMovementWorld(local, remote)) return false;
    return moving.every((token) => {
      const before = local.creatures.find(({ id }) => id === token.id);
      const after = remote.creatures.find(({ id }) => id === token.id);
      const approved = this.gameManager.token3DAdapter._approvedMovements?.get(token);
      const approvedEndpoint = approved?.route.at(-1);
      return (
        before &&
        after &&
        ((samePlacement(sceneActorPlacement(local, before), sceneActorPlacement(remote, after)) &&
          Math.abs(before.facingAngle - after.facingAngle) < 1e-6) ||
          (approvedEndpoint &&
            samePlacement(approvedEndpoint, sceneActorPlacement(remote, after)) &&
            Math.abs(approvedEndpoint.facingAngle - after.facingAngle) < 1e-6))
      );
    });
  }

  async rebaseSharedUpdate(state, { allowMovementInProgress = false } = {}) {
    if (!this.canRebaseSharedUpdate({ allowMovementInProgress })) {
      throw this.pauseForSharedUpdate();
    }
    const conflict = (reason) => {
      const error = this.pauseForSharedUpdate();
      error.cause = new Error(reason);
      throw error;
    };
    const captured = await this._capture(this.library, {
      completedActionsOnly: !allowMovementInProgress,
    });
    const remote = decodeScene(state.scene, {
      ruleset: this.library.ruleset,
      library: this.library,
    });
    if (
      allowMovementInProgress &&
      isCampaignActionInProgress(this.gameManager) &&
      !sameMovementWorld(captured.scene, remote)
    )
      conflict('The physical world changed while the local creature was moving');
    const movementRebase = this.changeKinds.has('movement checkpoint');
    const rebasedChange = movementRebase
      ? 'movement checkpoint'
      : this.changeKinds.has('combat turn')
        ? 'combat turn'
        : 'combat';
    const patches = this.gameManager.token3DAdapter.getSharedActorPatches?.(captured.scene) ?? [];
    if (movementRebase && !patches.length) conflict('No exact local actor patch is available');
    const base = decodeScene(this.library.savedScene, {
      ruleset: this.library.ruleset,
      library: this.library,
    });
    let merged;
    try {
      remote.combat = mergeCombatSnapshots(base.combat, captured.scene.combat, remote.combat);
      for (const patch of patches) {
        const local = captured.scene.creatures.find(({ id }) => id === patch.tokenId);
        const remoteIndex = remote.creatures.findIndex(({ id }) => id === patch.tokenId);
        const canonical = remote.creatures[remoteIndex];
        if (
          !local ||
          !canonical ||
          !samePlacement(sceneActorPlacement(remote, canonical), patch.from) ||
          Math.abs(canonical.facingAngle - patch.from.facingAngle) >= 1e-6 ||
          !samePlacement(sceneActorPlacement(captured.scene, local), patch.placement) ||
          Math.abs(local.facingAngle - patch.placement.facingAngle) >= 1e-6
        )
          conflict(`The shared actor changed concurrently: ${patch.tokenId}`);
        remote.creatures[remoteIndex] = {
          ...canonical,
          ...(remote.version === 3 ? { mapId: patch.placement.mapId } : {}),
          gridX: patch.placement.gridX,
          gridY: patch.placement.gridY,
          facingAngle: patch.placement.facingAngle,
          pose: JSON.parse(JSON.stringify(patch.placement.pose)),
        };
      }
      merged = {
        ...state,
        scene: encodeScene(remote, {
          ruleset: this.library.ruleset,
          library: this.library,
        }),
      };
    } catch (error) {
      if (error === this.sharedConflict) throw error;
      conflict(error.message);
    }
    const expectedGeneration = this.generation;
    await this.reconcile(merged, {
      discardLocal: true,
      expectedGeneration,
      preserveSharedPresentations: true,
      preserveMovingActors: allowMovementInProgress,
    });
    this.library.savedScene = state.scene;
    this.changed(rebasedChange);
    return merged;
  }

  async reconcile(
    state,
    {
      discardLocal = false,
      expectedGeneration = null,
      preserveSharedPresentations = false,
      preserveMovingActors = false,
    } = {}
  ) {
    const gm = this.gameManager;
    if (gm.characterServices?.sessionRole === 'player')
      throw new Error('Canonical scene reconciliation requires the DM workspace');
    if (
      !this.ready ||
      this.closed ||
      this.writing ||
      this.library.isSaving ||
      this.library.pendingScenes ||
      (!discardLocal &&
        (this.dirty || this.error || this.sharedConflict || this.library.failure)) ||
      isCampaignActionInProgress(gm, {
        allowMovementCheckpoint: preserveMovingActors,
      })
    )
      throw new SceneNotReadyError(
        'Finish or resolve the current action/save before applying a shared scene'
      );
    if (discardLocal && expectedGeneration !== this.generation)
      throw new SceneNotReadyError(
        'Local work changed after confirmation. Confirm the discard again before refreshing.'
      );
    if (state.sceneRevision < this.library.sceneRevision || state.revision < this.library.revision)
      throw new Error('The host returned an outdated shared campaign snapshot');
    this.ready = false;
    gm.campaignViewBusy = true;
    try {
      if (!preserveSharedPresentations) gm.token3DAdapter.clearSharedPresentations?.();
      this.library.reload(state);
      const scene = decodeScene(state.scene, {
        ruleset: this.library.ruleset,
        library: this.library,
      });
      await reconcileCampaignScene(gm, scene, this.library, this.combat, {
        preserveMovingActors,
      });
      gm.campaign = this.library.campaign;
      if (gm.campaignContext) gm.campaignContext.campaign = this.library.campaign;
      if (discardLocal) {
        this.acknowledged = this.generation;
        this.firstDirtyAt = null;
        this.waiting = null;
        this.error = null;
        this.sharedConflict = null;
        this.changeKinds.clear();
        gm.campaignMapFailure = null;
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.ready = true;
    } catch (error) {
      gm.campaignMapFailure = error;
      this._failed(error);
      throw error;
    } finally {
      gm.campaignViewBusy = false;
      this._publish();
    }
  }

  _checkpointDue() {
    return this.firstDirtyAt !== null && performance.now() - this.firstDirtyAt >= MAX_SAVE_WAIT;
  }

  _schedule({ retry = false } = {}) {
    if (this.closed || !this.ready || this.writing || this.error || this.sharedConflict) return;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.generation <= this.acknowledged) return;
    const moving = isCampaignActionInProgress(this.gameManager);
    if (moving) {
      if (this.waiting !== ACTION_WAIT) {
        this.waiting = ACTION_WAIT;
        this._publish();
      }
      if (isCampaignActionInProgress(this.gameManager, { allowMovementCheckpoint: true })) return;
    } else if (this.waiting === ACTION_WAIT) {
      this.waiting = null;
    }
    const remaining = Math.max(0, MAX_SAVE_WAIT - (performance.now() - this.firstDirtyAt));
    const shared =
      this.library.store?.storageInfo?.kind === 'host' ||
      this.library.store?.wantsSharedPresentations?.(this.library.campaign.id) === true;
    const sharedAction =
      shared &&
      (this.changeKinds.has('movement checkpoint') ||
        this.changeKinds.has('visual action') ||
        this.changeKinds.has('dice roll') ||
        this.changeKinds.has('combat turn'));
    const movingSharedCheckpoint =
      moving && sharedAction && this.changeKinds.has('movement checkpoint');
    const delay = movingSharedCheckpoint
      ? Math.min(SHARED_MOVEMENT_SAVE_DELAY, remaining)
      : sharedAction
        ? Math.min(SHARED_ACTION_SAVE_DELAY, remaining)
        : moving
          ? remaining
          : Math.min(SAVE_DELAY, remaining);
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this._save({
          allowMovementCheckpoint: sharedAction || this._checkpointDue(),
        }).catch((error) => {
          if (!(error instanceof SceneNotReadyError)) this._failed(error);
        });
      },
      retry ? Math.max(RETRY_DELAY, delay) : delay
    );
  }

  async _capture(engine, context = {}) {
    if (this.sharedConflict) throw this.sharedConflict;
    const generation = this.generation;
    const capturedAt = performance.now();
    let scene = await captureCampaignScene(this.gameManager, engine, {
      ...context,
      combat: context.combat || this.combat,
    });
    if (this.sharedConflict) throw this.sharedConflict;
    const sceneContext = { ruleset: this.library.ruleset, library: engine };
    const explicitWalking = Object.hasOwn(context, 'walkingMetric');
    if (
      explicitWalking ||
      (this.library.savedScene === null && scene.movementRules === undefined)
    ) {
      const world = CampaignWorld.fromScene(scene, sceneContext);
      world.setWalkingMetric(explicitWalking ? context.walkingMetric : 'physical');
      scene = world.save();
    }
    const stagedPlacements = context.combat?.scenePlacements ?? null;
    const presentations =
      this.library.store.storageInfo?.kind === 'host' ||
      this.library.store.wantsSharedPresentations?.(this.library.campaign.id) === true
        ? [
            ...this.gameManager.token3DAdapter.getSharedPresentations(scene, {
              placements: stagedPlacements,
            }),
            ...this.dicePresentations.values(),
          ]
        : [];
    const captured = {
      generation,
      capturedAt,
      scene,
      value: encodeScene(scene, sceneContext),
      ...(stagedPlacements?.size ? { stagedTokenIds: [...stagedPlacements.keys()] } : {}),
      ...(presentations.length ? { presentations } : {}),
    };
    // A newer canonical pose would invalidate live packets still based on the old pose.
    // Await only the tail at capture time, not future batches from ongoing movement.
    if (this.liveTask) await this.liveTask;
    if (this.sharedConflict) throw this.sharedConflict;
    return captured;
  }

  async changeWalkingMetric(walking) {
    const gm = this.gameManager;
    if (!this.ready || this.closed || gm.characterServices?.sessionRole === 'player')
      throw new Error('Campaign saving must be ready before changing movement rules');
    if (this.combat.active) throw new Error('End combat before changing movement rules');
    if (
      gm.campaignViewBusy ||
      gm.campaignMapFailure ||
      gm.terrainEngine.hasPendingStroke ||
      isCampaignActionInProgress(gm)
    )
      throw new Error('Finish the current action or board change before changing movement rules');

    gm.campaignViewBusy = true;
    try {
      await this.flush({ waitForScene: false });
      const upgrading = !gm.campaignWorld;
      const { captured } = await this.library.saveScene((engine) =>
        this._capture(engine, { completedActionsOnly: true, walkingMetric: walking })
      );
      try {
        this.error = null;
        this._saved(captured);
        if (upgrading) this.combat.restore(captured.scene.combat, gm.placedTokens);
        gm.token3DAdapter._movementRangeDirty = true;
      } catch (error) {
        gm.campaignMapFailure = new Error(
          'Movement rules were saved, but the board could not update. Reopen this campaign.',
          { cause: error }
        );
        throw gm.campaignMapFailure;
      }
    } finally {
      gm.campaignViewBusy = false;
      this._publish();
    }
  }

  _saved(captured) {
    if (!this.gameManager.campaignWorld && captured.scene.version === 3)
      applyBuildingScene(
        this.gameManager,
        captured.scene,
        CampaignWorld.fromScene(captured.scene, {
          ruleset: this.library.ruleset,
          library: this.library,
        })
      );
    this.gameManager.campaignWorld?.acceptCheckpoint(captured.scene);
    this.gameManager.token3DAdapter.acknowledgeSharedPresentations?.(captured.presentations, {
      scene: captured.scene,
      stagedTokenIds: captured.stagedTokenIds,
    });
    for (const entry of captured.presentations || [])
      if (entry.kind === 'dice') this.dicePresentations.delete(entry.commandId);
    this.gameManager.token3DAdapter.clearSharedActorPatches?.();
    this.acknowledged = Math.max(this.acknowledged, captured.generation);
    this.firstDirtyAt = this.generation > this.acknowledged ? captured.capturedAt : null;
    if (this.firstDirtyAt === null) {
      this.changeKinds.clear();
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.waiting = null;
    this._publish();
  }

  _save({ allowMovementCheckpoint = false } = {}) {
    if (this.sharedConflict) return Promise.reject(this.sharedConflict);
    if (this.writing) return this.writing;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.generation <= this.acknowledged) return Promise.resolve();
    if (isCampaignActionInProgress(this.gameManager, { allowMovementCheckpoint })) {
      this.waiting = ACTION_WAIT;
      this._publish();
      return Promise.reject(new SceneNotReadyError(ACTION_WAIT));
    }
    this.writing = this.library
      .saveScene(async (engine) => {
        const captured = await this._capture(engine, {
          completedActionsOnly: !allowMovementCheckpoint,
        });
        if (isCampaignActionInProgress(this.gameManager, { allowMovementCheckpoint }))
          throw new SceneNotReadyError(ACTION_WAIT);
        return captured;
      })
      .then(({ captured }) => {
        this.error = null;
        this._saved(captured);
      })
      .catch((error) => {
        if (error instanceof SceneNotReadyError) {
          this.waiting = error.message;
          this._publish();
        } else this._failed(error);
        throw error;
      })
      .finally(() => {
        this.writing = null;
        this._publish();
        this._schedule({ retry: !!this.waiting });
      });
    this._publish();
    return this.writing;
  }

  async flush({ waitForScene = true } = {}) {
    if (this.sharedConflict) throw this.sharedConflict;
    if (!this.ready || this.closed)
      throw new Error('The campaign is not ready to save; its saved board was not overwritten');
    clearTimeout(this.timer);
    this.timer = null;
    try {
      do {
        try {
          await this.library.flush();
          if (this.sharedConflict) throw this.sharedConflict;
          if (isCampaignActionInProgress(this.gameManager)) {
            if (!waitForScene) throw new SceneNotReadyError(ACTION_WAIT);
            if (
              this._checkpointDue() &&
              !isCampaignActionInProgress(this.gameManager, { allowMovementCheckpoint: true })
            ) {
              await (this.writing || this._save({ allowMovementCheckpoint: true }));
            }
            await pause(RETRY_DELAY);
          } else if (this.writing || this.dirty) {
            await (this.writing || this._save());
          }
        } catch (error) {
          if (!(error instanceof SceneNotReadyError) || !waitForScene) throw error;
          await pause(RETRY_DELAY);
        }
      } while (this.dirty || this.writing || isCampaignActionInProgress(this.gameManager));
    } finally {
      this._schedule();
    }
  }

  async retry() {
    if (this.sharedConflict) throw this.sharedConflict;
    this.error = null;
    this._publish();
    return this.flush();
  }

  _failed(error) {
    if (error instanceof SceneNotReadyError) return;
    if (this.error !== error)
      GameErrors.gameState(error, {
        component: 'CampaignAutosave',
        operation: 'save',
        campaignId: this.library.campaign.id,
      });
    this.error = error;
    this._publish();
  }

  dispose() {
    this.closed = true;
    this.combat.dispose();
    this.gameManager.campaignRequests?.dispose();
    this.gameManager.campaignRequests = null;
    clearTimeout(this.timer);
    for (const dispose of this.disposers) dispose();
    this.listeners.clear();
    if (this.gameManager.sceneAutosave === this) delete this.gameManager.sceneAutosave;
  }
}
