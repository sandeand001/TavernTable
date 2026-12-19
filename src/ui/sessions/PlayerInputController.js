import { getTokenCommand, tokenCommandsFor } from '../../config/TokenCommandConfig.js';
import { readPlayerDiceColor } from '../../config/PlayerDiceCatalog.js';
import { GameValidators } from '../../utils/Validation.js';
import PlayerTargetingController from './PlayerTargetingController.js';
import { pickedGroundSurface } from '../../campaigns/PlayerCommandProtocol.js';
import { SURFACE_BODY_RADIUS_FEET } from '../../terrain/SurfaceNavigation.js';
import { repeatAttackLimit } from '../characters/attackTargetSelection.js';
import { previewTargetingFacing } from '../../coordinators/TargetingBoard.js';
import { MOVEMENT_CONDITIONS } from '../../config/TokenMovementConfig.js';
import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';

const protocolKind = (action) =>
  action.flight
    ? `flight.${action.flight.kind === 'takeoff' ? 'takeoff' : action.flight.kind}`
    : 'emote';

export default class PlayerInputController {
  constructor({ gameManager, commands, application = null }) {
    this.gameManager = gameManager;
    this.application = application;
    this.commands = commands;
    this.targeting = new PlayerTargetingController({
      gameManager,
      getState: () => commands.getState(),
    });
    gameManager.playerInput = this;
  }

  async selectCharacterPlacement(characterId, appearance, grantId) {
    const state = this.commands.getState();
    if (
      !state.profile.characterIds.includes(characterId) ||
      state.observers.some((observer) => observer.characterId === characterId)
    )
      throw new Error('Choose an unplaced assigned character');
    const grant = state.placementGrants?.find(
      (entry) => entry.id === grantId && entry.characterId === characterId
    );
    if (!grant) throw new Error('Ask the DM to designate a placement area');
    if (this.gameManager.campaignMapId !== grant.mapId || state.observerTokenId !== null)
      await this.application.chooseArrivalGrant(grant.id);
    this.pendingPlacement = { characterId, appearance };
  }

  async placeCharacterAt(characterId, appearance, clientX, clientY) {
    if (this.placementPending) throw new Error('Wait for the current placement');
    this.placementPending = true;
    try {
      const state = this.commands.getState();
      if (
        !state.profile.characterIds.includes(characterId) ||
        state.observers.some((observer) => observer.characterId === characterId)
      )
        throw new Error('Only unplaced assigned characters can be placed');
      const character = this.gameManager.characterServices.library.get(characterId);
      if (character.tokenAppearance !== appearance)
        throw new Error("Use the character's saved token appearance");
      const grant = state.placementGrants?.find((entry) => entry.characterId === characterId);
      if (!grant || grant.mapId !== this.gameManager.campaignMapId)
        throw new Error('Place this character in the DM-designated area');
      const ground = await this.gameManager.pickingService.pickGround(clientX, clientY);
      if (
        !Number.isFinite(ground?.grid?.gx) ||
        !Number.isFinite(ground?.grid?.gy) ||
        !Number.isFinite(ground.surface?.point?.y ?? ground.world?.y)
      )
        throw new Error('Choose a supported floor');
      const target = {
        mapId: grant.mapId,
        gridX: Math.round(ground.grid.gx),
        gridY: Math.round(ground.grid.gy),
        elevationFeet:
          ((ground.surface?.point?.y ?? ground.world.y) * 5) /
          this.gameManager.spatial.tileWorldSize,
      };
      if (state.observerTokenId !== null || state.view?.mode !== 'placement-preview')
        await this.application.chooseArrivalGrant(grant.id);
      await this.gameManager.token3DAdapter.prepareTokenAppearance(appearance);
      const result = await this.commands.place(characterId, {
        appearance,
        grantId: grant.id,
        ...(grant.area ? { target } : {}),
      });
      this.pendingPlacement = null;
      return result;
    } finally {
      this.placementPending = false;
    }
  }

  requestMove(token, target, { closest = false, fallFromEdge = false, useSlowFall = false } = {}) {
    if (token.swimActive || token.burrowActive) {
      const point = target.wallSurface?.point ?? {
        x: (target.gridX + 0.5) * this.gameManager.spatial.tileWorldSize,
        z: (target.gridY + 0.5) * this.gameManager.spatial.tileWorldSize,
      };
      return this.requestMediumAction(token, 'move', { point: { ...point, y: token.world.y } });
    }
    const state = this.commands.getState();
    const observerTokenId = state.observerTokenId;
    const actor = state.publicScene?.actors.find(
      (entry) => entry.id === observerTokenId && entry.owned
    );
    const activeToken =
      this.gameManager.placedTokens.find((entry) => entry.id === observerTokenId) ||
      (token?.id === observerTokenId ? token : null);
    if (!actor || !activeToken)
      throw new Error('Select the active assigned character before moving');
    if (
      !activeToken.flightActive &&
      this.movementMetric(activeToken) === 'physical' &&
      target.wallSurface &&
      (activeToken.surfaceHold || activeToken.openingHold || target.wallSurface.kind !== 'floor')
    )
      return this.requestSurfaceClimb(activeToken, target.wallSurface);
    if (!Number.isInteger(target?.gridX) || !Number.isInteger(target?.gridY))
      throw new Error('Choose a supported floor destination for the active assigned character');
    const physicalFlight =
      activeToken.flightActive && this.movementMetric(activeToken) === 'physical';
    const point = physicalFlight ? target.wallSurface?.point : null;
    const wall = point && !['floor', 'flight'].includes(target.wallSurface.kind);
    if (wall && !target.wallSurface.normal)
      throw new Error('Choose a wall with a valid flight approach direction');
    const scale = 5 / this.gameManager.spatial.tileWorldSize;
    const flightSurface = point
      ? {
          surface: {
            id: 'flight',
            x:
              point.x * scale + (wall ? target.wallSurface.normal.x * SURFACE_BODY_RADIUS_FEET : 0),
            y:
              target.elevationFeet ??
              (target.wallSurface.kind === 'flight' || wall
                ? point.y * scale
                : Math.max(point.y, activeToken.world.y) * scale),
            z:
              point.z * scale + (wall ? target.wallSurface.normal.z * SURFACE_BODY_RADIUS_FEET : 0),
          },
        }
      : null;
    const resolveClosest =
      !flightSurface && (closest || (target.wallSurface && target.wallSurface.kind !== 'floor'));
    return this.commands.send('move', activeToken.id, {
      target: {
        mapId: target.wallSurface?.mapId || this.gameManager.campaignMapId,
        gridX: flightSurface ? Math.floor(flightSurface.surface.x / 5) : target.gridX,
        gridY: flightSurface ? Math.floor(flightSurface.surface.z / 5) : target.gridY,
        ...(target.bunk ? { bunk: structuredClone(target.bunk) } : {}),
        ...(!flightSurface && target.elevationFeet !== undefined
          ? { elevationFeet: target.elevationFeet }
          : {}),
        ...(flightSurface ?? {}),
        ...(!activeToken.flightActive && !resolveClosest && target.elevationFeet === undefined
          ? pickedGroundSurface(target.wallSurface, this.gameManager.spatial?.tileWorldSize)
          : {}),
      },
      ...(resolveClosest ? { closest: true } : {}),
      ...(fallFromEdge ? { fallFromEdge: true, useSlowFall } : {}),
      diceColor: readPlayerDiceColor(),
    });
  }

  requestEdgeFall(token, surface) {
    const gm = this.gameManager;
    const grid = gm.spatial.worldToGrid(surface.point.x, surface.point.z);
    const character = gm.characterServices.library.get(token.characterSheetId);
    const useSlowFall =
      character.classId === 'monk' &&
      character.level >= 4 &&
      this.ownedToken(token).economy.reactions > 0 &&
      window.confirm('Use your available Slow Fall reaction for this fall?');
    return this.requestMove(
      token,
      { ...grid, wallSurface: surface },
      { fallFromEdge: true, useSlowFall }
    );
  }

  async rollDice(sides, count, mode = 'normal') {
    if (
      !GameValidators.validateDiceSides(sides).isValid ||
      !GameValidators.validateDiceCount(count).isValid
    )
      throw new Error('Choose a supported die and a whole dice count');
    const state = this.commands.getState();
    const token = state.publicScene.actors.find(({ id }) => id === state.observerTokenId);
    if (!token?.owned) throw new Error('Choose a placed assigned character before rolling');
    return this.commands.send('roll', token.id, {
      expression: `${count}d${sides}`,
      label: `${token.name}: ${count}d${sides}`,
      mode,
      diceColor: readPlayerDiceColor(),
    });
  }

  endTurn(token) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Select the active assigned character before ending its turn');
    return this.commands.send('turn.end', token.id, {});
  }

  undo(token) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before undoing an action use');
    return this.commands.send('action.undo', token.id, {});
  }

  requestFacing(token, angle) {
    if (!this.gameManager.placedTokens.includes(token) || !Number.isFinite(angle))
      throw new Error('Facing requires a placed assigned character and a finite angle');
    const availability = this.commands.availability('facing', token.id);
    if (!availability.allowed)
      throw Object.assign(
        new Error(
          `Facing requires a host-authorized player command: ${availability.reason || availability.code}`
        ),
        { code: availability.code }
      );
    return this.commands.send('facing', token.id, { angle });
  }

  async setMovementSettings(token, settings) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before changing its movement settings');
    if (settings.squeezing === true && token.__threeMesh)
      await this.gameManager.token3DAdapter._ensurePostureAnimations(token);
    return this.commands.send('movement.settings', token.id, settings);
  }

  async requestMediumAction(token, action, payload = {}) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before using movement media');
    const kind = `medium.${action}`;
    const capability = this.commands.availability(kind, token.id);
    if (!capability.allowed)
      throw new Error(capability.reason || 'The host has not enabled this movement-medium command');
    const mode = action === 'enter' ? payload.mode : token.swimActive ? 'swim' : 'burrow';
    if (token.__threeMesh)
      await this.gameManager.token3DAdapter._ensureMediumAnimations(token, mode);
    return this.commands.send(kind, token.id, payload);
  }

  requestSurfaceClimb(token, surface) {
    const capability = this.commands.availability('surface.climb', token.id);
    if (!capability.allowed)
      throw new Error(capability.reason || 'No physical climbing movement remains');
    return this.commands.send('surface.climb', token.id, {
      surface: {
        kind: surface.kind === 'floor' ? 'floor' : 'wall',
        point: { ...surface.point },
        normal: { ...surface.normal },
        ...(surface.surfaceId ? { surfaceId: surface.surfaceId } : {}),
        ...(surface.walkableRamp === true ? { walkableRamp: true } : {}),
      },
    });
  }

  requestWallStepOff(token, accessId, side) {
    return this.requestPhysicalDrop(token, { accessId, side });
  }

  async requestPhysicalDrop(token, stepOff = null) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before dropping');
    const availability = this.commands.availability('flight.drop', token.id);
    if (!availability.allowed)
      throw Object.assign(new Error(availability.reason || availability.code), {
        code: availability.code,
      });
    if (!window.confirm('Drop and let the host resolve the actual fall, damage and landing?'))
      return { cancelled: true };
    const character = this.gameManager.characterServices.library.get(token.characterSheetId);
    const canSlowFall =
      character.classId === 'monk' &&
      character.level >= 4 &&
      this.ownedToken(token).economy.reactions > 0;
    const useSlowFall =
      canSlowFall && window.confirm('Use your available Slow Fall reaction for this fall?');
    return this.commands.send('flight.drop', token.id, {
      useSlowFall,
      diceColor: readPlayerDiceColor(),
      ...(stepOff ? { stepOff } : {}),
    });
  }

  async applyRadial(token, actionId, active) {
    const action = getTokenCommand(actionId);
    if (!action || action.disabled || action.subActions?.length || actionId === 'character-sheet')
      throw new Error('Choose an available creature sub-action');
    if (action.condition) return this.setCondition(token, action.condition, active);
    const kind = protocolKind(action);
    const available = this.commands.availability(kind, token.id);
    if (!available.allowed)
      throw Object.assign(
        new Error(
          `Creature actions require a host-authorized player command: ${available.reason || available.code}`
        ),
        { code: available.code }
      );
    if (kind === 'flight.drop') return this.requestPhysicalDrop(token);
    let animationKey;
    if (kind === 'emote' && action.choices) {
      const choices = action.choices.filter((key) =>
        this.gameManager.token3DAdapter.hasAnimation(token, key)
      );
      if (!choices.length) throw new Error('Wait for a canonical visual variant to finish loading');
      animationKey = choices[Math.floor(Math.random() * choices.length)];
    }
    return this.commands.send(
      kind,
      token.id,
      action.flight
        ? action.flight.feet && ['raise', 'lower'].includes(action.flight.kind)
          ? { feet: action.flight.feet }
          : {}
        : { actionId, ...(animationKey ? { animationKey } : {}) }
    );
  }

  stand(token) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before standing');
    return this.commands.send('stand', token.id, {});
  }

  conditionAvailability(token, condition, active) {
    if (!this.canOpenRadial(token))
      return { allowed: false, reason: 'Choose your active assigned creature.' };
    const gm = this.gameManager;
    if (
      this.commands.pending ||
      gm.campaignViewBusy ||
      gm.characterServices?.library?.isSaving ||
      gm.token3DAdapter?.isMovementInProgress?.(token)
    )
      return { allowed: false, reason: 'Finish the current movement, save or host command first.' };
    const kind = condition === 'prone' && !active ? 'stand' : 'condition.set';
    const result = this.commands.availability(kind, token.id);
    return {
      ...result,
      reason: result.reason || (!result.allowed ? result.code.replaceAll('-', ' ') : null),
    };
  }

  setCondition(token, condition, active) {
    if (!MOVEMENT_CONDITIONS.includes(condition) || typeof active !== 'boolean')
      throw new Error('Choose an existing status to apply or remove.');
    const permission = this.conditionAvailability(token, condition, active);
    if (!permission.allowed) throw new Error(permission.reason);
    if (condition === 'prone' && !active) return this.stand(token);
    return this.commands.send('condition.set', token.id, { condition, active });
  }

  traverse(token, connectionId, { action = 'cross' } = {}) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before using a connection');
    return this.commands.send('traverse', token.id, {
      connectionId,
      ...(action === 'cross' ? {} : { action }),
    });
  }

  roll(token, request) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Select a placed assigned character before rolling');
    return this.commands.send('roll', token.id, {
      ...request,
      diceColor: readPlayerDiceColor(),
    });
  }

  rollInitiative(token, { mode }) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Select a placed assigned character before rolling initiative');
    return this.commands.send('initiative.roll', token.id, {
      mode,
      diceColor: readPlayerDiceColor(),
    });
  }

  finishAttackSeries(token) {
    return this.commands.send('attack.finish', token.id, {});
  }

  setWeaponDrawn(token, drawn, itemId) {
    return this.commands.send(
      drawn ? 'weapon.draw' : 'weapon.stow',
      token.id,
      drawn && itemId !== undefined ? { itemId } : {}
    );
  }

  rollAttackDamage(token, sequence, part, bonus = null) {
    return this.roll(token, { attackDamage: { sequence, ...(bonus ? { bonus } : { part }) } });
  }

  rollFollowupDamage(token, sequence, part) {
    return this.roll(token, { followupDamage: { sequence, part } });
  }

  ownedToken(token) {
    const state = this.commands.getState();
    if (!state.publicScene.actors.some((actor) => actor.id === token.id && actor.owned))
      throw new Error('Only assigned, visible character gameplay is available');
    const own = state.gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id);
    if (!own) throw new Error('The host did not provide this assigned character gameplay');
    return own;
  }

  availableActions(token) {
    const state = this.commands.getState();
    if (!state.publicScene.actors.some((actor) => actor.id === token.id && actor.owned)) return [];
    return this.ownedToken(token).availableActions;
  }

  effectiveArmorClass(token) {
    return this.ownedToken(token).armorClass;
  }

  async useAction(token, actionId, choice = {}, targetHost = null, targeting = null) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Select the active assigned character before using an action');
    const action = this.availableActions(token).find(({ id }) => id === actionId);
    if (!action) throw new Error('The host has not offered this action for the active character');
    const availability = this.commands.availability('action.use', token.id, { actionId });
    if (!availability.allowed)
      throw Object.assign(new Error(availability.reason || availability.code), {
        code: availability.code,
      });
    const diceColor = readPlayerDiceColor();
    const gameplay = this.commands.getState().gameplay;
    const queueAttack =
      gameplay.commands.includes('attack.finish') && gameplay.turn?.tokenId === token.id;
    const send = async (choices, selection) => {
      const result = await this.commands.send('action.use', token.id, {
        actionId,
        choice: choices,
        ...(selection ? { targeting: selection } : {}),
        diceColor,
        ...(queueAttack ? { queueAttack: true } : {}),
      });
      if (
        (result.outcome === 'applied' && result.receipt?.spellSavesPending) ||
        (selection?.targets?.length &&
          result.receipt?.visualDeferred &&
          !result.receipt.spellSavesPending &&
          !result.receipt.attackResponse)
      )
        this.gameManager.token3DAdapter?.retainCombatFacing?.(token);
      return result;
    };
    if (!action.targeting) return send(choice);
    const budget = this.ownedToken(token);
    // The full-turn log keeps released rolls; only the newest queued rolls set the opening facing.
    const firstQueued = budget.queuedAttacks && budget.attackRolls?.at(-budget.queuedAttacks);
    const attackFacing =
      queueAttack && action.roll?.attack && action.cost !== 'reaction'
        ? { targetId: firstQueued?.targetId }
        : null;
    if (targeting) {
      previewTargetingFacing(this.gameManager, token, targeting.targets, null, attackFacing);
      try {
        return await send(choice, targeting);
      } finally {
        this.gameManager.token3DAdapter?.previewCombatFacing?.(token);
      }
    }
    const limit = repeatAttackLimit(action, budget.economy, queueAttack, budget.queuedAttacks);
    try {
      const selected = await this.targeting.choose(
        token,
        action,
        choice,
        targetHost?.(this.targeting),
        limit,
        attackFacing
      );
      if (selected.cancelled) return selected;
      if (!selected.attackSelections) {
        if (attackFacing && selected.targeting?.targets)
          previewTargetingFacing(
            this.gameManager,
            token,
            selected.targeting.targets,
            null,
            attackFacing
          );
        return await send(selected.choice, selected.targeting);
      }
      const [first, ...attackSelections] = selected.attackSelections;
      if (!first) throw new Error('Choose at least one attack target');
      previewTargetingFacing(this.gameManager, token, first.targets, null, attackFacing);
      return { ...(await send(selected.choice, first)), attackSelections };
    } finally {
      this.targeting.finish();
    }
  }

  movementAllowance(token) {
    if (!token || !this.commands.availability('move', token.id).allowed) return null;
    return this.movementBudget(token).remainingFeet;
  }

  movementBudget(token) {
    const state = this.commands.getState();
    if (!state.publicScene.actors.some((actor) => actor.id === token.id && actor.owned))
      throw new Error('Only assigned movement budgets are available to this player');
    const movement = state.gameplay.ownedTokens.find(
      ({ tokenId }) => tokenId === token.id
    )?.movement;
    if (
      !movement ||
      !['spentFeet', 'remainingFeet'].every(
        (field) => Number.isFinite(movement[field]) && movement[field] >= 0
      )
    )
      throw new Error('The host returned an invalid movement budget');
    return { ...movement };
  }

  climbingMovementBudget(token) {
    const { climbAllowanceFeet, groundAllowanceFeet } = this.movementBudget(token);
    if (
      ![climbAllowanceFeet, groundAllowanceFeet].every((feet) => Number.isFinite(feet) && feet >= 0)
    )
      throw new Error('The host returned an invalid climbing budget');
    return {
      allowanceFeet: Math.max(climbAllowanceFeet, groundAllowanceFeet),
      groundAllowanceFeet,
      climbAllowanceFeet,
    };
  }

  movementMetric(token) {
    const owned = this.commands
      .getState()
      .gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id);
    if (!owned) throw new Error('Only assigned movement rules are available to this player');
    const metric = owned.walkingMetric ?? 'grid';
    if (!['grid', 'physical'].includes(metric))
      throw new Error('The host returned unsupported movement rules');
    return metric;
  }

  async focus(token) {
    const gm = this.gameManager;
    if (
      !gm.placedTokens.includes(token) ||
      !gm.publicPlayerPresentation.hasActor(token.id) ||
      token?.owned !== true
    )
      throw new Error('Choose a visible assigned character before changing the player viewpoint');
    const application = this.application || gm.playerApplication;
    const available = application?.state?.observers?.some(({ id }) => id === token.id);
    if (available && application.observerId !== token.id) {
      await application.chooseObserver(token.id);
      return;
    }
    const world = gm.token3DAdapter.getTokenViewPosition(token);
    if (typeof gm.threeSceneManager.setCameraTarget !== 'function')
      throw new Error('The game camera is not available');
    gm.threeSceneManager.setCameraTarget(world.x, world.z, world.y);
  }

  canOpenRadial(token) {
    return (
      this.gameManager.placedTokens.includes(token) &&
      token?.owned === true &&
      typeof token.characterSheetId === 'string' &&
      token.characterSheetId.length > 0
    );
  }

  radialAvailability(token) {
    const owned = this.canOpenRadial(token);
    const conditions = owned ? getTokenConditions(token) : [];
    const entries = tokenCommandsFor(token.type).flatMap((action) => [
      action,
      ...(action.subActions || []),
    ]);
    return Object.fromEntries(
      entries.map((action) => {
        if (action.id === 'character-sheet' || action.id === 'statuses')
          return [
            action.id,
            {
              allowed: owned,
              reason: owned ? null : 'This character sheet is not assigned to the player.',
            },
          ];
        if (action.condition) {
          const pressed = conditions.includes(action.condition);
          return [
            action.id,
            { pressed, ...this.conditionAvailability(token, action.condition, !pressed) },
          ];
        }
        if (!owned)
          return [
            action.id,
            {
              allowed: false,
              reason: 'Choose the active assigned character for creature actions.',
            },
          ];
        const capability = this.commands.availability(protocolKind(action), token.id);
        const needsElevationBudget =
          action.flight?.feet && ['raise', 'lower'].includes(action.flight.kind);
        const affordable =
          !needsElevationBudget ||
          this.ownedToken(token).movement.remainingFeet + 1e-7 >= action.flight.feet;
        return [
          action.id,
          {
            ...(action.flight && capability.visible !== undefined
              ? { visible: capability.visible }
              : {}),
            allowed: capability.allowed && affordable && !this.commands.pending,
            reason: this.commands.pending
              ? 'Wait for the current host command and presentation.'
              : capability.allowed && !affordable
                ? `Not enough flying movement remains for ${action.flight.feet} feet.`
                : capability.reason || capability.code.replaceAll('-', ' '),
          },
        ];
      })
    );
  }

  destroy() {
    this.targeting.destroy();
    if (this.gameManager.playerInput === this) delete this.gameManager.playerInput;
  }
}
