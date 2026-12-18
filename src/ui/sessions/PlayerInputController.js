import { TOKEN_COMMANDS, getTokenCommand } from '../../config/TokenCommandConfig.js';
import { readPlayerDiceColor } from '../../config/PlayerDiceCatalog.js';
import { GameValidators } from '../../utils/Validation.js';
import PlayerTargetingController from './PlayerTargetingController.js';
import { pickedGroundSurface } from '../../campaigns/PlayerCommandProtocol.js';
import { repeatAttackLimit } from '../characters/attackTargetSelection.js';
import { previewTargetingFacing } from '../../coordinators/TargetingBoard.js';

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

  requestMove(token, target, { closest = false } = {}) {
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
    if (!Number.isInteger(target?.gridX) || !Number.isInteger(target?.gridY))
      throw new Error('Choose a supported floor destination for the active assigned character');
    const resolveClosest = closest || (target.wallSurface && target.wallSurface.kind !== 'floor');
    return this.commands.send('move', activeToken.id, {
      target: {
        mapId: target.wallSurface?.mapId || this.gameManager.campaignMapId,
        gridX: target.gridX,
        gridY: target.gridY,
        ...(target.bunk ? { bunk: structuredClone(target.bunk) } : {}),
        ...(target.elevationFeet !== undefined ? { elevationFeet: target.elevationFeet } : {}),
        ...(!activeToken.flightActive && !resolveClosest && target.elevationFeet === undefined
          ? pickedGroundSurface(target.wallSurface, this.gameManager.spatial?.tileWorldSize)
          : {}),
      },
      ...(resolveClosest ? { closest: true } : {}),
      diceColor: readPlayerDiceColor(),
    });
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

  setMovementSettings(token, settings) {
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Choose the active assigned character before changing its movement settings');
    return this.commands.send('movement.settings', token.id, settings);
  }

  async requestPhysicalDrop(token) {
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
    });
  }

  async applyRadial(token, actionId) {
    const action = getTokenCommand(actionId);
    if (!action || action.disabled || action.subActions?.length || actionId === 'character-sheet')
      throw new Error('Choose an available creature sub-action');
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

  rollAttackDamage(token, sequence, part, bonus = null) {
    return this.roll(token, { attackDamage: { sequence, ...(bonus ? { bonus } : { part }) } });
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
        selection?.targets?.length &&
        result.receipt?.visualDeferred &&
        !result.receipt.attackResponse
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
    const entries = TOKEN_COMMANDS.flatMap((action) => [action, ...(action.subActions || [])]);
    return Object.fromEntries(
      entries.map((action) => {
        if (action.id === 'character-sheet')
          return [
            action.id,
            {
              allowed: owned,
              reason: owned ? null : 'This character sheet is not assigned to the player.',
            },
          ];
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
