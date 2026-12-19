import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { attacksPerAction, characterActionOptions } from './combat/actions.js';
import { copyRollSummary } from '../../systems/dice/rollSummary.js';
import ActionRequestQueue from '../../campaigns/ActionRequestQueue.js';
import {
  snapshotCombat,
  restoreCombat,
  validateTargetingRecord,
  validateTargetRolls,
} from './combat/persistence.js';
import {
  standingAvailability,
  standUp,
  slowFallAvailability,
  useSlowFall,
  applyFall,
} from './combat/falling.js';
import { movementSpeed, movementSpeeds } from '../../rules/flight.js';
import { getTokenMovementBudgetMode } from '../creatures/TokenMovement.js';
import { sameJsonValue } from '../../utils/JsonValue.js';
import { sizeEffectMultiplier } from '../../rules/targeting/size.js';
import { combatVisualForUse, supportsPairedAttack } from './combat/ActionVisuals.js';
import {
  defenceArmorBonus,
  effectiveArmorClass,
  resolveMeleeAttack,
} from './combat/AttackResolution.js';
import {
  attackDamagePart,
  attackDamageWasRolled,
  availableAttackDamage,
  isConfirmedHit,
  MAX_QUEUED_ATTACKS,
  newAttackSeriesMarker,
  queuedAttacks,
  releasedAttacks,
  turnAttacks,
} from './combat/AttackSeries.js';
import {
  hitDamageView,
  isManualBonusDamage,
  missileDamageRolls,
  postActionRolls,
} from './combat/HitDamage.js';
import {
  drawnWeapon,
  shownWeapon,
  syncWeaponEncounter,
  weaponAttackBlockReason,
  weaponCarryAvailability,
} from './combat/WeaponCarry.js';
import {
  cancelBladeDefenceFor,
  defensiveActions,
  defensiveChoices,
  finalizeBladeDefence,
  pendingBladeDefence,
} from './combat/DefensiveDecisions.js';
import { concludeSpellSave, planSpellImpact, spellSaveRoll } from './combat/SpellImpacts.js';
import {
  actionTargetingEffect,
  advanceTargetingEffects,
  syncTargetingEffects,
  effectMoveAction,
} from './combat/targetingEffects.js';
import {
  addToTurnOrder,
  beginTurnOrder,
  canTakeTurn,
  createTurnOrder,
  INITIATIVE_LIMIT,
  initiativeRoll,
  isAwaitingInitiative,
  moveTiedEntry,
  nextCombatant,
  readyToBegin,
  removeFromTurnOrder,
  setTurnOrderInitiative,
  turnOrderAfterStart,
} from './combat/TurnOrder.js';

const EPSILON = 1e-7;

function remainingMovementFeet(total, spent) {
  const remaining = Math.max(0, total - spent);
  return remaining <= EPSILON ? 0 : remaining;
}

export function createInitialCombatState() {
  return {
    actions: 1,
    restrictedActions: 0,
    bonusActions: 1,
    reactions: 1,
    attacksRemaining: 0,
    movementSpent: 0,
    movementBonus: 0,
    dashes: 0,
    attackActionTaken: false,
    readied: false,
    recent: [],
    spellsCast: [],
    customTurnUses: {},
    actionSurgeUsed: false,
    bonusAttacksRemaining: 0,
    undo: [],
  };
}

export default class CombatSession {
  constructor({
    library,
    isMoving = () => false,
    isSceneMoving = () => false,
    hasToken = () => true,
    getTokens = () => [],
    canHandleWeapon = () => true,
    getLocationId = () => null,
    standingClearance = () => ({ allowed: true, reason: '' }),
  }) {
    if (typeof standingClearance !== 'function')
      throw new Error('Standing requires a valid clearance validator');
    this.library = library;
    this.isMoving = isMoving;
    this.isSceneMoving = isSceneMoving;
    this.lastSceneMoving = false;
    this.hasToken = hasToken;
    this.getTokens = getTokens;
    this.canHandleWeapon = canHandleWeapon;
    this.getLocationId = getLocationId;
    this.standingClearance = standingClearance;
    this.active = false;
    this.activeToken = null;
    this.turn = 0;
    this.states = new Map();
    this.drawnWeapons = new Map();
    this.weaponCombatants = new Set();
    this.restoredWeaponTokens = [];
    this.histories = new Map();
    this.rollScopes = new WeakSet();
    this.moves = new Map();
    this.pendingActions = new Map();
    this.committingActions = new Map();
    this.actionRequests = new ActionRequestQueue({
      isReady: (token) => !this.isActorBusy(token),
    });
    this.persistenceRequests = new ActionRequestQueue({ isReady: () => !this.library.isSaving });
    this.listeners = new Set();
    this.pending = null;
    this.committing = null;
    this.effects = [];
    this.pendingSpell = null;
    this.targeting = null;
    this.tracker = null;
    this.trackerNotice = null;
  }

  get pending() {
    return this._exclusivePending || this.pendingActions?.values().next().value || null;
  }

  set pending(ticket) {
    this._exclusivePending = ticket;
  }

  get committing() {
    return this._exclusiveCommitting || this.committingActions?.values().next().value || null;
  }

  set committing(ticket) {
    this._exclusiveCommitting = ticket;
  }

  isActionPending(ticket) {
    return (
      !!ticket &&
      (this._exclusivePending === ticket || this.pendingActions.get(ticket.token) === ticket)
    );
  }

  isActionCommitting(ticket) {
    return (
      !!ticket &&
      (this._exclusiveCommitting === ticket || this.committingActions.get(ticket.token) === ticket)
    );
  }

  isActionBusy(token) {
    if (this.library.isSaving || this._exclusivePending || this._exclusiveCommitting) return true;
    return this.active
      ? !!this.pending || !!this.committing
      : this.pendingActions.has(token) || this.committingActions.has(token);
  }

  isActorBusy(token) {
    const defence = pendingBladeDefence(this);
    if (defence && defence.visual.resolution.targetId !== token.id) return true;
    if (this.isActionBusy(token)) return true;
    if (this.active) return this.moves.size > 0 || this.isSceneMoving() || this.isMoving(token);
    return this.isMoving(token) || [...this.moves.values()].some((move) => move.token === token);
  }

  runWhenReady(token, operation) {
    if (
      !this.actionRequests.disposed &&
      !this.actionRequests.has(token) &&
      !this.isActorBusy(token)
    ) {
      if (!this.hasToken(token)) throw new Error('The queued creature is no longer on the board');
      if (token.characterSheetId) this._character(token);
      return operation();
    }
    return this.actionRequests.enqueue(token, () => {
      if (!this.hasToken(token)) throw new Error('The queued creature is no longer on the board');
      if (token.characterSheetId) this._character(token);
      return operation();
    });
  }

  dispose() {
    this.actionRequests.dispose();
    this.persistenceRequests.dispose();
    this.listeners.clear();
  }

  _reserveAction(ticket) {
    if (this.active) this.pending = ticket;
    else this.pendingActions.set(ticket.token, ticket);
  }

  // -- Manual turns --
  snapshot(options) {
    return snapshotCombat(this, options);
  }

  restore(data, tokens) {
    if (this.pending || this.committing || this.moves.size)
      throw new Error('Finish pending work before restoring combat');
    const restored = restoreCombat(data, tokens, this.library);
    Object.assign(this, restored, { trackerNotice: null });
    this.restoredWeaponTokens = tokens;
    for (const token of tokens) if (this.hasToken(token)) this.syncWeaponEquipment(token);
    this._publish();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  startTurn(token) {
    if (this.tracker?.phase === 'initiative')
      throw new Error('Finish rolling initiative before starting a turn');
    return this._startTurn(token);
  }

  _startTurn(token, advance = null) {
    this._character(token);
    this._assertSettled();
    if (this.isMoving(token)) throw new Error('Finish movement before starting this turn');
    if (this.activeToken) throw new Error('End the current turn before starting another');
    return this._advanceTurn(token, 'start', this.turn + 1, (session) => {
      session.active = true;
      session.activeToken = token;
      session.turn++;
      if (session.tracker) {
        session.tracker = turnOrderAfterStart(session.tracker, token, advance);
        session.trackerNotice = null;
      }
      for (const previous of session.states.values()) {
        previous.customTurnUses = Object.fromEntries(
          Object.entries(previous.customTurnUses).filter(([id]) => id.startsWith('npc:'))
        );
        previous.undo = [];
        previous.spellsCast = [];
      }
      const state = session._state(token);
      Object.assign(state, {
        actions: 1,
        restrictedActions: 0,
        bonusActions: 1,
        reactions: 1,
        attacksRemaining: 0,
        movementSpent: 0,
        movementBonus: 0,
        dashes: 0,
        attackActionTaken: false,
        readied: false,
        spellsCast: [],
        customTurnUses: {},
        actionSurgeUsed: false,
        bonusAttacksRemaining: 0,
      });
    });
  }

  endTurn() {
    if (!this.activeToken) throw new Error('No turn is active');
    this._assertSettled();
    return this._continueTurnOrder(this._endActiveTurn());
  }

  _endActiveTurn() {
    return this._advanceTurn(this.activeToken, 'end', this.turn, (session) => {
      const released = session._releaseAttackSeries(session.activeToken);
      session.activeToken = null;
      return released;
    });
  }

  _advanceTurn(token, phase, nextTurn, advance) {
    const expiredConcentration = this.effects.find(
      (effect) =>
        effect.concentrationSpellId &&
        effect.casterTokenId === token.id &&
        effect.expiry === phase &&
        effect.remainingTurns === 1 &&
        nextTurn > effect.createdTurn &&
        nextTurn > effect.lastTickTurn &&
        this.library.get(effect.characterId).concentration === effect.concentrationSpellId
    );
    const apply = (_, session = this) => {
      const result = advance(session);
      syncWeaponEncounter(session, session.weaponTokens());
      advanceTargetingEffects(session, token, phase);
      return result;
    };
    const npcTurnReset =
      phase === 'start' &&
      this.library.rest
        .status(token.characterSheetId)
        .resources.some(
          (entry) => entry.reset === 'turn' && entry.id.startsWith('npc:') && entry.used > 0
        );
    if (!expiredConcentration && !npcTurnReset) {
      const result = apply();
      this._publish();
      return result;
    }
    const ticket = Object.freeze({
      token,
      characterId: expiredConcentration?.characterId ?? token.characterSheetId,
      effectExpiry: true,
    });
    this.pending = ticket;
    let managed = false;
    try {
      const persisted = this._persistWithScene(
        () =>
          npcTurnReset
            ? this.library.actions.resetNpcTurn(token.characterSheetId, !!expiredConcentration)
            : this.library.endConcentration(expiredConcentration.characterId),
        apply
      );
      managed = true;
      return this._afterPersistence(ticket, persisted, apply);
    } finally {
      if (!managed) this._releasePersistence(ticket);
    }
  }

  endCombat() {
    this._assertSettled();
    const released = this._releaseAttackSeries(this.activeToken);
    this.active = false;
    this.activeToken = null;
    this.tracker = null;
    this.trackerNotice = null;
    this.states.clear();
    this._publish();
    return released;
  }

  // -- Initiative turn order --
  startCombat(tokens) {
    this._assertSettled();
    if (this.tracker) throw new Error('This combat already has a turn order');
    if (this.activeToken) throw new Error('End the current turn before setting up a turn order');
    for (const token of tokens) this._character(token);
    this.tracker = createTurnOrder(tokens);
    this.active = true;
    this.trackerNotice = null;
    this._publish();
  }

  addCombatants(tokens) {
    const tracker = this._turnOrder();
    for (const token of tokens) this._character(token);
    this.tracker = addToTurnOrder(tracker, tokens);
    this._publish();
  }

  removeCombatant(token) {
    const tracker = this._turnOrder();
    if (this.activeToken === token)
      throw new Error("End this creature's turn before removing it from the turn order");
    this.tracker = removeFromTurnOrder(tracker, token);
    this._publish();
  }

  setInitiative(token, initiative) {
    const tracker = this._turnOrder();
    this.tracker = setTurnOrderInitiative(
      tracker,
      token,
      initiative,
      this.initiativeRequest(token).modifier
    );
    this._publish();
  }

  moveTiedCombatant(token, direction) {
    this.tracker = moveTiedEntry(this._turnOrder(), token, direction);
    this._publish();
  }

  initiativeRequest(token) {
    return initiativeRoll(this.library, this._character(token).id);
  }

  isAwaitingInitiative(token) {
    return isAwaitingInitiative(this.tracker, token);
  }

  recordInitiative(scope, roll) {
    const entry = this._appendRoll(scope, roll);
    const total = roll.rollResult?.total;
    const applied =
      isAwaitingInitiative(this.tracker, scope.token) &&
      Number.isSafeInteger(total) &&
      Math.abs(total) <= INITIATIVE_LIMIT;
    if (applied)
      this.tracker = setTurnOrderInitiative(
        this.tracker,
        scope.token,
        total,
        this.initiativeRequest(scope.token).modifier
      );
    this._publish();
    return { ...entry, initiativeApplied: applied };
  }

  beginTurns() {
    if (!readyToBegin(this.tracker)) return null;
    this._assertSettled();
    this.tracker = beginTurnOrder(this.tracker);
    return this._continueTurnOrder(null);
  }

  nextTurn() {
    const tracker = this._turnOrder();
    if (tracker.phase === 'initiative') {
      if (!readyToBegin(tracker))
        throw new Error('Every combatant needs an initiative value before turns begin');
      return this.beginTurns();
    }
    if (this.activeToken) return this.endTurn();
    const next = nextCombatant(tracker, (token) => this._canTakeTurn(token));
    if (!next) throw new Error('No combatant in the turn order can take a turn');
    return this._startTurn(next.token, next);
  }

  jumpToTurn(token) {
    if (this._turnOrder().phase !== 'turns')
      throw new Error('Finish rolling initiative before starting a turn');
    if (this.activeToken === token) throw new Error('This creature is already taking its turn');
    this._character(token);
    if (!this.activeToken) return this._startTurn(token);
    if (queuedAttacks(this, this.activeToken).length)
      throw new Error("Play or finish the active creature's queued attacks first");
    this._assertSettled();
    const ended = this._endActiveTurn();
    return typeof ended?.then === 'function'
      ? ended.then(() => this._startTurn(token))
      : this._startTurn(token);
  }

  turnOrderStatus() {
    const tracker = this.tracker;
    if (!tracker) return null;
    const characters = new Map(
      tracker.entries.map(({ token }) => [token, this._trackedCharacter(token)])
    );
    const canAct = (token) => canTakeTurn(characters.get(token));
    const next = tracker.phase === 'turns' ? nextCombatant(tracker, canAct) : null;
    return {
      phase: tracker.phase,
      round: tracker.round,
      ready: readyToBegin(tracker),
      notice: this.trackerNotice,
      next: next?.token ?? null,
      entries: tracker.entries.map(({ token, initiative, modifier }) => ({
        token,
        initiative,
        modifier,
        current: this.activeToken === token,
        skipped: initiative !== null && !canAct(token),
        downed: characters.get(token)?.hp.current === 0,
      })),
    };
  }

  _continueTurnOrder(result) {
    if (this.tracker?.phase !== 'turns') return result;
    const advance = (value) => {
      const next = nextCombatant(this.tracker, (token) => this._canTakeTurn(token));
      if (!next)
        return this._noteTurnOrder(
          new Error('No combatant in the turn order can take a turn'),
          value
        );
      let started;
      try {
        started = this._startTurn(next.token, next);
      } catch (error) {
        return this._noteTurnOrder(error, value);
      }
      return typeof started?.then === 'function'
        ? started.then(
            () => value,
            (error) => this._noteTurnOrder(error, value)
          )
        : value;
    };
    return typeof result?.then === 'function' ? result.then(advance) : advance(result);
  }

  _noteTurnOrder(error, value) {
    this.trackerNotice = `The next turn did not start: ${error.message}`;
    GameErrors.gameState(error, { component: 'CombatSession', operation: 'advanceTurnOrder' });
    this._publish();
    return value;
  }

  _turnOrder() {
    if (!this.tracker) throw new Error('Start combat with a turn order first');
    return this.tracker;
  }

  _canTakeTurn(token) {
    return canTakeTurn(this._trackedCharacter(token));
  }

  _trackedCharacter(token) {
    if (!this.hasToken(token) || !token.characterSheetId) return null;
    try {
      return this.library.get(token.characterSheetId);
    } catch {
      return null;
    }
  }

  weaponTokens() {
    const tracked = this.tracker?.entries.map(({ token }) => token) ?? [];
    return [
      ...new Set([
        ...this.getTokens(),
        ...this.restoredWeaponTokens,
        ...this.states.keys(),
        ...tracked,
      ]),
    ];
  }

  weaponCarry(token, character = this._character(token)) {
    const drawn = drawnWeapon(this, token, character);
    return drawn ? { ...drawn, drawn: true } : shownWeapon(character, this.library.catalog);
  }

  syncWeaponEquipment(token) {
    if (this.drawnWeapons.has(token.id) && !drawnWeapon(this, token, this._character(token))) {
      this.drawnWeapons.delete(token.id);
    }
  }

  weaponCarryAvailability(token, draw, itemId) {
    return weaponCarryAvailability(
      this,
      token,
      draw,
      this._character(token),
      queuedAttacks(this, token).length,
      itemId
    );
  }

  setWeaponDrawn(token, draw, itemId) {
    if (typeof draw !== 'boolean') throw new Error('Choose Draw weapon or Stow weapon');
    const availability = this.weaponCarryAvailability(token, draw, itemId);
    if (!availability.allowed)
      throw Object.assign(new Error(availability.reason), { code: availability.code, status: 422 });
    this._state(token);
    if (draw)
      this.drawnWeapons.set(token.id, {
        characterId: token.characterSheetId,
        itemId: itemId ?? this.weaponCarry(token).itemId,
      });
    else this.drawnWeapons.delete(token.id);
    this._publish();
  }

  weaponAttackBlockReason(token, itemId, character = this._character(token)) {
    return weaponAttackBlockReason(
      character,
      this.library.catalog,
      itemId,
      drawnWeapon(this, token, character)?.itemId
    );
  }

  status(token, travelMode = getTokenMovementBudgetMode(token), characterSnapshot = null) {
    const character = this._characterFor(token, characterSnapshot);
    // Inspecting a new actor must not add a combat record to the next checkpoint.
    const state = this.states.get(token) ?? createInitialCombatState();
    const speed = movementSpeed(character, travelMode);
    const total = Math.max(0, speed * (1 + state.dashes) + state.movementBonus);
    const isTurn = this.active && this.activeToken === token;
    const moving = this.isMoving(token) || (this.active && this.isSceneMoving());
    return {
      active: this.active,
      isTurn,
      turn: this.turn,
      downed: character.hp.current === 0,
      actions: state.actions,
      restrictedActions: state.restrictedActions,
      bonusActions: state.bonusActions,
      reactions: state.reactions,
      attacksRemaining: state.attacksRemaining,
      queuedAttacks: queuedAttacks(this, token).length,
      attacksAvailable:
        isTurn && !this.library.rules.cannotTakeActions(character)
          ? state.attacksRemaining +
            state.actions *
              attacksPerAction(
                character,
                this.library.actions.snapshot(character).attackCountOverride
              )
          : 0,
      bonusAttacksRemaining: state.bonusAttacksRemaining,
      customTurnUses: { ...state.customTurnUses },
      recent: state.recent.map((entry) => ({ ...entry })),
      movement: {
        base: speed,
        total,
        spent: state.movementSpent,
        remaining:
          isTurn && !this.library.rules.movementImpaired(character)
            ? remainingMovementFeet(total, state.movementSpent)
            : 0,
      },
      busy: this.isActorBusy(token) || moving,
      canUndo:
        state.undo.length > 0 &&
        !state.undo.at(-1).defenceFinalized &&
        (!this.pendingSpell || this._canUndoPendingSpell(token, state.undo.at(-1).sequence)) &&
        !this.isActorBusy(token) &&
        !moving,
    };
  }

  effectiveArmorClass(token) {
    return effectiveArmorClass(this.library, token, this.effects);
  }

  defenceArmorBonus(token) {
    return defenceArmorBonus(token, this.effects);
  }

  hasPendingDefence() {
    return pendingBladeDefence(this) !== null;
  }

  // -- Selected-character session history --
  history(token, filter = 'all', characterSnapshot = null) {
    if (!['all', 'turn'].includes(filter)) throw new Error('Choose All rolls or This turn');
    const character = this._characterFor(token, characterSnapshot);
    const entries = this.histories.get(character.id) || [];
    return entries
      .filter((entry) => filter === 'all' || (this.active && entry.turn === this.turn))
      .map((entry) => ({
        ...entry,
        ...(entry.rollResult ? { rollResult: { ...entry.rollResult } } : {}),
        followups: entry.followups.map((roll) => ({ ...roll })),
      }));
  }

  historyEntry(token, sequence) {
    const character = this._character(token);
    const entry = this.histories.get(character.id)?.find((item) => item.sequence === sequence);
    if (!entry) throw new Error('The original use is no longer in this character history');
    return {
      ...entry,
      ...(entry.rollResult ? { rollResult: { ...entry.rollResult } } : {}),
      followups: entry.followups.map((roll) => ({ ...roll })),
    };
  }

  attackDamage(token) {
    return availableAttackDamage(this, token);
  }

  attackRolls(token, visibleTargets = null) {
    const visible = (id) => !visibleTargets || visibleTargets.has(id);
    return turnAttacks(this, token).map((entry) => {
      const targets = entry.targetingSelection?.targets ?? [];
      const first = targets[0];
      const separate = entry.targetRolls?.length > 0;
      const rolls = (
        separate
          ? entry.targetRolls
          : [{ tokenId: first?.tokenId, text: entry.rollText, summary: entry.rollResult }]
      ).map(({ tokenId, text, summary }) => {
        const showTarget = separate
          ? visible(tokenId)
          : targets.every(({ tokenId }) => visible(tokenId));
        const name =
          targets.length > 1 &&
          showTarget &&
          targets.find((target) => target.tokenId === tokenId)?.name;
        const breakdown = summary?.breakdown ?? (showTarget ? text : '');
        return {
          ...(summary ? { total: summary.total } : {}),
          breakdown: (name && breakdown ? `${name}: ${breakdown}` : breakdown).slice(0, 10000),
        };
      });
      const result = entry.defenceCancelled ? null : entry.visual?.resolution?.result;
      return {
        sequence: entry.sequence,
        label: (targets.length === 1 && first.name && visible(first.tokenId)
          ? `${entry.label} vs ${first.name}`
          : entry.label
        ).slice(0, 10000),
        rolls,
        ...(first && visible(first.tokenId) ? { targetId: first.tokenId } : {}),
        ...(result ? { result } : {}),
      };
    });
  }

  hitDamage(token) {
    return hitDamageView(this, token);
  }

  hasHitDamage(token) {
    return releasedAttacks(this, token).attacked.some(
      (entry) => !entry.undone && isConfirmedHit(entry)
    );
  }

  bonusDamageRequest(token, sequence, bonus) {
    const hit = this.historyEntry(token, sequence);
    if (hit.attackSeries?.tokenId !== token.id || hit.undone || !isConfirmedHit(hit))
      throw new Error('Add extra damage only to a confirmed hit');
    if (!isManualBonusDamage(bonus)) throw new Error('Enter an effect name and valid damage dice');
    return { label: bonus.label.trim(), expression: bonus.expression.trim() };
  }

  attackDamageRequest(token, sequence, part) {
    const entry = this.historyEntry(token, sequence);
    const roll =
      entry.attackSeries?.tokenId === token.id && !entry.undone && attackDamagePart(entry, part);
    if (!roll || attackDamageWasRolled(this.histories.get(entry.characterId), entry, part))
      throw new Error('No damage roll is available for this confirmed hit');
    return roll;
  }

  followupDamageRequest(token, sequence, part) {
    const entry = this.historyEntry(token, sequence);
    const roll = postActionRolls(entry, this.library.ruleset).find((roll) => roll.part === part);
    if (
      !roll ||
      this.histories
        .get(entry.characterId)
        .some((result) => result.parentSequence === sequence && result.parentPart === part)
    )
      throw new Error('No damage roll is available for this follow-up');
    return { label: roll.label, expression: roll.expression };
  }

  captureRoll(token) {
    if (this.active && this.library.isSaving)
      throw new Error('Finish saving character changes before rolling');
    const character = this._character(token);
    const scope = Object.freeze({
      characterId: character.id,
      characterName: character.name,
      turn: this.active ? this.turn : null,
      token,
    });
    this.rollScopes.add(scope);
    return scope;
  }

  recordRoll(scope, roll) {
    const entry = this._appendRoll(scope, roll);
    this._publish();
    return entry;
  }

  _appendRoll(scope, roll, sequence = globalThis.crypto.randomUUID()) {
    if (!this.rollScopes.has(scope)) throw new Error('This roll context is no longer available');
    if (
      !roll ||
      typeof roll !== 'object' ||
      Object.keys(roll).some(
        (key) =>
          ![
            'label',
            'expression',
            'rollText',
            'parentSequence',
            'parentPart',
            'bonusDamage',
            'rollResult',
            'spellSaveFor',
          ].includes(key)
      ) ||
      ['label', 'expression', 'rollText'].some(
        (key) => typeof roll[key] !== 'string' || !roll[key].length || roll[key].length > 10000
      ) ||
      (roll.parentSequence !== undefined && typeof roll.parentSequence !== 'string') ||
      (roll.spellSaveFor !== undefined && roll.spellSaveFor !== this.pendingSpell?.sequence) ||
      (roll.bonusDamage !== undefined &&
        (roll.bonusDamage !== true ||
          !roll.parentSequence ||
          roll.parentPart !== undefined ||
          !isManualBonusDamage({ label: roll.label, expression: roll.expression }))) ||
      (roll.parentPart !== undefined &&
        (!Number.isInteger(roll.parentPart) || roll.parentPart < 0 || !roll.parentSequence))
    ) {
      throw new Error('The roll history entry has invalid fields');
    }
    const summary = roll.rollResult == null ? null : copyRollSummary(roll.rollResult);
    this.library.get(scope.characterId);
    const entries = this.histories.get(scope.characterId) || [];
    const parent = roll.parentSequence
      ? entries.find((entry) => entry.sequence === roll.parentSequence)
      : null;
    if (roll.parentSequence && !parent) {
      throw new Error('The original use is no longer in this character history');
    }
    if (roll.bonusDamage && (parent.undone || !isConfirmedHit(parent)))
      throw new Error('That confirmed hit is no longer available for extra damage');
    if (roll.parentPart !== undefined) {
      const request = parent?.attackSeries
        ? !parent.undone &&
          !attackDamageWasRolled(entries, parent, roll.parentPart) &&
          attackDamagePart(parent, roll.parentPart)
        : parent?.type === 'use' && parent.followups[roll.parentPart];
      if (!request || request.expression !== roll.expression)
        throw new Error('The original follow-up roll is no longer available');
    }
    const entry = {
      ...roll,
      characterId: scope.characterId,
      characterName: scope.characterName,
      turn: scope.turn,
      type: 'roll',
      sequence,
      followups: [],
      ...(summary ? { rollResult: summary } : {}),
    };
    this.rollScopes.delete(scope);
    if (!this.histories.has(scope.characterId)) this.histories.set(scope.characterId, entries);
    entries.unshift(entry);
    return { ...entry };
  }

  // -- Action reservations --
  _actionOptions(token, choices = {}, snapshot = null) {
    const actions = characterActionOptions(
      this.library,
      token,
      defensiveChoices(this, token, choices),
      snapshot
    );
    const character = snapshot?.character ?? this.library.get(token.characterSheetId);
    const movable = this.effects.filter(
      (effect) =>
        effect.movement &&
        effect.casterTokenId === token.id &&
        effect.characterId === character.id &&
        (!this.active || !effect.movement.laterTurnsOnly || this.turn > effect.createdTurn) &&
        (!effect.concentrationSpellId || character.concentration === effect.concentrationSpellId) &&
        character.spells.some(
          (spell) => spell.id === effect.sourceSpellId && spell.entryId === effect.sourceId
        )
    );
    if (!movable.length || !this.targeting) return defensiveActions(this, token, actions);
    const { tileSize } = this.targeting.board();
    return defensiveActions(this, token, [
      ...actions,
      ...movable.map((effect) => effectMoveAction(effect, tileSize)),
    ]);
  }

  availableActions(token, choices = {}, { includeQueued = false, snapshot = null } = {}) {
    const resolved =
      snapshot === null
        ? null
        : {
            ...snapshot,
            movementCharacter: this._characterFor(token, snapshot.character),
          };
    if (resolved === null) this._character(token);
    this.targeting?.beginQuery();
    return this._actionOptions(token, choices, resolved).filter((action) =>
      this._available(token, action, includeQueued, includeQueued, resolved)
    );
  }

  prepareAction(token, actionId, choice = {}) {
    const character = this._character(token);
    if (this.isActionBusy(token))
      throw new Error('Finish the current action or character save first');
    if (
      !choice ||
      typeof choice !== 'object' ||
      Object.keys(choice).some((key) => !['slotLevel', 'amount', 'variant'].includes(key))
    )
      throw new Error('Unsupported action choice');
    this.targeting?.beginQuery();
    const action = this._actionOptions(token, { [actionId]: choice }).find(
      (entry) => entry.id === actionId
    );
    if (!action) throw new Error('Unknown character action');
    const carryReason = this.weaponAttackBlockReason(token, action.itemId, character);
    if (carryReason)
      throw Object.assign(new Error(carryReason), { code: 'weapon-not-drawn', status: 422 });
    this.targeting?.beginQuery();
    if (!this._available(token, action))
      throw new Error('That action is unavailable or its cost is spent');
    const ticket = Object.freeze({
      id: globalThis.crypto.randomUUID(),
      token,
      tokenId: token.id,
      action,
      characterId: character.id,
      characterName: character.name,
      classId: character.classId,
      level: character.level,
      turn: this.turn,
      attackCount:
        action.cost === 'attack'
          ? attacksPerAction(
              character,
              this.library.actions.snapshot(character.id).attackCountOverride
            )
          : null,
      choice: { ...choice, ...(action.kind === 'spell' ? { slotLevel: action.slotLevel } : {}) },
    });
    this._reserveAction(ticket);
    this._publish();
    return ticket;
  }

  _currentAction(ticket) {
    const character = this._character(ticket.token);
    this.targeting?.beginQuery();
    const action = this._actionOptions(ticket.token, {
      [ticket.action.id]: ticket.choice,
    }).find((entry) => entry.id === ticket.action.id);
    const attackCount =
      action?.cost === 'attack'
        ? attacksPerAction(
            character,
            this.library.actions.snapshot(character.id).attackCountOverride
          )
        : null;
    if (
      ticket.tokenId !== ticket.token.id ||
      character.id !== ticket.characterId ||
      character.classId !== ticket.classId ||
      character.level !== ticket.level ||
      ticket.turn !== this.turn ||
      ticket.attackCount !== attackCount ||
      !sameJsonValue(action, ticket.action)
    )
      throw new Error(
        'The character or action changed while resolving the use; no costs were spent'
      );
    return { character, action, attackCount };
  }

  changeSpellLevel(ticket, slotLevel) {
    if (!ticket.action.usesSlot) throw new Error('Cantrips do not use spell slot levels');
    return this.changeSpellChoices(ticket, { ...ticket.choice, slotLevel });
  }

  changeSpellChoices(ticket, choice) {
    if (this.library.isSaving && this.isActionPending(ticket) && !this.isActionCommitting(ticket))
      return this.persistenceRequests.enqueue(ticket.token, () =>
        this.changeSpellChoices(ticket, choice)
      );
    if (!this.isActionPending(ticket) || this.isActionCommitting(ticket) || this.library.isSaving)
      throw new Error('This spell reservation is no longer available to change');
    const { action } = this._currentAction(ticket);
    if (
      action.kind !== 'spell' ||
      !choice ||
      typeof choice !== 'object' ||
      Array.isArray(choice) ||
      Object.keys(choice).some((key) => !['slotLevel', 'amount', 'variant'].includes(key)) ||
      (action.usesSlot &&
        (!Number.isInteger(choice.slotLevel) || !action.slotLevels.includes(choice.slotLevel)))
    )
      throw new Error('Choose an available spell slot level');
    const updated = this._actionOptions(ticket.token, {
      [action.id]: choice,
    }).find((entry) => entry.id === action.id);
    this.targeting?.beginQuery();
    if (!updated || !this._available(ticket.token, updated, true))
      throw new Error('The selected spell slot or action is no longer available');
    const revised = Object.freeze({ ...ticket, action: updated, choice: { ...choice } });
    if (this.pendingActions.get(ticket.token) === ticket)
      this.pendingActions.set(ticket.token, revised);
    else this.pending = revised;
    return revised;
  }

  commitAction(
    ticket,
    rollText = '',
    rollResult = null,
    targetingSelection = null,
    targetRolls = [],
    { queueAttack = false } = {}
  ) {
    if (!this.isActionPending(ticket))
      throw new Error('This action reservation is no longer active');
    if (this.isActionCommitting(ticket)) throw new Error('This use is already being saved');
    if (this.library.isSaving)
      return this.persistenceRequests.enqueue(ticket.token, () =>
        this.commitAction(ticket, rollText, rollResult, targetingSelection, targetRolls, {
          queueAttack,
        })
      );
    let managed = false;
    try {
      const summary = rollResult === null ? null : copyRollSummary(rollResult);
      const { character, action, attackCount } = this._currentAction(ticket);
      if (action.npcRecharge && (!summary || summary.total < 1 || summary.total > 6))
        throw new Error('Complete the actual d6 recharge roll before saving the check');
      if (action.targeting?.flightGrant && !this.targeting)
        throw new Error('Fly requires confirmed targets from the board targeting service');
      if (action.targeting?.sizeChange && !this.targeting)
        throw new Error('Size changes require confirmed targets from the board targeting service');
      this.targeting?.beginQuery();
      if (!this._available(ticket.token, action, true))
        throw new Error('The action cost is no longer available');
      const selected =
        action.targeting && this.targeting
          ? this.targeting.validate(ticket.token, action, targetingSelection)
          : targetingSelection;
      if (typeof rollText !== 'string' || rollText.length > 10000)
        throw new Error('The action roll text is invalid');
      if (selected) validateTargetingRecord(selected);
      const completedTargetRolls = validateTargetRolls(targetRolls, selected);
      const state = this._state(ticket.token);
      const before = this._actionSnapshot(state);
      const sequence = globalThis.crypto.randomUUID();
      const placement = this.targeting?.effectPlacement?.() ?? null;
      const plannedEffect = actionTargetingEffect(
        this,
        ticket.token,
        action,
        selected,
        sequence,
        placement
      );
      const replacesConcentration = action.kind === 'spell' && action.spellConcentration;
      const replaces = (effect) =>
        (replacesConcentration &&
          effect.characterId === character.id &&
          effect.concentrationSpellId) ||
        (action.kind === 'spell' &&
          action.targeting?.replacePrevious &&
          effect.casterTokenId === ticket.token.id &&
          effect.sourceId === action.spellEntryId);
      const replacedEffects = this.effects
        .filter(replaces)
        .map((effect) => JSON.parse(JSON.stringify(effect)));
      const apply = (receipt, session = this) => {
        if (session !== this) {
          this._currentAction(ticket);
          if (
            this.library.rules.cannotTakeActions(this._character(ticket.token)) ||
            this.isMoving(ticket.token) ||
            this.isSceneMoving()
          )
            throw new Error('The caster can no longer perform this use; no costs were spent');
          if (action.targeting && this.targeting)
            this.targeting.validate(ticket.token, action, selected);
        }
        const state = session._state(ticket.token);
        if (session.active) {
          if (action.cost === 'attack') {
            if (state.attacksRemaining === 0) {
              session._spendMainAction(state, action);
              state.attacksRemaining = attackCount;
            }
            state.attacksRemaining--;
            state.attackActionTaken = true;
          } else if (action.cost === 'action') session._spendMainAction(state, action);
          else if (action.cost === 'bonus') state.bonusActions--;
          else if (action.cost === 'reaction') state.reactions--;
          else if (action.cost === 'bonus-attack') state.bonusAttacksRemaining--;
          if (action.effect === 'dash') {
            state.dashes++;
          }
          if (action.effect === 'ready') state.readied = true;
          if (action.effect === 'extra-action') {
            state.actions++;
            if (session.library.rules.surgeRestricted) state.restrictedActions++;
            state.actionSurgeUsed = true;
          }
          if (action.effect === 'bonus-attacks') state.bonusAttacksRemaining += action.bonusAttacks;
          if (action.kind === 'spell' || action.isSpell) {
            state.spellsCast.push({
              cost: action.cost,
              level: action.spellLevel,
              usesSlot: action.usesSlot === true,
            });
          }
          if (action.customId && action.reset === 'turn' && action.maximum !== null) {
            state.customTurnUses[action.customId] =
              (state.customTurnUses[action.customId] || 0) + 1;
          }
          if (action.npcOwnTurnLimit)
            state.customTurnUses[action.id] = (state.customTurnUses[action.id] || 0) + 1;
          if (action.resourceId && action.resourceId.startsWith('npc:'))
            state.customTurnUses[`${action.resourceId}-recharge`] = 1;
        }
        const result = {
          ...action,
          characterId: character.id,
          characterName: ticket.characterName,
          type: 'use',
          sequence,
          turn: session.active ? session.turn : null,
          rollText,
          ...(summary ? { rollResult: summary } : {}),
          ...(selected ? { targetingSelection: selected } : {}),
          ...(completedTargetRolls.length ? { targetRolls: completedTargetRolls } : {}),
        };
        const darts = missileDamageRolls(result, session.library.ruleset);
        if (darts.length)
          result.followups = darts.map(({ label, expression }) => ({ label, expression }));
        const previousVisual = session.histories
          .get(character.id)
          ?.find((entry) => entry.type === 'use' && !entry.undone && entry.visual)?.visual;
        let visual = combatVisualForUse(
          result,
          character,
          session.library.catalog,
          previousVisual,
          drawnWeapon(session, ticket.token, character)?.style
        );
        if (supportsPairedAttack(visual) && this.targeting?.getAttackTarget) {
          const targetId = selected?.targets?.[0]?.tokenId;
          const target = targetId ? this.targeting.getAttackTarget(targetId) : null;
          const resolved = resolveMeleeAttack({
            action: result,
            visual,
            library: session.library,
            actor: ticket.token,
            target,
            getDefenderCarry: (token, record) => session.weaponCarry(token, record),
            reactionsRemaining: target && session.active ? session._state(target).reactions : 1,
            readied: !!(target && session.active && session._state(target).readied),
            effects: session.effects,
          });
          if (resolved) {
            const { defencePending, ...presentation } = resolved;
            visual = { ...visual, ...presentation };
            if (defencePending) result.attackTokenId = ticket.token.id;
          }
        }
        const spell =
          action.kind === 'spell' && selected
            ? planSpellImpact(
                session,
                ticket.token,
                result,
                this.targeting?.spellImpactPlacement?.(ticket.token, selected, placement) ??
                  placement,
                visual
              )
            : null;
        if (spell?.pending) {
          if (session.pendingSpell)
            throw new Error('Resolve the pending spell saves before casting again');
          session.pendingSpell = spell.pending;
          result.visualDeferred = true;
        } else if (spell?.visual) visual = { ...visual, spellImpact: spell.visual };
        if (visual) result.visual = visual;
        if (
          session.activeToken === ticket.token &&
          action.roll?.attack === true &&
          action.cost !== 'reaction' &&
          (queuedAttacks(session, ticket.token).length ||
            (queueAttack && selected && !selected.manual && selected.targets.length > 0))
        ) {
          result.attackSeries = newAttackSeriesMarker(ticket.token);
          result.visualDeferred = true;
        }
        session.effects = session.effects.filter((effect) => !replaces(effect));
        if (action.kind === 'spell-effect') {
          session.effects = session.effects.map((effect) => {
            if (effect.id !== action.spellEffectId) return effect;
            const destination = placement
              ? { locationId: placement.locationId, mapId: placement.mapId }
              : {};
            return effect.kind === 'point'
              ? {
                  ...effect,
                  ...destination,
                  origin: JSON.parse(JSON.stringify(placement?.origin ?? selected.origin)),
                }
              : {
                  ...effect,
                  ...destination,
                  area: JSON.parse(JSON.stringify(placement?.area ?? selected.area)),
                };
          });
        } else if (plannedEffect) session.effects = [...session.effects, plannedEffect];
        if (action.defenceFor) {
          const pending = pendingBladeDefence(session);
          result.attackResponse = finalizeBladeDefence(session, ticket.token, action);
          if (pending.attackSeries && !pending.attackSeries.releasedBy)
            result.visualDeferred = true;
        }
        if (!session.histories.has(character.id)) session.histories.set(character.id, []);
        session.histories.get(character.id).unshift(result);
        state.recent.unshift(result);
        state.recent = state.recent.slice(0, 10);
        state.undo.push({
          before,
          receipt,
          sequence: result.sequence,
          characterId: character.id,
          replacedEffects,
          ...(action.kind === 'spell-effect'
            ? {
                movedEffect: {
                  before: JSON.parse(JSON.stringify(action.effectSnapshot)),
                  after: JSON.parse(
                    JSON.stringify(
                      session.effects.find((effect) => effect.id === action.spellEffectId)
                    )
                  ),
                },
              }
            : {}),
          ...(action.defenceFor ? { defenceFinalized: true } : {}),
        });
        state.undo = state.undo.slice(-10);
        return result;
      };
      const persisted = this._persistWithScene(
        () =>
          this.library.actions.consume(character.id, {
            ...(action.spellId ? { spellId: action.spellId, slotLevel: action.slotLevel } : {}),
            ...(action.resourceId
              ? { resourceId: action.resourceId, resourceCost: action.resourceCost }
              : {}),
            ...(action.additionalResourceCosts
              ? { additionalResourceCosts: action.additionalResourceCosts }
              : {}),
            ...(action.customId ? { customId: action.customId } : {}),
            ...(action.npcRecharge
              ? { npcRecharge: { resourceId: action.npcRecharge.resourceId, roll: summary.total } }
              : {}),
          }),
        apply
      );
      managed = true;
      return this._afterPersistence(ticket, persisted, apply);
    } finally {
      if (!managed) this._releasePersistence(ticket);
    }
  }

  cancelAction(ticket) {
    if (!this.isActionPending(ticket))
      throw new Error('This action reservation is no longer active');
    if (this.isActionCommitting(ticket)) throw new Error('This use is already being saved');
    if (this.pendingActions.get(ticket.token) === ticket) this.pendingActions.delete(ticket.token);
    else this.pending = null;
    this._publish();
  }

  useAction(token, actionId, choice = {}) {
    return this.commitAction(this.prepareAction(token, actionId, choice));
  }

  respondToDefence(token, actionId, choice = {}) {
    const action = this.availableActions(token, { [actionId]: choice }).find(
      (action) => action.id === actionId && action.defenceFor
    );
    if (!action) throw new Error('This defensive decision is no longer available to this creature');
    const selection = action.targeting
      ? {
          manual: false,
          targets: [
            {
              tokenId: token.id,
              count: 1,
              name: this.library.get(token.characterSheetId).name,
            },
          ],
        }
      : null;
    return this.commitAction(this.prepareAction(token, actionId, choice), '', null, selection);
  }

  resolveSpellSave(token, sequence, roll, getTarget) {
    this._character(token);
    if (this.isActionBusy(token)) throw new Error('Finish the current roll or save first');
    const request = spellSaveRoll(this, token, sequence);
    const ticket = Object.freeze({ token });
    const id = globalThis.crypto.randomUUID();
    this._reserveAction(ticket);
    let managed = false;
    try {
      const apply = (_receipt, session = this) => {
        const cast = session.pendingSpell;
        const {
          outcome,
          passed,
          cast: outstanding,
          visual,
        } = concludeSpellSave(session, token, sequence, roll.summary, getTarget);
        const entry = session._appendRoll(
          session.captureRoll(token),
          {
            label: request.label,
            expression: request.expression,
            rollText: `${roll.text} — ${
              {
                hit: 'Failed save',
                partial: 'Saved for half damage',
                evade: 'Saved; no damage',
                avoided: 'Saved; no damage',
                'immune-save': `${passed ? 'Saved' : 'Failed save'}; damage immune`,
              }[outcome]
            }`,
            rollResult: roll.summary,
            spellSaveFor: sequence,
          },
          id
        );
        session.pendingSpell = outstanding ?? null;
        if (outstanding) return { entry, pending: true };
        const history = session.histories.get(cast.casterCharacterId);
        const used = history.find((candidate) => candidate.sequence === sequence);
        const resolved = {
          ...used,
          ...(visual ? { visual: { ...used.visual, spellImpact: visual } } : {}),
          visualDeferred: !visual,
        };
        session.histories.set(
          cast.casterCharacterId,
          history.map((candidate) => (candidate === used ? resolved : candidate))
        );
        for (const state of session.states.values())
          state.recent = state.recent.map((candidate) =>
            candidate.sequence === sequence ? resolved : candidate
          );
        return { entry, casterId: cast.casterId, use: resolved };
      };
      const persisted = this._persistWithScene(() => this.library.saveCombatState?.(), apply);
      managed = true;
      return this._afterPersistence(ticket, persisted, apply);
    } finally {
      if (!managed) this._releasePersistence(ticket);
    }
  }

  _canUndoPendingSpell(token, sequence) {
    const cast = this.pendingSpell;
    return (
      cast?.casterId === token.id &&
      cast.sequence === sequence &&
      cast.targets.every(({ outcome }) => ['pending', 'immune'].includes(outcome))
    );
  }

  undoLastUse(token) {
    const character = this._character(token);
    const state = this._state(token);
    const entry = state.undo.at(-1);
    this._assertSettled({ allowPendingSpell: this._canUndoPendingSpell(token, entry?.sequence) });
    if (entry?.defenceFinalized)
      throw new Error('This exchange has finalized defensive decisions; use manual corrections');
    if (!entry || entry.characterId !== character.id)
      throw new Error('No matching action use can be undone');
    if (
      entry.movedEffect &&
      !sameJsonValue(
        this.effects.find((effect) => effect.id === entry.movedEffect.after.id),
        entry.movedEffect.after
      )
    )
      throw new Error('The moved spell effect ended or changed; its movement cannot be undone');
    if (
      state.movementSpent >
      movementSpeed(character, getTokenMovementBudgetMode(token)) * (1 + entry.before.dashes) +
        entry.before.movementBonus +
        EPSILON
    ) {
      throw new Error('That movement has already been used; make a manual adjustment instead');
    }
    const ticket = Object.freeze({ token, characterId: character.id, undo: true });
    this.pending = ticket;
    let managed = false;
    try {
      const apply = (receipt, session = this) => {
        const state = session._state(token);
        Object.assign(state, entry.before);
        state.undo.pop();
        const recent = state.recent.find((row) => row.sequence === entry.sequence);
        if (recent) {
          const undone = { ...recent, undone: true };
          for (const candidate of session.states.values())
            candidate.recent = candidate.recent.map((row) =>
              row.sequence === entry.sequence ? undone : row
            );
          const history = session.histories.get(character.id) || [];
          session.histories.set(
            character.id,
            history.map((row) => (row.sequence === entry.sequence ? undone : row))
          );
        }
        session.effects = session.effects.filter((effect) => effect.id !== entry.sequence);
        if (session.pendingSpell?.sequence === entry.sequence) session.pendingSpell = null;
        if (entry.movedEffect)
          session.effects = session.effects.map((effect) =>
            effect.id === entry.movedEffect.before.id
              ? JSON.parse(JSON.stringify(entry.movedEffect.before))
              : effect
          );
        if (entry.replacedEffects?.length)
          session.effects.push(
            ...entry.replacedEffects.map((effect) => JSON.parse(JSON.stringify(effect)))
          );
      };
      const persisted = this._persistWithScene(
        () => this.library.actions.undo(entry.receipt),
        apply
      );
      managed = true;
      return this._afterPersistence(ticket, persisted, apply);
    } finally {
      if (!managed) this._releasePersistence(ticket);
    }
  }

  _persistWithScene(operation, apply, scenePlacements = null) {
    if (!this.library.withCombatSnapshot) return operation();
    return this.library.withCombatSnapshot((engine) => {
      const histories = new Map([...this.histories].map(([id, entries]) => [id, [...entries]]));
      const bySequence = new Map(
        [...histories.values()].flat().map((entry) => [entry.sequence, entry])
      );
      const states = new Map(
        [...this.states].map(([token, state]) => [
          token,
          {
            ...state,
            ...this._actionSnapshot(state),
            recent: state.recent.map((entry) => bySequence.get(entry.sequence)),
            undo: [...state.undo],
          },
        ])
      );
      const staged = Object.assign(Object.create(Object.getPrototypeOf(this)), this, {
        library: engine,
        states,
        drawnWeapons: new Map(this.drawnWeapons),
        weaponCombatants: new Set(this.weaponCombatants),
        histories,
        listeners: new Set(),
        scenePlacements,
        effects: [...this.effects],
        _movementSnapshot: new Map(
          [...this.states].map(([token, state]) => [token, state.movementSpent])
        ),
      });
      apply(null, staged);
      return staged;
    }, operation);
  }

  _afterPersistence(ticket, persisted, apply) {
    if (typeof persisted?.then === 'function') {
      if (this.pendingActions.get(ticket.token) === ticket)
        this.committingActions.set(ticket.token, ticket);
      else this.committing = ticket;
      this._publish();
      return persisted.then(apply).finally(() => this._releasePersistence(ticket));
    }
    try {
      return apply(persisted);
    } finally {
      this._releasePersistence(ticket);
    }
  }

  _releasePersistence(ticket) {
    if (this.pendingActions.get(ticket.token) === ticket) this.pendingActions.delete(ticket.token);
    if (this.committingActions.get(ticket.token) === ticket)
      this.committingActions.delete(ticket.token);
    if (this._exclusivePending === ticket) this.pending = null;
    if (this._exclusiveCommitting === ticket) this.committing = null;
    this._publish();
  }

  finishAttackAction(token) {
    if (this.pendingSpell) throw new Error('Resolve the pending spell saving throws first');
    if (pendingBladeDefence(this))
      throw new Error('Finish the pending attack defence before ending the Attack action');
    if (this.activeToken !== token || this.pending)
      throw new Error("Finish attacks during this creature's turn");
    this._state(token).attacksRemaining = 0;
    this._publish();
  }

  finishAttackSeries(token) {
    this._assertSettled();
    const released = this._releaseAttackSeries(token);
    if (!released.length) throw new Error('There are no queued attacks for this creature');
    this._publish();
    return released;
  }

  _releaseAttackSeries(token) {
    const queue = queuedAttacks(this, token);
    if (!queue.length) return [];
    const releasedBy = queue.at(-1).sequence;
    const updates = new Map(
      queue.map((entry) => [
        entry.sequence,
        { ...entry, attackSeries: { ...entry.attackSeries, releasedBy } },
      ])
    );
    const released = (entry) => updates.get(entry.sequence) ?? entry;
    this.histories.set(
      token.characterSheetId,
      this.histories.get(token.characterSheetId).map(released)
    );
    const state = this._state(token);
    state.recent = state.recent.map(released);
    return [...updates.values()];
  }

  adjustEconomy(token, values) {
    this._assertSettled();
    this._character(token);
    const allowed = [
      'actions',
      'bonusActions',
      'reactions',
      'attacksRemaining',
      'bonusAttacksRemaining',
    ];
    if (
      !values ||
      Object.keys(values).some((key) => !allowed.includes(key)) ||
      Object.values(values).some((value) => !Number.isInteger(value) || value < 0 || value > 20)
    ) {
      throw new Error('Economy adjustments must be whole numbers from 0 to 20');
    }
    const state = this._state(token);
    Object.assign(state, values);
    if (Object.hasOwn(values, 'actions')) state.restrictedActions = 0;
    state.undo = [];
    this._publish();
  }

  _spendMainAction(state, action) {
    state.actions--;
    if (state.restrictedActions > 0 && this.library.rules.canUseSurgeAction(action)) {
      state.restrictedActions--;
    }
  }

  _actionSnapshot(state) {
    return {
      actions: state.actions,
      restrictedActions: state.restrictedActions,
      bonusActions: state.bonusActions,
      reactions: state.reactions,
      attacksRemaining: state.attacksRemaining,
      bonusAttacksRemaining: state.bonusAttacksRemaining,
      movementBonus: state.movementBonus,
      dashes: state.dashes,
      attackActionTaken: state.attackActionTaken,
      readied: state.readied,
      actionSurgeUsed: state.actionSurgeUsed,
      spellsCast: state.spellsCast.map((spell) => ({ ...spell })),
      customTurnUses: { ...state.customTurnUses },
    };
  }

  _available(token, action, ignorePending = false, includeQueued = false, snapshot = null) {
    if (this.pendingSpell) return false;
    if (
      !includeQueued &&
      (this.library.isSaving ||
        this._exclusiveCommitting ||
        (this.active ? this.committing : this.committingActions.has(token)))
    )
      return false;
    if (
      !ignorePending &&
      (this._exclusivePending || (this.active ? this.pending : this.pendingActions.has(token)))
    )
      return false;
    const character = snapshot?.movementCharacter ?? this._characterFor(token, snapshot?.character);
    if (this.library.rules.cannotTakeActions(character) && action.defenceFor?.decision !== 'pass')
      return false;
    if (action.itemId && this.weaponAttackBlockReason(token, action.itemId, character))
      return false;
    if (action.targeting && this.targeting && !this.targeting.availability(token, action).allowed)
      return false;
    if (action.spellReady === false) return false;
    if (action.npcRecharge) {
      const resource = this.library.rest
        .status(snapshot?.character ?? token.characterSheetId, snapshot ?? undefined)
        .resources.find((entry) => entry.id === action.npcRecharge.resourceId);
      if (!resource || resource.remaining > 0) return false;
    }
    for (const cost of [
      ...(action.resourceId
        ? [{ resourceId: action.resourceId, resourceCost: action.resourceCost }]
        : []),
      ...(action.additionalResourceCosts || []),
    ]) {
      const status = snapshot?.readRestStatus
        ? snapshot.readRestStatus()
        : this.library.rest.status(
            snapshot?.character ?? token.characterSheetId,
            snapshot ?? undefined
          );
      const resource = status.resources.find((entry) => entry.id === cost.resourceId);
      if (!resource || (resource.maximum !== null && resource.remaining < cost.resourceCost))
        return false;
    }
    if (action.customId && action.maximum !== null) {
      const entry = this.library.actions
        .list(snapshot?.character ?? token.characterSheetId, snapshot?.actions ?? null)
        .find((candidate) => candidate.id === action.customId);
      if (!entry || (entry.reset !== 'turn' && entry.remaining < 1)) return false;
      if (
        this.active &&
        entry.reset === 'turn' &&
        (this.states.get(token)?.customTurnUses[entry.id] || 0) >= entry.maximum
      )
        return false;
    }
    if (!this.active) return !action.requiresCombat;
    const state = this.states.get(token) ?? createInitialCombatState();
    if (action.offTurnOnly && this.activeToken === token) return false;
    if (action.npcOwnTurnLimit && (state.customTurnUses[action.id] || 0) >= action.npcOwnTurnLimit)
      return false;
    if (action.ownTurnOnly && this.activeToken !== token) return false;
    if (action.oncePerTurn && state.actionSurgeUsed) return false;
    if (action.readiedRequired && !state.readied) return false;
    if (action.attackRequired && !state.attackActionTaken) return false;
    if (action.attackCompleted && state.attacksRemaining > 0) return false;
    if (
      (action.kind === 'spell' || action.isSpell) &&
      !this.library.rules.canCastSpell(action, state.spellsCast, {
        isTurn: this.activeToken === token,
      })
    )
      return false;
    if (action.cost === 'reaction') return state.reactions > 0;
    if (action.cost === 'free') return !action.ownTurnOnly || this.activeToken === token;
    if (this.activeToken !== token) return false;
    if (action.roll?.attack && queuedAttacks(this, token).length >= MAX_QUEUED_ATTACKS)
      return false;
    if (action.cost === 'attack') return state.attacksRemaining > 0 || state.actions > 0;
    if (action.cost === 'action')
      return (
        state.actions > 0 &&
        state.attacksRemaining === 0 &&
        (state.actions > state.restrictedActions || this.library.rules.canUseSurgeAction(action))
      );
    if (action.cost === 'bonus') return state.bonusActions > 0;
    if (action.cost === 'bonus-attack') return state.bonusAttacksRemaining > 0;
    return false;
  }

  // -- Committed movement --
  standingAvailability(token, characterSnapshot = null) {
    const availability = standingAvailability(this, token, characterSnapshot);
    if (!availability.allowed) return availability;
    const clearance = this.standingClearance(token, this._characterFor(token, characterSnapshot));
    if (
      !clearance ||
      typeof clearance.allowed !== 'boolean' ||
      typeof clearance.reason !== 'string'
    )
      throw new Error('The standing clearance validator returned an invalid result');
    return clearance.allowed
      ? availability
      : { ...availability, allowed: false, reason: clearance.reason };
  }

  standUp(token) {
    return standUp(this, token);
  }

  slowFallAvailability(token) {
    return slowFallAvailability(this, token);
  }

  useSlowFall(token, fallId) {
    return useSlowFall(this, token, fallId);
  }

  applyFall(token, context, options = {}) {
    return applyFall(this, token, context, options);
  }

  freeMovementAllowance(
    token,
    travelMode = getTokenMovementBudgetMode(token),
    characterSnapshot = null
  ) {
    const character = this._characterFor(token, characterSnapshot);
    if (this.active || this.library.rules.movementImpaired(character)) return 0;
    return remainingMovementFeet(
      movementSpeed(character, travelMode),
      this.states.get(token)?.movementSpent ?? 0
    );
  }

  completeFreeMovement(token) {
    if (!this.active) {
      this._state(token).movementSpent = 0;
      this._publish();
    }
  }

  climbingMovementBudget(token, characterSnapshot = null) {
    const { allowanceFeet, groundAllowanceFeet, specialAllowanceFeet } = this.specialMovementBudget(
      token,
      'climb',
      characterSnapshot
    );
    return { allowanceFeet, groundAllowanceFeet, climbAllowanceFeet: specialAllowanceFeet };
  }

  specialMovementBudget(token, mode, characterSnapshot = null) {
    if (!['climb', 'swim', 'burrow'].includes(mode))
      throw new Error('Choose Climb, Swim or Burrow for a special movement budget');
    const character = this._characterFor(token, characterSnapshot);
    const state = this._state(token);
    const speeds = movementSpeeds(character);
    const special = mode === 'climb' ? speeds.climb : mode === 'swim' ? speeds.swim : speeds.burrow;
    const speed = mode === 'burrow' ? special : Math.max(speeds.ground, special);
    const allowed =
      (!this.active || this.activeToken === token) &&
      !this.library.rules.movementImpaired(character);
    const factor = this.active ? 1 + state.dashes : 1;
    const bonus = this.active ? state.movementBonus : 0;
    const remaining = (base) =>
      allowed ? remainingMovementFeet(Math.max(0, base * factor + bonus), state.movementSpent) : 0;
    return {
      allowanceFeet: mode === 'burrow' && special === 0 ? 0 : remaining(speed),
      groundAllowanceFeet: remaining(speeds.ground),
      specialAllowanceFeet: special > 0 ? remaining(special) : 0,
    };
  }

  movementAllowance(
    token,
    travelMode = getTokenMovementBudgetMode(token),
    characterSnapshot = null
  ) {
    if (!this.active || this.activeToken !== token) return 0;
    return this.status(token, travelMode, characterSnapshot).movement.remaining;
  }

  adjustMovement(token, remaining) {
    if (!this.active || this.activeToken !== token)
      throw new Error('Adjust movement for the creature taking its turn');
    this._assertSettled();
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 10000) {
      throw new Error('Remaining movement must be a number from 0 to 10000 feet');
    }
    const state = this._state(token);
    state.movementBonus =
      state.movementSpent +
      remaining -
      movementSpeed(this._character(token), getTokenMovementBudgetMode(token)) * (1 + state.dashes);
    state.undo = [];
    this._publish();
  }

  beginMovement(token, cost, travelMode = getTokenMovementBudgetMode(token)) {
    if (pendingBladeDefence(this))
      throw new Error('Finish the pending attack defence before moving');
    if (!this.active || this.activeToken !== token)
      throw new Error('Movement requires this creature to have the active turn');
    if (this.library.rules.movementImpaired(this._character(token)))
      throw new Error(
        'A creature at 0 HP or with restricted movement cannot request combat movement'
      );
    if (
      this.pending ||
      this.committing ||
      this.library.isSaving ||
      this.moves.size ||
      this.isMoving(token)
    ) {
      throw new Error('Finish the current action or movement first');
    }
    const allowance = this.movementAllowance(token, travelMode);
    return this._reserveMovement(token, cost, allowance);
  }

  beginConnectionMovement(token, cost, travelMode = getTokenMovementBudgetMode(token)) {
    if (pendingBladeDefence(this))
      throw new Error('Finish the pending attack defence before moving');
    if (this.active) return this.beginMovement(token, cost, travelMode);
    if (this.isActorBusy(token)) throw new Error('Finish this creature current action or movement');
    const character = this._character(token);
    if (this.library.rules.movementImpaired(character))
      throw new Error('This creature cannot move');
    return this._reserveMovement(token, cost, this.freeMovementAllowance(token, travelMode), true);
  }

  _reserveMovement(token, cost, allowance, free = false) {
    if (!Number.isFinite(cost) || cost < 0 || cost > allowance + EPSILON) {
      throw new Error('Not enough movement remains this turn');
    }
    const ticket = Object.freeze({
      id: globalThis.crypto.randomUUID(),
      token,
      turn: this.turn,
      cost,
      allowance,
      ...(free ? { free: true } : {}),
    });
    this._state(token).movementSpent += cost;
    this.moves.set(ticket.id, ticket);
    this._publish();
    return ticket;
  }

  finishMovement(ticket, actualCost) {
    if (this.moves.get(ticket.id) !== ticket || ticket.turn !== this.turn) {
      throw new Error('This movement reservation is no longer active');
    }
    if (!Number.isFinite(actualCost) || actualCost < 0 || actualCost > ticket.allowance + EPSILON) {
      throw new Error('Movement exceeded the original allowance of the committed route');
    }
    this._state(ticket.token).movementSpent += actualCost - ticket.cost;
    this.moves.delete(ticket.id);
    this._publish();
  }

  forget(token, { preserveTargetEffects = false } = {}) {
    this.drawnWeapons.delete(token.id);
    cancelBladeDefenceFor(this, token);
    if (this.pendingSpell?.casterId === token.id) this.pendingSpell = null;
    else if (this.pendingSpell?.targets.some(({ targetId }) => targetId === token.id)) {
      const targets = this.pendingSpell.targets.filter(({ targetId }) => targetId !== token.id);
      this.pendingSpell = targets.some(({ outcome }) => outcome === 'pending')
        ? { ...this.pendingSpell, targets }
        : null;
    }
    this.actionRequests.cancel(token);
    this.persistenceRequests.cancel(token);
    for (const [id, ticket] of this.moves) {
      if (ticket.token === token) this.moves.delete(id);
    }
    if (this.pending?.token === token) this.pending = null;
    this.pendingActions.delete(token);
    this.committingActions.delete(token);
    this.states.delete(token);
    if (this.tracker) this.tracker = removeFromTurnOrder(this.tracker, token);
    this.effects = this.effects.flatMap((effect) => {
      if (
        (effect.followCaster || effect.kind === 'flight' || effect.movement) &&
        effect.casterTokenId === token.id
      )
        return [];
      if (!['flight', 'targets'].includes(effect.kind) || preserveTargetEffects) return [effect];
      const targetTokenIds = effect.targetTokenIds.filter((id) => id !== token.id);
      return targetTokenIds.length ? [{ ...effect, targetTokenIds }] : [];
    });
    if (this.activeToken === token) this.activeToken = null;
    this._publish();
  }

  // -- State and notifications --
  syncMovementStatus() {
    this.actionRequests.flush();
    this.persistenceRequests.flush();
    const moving = this.isSceneMoving();
    if (moving !== this.lastSceneMoving) {
      this.lastSceneMoving = moving;
      this._publish();
    }
  }

  syncEffects() {
    syncTargetingEffects(this);
  }

  removeEffectRecipient(effectId, tokenId) {
    this._assertSettled();
    const effect = this.effects.find((entry) => entry.id === effectId);
    if (effect?.kind !== 'targets' || !effect.targetTokenIds.includes(tokenId))
      throw new Error('That spell reminder no longer includes this target');
    if (effect.targetTokenIds.length === 1) return this.endEffect(effectId);
    const expected = JSON.parse(JSON.stringify(effect));
    const ticket = Object.freeze({ characterId: effect.characterId, removeRecipient: tokenId });
    this.pending = ticket;
    let managed = false;
    try {
      const apply = (_, session = this) => {
        const current = session.effects.find((entry) => entry.id === effectId);
        if (!sameJsonValue(current, expected))
          throw new Error('The spell reminder changed before the target removal could be saved');
        session.effects = session.effects.map((entry) =>
          entry.id === effectId
            ? { ...entry, targetTokenIds: entry.targetTokenIds.filter((id) => id !== tokenId) }
            : entry
        );
      };
      const persisted = this._persistWithScene(
        () => this.library.edit(effect.characterId, {}),
        apply
      );
      managed = true;
      return this._afterPersistence(ticket, persisted, apply);
    } finally {
      if (!managed) this._releasePersistence(ticket);
    }
  }

  endEffect(effectId, { endConcentration = false } = {}) {
    this._assertSettled();
    const effect = this.effects.find((effect) => effect.id === effectId);
    if (!effect) throw new Error('That spell effect is no longer active');
    if (
      !['flight', 'targets', 'point'].includes(effect.kind) &&
      !effect.difficultTerrain &&
      !endConcentration
    ) {
      this.effects = this.effects.filter((effect) => effect.id !== effectId);
      this._publish();
      return;
    }
    const character = this.library.get(effect.characterId);
    const ticket = Object.freeze({ characterId: character.id, endEffect: effectId });
    this.pending = ticket;
    let managed = false;
    try {
      const apply = (_, session = this) => {
        session.effects = session.effects.filter(
          (candidate) =>
            candidate.id !== effectId &&
            !(
              effect.concentrationSpellId &&
              candidate.characterId === effect.characterId &&
              candidate.concentrationSpellId === effect.concentrationSpellId
            )
        );
      };
      const persisted = this._persistWithScene(
        () =>
          effect.concentrationSpellId && character.concentration === effect.concentrationSpellId
            ? this.library.endConcentration(character.id)
            : this.library.edit(character.id, {}),
        apply
      );
      managed = true;
      return this._afterPersistence(ticket, persisted, apply);
    } finally {
      if (!managed) this._releasePersistence(ticket);
    }
  }

  sizeMultiplier(token) {
    return sizeEffectMultiplier(
      token,
      this.effects.filter(
        (effect) =>
          effect.sizeChange &&
          effect.targetTokenIds.includes(token.id) &&
          (!effect.concentrationSpellId ||
            this.library.get(effect.characterId).concentration === effect.concentrationSpellId)
      )
    );
  }

  movementCharacter(token, character) {
    const fallTraits = { ...character.fallTraits };
    for (const effect of this.effects) {
      if (
        effect.kind !== 'flight' ||
        !effect.targetTokenIds.includes(token.id) ||
        (this.targeting && !this.targeting.hasTokenId(effect.casterTokenId, effect.characterId)) ||
        (effect.characterId === character.id
          ? character.concentration
          : this.library.get(effect.characterId).concentration) !== effect.concentrationSpellId
      )
        continue;
      fallTraits.flySpeed = Math.max(fallTraits.flySpeed ?? 0, effect.flySpeed);
    }
    fallTraits.hover = (fallTraits.flySpeed ?? 0) > 0;
    return { ...character, fallTraits };
  }

  _character(token) {
    if (!token || !this.hasToken(token) || !token.characterSheetId) {
      throw new Error('Load a saved character for a creature in this scene');
    }
    return this.movementCharacter(token, this.library.get(token.characterSheetId));
  }

  _characterFor(token, characterSnapshot) {
    if (!token || !this.hasToken(token) || !token.characterSheetId) return this._character(token);
    return characterSnapshot?.id === token.characterSheetId
      ? this.movementCharacter(token, characterSnapshot)
      : this._character(token);
  }

  _state(token) {
    if (!this.states.has(token)) this.states.set(token, createInitialCombatState());
    return this.states.get(token);
  }

  _assertSettled({ allowPendingSpell = false } = {}) {
    if (this.pendingSpell && !allowPendingSpell)
      throw new Error('Resolve the pending spell saving throws before changing turns');
    if (pendingBladeDefence(this))
      throw new Error('Finish the pending attack defence before changing turns');
    if (
      this.pending ||
      this.committing ||
      this.library.isSaving ||
      this.moves.size ||
      this.isSceneMoving() ||
      (this.activeToken && this.isMoving(this.activeToken))
    ) {
      throw new Error('Finish the current action or movement before changing turns');
    }
  }

  _publish() {
    syncWeaponEncounter(this, this.weaponTokens());
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        GameErrors.gameState(error, { component: 'CombatSession', operation: 'notify' });
      }
    }
    this.actionRequests?.flush();
    this.persistenceRequests?.flush();
  }
}
